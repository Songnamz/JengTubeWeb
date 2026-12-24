import { createHmac, randomBytes } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import type { Context } from 'hono';
import { HttpError, Streams, StreamFormat, streams } from './yt.js';

const SECRET = process.env.PROXY_SECRET ? Buffer.from(process.env.PROXY_SECRET) : randomBytes(32);
const ALLOWED_HOSTS = /(^|\.)(googlevideo\.com|youtube\.com|ytimg\.com|ggpht\.com)$/;

const sig = (s: string) => createHmac('sha256', SECRET).update(s).digest('base64url').slice(0, 24);

// googlevideo URLs carry this server's IP address, so the browser only ever sees an
// opaque key. Keys live as long as the URLs do (about 6 hours).
const links = new LRUCache<string, string>({ max: 200_000, ttl: 6 * 60 * 60 * 1000 });

export function signed(path: '/v1/vp' | '/v1/hls', url: string): string {
  const key = sig(url);
  links.set(key, url);
  return `${path}/${key}`;
}

function verify(c: Context): string {
  const url = links.get(c.req.param('key') ?? '');
  if (!url) throw new HttpError(410, 'Link expired');
  if (!ALLOWED_HOSTS.test(new URL(url).hostname)) throw new HttpError(403, 'Host not allowed');
  return url;
}

const UA = 'com.oculus.browser/1.0 (Linux; Android 12; Quest 3) AppleWebKit/537.36';

/** Streams a googlevideo URL to the browser, passing Range through so seeking works. */
export async function proxy(c: Context): Promise<Response> {
  const url = verify(c);
  const headers: Record<string, string> = { 'User-Agent': UA, Accept: '*/*' };
  const range = c.req.header('range');
  if (range) headers.Range = range;
  const ac = new AbortController();
  c.req.raw.signal.addEventListener('abort', () => ac.abort());
  const upstream = await fetch(url, { headers, signal: ac.signal, redirect: 'follow' });
  if (upstream.status === 403 || upstream.status === 410) {
    return new Response('Expired', { status: 410, headers: { 'Cache-Control': 'no-store' } });
  }
  const out = new Headers();
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified']) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  out.set('Cache-Control', 'private, max-age=3600');
  out.set('Access-Control-Allow-Origin', '*');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

/** HLS playlists (live videos): every URL inside is rewritten to go through this server. */
export async function hls(c: Context): Promise<Response> {
  const url = verify(c);
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) return new Response('Upstream error', { status: r.status === 403 ? 410 : 502 });
  const base = new URL(url);
  const text = await r.text();
  // In a media playlist the plain lines are segments; in a master playlist they are playlists.
  const media = /#EXTINF|#EXT-X-TARGETDURATION/.test(text);
  const body = text
    .split('\n')
    .map((line) => {
      const rewrite = (u: string, isList: boolean) => signed(isList ? '/v1/hls' : '/v1/vp', new URL(u, base).toString());
      if (line.startsWith('#EXT-X-MAP') || line.startsWith('#EXT-X-PART') || line.startsWith('#EXT-X-PRELOAD-HINT'))
        return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${rewrite(u, false)}"`);
      if (line.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, u) => `URI="${rewrite(u, true)}"`);
      if (line.trim()) return rewrite(line.trim(), !media);
      return line;
    })
    .join('\n');
  return new Response(body, {
    headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' },
  });
}

// ---------------------------------------------------------------------------
// DASH manifest made from the adaptive formats (SegmentBase: one file per
// format, byte ranges from the index). The browser's player picks the codec.
// ---------------------------------------------------------------------------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function codecsOf(mime: string): { type: string; codecs: string } {
  const [type, rest] = mime.split(';');
  const codecs = rest?.match(/codecs="([^"]+)"/)?.[1] ?? '';
  return { type: type.trim(), codecs };
}

export function dashManifest(st: Streams): string {
  const usable = st.adaptive.filter((f) => f.initRange && f.indexRange);
  const dur = st.duration || Math.max(...usable.map((f) => (f.approxDurationMs ?? 0) / 1000));
  const groups = new Map<string, StreamFormat[]>();
  for (const f of usable) {
    const { type, codecs } = codecsOf(f.mime);
    const family = codecs.split('.')[0];
    const lang = type.startsWith('audio') ? f.lang ?? 'und' : '';
    const key = `${type}|${family}|${lang}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(f);
  }
  let id = 0;
  const sets = [...groups.entries()].map(([key, list]) => {
    const [type, , lang] = key.split('|');
    const isAudio = type.startsWith('audio');
    const first = list[0];
    const langAttr = isAudio && lang && lang !== 'und' ? ` lang="${esc(lang)}"` : '';
    const role = isAudio && first.defaultAudio !== false ? '<Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/>' : isAudio ? '<Role schemeIdUri="urn:mpeg:dash:role:2011" value="dub"/>' : '';
    const label = isAudio && first.langName ? `<Label>${esc(first.langName)}</Label>` : '';
    const reps = list
      .map((f) => {
        const { codecs } = codecsOf(f.mime);
        const url = esc(signed('/v1/vp', f.url));
        const dims = isAudio ? `audioSamplingRate="48000"` : `width="${f.width}" height="${f.height}" frameRate="${f.fps ?? 30}"`;
        return `<Representation id="${f.itag}${isAudio && f.lang ? '-' + esc(f.lang) : ''}" codecs="${codecs}" bandwidth="${f.bitrate}" ${dims}>${isAudio ? '<AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="2"/>' : ''}<BaseURL>${url}</BaseURL><SegmentBase indexRange="${f.indexRange!.start}-${f.indexRange!.end}"><Initialization range="${f.initRange!.start}-${f.initRange!.end}"/></SegmentBase></Representation>`;
      })
      .join('');
    return `<AdaptationSet id="${id++}" mimeType="${type}" subsegmentAlignment="true"${langAttr}>${role}${label}${reps}</AdaptationSet>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static" minBufferTime="PT1.5S" mediaPresentationDuration="PT${dur}S"><Period duration="PT${dur}S">${sets.join('')}</Period></MPD>`;
}

const avoidOf = (c: Context) => (c.req.query('avoid') ?? '').split(',').filter((x) => /^[A-Z_]+$/.test(x));

export async function manifest(c: Context, id: string): Promise<Response> {
  const st = await streams(id, avoidOf(c));
  return new Response(dashManifest(st), {
    headers: { 'Content-Type': 'application/dash+xml', 'Cache-Control': 'private, max-age=600' },
  });
}

/** What the player needs: manifest links, captions, storyboard. No raw googlevideo URLs. */
export async function playback(id: string, avoid: string[] = []) {
  const st = await streams(id, avoid);
  const hasDash = st.adaptive.some((f) => f.initRange && f.indexRange);
  const audioLangs = [
    ...new Map(
      st.adaptive.filter((f) => f.mime.startsWith('audio') && f.lang).map((f) => [f.lang, { lang: f.lang!, name: f.langName ?? f.lang!, default: !!f.defaultAudio }]),
    ).values(),
  ];
  const bestProgressive = [...st.progressive].sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
  return {
    id,
    live: st.live,
    duration: st.duration,
    client: st.client === 'NONE' ? undefined : st.client,
    embedOnly: st.client === 'NONE' || undefined,
    dash: !st.live && hasDash ? `/v1/manifest/${id}.mpd${avoid.length ? `?avoid=${avoid.join(',')}` : ''}` : undefined,
    hls: st.hls ? signed('/v1/hls', st.hls) : undefined,
    progressive: bestProgressive ? signed('/v1/vp', bestProgressive.url) : undefined,
    captions: st.captions.map((c) => ({ lang: c.lang, name: c.name, auto: c.auto })),
    translationLangs: st.translationLangs,
    audioLangs,
    storyboard: st.storyboard,
    expiresAt: st.expiresAt,
  };
}

// ---------------------------------------------------------------------------
// Captions as WebVTT, optionally machine-translated by YouTube.
// ---------------------------------------------------------------------------

export async function captions(id: string, lang: string, auto: boolean, tlang?: string): Promise<string> {
  const st = await streams(id);
  const track =
    st.captions.find((c) => c.lang === lang && c.auto === auto) ?? st.captions.find((c) => c.lang === lang) ?? st.captions[0];
  if (!track) throw new HttpError(404, 'No captions');
  const get = async (tl?: string) => {
    const u = new URL(track.url);
    u.searchParams.set('fmt', 'srv3');
    if (tl) u.searchParams.set('tlang', tl);
    const r = await fetch(u, { headers: { 'User-Agent': UA } });
    if (!r.ok) throw new HttpError(r.status === 429 ? 503 : 502, 'Captions unavailable');
    const body = await r.text();
    if (body.startsWith('WEBVTT')) return body;
    if (!body.includes('<timedtext')) throw new HttpError(502, 'Captions unavailable');
    return srv3ToVtt(body);
  };
  if (!tlang) return get();
  try {
    return await get(tlang);
  } catch {
    // YouTube often refuses translations to a server (429): translate the track here instead.
    return translateVtt(await get(), tlang);
  }
}

// ---------------------------------------------------------------------------
// Caption translation through Google Translate, when YouTube's own is refused.
// ---------------------------------------------------------------------------

const GT_LANG: Record<string, string> = { 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' };

async function gtranslate(text: string, tl: string): Promise<string> {
  const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(GT_LANG[tl] ?? tl)}&dt=t`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'User-Agent': UA },
    body: new URLSearchParams({ q: text }),
  });
  if (!r.ok) throw new HttpError(r.status === 429 ? 503 : 502, 'Captions unavailable');
  const data = (await r.json()) as any;
  return (data?.[0] ?? []).map((s: any) => s?.[0] ?? '').join('');
}

/** Run tasks a few at a time. */
async function pool<T>(tasks: (() => Promise<T>)[], n: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        out[i] = await tasks[i]();
      }
    }),
  );
  return out;
}

/** Translate a WebVTT document's cue text, keeping its timing. Lines go in batches, one per line. */
export async function translateVtt(vtt: string, tl: string): Promise<string> {
  const blocks = vtt.replace(/\r/g, '').split(/\n\n+/);
  const cues: { head: string; text: string }[] = [];
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const text = lines.slice(i + 1).join(' ').replace(/\s+/g, ' ').trim();
    if (text) cues.push({ head: lines[i], text });
  }
  const batches: number[][] = [];
  let cur: number[] = [];
  let len = 0;
  cues.forEach((c, i) => {
    if (cur.length && len + c.text.length > 3000) {
      batches.push(cur);
      cur = [];
      len = 0;
    }
    cur.push(i);
    len += c.text.length + 1;
  });
  if (cur.length) batches.push(cur);
  const done = await pool(
    batches.map((b) => async () => {
      const parts = (await gtranslate(b.map((i) => cues[i].text).join('\n'), tl)).split('\n').map((x) => x.trim());
      if (parts.length === b.length) return parts;
      // The batch lost its line breaks: translate its lines one by one.
      return pool(b.map((i) => () => gtranslate(cues[i].text, tl)), 4);
    }),
    4,
  );
  const text = done.flat();
  return 'WEBVTT\n\n' + cues.map((c, i) => `${c.head}\n${text[i] || c.text}`).join('\n\n') + '\n';
}

const unescapeXml = (s: string) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');

const vttTime = (ms: number) => {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${s}`;
};

/** YouTube's srv3 XML (used for auto captions) to WebVTT, one cue per line of text. */
export function srv3ToVtt(xml: string): string {
  const cues: { start: number; end: number; text: string }[] = [];
  const re = /<p\s+([^>]*)>([\s\S]*?)<\/p>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const attrs = m[1];
    const t = Number(attrs.match(/\bt="(\d+)"/)?.[1] ?? NaN);
    const d = Number(attrs.match(/\bd="(\d+)"/)?.[1] ?? 0);
    if (isNaN(t)) continue;
    const text = unescapeXml(m[2].replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')).replace(/[ \t]+/g, ' ').trim();
    if (!text) continue;
    cues.push({ start: t, end: t + d, text });
  }
  // Auto captions overlap (the next line appears while the last is still shown): end each at the next.
  for (let i = 0; i < cues.length - 1; i++) if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;
  return 'WEBVTT\n\n' + cues.filter((c) => c.end > c.start).map((c) => `${vttTime(c.start)} --> ${vttTime(c.end)}\n${c.text}`).join('\n\n') + '\n';
}
