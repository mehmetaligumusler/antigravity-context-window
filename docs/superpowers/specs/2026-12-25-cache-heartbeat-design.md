# Cache Heartbeat (opt-in, per conversation) — Short Design

Date: 2026-12-25
Status: implemented

## Intent & why

Antigravity's prompt cache (~5 min TTL) goes cold while a long command (build,
tests, deploy) runs, so the next model step re-sends the full conversation.
The community plugin `antigravity-cache-fix` solves this with a PreToolUse/Stop
hook heartbeat, but it is a separate install, fires in every conversation, and
needs Python. We add the same capability inside `context-window`, gated by an
explicit per-conversation toggle in our own panel.

## Goals

- Hook keeps the cache warm (heartbeat every 180 s) while a command runs — but
  only in conversations where the user enabled it.
- Toggle lives in the Context Window panel session list (🔥 button), backed by
  a new MCP tool; the same tool is callable from chat ("enable cache heartbeat
  in this conversation").
- Off by default: no state file entry → hook never injects anything.
- Plugin on/off via Customizations → Plugins keeps working (global kill switch).

## Non-goals / anti-goals

- No auto-enabling for the active conversation (user rejected opt-out modes).
- No Python dependency; single runtime (Node 18+, already required).
- No co-existence guarantee with a separately installed `antigravity-cache-fix`
  (both would inject `NotificationTimeoutSeconds`); README documents "pick one".

## Constraints

- Hooks fire globally; per-conversation scoping must be done inside the hook
  script by matching the command to a conversation and checking the state file.
- Hook payload's conversation identity is not guaranteed → identify the
  conversation by matching `CommandLine` against the newest `transcript.jsonl`
  under `~/.gemini/{antigravity,antigravity-ide,antigravity-cli}/brain/*`.
- Windows runs hook commands via `cmd /c`; `node` must be on PATH (already a
  plugin requirement). `python3`-style Store-stub problems do not apply.

## Approaches considered

1. **Opt-in per conversation (chosen)** — state file of enabled sessionIds;
   hook injects only for those. Full user control; zero surprise. Cost: one
   state file + one MCP tool + one UI button.
2. Auto-on for active conversation, per-conversation opt-out — instant benefit
   but background behavior by default; rejected by user.
3. Single global switch for the active conversation — simplest, but loses the
   per-conversation granularity the user asked for.

## Decided

- New `heartbeat_hook.mjs` (plugin root, Node ESM):
  - `PreToolUse` on `run_command`: skip daemons (`IsDaemon: true`) and
    cancelled commands; resolve conversation via transcript match; if enabled,
    emit `{"decision":"allow","overwrite":{"NotificationTimeoutSeconds":<max-sec>}}`
    only when the existing value is missing, invalid, or longer than ours.
  - `Stop`: if an enabled conversation still has a command running and no open
    timer, ask the agent to `schedule(DurationSeconds=<max-sec>, TimerCondition=...)`
    (mirrors cache-fix's two-layer design; at most one request per stop).
  - Reads state from `heartbeat-state.json` resolved next to the script's own
    path (cwd-independent).
  - `--max-sec <sec>` flag and `HEARTBEAT_MAX_SEC` env override default `180`.
- New `hooks.json` (plugin root): same registrations as cache-fix (PreToolUse
  matcher `run_command`, Stop), command runs the hook with node; cross-platform
  command line follows cache-fix's shell-detection trick.
- `server.mjs`: `set_cache_heartbeat({ sessionId, enabled })` atomically updates
  `heartbeat-state.json`; `get_context_stats` payload gains per-session
  `heartbeat.enabled` so the UI renders current state.
- `src/app.js`: 🔥 toggle per session row (uses the app's existing tool-call
  bridge), rebuild `dist/app.html`.
- README: feature section + "don't run alongside antigravity-cache-fix" note.

## Left to the builder

- Verify live: actual hook payload fields (conversation id may or may not be
  present), cwd Antigravity uses for plugin hook commands, and transcript
  running-command detection details (mirror cache-fix's `heartbeat_hook.py`
  logic where its behavior is proven).
- Timer bookkeeping ("no open timer") details, mirrored from cache-fix.

## Implementation notes

- Antigravity's `hooks.json` contract provides `conversationId`,
  `transcriptPath`, and `artifactDirectoryPath` directly on every hook payload
  (and sets the hook process cwd to the plugin root containing `hooks.json`).
  `heartbeat_hook.mjs` resolves identity from `conversationId`, then falls
  back to extracting the session ID from `transcriptPath` /
  `artifactDirectoryPath` (`brain/<id>`) and `ANTIGRAVITY_CONVERSATION_ID`,
  failing closed (returning `{"decision":"allow"}` with no injection) if no
  enabled ID matches.
- State persistence lives in `src/heartbeat-state.js` and is shared by
  `server.mjs` and `heartbeat_hook.mjs`, pointing at `<plugin_root>/heartbeat-state.json`
  (overridable via `HEARTBEAT_STATE_PATH` for tests).
