# Antigravity Context Window Plugin

A lightweight, 100% local **MCP App** & **CLI** plugin for **Google Antigravity** that tracks live context window utilization, prompt-cache efficiency, model breakdown (including Orchestrator), generation speed, subagent usage, context composition, and recent model steps across **Antigravity Desktop**, **Antigravity IDE**, and **Antigravity CLI (`agy`)**.

---

## Supported Surfaces

| Surface | Transcript & Metadata Source | How It Works |
| :--- | :--- | :--- |
| **Antigravity Desktop** | `~/.gemini/antigravity/` | Full interactive MCP App UI in the right side pane (`Context`) or left sidebar (`Context Window`). |
| **Antigravity IDE** | `~/.gemini/antigravity-ide/` | Discovers the same global plugin (`~/.gemini/config/plugins/context-window/`); works via agent chat & side pane. |
| **Antigravity CLI (`agy`)** | `~/.gemini/antigravity-cli/` | Calling `open_context_window` prints a formatted ASCII progress bar & token report directly in the terminal. |
| **Standalone Terminal / CMD** | All 3 surfaces above | Run `node cli.mjs` (or `node cli.mjs --watch` for 3s live refresh) from any PowerShell, CMD, or bash terminal. |

---

## Features

- **Active Context Meter:** Live token count, fill percentage, step-to-step delta (`+Δ` / compaction), and model-aware context limits (`1M` Gemini, `200K` Claude with automatic `1M` scaling if exceeded, `128K` GPT-4).
- **Last Step & Session Cache:** Per-step cache hit status (`Warm hit`, `Partial hit`, `Cold start`, `Cache miss`), cumulative session cache hit rate, and `Warm %` (excluding cold turn 1).
- **Cache Window (5m TTL):** Antigravity's prompt cache lives for 5 minutes after the last response — live sliding-TTL countdown (`MM:SS left`) for every model, with `Hot` → `Expiring soon` → `Expired` states; the panel and the CLI report flag the final minute (`Expiring in <1m`) so you can send a message before the cache goes cold.
- **Cache Heartbeat (Opt-In Keep-Warm):** Optional per-conversation 180s `PreToolUse` + `Stop` hook (pure Node.js, off by default) that keeps the prompt cache warm during long-running commands. Toggle it per conversation with the **🔥** button in the panel or from chat.
- **Orchestrator & Per-Model Breakdown:** Automatically detects multi-model / Orchestrator sessions and tracks turns, uncached input, cache read, and output tokens per model.
- **Context Breakdown:** Visualizes `System/Schemas`, `Tool Outputs`, `Assistant`, and `User` token distribution.
- **Generation Speed & Subagents:** Tracks output `tok/s` (last & average) and aggregates spawned `invoke_subagent` token usage.
- **Context & Cache Trend + Top Spikes + Recent Model Steps:** Stacked `Cached` vs. `Fresh` bar chart, top 5 largest context spikes, and reverse-chronological step log.

---

## Installation

### Requirements
- **Node.js 18+** available on `PATH`

### Option 1: Windows (PowerShell)
```powershell
git clone https://github.com/mehmetaligumusler/antigravity-context-window.git "$env:USERPROFILE\.gemini\config\plugins\context-window"
Set-Location "$env:USERPROFILE\.gemini\config\plugins\context-window"
npm install --omit=dev
```
*(Or copy the contents of this folder into `%USERPROFILE%\.gemini\config\plugins\context-window` and run `npm install --omit=dev`.)*

### Option 2: macOS / Linux
```bash
mkdir -p ~/.gemini/config/plugins
git clone https://github.com/mehmetaligumusler/antigravity-context-window.git ~/.gemini/config/plugins/context-window
cd ~/.gemini/config/plugins/context-window
npm install --omit=dev
```

### Option 3: Install via Antigravity Agent
Open Antigravity (Desktop, IDE, or `agy` CLI) and paste:
> *"Clone `https://github.com/mehmetaligumusler/antigravity-context-window.git` into `~/.gemini/config/plugins/context-window` and run `npm install --omit=dev`."*

Antigravity discovers `~/.gemini/config/plugins/context-window/plugin.json` automatically without restarting.

---

## Usage

### 1. Antigravity Desktop & Antigravity IDE
- **Right Side Panel:** Click the **`+`** button in the top-right auxiliary pane and select **`Context`**.
- **Left Sidebar:** Click **`Context Window`** in the Plugins section to open it full-page.
- **Via Chat:** Ask the agent *"Open the Context Window monitor"*.
- The panel automatically tracks whichever conversation you are currently viewing (via `annotations/*.pbtxt` `last_user_view_time` and `conversationId` metadata).

### 2. Antigravity CLI (`agy`)
Inside an `agy` session, ask:
> *"Open Context Window"* or *"Show my current context usage"*

The `open_context_window` tool returns a terminal-formatted report with an ASCII progress bar, cache hit stats, model breakdown, speed, and top spikes.

### 3. Standalone Terminal / CMD / PowerShell
From the plugin directory (`~/.gemini/config/plugins/context-window`):
```bash
# Print once
node cli.mjs

# Live watch mode (refreshes every 3 seconds)
node cli.mjs --watch
```
Or via npm script:
```bash
npm run status
```

---

## Cache Heartbeat (Keep-Warm)

Antigravity's prompt cache expires ~5 minutes after the last model step. When a build, test suite, or deploy runs longer than that, the bundled Node.js hook (`hooks.json` + `heartbeat_hook.mjs`) keeps the session warm every `180` seconds — **only for conversations where you turn it on**.

- **Off by default:** Nothing is injected until you opt in per conversation. Enabled IDs are stored in `heartbeat-state.json` next to the plugin files (gitignored).
- **Toggle from the UI:** Click **🔥 On / Off** in the **Cache Window** card for the active conversation, or the **🔥** button on any row in the **Conversations** card. Click a conversation row to inspect it (`Follow active` returns to live tracking).
- **Toggle from chat:** Ask the agent *"Enable cache heartbeat in this conversation"* or *"Disable cache heartbeat in this conversation"*. This calls the `set_cache_heartbeat` MCP tool.
- **How the two-layer hook works:**
  1. `PreToolUse` (`run_command`): Sets `NotificationTimeoutSeconds` to `180` when missing, invalid, or longer than the interval. Shorter valid values and daemons (`IsDaemon: true`) are left untouched.
  2. `Stop`: Replays the transcript and, only if a non-daemon background command already fired its first wake-up and no timer is open, asks the agent to call `schedule(DurationSeconds=180, TimerCondition="<task-id>")`.
- **Interval customization:** Pass `--max-sec <sec>` to both commands in `hooks.json` (overrides `HEARTBEAT_MAX_SEC`, default `180`).
- **Global kill switch:** Turn off the plugin under **Customizations → Plugins** to disable both the monitor and the hook.

> **Compatibility note:** Do **not** run this plugin's heartbeat alongside a separately installed `antigravity-cache-fix` plugin — both hook `run_command` and `Stop` to manage the same `NotificationTimeoutSeconds` and timer state. Pick one.

---

## Development

```bash
npm install
npm run build   # bundles src/app.js + CSS into dist/app.html
npm test        # runs Node unit & subprocess E2E tests
```
