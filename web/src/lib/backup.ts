import { useChannels, useLibrary, useSettings, useWatchTime, type ChannelRef, type Quality, type SponsorCategory, type WatchEntry } from './store';
import { tr } from './i18n';

// The same JSON file as the Android and iPhone apps, so a backup moves between all three.

export function exportBackup(): Blob {
  const s = useSettings.getState();
  const lib = useLibrary.getState();
  const ch = useChannels.getState();
  const ref = (c: ChannelRef) => ({ id: c.id, name: c.name, ...(c.avatar ? { avatar: c.avatar } : {}) });
  const root = {
    app: 'JengTube',
    format: 1,
    exportedAt: Date.now(),
    settings: {
      language: s.language,
      defaultQuality: s.quality === 'auto' ? 'auto' : `${s.quality}p`,
      autoplay: s.autoplay,
      sponsorBlock: s.sponsorBlock,
      sponsorSkip: [...s.sponsorSkip].sort(),
      watchLimitMinutes: s.watchLimitMinutes,
    },
    watchHistory: lib.history.map((h) => ({ ...h, url: `https://www.youtube.com/watch?v=${h.videoId}` })),
    searchHistory: lib.searches,
    webPlayerVideos: [],
    hidden: {
      videos: ch.hiddenVideos,
      notRecommended: ch.notRecommended.map(ref),
      blocked: ch.blocked.map(ref),
      keywords: ch.keywords,
    },
    channelGroups: ch.groups.map((g) => ({ id: g.id, name: g.name, channels: g.channels.map(ref) })),
    followed: ch.followed.map(ref),
    watchTime: useWatchTime.getState().days,
  };
  return new Blob([JSON.stringify(root, null, 2)], { type: 'application/json' });
}

export function backupFileName() {
  const d = new Date();
  return `JengTube-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
}

const arr = (v: any): any[] => (Array.isArray(v) ? v : []);
const str = (o: any, k: string): string | undefined => (typeof o?.[k] === 'string' && o[k] ? o[k] : undefined);
const refs = (v: any): ChannelRef[] =>
  arr(v)
    .filter((o) => str(o, 'id'))
    .map((o) => ({ id: o.id, name: str(o, 'name') ?? '', avatar: str(o, 'avatar') }));

/** Adds what's in the file to what's here; never deletes anything. */
export async function restoreBackup(file: File): Promise<string> {
  let root: any;
  try {
    root = JSON.parse(await file.text());
  } catch {
    throw new Error(tr("This file isn't a JengTube backup"));
  }
  if (root?.app !== 'JengTube') throw new Error(tr("This file isn't a JengTube backup"));

  const lib = useLibrary.getState();
  const known = new Set(lib.history.map((h) => h.videoId));
  const history: WatchEntry[] = arr(root.watchHistory)
    .filter((o) => str(o, 'videoId') && !known.has(o.videoId))
    .map((o) => ({
      videoId: o.videoId,
      title: str(o, 'title') ?? '',
      channelName: str(o, 'channelName') ?? '',
      channelId: str(o, 'channelId'),
      thumbnailUrl: str(o, 'thumbnailUrl'),
      durationSeconds: Number(o.durationSeconds) || 0,
      positionMs: Number(o.positionMs) || 0,
      watchedAt: Number(o.watchedAt) || 0,
    }));
  const knownQ = new Set(lib.searches.map((s) => s.query));
  const searches = arr(root.searchHistory)
    .filter((o) => str(o, 'query') && !knownQ.has(o.query))
    .map((o) => ({ query: o.query, searchedAt: Number(o.searchedAt) || 0 }));
  useLibrary.setState({
    history: [...lib.history, ...history].sort((a, b) => b.watchedAt - a.watchedAt).slice(0, 2000),
    searches: [...lib.searches, ...searches].sort((a, b) => b.searchedAt - a.searchedAt).slice(0, 200),
  });

  const ch = useChannels.getState();
  const h = root.hidden ?? {};
  const mergeRefs = (have: ChannelRef[], add: ChannelRef[]) => {
    const ids = new Set(have.map((c) => c.id));
    return [...have, ...add.filter((c) => !ids.has(c.id))];
  };
  const hiddenVideoIds = new Set(ch.hiddenVideos.map((v) => v.id));
  const newHiddenVideos = arr(h.videos)
    .filter((o) => str(o, 'id') && !hiddenVideoIds.has(o.id))
    .map((o) => ({ id: o.id, title: str(o, 'title') ?? '', channel: str(o, 'channel') ?? '', thumb: str(o, 'thumb') }));
  const keywords = [...new Set([...ch.keywords, ...arr(h.keywords).filter((k) => typeof k === 'string' && k)])];
  const groups = [...ch.groups];
  for (const g of arr(root.channelGroups)) {
    const existing = groups.find((x) => x.id === g.id || x.name === g.name);
    if (existing) existing.channels = mergeRefs(existing.channels, refs(g.channels));
    else groups.push({ id: str(g, 'id') ?? crypto.randomUUID(), name: str(g, 'name') ?? '', channels: refs(g.channels) });
  }
  // Older backups have no "followed": the channels in groups count as followed.
  const followed = refs(root.followed).length ? refs(root.followed) : groups.flatMap((g) => g.channels);
  const hiddenCount = newHiddenVideos.length + (keywords.length - ch.keywords.length);
  useChannels.setState({
    hiddenVideos: [...ch.hiddenVideos, ...newHiddenVideos],
    notRecommended: mergeRefs(ch.notRecommended, refs(h.notRecommended)),
    blocked: mergeRefs(ch.blocked, refs(h.blocked)),
    keywords,
    groups,
    followed: mergeRefs(ch.followed, followed),
  });

  if (root.watchTime && typeof root.watchTime === 'object') useWatchTime.getState().merge(root.watchTime);

  const s = root.settings ?? {};
  const patch: any = {};
  if (s.language === 'en' || s.language === 'th') patch.language = s.language;
  if (typeof s.defaultQuality === 'string') {
    const q = s.defaultQuality.replace('p', '');
    if (['2160', '1440', '1080', '720', '480', '360', '240', '144', 'auto'].includes(q)) patch.quality = q as Quality;
  }
  if (typeof s.autoplay === 'boolean') patch.autoplay = s.autoplay;
  if (typeof s.sponsorBlock === 'boolean') patch.sponsorBlock = s.sponsorBlock;
  if (Array.isArray(s.sponsorSkip)) patch.sponsorSkip = s.sponsorSkip as SponsorCategory[];
  if (typeof s.watchLimitMinutes === 'number') patch.watchLimitMinutes = s.watchLimitMinutes;
  useSettings.getState().set(patch);

  return tr('Restored %@ videos, %@ searches and %@ hidden items.', history.length, searches.length, hiddenCount);
}

/** subscriptions.csv from Google Takeout: Channel Id, Channel Url, Channel Title. */
export async function importTakeout(file: File): Promise<number> {
  const lines = (await file.text()).split(/\r?\n/).slice(1);
  const list: ChannelRef[] = [];
  for (const line of lines) {
    const m = line.match(/^(UC[\w-]{22}),[^,]*,(.*)$/);
    if (m) list.push({ id: m[1], name: m[2].replace(/^"|"$/g, '').replace(/""/g, '"') });
  }
  return useChannels.getState().followMany(list);
}
