import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as y from './yt.js';
import * as media from './media.js';

const app = new Hono();
const WEB_ROOT = process.env.WEB_ROOT ?? path.resolve(process.cwd(), '../web/dist');
const PORT = Number(process.env.PORT ?? 8080);

const isId = (s?: string) => !!s && /^[\w-]{11}$/.test(s);
const isListId = (s?: string) => !!s && /^[\w-]{2,64}$/.test(s);
const isChannelId = (s?: string) => !!s && /^(UC[\w-]{22}|@[\w.\-%]{1,100})$/.test(s);
const lang = (c: any) => y.asLang(c.req.query('hl') ?? c.req.header('x-lang'));

app.onError((err, c) => {
  const status = err instanceof y.HttpError ? err.status : 500;
  if (status >= 500) console.error(new Date().toISOString(), c.req.path, err?.message);
  return c.json({ error: err.message || 'Something went wrong' }, status as any);
});

app.use('/api/*', async (c, next) => {
  await next();
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
});
app.use('/api/*', compress({ threshold: 1024 }));

// --- Lists -------------------------------------------------------------------

app.get('/api/search', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 200);
  if (!q) return c.json({ items: [] });
  const o: y.SearchOpts = {
    type: c.req.query('type') as any,
    duration: c.req.query('duration') as any,
    date: c.req.query('date') as any,
    sort: c.req.query('sort') as any,
    features: c.req.query('features')?.split(',').filter(Boolean),
  };
  return c.json(await y.search(lang(c), q, o));
});

app.get('/api/suggest', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 100);
  if (!q) return c.json([]);
  c.header('Cache-Control', 'public, max-age=3600');
  return c.json(await y.suggest(lang(c), q).catch(() => []));
});

app.get('/api/more/:token', async (c) => c.json(await y.more(c.req.param('token'))));

app.get('/api/home/:category', async (c) => c.json(await y.category(lang(c), c.req.param('category'))));

app.post('/api/foryou', async (c) => {
  const body: any = await c.req.json().catch(() => ({}));
  const arr = (v: any, max: number) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max) : []);
  const seeds = arr(body.seeds, 8).filter(isId);
  const channels = arr(body.channels, 300).filter(isChannelId);
  const exclude = arr(body.exclude, 200);
  return c.json({ items: await y.forYou(lang(c), seeds, channels, exclude) });
});

app.post('/api/feed', async (c) => {
  const body: any = await c.req.json().catch(() => ({}));
  const channels: string[] = (Array.isArray(body.channels) ? body.channels : []).filter((x: any) => typeof x === 'string' && /^UC[\w-]{22}$/.test(x)).slice(0, 300);
  return c.json({ items: await y.mergedFeed(channels) });
});

// --- Video -------------------------------------------------------------------

app.get('/api/video/:id', async (c) => {
  const id = c.req.param('id');
  if (!isId(id)) throw new y.HttpError(400, 'Bad video id');
  const list = c.req.query('list');
  return c.json(await y.details(lang(c), id, isListId(list) ? list : undefined));
});

app.get('/api/related/:token', async (c) => c.json(await y.moreRelated(c.req.param('token'))));

app.get('/api/play/:id', async (c) => {
  const id = c.req.param('id');
  if (!isId(id)) throw new y.HttpError(400, 'Bad video id');
  const avoid = (c.req.query('avoid') ?? '').split(',').filter((x) => /^[A-Z_]+$/.test(x));
  return c.json(await media.playback(id, avoid));
});

app.get('/api/manifest/:file', async (c) => {
  const id = c.req.param('file').replace(/\.mpd$/, '');
  if (!isId(id)) throw new y.HttpError(400, 'Bad video id');
  return media.manifest(c, id);
});

app.get('/api/vp/:key', (c) => media.proxy(c));
app.get('/api/hls/:key', (c) => media.hls(c));

app.get('/api/captions/:id', async (c) => {
  const id = c.req.param('id');
  if (!isId(id)) throw new y.HttpError(400, 'Bad video id');
  const lang = c.req.query('lang') ?? 'en';
  const tlang = c.req.query('tlang') || undefined;
  const vtt = await y.cached(`vtt:${id}:${lang}:${c.req.query('auto')}:${tlang}`, 60 * 60 * 1000, () =>
    media.captions(id, lang, c.req.query('auto') === '1', tlang),
  );
  return c.body(vtt, 200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'private, max-age=3600' });
});

// ffmpeg is heavy: a few downloads at a time per visitor and overall.
let running = 0;
const perIp = new Map<string, number>();
app.get('/api/download/:id', async (c) => {
  const id = c.req.param('id');
  if (!isId(id)) throw new y.HttpError(400, 'Bad video id');
  const ip = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for') ?? 'local';
  if (running >= 6 || (perIp.get(ip) ?? 0) >= 2) throw new y.HttpError(429, 'Too many downloads at once. Try again when one finishes.');
  running++;
  perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
  const done = () => {
    running--;
    const n = (perIp.get(ip) ?? 1) - 1;
    n ? perIp.set(ip, n) : perIp.delete(ip);
  };
  try {
    const res = await media.download(c, id, c.req.query('f') ?? '', c.req.query('title') ?? id);
    if (!res.body) {
      done();
      return res;
    }
    let released = false;
    const release = () => {
      if (!released) {
        released = true;
        done();
      }
    };
    c.req.raw.signal.addEventListener('abort', release);
    const body = res.body.pipeThrough(new TransformStream({ flush: release }));
    return new Response(body, { status: res.status, headers: res.headers });
  } catch (e) {
    done();
    throw e;
  }
});

app.get('/api/comments/:id', async (c) => {
  const id = c.req.param('id');
  if (!isId(id)) throw new y.HttpError(400, 'Bad video id');
  return c.json(await y.comments(lang(c), id, c.req.query('sort') === 'new' ? 'new' : 'top'));
});
app.get('/api/comments-more/:token', async (c) => c.json(await y.moreComments(c.req.param('token'))));
app.get('/api/replies/:token', async (c) => c.json(await y.replies(c.req.param('token'), lang(c))));

// --- Channels and playlists --------------------------------------------------

app.get('/api/channel/:id', async (c) => {
  const id = decodeURIComponent(c.req.param('id'));
  if (!isChannelId(id)) throw new y.HttpError(400, 'Bad channel id');
  return c.json(await y.channel(lang(c), id));
});

app.get('/api/channel/:id/:tab', async (c) => {
  const id = decodeURIComponent(c.req.param('id'));
  if (!isChannelId(id)) throw new y.HttpError(400, 'Bad channel id');
  const tab = c.req.param('tab') as y.ChannelTab;
  if (!['home', 'videos', 'shorts', 'live', 'releases', 'podcasts', 'playlists', 'posts'].includes(tab)) throw new y.HttpError(400, 'Bad tab');
  return c.json(await y.channelTab(lang(c), id, tab, c.req.query('sort')));
});
app.get('/api/posts-more/:token', async (c) => c.json(await y.morePosts(c.req.param('token'))));

app.get('/api/playlist/:id', async (c) => {
  const id = c.req.param('id');
  if (!isListId(id)) throw new y.HttpError(400, 'Bad playlist id');
  const v = c.req.query('v');
  return c.json(await y.playlist(lang(c), id, isId(v) ? v : undefined));
});
app.get('/api/playlist-more/:token', async (c) => c.json(await y.morePlaylist(c.req.param('token'))));
app.get('/api/mix-more/:id', async (c) => {
  const id = c.req.param('id');
  const v = c.req.query('v');
  if (!isListId(id) || !isId(v)) throw new y.HttpError(400, 'Bad mix');
  return c.json({ items: await y.moreMix(lang(c), id, v!) });
});

app.get('/api/resolve', async (c) => {
  const r = await y.resolve(c.req.query('url') ?? '');
  return c.json(r ?? { error: 'Not a YouTube link' }, r ? 200 : 404);
});

app.get('/api/health', (c) => c.json({ ok: true }));

// Public settings for the web app. The Google client ID is not a secret (it's in every sign-in page).
app.get('/config.json', (c) => {
  c.header('Cache-Control', 'no-cache');
  return c.json({ googleClientId: process.env.GOOGLE_CLIENT_ID || null });
});
app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

// --- The web app -------------------------------------------------------------

if (existsSync(WEB_ROOT)) {
  const indexHtml = readFileSync(path.join(WEB_ROOT, 'index.html'), 'utf8');
  app.use(
    '/assets/*',
    serveStatic({
      root: WEB_ROOT,
      precompressed: true,
      onFound: (_p, c) => {
        c.header('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  // Static legal pages, also without ".html" (the links Google has for the app).
  app.get('/privacy', (c) => c.redirect('/privacy.html', 301));
  app.get('/terms', (c) => c.redirect('/terms.html', 301));
  app.get('/about', (c) => c.redirect('/about.html', 301));
  app.use(
    '*',
    serveStatic({
      root: WEB_ROOT,
      precompressed: true,
      onFound: (p, c) => {
        c.header('Cache-Control', p.endsWith('.html') || p.endsWith('sw.js') || p.endsWith('.webmanifest') ? 'no-cache' : 'public, max-age=604800');
      },
    }),
  );
  // A missing file is a 404 (not the app), so an old build's chunk can't load as HTML.
  app.get('/assets/*', (c) => c.text('Not found', 404));
  app.get('*', (c, next) => (/\.[a-z0-9]{2,5}$/i.test(c.req.path) ? c.text('Not found', 404) : next()));
  // Every other path is a page of the single-page app.
  app.get('*', (c) => {
    c.header('Cache-Control', 'no-cache');
    return c.html(indexHtml);
  });
}

serve({ fetch: app.fetch, port: PORT, hostname: '0.0.0.0' }, (i) => console.log(`JengTube Web on :${i.port}`));

// Warm up the session so the first visitor doesn't wait for it.
y.yt('en').catch(() => {});
y.yt('th').catch(() => {});
