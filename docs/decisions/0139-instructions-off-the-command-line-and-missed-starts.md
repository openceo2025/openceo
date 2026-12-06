# ADR 0139: a run's instructions never ride on the command line, and a scheduled run that cannot start calls the owner

Status: Accepted. 2026-11-15.

## Authority

The owner, through Kai (secretary), 2026-11-15: an employee's start fails with
spawn ENAMETOOLONG; find the cause and fix it so that length can never make a
start fail again, pass long instructions by file or standard input, tell the
owner when a scheduled run fails at its start, and merge to main (no push, no
restart).

## What happened

Riku's daily 19:00 JST schedule of 2026-11-15 (turn f9f0a18c, run a9cf7404)
failed 0.6 s after it began. The bridge's journal for the run says
`start_failed: spawn ENAMETOOLONG`, before any process existed. The 13:00 run of
the same day and the 19:00 run the day before had started.

The Claude Code adapter in Mind Atlas (`scripts/agent-runtime/claude-adapter.mjs`)
put the run's instructions, the employee's whole brief, on the command line with
`--append-system-prompt`, bounded at 60,000 characters. Windows refuses a command
line over 32,767 UTF-16 characters, and Node then throws ENAMETOOLONG from
`spawn` at once (measured on this PC: 32,000 ASCII characters start, 32,800 do
not; Japanese counts one per character). Riku's open work states alone were
about 15,300 characters of JSON; with memory, the organization table and posting
lines the brief passes 32,767. The instructions themselves are not kept anywhere,
so the exact length of that run's brief is not known.

The failed turn was in the office's inbox, but `attentionCalls` called only
completed replies, so no Windows notification or phone push went out, and the
run was noticed only later, at 0 posts.

## Decision

1. **Instructions go in a file.** The Claude adapter writes the instructions to
   a file of the run's own (the OS temp folder, `mind-atlas-claude-instructions`)
   and passes `--append-system-prompt-file <path>`. Claude Code 2.1.317 reads it
   (checked live with a 36,000-character file). The file is removed when the run
   ends. The prompt already went on standard input. Codex receives its developer
   instructions over the app-server's JSON-RPC on standard input, and the older
   `runClaudeCode` path sends its prompt on standard input; neither put long
   text on a command line. OpenCEO's own child processes (toast PowerShell,
   Publisher, process list) take short fixed arguments only.
2. **A start that throws ends the run with why.** A spawn that throws at once
   ends the run as `failed` with `start_failed` in the journal, and leaves no
   adapter state or instructions file behind.
3. **A cut is recorded.** The bridge still bounds instructions at 60,000
   characters; when it cuts, the run's journal gets an `instructions_truncated`
   warning with the original length.
4. **A missed start calls the owner.** A new call kind, `missed`, in
   `attention.ts`, which both the server's channels (Windows notification,
   ntfy) and the office use: a schedule whose newest occurrence failed at its
   start and is unread calls once. "At its start": failed, not stopped by the
   owner, no reply, and either no run at all or ended within 60 s of its start
   (`START_FAILURE_MS`). Not while the employee sleeps off a plan's limit
   (ADR 0110 carries that on). The cause stays on this PC: the push to the phone
   names who and which work only (INV-017); the Windows notification also says
   why.
5. **Once per cause.** The call's key names the schedule and the first
   occurrence of an unbroken run of start failures with the same cause (ids and
   numbers removed). A schedule that keeps failing the same way keeps the same
   key, so the watch calls once. A different cause, or a start in between, is a
   new call. Once the owner has read it, a later failure may call again.

## Consequences

- No brief can make a Claude run fail to start by its length.
- An instructions file holds the brief on disk while the run lasts; it is the
  same text the bridge already received, kept under the user's temp folder.
- The 60 s window can call for a run that did start and failed fast with no
  reply (an authentication error, for example). That is also a run that did
  nothing, and worth one call.
