import { text } from "node:stream/consumers";
import { exchange } from "../packages/integrations/company/src/dot-relay.ts";
import { duetCommand } from "../packages/integrations/company/src/duet-window.ts";

try {
  const [folder, ...args] = process.argv.slice(2);
  const stdin = ["usage", "observe", "created", "reply"].includes(args[1])
    ? await text(process.stdin)
    : "";
  const body = duetCommand(args, stdin);
  const result = await exchange(folder, body, undefined, "duet");
  console.log(JSON.stringify(result));
  if (!result?.ok) process.exitCode = 1;
} catch {
  console.error(
    "Duet 窓口・入力・期限を確認してください。受取結果が不明なら再発行せず peek で照合してください。",
  );
  process.exitCode = 1;
}
