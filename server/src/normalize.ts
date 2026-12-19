// Turns youtubei.js nodes into the small, flat shapes the web app uses.
// Everything here is duck-typed on purpose: YouTube renames renderers often, and a
// missing field should drop one card, not break a page.

export interface VideoItem {
  type: 'video';
  id: string;
  title: string;
  channelName: string;
  channelId?: string;
  channelAvatar?: string;
  thumbnail: string;
  duration: number; // seconds, 0 when unknown or live
  durationText?: string;
  views?: string;
  published?: string;
  live?: boolean;
  upcoming?: boolean;
  short?: boolean;
}
export interface ChannelItem {
  type: 'channel';
  id: string;
  name: string;
  avatar?: string;
  subscribers?: string;
  handle?: string;
  videos?: string;
}
export interface PlaylistItem {
  type: 'playlist';
  id: string;
  title: string;
  thumbnail?: string;
  count?: string;
  channelName?: string;
  channelId?: string;
  firstVideoId?: string;
  mix?: boolean;
}
export type Item = VideoItem | ChannelItem | PlaylistItem;

const s = (t: any): string => {
  if (t == null) return '';
  if (typeof t === 'string') return t;
  if (typeof t.text === 'string') return t.text;
  if (typeof t.toString === 'function') {
    const v = t.toString();
    return v === '[object Object]' ? '' : v;
  }
  return '';
};

export const fixUrl = (u?: string): string | undefined => {
  if (!u) return undefined;
  if (u.startsWith('//')) return 'https:' + u;
  return u;
};

const pickThumb = (list: any, min = 320): string | undefined => {
  const arr: any[] = Array.isArray(list) ? list : list?.image ?? list?.thumbnails ?? [];
  if (!arr?.length) return undefined;
  const sorted = [...arr].filter((t) => t?.url).sort((a, b) => (a.width || 0) - (b.width || 0));
  const good = sorted.find((t) => (t.width || 0) >= min) ?? sorted[sorted.length - 1];
  return fixUrl(good?.url);
};

export const videoThumb = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

export const parseDuration = (text?: string): number => {
  if (!text) return 0;
  const parts = text.trim().split(':').map((p) => parseInt(p, 10));
  if (parts.some((p) => isNaN(p))) return 0;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
};

const endpointBrowseId = (ep: any): string | undefined =>
  ep?.payload?.browseId ?? ep?.payload?.browse_id ?? undefined;

function fromVideo(n: any): VideoItem | null {
  const id = n.video_id ?? n.id;
  if (!id || typeof id !== 'string') return null;
  const durText = s(n.length_text) || n.duration?.text || undefined;
  const author = n.author ?? {};
  const badges = (n.badges ?? []).map((b: any) => s(b.label ?? b.text ?? b.style)).join(' ').toUpperCase();
  const overlays = JSON.stringify(n.thumbnail_overlays ?? []);
  const watching = /watching|กำลังดู|ดูอยู่/i.test(s(n.short_view_count) + s(n.view_count));
  const live = !!(n.is_live || watching || badges.includes('LIVE') || /"LIVE"/.test(overlays));
  return {
    type: 'video',
    id,
    title: s(n.title),
    channelName:
      (typeof n.author === 'string' ? n.author : s(author.name) !== 'N/A' ? s(author.name) : '') ||
      s(n.short_byline_text) ||
      s(n.long_byline_text),
    channelId: author.id && author.id !== 'N/A' ? author.id : undefined,
    channelAvatar: pickThumb(author.thumbnails, 48),
    thumbnail: videoThumb(id),
    duration: n.duration?.seconds || parseDuration(durText),
    durationText: durText,
    views: s(n.short_view_count) || s(n.view_count) || undefined,
    published: s(n.published) || undefined,
    live,
    upcoming: !!n.upcoming || undefined,
  };
}

function lockupRows(n: any): string[][] {
  const rows = n.metadata?.metadata?.metadata_rows ?? [];
  return rows.map((r: any) => (r.metadata_parts ?? []).map((p: any) => s(p.text)).filter(Boolean));
}

function lockupChannel(n: any): { id?: string; avatar?: string } {
  const img = n.metadata?.image;
  const avatar = pickThumb(img?.avatar?.image ?? img?.image ?? img?.avatars?.[0]?.image, 48);
  let id: string | undefined =
    endpointBrowseId(img?.renderer_context?.command_context?.on_tap) ??
    endpointBrowseId(img?.avatar?.renderer_context?.command_context?.on_tap);
  if (!id) {
    const rows = n.metadata?.metadata?.metadata_rows ?? [];
    for (const r of rows)
      for (const p of r.metadata_parts ?? []) {
        for (const run of p.text?.runs ?? []) {
          const b = endpointBrowseId(run.endpoint);
          if (b?.startsWith('UC')) id = b;
        }
      }
  }
  if (!id) {
    const m = JSON.stringify(n.metadata ?? {}).match(/"(?:browseId|browse_id)":"(UC[\w-]{22})"/);
    if (m) id = m[1];
  }
  return { id, avatar };
}

function fromLockup(n: any): Item | null {
  const id = n.content_id;
  if (!id) return null;
  const title = s(n.metadata?.title);
  const rows = lockupRows(n);
  const ch = lockupChannel(n);
  const type = n.content_type;
  // In channel tabs there's no channel row: the first row is "1.2M views · 3 days ago".
  const META = /\bviews?\b|watching|\bago\b|ที่แล้ว|การดู|กำลังดู|ดูอยู่|Streamed|Premiere|Scheduled|^\d[\d.,]*\s*[KMB]?$/i;
  const KIND = /^(Playlist|Album|Podcast|Mix|Course|Single|EP|View full playlist|เพลย์ลิสต์|อัลบั้ม)$|^Updated|^อัปเดต/i;
  const ownerRow = rows.find((r) => r[0] && !META.test(r[0]) && !KIND.test(r[0]));
  const ownerName = ownerRow?.[0] ?? '';
  const metaParts = rows.filter((r) => r !== ownerRow).flat();
  if (type === 'VIDEO' || type === 'SHORT' || type === 'CLIP' || type === 'MOVIE') {
    const badgeText = JSON.stringify(n.content_image?.overlays ?? []);
    const live = /"LIVE"|BADGE_STYLE_TYPE_LIVE|THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE/.test(badgeText) || rows.flat().some((m) => /watching|กำลังดู|ดูอยู่/i.test(m));
    const dur = n.duration ?? { text: '', seconds: 0 };
    const meta = metaParts;
    return {
      type: 'video',
      id,
      title,
      channelName: ownerName,
      channelId: ch.id,
      channelAvatar: ch.avatar,
      thumbnail: videoThumb(id),
      duration: dur.seconds || 0,
      durationText: dur.text || undefined,
      views: meta.find((m) => /view|watching|การดู|กำลังดู/i.test(m)) ?? meta[0],
      published: meta.find((m) => /ago|ที่แล้ว|Streamed|Premiere/i.test(m)) ?? meta[1],
      live,
      short: type === 'SHORT' || undefined,
    };
  }
  if (type === 'PLAYLIST' || type === 'ALBUM' || type === 'PODCAST' || type === 'STATION' || type === 'SHOW') {
    const thumbs = n.content_image?.primary_thumbnail ?? n.content_image;
    const badge = JSON.stringify(thumbs?.overlays ?? n.content_image ?? {}).match(/"text":"([^"]*(?:video|episode|วิดีโอ|ตอน)[^"]*)"/i);
    const firstVideo = JSON.stringify(n.renderer_context ?? {}).match(/"videoId":"([\w-]{11})"/);
    return {
      type: 'playlist',
      id,
      title,
      thumbnail: pickThumb(thumbs?.image ?? thumbs),
      count: badge?.[1],
      channelName: ownerName || undefined,
      channelId: ch.id,
      firstVideoId: firstVideo?.[1],
      mix: id.startsWith('RD') || undefined,
    };
  }
  if (type === 'CHANNEL') {
    return { type: 'channel', id, name: title, avatar: ch.avatar, subscribers: rows.flat().find((m) => /subscriber|ผู้ติดตาม/i.test(m)) };
  }
  return null;
}

function fromChannel(n: any): ChannelItem | null {
  const id = n.id ?? n.author?.id;
  if (!id) return null;
  const handleText = s(n.subscriber_count);
  const isHandle = handleText.startsWith('@');
  return {
    type: 'channel',
    id,
    name: s(n.author?.name) || s(n.title),
    avatar: pickThumb(n.author?.thumbnails ?? n.thumbnails, 88),
    subscribers: isHandle ? s(n.video_count) : handleText || s(n.video_count) || undefined,
    handle: isHandle ? handleText : undefined,
  };
}

function fromPlaylist(n: any): PlaylistItem | null {
  const id = n.id ?? n.playlist_id;
  if (!id) return null;
  return {
    type: 'playlist',
    id,
    title: s(n.title),
    thumbnail: pickThumb(n.thumbnails ?? n.thumbnail_renderer?.thumbnail),
    count: s(n.video_count) || s(n.video_count_short) || undefined,
    channelName: s(n.author?.name) || undefined,
    channelId: n.author?.id && n.author.id !== 'N/A' ? n.author.id : undefined,
    firstVideoId: n.first_videos?.[0]?.id,
    mix: id.startsWith('RD') || undefined,
  };
}

function fromShort(n: any): VideoItem | null {
  const id =
    n.id ??
    n.video_id ??
    n.on_tap_endpoint?.payload?.videoId ??
    JSON.stringify(n.on_tap_endpoint ?? {}).match(/"videoId":"([\w-]{11})"/)?.[1];
  if (!id) return null;
  return {
    type: 'video',
    id,
    title: s(n.title) || s(n.overlay_metadata?.primary_text) || s(n.accessibility_text).split(',')[0],
    channelName: '',
    thumbnail: `https://i.ytimg.com/vi/${id}/oar2.jpg`,
    duration: 0,
    views: s(n.views) || s(n.overlay_metadata?.secondary_text) || undefined,
    short: true,
  };
}

const CONTAINERS = ['contents', 'items', 'content', 'results'];

/** Flattens any list of nodes (shelves, sections, rich grids) into items. */
export function collect(nodes: any, out: Item[] = [], seen = new Set<string>(), depth = 0): Item[] {
  if (!nodes || depth > 8) return out;
  const list = Array.isArray(nodes) ? nodes : [nodes];
  for (const n of list) {
    if (!n || typeof n !== 'object') continue;
    let item: Item | null = null;
    switch (n.type) {
      case 'Video':
      case 'CompactVideo':
      case 'GridVideo':
      case 'PlaylistVideo':
      case 'PlaylistPanelVideo':
      case 'ReelItem':
        item = n.type === 'ReelItem' ? fromShort(n) : fromVideo(n);
        break;
      case 'ShortsLockupView':
        item = fromShort(n);
        break;
      case 'LockupView':
        item = fromLockup(n);
        break;
      case 'Channel':
      case 'GridChannel':
        item = fromChannel(n);
        break;
      case 'Playlist':
      case 'GridPlaylist':
      case 'CompactPlaylist':
      case 'CompactMix':
      case 'Mix':
        item = fromPlaylist(n);
        break;
    }
    if (item) {
      const key = item.type + item.id;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(item);
      }
      continue;
    }
    for (const k of CONTAINERS) if (n[k]) collect(n[k], out, seen, depth + 1);
  }
  return out;
}

export { s as text, pickThumb };
