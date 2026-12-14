/**
 * The command-line options Claude Code and Codex list in their `--help`, for
 * the start's check (ADR 0163). Read only: `--help` starts no session and
 * sends nothing. A tool that is not installed, or does not answer in time, is
 * simply not read this time.
 */

import { exec } from "node:child_process";

export interface CliOptionsPort {
  /** By provider (`claude`, `codex`): the long options it listed. */
  read(): Promise<Readonly<Record<string, readonly string[]>>>;
}

const TIMEOUT_MS = 20_000;

/** The commands asked, by provider. Fixed words: nothing is put into them. */
const COMMANDS: Readonly<Record<string, string>> = {
  claude: "claude --help",
  codex: "codex --help",
};

/**
 * The long options a `--help` text lists: each line's first `--name`, as the
 * option column puts it (`  -p, --print`, `  --model <model>`).
 */
export function optionsOfHelp(text: string): string[] {
  const found = new Set<string>();
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s+(?:-[A-Za-z0-9], )?(--[A-Za-z0-9][A-Za-z0-9-]*)/u.exec(
      line,
    );
    if (match?.[1]) found.add(match[1]);
  }
  return [...found].sort();
}

function help(command: string): Promise<string> {
  return new Promise((resolve) => {
    // Through the shell, so Windows finds `codex.cmd` as it finds `claude`.
    exec(
      command,
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 2_000_000 },
      (error, stdout) => {
        resolve(error ? "" : String(stdout));
      },
    );
  });
}

export const helpCliOptions: CliOptionsPort = {
  async read() {
    const out: Record<string, readonly string[]> = {};
    for (const [provider, command] of Object.entries(COMMANDS)) {
      const options = optionsOfHelp(await help(command));
      if (options.length > 0) out[provider] = options;
    }
    return out;
  },
};
