export interface VideoItem {
  type: 'video';
  id: string;
  title: string;
  channelName: string;
  channelId?: string;
  channelAvatar?: string;
  thumbnail: string;
  duration: number;
  durationText?: string;
  views?: string;
  published?: string;
  publishedAt?: number;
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
export interface Page<T = Item> {
  items: T[];
  next?: string;
  /** Set when the page is a playlist: its videos play as that playlist, in order. */
  list?: string;
}
export interface Chapter {
  title: string;
  start: number;
  thumbnail?: string;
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
  keywords?: string[];
  category?: string;
  chapters: Chapter[];
  related: Item[];
  relatedNext?: string;
  playlist?: { id: string; title: string; items: VideoItem[]; current: number };
  commentsCount?: string;
}
export interface Storyboard {
  template: string;
  width: number;
  height: number;
  cols: number;
  rows: number;
  count: number;
  interval: number;
}
export interface Playback {
  id: string;
  client?: string;
  live: boolean;
  duration: number;
  dash?: string;
  hls?: string;
  progressive?: string;
  captions: { lang: string; name: string; auto: boolean }[];
  audioLangs: { lang: string; name: string; default: boolean }[];
  storyboard?: Storyboard;
  downloads: { id: string; label: string; kind: 'video' | 'audio'; ext: string; size?: number }[];
  expiresAt: number;
}
export interface CommentItem {
  id: string;
  author: string;
  authorId?: string;
  avatar?: string;
  text: string;
  published?: string;
  likes?: string;
  replyCount?: number;
  replies?: string;
  pinned?: boolean;
  hearted?: boolean;
  byOwner?: boolean;
}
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
export interface Post {
  id: string;
  author: string;
  avatar?: string;
  text: string;
  published?: string;
  likes?: string;
  images: string[];
  video?: Item;
}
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
