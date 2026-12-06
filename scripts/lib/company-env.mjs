/**
 * The environment the company's parts are started with (ADR 0101).
 *
 * This window's own Claude Code variables must not reach employees' runs, so
 * every CLAUDE* variable, CLAUDECODE and ANTHROPIC_BASE_URL is removed first.
 * CLAUDE_CODE_ARTIFACT=1 is then added back on its own: Mind Atlas's bridge
 * copies its environment into each employee's Claude Code, and with this
 * variable Claude Code offers the Artifact tools. It is not in Claude Code's
 * public documentation (checked 2026-10-29).
 */
export function companyEnv(source) {
  const env = { ...source };
  for (const name of Object.keys(env)) {
    if (/^(CLAUDE|CLAUDECODE$|ANTHROPIC_BASE_URL$)/u.test(name))
      delete env[name];
  }
  env.CLAUDE_CODE_ARTIFACT = "1";
  // Each part keeps its own port: a PORT left in this window would otherwise
  // move the bridge and Mind Atlas off the ports the office looks for.
  delete env.PORT;
  return env;
}
