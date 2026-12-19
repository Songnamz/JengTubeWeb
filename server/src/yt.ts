import { Innertube, Log, YTNodes } from 'youtubei.js';
import { LRUCache } from 'lru-cache';
import { randomUUID } from 'node:crypto';
import { collect, fixUrl, Item, parseDuration, pickThumb, text, VideoItem, videoThumb } from './normalize.js';

Log.setLevel(Log.Level.NONE);

// ---------------------------------------------------------------------------
// Sessions. One Innertube per language, refreshed every few hours so visitor
// data and client versions don't go stale.
// ---------------------------------------------------------------------------

type Lang = 'en' | 'th';
const SESSION_TTL = 3 * 60 * 60 * 1000;
const sessions = new Map<Lang, { at: number; yt: Promise<Innertube> }>();

export function yt(lang: Lang = 'en'): Promise<Innertube> {
  const cur = sessions.get(lang);
  if (cur && Date.now() - cur.at < SESSION_TTL) return cur.yt;
  const p = Innertube.create({
    lang,
    location: 'TH',
    retrieve_player: false,
    generate_session_locally: true,
  });
  p.catch(() => sessions.delete(lang));
  sessions.set(lang, { at: Date.now(), yt: p });
  return p;
}

export const asLang = (v?: string | null): Lang => (v === 'th' ? 'th' : 'en');

// ---------------------------------------------------------------------------
// Caches. Responses are small JSON; a few thousand entries is a few MB.
// ---------------------------------------------------------------------------

const cache = new LRUCache<string, any>({ max: 3000, ttl: 10 * 60 * 1000 });

export async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit !== undefined) return hit instanceof Promise ? hit : hit;
  const p = fn();
  cache.set(key, p, { ttl: ttlMs });
  try {
    const v = await p;
    cache.set(key, v, { ttl: ttlMs });
    return v;
  } catch (e) {
    cache.delete(key);
    throw e;
  }
}

/** youtubei.js continuations are objects, so they stay here and the client gets a token. */
const pagers = new LRUCache<string, any>({ max: 5000, ttl: 45 * 60 * 1000 });
function keep(obj: any): string | undefined {
  if (!obj) return undefined;
  const id = randomUUID();
  pagers.set(id, obj);
  return id;
}
function take(token: string): any {
  const v = pagers.get(token);
  if (!v) throw new HttpError(410, 'This list expired. Reload the page.');
  return v;
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export interface Page<T = Item> {
  items: T[];
  next?: string;
  /** Set when the page is a playlist: its videos play as that playlist, in order. */
  list?: string;
}

const pageOf = (feed: any, items?: Item[]): Page => ({
  items: items ?? collect(feed?.results ?? feed?.videos ?? feed?.contents ?? feed?.items ?? []),
  next: feed?.has_continuation ? keep(feed) : undefined,
});

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface SearchOpts {
  type?: 'all' | 'video' | 'channel' | 'playlist' | 'movie';
  duration?: 'all' | 'short' | 'medium' | 'long';
  date?: 'all' | 'hour' | 'today' | 'week' | 'month' | 'year';
  sort?: 'relevance' | 'date' | 'views' | 'rating';
  features?: string[];
}

export async function search(lang: Lang, q: string, o: SearchOpts): Promise<Page> {
  const key = `search:${lang}:${q}:${JSON.stringify(o)}`;
  return cached(key, 10 * 60 * 1000, async () => {
    const filters: any = {};
    if (o.type && o.type !== 'all') filters.type = o.type;
    if (o.duration && o.duration !== 'all') filters.duration = o.duration;
    if (o.date && o.date !== 'all') filters.upload_date = o.date;
    if (o.sort && o.sort !== 'relevance') filters.sort_by = o.sort === 'date' ? 'upload_date' : o.sort === 'views' ? 'view_count' : 'rating';
    if (o.features?.length) filters.features = o.features;
    const res = await (await yt(lang)).search(q, filters);
    return pageOf(res, collect(res.results));
  });
}

export async function more(token: string): Promise<Page> {
  const feed = take(token);
  const next = await feed.getContinuation();
  const items = collect(next.results ?? next.videos ?? next.contents ?? next.items ?? next.page_contents ?? []);
  return { items, next: next.has_continuation ? keep(next) : undefined };
}

export async function suggest(lang: Lang, q: string): Promise<string[]> {
  return cached(`sugg:${lang}:${q}`, 60 * 60 * 1000, async () => (await yt(lang)).getSearchSuggestions(q));
}

// ---------------------------------------------------------------------------
// Video details
// ---------------------------------------------------------------------------

export interface Chapter {
  title: string;
  start: number;
  thumbnail?: string;
}
export interface CaptionTrack {
  lang: string;
  name: string;
  auto: boolean;
  url: string;
}
export interface VideoDetails {
  id: string;
  title: string;
  description: string;
  channelId?: string;
  channelName: string;
  channelAvatar?: string;
  subscribers?: string;
  views?: string;
  viewCount?: number;
  likes?: number;
  published?: string;
  publishDate?: string;
  duration: number;
  live: boolean;
  upcoming?: boolean;
  short?: boolean;
  keywords?: string[];
  category?: string;
  chapters: Chapter[];
  related: Item[];
  relatedNext?: string;
  playlist?: { id: string; title: string; items: VideoItem[]; current: number };
  commentsCount?: string;
}

function chaptersOf(info: any): Chapter[] {
  const markers = info.player_overlays?.decorated_player_bar?.player_bar?.markers_map ?? [];
  for (const m of markers) {
    const list = m.value?.chapters ?? [];
    if (list.length)
      return list.map((c: any) => ({
        title: text(c.title),
        start: Math.round((c.time_range_start_millis ?? 0) / 1000),
        thumbnail: pickThumb(c.thumbnail, 120),
      }));
  }
  // Macro markers in the engagement panel (newer layout).
  const panels = info.engagement_panels ?? [];
  for (const p of panels) {
    const items = p.content?.contents?.flatMap?.((x: any) => x.contents ?? []) ?? [];
    const ch = items.filter((x: any) => x.type === 'MacroMarkersListItem');
    if (ch.length)
      return ch.map((c: any) => ({
        title: text(c.title),
        start: parseDuration(text(c.time_description)),
        thumbnail: pickThumb(c.thumbnail, 120),
      }));
  }
  return chaptersFromDescription(text(info.secondary_info?.description) || info.basic_info?.short_description || '');
}

/** "0:00 Intro" lines, the way YouTube itself finds chapters. */
export function chaptersFromDescription(desc: string): Chapter[] {
  const out: Chapter[] = [];
  for (const line of desc.split('\n')) {
    const m = line.match(/^\s*[\[(]?((?:\d{1,2}:)?\d{1,2}:\d{2})[\])]?\s*[-–—:|.]?\s*(.+)$/);
    if (m) out.push({ start: parseDuration(m[1]), title: m[2].trim() });
  }
  if (out.length < 2 || out[0].start !== 0) return [];
  for (let i = 1; i < out.length; i++) if (out[i].start <= out[i - 1].start) return [];
  return out;
}

function playlistOf(info: any, currentId: string): VideoDetails['playlist'] {
  const pl = info.playlist;
  if (!pl?.contents?.length) return undefined;
  const items = collect(pl.contents).filter((i): i is VideoItem => i.type === 'video');
  return {
    id: pl.id,
    title: text(pl.title),
    items,
    current: Math.max(0, items.findIndex((i) => i.id === currentId)),
  };
}

/** YouTube says "N/A" when it has no value. */
const realText = (s?: string) => (s && s.trim() && s.trim() !== 'N/A' ? s : undefined);

/**
 * A video made by several channels has no owner avatar or subscriber count: they are in the
 * "Collaborators" dialog. Takes the uploading channel's, or the first one's.
 */
function collaborator(owner: any, channelId?: string): { avatar?: string; subscribers?: string } | undefined {
  const items: any[] = owner?.author?.endpoint?.payload?.panelLoadingStrategy?.inlineContent?.dialogViewModel?.customContent?.listViewModel?.listItems ?? [];
  if (!items.length) return undefined;
  const views = items.map((i) => i.listItemViewModel).filter(Boolean);
  const idOf = (l: any) => JSON.stringify(l.title ?? {}).match(/"browseId":"(UC[\w-]{22})"/)?.[1];
  const l = views.find((x) => channelId && idOf(x) === channelId) ?? views[0];
  if (!l) return undefined;
  const clean = (x: string) => x.replace(/[\u200e\u200f\u2066-\u2069]/g, '').trim();
  const subtitle = clean(l.subtitle?.content ?? '');
  const subscribers = subtitle.split('•').map((x: string) => x.trim()).find((x: string) => /\d/.test(x) && !x.startsWith('@'));
  const avatar = JSON.stringify(l.leadingAccessory ?? {}).match(/https:[^"]+/)?.[0];
  return { avatar, subscribers };
}

export async function details(lang: Lang, id: string, playlistId?: string): Promise<VideoDetails> {
  return cached(`details:${lang}:${id}:${playlistId ?? ''}`, 15 * 60 * 1000, async () => {
    const t = await yt(lang);
    const info: any = playlistId
      ? await t.getInfo(new YTNodes.NavigationEndpoint({ watchEndpoint: { videoId: id, playlistId } }), { client: 'WEB' })
      : await t.getInfo(id, { client: 'WEB' });
    const b = info.basic_info ?? {};
    if (!b.title && info.playability_status?.status !== 'OK') {
      throw new HttpError(404, info.playability_status?.reason || 'Video unavailable');
    }
    const owner = info.secondary_info?.owner;
    const collab = collaborator(owner, b.channel_id);
    const related = collect(info.watch_next_feed ?? []).filter((i) => !(i.type === 'video' && i.short));
    return {
      id,
      title: b.title || text(info.primary_info?.title),
      description: text(info.secondary_info?.description) || b.short_description || '',
      channelId: b.channel_id || owner?.author?.id,
      channelName: b.author || text(owner?.author?.name),
      channelAvatar: pickThumb(owner?.author?.thumbnails, 48) ?? collab?.avatar,
      subscribers: realText(text(owner?.subscriber_count)) ?? collab?.subscribers,
      views: text(info.primary_info?.view_count?.short_view_count) || text(info.primary_info?.view_count?.view_count) || undefined,
      viewCount: b.view_count,
      likes: b.like_count,
      published: text(info.primary_info?.relative_date) || undefined,
      publishDate: text(info.primary_info?.published) || undefined,
      duration: b.duration ?? 0,
      live: !!b.is_live,
      upcoming: !!b.is_upcoming || undefined,
      keywords: b.keywords,
      category: b.category,
      chapters: chaptersOf(info),
      related,
      relatedNext: info.watch_next_feed && info.wn_has_continuation ? keep({ video: id, lang }) : undefined,
      playlist: playlistOf(info, id),
      commentsCount: text(info.comments_entry_point_header?.comment_count) || undefined,
    };
  });
}

/**
 * More "Up next" videos. Tokens hold only a video ID or YouTube's continuation string, so a
 * cached video page can be shared by everyone without one visitor's scrolling moving another's.
 */
export async function moreRelated(token: string): Promise<Page> {
  const t: { video?: string; cont?: string; lang: Lang } = take(token);
  const session = await yt(t.lang);
  let cont = t.cont;
  if (!cont && t.video) {
    const r: any = await session.actions.execute('/next', { videoId: t.video });
    const results = r.data?.contents?.twoColumnWatchNextResults?.secondaryResults?.secondaryResults?.results ?? [];
    cont = JSON.stringify(results.at(-1)?.continuationItemRenderer ?? {}).match(/"token":"([^"]+)"/)?.[1];
  }
  if (!cont) return { items: [] };
  const r: any = await session.actions.execute('/next', { continuation: cont, parse: true });
  const action = (r.on_response_received_endpoints ?? []).find((a: any) => a.type === 'AppendContinuationItemsAction');
  const contents: any[] = action?.contents ?? [];
  const nextItem = contents.find((x) => x.type === 'ContinuationItem');
  const items = collect(contents.filter((x) => x.type !== 'ContinuationItem')).filter((i) => !(i.type === 'video' && i.short));
  const nextToken = nextItem?.endpoint?.payload?.token;
  return { items, next: typeof nextToken === 'string' ? keep({ cont: nextToken, lang: t.lang }) : undefined };
}

// ---------------------------------------------------------------------------
// Streams. ANDROID_VR and IOS answer with plain URLs (no signature to solve and
// no PoToken), bound to this server's IP, so they're played through /v1/vp.
// ---------------------------------------------------------------------------

export interface StreamFormat {
  itag: number;
  mime: string;
  url: string;
  bitrate: number;
  width?: number;
  height?: number;
  fps?: number;
  quality?: string;
  audioQuality?: string;
  lang?: string;
  langName?: string;
  defaultAudio?: boolean;
  contentLength?: number;
  initRange?: { start: number; end: number };
  indexRange?: { start: number; end: number };
  approxDurationMs?: number;
}
export interface Storyboard {
  template: string; // URL with $M for the sheet number
  width: number;
  height: number;
  cols: number;
  rows: number;
  count: number;
  interval: number; // ms between thumbnails
}
export interface Streams {
  id: string;
  client: string;
  duration: number;
  live: boolean;
  hls?: string;
  adaptive: StreamFormat[];
  progressive: StreamFormat[];
  captions: CaptionTrack[];
  translationLangs: { code: string; name: string }[];
  storyboard?: Storyboard;
  expiresAt: number;
}

function expiryOf(url?: string): number {
  const m = url?.match(/[?&/]expire[=/](\d+)/);
  const t = m ? Number(m[1]) * 1000 : 0;
  return t > Date.now() ? t : Date.now() + 5 * 60 * 60 * 1000;
}

// Which YouTube clients give stream URLs this server can play without signing anything:
// IOS has every format; ANDROID has working HLS for live videos; ANDROID_VR's URLs stop after
// a few MB, so it's only worth it for short clips. When none works, the web app falls back to
// YouTube's own embedded player.
const STREAM_CLIENTS = ['IOS', 'ANDROID', 'ANDROID_VR'] as const;
const UA_PROBE = 'Mozilla/5.0';

/** One byte from the middle of a stream: YouTube refuses some URLs right away, so try before using them. */
async function probe(f?: StreamFormat): Promise<boolean> {
  if (!f?.contentLength) return true;
  const at = Math.floor(f.contentLength * 0.6);
  try {
    const r = await fetch(f.url, { headers: { Range: `bytes=${at}-${at}`, 'User-Agent': UA_PROBE }, signal: AbortSignal.timeout(6000) });
    await r.arrayBuffer().catch(() => {});
    return r.status === 206 || r.status === 200;
  } catch {
    return false;
  }
}

function fmt(f: any): StreamFormat | null {
  if (!f.url) return null;
  return {
    itag: f.itag,
    mime: f.mime_type,
    url: f.url,
    bitrate: f.bitrate,
    width: f.width,
    height: f.height,
    fps: f.fps,
    quality: f.quality_label,
    audioQuality: f.audio_quality,
    lang: f.audio_track?.id?.split('.')[0] ?? f.language ?? undefined,
    langName: f.audio_track?.display_name,
    defaultAudio: f.audio_track ? !!f.audio_track.audio_is_default : undefined,
    contentLength: f.content_length ? Number(f.content_length) : undefined,
    initRange: f.init_range ? { start: Number(f.init_range.start), end: Number(f.init_range.end) } : undefined,
    indexRange: f.index_range ? { start: Number(f.index_range.start), end: Number(f.index_range.end) } : undefined,
    approxDurationMs: f.approx_duration_ms ? Number(f.approx_duration_ms) : undefined,
  };
}

function storyboardOf(info: any): Storyboard | undefined {
  const sb = info.storyboards;
  const boards = sb?.boards;
  if (!boards?.length) return undefined;
  // The biggest board that is still small enough to be quick.
  const b = [...boards].sort((a: any, c: any) => c.thumbnail_width - a.thumbnail_width).find((x: any) => x.thumbnail_width <= 200) ?? boards[0];
  return {
    template: b.template_url,
    width: b.thumbnail_width,
    height: b.thumbnail_height,
    cols: b.columns,
    rows: b.rows,
    count: b.thumbnail_count,
    interval: b.interval,
  };
}

export async function streams(id: string, avoid: string[] = []): Promise<Streams> {
  return cached(`streams:${id}:${avoid.sort().join(',')}`, 60 * 60 * 1000, async () => {
    const t = await yt('en');
    let lastErr: any;
    let firstInfo: any;
    for (const client of STREAM_CLIENTS.filter((c) => !avoid.includes(c))) {
      try {
        const info: any = await t.getBasicInfo(id, { client });
        const ps = info.playability_status;
        if (ps?.status !== 'OK') {
          lastErr = new HttpError(ps?.status === 'LOGIN_REQUIRED' ? 403 : 404, ps?.reason || 'Video unavailable');
          continue;
        }
        firstInfo ??= info;
        const sd = info.streaming_data;
        const adaptive = (sd?.adaptive_formats ?? []).map(fmt).filter(Boolean) as StreamFormat[];
        const progressive = (sd?.formats ?? []).map(fmt).filter(Boolean) as StreamFormat[];
        const isLive = !!info.basic_info?.is_live;
        if (isLive ? !sd?.hls_manifest_url : !adaptive.length) {
          lastErr = new HttpError(502, 'No streams');
          continue;
        }
        if (!isLive) {
          if (client === 'ANDROID_VR' && (info.basic_info?.duration ?? 0) > 90) {
            lastErr = new HttpError(502, 'No playable streams');
            continue;
          }
          const video = adaptive.filter((f) => f.mime.startsWith('video') && (f.height ?? 0) <= 720).sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
          const audio = adaptive.find((f) => f.mime.startsWith('audio'));
          if (!(await probe(video)) || !(await probe(audio))) {
            lastErr = new HttpError(502, 'YouTube refused the streams');
            continue;
          }
        }
        const caps = info.captions;
        return {
          id,
          client,
          duration: info.basic_info?.duration ?? 0,
          live: !!info.basic_info?.is_live,
          hls: sd?.hls_manifest_url,
          adaptive,
          progressive,
          captions: (caps?.caption_tracks ?? []).map((c: any) => ({
            lang: c.language_code,
            name: text(c.name),
            auto: c.kind === 'asr',
            url: c.base_url,
          })),
          translationLangs: (caps?.translation_languages ?? []).map((l: any) => ({ code: l.language_code, name: text(l.language_name) })),
          storyboard: storyboardOf(info),
          expiresAt: expiryOf(adaptive[0]?.url ?? sd?.hls_manifest_url),
        } satisfies Streams;
      } catch (e) {
        lastErr = e;
      }
    }
    if (firstInfo) {
      // Nothing this server can play, but the video exists: the web app plays it in YouTube's
      // embedded player and still gets captions and seek-bar pictures from here.
      const caps = firstInfo.captions;
      return {
        id,
        client: 'NONE',
        duration: firstInfo.basic_info?.duration ?? 0,
        live: !!firstInfo.basic_info?.is_live,
        adaptive: [],
        progressive: [],
        captions: (caps?.caption_tracks ?? []).map((c: any) => ({ lang: c.language_code, name: text(c.name), auto: c.kind === 'asr', url: c.base_url })),
        translationLangs: [],
        storyboard: storyboardOf(firstInfo),
        expiresAt: Date.now() + 60 * 60 * 1000,
      } satisfies Streams;
    }
    throw lastErr instanceof HttpError ? lastErr : new HttpError(502, lastErr?.message || 'Could not load the video');
  });
}

// ---------------------------------------------------------------------------
// Comments
// ---------------------------------------------------------------------------

export interface CommentItem {
  id: string;
  author: string;
  authorId?: string;
  avatar?: string;
  text: string;
  published?: string;
  likes?: string;
  replyCount?: number;
  replies?: string; // token
  pinned?: boolean;
  hearted?: boolean;
  byOwner?: boolean;
}

function replyToken(thread: any): string | undefined {
  const d = thread?.comment_replies_data;
  if (!d) return undefined;
  for (const n of [...(d.contents ?? []), ...(d.sub_threads ?? [])]) {
    const t = n?.endpoint?.payload?.token ?? n?.button?.endpoint?.payload?.token;
    if (t) return keep(t);
  }
  return undefined;
}

function commentOf(c: any, thread?: any): CommentItem {
  return {
    id: c.comment_id,
    author: text(c.author?.name) || c.author?.name || '',
    authorId: c.author?.id,
    avatar: pickThumb(c.author?.thumbnails, 48),
    text: text(c.content),
    published: text(c.published_time) || c.published_time,
    likes: c.like_count && c.like_count !== '0' ? String(c.like_count) : undefined,
    replyCount: Number(c.reply_count) || undefined,
    replies: replyToken(thread),
    pinned: !!c.is_pinned || undefined,
    hearted: !!c.is_hearted || undefined,
    byOwner: !!c.author_is_channel_owner || undefined,
  };
}

function commentPage(res: any): Page<CommentItem> {
  const items = (res.contents ?? [])
    .filter((t: any) => t.comment)
    .map((t: any) => commentOf(t.comment, t));
  return { items, next: res.has_continuation ? keep(res) : undefined };
}

export async function comments(lang: Lang, id: string, sort: 'top' | 'new'): Promise<Page<CommentItem> & { count?: string }> {
  return cached(`comments:${lang}:${id}:${sort}`, 10 * 60 * 1000, async () => {
    const res: any = await (await yt(lang)).getComments(id, sort === 'new' ? 'NEWEST_FIRST' : 'TOP_COMMENTS');
    return { ...commentPage(res), count: text(res.header?.comments_count) || undefined };
  });
}

export async function moreComments(token: string): Promise<Page<CommentItem>> {
  const res = await take(token).getContinuation();
  return commentPage(res);
}

/** youtubei.js can't follow reply threads in the current layout, so replies are read from the raw response. */
export async function replies(token: string, lang: Lang = 'en'): Promise<Page<CommentItem>> {
  const continuation: string = take(token);
  const raw: any = await (await yt(lang)).actions.execute('/next', { continuation, parse: false });
  const data = raw.data ?? raw;
  const entities = new Map<string, any>();
  for (const m of data.frameworkUpdates?.entityBatchUpdate?.mutations ?? []) {
    const p = m.payload?.commentEntityPayload;
    if (p) entities.set(m.entityKey, p);
  }
  const items: CommentItem[] = [];
  let next: string | undefined;
  const conts = (data.onResponseReceivedEndpoints ?? []).flatMap(
    (e: any) => e.appendContinuationItemsAction?.continuationItems ?? e.reloadContinuationItemsCommand?.continuationItems ?? [],
  );
  for (const it of conts) {
    const vm = it.commentViewModel?.commentViewModel ?? it.commentViewModel;
    if (vm) {
      const e = entities.get(vm.commentKey);
      if (!e) continue;
      items.push({
        id: e.properties?.commentId ?? vm.commentId,
        author: e.author?.displayName ?? '',
        authorId: e.author?.channelId,
        avatar: e.author?.avatarThumbnailUrl ?? e.avatar?.image?.sources?.[0]?.url,
        text: e.properties?.content?.content ?? '',
        published: e.properties?.publishedTime,
        likes: e.toolbar?.likeCountNotliked && e.toolbar.likeCountNotliked !== '0' ? e.toolbar.likeCountNotliked.trim() : undefined,
        byOwner: !!e.author?.isCreator || undefined,
      });
    }
    const t =
      it.continuationItemRenderer?.button?.buttonRenderer?.command?.continuationCommand?.token ??
      it.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token;
    if (t) next = keep(t);
  }
  return { items, next };
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

export type ChannelTab = 'home' | 'videos' | 'shorts' | 'live' | 'releases' | 'podcasts' | 'playlists' | 'posts';

export interface ChannelInfo {
  id: string;
  name: string;
  handle?: string;
  avatar?: string;
  banner?: string;
  subscribers?: string;
  videoCount?: string;
  description?: string;
  tabs: ChannelTab[];
}

const TAB_NAMES: Record<string, ChannelTab> = {
  home: 'home',
  videos: 'videos',
  shorts: 'shorts',
  live: 'live',
  releases: 'releases',
  podcasts: 'podcasts',
  playlists: 'playlists',
  posts: 'posts',
  community: 'posts',
};

async function channelObj(lang: Lang, id: string): Promise<any> {
  return cached(`chobj:${lang}:${id}`, 20 * 60 * 1000, async () => {
    const t = await yt(lang);
    let browseId = id;
    if (!id.startsWith('UC')) {
      const ep: any = await t.resolveURL(`https://www.youtube.com/${id.startsWith('@') ? id : '@' + id}`);
      browseId = ep?.payload?.browseId;
      if (!browseId) throw new HttpError(404, 'Channel not found');
    }
    return t.getChannel(browseId);
  });
}

export async function channel(lang: Lang, id: string): Promise<ChannelInfo> {
  return cached(`channel:${lang}:${id}`, 20 * 60 * 1000, async () => {
    const ch = await channelObj(lang, id);
    const md: any = ch.metadata ?? {};
    const header: any = ch.header;
    const hdrJson = JSON.stringify(header ?? {});
    const rows: string[] = (header?.content?.metadata?.metadata_rows ?? []).flatMap((r: any) =>
      (r.metadata_parts ?? []).map((p: any) => text(p.text)),
    );
    const tabs = (ch.tabs as string[] ?? [])
      .map((t) => TAB_NAMES[t.toLowerCase()])
      .filter(Boolean);
    return {
      id: md.external_id || id,
      name: md.title || text(header?.content?.title?.text) || '',
      handle: rows.find((r) => r.startsWith('@')) ?? md.vanity_channel_url?.split('/').pop(),
      avatar: pickThumb(md.avatar ?? header?.content?.image?.avatar?.image, 120),
      banner: pickThumb(header?.content?.banner?.image ?? header?.banner, 1060),
      subscribers: rows.find((r) => /subscriber|ผู้ติดตาม/i.test(r)) ?? hdrJson.match(/"([^"]*subscribers)"/)?.[1],
      videoCount: rows.find((r) => /video|วิดีโอ/i.test(r)),
      description: md.description,
      tabs: tabs.length ? [...new Set(tabs)] : ['videos'],
    };
  });
}

export async function channelTab(lang: Lang, id: string, tab: ChannelTab, sort?: string): Promise<Page | { posts: any[]; next?: string }> {
  return cached(`chtab:${lang}:${id}:${tab}:${sort ?? ''}`, 10 * 60 * 1000, async () => {
    const ch = await channelObj(lang, id);
    let feed: any;
    switch (tab) {
      case 'home':
        feed = ch;
        break;
      case 'videos':
        feed = await ch.getVideos();
        break;
      case 'shorts':
        feed = await ch.getShorts();
        break;
      case 'live':
        feed = await ch.getLiveStreams();
        break;
      case 'releases':
        feed = await ch.getReleases();
        break;
      case 'podcasts':
        feed = await ch.getPodcasts();
        break;
      case 'playlists':
        feed = await ch.getPlaylists();
        break;
      case 'posts':
        feed = await ch.getCommunity();
        return postsPage(feed);
    }
    if (sort && (tab === 'videos' || tab === 'shorts' || tab === 'live') && feed.filters?.length) {
      const wanted = sort === 'popular' ? /popular|ยอดนิยม/i : sort === 'oldest' ? /oldest|เก่า/i : null;
      const f = wanted && feed.filters.find((x: string) => wanted.test(x));
      if (f) feed = await feed.applyFilter(f);
    }
    if (tab === 'home') {
      const items = ownItems(collect(feed.current_tab?.content?.contents ?? []), ch);
      return { items };
    }
    const items = ownItems(collect(feed.videos?.length ? feed.videos : feed.current_tab?.content?.contents ?? feed.contents ?? []), ch);
    return { items, next: feed.has_continuation ? keep(feed) : undefined };
  });
}

/** Lists in a channel's tabs leave out the channel; fill it in. */
function ownItems(items: Item[], ch: any): Item[] {
  const name = ch.metadata?.title;
  const id = ch.metadata?.external_id;
  const avatar = pickThumb(ch.metadata?.avatar, 48);
  return items.map((i) => {
    if (i.type === 'video' && (!i.channelName || i.channelId === id))
      return { ...i, channelName: i.channelName || name, channelId: i.channelId ?? id, channelAvatar: i.channelAvatar ?? (i.channelName && i.channelName !== name ? undefined : avatar) };
    if (i.type === 'playlist' && !i.channelName) return { ...i, channelName: name, channelId: i.channelId ?? id };
    return i;
  });
}

function postsPage(feed: any) {
  const posts = (feed.posts ?? []).map((p: any) => ({
    id: p.id,
    author: text(p.author?.name),
    avatar: pickThumb(p.author?.thumbnails, 48),
    text: text(p.content),
    published: text(p.published),
    likes: text(p.vote_count) || undefined,
    images: (p.attachment?.images ?? (p.attachment?.image ? [p.attachment.image] : []))
      .map((i: any) => pickThumb(i.image ?? i, 600))
      .filter(Boolean),
    video: p.attachment ? collect(p.attachment)[0] : undefined,
  }));
  return { posts, next: feed.has_continuation ? keep(feed) : undefined };
}

export async function morePosts(token: string) {
  return postsPage(await take(token).getContinuation());
}

// ---------------------------------------------------------------------------
// Playlists and mixes
// ---------------------------------------------------------------------------

export interface PlaylistInfo {
  id: string;
  title: string;
  description?: string;
  channelName?: string;
  channelId?: string;
  count?: string;
  views?: string;
  updated?: string;
  thumbnail?: string;
  items: VideoItem[];
  next?: string;
  mix?: boolean;
}

export async function playlist(lang: Lang, id: string, videoId?: string): Promise<PlaylistInfo> {
  if (id.startsWith('RD')) return mix(lang, id, videoId);
  return cached(`playlist:${lang}:${id}`, 15 * 60 * 1000, async () => {
    const pl: any = await (await yt(lang)).getPlaylist(id);
    const info = pl.info ?? {};
    const items = collect(pl.items ?? pl.videos ?? []).filter((i): i is VideoItem => i.type === 'video');
    return {
      id,
      title: info.title || '',
      description: info.description || undefined,
      channelName: text(info.author?.name) || undefined,
      channelId: info.author?.id && info.author.id !== 'N/A' ? info.author.id : undefined,
      count: info.total_items ? String(info.total_items) : undefined,
      views: info.views || undefined,
      updated: info.last_updated || undefined,
      thumbnail: pickThumb(info.thumbnails) ?? (items[0] ? videoThumb(items[0].id) : undefined),
      items,
      next: pl.has_continuation ? keep(pl) : undefined,
    };
  });
}

export async function morePlaylist(token: string): Promise<Page> {
  const pl = take(token);
  const next = await pl.getContinuation();
  const items = collect(next.items ?? next.videos ?? []).filter((i) => i.type === 'video');
  return { items, next: next.has_continuation ? keep(next) : undefined };
}

async function mix(lang: Lang, id: string, videoId?: string): Promise<PlaylistInfo> {
  const seed = videoId || (id.startsWith('RD') && id.length === 13 ? id.slice(2) : undefined);
  return cached(`mix:${lang}:${id}:${seed ?? ''}`, 15 * 60 * 1000, async () => {
    const pl = await mixPanel(lang, id, seed);
    const items = collect(pl?.contents ?? []).filter((i): i is VideoItem => i.type === 'video');
    if (!items.length) throw new HttpError(404, 'Mix not available');
    return {
      id,
      title: text(pl?.title) || 'Mix',
      channelName: 'YouTube',
      thumbnail: videoThumb(items[0].id),
      items,
      mix: true,
    };
  });
}

async function mixPanel(lang: Lang, playlistId: string, videoId?: string): Promise<any> {
  const t = await yt(lang);
  const info: any = await t.getInfo(new YTNodes.NavigationEndpoint({ watchEndpoint: { videoId, playlistId } }), { client: 'WEB' });
  return info.playlist;
}

/** Next part of a mix, starting from its last video. Mixes never end. */
export async function moreMix(lang: Lang, id: string, lastVideoId: string): Promise<VideoItem[]> {
  const pl = await mixPanel(lang, id, lastVideoId);
  return collect(pl?.contents ?? []).filter((i): i is VideoItem => i.type === 'video');
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------
const CATEGORY_QUERIES: Record<string, { en: string; th: string; filters?: SearchOpts; thaiOnly?: boolean }> = {
  gaming: { en: 'gaming videos', th: 'แคสเกม', filters: { date: 'week', sort: 'views' } },
  // Thai news only, whatever the site language.
  news: { en: 'ข่าววันนี้', th: 'ข่าววันนี้', filters: { date: 'today', sort: 'views' }, thaiOnly: true },
  movies: { en: 'new movie trailers', th: 'ตัวอย่างหนังใหม่', filters: { date: 'month', sort: 'views' } },
  live: { en: 'live now', th: 'ไลฟ์สด', filters: { type: 'video', features: ['live'] } },
  podcasts: { en: 'podcast full episode', th: 'พอดแคสต์', filters: { date: 'month', duration: 'long' } },
  popular: { en: 'popular videos this week', th: 'คลิปมาแรงวันนี้', filters: { date: 'week', sort: 'views' } },
};

// YouTube's Trending page (and its Music/Gaming/Movies tabs) is gone, so Popular, Gaming and
// Movies are searches sorted by views within their date window. The two music chips play
// YouTube Music's charts for Thailand.
export async function category(lang: Lang, id: string): Promise<Page> {
  if (id === 'thai_music') return chart(lang, 'weekly');
  if (id === 'music') return chart(lang, 'trending');
  const c = CATEGORY_QUERIES[id];
  if (!c) throw new HttpError(404, 'Unknown category');
  const page = await search(lang, c[lang], { type: 'video', ...c.filters });
  let items = page.items;
  // Only videos with a Thai title, so news from other countries is left out.
  if (c.thaiOnly) items = items.filter((i) => 'title' in i && /[\u0E00-\u0E7F]/.test(i.title));
  // YouTube's view-count sort is only loose now, so the page is put in order here too.
  if (c.filters?.sort === 'views') items = [...items].sort((a, b) => viewCount(b) - viewCount(a));
  return { ...page, items };
}

const UNITS: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, พัน: 1e3, หมื่น: 1e4, แสน: 1e5, ล้าน: 1e6 };

/** "1.2M views" or "การดู 1.2 ล้าน ครั้ง" as a number; 0 when there is none. */
function viewCount(i: object): number {
  const v = 'views' in i && typeof i.views === 'string' ? i.views : '';
  const m = v.replace(/,/g, '').match(/([\d.]+)\s*(k|m|b|พัน|หมื่น|แสน|ล้าน)?/i);
  return m ? parseFloat(m[1]) * (UNITS[m[2]?.toLowerCase() ?? ''] ?? 1) : 0;
}

type Chart = 'weekly' | 'trending';

// The IDs are read from the YouTube Music charts page, so new ones are picked up; these are
// the fallbacks. weekly: "Top 100 music videos in Thailand". trending: "Top 20 trending in Thailand".
const CHART_FALLBACK: Record<Chart, string> = {
  weekly: 'PL4fGSI1pDJn5J-6eohuDgVr8lTdRpcVQo',
  trending: 'OLAK5uy_l-TgCAcBLGwHvtgi7VLKE-CmdRq4PsIIg',
};

async function chartIds(): Promise<Record<Chart, string>> {
  return cached('th-chart-ids', 24 * 60 * 60 * 1000, async () => {
    try {
      const r: any = await (await yt('th')).actions.execute('/browse', { client: 'YTMUSIC', browseId: 'FEmusic_charts', formData: { selectedValues: ['TH'] } });
      const found: { title: string; id: string }[] = [];
      const walk = (o: any) => {
        if (!o || typeof o !== 'object') return;
        const m = o.musicTwoRowItemRenderer;
        const id = m?.navigationEndpoint?.browseEndpoint?.browseId;
        if (typeof id === 'string' && /^VL(PL|OLAK)/.test(id)) found.push({ title: m.title?.runs?.[0]?.text ?? '', id: id.slice(2) });
        for (const v of Object.values(o)) walk(v);
      };
      walk(r.data);
      const pl = found.filter((f) => f.id.startsWith('PL'));
      return {
        // The 100-entry weekly chart, rather than the daily one.
        weekly: (pl.find((f) => /100/.test(f.title)) ?? pl[pl.length - 1])?.id ?? CHART_FALLBACK.weekly,
        trending: found.find((f) => f.id.startsWith('OLAK'))?.id ?? CHART_FALLBACK.trending,
      };
    } catch {
      return CHART_FALLBACK;
    }
  });
}

async function chart(lang: Lang, which: Chart): Promise<Page> {
  const id = (await chartIds())[which];
  const pl = await playlist(lang, id);
  return { items: pl.items, next: pl.next, list: id };
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export async function resolve(url: string): Promise<{ kind: 'video' | 'channel' | 'playlist'; id: string; playlistId?: string; t?: number } | null> {
  let u: URL;
  try {
    u = new URL(url.startsWith('http') ? url : 'https://' + url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  const t = parseInt(u.searchParams.get('t') ?? '', 10) || undefined;
  if (host === 'youtu.be') return { kind: 'video', id: u.pathname.slice(1, 12), playlistId: u.searchParams.get('list') ?? undefined, t };
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  const v = u.searchParams.get('v');
  const list = u.searchParams.get('list') ?? undefined;
  if (v) return { kind: 'video', id: v, playlistId: list, t };
  const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})/);
  if (m) return { kind: 'video', id: m[1], t };
  if (list) return { kind: 'playlist', id: list };
  const ch = u.pathname.match(/^\/channel\/(UC[\w-]{22})/);
  if (ch) return { kind: 'channel', id: ch[1] };
  if (u.pathname.startsWith('/@') || u.pathname.startsWith('/c/') || u.pathname.startsWith('/user/')) {
    try {
      const ep: any = await (await yt()).resolveURL(u.toString());
      const id = ep?.payload?.browseId;
      if (id) return { kind: 'channel', id };
    } catch {
      return null;
    }
  }
  return null;
}

export { fixUrl };
