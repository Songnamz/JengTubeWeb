import { api } from '../lib/api';

export interface Cue {
  start: number;
  end: number;
  text: string;
}

const ts = (t: string) => {
  const p = t.trim().split(':');
  const [h, m, s] = p.length === 3 ? p : ['0', ...p];
  return +h * 3600 + +m * 60 + parseFloat(s.replace(',', '.'));
};

export function parseVtt(vtt: string): Cue[] {
  const out: Cue[] = [];
  for (const block of vtt.replace(/\r/g, '').split(/\n\n+/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const text = lines
      .slice(i + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&nbsp;/g, ' ')
      .trim();
    if (text) out.push({ start: ts(a), end: ts(b.trim().split(' ')[0]), text });
  }
  return out;
}

const cache = new Map<string, Promise<Cue[]>>();
export function loadCaptions(id: string, lang: string, auto: boolean): Promise<Cue[]> {
  const key = `${id}:${lang}:${auto}`;
  if (!cache.has(key)) {
    const p = fetch(api.captionsUrl(id, lang, auto))
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('Captions unavailable'))))
      .then(parseVtt);
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return cache.get(key)!;
}

/** Cues showing at time t (binary search; cues are sorted by start). */
export function activeCues(cues: Cue[], t: number): Cue[] {
  let lo = 0;
  let hi = cues.length - 1;
  let first = cues.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].end > t) {
      first = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  const out: Cue[] = [];
  for (let i = Math.max(0, first - 3); i < cues.length && cues[i].start <= t; i++) if (cues[i].end > t && cues[i].start <= t) out.push(cues[i]);
  return out;
}
