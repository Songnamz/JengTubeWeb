import type { ChannelInfo, ChannelTab, CommentItem, Item, Page, Playback, PlaylistInfo, Post, VideoDetails, VideoItem } from './types';
import { useSettings } from './store';
import { logError } from './errors';

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const hl = useSettings.getState().language;
  const url = path + (path.includes('?') ? '&' : '?') + 'hl=' + hl;
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (e) {
    throw new ApiError(0, navigator.onLine ? 'Could not reach JengTube' : 'You are offline');
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      msg = (await res.json()).error || msg;
    } catch {
      /* not JSON */
    }
    const err = new ApiError(res.status, msg);
    if (res.status >= 500) logError('api', `${path}: ${msg}`);
    throw err;
  }
  return res.json();
}
const post = <T,>(path: string, body: unknown) =>
  req<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const enc = encodeURIComponent;

export interface SearchFilters {
  type?: string;
  duration?: string;
  date?: string;
  sort?: string;
  features?: string;
}

export const api = {
  search: (q: string, f: SearchFilters = {}) =>
    req<Page>(`/api/search?q=${enc(q)}` + Object.entries(f).filter(([, v]) => v && v !== 'all' && v !== 'relevance').map(([k, v]) => `&${k}=${enc(v!)}`).join('')),
  suggest: (q: string) => req<string[]>(`/api/suggest?q=${enc(q)}`),
  more: (token: string) => req<Page>(`/api/more/${token}`),
  home: (category: string) => req<Page>(`/api/home/${category}`),
  forYou: (seeds: string[], channels: string[], exclude: string[]) => post<Page>('/api/foryou', { seeds, channels, exclude }),
  feed: (channels: string[]) => post<{ items: VideoItem[] }>('/api/feed', { channels }),
  video: (id: string, list?: string) => req<VideoDetails>(`/api/video/${id}${list ? `?list=${enc(list)}` : ''}`),
  related: (token: string) => req<Page>(`/api/related/${token}`),
  play: (id: string, avoid: string[] = []) => req<Playback>(`/api/play/${id}${avoid.length ? `?avoid=${avoid.join(',')}` : ''}`),
  comments: (id: string, sort: 'top' | 'new') => req<Page<CommentItem> & { count?: string }>(`/api/comments/${id}?sort=${sort}`),
  moreComments: (token: string) => req<Page<CommentItem>>(`/api/comments-more/${token}`),
  replies: (token: string) => req<Page<CommentItem>>(`/api/replies/${token}`),
  channel: (id: string) => req<ChannelInfo>(`/api/channel/${enc(id)}`),
  channelTab: (id: string, tab: ChannelTab, sort?: string) =>
    req<Page & { posts?: Post[] }>(`/api/channel/${enc(id)}/${tab}${sort ? `?sort=${sort}` : ''}`),
  morePosts: (token: string) => req<{ posts: Post[]; next?: string }>(`/api/posts-more/${token}`),
  playlist: (id: string, v?: string) => req<PlaylistInfo>(`/api/playlist/${enc(id)}${v ? `?v=${v}` : ''}`),
  morePlaylist: (token: string) => req<Page<VideoItem>>(`/api/playlist-more/${token}`),
  moreMix: (id: string, v: string) => req<{ items: VideoItem[] }>(`/api/mix-more/${enc(id)}?v=${v}`),
  resolve: (url: string) => req<{ kind: 'video' | 'channel' | 'playlist'; id: string; playlistId?: string; t?: number }>(`/api/resolve?url=${enc(url)}`),
  captionsUrl: (id: string, lang: string, auto: boolean) => `/api/captions/${id}?lang=${enc(lang)}${auto ? '&auto=1' : ''}`,
  downloadUrl: (id: string, f: string, title: string) => `/api/download/${id}?f=${f}&title=${enc(title)}`,
};

export type { Item };
