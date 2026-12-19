import { tr } from './i18n';
import { useSettings } from './store';

export function clock(sec: number): string {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function compact(n?: number): string {
  if (n == null) return '';
  const lang = useSettings.getState().language;
  return new Intl.NumberFormat(lang === 'th' ? 'th-TH' : 'en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

export function ago(ms: number): string {
  const lang = useSettings.getState().language;
  const rtf = new Intl.RelativeTimeFormat(lang === 'th' ? 'th' : 'en', { numeric: 'auto' });
  const diff = (ms - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return rtf.format(Math.round(diff), 'second');
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  if (abs < 86400 * 365) return rtf.format(Math.round(diff / (86400 * 30)), 'month');
  return rtf.format(Math.round(diff / (86400 * 365)), 'year');
}

export function viewsText(v?: string): string | undefined {
  if (!v) return undefined;
  if (/^\d+$/.test(v)) return tr('%@ views', compact(Number(v)));
  return v;
}

export function minutes(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return tr('%@ min', m);
  return tr('%@ h %@ min', Math.floor(m / 60), m % 60);
}

export function bytes(n?: number): string {
  if (!n) return '';
  if (n > 1e9) return (n / 1e9).toFixed(1) + ' GB';
  if (n > 1e6) return Math.round(n / 1e6) + ' MB';
  return Math.round(n / 1e3) + ' KB';
}

export const watchUrl = (id: string, extra?: { list?: string; t?: number }) =>
  `/watch?v=${id}${extra?.list ? `&list=${extra.list}` : ''}${extra?.t ? `&t=${Math.floor(extra.t)}` : ''}`;

export const channelUrl = (id: string) => `/channel/${encodeURIComponent(id)}`;
