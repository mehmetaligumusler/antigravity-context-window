# Antigravity Context Window Plugin

A lightweight, 100% local **MCP App** plugin for **Google Antigravity** that displays live context window utilization, prompt-cache efficiency, model breakdown (including Orchestrator), generation speed, subagent usage, context composition, and recent model steps.

## Features

- **Active Context Meter:** Live token count, fill percentage, step-to-step delta (`+Δ` / compaction), and model-aware context limits (`1M` Gemini, `200K` Claude with `1M` auto-scale if exceeded, `128K` GPT-4).
- **Last Step & Session Cache:** Per-step cache hit status (`Warm hit`, `Partial hit`, `Cold start`, `Cache miss`), cumulative session cache hit rate, and `Warm %` (excluding cold turn 1).
- **Documentation-Verified Cache Window:**
  - **Claude:** Official Anthropic 5-minute sliding ephemeral TTL countdown (`MM:SS left`).
  - **Gemini:** Official implicit caching elapsed timer (`MM:SS ago`) with ~5–10m observed window (`Hot / Warm` → `Cooling` → `Likely expired (no fixed TTL)`).
- **Orchestrator & Per-Model Breakdown:** Automatically detects multi-model / Orchestrator sessions and tracks turns, uncached input, cache read, and output tokens per model.
- **Context Breakdown:** Visualizes `System/Schemas`, `Tool Outputs`, `Assistant`, and `User` token distribution.
- **Generation Speed & Subagents:** Tracks output `tok/s` (last & average) and aggregates spawned `invoke_subagent` token usage.
- **Context & Cache Trend + Top Spikes + Recent Model Steps:** Stacked `Cached` vs. `Fresh` bar chart, top 5 largest context spikes, and reverse-chronological step log.

## Installation

### Windows (PowerShell)
```powershell
$dest = "$env:USERPROFILE\.gemini\config\plugins\context-window"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item -Recurse -Force .\* $dest -Exclude .git
Set-Location $dest
npm install --omit=dev
```

### macOS / Linux
```bash
DEST="$HOME/.gemini/config/plugins/context-window"
mkdir -p "$DEST"
cp -R ./* "$DEST/"
cd "$DEST" && npm install --omit=dev
```

## Development

```bash
npm install
npm run build   # bundles src/app.js + CSS into dist/app.html
```
