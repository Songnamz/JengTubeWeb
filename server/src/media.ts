import { createHmac, randomBytes } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import type { Context } from 'hono';
import { HttpError, Streams, StreamFormat, streams } from './yt.js';

const SECRET = process.env.PROXY_SECRET ? Buffer.from(process.env.PROXY_SECRET) : randomBytes(32);
const ALLOWED_HOSTS = /(^|\.)(googlevideo\.com|youtube\.com|ytimg\.com|ggpht\.com)$/;

const sig = (s: string) => createHmac('sha256', SECRET).update(s).digest('base64url').slice(0, 24);

// googlevideo URLs carry this server's IP address, so the browser only ever sees an
// opaque key. Keys live as long as the URLs do (about 6 hours).
const links = new LRUCache<string, string>({ max: 200_000, ttl: 6 * 60 * 60 * 1000 });

export function signed(path: '/api/vp' | '/api/hls', url: string): string {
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
      const rewrite = (u: string, isList: boolean) => signed(isList ? '/api/hls' : '/api/vp', new URL(u, base).toString());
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
        const url = esc(signed('/api/vp', f.url));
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
    dash: !st.live && hasDash ? `/api/manifest/${id}.mpd${avoid.length ? `?avoid=${avoid.join(',')}` : ''}` : undefined,
    hls: st.hls ? signed('/api/hls', st.hls) : undefined,
    progressive: bestProgressive ? signed('/api/vp', bestProgressive.url) : undefined,
    captions: st.captions.map((c) => ({ lang: c.lang, name: c.name, auto: c.auto })),
    translationLangs: st.translationLangs,
    audioLangs,
    storyboard: st.storyboard,
    downloads: downloadOptions(st),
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
  const u = new URL(track.url);
  u.searchParams.set('fmt', 'srv3');
  if (tlang) u.searchParams.set('tlang', tlang);
  const r = await fetch(u, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new HttpError(r.status === 429 ? 503 : 502, 'Captions unavailable');
  const body = await r.text();
  if (body.startsWith('WEBVTT')) return body;
  if (!body.includes('<timedtext')) throw new HttpError(502, 'Captions unavailable');
  return srv3ToVtt(body);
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

// ---------------------------------------------------------------------------
// Downloads: audio only or one file with picture and sound (joined by ffmpeg,
// copied without re-encoding).
// ---------------------------------------------------------------------------

export interface DownloadOption {
  id: string;
  label: string;
  kind: 'video' | 'audio';
  ext: string;
  size?: number;
}

function downloadOptions(st: Streams): DownloadOption[] {
  if (st.live) return [];
  const out: DownloadOption[] = [];
  const audio = bestAudio(st, 'mp4');
  const heights = [...new Set(st.adaptive.filter((f) => f.mime.startsWith('video/mp4') && f.mime.includes('avc1')).map((f) => f.height!))]
    .filter(Boolean)
    .sort((a, b) => b - a);
  for (const h of heights) {
    const v = st.adaptive.filter((f) => f.height === h && f.mime.includes('avc1')).sort((a, b) => b.bitrate - a.bitrate)[0];
    out.push({ id: `v${v.itag}`, label: `${h}p`, kind: 'video', ext: 'mp4', size: (v.contentLength ?? 0) + (audio?.contentLength ?? 0) || undefined });
  }
  if (!heights.length)
    for (const p of st.progressive) out.push({ id: `p${p.itag}`, label: p.quality ?? `${p.height}p`, kind: 'video', ext: 'mp4', size: p.contentLength });
  if (audio) out.push({ id: `a${audio.itag}`, label: 'Audio (m4a)', kind: 'audio', ext: 'm4a', size: audio.contentLength });
  return out;
}

function bestAudio(st: Streams, container: 'mp4' | 'webm'): StreamFormat | undefined {
  return st.adaptive
    .filter((f) => f.mime.startsWith(`audio/${container}`) && f.defaultAudio !== false)
    .sort((a, b) => b.bitrate - a.bitrate)[0];
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().slice(0, 150) || 'video';

const CHUNK = 5 * 1024 * 1024;

/**
 * Reads a whole googlevideo file in 5 MB ranges. YouTube slows a single long request down to
 * real-time speed, while ranged requests come at full speed.
 */
async function* chunks(f: StreamFormat, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  const total = f.contentLength;
  for (let at = 0; total === undefined || at < total; at += CHUNK) {
    const end = total === undefined ? at + CHUNK - 1 : Math.min(at + CHUNK, total) - 1;
    let r: Response | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      r = await fetch(f.url, { headers: { 'User-Agent': UA, Range: `bytes=${at}-${end}` }, signal });
      if (r.ok || r.status === 416) break;
      await r.arrayBuffer().catch(() => {});
      await new Promise((ok) => setTimeout(ok, 500 * (attempt + 1)));
    }
    if (!r || r.status === 416) return;
    if (!r.ok) throw new Error(`Upstream ${r.status}`);
    const buf = new Uint8Array(await r.arrayBuffer());
    yield buf;
    if (total === undefined && buf.length < CHUNK) return;
  }
}

export async function download(c: Context, id: string, option: string, title: string): Promise<Response> {
  const st = await streams(id);
  const kind = option[0];
  const itag = Number(option.slice(1));
  const name = safeName(title);
  const disp = (ext: string) => `attachment; filename="${encodeURIComponent(name)}.${ext}"; filename*=UTF-8''${encodeURIComponent(name)}.${ext}`;
  const ac = new AbortController();
  c.req.raw.signal.addEventListener('abort', () => ac.abort());

  if (kind === 'a' || kind === 'p') {
    const f = (kind === 'a' ? st.adaptive : st.progressive).find((x) => x.itag === itag);
    if (!f) throw new HttpError(404, 'Format not found');
    const h = new Headers({ 'Content-Type': kind === 'a' ? 'audio/mp4' : 'video/mp4', 'Content-Disposition': disp(kind === 'a' ? 'm4a' : 'mp4') });
    if (f.contentLength) h.set('Content-Length', String(f.contentLength));
    const body = Readable.from(chunks(f, ac.signal));
    body.on('error', () => ac.abort());
    return new Response(Readable.toWeb(body) as ReadableStream, { headers: h });
  }

  const v = st.adaptive.find((x) => x.itag === itag);
  const a = bestAudio(st, 'mp4');
  if (!v || !a) throw new HttpError(404, 'Format not found');
  // Video and audio come in on pipes 3 and 4; the muxed file goes out on stdout.
  const ff = spawn(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:3', '-i', 'pipe:4', '-map', '0:v:0', '-map', '1:a:0', '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'],
    { stdio: ['ignore', 'pipe', 'ignore', 'pipe', 'pipe'] },
  );
  const stop = () => {
    ac.abort();
    ff.kill('SIGKILL');
  };
  ac.signal.addEventListener('abort', () => ff.kill('SIGKILL'));
  ff.on('error', stop);
  for (const [f, fd] of [[v, 3], [a, 4]] as const) {
    const src = Readable.from(chunks(f, ac.signal));
    const sink = ff.stdio[fd] as NodeJS.WritableStream & { on: any };
    src.on('error', stop);
    sink.on('error', () => {});
    src.pipe(sink);
  }
  return new Response(Readable.toWeb(ff.stdout!) as ReadableStream, {
    headers: { 'Content-Type': 'video/mp4', 'Content-Disposition': disp('mp4') },
  });
}
