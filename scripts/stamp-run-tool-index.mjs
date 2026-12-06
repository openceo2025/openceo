import { writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { runSource } from "../packages/integrations/company/src/run-source.ts";
const root = resolve(process.argv[2] ?? ".");
const source = await runSource(root);
if (source.status !== "known")
  throw new Error("Cannot establish index source identity.");
await writeFile(
  join(root, ".codegraph-openceo", "openceo-source.json"),
  `${JSON.stringify({ schemaVersion: 1, at: new Date().toISOString(), source }, null, 2)}\n`,
  "utf8",
);
