# ADR 0141: a session the endpoint refuses to read is started anew, and tool search is off away from Anthropic

Status: Accepted. 2026-11-20.

## Authority

The owner, through Kai (secretary), 2026-11-20: Koharu answers only "うまくいきませんでした";
find out why, do what was asked of her, and fix what keeps her from working.
Also asked of Koharu the same day: check that a reminder whose time passed while
OpenCEO was off still fires, and fix it if not.

## What happened

From 2026-11-18, every continued conversation of Koharu (9c2c31eb), Sui
(c7b3b548) and one more DeepSeek-hired employee (d4dcb0a6) failed with

    API Error: 422 Failed to deserialize the JSON body into the target type:
    messages[N].content: unknown variant `tool_definition`, expected `tool_reference`

Their agency is DeepSeek's Anthropic-compatible API
(`https://api.deepseek.com/anthropic`). Claude Code's tool search (deferred
tools, ToolSearch) leaves `tool_definition` blocks in the session; DeepSeek's
endpoint does not know them, so every resumed session is refused before
anything is spent. A new session works until tool search runs again. The
failure came back as the reply text with status `failed`, and OpenCEO kept
resuming the same broken session.

## Decision

1. **Tool search is off away from Anthropic.** The Mind Atlas bridge
   (`scripts/mind-atlas-bridge.mjs`, `applyThirdPartyClaudeDefaults`) sets
   `ENABLE_TOOL_SEARCH=false` for a Claude Code run whose base URL is set and is
   not an Anthropic host (DeepSeek, local models). Tools are declared up front,
   so no `tool_definition` block enters the session.
2. **A refused session is dropped.** When a resumed run fails having spent no
   tokens and said nothing, or said only an endpoint refusal
   (`API Error: 400|422` about deserializing or `messages[...]`), the session is
   forgotten and the same words go as a new conversation, as for a session that
   was gone (the existing path). A refusal that spent tokens is not taken for a
   broken session.
3. **Late reminders.** Checked, not changed: a one-time schedule whose time
   passed while OpenCEO was off is said once at the first minute check after
   start, however late. A repeat is done once if its newest missed time is at
   most 12 hours old (half the beat for one more often than daily), otherwise
   it waits for its next time with a line in the company's conversation
   (ADR 0109). A test now covers the one-time case three days late.

## Consequences

- Both changes take effect only after the bridge and OpenCEO are restarted.
- DeepSeek-hired employees no longer have tool search; their prompt carries
  every tool's definition up front.
