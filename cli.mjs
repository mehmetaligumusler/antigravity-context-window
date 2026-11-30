#!/usr/bin/env node
import { buildStatsPayload, formatTerminalReport } from './server.mjs';

const args = process.argv.slice(2);
const watch = args.includes('--watch') || args.includes('-w');
const sessionArg = args.find((a) => !a.startsWith('-')) || null;

async function printOnce() {
  const payload = await buildStatsPayload(sessionArg);
  if (watch) {
    process.stdout.write('\x1Bc');
  }
  console.log(formatTerminalReport(payload.activeSession));
  if (watch) {
    console.log('\n[Watching every 3s — Ctrl+C to exit]');
  }
}

await printOnce();

if (watch) {
  setInterval(() => {
    printOnce().catch(() => {});
  }, 3000);
}
