import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Item } from './types';

// Player preferences live in this browser only (localStorage). Nothing is sent to the server
// except what a request needs (a search, a video ID).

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
      set: (patch) => set(patch),
    }),
    {
      name: 'jt-settings',
      version: 2,
      // Language follows the browser and the theme follows the system, on every visit.
      partialize: ({ language: _l, theme: _t, set: _s, ...rest }) => rest,
      migrate: (old: any) => {
        const { language: _l, theme: _t, watchLimitMinutes: _w, hideShorts: _h, ...rest } = old ?? {};
        return rest;
      },
    },
  ),
);

export function applyTheme(theme: Settings['theme']) {
  const dark = theme === 'dark' || (theme === 'system' && !matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0f0f0f' : '#ffffff');
}

// The public site keeps no history or account: clear what older versions stored.
for (const key of ['jt-library', 'jt-channels', 'jt-watchtime', 'jt-google']) localStorage.removeItem(key);

/** Shorts out of lists. */
export function useFeedFilter(_opts: { recommendations?: boolean } = {}) {
  return <T extends Item>(items: T[]): T[] => items.filter((i) => !(i.type === 'video' && i.short));
}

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
