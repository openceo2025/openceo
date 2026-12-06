/** Publisher is a port; employee AI and R10 remain outside it (ADR 0097). */
import { spawn } from "node:child_process";
import { join } from "node:path";
import type { OwnerReceipt } from "./publication-review.ts";

export interface PublisherActor {
  readonly id: string;
  readonly name: string;
  readonly tool: string;
  readonly model: string;
  /** Whether `model` is what the run reported, or what the employee is set to. */
  readonly model_source: "configured" | "reported";
  readonly agency: string;
  readonly run_id: string;
}

export interface PublisherRequest {
  readonly request: {
    readonly request_id: string;
    readonly theme: string;
    readonly account: string;
    readonly instruction: string;
    readonly research: boolean;
  };
  readonly worker: PublisherActor | null;
  readonly state: string;
  readonly destinations: readonly {
    readonly destination: string;
    readonly checked: boolean;
    readonly approved: boolean;
    readonly publication: string | null;
  }[];
}

export interface PublisherPort {
  call(
    action: string,
    actor: PublisherActor,
    args: Record<string, unknown>,
    receipt?: OwnerReceipt,
  ): Promise<unknown>;
}

/** No shell, no agent-provided executable/path, no credentials in arguments. */
export class ProcessPublisher implements PublisherPort {
  private readonly root: string;
  private readonly python: string;
  private readonly verifyKey: string;
  constructor(root: string, python = "python", verifyKey = "") {
    this.verifyKey = verifyKey;
    this.root = root;
    this.python = python;
  }

  call(
    action: string,
    actor: PublisherActor,
    args: Record<string, unknown>,
    receipt?: OwnerReceipt,
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        this.python,
        [join(this.root, "publisher_agent.py")],
        {
          cwd: this.root,
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
          env: {
            ...process.env,
            PYTHONIOENCODING: "utf-8",
            PYTHONUTF8: "1",
            OPENCEO_PUBLISHER_VERIFY_KEY: this.verifyKey,
            OPENCEO_PUBLISHER_NODE: process.execPath,
          },
        },
      );
      let output = "";
      const timer = setTimeout(
        () => {
          child.kill();
          reject(new Error("publisher.timeout"));
        },
        action === "publish" ? 900_000 : 120_000,
      );
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (part: string) => {
        output += part;
        if (output.length > 1024 * 1024) {
          child.kill();
          reject(new Error("publisher.response_too_large"));
        }
      });
      // stderr may contain local path/account information: never return it to AI.
      child.stderr.resume();
      child.on("error", () => {
        clearTimeout(timer);
        reject(new Error("publisher.could_not_start"));
      });
      child.on("close", () => {
        clearTimeout(timer);
        try {
          const result = JSON.parse(output) as {
            ok?: boolean;
            code?: string;
            value?: unknown;
          };
          if (!result.ok)
            reject(
              new Error(
                /^[a-z0-9_.]{1,80}$/u.test(result.code ?? "")
                  ? result.code
                  : "publisher.failed",
              ),
            );
          else resolve(result.value);
        } catch {
          reject(new Error("publisher.response_invalid"));
        }
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(
        JSON.stringify({
          action,
          actor,
          args,
          ...(receipt ? { owner_receipt: receipt } : {}),
        }),
      );
    });
  }
}

export const PUBLISHER_SYSTEM: PublisherActor = {
  id: "openceo-system",
  name: "OpenCEO",
  tool: "system",
  model: "",
  model_source: "configured",
  agency: "",
  run_id: "",
};
