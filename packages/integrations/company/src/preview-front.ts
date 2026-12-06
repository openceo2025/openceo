import { createServer, type Server } from "node:https";
import {
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { connect } from "node:net";

import { placeOf } from "./access.ts";
import { forwardedHeaders, type PhoneCertificate } from "./phone.ts";

/**
 * The way a phone on the Wi-Fi sees a screen an employee started on this PC
 * (ADR 0095).
 *
 * A screen an employee builds listens on this machine only, say
 * http://127.0.0.1:5174. The owner's phone cannot reach that, and the owner
 * should not have to type an address. So, when the owner opens a preview from
 * the phone, one HTTPS front is opened on the Wi-Fi for that screen, on a port
 * from a small pool, with the phone front's own certificate. It passes
 * everything through to the screen, at its own root, so the screen's own
 * paths work as they do on the PC.
 *
 * Who may come in is decided as for the office itself: a request must be
 * addressed to one of this machine's private addresses and carry the cookie
 * of a phone the owner paired. Cookies belong to the host, not the port, so
 * the phone that opened the office sends it here as well. Nothing is offered
 * outside the Wi-Fi.
 *
 * A front is a different origin from the office (another port), so a page
 * shown through it cannot act as the owner there: the office refuses changes
 * from any origin but its own.
 */

export interface PreviewFrontsOptions {
  /** The phone front's certificate, made when first needed. */
  readonly certificate: () => PhoneCertificate;
  /** Whether the request's cookies are a paired phone's. */
  readonly admit: (cookie: string) => Promise<boolean>;
  /** The ports fronts may take, in order. */
  readonly ports: readonly number[];
  readonly onError?: (error: Error) => void;
  /** Where fronts listen; all interfaces by default, as the phone front. */
  readonly host?: string;
}

export class PreviewFronts {
  private readonly options: PreviewFrontsOptions;
  /** The front for each screen, by the screen's port. */
  private readonly fronts = new Map<
    number,
    { port: number; server: Server; ready: Promise<number> }
  >();

  constructor(options: PreviewFrontsOptions) {
    this.options = options;
  }

  /** The Wi-Fi port showing the screen on `target`, opened when needed. */
  async lanPort(target: number): Promise<number> {
    const open = this.fronts.get(target);
    if (open) return await open.ready;
    const used = new Set([...this.fronts.values()].map((one) => one.port));
    for (const port of this.options.ports) {
      if (used.has(port)) continue;
      const server = this.serve(target);
      const ready = new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, this.options.host ?? "0.0.0.0", () => {
          server.off("error", reject);
          const address = server.address();
          resolve(typeof address === "object" && address ? address.port : port);
        });
      });
      this.fronts.set(target, { port, server, ready });
      try {
        return await ready;
      } catch {
        // Somebody else has that port: the next one.
        this.fronts.delete(target);
        server.close();
      }
    }
    throw new Error("プレビュー用の入口を開けるポートが残っていません。");
  }

  /** Closes every front. */
  close(): void {
    for (const one of this.fronts.values()) one.server.close();
    this.fronts.clear();
  }

  private serve(target: number): Server {
    const server = createServer(
      {
        key: this.options.certificate().key,
        cert: this.options.certificate().cert,
      },
      (incoming: IncomingMessage, outgoing: ServerResponse) => {
        void this.pass(target, incoming, outgoing);
      },
    );
    // A screen's own live reload (a WebSocket) goes through as well.
    server.on("upgrade", (incoming: IncomingMessage, socket, head) => {
      void (async () => {
        if (!(await this.admitted(incoming))) {
          socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
          return;
        }
        const upstream = connect(target, "127.0.0.1", () => {
          const lines = [
            `${incoming.method ?? "GET"} ${incoming.url ?? "/"} HTTP/1.1`,
          ];
          for (let index = 0; index < incoming.rawHeaders.length; index += 2) {
            lines.push(
              `${incoming.rawHeaders[index] ?? ""}: ${incoming.rawHeaders[index + 1] ?? ""}`,
            );
          }
          upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
          if (head.length > 0) upstream.write(head);
          upstream.pipe(socket);
          socket.pipe(upstream);
        });
        upstream.on("error", () => socket.destroy());
        socket.on("error", () => upstream.destroy());
      })();
    });
    server.on("tlsClientError", () => {
      // A phone that has not been told to go ahead yet closes the handshake.
    });
    return server;
  }

  private async admitted(incoming: IncomingMessage): Promise<boolean> {
    const host = hostnameOf(incoming.headers.host ?? "");
    if (placeOf(host) !== "lan") return false;
    return await this.options.admit(incoming.headers.cookie ?? "");
  }

  private async pass(
    target: number,
    incoming: IncomingMessage,
    outgoing: ServerResponse,
  ): Promise<void> {
    if (!(await this.admitted(incoming))) {
      outgoing.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      outgoing.end(
        "このプレビューは、社長がつないだスマホから、OpenCEO のボタンで開いてください。",
      );
      return;
    }
    const headers = forwardedHeaders(
      incoming.headers,
      incoming.socket.remoteAddress ?? "",
    );
    // The screen thinks it is opened on this machine, as on the PC.
    headers["host"] = `127.0.0.1:${String(target)}`;
    const upstream = httpRequest(
      {
        host: "127.0.0.1",
        port: target,
        method: incoming.method,
        path: incoming.url,
        headers,
      },
      (answer) => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(outgoing);
      },
    );
    upstream.on("error", (error) => {
      this.options.onError?.(error);
      if (!outgoing.headersSent) {
        outgoing.writeHead(502, {
          "content-type": "text/plain; charset=utf-8",
        });
      }
      outgoing.end(
        "その画面は、いま PC で動いていません。社員に、もう一度立ち上げるよう頼んでください。",
      );
    });
    incoming.pipe(upstream);
  }
}

function hostnameOf(host: string): string {
  try {
    return new URL(`https://${host}`).hostname;
  } catch {
    return "";
  }
}

/** Whether something answers on this machine's port, within a moment. */
export async function listening(port: number): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1");
    const done = (value: boolean) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
