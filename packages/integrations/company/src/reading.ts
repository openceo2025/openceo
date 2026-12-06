import { relativeInside } from "./redact.ts";

/**
 * Whether a shell command only reads files, and which file (CO-011, ADR 0056).
 *
 * Codex reads through its shell — `cat`, `sed -n`, `rg`, `Get-Content` —
 * where Claude Code would reach for `Read`. The owner chose to show such a
 * command as reading, at the shelf its file belongs to, so both kinds of
 * employee look the same when they do the same thing.
 *
 * The command line is read here and nowhere else. What leaves is what the
 * office needs: that it was a read, the reading program's name from the list
 * below, and the file relative to the workspace (INV-016). A command is a read
 * only when every part of it is one of these programs with no option that
 * writes; a redirection, a substitution, a script block, a program not on the
 * list, or anything this file cannot parse makes it a command like any other.
 * A miss shows the terminal, which is what the room did before.
 *
 * Pure string work, like `redact.ts`.
 */

export interface CommandRead {
  /** The reading program's canonical name, such as `Get-Content`. */
  readonly tool: string;
  /** The file or folder read, relative to the workspace, or null. */
  readonly path: string | null;
}

interface Reader {
  /** The canonical name, then the other names it is called by. */
  readonly names: readonly string[];
  /**
   * `file` reads its first word; `search` takes a pattern first unless an
   * option gave one; `script` (sed) takes a script first in the same way.
   */
  readonly kind: "file" | "search" | "script" | "list";
  /** Options that take the next word as their value. */
  readonly valued?: readonly string[];
  /** Options that name the pattern or script, so no word is the pattern. */
  readonly patterned?: readonly string[];
  /** Options that write, run a program, or are not read well enough here. */
  readonly refused?: RegExp;
  /** PowerShell's options are case-insensitive. */
  readonly caseless?: boolean;
}

const POSIX_SEARCH = [
  "-e",
  "-f",
  "-g",
  "-t",
  "-T",
  "-A",
  "-B",
  "-C",
  "-m",
  "--glob",
  "--type",
  "--max-count",
  "--context",
  "--after-context",
  "--before-context",
  "--regexp",
  "--file",
  "--include",
  "--exclude",
];

const READERS: readonly Reader[] = [
  { names: ["cat"], kind: "file" },
  { names: ["nl"], kind: "file" },
  { names: ["less"], kind: "file" },
  { names: ["more"], kind: "file" },
  { names: ["wc"], kind: "file" },
  { names: ["head"], kind: "file", valued: ["-n", "-c"] },
  { names: ["tail"], kind: "file", valued: ["-n", "-c"] },
  {
    names: ["sed"],
    kind: "script",
    valued: ["-e", "-f", "--expression", "--file"],
    patterned: ["-e", "-f", "--expression", "--file"],
    // sed only prints, unless -i rewrites the file in place.
    refused: /^(?:-[^-]*i|--in-place)/u,
  },
  ...["rg", "grep"].map((name): Reader => ({
    names: [name],
    kind: "search",
    valued: POSIX_SEARCH,
    patterned: ["-e", "-f", "--regexp", "--file", "--files"],
    // A preprocessor runs a program of the agent's choosing on each file.
    refused: /^--pre(?:=|$)/u,
  })),
  { names: ["ls"], kind: "list" },
  { names: ["tree"], kind: "list", valued: ["-L", "-I", "-P"] },
  {
    names: ["find"],
    kind: "list",
    valued: ["-name", "-iname", "-path", "-type", "-maxdepth", "-mindepth"],
    refused: /^-(?:delete|exec|execdir|ok|okdir|fprint|fprintf|fls)/u,
  },
  {
    names: ["Get-Content", "gc", "type"],
    kind: "file",
    valued: [
      "-path",
      "-literalpath",
      "-totalcount",
      "-head",
      "-first",
      "-tail",
      "-last",
      "-encoding",
      "-readcount",
      "-delimiter",
    ],
    caseless: true,
  },
  {
    names: ["Get-FileHash"],
    kind: "file",
    valued: ["-algorithm", "-literalpath", "-path"],
    caseless: true,
  },
  {
    names: ["Select-String", "sls"],
    kind: "search",
    valued: [
      "-path",
      "-literalpath",
      "-pattern",
      "-context",
      "-encoding",
      "-include",
      "-exclude",
    ],
    patterned: ["-pattern"],
    caseless: true,
  },
  {
    names: ["Test-Path"],
    kind: "list",
    valued: ["-path", "-literalpath", "-pathtype", "-filter"],
    caseless: true,
  },
  {
    names: ["Get-ChildItem", "gci", "dir"],
    kind: "list",
    valued: [
      "-path",
      "-literalpath",
      "-filter",
      "-include",
      "-exclude",
      "-depth",
    ],
    caseless: true,
  },
];

/** Programs that only shape what a reader printed, after a pipe. */
const FILTERS = new Set([
  "head",
  "tail",
  "wc",
  "sort",
  "uniq",
  "cut",
  "nl",
  "select-object",
  "select",
  "sort-object",
  "measure-object",
  "out-string",
  "format-list",
  "format-table",
]);

/** Options with which a filter writes a file. */
const WRITING_FILTER = /^(?:-o|--output|-filepath|-outfile)/iu;

/** Redirections that only throw an error stream away. */
const HARMLESS = /^(?:2>&1|2>\/dev\/null|2>\$null|2>nul)$/iu;

const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const POWERSHELLS = new Set(["powershell", "pwsh"]);
const SEPARATORS = new Set(["|", "||", "&&", ";"]);

/**
 * The read a command is, or null when it is anything else.
 *
 * `command` is a command line or its words; `cwd` is where it ran, when the
 * bridge says.
 */
export function commandRead(
  command: unknown,
  cwd: unknown,
  workspace: string | null,
): CommandRead | null {
  const words =
    typeof command === "string"
      ? split(command)
      : Array.isArray(command) &&
          command.every((one) => typeof one === "string")
        ? (command as string[])
        : null;
  if (words === null || words.length === 0) return null;
  const stages = unwrap(words, 0);
  if (stages === null) return null;
  const base = typeof cwd === "string" && cwd.trim() !== "" ? cwd : null;
  let found: CommandRead | null = null;
  for (const [index, stage] of stages.entries()) {
    const program = programOf(stage[0] ?? "");
    const reader = READERS.find((one) =>
      one.names.some((name) => name.toLowerCase() === program),
    );
    if (reader) {
      const target = targetOf(reader, stage.slice(1));
      if (target === undefined) return null;
      found ??= {
        tool: reader.names[0] as string,
        path: target === null ? null : inside(target, base, workspace),
      };
    } else if (
      index === 0 ||
      !FILTERS.has(program) ||
      stage.some((one) => WRITING_FILTER.test(one))
    ) {
      return null;
    }
  }
  return found;
}

/**
 * Whether a command only reads (ADR 0068): every part is one of the readers
 * above, a filter after a pipe, or git asked only to show something. Work
 * does not ask the owner about such a command, because employees may read
 * anything on this PC (ADR 0058). Anything this file cannot parse is not.
 */
export function onlyReads(command: unknown): boolean {
  return kindOf(command) === "read";
}

/**
 * What a command is, for work in a project (ADR 0069): `read` when it only
 * reads, `check` when it also runs the project's tests or the project's own
 * scripts with node, or null for anything else. A check is allowed without
 * asking only in the project's folder; the caller sees to that.
 */
export function kindOf(command: unknown): "read" | "check" | null {
  const words =
    typeof command === "string"
      ? split(command)
      : Array.isArray(command) &&
          command.every((one) => typeof one === "string")
        ? (command as string[])
        : null;
  if (words === null || words.length === 0) return null;
  if (typeof command === "string" && readsAfterCd(command, words))
    return "read";
  const stages = unwrap(words, 0);
  if (stages === null) return null;
  let checks = false;
  for (const [index, stage] of stages.entries()) {
    if (readStage(stage, index)) continue;
    if (checkStage(stage)) {
      checks = true;
      continue;
    }
    return null;
  }
  return checks ? "check" : "read";
}

/**
 * A literal local directory change followed by reads. In
 * particular, changing directory must never move a project check elsewhere.
 */
function readsAfterCd(command: string, words: readonly string[]): boolean {
  if (words[0] !== "cd" || (words[2] !== "&&" && words[2] !== ";"))
    return false;
  const directory = words[1] ?? "";
  if (
    !/^(?:[A-Za-z]:\/|\/(?!\/))?[\p{L}\p{N} ._/-]+$/u.test(directory) ||
    directory.startsWith("-") ||
    directory.startsWith("//") ||
    /[\\$`{}()<>*?[\]\r\n]/u.test(
      command.replace(/2>(?:&1|\/dev\/null)(?=[\s;|&]|$)/gu, ""),
    )
  )
    return false;
  const pipeline = words.slice(3);
  if (!/^(?:cat|echo|grep|head|ls|sed|tail|wc)$/u.test(pipeline[0] ?? ""))
    return false;
  const stages = unwrap(pipeline, 0);
  if (!stages) return false;

  return stages.every(([program, ...args]) => {
    switch (program) {
      case "sed":
        return (
          args[0] === "-n" &&
          /^\d+(?:,\d+)?p$/u.test(args[1] ?? "") &&
          args.slice(2).every((one) => !one.startsWith("-"))
        );
      case "grep":
        return args.every(
          (one) =>
            !one.startsWith("-") ||
            /^-(?:[EFHcIilnvwx]+|[ABC]\d*)$/u.test(one) ||
            one === "--",
        );
      case "echo":
        return true;
      case "ls":
        return args.every(
          (one) =>
            !one.startsWith("-") ||
            /^-[A-Za-z]+$/u.test(one) ||
            /^--time-style=(?:long-iso|full-iso|iso|locale)$/u.test(one) ||
            one === "--",
        );
      case "cat":
      case "head":
      case "tail":
      case "wc":
        return args.every(
          (one) =>
            !one.startsWith("-") ||
            /^-[A-Za-z]+$/u.test(one) ||
            /^-\d+$/u.test(one) ||
            one === "--",
        );
      default:
        return false;
    }
  });
}

function readStage(stage: readonly string[], index: number): boolean {
  const program = programOf(stage[0] ?? "");
  if (program === "git") return gitShows(stage.slice(1));
  // Stop at the first error: changes how the rest fails, not what it does.
  if (stage.length === 1 && PREFERENCE.test(stage[0] ?? "")) return true;
  // Printing a heading between reads.
  if (PRINTERS.has(program)) return true;
  const reader = READERS.find((one) =>
    one.names.some((name) => name.toLowerCase() === program),
  );
  if (reader) return targetOf(reader, stage.slice(1)) !== undefined;
  return (
    index > 0 &&
    FILTERS.has(program) &&
    !stage.some((one) => WRITING_FILTER.test(one))
  );
}

/** Package managers whose `test` script runs the project's tests. */
const RUNNERS = new Set(["npm", "pnpm", "yarn"]);

/** node's own options that only shape a test run or a script's output. */
const NODE_OPTIONS =
  /^--(?:test|test-name-pattern=.+|test-reporter=[\w-]+|test-only|no-warnings|enable-source-maps|experimental-strip-types|experimental-test-coverage)$/u;

/** A script of the project's own, by a path inside the folder. */
const SCRIPT =
  /^(?![\\/])(?![A-Za-z]:)(?!.*(?:^|[\\/])\.\.(?:[\\/]|$))[^*?]+\.(?:js|mjs|cjs|ts|mts)$/u;

/**
 * The project's tests (`npm test`, `npm run test:unit`, `node --test`), or
 * one of its scripts run with node (`node cli.js add milk`).
 */
function checkStage(stage: readonly string[]): boolean {
  const program = programOf(stage[0] ?? "").replace(/\.(?:cmd|bat)$/u, "");
  const args = stage.slice(1);
  if (RUNNERS.has(program)) {
    const [first, second] = args;
    const rest = first === "run" ? args.slice(2) : args.slice(1);
    const named =
      first === "test" ||
      first === "t" ||
      (first === "run" && /^test(?::[\w-]+)?$/u.test(second ?? ""));
    // Words after `--` go to the test runner; before it, only quiet.
    const before =
      rest.indexOf("--") < 0 ? rest : rest.slice(0, rest.indexOf("--"));
    return named && before.every((one) => one === "--silent" || one === "-s");
  }
  if (program === "node") {
    let at = 0;
    while (at < args.length && (args[at] as string).startsWith("-")) {
      if (!NODE_OPTIONS.test(args[at] as string)) return false;
      at += 1;
    }
    const script = args[at];
    if (script === undefined) return args.includes("--test");
    return SCRIPT.test(script);
  }
  return false;
}

/** PowerShell's error preference, set before the reads. */
const PREFERENCE =
  /^\$ErrorActionPreference=(?:Stop|Continue|SilentlyContinue)$/iu;

/**
 * Programs that only print their words. The words are literal here: a
 * substitution never got past `split`.
 */
const PRINTERS = new Set(["write-output", "echo", "write-host"]);

/** git subcommands that only show the repository. */
const GIT_SHOWS = new Set([
  "status",
  "diff",
  "log",
  "show",
  "ls-files",
  "rev-parse",
  "blame",
]);

/**
 * Options with which a showing subcommand writes a file or runs a program
 * of the caller's choosing.
 */
const GIT_REFUSED =
  /^--(?:output|ext-diff|exec|upload-pack|open-files-in-pager)/u;

/** git, with only `-C <folder>` and `--no-pager` before a showing subcommand. */
function gitShows(args: readonly string[]): boolean {
  let at = 0;
  while (at < args.length) {
    const word = args[at] as string;
    if (word === "--no-pager") at += 1;
    else if (word === "-C" && args[at + 1] !== undefined) at += 2;
    // Trusting a folder's owner is the only setting accepted here.
    else if (word === "-c" && /^safe\.directory=/u.test(args[at + 1] ?? ""))
      at += 2;
    else break;
  }
  const sub = args[at];
  if (sub === undefined || !GIT_SHOWS.has(sub)) return false;
  return !args.slice(at + 1).some((one) => GIT_REFUSED.test(one));
}

/** Words of a command line, with `|`, `||`, `&&` and `;` as their own words. */
function split(line: string, powershell = false): string[] | null {
  const words: string[] = [];
  let word = "";
  let quoted = false;
  const flush = () => {
    if (word !== "" || quoted) words.push(word);
    word = "";
    quoted = false;
  };
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at] as string;
    if (char === "'") {
      const end = line.indexOf("'", at + 1);
      if (end < 0) return null;
      word += line.slice(at + 1, end);
      quoted = true;
      at = end;
    } else if (char === '"') {
      let end = at + 1;
      for (; end < line.length && line[end] !== '"'; end += 1) {
        // In PowerShell a backtick escapes the next character, such as `n.
        if (powershell && line[end] === "`" && end + 1 < line.length) {
          end += 1;
          word += line[end];
          continue;
        }
        // A substitution inside double quotes still runs.
        if (line[end] === "`" || line.startsWith("$(", end)) return null;
        if (line[end] === "\\" && line[end + 1] === '"') end += 1;
        word += line[end];
      }
      if (end >= line.length) return null;
      quoted = true;
      at = end;
    } else if (char === " " || char === "\t") {
      flush();
    } else if (char === "&" && word.endsWith(">")) {
      word += char;
    } else if (char === "|" || char === "&" || char === ";") {
      flush();
      const pair = line.slice(at, at + 2);
      if (pair === "||" || pair === "&&") {
        words.push(pair);
        at += 1;
      } else if (char === "&") {
        // A lone & runs something in the background.
        return null;
      } else {
        words.push(char);
      }
    } else if ("`{}()<\n\r".includes(char) || line.startsWith("$(", at)) {
      return null;
    } else {
      word += char;
    }
  }
  flush();
  return words;
}

/** The stages of a command, through `bash -lc`, `pwsh -Command` and `cmd /c`. */
function unwrap(words: readonly string[], depth: number): string[][] | null {
  if (depth > 3 || words.length === 0) return null;
  const program = programOf(words[0] as string);
  if (SHELLS.has(program)) {
    const flag = words.findIndex(
      (one, at) => at > 0 && /^-[a-z]*c$/u.test(one),
    );
    if (flag < 0 || flag + 2 !== words.length) return null;
    const next = split(words[flag + 1] as string);
    return next === null ? null : unwrap(next, depth + 1);
  }
  if (POWERSHELLS.has(program)) {
    const flag = words.findIndex(
      (one, at) => at > 0 && /^-(?:c|command)$/iu.test(one),
    );
    if (flag < 0) return null;
    const next = split(words.slice(flag + 1).join(" "), true);
    return next === null ? null : unwrap(next, depth + 1);
  }
  if (program === "cmd") {
    const flag = words.findIndex((one, at) => at > 0 && /^\/c$/iu.test(one));
    return flag < 0 ? null : unwrap(words.slice(flag + 1), depth + 1);
  }
  const stages: string[][] = [[]];
  for (const word of words) {
    if (SEPARATORS.has(word)) {
      stages.push([]);
    } else if (word.includes(">")) {
      if (!HARMLESS.test(word)) return null;
    } else {
      (stages.at(-1) as string[]).push(word);
    }
  }
  return stages.some((one) => one.length === 0) ? null : stages;
}

/** A program's name without its folder or `.exe`, in lower case. */
function programOf(word: string): string {
  const name = word.replace(/\\/gu, "/").split("/").at(-1) ?? "";
  return name.replace(/\.exe$/iu, "").toLowerCase();
}

/**
 * The first file a reader names: a word, null when it names none, or
 * undefined when the words make it something other than a read.
 */
function targetOf(
  reader: Reader,
  args: readonly string[],
): string | null | undefined {
  const keyOf = (word: string) => {
    const name = word.split("=")[0] as string;
    return reader.caseless ? name.toLowerCase() : name;
  };
  const positional: string[] = [];
  let given: string | null = null;
  let patterned = false;
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at] as string;
    if (word === "--") {
      positional.push(...args.slice(at + 1));
      break;
    }
    if (!word.startsWith("-") || word.length === 1) {
      positional.push(word);
      continue;
    }
    if (reader.refused?.test(word)) return undefined;
    const key = keyOf(word);
    if (reader.patterned?.includes(key)) patterned = true;
    if (reader.valued?.includes(key) && !word.includes("=")) {
      at += 1;
      const value = args[at];
      if (value === undefined) return undefined;
      if (key === "-path" || key === "-literalpath") given ??= value;
    }
  }
  const named =
    (reader.kind === "search" || reader.kind === "script") && !patterned
      ? positional.slice(1)
      : positional;
  if (reader.kind === "script" && !patterned && positional.length === 0) {
    return undefined;
  }
  return given ?? named[0] ?? null;
}

/** A reader's word as a path inside the workspace, or null. */
function inside(
  target: string,
  cwd: string | null,
  workspace: string | null,
): string | null {
  const slashed = target.replace(/\\/gu, "/");
  const absolute = /^(?:\/|[A-Za-z]:\/|~)/u.test(slashed);
  if (absolute || cwd === null) return relativeInside(target, workspace);
  return relativeInside(`${cwd.replace(/[\\/]+$/u, "")}/${slashed}`, workspace);
}
