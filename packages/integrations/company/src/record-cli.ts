/**
 * Records finished Mind Atlas runs as recordings the room can play (CO-003).
 *
 * Run on the machine where the bridge runs, after a few conversations:
 *
 *   node packages/integrations/company/src/record-cli.ts \
 *     --out <directory> [--workspace <run's working directory>] <runId>...
 *
 * It reads each run the way the company does — its event stream and its
 * result, by GET, from `OPENCEO_MIND_ATLAS_ORIGIN` (default
 * http://127.0.0.1:8787) — and writes `<directory>/<runId>.json` holding only
 * what `recordingFrom` keeps (INV-016). Point `OPENCEO_RECORDINGS_DIR` at the
 * directory and set `OPENCEO_COMPANY_BRIDGE=recorded` to play them.
 *
 * Paths are kept only relative to `--workspace`; without it, every absolute
 * path is dropped. Nothing is ever sent to the bridge but GET.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { HttpBridge, type RunEvent } from "./bridge.ts";
import { recordingFrom } from "./recorded.ts";

interface Arguments {
  readonly out: string;
  readonly workspace: string | null;
  readonly runIds: readonly string[];
}

function parse(argv: readonly string[]): Arguments | null {
  let out = "";
  let workspace: string | null = null;
  const runIds: string[] = [];
  for (let at = 0; at < argv.length; at += 1) {
    const one = argv[at] ?? "";
    if (one === "--out") out = argv[(at += 1)] ?? "";
    else if (one === "--workspace") workspace = argv[(at += 1)] ?? null;
    else runIds.push(one);
  }
  return out && runIds.length > 0 ? { out, workspace, runIds } : null;
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parse(argv);
  if (!args) {
    process.stderr.write(
      "usage: record-cli.ts --out <directory> [--workspace <dir>] <runId>...\n",
    );
    return 2;
  }
  const bridge = new HttpBridge(
    process.env["OPENCEO_MIND_ATLAS_ORIGIN"]?.trim() || "http://127.0.0.1:8787",
  );
  mkdirSync(args.out, { recursive: true });
  for (const runId of args.runIds) {
    const events: RunEvent[] = [];
    await bridge.follow(runId, (event) => {
      events.push(event);
    });
    const final = await bridge.describe(runId);
    if (!final) {
      process.stderr.write(`${runId}: Mind Atlas does not know this run\n`);
      continue;
    }
    const recording = recordingFrom({
      name: runId,
      provider: final.route.startsWith("codex") ? "codex" : "claude",
      route: final.route,
      workspace: args.workspace,
      events,
      final: { status: final.status, text: final.text, error: final.error },
      recordedAt: new Date().toISOString(),
    });
    const file = join(args.out, `${recording.name}.json`);
    writeFileSync(file, `${JSON.stringify(recording, null, 2)}\n`, "utf8");
    process.stdout.write(
      `${file}: ${String(recording.events.length)} events\n`,
    );
  }
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
