import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";
import { verifyWindows } from "../packages/integrations/company/src/dot-private.ts";
import { accountCode } from "./lib/duet-gmail-api.mjs";
import { handoff } from "./lib/duet-gmail.mjs";
import { maxInput } from "./lib/duet-r10.mjs";
import { openDuetSession } from "../packages/integrations/company/src/dot-relay.ts";
async function read(limit) {
  const chunks = [];
  let n = 0;
  for await (const c of process.stdin) {
    n += c.length;
    if (n > limit) throw Error();
    chunks.push(c);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks),
  );
}
try {
  const args = process.argv.slice(2);
  let result;
  if (args.length === 1 && args[0] === "account-code") {
    result = { ok: true, account: accountCode((await read(512)).trim()) };
  } else {
    const [folder, account, mode, id] = args;
    if (args.length !== 4 || process.stdin.isTTY) throw Error();
    result = await handoff(
      { mode, account, id },
      JSON.parse(await read(maxInput + 36000)),
      {
        open: async () => {
          await verifyWindows(folder, 0);
          return openDuetSession(folder);
        },
      },
    );
  }
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!result.ok) process.exitCode = 1;
} catch {
  process.stdout.write('{"ok":false,"state":"invalid-input"}\n');
  process.exitCode = 1;
}
