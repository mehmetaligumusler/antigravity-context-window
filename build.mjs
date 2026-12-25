import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const distDir = path.join(__dirname, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const result = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'app.js')],
  bundle: true,
  minify: true,
  format: 'iife',
  write: false,
  platform: 'browser',
  target: ['es2020'],
});

const jsCode = result.outputFiles[0].text;

const css = `
  :root {
    color-scheme: light dark;
  }
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }
  body {
    background: var(--color-background-primary, #0d1117);
    color: var(--color-text-primary, #e6edf3);
    font-family: var(--font-sans, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
    font-size: 13px;
    line-height: 1.4;
    padding: 12px;
    -webkit-font-smoothing: antialiased;
  }
  .loading {
    color: var(--color-text-secondary, #8b949e);
    padding: 24px 8px;
    text-align: center;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 100%;
  }
  .header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }
  .header-left {
    min-width: 0;
    flex: 1;
  }
  .session-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--color-text-primary, #e6edf3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .subtitle {
    color: var(--color-text-secondary, #8b949e);
    font-size: 11px;
    margin-top: 4px;
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .surface-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    color: var(--color-text-secondary, #8b949e);
    background: rgba(128, 128, 128, 0.14);
    border: 1px solid rgba(128, 128, 128, 0.28);
    flex-shrink: 0;
  }
  .orch-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    color: #a855f7;
    background: rgba(168, 85, 247, 0.14);
    border: 1px solid rgba(168, 85, 247, 0.3);
    flex-shrink: 0;
  }
  .model-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    color: #3b82f6;
    background: rgba(59, 130, 246, 0.14);
    border: 1px solid rgba(59, 130, 246, 0.28);
    max-width: 180px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .short-id-btn {
    background: transparent;
    border: none;
    color: var(--color-text-secondary, #8b949e);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 10px;
    cursor: pointer;
    padding: 1px 4px;
    border-radius: 4px;
  }
  .short-id-btn:hover {
    background: rgba(128, 128, 128, 0.16);
    color: var(--color-text-primary, #e6edf3);
  }
  .live-badge {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    border: 1px solid var(--color-border-primary, #30363d);
    background: var(--color-background-secondary, #161b22);
    color: var(--color-text-secondary, #8b949e);
    cursor: pointer;
    flex-shrink: 0;
  }
  .live-badge.active {
    color: #10b981;
    border-color: rgba(16, 185, 129, 0.35);
    background: rgba(16, 185, 129, 0.1);
  }
  .live-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }
  .kicker {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: var(--color-text-secondary, #8b949e);
    text-transform: uppercase;
  }
  .meter-section {
    background: var(--color-background-secondary, #161b22);
    border: 1px solid var(--color-border-primary, #30363d);
    border-radius: 10px;
    padding: 11px 12px;
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .meter-kicker-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .step-delta {
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: var(--color-text-secondary, #8b949e);
  }
  .delta-compacted {
    color: #f59e0b;
    font-weight: 600;
  }
  .meter-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .limit-wrap {
    display: flex;
    align-items: baseline;
    gap: 5px;
    font-variant-numeric: tabular-nums;
  }
  .pct-readout {
    font-size: 23px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .limit-static {
    color: var(--color-text-secondary, #8b949e);
    font-size: 12px;
  }
  .pct-pill {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 6px;
    color: #10b981;
    background: rgba(16, 185, 129, 0.14);
    border: 1px solid rgba(16, 185, 129, 0.3);
    font-variant-numeric: tabular-nums;
  }
  .progress-track {
    height: 7px;
    width: 100%;
    background: rgba(128, 128, 128, 0.16);
    border-radius: 999px;
    overflow: hidden;
    display: flex;
  }
  .progress-cache {
    height: 100%;
    background: #10b981;
    transition: width 0.3s ease;
  }
  .progress-uncached {
    height: 100%;
    background: #3b82f6;
    transition: width 0.3s ease;
  }
  .breakdown-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--color-text-secondary, #8b949e);
    gap: 6px;
    flex-wrap: wrap;
  }
  .breakdown-left {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    color: var(--color-text-secondary, #8b949e);
  }
  .legend-item strong,
  .breakdown-free strong {
    color: var(--color-text-primary, #e6edf3);
    font-weight: 600;
  }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    display: inline-block;
  }
  .dot.cache { background: #10b981; }
  .dot.fresh { background: #3b82f6; }

  .dual-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }
  .cache-card {
    background: var(--color-background-secondary, #161b22);
    border: 1px solid var(--color-border-primary, #30363d);
    border-radius: 10px;
    padding: 10px 11px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .cache-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }
  .status-badge {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    white-space: nowrap;
  }
  .badge-green {
    color: #10b981;
    background: rgba(16, 185, 129, 0.14);
    border: 1px solid rgba(16, 185, 129, 0.3);
  }
  .badge-amber {
    color: #f59e0b;
    background: rgba(245, 158, 11, 0.14);
    border: 1px solid rgba(245, 158, 11, 0.3);
  }
  .badge-blue {
    color: #3b82f6;
    background: rgba(59, 130, 246, 0.14);
    border: 1px solid rgba(59, 130, 246, 0.3);
  }
  .badge-muted,
  .badge-neutral {
    color: var(--color-text-secondary, #8b949e);
    background: rgba(128, 128, 128, 0.12);
    border: 1px solid rgba(128, 128, 128, 0.22);
  }
  .cache-big {
    font-size: 20px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .mini-track {
    height: 4px;
    width: 100%;
    border-radius: 999px;
    background: rgba(128, 128, 128, 0.16);
    overflow: hidden;
    display: flex;
  }
  .mini-cache {
    height: 100%;
    background: #10b981;
  }
  .mini-fresh {
    height: 100%;
    background: #3b82f6;
  }
  .cache-sub {
    font-size: 10px;
    color: var(--color-text-secondary, #8b949e);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }

  .card-section {
    background: var(--color-background-secondary, #161b22);
    border: 1px solid var(--color-border-primary, #30363d);
    border-radius: 10px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .cw-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .cw-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .cw-status {
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cw-hot { color: #10b981; }
  .cw-warm { color: #f59e0b; }
  .cw-cold { color: var(--color-text-secondary, #8b949e); }
  .cw-time {
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--color-text-primary, #e6edf3);
    flex-shrink: 0;
  }
  .cw-bar-track {
    height: 4px;
    width: 100%;
    border-radius: 999px;
    background: rgba(128, 128, 128, 0.16);
    overflow: hidden;
  }
  .cw-bar-fill {
    height: 100%;
    transition: width 0.5s linear;
  }
  .cw-bar-hot { background: #10b981; }
  .cw-bar-warm { background: #f59e0b; }
  .cw-bar-cold { background: #64748b; }
  .cw-critical { color: #ef4444; }
  .cw-bar-critical {
    background: #ef4444;
    animation: cw-blink 1s steps(2, start) infinite;
  }
  .cw-section-critical {
    border-color: rgba(239, 68, 68, 0.55);
    box-shadow: 0 0 0 1px rgba(239, 68, 68, 0.3);
  }
  .cw-section-critical .cw-time { color: #ef4444; }
  @keyframes cw-blink {
    to {
      visibility: hidden;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .cw-bar-critical {
      animation: none;
    }
  }
  .cw-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
  }
  .cw-footer strong,
  .cw-extra strong {
    color: var(--color-text-primary, #e6edf3);
    font-weight: 600;
  }
  .cw-extra {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 10px;
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
    padding-top: 2px;
    border-top: 1px dashed rgba(128, 128, 128, 0.2);
  }
  .cw-heartbeat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .cw-heartbeat-meta {
    font-size: 11px;
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
  }
  .hb-toggle,
  .hb-row-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    border-radius: 999px;
    font-size: 10px;
    font-weight: 600;
    cursor: pointer;
    flex-shrink: 0;
    border: 1px solid var(--color-border-primary, #30363d);
    background: rgba(128, 128, 128, 0.12);
    color: var(--color-text-secondary, #8b949e);
    transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
  }
  .hb-toggle {
    padding: 2px 8px;
  }
  .hb-row-btn {
    width: 26px;
    height: 22px;
    padding: 0;
    opacity: 0.72;
  }
  .hb-toggle.off:hover:not(:disabled),
  .hb-row-btn.off:hover:not(:disabled) {
    background: rgba(128, 128, 128, 0.22);
    color: var(--color-text-primary, #e6edf3);
    opacity: 1;
  }
  .hb-toggle.on,
  .hb-row-btn.on {
    color: #f97316;
    background: rgba(249, 115, 22, 0.16);
    border-color: rgba(249, 115, 22, 0.42);
    opacity: 1;
  }
  .hb-toggle.on:hover:not(:disabled),
  .hb-row-btn.on:hover:not(:disabled) {
    background: rgba(249, 115, 22, 0.24);
  }
  .hb-toggle:disabled,
  .hb-row-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .sessions-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .session-row {
    display: flex;
    align-items: center;
    gap: 6px;
    border-radius: 7px;
    padding: 4px 6px;
    background: rgba(128, 128, 128, 0.08);
    border: 1px solid transparent;
  }
  .session-row:hover {
    background: rgba(128, 128, 128, 0.14);
  }
  .session-row.current {
    background: rgba(59, 130, 246, 0.1);
    border-color: rgba(59, 130, 246, 0.3);
  }
  .session-row-select {
    flex: 1;
    min-width: 0;
    background: transparent;
    border: none;
    color: inherit;
    font: inherit;
    text-align: left;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 1px 2px;
    cursor: pointer;
  }
  .session-row-title {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    flex: 1;
  }
  .session-row-name {
    font-size: 11px;
    font-weight: 500;
    color: var(--color-text-primary, #e6edf3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .session-row-meta {
    font-size: 10px;
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .follow-active-btn {
    background: rgba(59, 130, 246, 0.14);
    border: 1px solid rgba(59, 130, 246, 0.32);
    color: #3b82f6;
    border-radius: 5px;
    font-size: 10px;
    padding: 2px 6px;
    cursor: pointer;
  }
  .follow-active-btn:hover {
    background: rgba(59, 130, 246, 0.22);
  }
  .comp-track {
    height: 7px;
    width: 100%;
    border-radius: 999px;
    overflow: hidden;
    display: flex;
    background: rgba(128, 128, 128, 0.16);
  }
  .comp-seg { height: 100%; }
  .comp-sys { background: #8b5cf6; }
  .comp-tool { background: #3b82f6; }
  .comp-asst { background: #10b981; }
  .comp-user { background: #f59e0b; }
  .comp-legend {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 4px 8px;
  }
  .dot.sys { background: #8b5cf6; }
  .dot.tool { background: #3b82f6; }
  .dot.asst { background: #10b981; }
  .dot.usr { background: #f59e0b; }

  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .section-title {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--color-text-secondary, #8b949e);
  }
  .section-meta {
    font-size: 11px;
    color: var(--color-text-secondary, #8b949e);
  }
  .trend-legend {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .chart-wrap {
    width: 100%;
    height: 84px;
  }
  .trend-bars {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: flex-end;
    gap: 3px;
    padding-top: 4px;
  }
  .bar-col {
    flex: 1;
    height: 100%;
    display: flex;
    align-items: flex-end;
    min-width: 3px;
    cursor: default;
  }
  .bar-col.compacted .bar-stack {
    outline: 1px solid #f59e0b;
  }
  .bar-col.switched .bar-stack {
    outline: 1px solid #a855f7;
  }
  .bar-stack {
    width: 100%;
    border-radius: 3px 3px 1px 1px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .bar-fresh {
    width: 100%;
    background: #3b82f6;
  }
  .bar-cache {
    width: 100%;
    background: #10b981;
  }
  .empty-chart,
  .empty-spikes {
    font-size: 11px;
    color: var(--color-text-secondary, #8b949e);
    text-align: center;
    padding: 18px 0;
  }

  .models-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .model-row {
    position: relative;
    border-radius: 7px;
    overflow: hidden;
    background: rgba(128, 128, 128, 0.08);
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .model-bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: rgba(16, 185, 129, 0.12);
    pointer-events: none;
  }
  .model-top,
  .model-tokens {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .model-name {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 600;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .active-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: #10b981;
    flex-shrink: 0;
  }
  .model-turns {
    font-size: 10px;
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .model-tokens {
    justify-content: flex-start;
    gap: 10px;
    font-size: 10px;
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
  }
  .model-tokens strong {
    color: var(--color-text-primary, #e6edf3);
    font-weight: 600;
  }

  .spikes-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .spike-row {
    position: relative;
    border-radius: 6px;
    overflow: hidden;
    background: rgba(128, 128, 128, 0.08);
    padding: 5px 8px;
  }
  .spike-bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    background: rgba(59, 130, 246, 0.18);
    pointer-events: none;
  }
  .spike-content {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
  }
  .spike-step {
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .spike-label {
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .spike-delta {
    font-weight: 600;
    color: #3b82f6;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .steps-header-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .toggle-steps-btn {
    background: rgba(128, 128, 128, 0.14);
    border: 1px solid var(--color-border-primary, #30363d);
    color: var(--color-text-primary, #e6edf3);
    border-radius: 5px;
    font-size: 10px;
    padding: 2px 6px;
    cursor: pointer;
  }
  .toggle-steps-btn:hover {
    background: rgba(128, 128, 128, 0.24);
  }
  .steps-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 260px;
    overflow-y: auto;
  }
  .step-row {
    background: rgba(128, 128, 128, 0.08);
    border-radius: 7px;
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .step-main {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
  }
  .step-num {
    color: var(--color-text-secondary, #8b949e);
    font-variant-numeric: tabular-nums;
    font-weight: 600;
  }
  .step-total {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .step-time {
    color: var(--color-text-secondary, #8b949e);
    font-size: 10px;
    font-variant-numeric: tabular-nums;
  }
  .step-tag {
    font-size: 9px;
    font-weight: 600;
    padding: 0 5px;
    border-radius: 4px;
  }
  .step-tag.switch {
    color: #a855f7;
    background: rgba(168, 85, 247, 0.14);
  }
  .step-tag.compact {
    color: #f59e0b;
    background: rgba(245, 158, 11, 0.14);
  }
  .step-rate {
    margin-left: auto;
    font-size: 10px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 5px;
    font-variant-numeric: tabular-nums;
  }
  .rate-green {
    color: #10b981;
    background: rgba(16, 185, 129, 0.14);
  }
  .rate-amber {
    color: #f59e0b;
    background: rgba(245, 158, 11, 0.14);
  }
  .rate-muted {
    color: var(--color-text-secondary, #8b949e);
    background: rgba(128, 128, 128, 0.14);
  }
  .step-sub {
    font-size: 10px;
    color: var(--color-text-secondary, #8b949e);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }
`;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Context Window</title>
  <style>${css}</style>
</head>
<body>
  <div id="app"></div>
  <script>${jsCode}</script>
</body>
</html>
`;

fs.writeFileSync(path.join(distDir, 'app.html'), html, 'utf8');
console.log('Built dist/app.html (' + Buffer.byteLength(html, 'utf8') + ' bytes)');
