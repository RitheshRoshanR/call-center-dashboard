export function formatWaitSeconds(seconds: number | null): string {
  if (seconds === null || Number.isNaN(seconds)) {
    return '—';
  }
  const safe = Math.max(0, seconds);
  if (safe < 60) {
    return `${safe.toFixed(1)}s`;
  }
  const roundedTotal = Math.round(safe);
  const mins = Math.floor(roundedTotal / 60);
  const rem = roundedTotal % 60;
  return `${mins}m ${String(rem).padStart(2, '0')}s`;
}

export function formatUtcTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().slice(11, 19) + ' UTC';
}

export function formatIsoTimestamp(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toISOString().replace('T', ' ').slice(0, 23) + 'Z';
}
