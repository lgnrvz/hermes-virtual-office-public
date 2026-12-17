export function fmtK(n: number | null | undefined): string {
  const v = Number(n || 0);
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return String(v);
}

export function fmtInt(n: number | null | undefined): string {
  return Number(n || 0).toLocaleString();
}

export function fmtBytes(n: number | null | undefined): string {
  const v = Number(n || 0);
  if (!isFinite(v) || v < 0) return '—';
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  if (v < 1024 * 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1)} MB`;
  return `${(v / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function fmtCostUsd(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || (usd as unknown) === '' || Number.isNaN(Number(usd))) {
    return 'n/a';
  }
  const n = Number(usd);
  if (n === 0) return '$0';
  if (n < 0.01) return `$${n.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
  return `$${n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`;
}

export function fmtPHP(usd: number | null | undefined, rate: number): string {
  if (usd === null || usd === undefined || (usd as unknown) === '' || Number.isNaN(Number(usd))) {
    return 'n/a';
  }
  const v = Number(usd) * rate;
  if (v === 0) return '₱0';
  if (v < 0.01) return `₱${v.toFixed(6).replace(/0+$/, '').replace(/\.$/, '')}`;
  if (v < 1) return `₱${v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`;
  return `₱${v.toFixed(2)}`;
}

export function usdTitle(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || (usd as unknown) === '' || Number.isNaN(Number(usd))) {
    return 'Cost not available (pricing unknown)';
  }
  return `USD: ${fmtCostUsd(usd)}`;
}

export function fmtDur(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return '—';
  let s = Math.max(0, Math.floor(Number(seconds)));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  s %= 60;
  if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`;
  const h = Math.floor(m / 60);
  const min = m % 60;
  if (h < 48) return `${h}h ${String(min).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function fmtClock(epoch: number | null | undefined): string {
  if (!epoch) return '—';
  return new Date(epoch * 1000).toLocaleTimeString([], { hour12: false });
}

export function fmtDateTime(epoch: number | null | undefined): string {
  if (!epoch) return '—';
  return new Date(epoch * 1000).toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function cap(s: string | null | undefined): string {
  const v = String(s || '');
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : '';
}

export const FALLBACK_USD_PHP = 64.000918;

export function statusColorClass(status: string): string {
  switch (status) {
    case 'running':
      return 'text-blue-700';
    case 'completed':
      return 'text-emerald-700';
    case 'failed':
      return 'text-red-700';
    case 'stopped':
    case 'cancelled':
    case 'expired':
      return 'text-[#7B6756]';
    default:
      return 'text-[#4A3B30]';
  }
}
