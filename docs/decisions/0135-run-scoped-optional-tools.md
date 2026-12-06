# ADR 0135: optional adapters belong to one work run

Status: Accepted. 2026-11-10, requested as part of the adoption implementation.

## Decision

`OPENCEO_RUN_TOOLS_FILE` selects an owner-managed local JSON file (`schemaVersion:
1`, `profiles: []`). No file means no extra tools. Each profile matches exact
employee and project IDs, and its canonical root must equal the actual work
folder. Normal conversations, recorded previews and child rooms receive none.
There is no global CLI registration and no generated instruction-file mutation.
Provider, model, reasoning effort and approval policy stay as before.

Profiles contain `id`, `kind`, `employees`, `projects`, absolute `root`, absolute
`command`, `args`, optional `packageJson`, `maxCalls` (1..40) and `maxChars`
(1,000..80,000). The stdio boundary checks package name/version before starting
CodeGraph 1.6.2 or agent-desktop 1.2.0. It hides vendor server instructions and
every tool outside its allowlist. It uses an argument array and never a shell.

CodeGraph offers only `codegraph_explore`, forces `projectPath` to this work
folder, limits source files to three, each result to 8,000 characters and the
whole run to its context/call budgets. `CODEGRAPH_TELEMETRY=0`, `DO_NOT_TRACK=1`,
`CODEGRAPH_NO_DAEMON=1` and `.codegraph-openceo` isolate its index and process.
Initialize that index in the selected work folder; never run `codegraph install`.
Source freshness notices must be respected. No token, cache, bill or cost saving
is inferred from the logged character counts.

R10 pet memory exports status/search/node only. Astra exports knowledge reads
and excludes additive feedback, PC execution and model-start commands. Search
forces keyword mode, so this adapter does not start an embedding model. Existing
semantic retrieval remains available through Astra's own separately configured
interface. Reference knowledge is revalidated against the current task/screen.

The agent-desktop adapter is a separate, explicitly selected Notepad fixture
profile, never R10's screen-only engine and never a browser publishing recovery
path. It accepts `app: notepad.exe` and one explicit `windowId`. Only snapshot,
click and set-value are exposed. Snapshots always fix app/window/surface; an
action must use a ref from the latest successful snapshot within ten seconds.
An action consumes the refs even on transport uncertainty. No auto retry,
physical input, clipboard, browser, headed mode, arbitrary root or window
selection is exposed. Native session scope and interaction serialization remain;
the wrapper also uses a fixture-action process lease. A stale crash lease needs
inspection, not automatic deletion.

Only tool names, elapsed time, returned character counts and run/profile IDs go
to local `tool-measures`. No raw prompt, source, snapshot or credential is in
these measurements. Native tool artifacts remain local and may contain private
content; they are not exported. Optional adapters are disabled for all current
employees until an exact profile is selected. Passing fake tests or a static
CodeGraph fixture is not desktop/provider validation or a production rollout.

## Source verification

Read the official v1.2.0 Windows/session docs and v1.6.2 README on 2026-11-10.
Installed those pinned packages into this worktree's ignored `artifacts/run-tools`
with install scripts disabled. Queried their real MCP tool schemas without a
desktop snapshot/action or a model call. Agent-desktop uses `window_id`,
`ref_id`, and `desktop_set_value`; CodeGraph currently offers `codegraph_explore`.

Sources: <https://github.com/vercel-labs/agent-desktop/tree/v1.2.0> and
<https://github.com/colbymchenry/codegraph/tree/v1.6.2>.

The setup script installs pinned packages without lifecycle scripts and verifies the bundled desktop checksum. Index mode requires an exact Git worktree root and records HEAD plus tracked/staged/untracked content identity. Query results show current source identity and any difference from that baseline; this is not a claim that the native index is fresh. Native source freshness warnings still apply. The real fixed-version CodeGraph indexed and queried a synthetic one-file project through the wrapper; no AGENTS/CLAUDE files were created, no model was called, and no desktop was observed.
