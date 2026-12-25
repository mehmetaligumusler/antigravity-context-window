import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  isHeartbeatEnabled,
  isValidSessionId,
  listEnabledSessionIds,
  parsePositiveInt,
  readHeartbeatState,
  setHeartbeatEnabled,
} from '../src/heartbeat-state.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cw-hb-state-'));
}

test('missing file and corrupt JSON fail safely to disabled', () => {
  const dir = makeTempDir();
  try {
    const missingPath = path.join(dir, 'missing.json');
    assert.equal(isHeartbeatEnabled('conv-1', missingPath), false);
    assert.deepEqual(listEnabledSessionIds(missingPath), []);

    const corruptPath = path.join(dir, 'corrupt.json');
    fs.writeFileSync(corruptPath, '{not valid json', 'utf8');
    assert.equal(isHeartbeatEnabled('conv-1', corruptPath), false);
    assert.deepEqual(listEnabledSessionIds(corruptPath), []);

    const badShapePath = path.join(dir, 'bad-shape.json');
    fs.writeFileSync(badShapePath, JSON.stringify({ enabledSessions: ['conv-1'] }), 'utf8');
    assert.equal(isHeartbeatEnabled('conv-1', badShapePath), false);
    assert.deepEqual(listEnabledSessionIds(badShapePath), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('enable/disable roundtrip isolates sessions and leaves no temp files', () => {
  const dir = makeTempDir();
  try {
    const statePath = path.join(dir, 'heartbeat-state.json');

    const resA = setHeartbeatEnabled('session-alpha', true, statePath);
    assert.equal(resA.sessionId, 'session-alpha');
    assert.equal(resA.enabled, true);
    assert.deepEqual(resA.enabledSessionIds, ['session-alpha']);
    assert.equal(isHeartbeatEnabled('session-alpha', statePath), true);
    assert.equal(isHeartbeatEnabled('session-beta', statePath), false);

    const resB = setHeartbeatEnabled('session-beta', true, statePath);
    assert.equal(resB.enabled, true);
    assert.deepEqual(new Set(resB.enabledSessionIds), new Set(['session-alpha', 'session-beta']));

    const resOffA = setHeartbeatEnabled('session-alpha', false, statePath);
    assert.equal(resOffA.enabled, false);
    assert.deepEqual(resOffA.enabledSessionIds, ['session-beta']);
    assert.equal(isHeartbeatEnabled('session-alpha', statePath), false);
    assert.equal(isHeartbeatEnabled('session-beta', statePath), true);

    const files = fs.readdirSync(dir);
    assert.deepEqual(files, ['heartbeat-state.json']);

    const state = readHeartbeatState(statePath);
    assert.equal(typeof state.enabledSessions['session-beta'].updatedAt, 'string');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid session IDs are rejected on write and false on read', () => {
  const dir = makeTempDir();
  try {
    const statePath = path.join(dir, 'heartbeat-state.json');
    const invalidIds = ['', '   ', 'none', '../x', '__proto__', 'constructor', 'prototype', 'a/b'];

    for (const id of invalidIds) {
      assert.equal(isValidSessionId(id), false, `expected invalid: ${JSON.stringify(id)}`);
      assert.equal(isHeartbeatEnabled(id, statePath), false);
      assert.throws(() => setHeartbeatEnabled(id, true, statePath), /Invalid sessionId/);
    }
    assert.equal(fs.existsSync(statePath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('parsePositiveInt validates strictly', () => {
  assert.equal(parsePositiveInt(180), 180);
  assert.equal(parsePositiveInt('120'), 120);
  assert.equal(parsePositiveInt(' 45 '), 45);
  assert.equal(parsePositiveInt(0), null);
  assert.equal(parsePositiveInt(-5), null);
  assert.equal(parsePositiveInt(1.5), null);
  assert.equal(parsePositiveInt('1.5'), null);
  assert.equal(parsePositiveInt(true), null);
  assert.equal(parsePositiveInt(false), null);
  assert.equal(parsePositiveInt(''), null);
  assert.equal(parsePositiveInt('abc'), null);
  assert.equal(parsePositiveInt('120ms'), null);
});
