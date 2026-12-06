import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  assignSkill,
  employeeBrief,
  importSkills,
  initialize,
  listSkills,
  reviewSkill,
} from "./lib/skill-catalog.mjs";

const usage = `Local reviewed skill catalogue (no network, install or execution)
node scripts/skill-catalog.mjs <command> --workspace <absolute existing folder>
  init
  list [--genre manga|image|video|website] [--status reviewed|quarantined]
  import --input <relative metadata.json>
  refresh --input <relative metadata.json>   (same explicit offline import)
  review --id <skill> --digest <sha256> --reviewer <name> --note <review finding>
  assign --roster <relative roster.json> --employee <id> --id <skill> --digest <sha256>
  brief --roster <relative roster.json> --employee <id> [--genre <genre>]
Import always quarantines, even if the same id was reviewed before.
Review is a recorded human/agent finding, not an automatic security audit.
Assignment writes only .openceo-skills manifests; it does not alter live employees.`;

function argumentsFor(args) {
  const [command, ...rest] = args;
  const common = ["workspace"];
  const flags = {
    init: common,
    list: [...common, "genre", "status"],
    import: [...common, "input"],
    refresh: [...common, "input"],
    review: [...common, "id", "digest", "reviewer", "note"],
    assign: [...common, "roster", "employee", "id", "digest"],
    brief: [...common, "roster", "employee", "genre"],
  }[command];
  if (!flags) throw new Error("Unknown command");
  const options = {};
  for (let index = 0; index < rest.length; index += 2) {
    const flag = rest[index];
    const key = flag?.slice(2);
    if (
      !flag.startsWith("--") ||
      !flags.includes(key) ||
      Object.hasOwn(options, key) ||
      rest[index + 1] === undefined ||
      rest[index + 1].startsWith("--")
    ) {
      throw new Error("Unknown, duplicate or missing option");
    }
    options[key] = rest[index + 1];
  }
  for (const key of flags.filter(
    (flag) => !["genre", "status"].includes(flag),
  )) {
    if (!options[key]) throw new Error(`Missing --${key}`);
  }
  return { command, options };
}

try {
  if (["--help", "help"].includes(process.argv[2])) {
    console.log(usage);
  } else {
    const { command, options } = argumentsFor(process.argv.slice(2));
    const now = new Date().toISOString();
    const parameters = { ...options, now, employeeId: options.employee };
    let result;
    if (command === "init") {
      const seed = JSON.parse(
        fs.readFileSync(
          fileURLToPath(
            new URL("../config/skill-catalog.seed.json", import.meta.url),
          ),
          "utf8",
        ),
      );
      result = initialize({ ...parameters, seed });
    } else if (command === "list") result = listSkills(parameters);
    else if (["import", "refresh"].includes(command))
      result = importSkills(parameters);
    else if (command === "review") result = reviewSkill(parameters);
    else if (command === "assign") result = assignSkill(parameters);
    else result = employeeBrief(parameters);
    console.log(
      typeof result === "string" ? result : JSON.stringify(result, null, 2),
    );
  }
} catch (error) {
  // Do not echo paths, imported source text or supplied arguments on failure.
  console.error(
    error instanceof SyntaxError
      ? "Skill catalogue: Invalid JSON metadata."
      : error.code
        ? `Skill catalogue filesystem error (${error.code}).`
        : `Skill catalogue: ${error.message}`,
  );
  process.exitCode = 1;
}
