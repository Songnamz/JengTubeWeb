import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ChannelRef } from './store';
import type { PlaylistItem, VideoItem } from './types';

// Sign in with Google for the web: Google Identity Services gives this page a short-lived
// access token for the YouTube Data API. Requests go straight from the browser to Google;
// the JengTube server never sees the token or your data.

const SCOPE = 'https://www.googleapis.com/auth/youtube';
const API = 'https://www.googleapis.com/youtube/v3';

export interface Account {
  channelId: string;
  name: string;
  avatar?: string;
}

interface GoogleState {
  clientId?: string;
  account?: Account;
  token?: string;
  expiresAt: number;
  setClientId: (id?: string) => void;
  signIn: (switchAccount?: boolean) => Promise<void>;
  signOut: () => void;
}

declare global {
  interface Window {
    google?: any;
  }
}

let gisLoading: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading)
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => {
        gisLoading = null;
        reject(new Error('Could not load Google sign-in'));
      };
      document.head.appendChild(s);
    });
  return gisLoading;
}

function requestToken(clientId: string, prompt: '' | 'consent' | 'select_account', hint?: string): Promise<{ token: string; expiresIn: number }> {
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      prompt,
      hint,
      callback: (r: any) => {
        if (r.error) reject(new Error(r.error_description || r.error));
        else if (!window.google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE)) reject(new Error('YouTube access was not allowed'));
        else resolve({ token: r.access_token, expiresIn: Number(r.expires_in) || 3600 });
      },
      error_callback: (e: any) => reject(new Error(e?.message || e?.type || 'Sign-in was closed')),
    });
    client.requestAccessToken();
  });
}

export const useGoogle = create<GoogleState>()(
  persist(
    (set, get) => ({
      expiresAt: 0,
      setClientId: (clientId) => set({ clientId }),
      signIn: async (switchAccount = false) => {
        const { clientId } = get();
        if (!clientId) throw new Error('Google sign-in is not set up on this server');
        await loadGis();
        const { token, expiresIn } = await requestToken(clientId, switchAccount ? 'select_account' : 'consent');
        set({ token, expiresAt: Date.now() + (expiresIn - 60) * 1000 });
        const me = await yt<any>('GET', '/channels?part=snippet&mine=true');
        const ch = me.items?.[0];
        set({
          account: ch
            ? { channelId: ch.id, name: ch.snippet.title, avatar: ch.snippet.thumbnails?.default?.url }
            : { channelId: '', name: 'Google account' },
        });
      },
      signOut: () => {
        const t = get().token;
        if (t && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(t, () => {});
        set({ account: undefined, token: undefined, expiresAt: 0 });
        likedCache = null;
      },
    }),
    { name: 'jt-google', partialize: (s) => ({ account: s.account, token: s.token, expiresAt: s.expiresAt }) },
  ),
);

let refreshing: Promise<string> | null = null;
async function token(): Promise<string> {
  const s = useGoogle.getState();
  if (!s.account) throw new Error('Not signed in');
  if (s.token && Date.now() < s.expiresAt) return s.token;
  if (!refreshing)
    refreshing = (async () => {
      await loadGis();
      // Usually silent; Google shows its window only if it needs you.
      const r = await requestToken(s.clientId!, '', undefined);
      useGoogle.setState({ token: r.token, expiresAt: Date.now() + (r.expiresIn - 60) * 1000 });
      return r.token;
    })().finally(() => (refreshing = null));
  return refreshing;
}

async function yt<T>(method: string, path: string, body?: unknown): Promise<T> {
  const t = await token();
  const r = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${t}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 401) {
    useGoogle.setState({ token: undefined, expiresAt: 0 });
    throw new Error('Google sign-in expired. Try again.');
  }
  if (!r.ok) {
    let msg = r.statusText;
    try {
      msg = (await r.json()).error?.message || msg;
    } catch {
      /* empty */
    }
    throw new Error(msg);
  }
  return r.status === 204 ? (undefined as T) : r.json();
}

async function all<T>(path: string, max = 1000): Promise<T[]> {
  const out: T[] = [];
  let page = '';
  do {
    const r: any = await yt('GET', path + (page ? `&pageToken=${page}` : ''));
    out.push(...(r.items ?? []));
    page = r.nextPageToken ?? '';
  } while (page && out.length < max);
  return out;
}

const thumb = (t: any) => t?.medium?.url ?? t?.high?.url ?? t?.default?.url;

export const youtube = {
  async subscriptions(): Promise<ChannelRef[]> {
    const items = await all<any>('/subscriptions?part=snippet&mine=true&maxResults=50&order=alphabetical', 2000);
    return items.map((s) => ({ id: s.snippet.resourceId.channelId, name: s.snippet.title, avatar: s.snippet.thumbnails?.default?.url }));
  },
  async isSubscribed(channelId: string): Promise<string | null> {
    const r: any = await yt('GET', `/subscriptions?part=id&mine=true&forChannelId=${channelId}`);
    return r.items?.[0]?.id ?? null;
  },
  async subscribe(channelId: string) {
    await yt('POST', '/subscriptions?part=snippet', { snippet: { resourceId: { kind: 'youtube#channel', channelId } } });
  },
  async unsubscribe(channelId: string) {
    const id = await youtube.isSubscribed(channelId);
    if (id) await yt('DELETE', `/subscriptions?id=${id}`);
  },
  async rating(videoId: string): Promise<'like' | 'dislike' | 'none'> {
    const r: any = await yt('GET', `/videos/getRating?id=${videoId}`);
    return r.items?.[0]?.rating ?? 'none';
  },
  async rate(videoId: string, rating: 'like' | 'dislike' | 'none') {
    await yt('POST', `/videos/rate?id=${videoId}&rating=${rating}`);
    likedCache = null;
  },
  async playlists(): Promise<PlaylistItem[]> {
    const items = await all<any>('/playlists?part=snippet,contentDetails&mine=true&maxResults=50', 500);
    return items.map((p) => ({
      type: 'playlist',
      id: p.id,
      title: p.snippet.title,
      thumbnail: thumb(p.snippet.thumbnails),
      count: String(p.contentDetails?.itemCount ?? ''),
      channelName: p.snippet.channelTitle,
    }));
  },
  async createPlaylist(title: string, privacy: 'private' | 'unlisted' | 'public' = 'private'): Promise<string> {
    const r: any = await yt('POST', '/playlists?part=snippet,status', { snippet: { title }, status: { privacyStatus: privacy } });
    return r.id;
  },
  async addToPlaylist(playlistId: string, videoId: string) {
    await yt('POST', '/playlistItems?part=snippet', { snippet: { playlistId, resourceId: { kind: 'youtube#video', videoId } } });
  },
  async playlistItems(playlistId: string): Promise<VideoItem[]> {
    const items = await all<any>(`/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${encodeURIComponent(playlistId)}`, 1000);
    return items
      .filter((i) => i.snippet?.resourceId?.videoId && i.snippet.title !== 'Private video' && i.snippet.title !== 'Deleted video')
      .map((i) => ({
        type: 'video' as const,
        id: i.snippet.resourceId.videoId,
        title: i.snippet.title,
        channelName: i.snippet.videoOwnerChannelTitle ?? '',
        channelId: i.snippet.videoOwnerChannelId,
        thumbnail: `https://i.ytimg.com/vi/${i.snippet.resourceId.videoId}/mqdefault.jpg`,
        duration: 0,
      }));
  },
  async liked(): Promise<VideoItem[]> {
    if (likedCache) return likedCache;
    const items = await all<any>('/videos?part=snippet,contentDetails,statistics&myRating=like&maxResults=50', 500);
    likedCache = items.map(fromVideo);
    return likedCache;
  },
};

let likedCache: VideoItem[] | null = null;

function isoDuration(d?: string): number {
  const m = d?.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return (+(m[1] ?? 0)) * 86400 + (+(m[2] ?? 0)) * 3600 + (+(m[3] ?? 0)) * 60 + +(m[4] ?? 0);
}

function fromVideo(v: any): VideoItem {
  return {
    type: 'video',
    id: v.id,
    title: v.snippet.title,
    channelName: v.snippet.channelTitle,
    channelId: v.snippet.channelId,
    thumbnail: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    duration: isoDuration(v.contentDetails?.duration),
    views: v.statistics?.viewCount,
    publishedAt: Date.parse(v.snippet.publishedAt),
    live: v.snippet.liveBroadcastContent === 'live',
  };
}
