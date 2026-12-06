// Reads model/list only: no thread, turn, inference or company data is created.
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { companyCodexEnv } from "./lib/company-codex.mjs";

const env = companyCodexEnv(process.env);
const binary = env.MIND_ATLAS_CODEX_BIN;
if (!binary) throw new Error("No installed Codex app CLI was found.");
const child = spawn(binary, ["app-server"], {
  env,
  windowsHide: true,
  stdio: ["pipe", "pipe", "pipe"],
});
let buffer = "";
let id = 0;
const pending = new Map();
child.stderr.resume();
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  const lines = (buffer + chunk).split(/\r?\n/u);
  buffer = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    const waiter = pending.get(message.id);
    if (!waiter) continue;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  }
});
child.on("error", (error) => {
  for (const waiter of pending.values()) waiter.reject(error);
});
const request = (method, params) =>
  new Promise((resolve, reject) => {
    pending.set(++id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
const timeout = globalThis.setTimeout(() => {
  child.kill();
  for (const waiter of pending.values())
    waiter.reject(new Error("Catalog timeout"));
}, 20000);
try {
  const initialized = await request("initialize", {
    clientInfo: { name: "openceo_catalog_check", version: "1.0.0" },
    capabilities: { experimentalApi: true },
  });
  child.stdin.write(
    JSON.stringify({ method: "initialized", params: {} }) + "\n",
  );
  const result = await request("model/list", { limit: 100 });
  const models = result.data
    .filter((one) => !one.hidden)
    .map((one) => ({
      model: one.model,
      label: one.displayName,
      efforts: one.supportedReasoningEfforts.map(
        (effort) => effort.reasoningEffort,
      ),
    }));
  for (const model of ["gpt-6.2-sol", "gpt-6.2-astra"])
    if (!models.some((one) => one.model === model))
      throw new Error(`Not offered by the executing CLI: ${model}`);
  const evidence = {
    observedAt: new Date().toISOString(),
    binary,
    runtime: initialized.userAgent,
    source: "app-server model/list (no inference)",
    models,
  };
  if (process.argv[2])
    writeFileSync(process.argv[2], JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence));
} finally {
  globalThis.clearTimeout(timeout);
  child.stdin.end();
  child.kill();
}
