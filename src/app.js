import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { getCacheWindowInfo } from './cache-window.js';

const app = new App({ name: 'Context Window', version: '1.0.0' }, {});

let currentPayload = null;
let hostSessionId = null;
let selectedSessionId = null;
let isLive = true;
let pollTimer = null;
let clockTimer = null;
let isFetching = false;
let queuedRefresh = false;
let statsRequestSeq = 0;
let showAllSteps = false;
let showAllSessions = false;
let copiedShortId = false;
const pendingHeartbeatIds = new Set();

function getModelContextLimit(modelName, currentTotal = 0) {
  const lower = String(modelName || '').toLowerCase();
  if (lower.includes('claude')) {
    return currentTotal > 200_000 ? 1_000_000 : 200_000;
  }
  if (lower.includes('gpt-4')) {
    return currentTotal > 128_000 ? 1_000_000 : 128_000;
  }
  return currentTotal > 1_000_000 ? 2_000_000 : 1_000_000;
}

function extractHostSessionId(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  const keys = ['conversationId', 'cascadeId', 'trajectoryId', 'sessionId'];
  for (const k of keys) {
    if (typeof ctx[k] === 'string' && ctx[k].trim()) {
      return ctx[k].trim();
    }
  }
  return null;
}

function formatTokens(n) {
  if (n == null || Number.isNaN(n)) return '0';
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) {
    const val = abs / 1_000_000;
    return `${sign}${val % 1 === 0 ? val.toFixed(0) : val.toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (abs >= 1_000) {
    const val = abs / 1_000;
    return `${sign}${val >= 100 ? Math.round(val) : val.toFixed(1).replace(/\.0$/, '')}K`;
  }
  return `${sign}${Math.round(abs)}`;
}

function formatTimeOfDay(iso) {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getLastStepBadge(status) {
  switch (status) {
    case 'warm':
      return { text: 'Warm hit', cls: 'badge-green' };
    case 'partial':
      return { text: 'Partial hit', cls: 'badge-amber' };
    case 'cold':
      return { text: 'Cold start', cls: 'badge-blue' };
    default:
      return { text: 'Cache miss', cls: 'badge-muted' };
  }
}

function getStepRateClass(rate) {
  if (rate >= 70) return 'rate-green';
  if (rate >= 30) return 'rate-amber';
  return 'rate-muted';
}

function renderTrendBars(timeline) {
  if (!Array.isArray(timeline) || timeline.length === 0) {
    return `<div class="empty-chart">No turn data yet</div>`;
  }

  const slice = timeline.slice(-30);
  const maxTotal = Math.max(1, ...slice.map((pt) => pt.total || 0));

  const barsHtml = slice
    .map((pt) => {
      const totalH = Math.max(6, Math.round(((pt.total || 0) / maxTotal) * 100));
      const cacheRatio = pt.total > 0 ? (pt.cache || 0) / pt.total : 0;
      const cacheH = Math.round(cacheRatio * 100);
      const freshH = Math.max(0, 100 - cacheH);
      const deltaStr = pt.delta >= 0 ? `+${formatTokens(pt.delta)}` : formatTokens(pt.delta);
      const tip = `#${pt.stepIndex} · ${formatTokens(pt.total)} (${formatTokens(pt.cache)} cached + ${formatTokens(pt.uncached)} fresh) · Δ ${deltaStr} · ${pt.model || ''}`;
      const markerCls = pt.isCompaction
        ? 'bar-col compacted'
        : pt.isModelSwitch
        ? 'bar-col switched'
        : 'bar-col';

      return `
        <div class="${markerCls}" title="${escapeHtml(tip)}">
          <div class="bar-stack" style="height: ${totalH}%">
            <div class="bar-fresh" style="height: ${freshH}%"></div>
            <div class="bar-cache" style="height: ${cacheH}%"></div>
          </div>
        </div>
      `;
    })
    .join('');

  return `<div class="trend-bars">${barsHtml}</div>`;
}

function updateCacheWindowClock() {
  if (!currentPayload?.activeSession) return;
  const s = currentPayload.activeSession;
  const refMs = s.lastResponseMs || s.mtimeMs || Date.now();
  const elapsedSec = Math.max(0, Math.floor((Date.now() - refMs) / 1000));
  const info = getCacheWindowInfo(elapsedSec);

  const labelEl = document.getElementById('cacheWindowLabel');
  const timeEl = document.getElementById('cacheWindowTime');
  const barEl = document.getElementById('cacheWindowBar');
  if (labelEl) {
    labelEl.textContent = info.label;
    labelEl.className = `cw-status cw-${info.tone}`;
  }
  if (timeEl) {
    timeEl.textContent = info.timeText;
  }
  if (barEl) {
    barEl.style.width = `${info.pct.toFixed(1)}%`;
    barEl.className = `cw-bar-fill cw-bar-${info.tone}`;
  }
  const sectionEl = document.getElementById('cacheWindowSection');
  if (sectionEl) {
    sectionEl.classList.toggle('cw-section-critical', info.tone === 'critical');
  }
}

function applyLocalHeartbeatState(sessionId, enabled) {
  if (!currentPayload || !sessionId) return;
  if (currentPayload.activeSession?.sessionId === sessionId) {
    currentPayload.activeSession.heartbeat = {
      ...(currentPayload.activeSession.heartbeat || {}),
      enabled: Boolean(enabled),
    };
  }
  if (Array.isArray(currentPayload.sessions)) {
    for (const sess of currentPayload.sessions) {
      if (sess.sessionId === sessionId) {
        sess.heartbeat = {
          ...(sess.heartbeat || {}),
          enabled: Boolean(enabled),
        };
      }
    }
  }
}

function syncEnabledSet(enabledSessionIds) {
  if (!currentPayload || !Array.isArray(enabledSessionIds)) return;
  const enabledSet = new Set(enabledSessionIds);
  if (currentPayload.activeSession?.sessionId) {
    currentPayload.activeSession.heartbeat = {
      ...(currentPayload.activeSession.heartbeat || {}),
      enabled: enabledSet.has(currentPayload.activeSession.sessionId),
    };
  }
  if (Array.isArray(currentPayload.sessions)) {
    for (const sess of currentPayload.sessions) {
      sess.heartbeat = {
        ...(sess.heartbeat || {}),
        enabled: enabledSet.has(sess.sessionId),
      };
    }
  }
}

async function toggleHeartbeat(sessionId, nextEnabled) {
  if (!sessionId || sessionId === 'none' || pendingHeartbeatIds.has(sessionId)) return;
  statsRequestSeq += 1;
  pendingHeartbeatIds.add(sessionId);
  applyLocalHeartbeatState(sessionId, nextEnabled);
  render();

  try {
    const res = await app.callServerTool({
      name: 'set_cache_heartbeat',
      arguments: {
        sessionId,
        enabled: Boolean(nextEnabled),
      },
    });
    if (Array.isArray(res?.structuredContent?.enabledSessionIds)) {
      syncEnabledSet(res.structuredContent.enabledSessionIds);
    }
  } catch {
    // Reconcile state from server below.
  } finally {
    pendingHeartbeatIds.delete(sessionId);
    render();
    refreshStats(true);
  }
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;

  if (!currentPayload || !currentPayload.activeSession) {
    root.innerHTML = `<div class="loading">Loading context metrics...</div>`;
    return;
  }

  const s = currentPayload.activeSession;
  const total = s.currentTotal || 0;
  const contextLimit = getModelContextLimit(s.model, total);
  const cache = s.currentCache || 0;
  const uncached = s.currentUncached || 0;
  const free = Math.max(0, contextLimit - total);

  const pct = Math.min(100, (total / contextLimit) * 100);
  const cachePct = Math.min(100, (cache / contextLimit) * 100);
  const uncachedPct = Math.min(100 - cachePct, (uncached / contextLimit) * 100);

  const delta = s.lastStepDelta || 0;
  const deltaText =
    delta < 0
      ? `${formatTokens(delta)} compacted`
      : `+${formatTokens(delta)} this step`;
  const deltaCls = delta < 0 ? 'delta-compacted' : 'delta-normal';

  const lastBadge = getLastStepBadge(s.lastStepStatus);
  const lastCacheShare = total > 0 ? (cache / total) * 100 : 0;
  const lastFreshShare = Math.max(0, 100 - lastCacheShare);

  const sessHit = s.sessionCacheHitTokens || 0;
  const sessFresh = s.sessionFreshTokens || 0;
  const sessDenom = sessHit + sessFresh;
  const sessCacheShare = sessDenom > 0 ? (sessHit / sessDenom) * 100 : 0;
  const sessFreshShare = Math.max(0, 100 - sessCacheShare);
  const sessHitRate = typeof s.sessionCacheHitRate === 'number' ? s.sessionCacheHitRate : 0;
  const warmRateText =
    typeof s.warmCacheHitRate === 'number'
      ? `Warm ${s.warmCacheHitRate.toFixed(0)}%`
      : 'Turn 1';

  const refMs = s.lastResponseMs || s.mtimeMs || Date.now();
  const elapsedSec = Math.max(0, Math.floor((Date.now() - refMs) / 1000));
  const cw = getCacheWindowInfo(elapsedSec);

  const hbEnabled = Boolean(s.heartbeat?.enabled);
  const hbInterval =
    typeof s.heartbeat?.intervalSec === 'number' && s.heartbeat.intervalSec > 0
      ? s.heartbeat.intervalSec
      : 180;
  const activeHbPending = pendingHeartbeatIds.has(s.sessionId);

  const sessions = Array.isArray(currentPayload.sessions) ? currentPayload.sessions : [];
  const warmCount = sessions.filter((sess) => Boolean(sess.heartbeat?.enabled)).length;
  const visibleSessions = showAllSessions ? sessions : sessions.slice(0, 5);
  const sessionsMetaText =
    warmCount > 0 ? `${warmCount} warm · ${sessions.length} recent` : `${sessions.length} recent`;

  const sessionsHtml = visibleSessions
    .map((sess) => {
      const isCurrent = sess.sessionId === s.sessionId;
      const rowHbOn = Boolean(sess.heartbeat?.enabled);
      const rowHbPending = pendingHeartbeatIds.has(sess.sessionId);
      const metaLabel = `${sess.surface || 'Antigravity'} · ${formatTokens(sess.currentTotal || 0)}`;
      return `
        <div class="session-row${isCurrent ? ' current' : ''}">
          <button
            type="button"
            class="session-row-select"
            data-select-session="${escapeHtml(sess.sessionId)}"
            title="Inspect conversation ${escapeHtml(sess.sessionId)}"
          >
            <span class="session-row-title">
              ${isCurrent ? '<span class="active-dot" title="Viewing conversation"></span>' : ''}
              <span class="session-row-name">${escapeHtml(sess.title || sess.sessionId)}</span>
            </span>
            <span class="session-row-meta">${escapeHtml(metaLabel)}</span>
          </button>
          <button
            type="button"
            class="hb-row-btn ${rowHbOn ? 'on' : 'off'}"
            data-hb-session="${escapeHtml(sess.sessionId)}"
            data-hb-enabled="${rowHbOn ? 'true' : 'false'}"
            aria-pressed="${rowHbOn ? 'true' : 'false'}"
            title="${rowHbOn ? 'Disable cache keep-warm for this conversation' : 'Enable cache keep-warm for this conversation'}"
            ${rowHbPending ? 'disabled' : ''}
          >🔥</button>
        </div>
      `;
    })
    .join('');

  const sessionsCardHtml = sessions.length
    ? `
      <section class="card-section">
        <div class="section-header">
          <span class="section-title">CONVERSATIONS</span>
          <div class="steps-header-right">
            <span class="section-meta">${sessionsMetaText}</span>
            ${
              selectedSessionId
                ? '<button id="followActiveBtn" type="button" class="follow-active-btn">Follow active</button>'
                : ''
            }
            ${
              sessions.length > 5
                ? `<button id="toggleSessionsBtn" type="button" class="toggle-steps-btn">${showAllSessions ? 'Show 5' : 'Show all'}</button>`
                : ''
            }
          </div>
        </div>
        <div class="sessions-list">
          ${sessionsHtml}
        </div>
      </section>
    `
    : '';

  const models = Array.isArray(s.modelBreakdown) ? s.modelBreakdown : [];
  const maxModelTokens = Math.max(1, ...models.map((m) => m.totalTokens || 0));

  const modelsHtml = models.length
    ? models
        .map((m) => {
          const barW = Math.max(6, Math.round(((m.totalTokens || 0) / maxModelTokens) * 100));
          return `
            <div class="model-row">
              <div class="model-bar" style="width: ${barW}%"></div>
              <div class="model-top">
                <span class="model-name">
                  ${m.isActive ? '<span class="active-dot" title="Active model"></span>' : ''}
                  <span>${escapeHtml(m.model)}</span>
                </span>
                <span class="model-turns">${m.turns} ${m.turns === 1 ? 'turn' : 'turns'}</span>
              </div>
              <div class="model-tokens">
                <span>In: <strong>${formatTokens(m.inputTokens)}</strong></span>
                <span>Cache: <strong>${formatTokens(m.cacheTokens)}</strong></span>
                <span>Out: <strong>${formatTokens(m.outputTokens)}</strong></span>
              </div>
            </div>
          `;
        })
        .join('')
    : `<div class="empty-spikes">No model usage recorded yet</div>`;

  const comp = s.composition || { systemAndSchemas: 0, toolOutputs: 0, assistant: 0, user: 0 };
  const compSum = Math.max(1, comp.systemAndSchemas + comp.toolOutputs + comp.assistant + comp.user);
  const compSysPct = (comp.systemAndSchemas / compSum) * 100;
  const compToolPct = (comp.toolOutputs / compSum) * 100;
  const compAsstPct = (comp.assistant / compSum) * 100;
  const compUserPct = Math.max(0, 100 - compSysPct - compToolPct - compAsstPct);

  const spd = s.speed || {};
  const sub = s.subagents || { count: 0, totalOutputTokens: 0 };
  const speedText =
    typeof spd.lastTokPerSec === 'number'
      ? `Speed: <strong>${spd.lastTokPerSec.toFixed(0)} tok/s</strong>${
          typeof spd.avgTokPerSec === 'number' ? ` (avg ${spd.avgTokPerSec.toFixed(0)})` : ''
        }`
      : '';
  const subText =
    sub.count > 0
      ? `Subagents: <strong>${sub.count}</strong> (+${formatTokens(sub.totalOutputTokens)} out)`
      : '';

  const maxSpikeDelta = Math.max(1, ...(s.topSpikes || []).map((sp) => sp.delta || 0));
  const spikesHtml =
    s.topSpikes && s.topSpikes.length > 0
      ? s.topSpikes
          .map((sp) => {
            const barWidth = Math.max(6, Math.round((sp.delta / maxSpikeDelta) * 100));
            return `
              <div class="spike-row">
                <div class="spike-bar" style="width: ${barWidth}%"></div>
                <div class="spike-content">
                  <span class="spike-step">#${sp.stepIndex}</span>
                  <span class="spike-label" title="${escapeHtml(sp.label)}">${escapeHtml(sp.label)}</span>
                  <span class="spike-delta">+${formatTokens(sp.delta)}</span>
                </div>
              </div>
            `;
          })
          .join('')
      : `<div class="empty-spikes">No significant context spikes yet</div>`;

  const timeline = Array.isArray(s.timeline) ? s.timeline : [];
  const reversedSteps = [...timeline].reverse();
  const visibleSteps = showAllSteps ? reversedSteps : reversedSteps.slice(0, 10);

  const stepsHtml = visibleSteps.length
    ? visibleSteps
        .map((st) => {
          const rate = typeof st.cacheHitRate === 'number' ? st.cacheHitRate : 0;
          const rateCls = getStepRateClass(rate);
          const tags = [];
          if (st.isModelSwitch) tags.push('<span class="step-tag switch">model switch</span>');
          if (st.isCompaction) tags.push('<span class="step-tag compact">compacted</span>');
          const toolText = st.toolSummary ? ` · ${escapeHtml(st.toolSummary)}` : '';
          return `
            <div class="step-row">
              <div class="step-main">
                <span class="step-num">#${st.stepIndex}</span>
                <span class="step-total">${formatTokens(st.total)}</span>
                <span class="step-time">${formatTimeOfDay(st.createdAt)}</span>
                ${tags.join('')}
                <span class="step-rate ${rateCls}">${rate.toFixed(1)}%</span>
              </div>
              <div class="step-sub">
                ${formatTokens(st.cache)} cached · ${formatTokens(st.uncached)} fresh · ${formatTokens(st.output)} out${toolText}
              </div>
            </div>
          `;
        })
        .join('')
    : `<div class="empty-spikes">No model steps recorded yet</div>`;

  const shortIdText = copiedShortId ? 'Copied!' : escapeHtml(s.shortId || s.sessionId.slice(0, 8));

  root.innerHTML = `
    <div class="panel">
      <header class="header">
        <div class="header-left">
          <div class="session-title" title="${escapeHtml(s.title)}">${escapeHtml(s.title)}</div>
          <div class="subtitle">
            ${s.surface ? `<span class="surface-pill">${escapeHtml(s.surface)}</span>` : ''}
            ${s.isOrchestrator ? '<span class="orch-pill">Orchestrator</span>' : ''}
            <span class="model-pill">${escapeHtml(s.model)}</span>
            <button id="copyIdBtn" class="short-id-btn" title="Copy full conversation ID: ${escapeHtml(s.sessionId)}">${shortIdText}</button>
          </div>
        </div>
        <button id="liveToggle" class="live-badge ${isLive ? 'active' : 'paused'}" title="Toggle 3s live polling">
          <span class="live-dot"></span>
          <span>${isLive ? 'Live' : 'Paused'}</span>
        </button>
      </header>

      <section class="meter-section">
        <div class="meter-kicker-row">
          <span class="kicker">ACTIVE CONTEXT</span>
          <span class="step-delta ${deltaCls}">${deltaText}</span>
        </div>
        <div class="meter-top">
          <div class="limit-wrap">
            <span class="pct-readout">${formatTokens(total)}</span>
            <span class="limit-static">/ ${formatTokens(contextLimit)} tokens</span>
          </div>
          <div class="pct-pill">${pct.toFixed(1)}%</div>
        </div>
        <div class="progress-track">
          <div class="progress-cache" style="width: ${cachePct.toFixed(2)}%"></div>
          <div class="progress-uncached" style="width: ${uncachedPct.toFixed(2)}%"></div>
        </div>
        <div class="breakdown-row">
          <div class="breakdown-left">
            <span class="legend-item"><span class="dot cache"></span>Cached: <strong>${formatTokens(cache)}</strong></span>
            <span class="legend-item"><span class="dot fresh"></span>Fresh: <strong>${formatTokens(uncached)}</strong></span>
          </div>
          <div class="breakdown-free">Free: <strong>${formatTokens(free)}</strong></div>
        </div>
      </section>

      <section class="dual-grid">
        <div class="cache-card">
          <div class="cache-card-top">
            <span class="kicker">LAST STEP CACHE</span>
            <span class="status-badge ${lastBadge.cls}">${lastBadge.text}</span>
          </div>
          <div class="cache-big">${s.cacheHitRate.toFixed(1)}%</div>
          <div class="mini-track">
            <div class="mini-cache" style="width: ${lastCacheShare.toFixed(1)}%"></div>
            <div class="mini-fresh" style="width: ${lastFreshShare.toFixed(1)}%"></div>
          </div>
          <div class="cache-sub">${formatTokens(cache)} hit · ${formatTokens(uncached)} fresh</div>
        </div>

        <div class="cache-card">
          <div class="cache-card-top">
            <span class="kicker">SESSION CACHE</span>
            <span class="status-badge badge-neutral">${warmRateText}</span>
          </div>
          <div class="cache-big">${sessHitRate.toFixed(1)}%</div>
          <div class="mini-track">
            <div class="mini-cache" style="width: ${sessCacheShare.toFixed(1)}%"></div>
            <div class="mini-fresh" style="width: ${sessFreshShare.toFixed(1)}%"></div>
          </div>
          <div class="cache-sub">${formatTokens(sessHit)} hit · ${formatTokens(sessFresh)} fresh</div>
        </div>
      </section>

      <section id="cacheWindowSection" class="card-section${cw.tone === 'critical' ? ' cw-section-critical' : ''}">
        <div class="cw-top">
          <div class="cw-left">
            <span class="kicker">CACHE WINDOW</span>
            <span id="cacheWindowLabel" class="cw-status cw-${cw.tone}">${cw.label}</span>
          </div>
          <span id="cacheWindowTime" class="cw-time">${cw.timeText}</span>
        </div>
        <div class="cw-bar-track">
          <div id="cacheWindowBar" class="cw-bar-fill cw-bar-${cw.tone}" style="width: ${cw.pct.toFixed(1)}%"></div>
        </div>
        <div class="cw-heartbeat-row">
          <span class="cw-heartbeat-meta">Keep-warm (${hbInterval}s)</span>
          <button
            id="activeHeartbeatBtn"
            type="button"
            class="hb-toggle ${hbEnabled ? 'on' : 'off'}"
            aria-pressed="${hbEnabled ? 'true' : 'false'}"
            title="${hbEnabled ? `Disable ${hbInterval}s cache keep-warm heartbeat for this conversation` : `Enable ${hbInterval}s cache keep-warm heartbeat for this conversation`}"
            ${s.sessionId === 'none' || activeHbPending ? 'disabled' : ''}
          >🔥 ${hbEnabled ? 'On' : 'Off'}</button>
        </div>
        <div class="cw-footer">
          <span>Turns / Steps: <strong>${s.userMessages} / ${s.turns}</strong>${s.compactionCount > 0 ? ` · ${s.compactionCount} compacted` : ''}</span>
          <span>Output: <strong>${formatTokens(s.totalOutputTokens)} tok</strong></span>
        </div>
        ${
          speedText || subText
            ? `<div class="cw-extra"><span>${speedText}</span><span>${subText}</span></div>`
            : ''
        }
      </section>

      ${sessionsCardHtml}

      <section class="card-section">
        <div class="section-header">
          <span class="section-title">Models</span>
          <span class="section-meta">${s.isOrchestrator ? `Orchestrator · ${models.length} models` : `${models.length || 1} model`}</span>
        </div>
        <div class="models-list">
          ${modelsHtml}
        </div>
      </section>

      <section class="card-section">
        <div class="section-header">
          <span class="section-title">CONTEXT BREAKDOWN</span>
          <span class="section-meta">est. from transcript</span>
        </div>
        <div class="comp-track">
          <div class="comp-seg comp-sys" style="width: ${compSysPct.toFixed(1)}%" title="System & Schemas: ${formatTokens(comp.systemAndSchemas)}"></div>
          <div class="comp-seg comp-tool" style="width: ${compToolPct.toFixed(1)}%" title="Tool Outputs: ${formatTokens(comp.toolOutputs)}"></div>
          <div class="comp-seg comp-asst" style="width: ${compAsstPct.toFixed(1)}%" title="Assistant: ${formatTokens(comp.assistant)}"></div>
          <div class="comp-seg comp-user" style="width: ${compUserPct.toFixed(1)}%" title="User: ${formatTokens(comp.user)}"></div>
        </div>
        <div class="comp-legend">
          <span class="legend-item"><span class="dot sys"></span>System/Schemas: <strong>${formatTokens(comp.systemAndSchemas)}</strong></span>
          <span class="legend-item"><span class="dot tool"></span>Tools: <strong>${formatTokens(comp.toolOutputs)}</strong></span>
          <span class="legend-item"><span class="dot asst"></span>Assistant: <strong>${formatTokens(comp.assistant)}</strong></span>
          <span class="legend-item"><span class="dot usr"></span>User: <strong>${formatTokens(comp.user)}</strong></span>
        </div>
      </section>

      <section class="card-section">
        <div class="section-header">
          <span class="section-title">CONTEXT & CACHE TREND</span>
          <div class="trend-legend">
            <span class="legend-item"><span class="dot cache"></span>Cached</span>
            <span class="legend-item"><span class="dot fresh"></span>Fresh</span>
          </div>
        </div>
        <div class="chart-wrap">
          ${renderTrendBars(timeline)}
        </div>
      </section>

      <section class="card-section">
        <div class="section-header">
          <span class="section-title">Top Spikes</span>
          <span class="section-meta">top 5</span>
        </div>
        <div class="spikes-list">
          ${spikesHtml}
        </div>
      </section>

      <section class="card-section">
        <div class="section-header">
          <span class="section-title">RECENT MODEL STEPS</span>
          <div class="steps-header-right">
            <span class="section-meta">${visibleSteps.length} / ${reversedSteps.length}</span>
            ${
              reversedSteps.length > 10
                ? `<button id="toggleStepsBtn" class="toggle-steps-btn">${showAllSteps ? 'Show 10' : 'Show all'}</button>`
                : ''
            }
          </div>
        </div>
        <div class="steps-list">
          ${stepsHtml}
        </div>
      </section>
    </div>
  `;

  document.getElementById('liveToggle')?.addEventListener('click', () => {
    isLive = !isLive;
    if (isLive) {
      startPolling();
      refreshStats();
    } else {
      stopPolling();
    }
    render();
  });

  document.getElementById('toggleStepsBtn')?.addEventListener('click', () => {
    showAllSteps = !showAllSteps;
    render();
  });

  document.getElementById('activeHeartbeatBtn')?.addEventListener('click', () => {
    toggleHeartbeat(s.sessionId, !hbEnabled);
  });

  document.getElementById('followActiveBtn')?.addEventListener('click', () => {
    selectedSessionId = null;
    refreshStats(true);
  });

  document.getElementById('toggleSessionsBtn')?.addEventListener('click', () => {
    showAllSessions = !showAllSessions;
    render();
  });

  root.querySelectorAll('.hb-row-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetId = btn.getAttribute('data-hb-session');
      const currentlyOn = btn.getAttribute('data-hb-enabled') === 'true';
      if (targetId) {
        toggleHeartbeat(targetId, !currentlyOn);
      }
    });
  });

  root.querySelectorAll('.session-row-select').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-select-session');
      if (targetId) {
        selectedSessionId = targetId;
        refreshStats(true);
      }
    });
  });

  document.getElementById('copyIdBtn')?.addEventListener('click', async () => {
    if (!s.sessionId || s.sessionId === 'none') return;
    try {
      await navigator.clipboard.writeText(s.sessionId);
      copiedShortId = true;
      render();
      setTimeout(() => {
        copiedShortId = false;
        render();
      }, 1500);
    } catch {
      // ignore clipboard denial
    }
  });
}

async function refreshStats(force = false) {
  if (isFetching) {
    if (force) queuedRefresh = true;
    return;
  }
  isFetching = true;
  const reqSeq = ++statsRequestSeq;
  try {
    const targetId = selectedSessionId || hostSessionId;
    const args = targetId ? { sessionId: targetId } : {};
    const result = await app.callServerTool({
      name: 'get_context_stats',
      arguments: args,
    });
    if (reqSeq === statsRequestSeq && result?.structuredContent) {
      currentPayload = result.structuredContent;
      render();
    }
  } catch {
    // ignore transient poll errors
  } finally {
    isFetching = false;
    if (queuedRefresh) {
      queuedRefresh = false;
      refreshStats(true);
    }
  }
}

function startPolling() {
  stopPolling();
  if (!isLive) return;
  pollTimer = setInterval(refreshStats, 3000);
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startClock() {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = setInterval(updateCacheWindowClock, 1000);
}

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    currentPayload = result.structuredContent;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  const detected = extractHostSessionId(ctx);
  if (detected && detected !== hostSessionId) {
    hostSessionId = detected;
    selectedSessionId = null;
  }
};

async function init() {
  render();
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  hostSessionId = extractHostSessionId(ctx);
  await refreshStats();
  startPolling();
  startClock();
}

init();
