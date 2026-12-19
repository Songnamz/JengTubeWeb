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
    req<Page>(`/v1/search?q=${enc(q)}` + Object.entries(f).filter(([, v]) => v && v !== 'all' && v !== 'relevance').map(([k, v]) => `&${k}=${enc(v!)}`).join('')),
  suggest: (q: string) => req<string[]>(`/v1/suggest?q=${enc(q)}`),
  more: (token: string) => req<Page>(`/v1/more/${token}`),
  home: (category: string) => req<Page>(`/v1/home/${category}`),
  forYou: (seeds: string[], channels: string[], exclude: string[]) => post<Page>('/v1/foryou', { seeds, channels, exclude }),
  feed: (channels: string[]) => post<{ items: VideoItem[] }>('/v1/feed', { channels }),
  video: (id: string, list?: string) => req<VideoDetails>(`/v1/video/${id}${list ? `?list=${enc(list)}` : ''}`),
  related: (token: string) => req<Page>(`/v1/related/${token}`),
  play: (id: string, avoid: string[] = []) => req<Playback>(`/v1/play/${id}${avoid.length ? `?avoid=${avoid.join(',')}` : ''}`),
  comments: (id: string, sort: 'top' | 'new') => req<Page<CommentItem> & { count?: string }>(`/v1/comments/${id}?sort=${sort}`),
  moreComments: (token: string) => req<Page<CommentItem>>(`/v1/comments-more/${token}`),
  replies: (token: string) => req<Page<CommentItem>>(`/v1/replies/${token}`),
  channel: (id: string) => req<ChannelInfo>(`/v1/channel/${enc(id)}`),
  channelTab: (id: string, tab: ChannelTab, sort?: string) =>
    req<Page & { posts?: Post[] }>(`/v1/channel/${enc(id)}/${tab}${sort ? `?sort=${sort}` : ''}`),
  morePosts: (token: string) => req<{ posts: Post[]; next?: string }>(`/v1/posts-more/${token}`),
  playlist: (id: string, v?: string) => req<PlaylistInfo>(`/v1/playlist/${enc(id)}${v ? `?v=${v}` : ''}`),
  morePlaylist: (token: string) => req<Page<VideoItem>>(`/v1/playlist-more/${token}`),
  moreMix: (id: string, v: string) => req<{ items: VideoItem[] }>(`/v1/mix-more/${enc(id)}?v=${v}`),
  resolve: (url: string) => req<{ kind: 'video' | 'channel' | 'playlist'; id: string; playlistId?: string; t?: number }>(`/v1/resolve?url=${enc(url)}`),
  captionsUrl: (id: string, lang: string, auto: boolean) => `/v1/captions/${id}?lang=${enc(lang)}${auto ? '&auto=1' : ''}`,
  downloadUrl: (id: string, f: string, title: string) => `/v1/download/${id}?f=${f}&title=${enc(title)}`,
};

export type { Item };
