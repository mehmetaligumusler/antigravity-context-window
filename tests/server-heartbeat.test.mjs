import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStatsPayload, formatTerminalReport } from '../server.mjs';
import { setHeartbeatEnabled } from '../src/heartbeat-state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hb-server-'));
}

test('hooks.json matches Antigravity PreToolUse and Stop contract', () => {
  const hooksPath = path.join(REPO_ROOT, 'hooks.json');
  const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));
  const entry = hooks['context-window-cache-heartbeat'];
  assert.ok(entry, 'missing context-window-cache-heartbeat entry');

  assert.ok(Array.isArray(entry.PreToolUse));
  assert.equal(entry.PreToolUse[0].matcher, 'run_command');
  assert.equal(entry.PreToolUse[0].hooks[0].type, 'command');
  assert.equal(entry.PreToolUse[0].hooks[0].command, 'node ./heartbeat_hook.mjs');

  assert.ok(Array.isArray(entry.Stop));
  assert.equal(entry.Stop[0].type, 'command');
  assert.equal(entry.Stop[0].command, 'node ./heartbeat_hook.mjs');
});

test('buildStatsPayload and formatTerminalReport reflect HEARTBEAT_STATE_PATH toggles', async () => {
  const dir = makeTempDir();
  const prevStatePath = process.env.HEARTBEAT_STATE_PATH;
  const statePath = path.join(dir, 'heartbeat-state.json');
  process.env.HEARTBEAT_STATE_PATH = statePath;

  try {
    const initial = await buildStatsPayload();
    assert.equal(typeof initial.activeSession.heartbeat?.enabled, 'boolean');
    assert.equal(initial.activeSession.heartbeat.enabled, false);
    assert.equal(initial.activeSession.heartbeat.intervalSec, 180);

    if (initial.activeSession.sessionId !== 'none') {
      const targetId = initial.activeSession.sessionId;
      setHeartbeatEnabled(targetId, true, statePath);

      const enabledPayload = await buildStatsPayload(targetId);
      assert.equal(enabledPayload.activeSession.heartbeat.enabled, true);
      const matchingRow = enabledPayload.sessions.find((s) => s.sessionId === targetId);
      assert.ok(matchingRow);
      assert.equal(matchingRow.heartbeat.enabled, true);

      const onReport = formatTerminalReport(enabledPayload.activeSession);
      assert.match(onReport, /Cache Heartbeat: ON \(180s keep-warm\)/);

      setHeartbeatEnabled(targetId, false, statePath);
      const disabledPayload = await buildStatsPayload(targetId);
      assert.equal(disabledPayload.activeSession.heartbeat.enabled, false);
      const offReport = formatTerminalReport(disabledPayload.activeSession);
      assert.match(offReport, /Cache Heartbeat: OFF \(opt-in\)/);
    }

    const syntheticOff = formatTerminalReport({
      sessionId: 'abc12345-test',
      shortId: 'abc12345',
      surface: 'Desktop',
      title: 'Test Session',
      model: 'gemini-pro',
      currentTotal: 1000,
      currentCache: 500,
      currentUncached: 500,
      cacheHitRate: 50,
      lastStepStatus: 'partial',
      sessionCacheHitRate: 50,
      userMessages: 1,
      turns: 1,
      toolCalls: 0,
      totalOutputTokens: 100,
      heartbeat: { enabled: false, intervalSec: 180 },
    });
    assert.match(syntheticOff, /Cache Heartbeat: OFF \(opt-in\)/);

    const syntheticOn = formatTerminalReport({
      sessionId: 'abc12345-test',
      shortId: 'abc12345',
      surface: 'Desktop',
      title: 'Test Session',
      model: 'gemini-pro',
      currentTotal: 1000,
      currentCache: 500,
      currentUncached: 500,
      cacheHitRate: 50,
      lastStepStatus: 'partial',
      sessionCacheHitRate: 50,
      userMessages: 1,
      turns: 1,
      toolCalls: 0,
      totalOutputTokens: 100,
      heartbeat: { enabled: true, intervalSec: 150 },
    });
    assert.match(syntheticOn, /Cache Heartbeat: ON \(150s keep-warm\)/);
  } finally {
    if (prevStatePath === undefined) {
      delete process.env.HEARTBEAT_STATE_PATH;
    } else {
      process.env.HEARTBEAT_STATE_PATH = prevStatePath;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dist/app.html contains set_cache_heartbeat and hb-toggle', () => {
  const htmlPath = path.join(REPO_ROOT, 'dist', 'app.html');
  assert.ok(fs.existsSync(htmlPath), 'dist/app.html missing');
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /set_cache_heartbeat/);
  assert.match(html, /hb-toggle/);
});
