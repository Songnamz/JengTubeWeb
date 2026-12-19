import { memo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { ChannelItem, Item, PlaylistItem, VideoItem } from '../lib/types';
import { Avatar, Dropdown } from './ui';
import { Icon } from './Icons';
import { ago, channelUrl, clock, viewsText, watchUrl } from '../lib/format';
import { useChannels, useLibrary, toast } from '../lib/store';
import { usePlayer } from '../player/state';
import { useT, tr } from '../lib/i18n';
import { SaveToPlaylist } from './SaveToPlaylist';
import { useGoogle } from '../lib/google';

function Thumb({ v, className = '' }: { v: VideoItem; className?: string }) {
  const progress = useLibrary((s) => s.history.find((h) => h.videoId === v.id));
  const [src, setSrc] = useState(v.thumbnail);
  const pct = progress && progress.durationSeconds ? Math.min(100, (progress.positionMs / 10 / progress.durationSeconds)) : 0;
  return (
    <div className={`relative aspect-video overflow-hidden rounded-xl bg-raised ${className}`}>
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        onError={() => src !== `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg` && setSrc(`https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`)}
      />
      {v.live ? (
        <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-brand px-1.5 py-0.5 text-xs font-semibold text-white">
          <Icon name="live" className="size-3.5" /> {tr('LIVE')}
        </span>
      ) : v.duration > 0 || v.durationText ? (
        <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 py-0.5 text-xs font-medium tabular-nums text-white">{v.durationText || clock(v.duration)}</span>
      ) : null}
      {pct > 3 && (
        <div className="absolute inset-x-0 bottom-0 h-1 bg-white/30">
          <div className="h-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

export function VideoMenuItems({ v, close }: { v: VideoItem; close: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const { block, hideVideo, unhideVideo, dontRecommend } = useChannels();
  const saved = useLibrary((s) => s.saved.some((x) => x.id === v.id));
  const toggleSaved = useLibrary((s) => s.toggleSaved);
  const signedIn = !!useGoogle((s) => s.account);
  const [pick, setPick] = useState(false);
  const item = (icon: string, label: string, run: () => void) => (
    <button
      className="menu-item"
      onClick={() => {
        run();
        if (icon !== 'playlistAdd') close();
      }}
    >
      <Icon name={icon} className="size-5" />
      {label}
    </button>
  );
  return (
    <>
      {item('playNext', t('Play next'), () => {
        usePlayer.getState().addToQueue(v, true);
        toast(t('Added to queue'));
      })}
      {item('queue', t('Add to queue'), () => {
        usePlayer.getState().addToQueue(v);
        toast(t('Added to queue'));
      })}
      {item(saved ? 'save' : 'saveOutline', saved ? t('Remove from Saved') : t('Save for later'), () => toggleSaved(v))}
      {signedIn && item('playlistAdd', t('Save to playlist'), () => setPick(true))}
      {item('mix', t('Start mix'), () => navigate(watchUrl(v.id, { list: `RD${v.id}` })))}
      {item('link', t('Copy link'), () => {
        navigator.clipboard?.writeText(`https://youtu.be/${v.id}`);
        toast(t('Link copied'));
      })}
      <div className="my-1 border-t border-line" />
      {item('hide', t('Not interested'), () => {
        hideVideo({ id: v.id, title: v.title, channel: v.channelName, thumb: v.thumbnail });
        toast(t('Video hidden'), { label: t('Undo'), run: () => unhideVideo(v.id) });
      })}
      {v.channelId &&
        item('block', t("Don't recommend channel"), () => {
          dontRecommend({ id: v.channelId!, name: v.channelName, avatar: v.channelAvatar });
          toast(t("You won't see this channel in recommendations"), { label: t('Undo'), run: () => useChannels.getState().undoDontRecommend(v.channelId!) });
        })}
      {v.channelId &&
        item('block', t('Block channel'), () => {
          block({ id: v.channelId!, name: v.channelName, avatar: v.channelAvatar });
          toast(t('Blocked %@', v.channelName), { label: t('Undo'), run: () => useChannels.getState().unblock(v.channelId!) });
        })}
      {pick && (
        <SaveToPlaylist
          videoId={v.id}
          onClose={() => {
            setPick(false);
            close();
          }}
        />
      )}
    </>
  );
}

function MoreButton({ v }: { v: VideoItem }) {
  const t = useT();
  return (
    <Dropdown
      button={(open) => (
        <button
          className="icon-btn -mr-2 size-8 opacity-100 hover:bg-raised md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            open();
          }}
          aria-label={t('More actions')}
        >
          <Icon name="more" className="size-5" />
        </button>
      )}
    >
      {(close) => <VideoMenuItems v={v} close={close} />}
    </Dropdown>
  );
}

function meta(v: VideoItem) {
  const views = viewsText(v.views);
  const when = v.published ?? (v.publishedAt ? ago(v.publishedAt) : undefined);
  return [views, when].filter(Boolean).join(' • ');
}

export const VideoCard = memo(function VideoCard({ v, list, onPlay, showAvatar = true }: { v: VideoItem; list?: string; onPlay?: () => void; showAvatar?: boolean }) {
  return (
    <div className="group relative flex flex-col gap-3">
      <Link to={watchUrl(v.id, { list })} onClick={onPlay} className="block">
        <Thumb v={v} />
      </Link>
      <div className="flex gap-3">
        {showAvatar && v.channelId && (
          <Link to={channelUrl(v.channelId)} className="shrink-0">
            <Avatar src={v.channelAvatar} name={v.channelName} />
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <Link to={watchUrl(v.id, { list })} onClick={onPlay}>
            <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug">{v.title}</h3>
          </Link>
          {v.channelName &&
            (v.channelId ? (
              <Link to={channelUrl(v.channelId)} className="mt-1 block truncate text-sm text-muted hover:text-[var(--fg)]">
                {v.channelName}
              </Link>
            ) : (
              <div className="mt-1 truncate text-sm text-muted">{v.channelName}</div>
            ))}
          <div className="truncate text-sm text-muted">{meta(v)}</div>
        </div>
        <MoreButton v={v} />
      </div>
    </div>
  );
});

/** Compact row: thumbnail left, text right (Up next, search on phones, playlists). */
export const VideoRow = memo(function VideoRow({
  v,
  list,
  active,
  index,
  large,
  onPlay,
  extra,
}: {
  v: VideoItem;
  list?: string;
  active?: boolean;
  index?: number;
  large?: boolean;
  onPlay?: () => void;
  extra?: React.ReactNode;
}) {
  return (
    <div className={`group relative flex gap-2 rounded-xl ${active ? 'bg-raised' : ''} ${index != null ? 'items-center py-1 pr-1' : ''}`}>
      {index != null && <span className="w-6 shrink-0 text-center text-xs text-muted">{active ? <Icon name="play" className="mx-auto size-4" /> : index + 1}</span>}
      <Link to={watchUrl(v.id, { list })} onClick={onPlay} className={`shrink-0 ${large ? 'w-[45%] max-w-[360px] sm:w-64 md:w-[360px]' : 'w-40'}`}>
        <Thumb v={v} className={large ? '' : 'rounded-lg'} />
      </Link>
      <div className="min-w-0 flex-1 py-0.5">
        <Link to={watchUrl(v.id, { list })} onClick={onPlay}>
          <h3 className={`line-clamp-2 font-semibold leading-snug ${large ? 'text-base md:text-lg' : 'text-sm'}`}>{v.title}</h3>
        </Link>
        {v.channelName &&
          (v.channelId ? (
            <Link to={channelUrl(v.channelId)} className={`mt-1 flex items-center gap-2 truncate text-xs text-muted hover:text-[var(--fg)] ${large ? 'md:text-sm' : ''}`}>
              {large && <Avatar src={v.channelAvatar} name={v.channelName} className="hidden size-6 md:flex" />}
              {v.channelName}
            </Link>
          ) : (
            <div className="mt-1 truncate text-xs text-muted">{v.channelName}</div>
          ))}
        <div className="truncate text-xs text-muted">{meta(v)}</div>
        {extra}
      </div>
      <MoreButton v={v} />
    </div>
  );
});

export function ChannelCard({ c, row }: { c: ChannelItem; row?: boolean }) {
  const t = useT();
  const followed = useChannels((s) => s.followed.some((f) => f.id === c.id));
  const { follow, unfollow } = useChannels();
  return (
    <div className={`flex items-center gap-4 ${row ? 'py-2' : 'flex-col text-center'}`}>
      <Link to={channelUrl(c.id)} className={`flex min-w-0 items-center gap-4 ${row ? 'flex-1' : 'flex-col'}`}>
        <Avatar src={c.avatar} name={c.name} className={row ? 'size-20 md:size-32 md:mx-12' : 'size-24'} />
        <div className="min-w-0">
          <div className="truncate font-semibold">{c.name}</div>
          <div className="truncate text-sm text-muted">{[c.handle, c.subscribers].filter(Boolean).join(' • ')}</div>
        </div>
      </Link>
      <button className={`btn ${followed ? '' : 'btn-primary'}`} onClick={() => (followed ? unfollow(c.id) : follow({ id: c.id, name: c.name, avatar: c.avatar }))}>
        {followed ? t('Following') : t('Follow')}
      </button>
    </div>
  );
}

export function PlaylistCard({ p }: { p: PlaylistItem }) {
  const t = useT();
  const to = p.mix && p.firstVideoId ? watchUrl(p.firstVideoId, { list: p.id }) : `/playlist?list=${p.id}`;
  return (
    <Link to={to} className="group flex flex-col gap-3">
      <div className="relative">
        <div className="absolute inset-x-3 -top-1.5 h-3 rounded-t-lg bg-raised-2" />
        <div className="relative aspect-video overflow-hidden rounded-xl bg-raised">
          {p.thumbnail && <img src={p.thumbnail} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />}
          <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 text-xs font-medium text-white">
            <Icon name={p.mix ? 'mix' : 'playlist'} className="size-3.5" /> {p.mix ? t('Mix') : p.count}
          </span>
        </div>
      </div>
      <div>
        <h3 className="line-clamp-2 text-[15px] font-semibold leading-snug">{p.title}</h3>
        {p.channelName && <div className="mt-1 truncate text-sm text-muted">{p.channelName}</div>}
        <div className="text-sm text-muted">{p.mix ? t('Mix') : t('View full playlist')}</div>
      </div>
    </Link>
  );
}

export function ItemGrid({ items, list, rows }: { items: Item[]; list?: string; rows?: boolean }) {
  if (rows)
    return (
      <div className="flex flex-col gap-4">
        {items.map((i) =>
          i.type === 'video' ? <VideoRow key={'v' + i.id} v={i} list={list} large /> : i.type === 'channel' ? <ChannelCard key={'c' + i.id} c={i} row /> : <PlaylistRowCard key={'p' + i.id} p={i} />,
        )}
      </div>
    );
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-8 xs:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
      {items.map((i) =>
        i.type === 'video' ? <VideoCard key={'v' + i.id} v={i} list={list} /> : i.type === 'channel' ? <ChannelCard key={'c' + i.id} c={i} /> : <PlaylistCard key={'p' + i.id} p={i} />,
      )}
    </div>
  );
}

export function PlaylistRowCard({ p }: { p: PlaylistItem }) {
  const t = useT();
  const to = p.mix && p.firstVideoId ? watchUrl(p.firstVideoId, { list: p.id }) : `/playlist?list=${p.id}`;
  return (
    <Link to={to} className="group flex gap-2">
      <div className="relative w-[45%] max-w-[360px] shrink-0 sm:w-64 md:w-[360px]">
        <div className="relative aspect-video overflow-hidden rounded-xl bg-raised">
          {p.thumbnail && <img src={p.thumbnail} alt="" loading="lazy" className="size-full object-cover" />}
          <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 text-xs font-medium text-white">
            <Icon name={p.mix ? 'mix' : 'playlist'} className="size-3.5" /> {p.mix ? t('Mix') : p.count}
          </span>
        </div>
      </div>
      <div className="min-w-0 py-0.5">
        <h3 className="line-clamp-2 font-semibold md:text-lg">{p.title}</h3>
        <div className="mt-1 text-xs text-muted md:text-sm">{[p.channelName, p.mix ? t('Mix') : t('Playlist')].filter(Boolean).join(' • ')}</div>
      </div>
    </Link>
  );
}

export function GridSkeleton({ n = 12 }: { n?: number }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-8 xs:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="flex flex-col gap-3">
          <div className="skeleton aspect-video" />
          <div className="flex gap-3">
            <div className="skeleton size-9 rounded-full" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-4 w-11/12 rounded" />
              <div className="skeleton h-3 w-2/3 rounded" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
