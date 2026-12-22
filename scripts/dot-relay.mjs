import { exchange } from "../packages/integrations/company/src/dot-relay.ts";
import { setTimeout as pause } from "node:timers/promises";
import { text } from "node:stream/consumers";
const [folder, action, id, ...extra] = process.argv.slice(2);
try {
  if (
    !folder ||
    extra.length ||
    ![
      "peek",
      "wait",
      "observe",
      "take",
      "accept",
      "refuse",
      "answer",
      "status",
    ].includes(action) ||
    Boolean(id) !==
      ["take", "accept", "refuse", "answer", "status"].includes(action)
  )
    throw Error();
  const payload = ["observe", "accept", "refuse", "answer"].includes(action)
    ? JSON.parse(await text(process.stdin))
    : undefined;
  let result;
  for (let i = 0; i <= 10; i++) {
    if (i) await pause(500);
    result = await exchange(folder, {
      action: action === "wait" ? "peek" : action,
      id,
      payload,
    });
    if (action !== "wait" || result?.state !== "empty") break;
  }
  console.log(JSON.stringify(result));
  if (!result?.ok) process.exitCode = 1;
} catch {
  console.error(
    "Dot 窓口を確認できません。再送せず社長と ID を照合してください。",
  );
  process.exitCode = 1;
}
