import { create } from 'zustand';
import type { VideoDetails, VideoItem } from '../lib/types';
import { api } from '../lib/api';

// One player for the whole app. The watch page shows it big; anywhere else it keeps
// playing as a mini player.

export interface NowPlaying {
  id: string;
  title: string;
  channelName: string;
  channelId?: string;
  start?: number;
}

export interface QueueSource {
  kind: 'playlist' | 'mix' | 'queue';
  id: string;
  title: string;
}

interface PlayerState {
  now?: NowPlaying;
  details?: VideoDetails;
  queue: VideoItem[];
  index: number;
  source?: QueueSource;
  shuffle: boolean;
  loop: 'off' | 'one' | 'all';
  slot: HTMLElement | null; // where the big player goes (watch page)
  playing: boolean;
  time: number;
  duration: number;
  seekRequest?: { t: number; n: number };
  setSlot: (el: HTMLElement | null) => void;
  load: (v: NowPlaying, opts?: { queue?: VideoItem[]; index?: number; source?: QueueSource; keepQueue?: boolean }) => void;
  setDetails: (d?: VideoDetails) => void;
  next: (auto?: boolean) => VideoItem | undefined;
  prev: () => VideoItem | undefined;
  addToQueue: (v: VideoItem, playNext?: boolean) => void;
  removeFromQueue: (i: number) => void;
  setShuffle: (s: boolean) => void;
  setLoop: (l: PlayerState['loop']) => void;
  seek: (t: number) => void;
  close: () => void;
}

const toNow = (v: VideoItem): NowPlaying => ({ id: v.id, title: v.title, channelName: v.channelName, channelId: v.channelId });

export const usePlayer = create<PlayerState>()((set, get) => ({
  queue: [],
  index: 0,
  shuffle: false,
  loop: 'off',
  slot: null,
  playing: false,
  time: 0,
  duration: 0,
  setSlot: (slot) => set({ slot }),
  load: (v, opts) => {
    const s = get();
    if (opts?.queue) {
      set({ now: v, queue: opts.queue, index: opts.index ?? 0, source: opts.source, details: s.now?.id === v.id ? s.details : undefined });
      return;
    }
    // Inside the current queue? Move to it.
    const i = s.queue.findIndex((q) => q.id === v.id);
    if (i >= 0 && (opts?.keepQueue ?? true)) {
      set({ now: v, index: i, details: s.now?.id === v.id ? s.details : undefined });
      return;
    }
    set({ now: v, details: s.now?.id === v.id ? s.details : undefined, ...(opts?.keepQueue ? {} : { queue: [], index: 0, source: undefined }) });
  },
  setDetails: (details) => set({ details }),
  next: (auto = false) => {
    const s = get();
    // Autoplay off: a video that ends stays put, in a playlist too (unless it repeats the playlist).
    if (!auto && s.loop !== 'all') return undefined;
    if (s.queue.length) {
      let i: number;
      if (s.shuffle) {
        i = Math.floor(Math.random() * s.queue.length);
        if (i === s.index && s.queue.length > 1) i = (i + 1) % s.queue.length;
      } else i = s.index + 1;
      if (i >= s.queue.length) {
        if (s.source?.kind === 'mix') {
          // Mixes never end: fetch more from the last video.
          const last = s.queue[s.queue.length - 1];
          api.moreMix(s.source.id, last.id).then((r) => {
            const have = new Set(get().queue.map((q) => q.id));
            const add = r.items.filter((x) => !have.has(x.id));
            if (add.length) {
              set({ queue: [...get().queue, ...add] });
              const v = add[0];
              set({ now: toNow(v), index: get().queue.findIndex((q) => q.id === v.id) });
            }
          });
          return undefined;
        }
        if (s.loop === 'all') i = 0;
        else if (!auto) return undefined;
        else i = -1;
      }
      if (i >= 0) {
        const v = s.queue[i];
        set({ now: toNow(v), index: i });
        return v;
      }
    }
    if (!auto) return undefined;
    // Autoplay: the first related video you haven't just watched.
    const recent = new Set(played);
    const rel = s.details?.related.find((r): r is VideoItem => r.type === 'video' && !r.live && !recent.has(r.id));
    if (rel) set({ now: toNow(rel), queue: [], index: 0, source: undefined });
    return rel;
  },
  prev: () => {
    const s = get();
    if (!s.queue.length || s.index <= 0) return undefined;
    const v = s.queue[s.index - 1];
    set({ now: toNow(v), index: s.index - 1 });
    return v;
  },
  addToQueue: (v, playNext = false) => {
    const s = get();
    if (!s.now) {
      set({ now: toNow(v), queue: [v], index: 0, source: { kind: 'queue', id: 'queue', title: 'Queue' } });
      return;
    }
    let queue = s.queue;
    let index = s.index;
    if (!queue.length && s.details) {
      // Start a queue with what's playing now.
      queue = [{ type: 'video', id: s.now.id, title: s.now.title, channelName: s.now.channelName, channelId: s.now.channelId, thumbnail: `https://i.ytimg.com/vi/${s.now.id}/mqdefault.jpg`, duration: s.duration }];
      index = 0;
    }
    queue = queue.filter((q, i) => q.id !== v.id || i === index);
    const at = playNext ? index + 1 : queue.length;
    queue = [...queue.slice(0, at), v, ...queue.slice(at)];
    set({ queue, index, source: s.source ?? { kind: 'queue', id: 'queue', title: 'Queue' } });
  },
  removeFromQueue: (i) => {
    const s = get();
    const queue = s.queue.filter((_, j) => j !== i);
    set({ queue, index: i < s.index ? s.index - 1 : s.index });
  },
  setShuffle: (shuffle) => set({ shuffle }),
  setLoop: (loop) => set({ loop }),
  seek: (t) => set({ seekRequest: { t, n: (get().seekRequest?.n ?? 0) + 1 } }),
  close: () => set({ now: undefined, details: undefined, queue: [], index: 0, source: undefined, playing: false }),
}));

// Videos played in this tab (memory only), so autoplay doesn't go back to one.
const played: string[] = [];
usePlayer.subscribe((s, prev) => {
  if (s.now && s.now.id !== prev.now?.id && !played.includes(s.now.id)) played.unshift(s.now.id), (played.length = Math.min(played.length, 50));
});
