#!/usr/bin/env node
/**
 * Antigravity PreToolUse + Stop hook for opt-in, per-conversation 180s
 * background-task cache heartbeats. Read-only on disk.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MAX_HEARTBEAT_SEC,
  isHeartbeatEnabled,
  isValidSessionId,
  parsePositiveInt,
} from './src/heartbeat-state.js';

const __filename = fileURLToPath(import.meta.url);

const TASK_START_RE = /Tool is running as a background task with task id:\s*([^\s"'<>]+)/;
const TASK_TIMER_ONESHOT_RE = /^Task Description:\s*Timer:/m;
const TASK_CRON_RE = /^Task Description:\s*Cron:/m;
const TASK_CANCELLED_RE = /Task\s+"([^"\s]+)"\s+cancel+ed\./;
const TASK_SENDER_RE = /sender=([^\s"'<>]+)/;
const TERMINAL_RESULT_RE = /(?:finished|was cancel+ed|failed) with result:/;
const STILL_RUNNING_RE = /Background command is still running after/;
const STEP_TYPE_RE = /"(?:PLANNER_RESPONSE|GENERIC|SYSTEM_MESSAGE)"/;
const BRAIN_SEGMENT_RE = /[\\/]brain[\\/]([a-zA-Z0-9_-]{4,128})(?:[\\/]|$)/i;

const UNKNOWN_CALL = Object.freeze({
  name: '',
  ignored: false,
  timerCond: 'never',
  killTarget: '',
});

function isPlainObject(val) {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function textArg(args, key) {
  const val = args[key];
  return typeof val === 'string' ? val.trim() : '';
}

export function readMaxHeartbeatSec(argv = [], env = process.env) {
  if (Array.isArray(argv)) {
    let sawFlag = false;
    let rawVal = '';
    for (let i = 0; i < argv.length; i += 1) {
      const arg = String(argv[i]);
      if (arg === '--max-sec') {
        sawFlag = true;
        rawVal = i + 1 < argv.length ? String(argv[i + 1]) : '';
        i += 1;
      } else if (arg.startsWith('--max-sec=')) {
        sawFlag = true;
        rawVal = arg.slice('--max-sec='.length);
      }
    }
    if (sawFlag) {
      return parsePositiveInt(rawVal) ?? DEFAULT_MAX_HEARTBEAT_SEC;
    }
  }
  return parsePositiveInt(env?.HEARTBEAT_MAX_SEC) ?? DEFAULT_MAX_HEARTBEAT_SEC;
}

export function resolveConversationId(payload, env = process.env) {
  if (typeof payload?.conversationId === 'string') {
    const direct = payload.conversationId.trim();
    if (isValidSessionId(direct)) return direct;
  }

  if (typeof payload?.transcriptPath === 'string') {
    const match = BRAIN_SEGMENT_RE.exec(payload.transcriptPath);
    if (match?.[1] && isValidSessionId(match[1])) return match[1];
  }

  if (typeof payload?.artifactDirectoryPath === 'string') {
    const match = BRAIN_SEGMENT_RE.exec(payload.artifactDirectoryPath);
    if (match?.[1] && isValidSessionId(match[1])) return match[1];
  }

  if (typeof env?.ANTIGRAVITY_CONVERSATION_ID === 'string') {
    const fromEnv = env.ANTIGRAVITY_CONVERSATION_ID.trim();
    if (isValidSessionId(fromEnv)) return fromEnv;
  }

  return null;
}

export function heartbeatOverwrite(args, maxSec) {
  if (!isPlainObject(args) || args.IsDaemon === true) return null;
  const raw = args.NotificationTimeoutSeconds;
  if (
    typeof raw === 'number' &&
    Number.isSafeInteger(raw) &&
    raw > 0 &&
    raw <= maxSec
  ) {
    return null;
  }
  return { NotificationTimeoutSeconds: maxSec };
}

export function handlePreToolUse(payload, maxSec, opts = {}) {
  const sessionId = resolveConversationId(payload, opts.env);
  if (!sessionId || !isHeartbeatEnabled(sessionId, opts.statePath)) {
    return { decision: 'allow' };
  }

  const args = isPlainObject(payload?.toolCall) ? payload.toolCall.args : null;
  const overwrite = heartbeatOverwrite(args, maxSec);
  return overwrite ? { decision: 'allow', overwrite } : { decision: 'allow' };
}

export function decodeArg(value) {
  if (typeof value !== 'string') return value;
  const stripped = value.trim();
  if (!stripped) return value;
  if (
    stripped === 'true' ||
    stripped === 'false' ||
    stripped === 'null' ||
    (stripped.length >= 2 && stripped.startsWith('"') && stripped.endsWith('"')) ||
    /^-?\d+$/.test(stripped)
  ) {
    try {
      return JSON.parse(stripped);
    } catch {
      return value;
    }
  }
  return value;
}

function isIgnoredCall(name, args, timerCond, maxSec) {
  if (args.IsDaemon === true || Boolean(args.CronExpression)) return true;
  const duration = parsePositiveInt(args.DurationSeconds) ?? 0;
  return name === 'schedule' && timerCond === 'never' && duration > maxSec;
}

function parseToolCall(tc, maxSec) {
  const name = typeof tc.name === 'string' ? tc.name : '';
  const args = {};
  if (isPlainObject(tc.args)) {
    for (const [k, v] of Object.entries(tc.args)) {
      args[k] = decodeArg(v);
    }
  }
  const timerCond = textArg(args, 'TimerCondition') || 'never';
  const isKill = name === 'manage_task' && args.Action === 'kill';
  return {
    name,
    ignored: isIgnoredCall(name, args, timerCond, maxSec),
    timerCond,
    killTarget: isKill ? textArg(args, 'TaskId') : '',
  };
}

class TranscriptState {
  constructor() {
    this.activeCmds = new Set();
    this.notifiedCmds = new Set();
    this.activeTimers = new Map();
  }

  needsTimer() {
    return this.activeTimers.size > 0 ? new Set() : new Set(this.notifiedCmds);
  }

  endTask(tid) {
    if (!tid) return;
    this.activeCmds.delete(tid);
    this.notifiedCmds.delete(tid);
    for (const [timerId, cond] of this.activeTimers.entries()) {
      if (timerId === tid || cond === tid) {
        this.activeTimers.delete(timerId);
      }
    }
    if (this.activeCmds.size === 0) {
      this.activeTimers.clear();
    }
  }

  recordToolResult(content, call) {
    const cancelled = TASK_CANCELLED_RE.exec(content);
    if (cancelled) {
      this.endTask(cancelled[1]);
      return;
    }
    const started = TASK_START_RE.exec(content);
    if (!started || call.ignored || TASK_CRON_RE.test(content)) {
      return;
    }
    if (call.name === 'schedule' || TASK_TIMER_ONESHOT_RE.test(content)) {
      this.activeTimers.set(started[1], call.timerCond);
    } else if (call.name === 'run_command' || call.name === '') {
      this.activeCmds.add(started[1]);
    }
  }

  recordMessage(content) {
    const match = TASK_SENDER_RE.exec(content);
    if (!match) return;
    const sender = match[1];
    for (const [timerId, cond] of this.activeTimers.entries()) {
      if (timerId === sender || cond === 'any' || cond === sender) {
        this.activeTimers.delete(timerId);
      }
    }
    if (TERMINAL_RESULT_RE.test(content)) {
      this.endTask(sender);
    } else if (STILL_RUNNING_RE.test(content) && this.activeCmds.has(sender)) {
      this.notifiedCmds.add(sender);
    }
  }
}

export function inspectTranscriptLines(lines, maxSec = DEFAULT_MAX_HEARTBEAT_SEC) {
  const state = new TranscriptState();
  let pending = [];

  for (const rawLine of lines) {
    if (typeof rawLine !== 'string' || !STEP_TYPE_RE.test(rawLine)) continue;
    let step;
    try {
      step = JSON.parse(rawLine);
    } catch {
      continue;
    }
    if (!isPlainObject(step)) continue;

    const kind = step.type;
    const content = step.content == null ? '' : String(step.content);

    if (kind === 'PLANNER_RESPONSE') {
      const toolCalls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
      pending = toolCalls
        .filter((tc) => isPlainObject(tc))
        .map((tc) => parseToolCall(tc, maxSec));
      for (const call of pending) {
        state.endTask(call.killTarget);
      }
    } else if (kind === 'GENERIC') {
      const call = pending.length > 0 ? pending.shift() : UNKNOWN_CALL;
      state.recordToolResult(content, call);
    } else if (kind === 'SYSTEM_MESSAGE') {
      state.recordMessage(content);
    }
  }

  return {
    activeCmds: state.activeCmds,
    activeTimers: new Set(state.activeTimers.keys()),
    needsTimer: state.needsTimer(),
  };
}

export function handleStop(payload, maxSec, opts = {}) {
  const sessionId = resolveConversationId(payload, opts.env);
  if (!sessionId || !isHeartbeatEnabled(sessionId, opts.statePath)) {
    return { decision: 'allow' };
  }

  if (payload?.terminationReason !== 'NO_TOOL_CALL') {
    return { decision: 'allow' };
  }
  if (payload?.fullyIdle !== false) {
    return { decision: 'allow' };
  }
  if (payload?.continuationActive === true) {
    return { decision: 'allow' };
  }

  const tPath = typeof payload?.transcriptPath === 'string' ? payload.transcriptPath.trim() : '';
  if (!tPath) return { decision: 'allow' };

  let raw;
  try {
    if (!fs.statSync(tPath).isFile()) return { decision: 'allow' };
    raw = fs.readFileSync(tPath, 'utf8');
  } catch {
    return { decision: 'allow' };
  }

  const { needsTimer } = inspectTranscriptLines(raw.split(/\r?\n/), maxSec);
  if (needsTimer.size === 0) return { decision: 'allow' };

  const target = [...needsTimer].sort()[0];
  return {
    decision: 'continue',
    reason:
      `Background task ${target} is still running with no active heartbeat timer. ` +
      `Call schedule with DurationSeconds=${maxSec} and TimerCondition="${target}" before waiting.`,
  };
}

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      data += chunk;
    });
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', () => resolve(''));
  });
}

export async function main(argv = process.argv.slice(2), stdinText = null, opts = {}) {
  const maxSec = readMaxHeartbeatSec(argv, opts.env);
  const raw = stdinText === null ? await readStdin() : stdinText;
  if (typeof raw !== 'string' || !raw.trim()) {
    return { decision: 'allow' };
  }

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return { decision: 'allow' };
  }
  if (!isPlainObject(payload)) {
    return { decision: 'allow' };
  }

  return payload.hookEventName === 'Stop'
    ? handleStop(payload, maxSec, opts)
    : handlePreToolUse(payload, maxSec, opts);
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  main()
    .then((response) => {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    })
    .catch(() => {
      process.stdout.write('{"decision":"allow"}\n');
    });
}
