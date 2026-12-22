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

## Development

```bash
npm install
npm run build   # bundles src/app.js + CSS into dist/app.html
```
