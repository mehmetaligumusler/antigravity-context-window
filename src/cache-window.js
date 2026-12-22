export const CACHE_TTL_SEC = 300;
export const CRITICAL_TTL_SEC = 60;

export function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function getCacheWindowInfo(elapsedSec) {
  const elapsed = Math.max(0, Math.floor(elapsedSec));
  const remaining = Math.max(0, CACHE_TTL_SEC - elapsed);
  const pct = Math.max(0, Math.min(100, (remaining / CACHE_TTL_SEC) * 100));
  if (remaining === 0) {
    return {
      label: 'Expired (5m TTL)',
      timeText: 'Expired',
      pct: 0,
      tone: 'cold',
    };
  }
  if (remaining <= CRITICAL_TTL_SEC) {
    return {
      label: 'Expiring in <1m',
      timeText: `${formatMMSS(remaining)} left`,
      pct,
      tone: 'critical',
    };
  }
  if (elapsed < 180) {
    return {
      label: 'Hot (5m TTL)',
      timeText: `${formatMMSS(remaining)} left`,
      pct,
      tone: 'hot',
    };
  }
  return {
    label: 'Expiring soon',
    timeText: `${formatMMSS(remaining)} left`,
    pct,
    tone: 'warm',
  };
}
