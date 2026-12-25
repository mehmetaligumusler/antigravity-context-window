import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_MAX_HEARTBEAT_SEC = 180;
export const STATE_FILENAME = 'heartbeat-state.json';

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const FORBIDDEN_IDS = new Set(['none', '__proto__', 'constructor', 'prototype']);
const WINDOWS_RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

export function parsePositiveInt(raw) {
  if (typeof raw === 'boolean') return null;
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const stripped = raw.trim();
    if (!/^\d+$/.test(stripped)) return null;
    const parsed = Number(stripped);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function getHeartbeatStatePath(overridePath) {
  if (typeof overridePath === 'string' && overridePath.trim()) {
    return overridePath.trim();
  }
  const envPath = process.env.HEARTBEAT_STATE_PATH;
  if (typeof envPath === 'string' && envPath.trim()) {
    return envPath.trim();
  }
  return path.resolve(__dirname, '..', STATE_FILENAME);
}

export function isValidSessionId(sessionId) {
  if (typeof sessionId !== 'string') return false;
  const trimmed = sessionId.trim();
  return SESSION_ID_RE.test(trimmed) && !FORBIDDEN_IDS.has(trimmed);
}

export function readHeartbeatState(statePath) {
  const targetPath = getHeartbeatStatePath(statePath);
  const enabledSessions = Object.create(null);

  try {
    const raw = fs.readFileSync(targetPath, 'utf8');
    const parsed = JSON.parse(raw);
    const map = parsed?.enabledSessions;
    if (map && typeof map === 'object' && !Array.isArray(map)) {
      for (const [key, val] of Object.entries(map)) {
        if (!isValidSessionId(key)) continue;
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          enabledSessions[key] = {
            updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt : null,
          };
        }
      }
    }
  } catch {
    // Missing or corrupt state defaults to all conversations disabled.
  }

  return { version: 1, enabledSessions };
}

export function isSessionEnabledInState(state, sessionId) {
  if (typeof sessionId !== 'string') return false;
  const id = sessionId.trim();
  if (!isValidSessionId(id)) return false;
  return Boolean(
    state?.enabledSessions &&
      Object.prototype.hasOwnProperty.call(state.enabledSessions, id)
  );
}

export function isHeartbeatEnabled(sessionId, statePath) {
  if (typeof sessionId !== 'string') return false;
  const id = sessionId.trim();
  if (!isValidSessionId(id)) return false;
  return isSessionEnabledInState(readHeartbeatState(statePath), id);
}

export function listEnabledSessionIds(statePath) {
  return Object.keys(readHeartbeatState(statePath).enabledSessions);
}

export function setHeartbeatEnabled(sessionId, enabled, statePath) {
  const id = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!isValidSessionId(id)) {
    throw new Error('Invalid sessionId');
  }

  const targetPath = getHeartbeatStatePath(statePath);
  const current = readHeartbeatState(targetPath);
  const nextEnabled = {};

  for (const [key, val] of Object.entries(current.enabledSessions)) {
    nextEnabled[key] = val;
  }

  const nextStateBool = Boolean(enabled);
  const updatedAt = new Date().toISOString();

  if (nextStateBool) {
    nextEnabled[id] = { updatedAt };
  } else {
    delete nextEnabled[id];
  }

  const serialized = `${JSON.stringify({ version: 1, enabledSessions: nextEnabled }, null, 2)}\n`;
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });

  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmpPath = `${targetPath}.${suffix}.tmp`;

  try {
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    try {
      fs.renameSync(tmpPath, targetPath);
    } catch (err) {
      if (err && WINDOWS_RETRY_CODES.has(err.code)) {
        fs.copyFileSync(tmpPath, targetPath);
        fs.unlinkSync(tmpPath);
      } else {
        throw err;
      }
    }
  } finally {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort temp cleanup.
    }
  }

  return {
    sessionId: id,
    enabled: nextStateBool,
    updatedAt,
    enabledSessionIds: Object.keys(nextEnabled),
  };
}
