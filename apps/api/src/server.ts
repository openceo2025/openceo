import Fastify from "fastify";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { authorizationFailure, commandFailure } from "@openceo/application";
import type {
  AuthorizationPolicy,
  CommandGateway,
  EventStreamFrame,
  EventStreamOpenRequest,
  ProjectEventStream,
} from "@openceo/application";
import { decodeCommand } from "@openceo/contracts";
import type { CommandError, CommandResultEnvelope } from "@openceo/contracts";
import type { IdentityProvider } from "./identity.ts";

/**
 * The HTTP boundary.
 *
 * Its whole job is to decide whether a request may enter, turn it into a
 * validated command, and hand it to an application port. It does no business
 * work and waits for none: a handler that awaited a run would tie the run's
 * lifetime to a socket, and a dropped connection would then lose work that has
 * already started (INV-003).
 *
 * The server is built from injected dependencies rather than reaching for
 * module-level singletons, so a test builds one with fakes and never opens a
 * port. `inject` exercises the real routing, validation, and error handling.
 */

export interface ServerDependencies {
  readonly commands: CommandGateway;
  /** The same server-side policy must guard commands and future subscriptions. */
  readonly authorization: AuthorizationPolicy;
  /**
   * Optional while the API is used by the command-only offline slice. When
   * supplied, this is the already-authorized, durable-cursor stream adapter.
   */
  readonly eventStream?: ProjectEventStream;
  readonly identity: IdentityProvider;
  /**
   * The build identity reported by readiness. It is a fixed string, not
   * anything read from the environment at request time.
   */
  readonly release: string;
  /** Whether the process is ready to accept commands. */
  readonly isReady: () => boolean;
  /**
   * Mints the correlation identifier for a request that did not bring one.
   * Injected so the offline slice can produce a byte-stable trace; the default
   * is random, because two concurrent requests must not share an identifier.
   */
  readonly requestId?: () => string;
}

/**
 * The largest command body accepted.
 *
 * A command carries identifiers and small payloads. Anything approaching this
 * is either a mistake or an attempt to spend the server's memory, and refusing
 * it at the transport is cheaper than discovering it during validation.
 */
export const MAXIMUM_BODY_BYTES = 64 * 1024;

/** The header a caller may use to supply its own correlation identifier. */
const REQUEST_ID_HEADER = "x-request-id";

/** Maps a public command error code to the status a client should see. */
const STATUS_BY_CODE: Readonly<Record<CommandError["code"], number>> = {
  INVALID_COMMAND: 400,
  UNSUPPORTED_SCHEMA_VERSION: 400,
  UNKNOWN_COMMAND_TYPE: 400,
  INVALID_PAYLOAD: 400,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  NOT_AUTHORIZED: 403,
  NOT_FOUND: 404,
  ILLEGAL_STATE_TRANSITION: 409,
  APPROVAL_REQUIRED: 409,
  LIMIT_EXCEEDED: 429,
  INTERNAL_ERROR: 500,
};

function rejection(
  error: CommandError,
  respondedAt: string,
): {
  readonly status: number;
  readonly body: CommandResultEnvelope;
} {
  return {
    status: STATUS_BY_CODE[error.code],
    body: {
      schemaVersion: 1,
      // A request refused before it was decoded has no command identity to
      // echo. Inventing one would let a client correlate a response with a
      // command that was never recorded.
      commandId: "cmd_unidentified",
      correlationId: "corr_unidentified",
      respondedAt,
      result: { outcome: "rejected", error },
    },
  };
}

const MAXIMUM_EVENT_QUERY_VALUE = 256;

function eventQueryValue(
  query: unknown,
  key: string,
  maximum: number,
): string | null {
  if (typeof query !== "object" || query === null || Array.isArray(query)) {
    return null;
  }
  const value = (query as Record<string, unknown>)[key];
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximum
    ? value
    : null;
}

function writeEventFrame(
  raw: FastifyReply["raw"],
  frame: EventStreamFrame,
): Promise<void> {
  const canContinue = raw.write(`${JSON.stringify(frame)}\n`);
  if (canContinue) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const finish = () => {
      raw.off("drain", finish);
      raw.off("close", finish);
      resolve();
    };
    raw.once("drain", finish);
    raw.once("close", finish);
  });
}

export function buildServer(dependencies: ServerDependencies): FastifyInstance {
  const app = Fastify({
    // Logging is a task of its own (`OBS-001`), and a default logger here would
    // start writing request bodies to stdout before any redaction rule exists.
    logger: false,
    bodyLimit: MAXIMUM_BODY_BYTES,
    // A caller-supplied identifier is accepted so that a trace spans the client
    // and the server, and generated otherwise. It is echoed, never trusted for
    // anything but correlation.
    requestIdHeader: REQUEST_ID_HEADER,
    genReqId:
      dependencies.requestId ??
      (() =>
        `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`),
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  /**
   * Liveness answers "is this process running", readiness answers "may it be
   * sent work". They are separate because an orchestrator restarts a process
   * that fails the first and merely stops routing to one that fails the second.
   * Neither reads a database, calls a provider, or reports a version of
   * anything it has not verified.
   */
  app.get("/health/live", async () => ({ status: "live" }));

  app.get("/health/ready", async (_request, reply: FastifyReply) => {
    const ready = dependencies.isReady();
    return reply.status(ready ? 200 : 503).send({
      status: ready ? "ready" : "not_ready",
      release: dependencies.release,
    });
  });

  /**
   * A deliberately small NDJSON equivalent to a WebSocket subscription. The
   * application port owns authorization, durable cursor delivery, replay, and
   * bounded queues; this route only adapts frames to an HTTP response.
   *
   * Required query values: companyId, projectId, aggregateType, aggregateId,
   * and a stable client consumerId. The target is explicit because an
   * aggregate ID alone is not a tenant boundary.
   */
  app.get(
    "/v1/events",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const respondedAt = new Date().toISOString();
      const principal = dependencies.identity.authenticate(
        request.headers as Readonly<Record<string, unknown>>,
      );
      if (principal === null) {
        const refused = rejection(
          commandFailure("NOT_AUTHORIZED"),
          respondedAt,
        );
        return reply.status(refused.status).send(refused.body);
      }
      if (dependencies.eventStream === undefined) {
        const refused = rejection(
          commandFailure("INTERNAL_ERROR"),
          respondedAt,
        );
        return reply.status(503).send(refused.body);
      }

      const companyId = eventQueryValue(
        request.query,
        "companyId",
        MAXIMUM_EVENT_QUERY_VALUE,
      );
      const projectId = eventQueryValue(
        request.query,
        "projectId",
        MAXIMUM_EVENT_QUERY_VALUE,
      );
      const aggregateType = eventQueryValue(
        request.query,
        "aggregateType",
        MAXIMUM_EVENT_QUERY_VALUE,
      );
      const aggregateId = eventQueryValue(
        request.query,
        "aggregateId",
        MAXIMUM_EVENT_QUERY_VALUE,
      );
      const consumerId = eventQueryValue(request.query, "consumerId", 128);
      if (
        companyId === null ||
        projectId === null ||
        aggregateType === null ||
        aggregateId === null ||
        consumerId === null
      ) {
        const refused = rejection(
          commandFailure("INVALID_COMMAND"),
          respondedAt,
        );
        return reply.status(refused.status).send(refused.body);
      }

      const openRequest: EventStreamOpenRequest = {
        companyId,
        projectId,
        aggregateType,
        aggregateId,
        consumerId,
        principal,
      };
      const opened = await dependencies.eventStream.open(openRequest);
      if (opened.kind === "rejected") {
        const refused = rejection(
          commandFailure("NOT_AUTHORIZED"),
          respondedAt,
        );
        return reply.status(refused.status).send(refused.body);
      }
      if (opened.kind === "unavailable") {
        const refused = rejection(
          commandFailure("INTERNAL_ERROR"),
          respondedAt,
        );
        return reply.status(503).send(refused.body);
      }

      const session = opened.session;
      reply.hijack();
      reply.raw.statusCode = 200;
      reply.raw.setHeader(
        "content-type",
        "application/x-ndjson; charset=utf-8",
      );
      reply.raw.setHeader("cache-control", "no-store");
      reply.raw.setHeader("x-accel-buffering", "no");

      let stopped = false;
      const stop = () => {
        if (!stopped) {
          stopped = true;
          session.close("client");
        }
      };
      reply.raw.once("close", stop);

      const pump = async (): Promise<void> => {
        try {
          while (!stopped) {
            const frame = await session.next(30_000);
            if (stopped) {
              break;
            }
            await writeEventFrame(reply.raw, frame);
            if (frame.kind === "closed") {
              break;
            }
          }
        } catch {
          stop();
        } finally {
          reply.raw.off("close", stop);
          if (!reply.raw.writableEnded) {
            reply.raw.end();
          }
        }
      };
      void pump();
      return reply;
    },
  );

  app.post(
    "/v1/commands",
    async (request: FastifyRequest, reply: FastifyReply) => {
      const respondedAt = new Date().toISOString();

      const principal = dependencies.identity.authenticate(
        request.headers as Readonly<Record<string, unknown>>,
      );
      if (principal === null) {
        // Authentication before decoding: an anonymous caller learns nothing
        // about which command shapes this build accepts.
        const refused = rejection(
          commandFailure("NOT_AUTHORIZED"),
          respondedAt,
        );
        return reply.status(refused.status).send(refused.body);
      }

      const decoded = decodeCommand(request.body);
      if (decoded.kind === "invalid") {
        const refused = rejection(decoded.error, respondedAt);
        return reply.status(refused.status).send(refused.body);
      }

      // The transport boundary checks the request before handing it inward.
      // The application service checks again, so a future non-HTTP caller cannot
      // bypass policy by invoking the command port directly.
      const authorization = await dependencies.authorization.authorizeCommand(
        principal,
        decoded.command,
      );
      if (!authorization.allowed) {
        const refused = rejection(
          authorizationFailure(authorization.reason).error,
          respondedAt,
        );
        return reply.status(refused.status).send(refused.body);
      }

      const result = await dependencies.commands.submit({
        command: decoded.command,
        principal,
      });
      const status =
        result.result.outcome === "rejected"
          ? STATUS_BY_CODE[result.result.error.code]
          : 202;
      return reply.status(status).send(result);
    },
  );

  /**
   * The last line before an exception would reach the client.
   *
   * Fastify's default handler serializes the error message, which for a
   * validation or parser failure quotes the body it refused. Every failure here
   * becomes a stable code with a message written in this repository (INV-016).
   */
  app.setErrorHandler(async (error: unknown, request, reply) => {
    const respondedAt = new Date().toISOString();
    // Only the status is read from the thrown value. Its message, stack, and
    // any property a plugin attached stay inside this process.
    const reported = (error as { statusCode?: unknown }).statusCode;
    const status = typeof reported === "number" ? reported : 500;
    const code =
      status === 413
        ? "LIMIT_EXCEEDED"
        : status >= 400 && status < 500
          ? "INVALID_COMMAND"
          : "INTERNAL_ERROR";
    const refused = rejection(
      commandFailure(code, { incidentId: String(request.id) }),
      respondedAt,
    );
    return reply
      .status(status === 413 ? 413 : refused.status)
      .send(refused.body);
  });

  app.setNotFoundHandler(async (_request, reply) => {
    const refused = rejection(
      commandFailure("NOT_FOUND"),
      new Date().toISOString(),
    );
    return reply.status(refused.status).send(refused.body);
  });

  return app;
}
