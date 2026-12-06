import fs from "node:fs";
import { reviewCloudPilot } from "./lib/cloud-readiness.mjs";

const file = process.argv[2];
if (!file || process.argv.length !== 3) {
  console.error("Usage: node scripts/cloud-readiness.mjs <plan.json>");
  process.exitCode = 2;
} else {
  try {
    console.log(
      JSON.stringify(
        reviewCloudPilot(JSON.parse(fs.readFileSync(file, "utf8"))),
        null,
        2,
      ),
    );
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "Invalid pilot plan",
    );
    process.exitCode = 1;
  }
}
