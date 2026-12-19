import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Item, VideoItem } from './types';

// Everything here lives in this browser only (localStorage). Nothing is sent to the server
// except what a request needs (a search, a video ID, the channels to fetch a feed for).

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export type Quality = 'auto' | '2160' | '1440' | '1080' | '720' | '480' | '360' | '240' | '144';
export const SPONSOR_CATEGORIES = ['sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'preview', 'music_offtopic', 'filler'] as const;
export type SponsorCategory = (typeof SPONSOR_CATEGORIES)[number];

export interface Settings {
  language: 'en' | 'th';
  theme: 'system' | 'dark' | 'light';
  quality: Quality;
  autoplay: boolean;
  sponsorBlock: boolean;
  sponsorSkip: SponsorCategory[];
  playerMode: 'jengtube' | 'youtube';
  captions: string; // '' = off, else language code
  captionsSecond: string; // '' = off
  speed: number;
  volume: number;
  muted: boolean;
  theater: boolean;
  watchLimitMinutes: number; // 0 = no limit
  hideShorts: boolean;
  set: (patch: Partial<Omit<Settings, 'set'>>) => void;
}

const browserLang = (): 'en' | 'th' => (navigator.language?.toLowerCase().startsWith('th') ? 'th' : 'en');

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      language: browserLang(),
      theme: 'system',
      quality: 'auto',
      autoplay: true,
      sponsorBlock: true,
      sponsorSkip: ['sponsor', 'selfpromo', 'interaction'],
      playerMode: 'jengtube',
      captions: '',
      captionsSecond: '',
      speed: 1,
      volume: 1,
      muted: false,
      theater: false,
      watchLimitMinutes: 0,
      hideShorts: true,
      set: (patch) => set(patch),
    }),
    { name: 'jt-settings', version: 1 },
  ),
);

export function applyTheme(theme: Settings['theme']) {
  const dark = theme === 'dark' || (theme === 'system' && !matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f0f0f' : '#ffffff');
}

// ---------------------------------------------------------------------------
// Library: history, resume positions, searches, saved videos
// ---------------------------------------------------------------------------

export interface WatchEntry {
  videoId: string;
  title: string;
  channelName: string;
  channelId?: string;
  thumbnailUrl?: string;
  durationSeconds: number;
  positionMs: number;
  watchedAt: number;
}
export interface SearchEntry {
  query: string;
  searchedAt: number;
}

interface Library {
  history: WatchEntry[];
  searches: SearchEntry[];
  saved: VideoItem[];
  paused: boolean; // history paused
  recordWatch: (v: { id: string; title: string; channelName: string; channelId?: string; duration: number }, positionMs: number) => void;
  removeWatch: (id: string) => void;
  clearHistory: () => void;
  addSearch: (q: string) => void;
  removeSearch: (q: string) => void;
  clearSearches: () => void;
  toggleSaved: (v: VideoItem) => void;
  setPaused: (p: boolean) => void;
}

const MAX_HISTORY = 2000;

export const useLibrary = create<Library>()(
  persist(
    (set, get) => ({
      history: [],
      searches: [],
      saved: [],
      paused: false,
      recordWatch: (v, positionMs) => {
        if (get().paused) return;
        const rest = get().history.filter((h) => h.videoId !== v.id);
        const entry: WatchEntry = {
          videoId: v.id,
          title: v.title,
          channelName: v.channelName,
          channelId: v.channelId,
          thumbnailUrl: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
          durationSeconds: Math.round(v.duration),
          positionMs: Math.round(positionMs),
          watchedAt: Date.now(),
        };
        set({ history: [entry, ...rest].slice(0, MAX_HISTORY) });
      },
      removeWatch: (id) => set({ history: get().history.filter((h) => h.videoId !== id) }),
      clearHistory: () => set({ history: [] }),
      addSearch: (q) => {
        if (get().paused) return;
        const query = q.trim();
        if (!query) return;
        set({ searches: [{ query, searchedAt: Date.now() }, ...get().searches.filter((s) => s.query !== query)].slice(0, 200) });
      },
      removeSearch: (q) => set({ searches: get().searches.filter((s) => s.query !== q) }),
      clearSearches: () => set({ searches: [] }),
      toggleSaved: (v) => {
        const has = get().saved.some((s) => s.id === v.id);
        set({ saved: has ? get().saved.filter((s) => s.id !== v.id) : [v, ...get().saved] });
      },
      setPaused: (paused) => set({ paused }),
    }),
    { name: 'jt-library', version: 1 },
  ),
);

export function resumePosition(id: string): number {
  const h = useLibrary.getState().history.find((e) => e.videoId === id);
  if (!h || !h.durationSeconds) return 0;
  const pos = h.positionMs / 1000;
  // Start over when it was finished or barely started.
  if (pos < 10 || pos > h.durationSeconds - 15) return 0;
  return pos;
}

// ---------------------------------------------------------------------------
// Channels you follow (no Google account needed), groups, hidden things
// ---------------------------------------------------------------------------

export interface ChannelRef {
  id: string;
  name: string;
  avatar?: string;
}
export interface ChannelGroup {
  id: string;
  name: string;
  channels: ChannelRef[];
}
export interface HiddenVideo {
  id: string;
  title: string;
  channel: string;
  thumb?: string;
}

interface Channels {
  followed: ChannelRef[];
  groups: ChannelGroup[];
  blocked: ChannelRef[];
  notRecommended: ChannelRef[];
  hiddenVideos: HiddenVideo[];
  keywords: string[];
  follow: (c: ChannelRef) => void;
  unfollow: (id: string) => void;
  followMany: (list: ChannelRef[]) => number;
  isFollowed: (id?: string) => boolean;
  addGroup: (name: string) => string;
  renameGroup: (id: string, name: string) => void;
  removeGroup: (id: string) => void;
  toggleInGroup: (groupId: string, c: ChannelRef) => void;
  block: (c: ChannelRef) => void;
  unblock: (id: string) => void;
  dontRecommend: (c: ChannelRef) => void;
  undoDontRecommend: (id: string) => void;
  hideVideo: (v: HiddenVideo) => void;
  unhideVideo: (id: string) => void;
  addKeyword: (k: string) => void;
  removeKeyword: (k: string) => void;
}

export const useChannels = create<Channels>()(
  persist(
    (set, get) => ({
      followed: [],
      groups: [],
      blocked: [],
      notRecommended: [],
      hiddenVideos: [],
      keywords: [],
      follow: (c) => !get().isFollowed(c.id) && set({ followed: [c, ...get().followed] }),
      unfollow: (id) => set({ followed: get().followed.filter((c) => c.id !== id) }),
      followMany: (list) => {
        const have = new Set(get().followed.map((c) => c.id));
        const add = list.filter((c) => c.id && !have.has(c.id));
        if (add.length) set({ followed: [...get().followed, ...add] });
        return add.length;
      },
      isFollowed: (id) => !!id && get().followed.some((c) => c.id === id),
      addGroup: (name) => {
        const id = crypto.randomUUID();
        set({ groups: [...get().groups, { id, name, channels: [] }] });
        return id;
      },
      renameGroup: (id, name) => set({ groups: get().groups.map((g) => (g.id === id ? { ...g, name } : g)) }),
      removeGroup: (id) => set({ groups: get().groups.filter((g) => g.id !== id) }),
      toggleInGroup: (groupId, c) =>
        set({
          groups: get().groups.map((g) =>
            g.id !== groupId ? g : g.channels.some((x) => x.id === c.id) ? { ...g, channels: g.channels.filter((x) => x.id !== c.id) } : { ...g, channels: [...g.channels, c] },
          ),
        }),
      block: (c) => set({ blocked: [c, ...get().blocked.filter((b) => b.id !== c.id)] }),
      unblock: (id) => set({ blocked: get().blocked.filter((b) => b.id !== id) }),
      dontRecommend: (c) => set({ notRecommended: [c, ...get().notRecommended.filter((b) => b.id !== c.id)] }),
      undoDontRecommend: (id) => set({ notRecommended: get().notRecommended.filter((b) => b.id !== id) }),
      hideVideo: (v) => set({ hiddenVideos: [v, ...get().hiddenVideos.filter((h) => h.id !== v.id)].slice(0, 2000) }),
      unhideVideo: (id) => set({ hiddenVideos: get().hiddenVideos.filter((h) => h.id !== id) }),
      addKeyword: (k) => {
        const w = k.trim();
        if (w && !get().keywords.some((x) => x.toLowerCase() === w.toLowerCase())) set({ keywords: [...get().keywords, w] });
      },
      removeKeyword: (k) => set({ keywords: get().keywords.filter((x) => x !== k) }),
    }),
    { name: 'jt-channels', version: 1 },
  ),
);

/** Hidden words, blocked channels, hidden videos and (optionally) Shorts out of a list. */
export function useFeedFilter(opts: { recommendations?: boolean } = {}) {
  const { blocked, notRecommended, hiddenVideos, keywords } = useChannels();
  const hideShorts = useSettings((s) => s.hideShorts);
  const blockedIds = new Set(blocked.map((b) => b.id));
  const blockedNames = new Set(blocked.map((b) => b.name.toLowerCase()));
  const notRec = new Set(opts.recommendations ? notRecommended.map((b) => b.id) : []);
  const hidden = new Set(hiddenVideos.map((v) => v.id));
  const words = keywords.map((k) => k.toLowerCase());
  return <T extends Item>(items: T[]): T[] =>
    items.filter((i) => {
      if (i.type === 'channel') return !blockedIds.has(i.id);
      const chId = i.channelId;
      const chName = (i.channelName ?? '').toLowerCase();
      if (chId && (blockedIds.has(chId) || notRec.has(chId))) return false;
      if (chName && blockedNames.has(chName)) return false;
      if (i.type === 'video') {
        if (hidden.has(i.id)) return false;
        if (hideShorts && i.short) return false;
      }
      const title = i.title.toLowerCase();
      return !words.some((w) => title.includes(w));
    });
}

// ---------------------------------------------------------------------------
// Watch time: seconds per day, and per channel each day
// ---------------------------------------------------------------------------

export interface WatchDay {
  s: number;
  c: Record<string, number>;
}
interface WatchTimeState {
  days: Record<string, WatchDay>;
  add: (channel: string, seconds: number) => void;
  merge: (days: Record<string, WatchDay>) => void;
}
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const useWatchTime = create<WatchTimeState>()(
  persist(
    (set, get) => ({
      days: {},
      add: (channel, seconds) => {
        const k = dayKey();
        const d = get().days[k] ?? { s: 0, c: {} };
        const name = channel || '?';
        const next = { s: d.s + seconds, c: { ...d.c, [name]: (d.c[name] ?? 0) + seconds } };
        // Keep a year.
        const days = { ...get().days, [k]: next };
        const keys = Object.keys(days).sort();
        if (keys.length > 370) for (const old of keys.slice(0, keys.length - 370)) delete days[old];
        set({ days });
      },
      merge: (incoming) => {
        const days = { ...get().days };
        for (const [k, v] of Object.entries(incoming)) {
          const cur = days[k];
          if (!cur || v.s > cur.s) days[k] = v;
        }
        set({ days });
      },
    }),
    { name: 'jt-watchtime', version: 1 },
  ),
);

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}
interface ToastState {
  toasts: Toast[];
  show: (text: string, action?: Toast['action'], ms?: number) => void;
  dismiss: (id: number) => void;
}
let toastId = 0;
export const useToasts = create<ToastState>()((set, get) => ({
  toasts: [],
  show: (text, action, ms = 4000) => {
    const id = ++toastId;
    set({ toasts: [...get().toasts.slice(-2), { id, text, action }] });
    setTimeout(() => get().dismiss(id), ms);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
export const toast = (text: string, action?: Toast['action'], ms?: number) => useToasts.getState().show(text, action, ms);
