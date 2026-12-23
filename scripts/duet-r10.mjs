import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";
import { openDuetSession } from "../packages/integrations/company/src/dot-relay.ts";
import { maxInput, offlineOcr, runEvidence } from "./lib/duet-r10.mjs";
async function input() {
  const chunks = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += c.length;
    if (size > maxInput) throw Error();
    chunks.push(c);
  }
  return JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
  );
}
try {
  const args = process.argv.slice(2);
  let result;
  if (
    args.length === 1 &&
    [
      "sample",
      "fixture-good",
      "fixture-mixed",
      "fixture-reset",
      "fixture-inline",
    ].includes(args[0])
  ) {
    const r = offlineOcr(undefined, args[0]);
    result = r.error
      ? { ok: false, state: r.error }
      : args[0] === "sample"
        ? {
            ok: true,
            state: "synthetic-only",
            matched: true,
            mixedRejected: true,
          }
        : { ok: true, ...r };
  } else if (args.length === 1 && args[0] === "read") {
    result = await runEvidence({ mode: "read" }, await input(), {});
  } else {
    const [folder, account, mode, id] = args;
    if (
      !(mode === "display" && args.length === 3) &&
      !(mode === "prepare" && args.length === 4 && !process.stdout.isTTY)
    )
      throw Error();
    result = await runEvidence(
      { mode, account, id: id ?? null },
      await input(),
      { open: () => openDuetSession(folder) },
    );
  }
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!result.ok) process.exitCode = 1;
} catch {
  process.stdout.write('{"ok":false,"state":"invalid-input"}\n');
  process.exitCode = 1;
}
