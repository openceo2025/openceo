# Notes for Codex engineers

OpenCEO runs its employees' work by driving `codex app-server` on Windows, through the bridge in [Mind Atlas](https://github.com/openceo2025/mind-atlas). This page says how, what was observed on the way, and what could not be found out. Each observation links to the decision record that holds the CLI version, the date and the evidence. The records are in Japanese.

## How OpenCEO uses Codex

- **One shared app-server.** Every employee's run is a thread in the same `codex app-server` process, started with `thread/start` or carried on with `thread/resume`. OpenCEO never stops the process; the owner's stop is `turn/interrupt` for that turn ([0114](decisions/0114-the-owners-stop-and-a-larger-pairing-number.md)).
- **Only the app-server route.** OpenCEO starts a Codex run only when the bridge reports the app-server route as available, and ends the run as failed if it reports a fallback to another route ([0049](decisions/0049-owner-room-and-company-through-mind-atlas.md)).
- **Nothing written to the user's configuration.** Tools for a run (read-only MCP servers for Mind Atlas, code search, R10's memory) are given in the thread's `config` at `thread/start`; `~/.codex/config.toml` is left alone ([0059](decisions/0059-employees-work-in-mind-atlas.md), [0135](decisions/0135-run-scoped-optional-tools.md)).
- **Instructions over JSON-RPC.** The employee's instructions go over the app-server's standard input and not on a command line ([0139](decisions/0139-instructions-off-the-command-line-and-missed-starts.md)).
- **Sandbox and approvals per run.** A conversation starts as `read-only` with approval policy `never`. Work on a project runs as `workspace-write` with approval policy `untrusted`, and each request for approval is shown to the owner in the office, who can also have OpenCEO answer yes to all of them ([0064](decisions/0064-real-work-with-approvals.md), [0147](decisions/0147-owner-auto-approve-switch.md)).
- **Models from the app-server.** The models offered at a desk are what `model/list` returns from the binary that will run the work ([0143](decisions/0143-r10-on-demand-models-and-current-codex.md)).
- **Plan windows from the app-server.** The office shows the five-hour and weekly windows from `account/rateLimits/read`. When a window runs out, the employees on that plan rest until it comes back and their work carries on by a schedule ([0061](decisions/0061-usage-strip.md), [0110](decisions/0110-the-owners-notes-of-11-02-to-11-05.md)).

## What was observed

- **Two CLIs on one PC listed different models.** The bridge ran the CLI bundled with the VS Code extension (0.162) while the Codex app was 0.171, so `model/list` and the app disagreed. The launcher now passes the installed app's CLI to the bridge ([0143](decisions/0143-r10-on-demand-models-and-current-codex.md)).
- **Runs started by another client appear as unread in the Codex desktop app.** Threads started through the app-server are kept in the same `~/.codex` and counted as unread on the taskbar. Archiving removed them from the list and left the unread mark; OpenCEO now has the bridge mark a thread read and then archive it ([0146](decisions/0146-employee-codex-threads-archived.md)).
- **An older route retried with `danger-full-access`.** When the Windows sandbox failed to initialise, the bridge's older, non-app-server route retried without a sandbox. OpenCEO does not take that route at all ([0049](decisions/0049-owner-room-and-company-through-mind-atlas.md)).
- **A request for approval does not outlive the client.** When OpenCEO restarts, a turn waiting for approval is lost. A booked restart therefore interrupts such turns first and starts them again two minutes after the restart, where the approval is asked again ([0150](decisions/0150-a-booked-restart.md)).

## What we would like to know

1. **Concurrency.** How many threads with turns in progress does one app-server on Windows handle well? Is one shared process the intended shape for twenty or more concurrent runs, or one process per run?
2. **Consumption on an Enterprise workspace.** Where can a client read what a thread or a turn consumed (credits or tokens)? What does `account/rateLimits/read` return for a workspace billed by credits and not by windows?
3. **Sandbox initialisation on Windows.** Under which conditions does it fail, and how should a client tell that from other failures, so that it can stop and never run without a sandbox?
4. **Managed configuration.** How does the `config` given at `thread/start` combine with requirements an administrator enforces? Which keys can a thread not override?
5. **Threads that are not the user's own.** Is there a supported way to start a thread that the desktop app does not count as unread, in place of marking it read and archiving it?
6. **Approvals across a client restart.** Can a client reconnect to a turn that is waiting for approval and answer it?
7. **Handing work to Codex cloud.** Can a local orchestrator start a cloud task for the same account and read its result, to go past what one PC can run at once?
8. **Protocol stability.** OpenCEO reads the schema from `codex app-server generate-json-schema`. Which parts of the protocol are meant to be stable for outside clients?

## Where the code is

- `packages/integrations/company/src/bridge.ts`: what OpenCEO asks of the bridge (`startRun`, events, approvals, interrupt).
- `packages/integrations/company/src/service.ts`: turns, approvals, schedules, carrying on after a limit.
- `packages/integrations/company/src/codex-models.ts`: the model list.
- `scripts/lib/company-codex.mjs`: which Codex binary the company runs.
- The app-server client itself is in Mind Atlas's bridge.
