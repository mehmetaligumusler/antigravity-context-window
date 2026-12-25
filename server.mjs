import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { getCacheWindowInfo } from './src/cache-window.js';
import {
  DEFAULT_MAX_HEARTBEAT_SEC,
  isSessionEnabledInState,
  parsePositiveInt,
  readHeartbeatState,
  setHeartbeatEnabled,
} from './src/heartbeat-state.js';

function getHeartbeatIntervalSec() {
  return parsePositiveInt(process.env.HEARTBEAT_MAX_SEC) ?? DEFAULT_MAX_HEARTBEAT_SEC;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const GEMINI_HOME = path.join(os.homedir(), '.gemini');
const DATA_ROOTS = [
  { surface: 'Desktop', root: path.join(GEMINI_HOME, 'antigravity') },
  { surface: 'IDE', root: path.join(GEMINI_HOME, 'antigravity-ide') },
  { surface: 'CLI', root: path.join(GEMINI_HOME, 'antigravity-cli') },
];
const APP_HTML_PATH = path.join(__dirname, 'dist', 'app.html');
const APP_URI = 'ui://context-window/app.html';

function readAnnotation(sessionId, annotationsDir) {
  if (!sessionId || !annotationsDir) return {};
  const pbtxtPath = path.join(annotationsDir, `${sessionId}.pbtxt`);
  let text;
  try {
    text = fs.readFileSync(pbtxtPath, 'utf8');
  } catch {
    return {};
  }

  let title = null;
  const titleMatch = text.match(/title:"((?:[^"\\]|\\.)*)"/);
  if (titleMatch) {
    try {
      title = JSON.parse(`"${titleMatch[1]}"`);
    } catch {
      title = titleMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    }
  }

  let lastViewedMs = 0;
  const viewMatch = text.match(/last_user_view_time:\s*\{[^}]*seconds:\s*(\d+)/);
  if (viewMatch) {
    lastViewedMs = Number(viewMatch[1]) * 1000;
  }

  const planExecute = /plan_execute:\s*true/.test(text);
  return { title, lastViewedMs, planExecute };
}

function extractUserTitle(rawContent, fallbackId) {
  if (typeof rawContent !== 'string' || !rawContent.trim()) {
    return fallbackId;
  }
  const match = rawContent.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  const text = (match ? match[1] : rawContent)
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return fallbackId;
  return text.length > 64 ? `${text.slice(0, 61)}...` : text;
}

function formatToolLabel(toolCalls) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) {
    return 'prompt / user turn';
  }
  const first = toolCalls[0];
  const name = first?.name || 'tool';
  let target = '';
  const args = first?.args;
  if (args && typeof args === 'object') {
    const rawTarget =
      args.Path ||
      args.path ||
      args.TargetFile ||
      args.file ||
      args.CommandLine ||
      args.toolSummary ||
      args.Role ||
      args.query ||
      '';
    if (typeof rawTarget === 'string' && rawTarget.trim()) {
      const cleaned = rawTarget.replace(/^["']|["']$/g, '').trim();
      const base = cleaned.includes('/') || cleaned.includes('\\')
        ? path.basename(cleaned)
        : cleaned;
      target = base.length > 26 ? `${base.slice(0, 23)}...` : base;
    }
  }

  const baseLabel = target ? `${name} · ${target}` : name;
  if (toolCalls.length === 1) {
    return baseLabel;
  }
  return `${toolCalls.length} tools ${baseLabel}`;
}

function parseTranscript(filePath, sessionId) {
  let raw;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split(/\r?\n/);
  let title = sessionId;
  let hasTitle = false;
  let userMessages = 0;
  let toolCallsCount = 0;
  let totalOutputTokens = 0;
  let latestModel = 'unknown';
  let latestTimestamp = null;

  const plannerTurns = [];
  const modelMap = new Map();
  let pendingToolCalls = [];

  let userChars = 0;
  let toolOutputChars = 0;
  let assistantChars = 0;
  let prevStepMs = null;
  let prevStepType = null;
  let speedSamples = [];
  let lastDurationSec = null;
  let lastTokPerSec = null;
  const subagentIds = new Set();

  for (const line of lines) {
    if (!line || !line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const entryMs = entry.created_at ? Date.parse(entry.created_at) : NaN;
    if (entry.created_at) {
      latestTimestamp = entry.created_at;
    }

    if (entry.type === 'USER_INPUT') {
      userMessages += 1;
      if (typeof entry.content === 'string') {
        userChars += entry.content.length;
      }
      if (!hasTitle && entry.content) {
        title = extractUserTitle(entry.content, sessionId);
        hasTitle = true;
      }
      pendingToolCalls = [];
      if (!Number.isNaN(entryMs)) {
        prevStepMs = entryMs;
        prevStepType = entry.type;
      }
      continue;
    }

    if (entry.type === 'GENERIC') {
      const contentStr = typeof entry.content === 'string' ? entry.content : '';
      toolOutputChars += contentStr.length;
      if (contentStr.includes('conversationId')) {
        const matches = contentStr.matchAll(/"conversationId"\s*:\s*"([a-zA-Z0-9_-]{8,64})"/g);
        for (const m of matches) {
          if (m[1] && m[1] !== sessionId) {
            subagentIds.add(m[1]);
          }
        }
      }
      if (!Number.isNaN(entryMs)) {
        prevStepMs = entryMs;
        prevStepType = entry.type;
      }
      continue;
    }

    if (entry.type === 'PLANNER_RESPONSE') {
      const turnModel = entry.model || 'unknown';
      if (entry.model) {
        latestModel = entry.model;
      }
      const outTokens = typeof entry.output_tokens === 'number' ? entry.output_tokens : 0;
      totalOutputTokens += outTokens;

      if (typeof entry.thinking === 'string') assistantChars += entry.thinking.length;
      if (typeof entry.content === 'string') assistantChars += entry.content.length;
      const tcs = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
      if (tcs.length > 0) {
        try {
          assistantChars += JSON.stringify(tcs).length;
        } catch {
          // ignore
        }
      }
      toolCallsCount += tcs.length;

      if (
        outTokens > 0 &&
        !Number.isNaN(entryMs) &&
        prevStepMs !== null &&
        prevStepType !== 'USER_INPUT'
      ) {
        const dt = (entryMs - prevStepMs) / 1000;
        if (dt >= 0.3 && dt <= 180) {
          const tps = outTokens / dt;
          speedSamples.push(tps);
          lastDurationSec = dt;
          lastTokPerSec = tps;
        }
      }
      if (!Number.isNaN(entryMs)) {
        prevStepMs = entryMs;
        prevStepType = entry.type;
      }

      const uncached = typeof entry.input_tokens === 'number' ? entry.input_tokens : 0;
      const cache = typeof entry.cache_read_tokens === 'number' ? entry.cache_read_tokens : 0;
      const total = uncached + cache;
      const stepIdx = typeof entry.step_index === 'number' ? entry.step_index : plannerTurns.length;

      const m = modelMap.get(turnModel) || {
        model: turnModel,
        turns: 0,
        inputTokens: 0,
        cacheTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        lastUsedStep: stepIdx,
      };
      m.turns += 1;
      m.inputTokens += uncached;
      m.cacheTokens += cache;
      m.outputTokens += outTokens;
      m.totalTokens = m.inputTokens + m.cacheTokens + m.outputTokens;
      m.lastUsedStep = stepIdx;
      modelMap.set(turnModel, m);

      plannerTurns.push({
        stepIndex: stepIdx,
        model: turnModel,
        total,
        cache,
        uncached,
        output: outTokens,
        createdAt: entry.created_at || null,
        toolCalls: tcs,
        triggerTools: pendingToolCalls,
      });

      pendingToolCalls = tcs;
    }
  }

  const timeline = [];
  const spikes = [];
  let prevTotal = 0;
  let compactionCount = 0;
  let sessionCacheHitTokens = 0;
  let sessionFreshTokens = 0;
  let warmCacheHitTokens = 0;
  let warmFreshTokens = 0;

  for (let i = 0; i < plannerTurns.length; i += 1) {
    const turn = plannerTurns[i];
    const delta = i === 0 ? turn.total : turn.total - prevTotal;
    const isCompaction = i > 0 && turn.total < prevTotal * 0.7 && prevTotal - turn.total > 5000;
    const isModelSwitch = i > 0 && turn.model !== plannerTurns[i - 1].model;
    if (isCompaction) compactionCount += 1;
    prevTotal = turn.total;

    sessionCacheHitTokens += turn.cache;
    sessionFreshTokens += turn.uncached;
    if (i > 0) {
      warmCacheHitTokens += turn.cache;
      warmFreshTokens += turn.uncached;
    }

    const stepCacheHitRate = turn.total > 0 ? (turn.cache / turn.total) * 100 : 0;
    const toolSummary = turn.toolCalls.length > 0 ? formatToolLabel(turn.toolCalls) : '';

    timeline.push({
      turn: i + 1,
      stepIndex: turn.stepIndex,
      model: turn.model,
      total: turn.total,
      cache: turn.cache,
      uncached: turn.uncached,
      output: turn.output,
      cacheHitRate: stepCacheHitRate,
      createdAt: turn.createdAt,
      toolSummary,
      isCompaction,
      isModelSwitch,
      delta,
    });

    if (delta > 0) {
      spikes.push({
        stepIndex: turn.stepIndex,
        turn: i + 1,
        delta,
        label: formatToolLabel(turn.triggerTools),
      });
    }
  }

  spikes.sort((a, b) => b.delta - a.delta);
  const topSpikes = spikes.slice(0, 5);

  const lastTurn = plannerTurns[plannerTurns.length - 1] || {
    total: 0,
    cache: 0,
    uncached: 0,
    createdAt: null,
  };

  const cacheHitRate = lastTurn.total > 0 ? (lastTurn.cache / lastTurn.total) * 100 : 0;
  const lastStepDelta = timeline.length > 0 ? timeline[timeline.length - 1].delta : 0;

  let lastStepStatus = 'miss';
  if (plannerTurns.length <= 1 && lastTurn.cache === 0) {
    lastStepStatus = 'cold';
  } else if (cacheHitRate >= 70) {
    lastStepStatus = 'warm';
  } else if (cacheHitRate > 0) {
    lastStepStatus = 'partial';
  }

  const sessionDenom = sessionCacheHitTokens + sessionFreshTokens;
  const sessionCacheHitRate = sessionDenom > 0 ? (sessionCacheHitTokens / sessionDenom) * 100 : 0;

  const warmDenom = warmCacheHitTokens + warmFreshTokens;
  const warmCacheHitRate =
    plannerTurns.length > 1 && warmDenom > 0 ? (warmCacheHitTokens / warmDenom) * 100 : null;

  const parsedLastResponse = lastTurn.createdAt ? Date.parse(lastTurn.createdAt) : NaN;
  const lastResponseMs = Number.isNaN(parsedLastResponse) ? null : parsedLastResponse;

  const modelBreakdown = Array.from(modelMap.values())
    .map((m) => ({
      ...m,
      isActive: m.model === latestModel,
    }))
    .sort((a, b) => b.totalTokens - a.totalTokens);
  const isOrchestrator = modelBreakdown.length > 1;

  const currentTotal = lastTurn.total;
  let userEst = Math.round(userChars / 4);
  let toolEst = Math.round(toolOutputChars / 4);
  let assistantEst = Math.round(assistantChars / 4);
  const estSum = userEst + toolEst + assistantEst;
  if (estSum > currentTotal && estSum > 0) {
    const scale = currentTotal / estSum;
    userEst = Math.round(userEst * scale);
    toolEst = Math.round(toolEst * scale);
    assistantEst = Math.max(0, currentTotal - userEst - toolEst);
  }
  const systemAndSchemas = Math.max(0, currentTotal - (userEst + toolEst + assistantEst));
  const composition = {
    systemAndSchemas,
    toolOutputs: toolEst,
    assistant: assistantEst,
    user: userEst,
  };

  const avgTokPerSec =
    speedSamples.length > 0
      ? speedSamples.reduce((a, b) => a + b, 0) / speedSamples.length
      : null;
  const speed = {
    lastTokPerSec,
    avgTokPerSec,
    lastDurationSec,
  };

  const subagents = aggregateSubagents(subagentIds);

  return {
    sessionId,
    shortId: sessionId.slice(0, 8),
    title,
    model: latestModel,
    isOrchestrator,
    modelBreakdown,
    updatedAt: latestTimestamp,
    lastResponseMs,
    turns: plannerTurns.length,
    toolCalls: toolCallsCount,
    userMessages,
    totalOutputTokens,
    currentTotal: lastTurn.total,
    currentCache: lastTurn.cache,
    currentUncached: lastTurn.uncached,
    lastStepDelta,
    lastStepStatus,
    cacheHitRate,
    sessionCacheHitTokens,
    sessionFreshTokens,
    sessionCacheHitRate,
    warmCacheHitRate,
    compactionCount,
    composition,
    speed,
    subagents,
    timeline,
    topSpikes,
  };
}

function aggregateSubagents(childIds) {
  if (!childIds || childIds.size === 0) {
    return { count: 0, totalInputTokens: 0, totalOutputTokens: 0, turns: 0 };
  }
  let count = 0;
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let turns = 0;

  for (const id of childIds) {
    let raw = null;
    for (const r of DATA_ROOTS) {
      const candidate = path.join(r.root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        raw = fs.readFileSync(candidate, 'utf8');
        break;
      } catch {
        // try next root
      }
    }
    if (!raw) continue;
    count += 1;
    for (const line of raw.split(/\r?\n/)) {
      if (!line || !line.trim()) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry.type === 'PLANNER_RESPONSE') {
        turns += 1;
        totalInputTokens +=
          (typeof entry.input_tokens === 'number' ? entry.input_tokens : 0) +
          (typeof entry.cache_read_tokens === 'number' ? entry.cache_read_tokens : 0);
        totalOutputTokens += typeof entry.output_tokens === 'number' ? entry.output_tokens : 0;
      }
    }
  }
  return { count, totalInputTokens, totalOutputTokens, turns };
}

function discoverSessions() {
  const found = [];

  for (const entryRoot of DATA_ROOTS) {
    const brainDir = path.join(entryRoot.root, 'brain');
    const annotationsDir = path.join(entryRoot.root, 'annotations');
    if (!fs.existsSync(brainDir)) continue;

    let entries;
    try {
      entries = fs.readdirSync(brainDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const dirent of entries) {
      if (!dirent.isDirectory()) continue;
      const transcriptPath = path.join(
        brainDir,
        dirent.name,
        '.system_generated',
        'logs',
        'transcript.jsonl'
      );
      try {
        const stat = fs.statSync(transcriptPath);
        if (stat.isFile() && stat.size > 0) {
          const ann = readAnnotation(dirent.name, annotationsDir);
          found.push({
            sessionId: dirent.name,
            surface: entryRoot.surface,
            brainDir,
            annotationsDir,
            transcriptPath,
            mtimeMs: stat.mtimeMs,
            lastViewedMs: ann.lastViewedMs || 0,
            annotation: ann,
            sortTime: Math.max(ann.lastViewedMs || 0, stat.mtimeMs),
          });
        }
      } catch {
        // ignore missing transcript
      }
    }
  }

  found.sort((a, b) => b.sortTime - a.sortTime);
  return found.slice(0, 15);
}

const titleCache = new Map();

async function fetchConversationTitle(sessionId) {
  if (!sessionId || sessionId === 'none') return null;
  const cached = titleCache.get(sessionId);
  if (cached && Date.now() - cached.ts < 15_000) {
    return cached.title;
  }

  const addr = process.env.ANTIGRAVITY_LS_ADDRESS || 'localhost:5387';
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!token) return null;

  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': token,
  };

  try {
    const res = await fetch(
      `http://${addr}/product.v1.ConversationService/GetConversation`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ conversationId: sessionId }),
        signal: AbortSignal.timeout(800),
      }
    );
    if (res.ok) {
      const data = await res.json();
      const title = data?.conversation?.annotations?.title || data?.annotations?.title || null;
      if (title) {
        titleCache.set(sessionId, { title, ts: Date.now() });
        return title;
      }
    }
  } catch {
    // fallback to ListConversations below
  }

  try {
    const res = await fetch(
      `http://${addr}/product.v1.ConversationService/ListConversations`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({ pageSize: 20, includeArchived: true }),
        signal: AbortSignal.timeout(800),
      }
    );
    if (res.ok) {
      const data = await res.json();
      const match = (data?.conversations || []).find((c) => c.id === sessionId);
      const title = match?.annotations?.title || null;
      if (title) {
        titleCache.set(sessionId, { title, ts: Date.now() });
        return title;
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export async function buildStatsPayload(requestedSessionId) {
  const hbState = readHeartbeatState();
  const intervalSec = getHeartbeatIntervalSec();
  const discovered = discoverSessions();
  if (discovered.length === 0) {
    return {
      activeSession: {
        sessionId: 'none',
        shortId: 'none',
        surface: 'Desktop',
        title: 'No active transcripts found',
        model: 'n/a',
        isOrchestrator: false,
        modelBreakdown: [],
        updatedAt: null,
        lastResponseMs: null,
        mtimeMs: Date.now(),
        turns: 0,
        toolCalls: 0,
        userMessages: 0,
        totalOutputTokens: 0,
        currentTotal: 0,
        currentCache: 0,
        currentUncached: 0,
        lastStepDelta: 0,
        lastStepStatus: 'cold',
        cacheHitRate: 0,
        sessionCacheHitTokens: 0,
        sessionFreshTokens: 0,
        sessionCacheHitRate: 0,
        warmCacheHitRate: null,
        compactionCount: 0,
        composition: { systemAndSchemas: 0, toolOutputs: 0, assistant: 0, user: 0 },
        speed: { lastTokPerSec: null, avgTokPerSec: null, lastDurationSec: null },
        subagents: { count: 0, totalInputTokens: 0, totalOutputTokens: 0, turns: 0 },
        heartbeat: { enabled: false, intervalSec },
        timeline: [],
        topSpikes: [],
      },
      sessions: [],
    };
  }

  const sessionsMeta = discovered.map((item) => {
    const parsed = parseTranscript(item.transcriptPath, item.sessionId);
    const ann = item.annotation || readAnnotation(item.sessionId, item.annotationsDir);
    return {
      sessionId: item.sessionId,
      surface: item.surface,
      title: ann.title || parsed?.title || item.sessionId,
      model: parsed?.model || 'unknown',
      mtimeMs: item.mtimeMs,
      annotation: ann,
      parsed,
    };
  });

  const target =
    (requestedSessionId &&
      sessionsMeta.find((s) => s.sessionId === requestedSessionId)) ||
    sessionsMeta[0];

  const liveTitle =
    target.annotation?.title || (await fetchConversationTitle(target.sessionId));

  const activeSession = {
    ...(target.parsed || {}),
    surface: target.surface,
    title: liveTitle || target.parsed?.title || target.sessionId,
    isOrchestrator: Boolean(
      target.parsed?.isOrchestrator || target.annotation?.planExecute
    ),
    mtimeMs: target.mtimeMs,
    heartbeat: {
      enabled: isSessionEnabledInState(hbState, target.sessionId),
      intervalSec,
    },
  };

  const sessions = sessionsMeta.map((s) => ({
    sessionId: s.sessionId,
    surface: s.surface,
    title: s.sessionId === target.sessionId && liveTitle ? liveTitle : s.title,
    model: s.model,
    mtimeMs: s.mtimeMs,
    currentTotal: s.parsed?.currentTotal || 0,
    heartbeat: {
      enabled: isSessionEnabledInState(hbState, s.sessionId),
    },
  }));

  return { activeSession, sessions };
}

function extractConversationId(meta) {
  const candidates = [];
  const visit = (val, depth = 0) => {
    if (!val || depth > 4) return;
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^[a-zA-Z0-9_-]{8,64}$/.test(trimmed)) {
        candidates.push(trimmed);
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) visit(item, depth + 1);
      return;
    }
    if (typeof val === 'object') {
      for (const v of Object.values(val)) visit(v, depth + 1);
    }
  };

  visit(meta);
  if (process.env.ANTIGRAVITY_CONVERSATION_ID) {
    candidates.push(process.env.ANTIGRAVITY_CONVERSATION_ID.trim());
  }

  for (const id of candidates) {
    for (const r of DATA_ROOTS) {
      const transcriptPath = path.join(r.root, 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        if (fs.existsSync(transcriptPath)) return id;
      } catch {
        // ignore
      }
    }
  }
  return null;
}

function getLimitForModel(modelName, currentTotal = 0) {
  const lower = String(modelName || '').toLowerCase();
  if (lower.includes('claude')) return currentTotal > 200_000 ? 1_000_000 : 200_000;
  if (lower.includes('gpt-4')) return currentTotal > 128_000 ? 1_000_000 : 128_000;
  return currentTotal > 1_000_000 ? 2_000_000 : 1_000_000;
}

export function formatTerminalReport(s) {
  const limit = getLimitForModel(s.model, s.currentTotal);
  const pct = limit > 0 ? Math.min(100, (s.currentTotal / limit) * 100) : 0;
  const barLen = 24;
  const filled = Math.round((pct / 100) * barLen);
  const bar = '#'.repeat(filled) + '-'.repeat(Math.max(0, barLen - filled));
  const orch = s.isOrchestrator ? ' [Orchestrator]' : '';
  const ttlRefMs = s.lastResponseMs || s.mtimeMs;
  const cw = ttlRefMs && s.sessionId !== 'none' ? getCacheWindowInfo((Date.now() - ttlRefMs) / 1000) : null;
  const ttlLine = !cw
    ? null
    : cw.tone === 'critical'
      ? `Cache TTL: ${cw.timeText} (EXPIRING - send a message to keep it warm)`
      : cw.tone === 'cold'
        ? 'Cache TTL: Expired (next step starts cold)'
        : `Cache TTL: ${cw.timeText} (${cw.tone === 'hot' ? 'Hot' : 'Expiring soon'})`;
  const hbLine =
    s.sessionId !== 'none' && s.heartbeat
      ? s.heartbeat.enabled
        ? `Cache Heartbeat: ON (${s.heartbeat.intervalSec || DEFAULT_MAX_HEARTBEAT_SEC}s keep-warm)`
        : 'Cache Heartbeat: OFF (opt-in)'
      : null;
  const lines = [
    `[${s.surface || 'Antigravity'}] ${s.title} (${s.shortId})`,
    `Model: ${s.model}${orch}`,
    `Context: [${bar}] ${pct.toFixed(1)}% (${formatK(s.currentTotal)} / ${formatK(limit)})`,
    `  Cached: ${formatK(s.currentCache)} | Fresh: ${formatK(s.currentUncached)} | Free: ${formatK(Math.max(0, limit - s.currentTotal))}`,
    `Cache Hit: Last ${s.cacheHitRate.toFixed(1)}% (${s.lastStepStatus}) | Session ${s.sessionCacheHitRate.toFixed(1)}%${typeof s.warmCacheHitRate === 'number' ? ` (Warm ${s.warmCacheHitRate.toFixed(1)}%)` : ''}`,
    ...(ttlLine ? [ttlLine] : []),
    ...(hbLine ? [hbLine] : []),
    `Activity: ${s.userMessages} turns / ${s.turns} steps | ${s.toolCalls} tools | Output: ${formatK(s.totalOutputTokens)}`,
  ];
  if (typeof s.speed?.lastTokPerSec === 'number') {
    lines.push(
      `Speed: ${s.speed.lastTokPerSec.toFixed(0)} tok/s (avg ${s.speed.avgTokPerSec?.toFixed(0) ?? '-'} tok/s)`
    );
  }
  if (s.subagents?.count > 0) {
    lines.push(
      `Subagents: ${s.subagents.count} (${s.subagents.turns} steps, +${formatK(s.subagents.totalOutputTokens)} out)`
    );
  }
  if (Array.isArray(s.modelBreakdown) && s.modelBreakdown.length > 1) {
    lines.push(
      'Models: ' +
        s.modelBreakdown
          .map((m) => `${m.model} (${m.turns}t: In ${formatK(m.inputTokens)}, Cache ${formatK(m.cacheTokens)}, Out ${formatK(m.outputTokens)})`)
          .join(' | ')
    );
  }
  if (Array.isArray(s.topSpikes) && s.topSpikes.length > 0) {
    lines.push(
      'Top Spikes: ' +
        s.topSpikes
          .slice(0, 3)
          .map((sp) => `#${sp.stepIndex} ${sp.label} (+${formatK(sp.delta)})`)
          .join(' | ')
    );
  }
  return lines.join('\n');
}

function formatK(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

const server = new McpServer({
  name: 'context-window',
  version: '1.0.0',
});

server.resource(
  'Context Window App',
  APP_URI,
  {
    mimeType: 'text/html;profile=mcp-app',
    description: 'Interactive Context Window Monitor UI',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const html = fs.readFileSync(APP_HTML_PATH, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: html,
        },
      ],
    };
  }
);

server.registerTool(
  'open_context_window',
  {
    title: 'Context Window',
    description:
      'Open the interactive Context Window monitor showing live token usage, cache hit rate, output tokens, turn timeline, and top context spikes.',
    inputSchema: {
      sessionId: z
        .string()
        .optional()
        .describe('Optional conversation/session ID to inspect. Defaults to the most recent session.'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Context' },
          { type: 'global', title: 'Context Window' },
        ],
      },
    },
  },
  async ({ sessionId } = {}, extra) => {
    const targetSessionId = sessionId || extractConversationId(extra?._meta) || null;
    const payload = await buildStatsPayload(targetSessionId);
    const summary = formatTerminalReport(payload.activeSession);

    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: payload,
    };
  }
);

server.registerTool(
  'get_context_stats',
  {
    title: 'Get Context Stats',
    description: 'Fetch live context window statistics for the UI.',
    inputSchema: {
      sessionId: z.string().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async ({ sessionId } = {}, extra) => {
    const targetSessionId = sessionId || extractConversationId(extra?._meta) || null;
    const payload = await buildStatsPayload(targetSessionId);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: payload,
    };
  }
);

server.registerTool(
  'set_cache_heartbeat',
  {
    title: 'Set Cache Heartbeat',
    description:
      'Enable or disable the 180-second cache keep-warm heartbeat hook for a specific conversation (off by default, opt-in per conversation). Omit sessionId to target the current conversation.',
    inputSchema: {
      sessionId: z
        .string()
        .optional()
        .describe('Conversation/session ID to configure. Defaults to the current conversation.'),
      enabled: z
        .boolean()
        .describe('true to enable 180s keep-warm heartbeats during long commands in this conversation; false to disable.'),
    },
  },
  async ({ sessionId, enabled } = {}, extra) => {
    const explicitId =
      typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null;
    const targetSessionId =
      explicitId || extractConversationId(extra?._meta) || discoverSessions()[0]?.sessionId || null;

    if (!targetSessionId || targetSessionId === 'none') {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'No active conversation found to configure cache heartbeat.',
          },
        ],
      };
    }

    const intervalSec = getHeartbeatIntervalSec();
    let result;
    try {
      result = setHeartbeatEnabled(targetSessionId, Boolean(enabled));
    } catch (err) {
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: `Failed to update cache heartbeat: ${err?.message || 'invalid sessionId'}`,
          },
        ],
      };
    }

    const stateLabel = result.enabled ? 'enabled' : 'disabled';
    return {
      content: [
        {
          type: 'text',
          text: `Cache heartbeat ${stateLabel} for conversation ${result.sessionId.slice(0, 8)} (${result.sessionId}).`,
        },
      ],
      structuredContent: {
        sessionId: result.sessionId,
        enabled: result.enabled,
        updatedAt: result.updatedAt,
        enabledSessionIds: result.enabledSessionIds,
        intervalSec,
      },
    };
  }
);

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
