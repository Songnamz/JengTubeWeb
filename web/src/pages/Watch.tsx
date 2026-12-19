import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { parkPlayer } from '../player/Player';
import { Link, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { CommentItem, VideoDetails, VideoItem } from '../lib/types';
import { usePlayer } from '../player/state';
import { useChannels, useFeedFilter, useLibrary, useSettings, toast } from '../lib/store';
import { useGoogle, youtube } from '../lib/google';
import { Avatar, Dropdown, ErrorState, LoadMore, Modal, RichText, Spinner } from '../components/ui';
import { VideoMenuItems, VideoRow, ChannelCard, PlaylistRowCard } from '../components/Cards';
import { Icon } from '../components/Icons';
import { bytes, channelUrl, clock, compact, watchUrl } from '../lib/format';
import { useT, tr } from '../lib/i18n';
import { useDocumentTitle } from '../lib/hooks';
import { loadCaptions, type Cue } from '../player/captions';
import { SaveToPlaylist } from '../components/SaveToPlaylist';

export default function Watch() {
  const [params] = useSearchParams();
  const v = params.get('v') ?? '';
  const list = params.get('list') ?? undefined;
  const start = Number(params.get('t')?.replace(/s$/, '')) || undefined;
  const theater = useSettings((s) => s.theater);
  const lang = useSettings((s) => s.language);
  const setSlot = usePlayer((s) => s.setSlot);
  const slotRef = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();

  useLayoutEffect(() => {
    setSlot(slotRef.current);
    return () => {
      parkPlayer();
      setSlot(null);
    };
  }, [setSlot]);

  // Start this video (unless it's already the one playing).
  useEffect(() => {
    if (!/^[\w-]{11}$/.test(v)) return;
    const p = usePlayer.getState();
    if (p.now?.id === v && start == null) return;
    const h = useLibrary.getState().history.find((x) => x.videoId === v);
    const cached = qc.getQueryData<VideoDetails>(['video', v, list, lang]);
    p.load({ id: v, title: cached?.title ?? h?.title ?? '', channelName: cached?.channelName ?? h?.channelName ?? '', channelId: cached?.channelId ?? h?.channelId, start }, { keepQueue: !!list });
    window.scrollTo({ top: 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, start]);

  // Playlists and mixes become the queue.
  const playlist = useQuery({
    queryKey: ['playlist', list, list?.startsWith('RD') ? v : '', lang],
    queryFn: () => api.playlist(list!, list!.startsWith('RD') ? v : undefined),
    enabled: !!list,
    staleTime: 15 * 60 * 1000,
  });
  useEffect(() => {
    const pl = playlist.data;
    if (!pl) return;
    const p = usePlayer.getState();
    if (p.source?.id === pl.id && p.queue.some((q) => q.id === v)) return;
    const i = pl.items.findIndex((x) => x.id === v);
    const items = i >= 0 ? pl.items : [...pl.items];
    p.load(p.now ?? { id: v, title: '', channelName: '' }, { queue: items, index: Math.max(0, i), source: { kind: pl.mix ? 'mix' : 'playlist', id: pl.id, title: pl.title } });
  }, [playlist.data, v]);

  const details = useQuery({ queryKey: ['video', v, list, lang], queryFn: () => api.video(v, list), enabled: /^[\w-]{11}$/.test(v), staleTime: 15 * 60 * 1000 });
  useEffect(() => {
    if (details.data && usePlayer.getState().now?.id === details.data.id) {
      usePlayer.getState().setDetails(details.data);
      const now = usePlayer.getState().now!;
      if (!now.title) usePlayer.setState({ now: { ...now, title: details.data.title, channelName: details.data.channelName, channelId: details.data.channelId } });
    }
  }, [details.data]);
  useDocumentTitle(details.data?.title);

  const d = details.data;
  return (
    <div className={`mx-auto ${theater ? '' : 'max-w-[1800px] lg:flex lg:gap-6 lg:px-6 lg:pt-6'}`}>
      <div className={`min-w-0 ${theater ? '' : 'flex-1'}`}>
        <div className={theater ? 'sticky top-14 z-20 bg-black md:static' : 'sticky top-14 z-20 bg-black md:static lg:overflow-hidden lg:rounded-xl'}>
          <div ref={slotRef} className={theater ? 'mx-auto aspect-video max-h-[calc(100vh-140px)] w-full' : 'aspect-video w-full'} />
        </div>
        <div className={theater ? 'mx-auto max-w-[1800px] lg:flex lg:gap-6 lg:px-6' : ''}>
          <div className="min-w-0 flex-1 px-3 lg:px-0">
            {details.error ? <ErrorState error={details.error} retry={() => details.refetch()} /> : d ? <Info d={d} /> : <InfoSkeleton />}
            {d && <Comments id={d.id} count={d.commentsCount} />}
          </div>
          {theater && (
            <aside className="w-full shrink-0 px-3 pt-4 lg:w-[400px] lg:px-0">
              <Side d={d} list={list} loading={details.isLoading} />
            </aside>
          )}
        </div>
      </div>
      {!theater && (
        <aside className="w-full shrink-0 px-3 pt-4 lg:w-[400px] lg:px-0 lg:pt-0">
          <Side d={d} list={list} loading={details.isLoading} />
        </aside>
      )}
    </div>
  );
}

function InfoSkeleton() {
  return (
    <div className="space-y-3 py-4">
      <div className="skeleton h-6 w-3/4 rounded" />
      <div className="flex items-center gap-3">
        <div className="skeleton size-10 rounded-full" />
        <div className="skeleton h-4 w-40 rounded" />
      </div>
      <div className="skeleton h-24 w-full" />
    </div>
  );
}

function Info({ d }: { d: VideoDetails }) {
  const t = useT();
  const followed = useChannels((s) => s.followed.some((c) => c.id === d.channelId));
  const { follow, unfollow } = useChannels();
  const account = useGoogle((s) => s.account);
  const saved = useLibrary((s) => s.saved.some((x) => x.id === d.id));
  const toggleSaved = useLibrary((s) => s.toggleSaved);
  const [rating, setRating] = useState<'like' | 'dislike' | 'none'>('none');
  const [ytSub, setYtSub] = useState<boolean | null>(null);
  const [download, setDownload] = useState(false);
  const [pick, setPick] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState<null | 'chapters' | 'transcript'>(null);
  const seek = usePlayer((s) => s.seek);

  useEffect(() => {
    setExpanded(false);
    setPanel(null);
    setRating('none');
    setYtSub(null);
    if (!account) return;
    youtube.rating(d.id).then(setRating).catch(() => {});
    if (d.channelId) youtube.isSubscribed(d.channelId).then((s) => setYtSub(!!s)).catch(() => {});
  }, [d.id, d.channelId, account]);

  const asItem: VideoItem = { type: 'video', id: d.id, title: d.title, channelName: d.channelName, channelId: d.channelId, channelAvatar: d.channelAvatar, thumbnail: `https://i.ytimg.com/vi/${d.id}/mqdefault.jpg`, duration: d.duration };

  const rate = async (r: 'like' | 'dislike') => {
    if (!account) {
      toast(t('Sign in with Google to like videos'), { label: t('Sign in'), run: () => useGoogle.getState().signIn().catch((e) => toast(e.message)) });
      return;
    }
    const next = rating === r ? 'none' : r;
    setRating(next);
    try {
      await youtube.rate(d.id, next);
    } catch (e: any) {
      toast(e.message);
    }
  };

  const share = async () => {
    const url = `https://youtu.be/${d.id}`;
    if (navigator.share) navigator.share({ title: d.title, url }).catch(() => {});
    else {
      await navigator.clipboard?.writeText(url);
      toast(t('Link copied'));
    }
  };

  const toggleYtSub = async () => {
    if (!d.channelId) return;
    try {
      if (ytSub) await youtube.unsubscribe(d.channelId);
      else await youtube.subscribe(d.channelId);
      setYtSub(!ytSub);
      toast(ytSub ? t('Unsubscribed on YouTube') : t('Subscribed on YouTube'));
    } catch (e: any) {
      toast(e.message);
    }
  };

  const meta = [d.views, d.published].filter(Boolean).join('  •  ');
  return (
    <div className="pt-3">
      <h1 className="text-lg font-bold leading-snug md:text-xl">{d.title}</h1>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3 sm:flex-none">
          {d.channelId ? (
            <Link to={channelUrl(d.channelId)} className="flex min-w-0 items-center gap-3">
              <Avatar src={d.channelAvatar} name={d.channelName} className="size-10" />
              <div className="min-w-0">
                <div className="truncate font-semibold">{d.channelName}</div>
                <div className="truncate text-xs text-muted">{d.subscribers}</div>
              </div>
            </Link>
          ) : (
            <div className="font-semibold">{d.channelName}</div>
          )}
          {d.channelId && (
            <button
              className={`btn ml-2 shrink-0 ${followed ? '' : 'btn-primary'}`}
              onClick={() => (followed ? unfollow(d.channelId!) : follow({ id: d.channelId!, name: d.channelName, avatar: d.channelAvatar }))}
            >
              {followed ? t('Following') : t('Follow')}
            </button>
          )}
          {account && d.channelId && ytSub != null && (
            <button className="btn shrink-0" onClick={toggleYtSub} title={t('Your YouTube subscription')}>
              <Icon name="subs" className={`size-5 ${ytSub ? 'text-brand' : ''}`} />
              <span className="hidden sm:inline">{ytSub ? t('Subscribed') : t('Subscribe')}</span>
            </button>
          )}
        </div>
        <div className="-mx-3 flex w-[calc(100%+1.5rem)] gap-2 overflow-x-auto px-3 scrollbar-none sm:mx-0 sm:ml-auto sm:w-auto sm:px-0">
          <div className="flex shrink-0 overflow-hidden rounded-full bg-raised">
            <button className="flex h-9 items-center gap-2 px-4 text-sm font-medium hover:bg-raised-2" onClick={() => rate('like')} aria-label={t('Like')}>
              <Icon name="like" className={`size-5 ${rating === 'like' ? 'text-brand' : ''}`} />
              {d.likes ? compact(d.likes + (rating === 'like' ? 1 : 0)) : t('Like')}
            </button>
            <div className="my-2 w-px bg-[var(--line)]" />
            <button className="flex h-9 items-center px-4 hover:bg-raised-2" onClick={() => rate('dislike')} aria-label={t('Dislike')}>
              <Icon name="dislike" className={`size-5 ${rating === 'dislike' ? 'text-brand' : ''}`} />
            </button>
          </div>
          <button className="btn shrink-0" onClick={share}>
            <Icon name="share" className="size-5" /> {t('Share')}
          </button>
          {!d.live && (
            <button className="btn shrink-0" onClick={() => setDownload(true)}>
              <Icon name="download" className="size-5" /> {t('Download')}
            </button>
          )}
          <button className="btn shrink-0" onClick={() => (account ? setPick(true) : toggleSaved(asItem))}>
            <Icon name={saved && !account ? 'save' : 'saveOutline'} className="size-5" /> {account ? t('Save') : saved ? t('Saved') : t('Save')}
          </button>
          <Dropdown
            button={(open) => (
              <button className="icon-btn size-9 shrink-0 bg-raised hover:bg-raised-2" onClick={open} aria-label={t('More actions')}>
                <Icon name="more" className="size-5" />
              </button>
            )}
          >
            {(close) => (
              <>
                {account && (
                  <button
                    className="menu-item"
                    onClick={() => {
                      toggleSaved(asItem);
                      close();
                    }}
                  >
                    <Icon name={saved ? 'save' : 'saveOutline'} className="size-5" /> {saved ? t('Remove from Saved') : t('Save for later')}
                  </button>
                )}
                <VideoMenuItems v={asItem} close={close} />
              </>
            )}
          </Dropdown>
        </div>
      </div>

      <div className={`mt-3 rounded-xl bg-raised p-3 text-sm ${expanded ? '' : 'cursor-pointer hover:bg-raised-2'}`} onClick={() => !expanded && setExpanded(true)}>
        <div className="font-semibold">
          {meta}
          {d.publishDate && expanded ? `  •  ${d.publishDate}` : ''}
        </div>
        <div className={expanded ? 'mt-2' : 'mt-1 line-clamp-2'}>
          <RichText text={d.description || t('No description')} onTime={(s) => seek(s)} />
        </div>
        {expanded && d.keywords && d.keywords.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {d.keywords.slice(0, 15).map((k) => (
              <Link key={k} to={`/search?q=${encodeURIComponent(k)}`} className="rounded-full bg-raised-2 px-2.5 py-0.5 text-xs hover:underline">
                {k}
              </Link>
            ))}
          </div>
        )}
        <button className="mt-2 font-semibold" onClick={(e) => (e.stopPropagation(), setExpanded(!expanded))}>
          {expanded ? t('Show less') : t('…more')}
        </button>
      </div>

      <div className="mt-3 flex gap-2">
        {d.chapters.length > 0 && (
          <button className={`chip flex items-center gap-1.5 ${panel === 'chapters' ? 'chip-active' : ''}`} onClick={() => setPanel(panel === 'chapters' ? null : 'chapters')}>
            <Icon name="chapters" className="size-4" /> {t('Chapters')} ({d.chapters.length})
          </button>
        )}
        {!d.live && (
          <button className={`chip flex items-center gap-1.5 ${panel === 'transcript' ? 'chip-active' : ''}`} onClick={() => setPanel(panel === 'transcript' ? null : 'transcript')}>
            <Icon name="search" className="size-4" /> {t('Search in video')}
          </button>
        )}
      </div>
      {panel === 'chapters' && <Chapters d={d} />}
      {panel === 'transcript' && <Transcript id={d.id} />}

      {download && <DownloadDialog d={d} onClose={() => setDownload(false)} />}
      {pick && <SaveToPlaylist videoId={d.id} onClose={() => setPick(false)} />}
    </div>
  );
}

function Chapters({ d }: { d: VideoDetails }) {
  const seek = usePlayer((s) => s.seek);
  const time = usePlayer((s) => s.time);
  let current = -1;
  d.chapters.forEach((c, i) => c.start <= time && (current = i));
  return (
    <div className="mt-3 flex max-h-96 flex-col overflow-y-auto rounded-xl bg-raised p-1">
      {d.chapters.map((c, i) => (
        <button key={i} className={`flex items-center gap-3 rounded-lg p-2 text-left hover:bg-raised-2 ${i === current ? 'bg-raised-2' : ''}`} onClick={() => seek(c.start)}>
          {c.thumbnail ? <img src={c.thumbnail} alt="" loading="lazy" className="aspect-video w-28 shrink-0 rounded-md object-cover" /> : null}
          <div className="min-w-0">
            <div className="line-clamp-2 text-sm font-medium">{c.title}</div>
            <div className="mt-0.5 text-xs text-[#3ea6ff]">{clock(c.start)}</div>
          </div>
        </button>
      ))}
    </div>
  );
}

/** Every moment a word is said, from the captions. */
function Transcript({ id }: { id: string }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [cues, setCues] = useState<Cue[] | null>(null);
  const [err, setErr] = useState<string>();
  const seek = usePlayer((s) => s.seek);
  const lang = useSettings((s) => s.language);
  useEffect(() => {
    setCues(null);
    setErr(undefined);
    api
      .play(id)
      .then((pb) => {
        const c = pb.captions.find((x) => !x.auto && x.lang.startsWith(lang)) ?? pb.captions.find((x) => !x.auto) ?? pb.captions[0];
        if (!c) throw new Error(t('This video has no captions'));
        return loadCaptions(id, c.lang, c.auto);
      })
      .then(setCues)
      .catch((e) => setErr(e.message));
  }, [id, lang, t]);
  const hits = useMemo(() => {
    if (!cues) return [];
    const w = q.trim().toLowerCase();
    return w ? cues.filter((c) => c.text.toLowerCase().includes(w)) : cues;
  }, [cues, q]);
  return (
    <div className="mt-3 rounded-xl bg-raised p-3">
      <input className="input" placeholder={t('A word said in the video')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      {err && <p className="mt-3 text-sm text-muted">{err}</p>}
      {!cues && !err && <Spinner className="mx-auto mt-4" />}
      {cues && (
        <div className="mt-2 max-h-80 overflow-y-auto">
          {q && <div className="px-2 py-1 text-xs text-muted">{t('%@ moments', hits.length)}</div>}
          {hits.slice(0, 500).map((c, i) => (
            <button key={i} className="flex w-full gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-raised-2" onClick={() => seek(c.start)}>
              <span className="w-14 shrink-0 text-xs tabular-nums text-[#3ea6ff]">{clock(c.start)}</span>
              <span>{c.text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function DownloadDialog({ d, onClose }: { d: VideoDetails; onClose: () => void }) {
  const t = useT();
  const q = useQuery({ queryKey: ['play', d.id], queryFn: () => api.play(d.id) });
  return (
    <Modal open onClose={onClose} title={t('Download')}>
      {q.isLoading && <Spinner className="mx-auto" />}
      {q.error && <p className="text-sm text-muted">{(q.error as Error).message}</p>}
      <div className="-mx-2 flex flex-col">
        {q.data?.downloads.map((o) => (
          <a
            key={o.id}
            href={api.downloadUrl(d.id, o.id, d.title)}
            download
            onClick={() => {
              toast(t('Download started'));
              onClose();
            }}
            className="flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-raised-2"
          >
            <Icon name={o.kind === 'audio' ? 'audio' : 'hd'} className="size-5 text-muted" />
            <span className="flex-1">{o.kind === 'audio' ? t('Audio only') : o.label}</span>
            <span className="text-xs text-muted">
              {o.ext.toUpperCase()} {bytes(o.size)}
            </span>
          </a>
        ))}
      </div>
      <p className="mt-4 text-xs text-muted">{t('Only download videos you have the right to keep, as the law and YouTube’s terms allow.')}</p>
    </Modal>
  );
}

// --- Side column: playlist/queue and Up next ---------------------------------

function Side({ d, list, loading }: { d?: VideoDetails; list?: string; loading: boolean }) {
  const t = useT();
  const filter = useFeedFilter({ recommendations: true });
  const queue = usePlayer((s) => s.queue);
  const autoplay = useSettings((s) => s.autoplay);
  const [extra, setExtra] = useState<{ items: any[]; next?: string }>({ items: [] });
  const [moreLoading, setMoreLoading] = useState(false);
  useEffect(() => setExtra({ items: [] }), [d?.id]);
  const related = filter([...(d?.related ?? []), ...extra.items]);
  const next = extra.next ?? (extra.items.length ? undefined : d?.relatedNext);
  return (
    <div className="flex flex-col gap-3">
      {queue.length > 0 && <QueuePanel list={list} />}
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">{t('Up next')}</h2>
        <label className="flex items-center gap-2 text-sm text-muted">
          {t('Autoplay')}
          <input type="checkbox" checked={autoplay} onChange={(e) => useSettings.getState().set({ autoplay: e.target.checked })} className="accent-[var(--color-brand)]" />
        </label>
      </div>
      {loading &&
        Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex gap-2">
            <div className="skeleton aspect-video w-40 shrink-0" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-4 rounded" />
              <div className="skeleton h-3 w-2/3 rounded" />
            </div>
          </div>
        ))}
      {related.map((r) =>
        r.type === 'video' ? <VideoRow key={r.id} v={r} /> : r.type === 'playlist' ? <PlaylistRowCard key={r.id} p={r} /> : <ChannelCard key={r.id} c={r} row />,
      )}
      <LoadMore
        hasMore={!!next}
        loading={moreLoading}
        onMore={async () => {
          if (!next) return;
          setMoreLoading(true);
          try {
            const p = await api.related(next);
            setExtra((e) => ({ items: [...e.items, ...p.items], next: p.next ?? '' }));
          } catch {
            setExtra((e) => ({ ...e, next: '' }));
          } finally {
            setMoreLoading(false);
          }
        }}
      />
    </div>
  );
}

function QueuePanel({ list }: { list?: string }) {
  const t = useT();
  const { queue, index, source, shuffle, loop, setShuffle, setLoop, removeFromQueue } = usePlayer();
  const [open, setOpen] = useState(true);
  const activeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [index, open]);
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="flex items-center gap-2 bg-raised px-4 py-3">
        <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)}>
          <div className="truncate font-bold">{source?.kind === 'queue' ? t('Queue') : source?.title}</div>
          <div className="text-xs text-muted">
            {source?.kind === 'mix' ? t('Mix') : ''} {index + 1} / {queue.length}
          </div>
        </button>
        <button className={`icon-btn size-9 ${loop === 'all' ? 'text-brand' : ''}`} onClick={() => setLoop(loop === 'all' ? 'off' : 'all')} aria-label={t('Loop playlist')}>
          <Icon name="loop" className="size-5" />
        </button>
        <button className={`icon-btn size-9 ${shuffle ? 'text-brand' : ''}`} onClick={() => setShuffle(!shuffle)} aria-label={t('Shuffle')}>
          <Icon name="shuffle" className="size-5" />
        </button>
        <button className="icon-btn size-9" onClick={() => setOpen(!open)} aria-label={open ? t('Collapse') : t('Expand')}>
          <Icon name={open ? 'collapse' : 'expand'} className="size-5" />
        </button>
      </div>
      {open && (
        <div className="max-h-[420px] overflow-y-auto py-1">
          {queue.map((q, i) => (
            <div key={q.id + i} ref={i === index ? activeRef : undefined}>
              <VideoRow
                v={q}
                list={source?.kind !== 'queue' ? list ?? source?.id : undefined}
                index={i}
                active={i === index}
                onPlay={() => usePlayer.setState({ index: i })}
                extra={
                  source?.kind === 'queue' && i !== index ? (
                    <button className="mt-1 text-xs text-muted hover:underline" onClick={() => removeFromQueue(i)}>
                      {t('Remove')}
                    </button>
                  ) : undefined
                }
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Comments ----------------------------------------------------------------

function Comments({ id, count }: { id: string; count?: string }) {
  const t = useT();
  const [sort, setSort] = useState<'top' | 'new'>('top');
  const [visible, setVisible] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const lang = useSettings((s) => s.language);
  useEffect(() => {
    setVisible(false);
    const io = new IntersectionObserver((e) => e[0].isIntersecting && setVisible(true), { rootMargin: '400px' });
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, [id]);
  const first = useQuery({ queryKey: ['comments', id, sort, lang], queryFn: () => api.comments(id, sort), enabled: visible, staleTime: 10 * 60 * 1000 });
  const [more, setMore] = useState<{ items: CommentItem[]; next?: string }>({ items: [] });
  const [loading, setLoading] = useState(false);
  useEffect(() => setMore({ items: [] }), [id, sort]);
  const items = [...(first.data?.items ?? []), ...more.items];
  const next = more.items.length ? more.next : first.data?.next;
  return (
    <section ref={ref} className="mt-6">
      <div className="mb-4 flex items-center gap-6">
        <h2 className="text-lg font-bold">
          {t('Comments')} {first.data?.count || count ? <span className="font-normal text-muted">{first.data?.count || count}</span> : null}
        </h2>
        <div className="flex gap-2">
          <button className={`chip ${sort === 'top' ? 'chip-active' : ''}`} onClick={() => setSort('top')}>
            {t('Top')}
          </button>
          <button className={`chip ${sort === 'new' ? 'chip-active' : ''}`} onClick={() => setSort('new')}>
            {t('Newest')}
          </button>
        </div>
      </div>
      {first.isLoading && <Spinner className="mx-auto" />}
      {first.error && <p className="text-sm text-muted">{(first.error as Error).message}</p>}
      {first.data && items.length === 0 && <p className="text-sm text-muted">{t('Comments are turned off or there are none yet.')}</p>}
      <div className="flex flex-col gap-5">
        {items.map((c) => (
          <Comment key={c.id} c={c} />
        ))}
      </div>
      <LoadMore
        hasMore={!!next}
        loading={loading}
        onMore={async () => {
          if (!next) return;
          setLoading(true);
          try {
            const p = await api.moreComments(next);
            setMore((m) => ({ items: [...m.items, ...p.items], next: p.next }));
          } catch {
            setMore((m) => ({ ...m, next: undefined }));
          } finally {
            setLoading(false);
          }
        }}
      />
    </section>
  );
}

function Comment({ c, reply }: { c: CommentItem; reply?: boolean }) {
  const t = useT();
  const seek = usePlayer((s) => s.seek);
  const [replies, setReplies] = useState<{ items: CommentItem[]; next?: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const load = async (token: string) => {
    setLoading(true);
    try {
      const p = await api.replies(token);
      setReplies((r) => ({ items: [...(r?.items ?? []), ...p.items], next: p.next }));
    } catch (e: any) {
      toast(e.message);
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="flex gap-3">
      {c.authorId ? (
        <Link to={channelUrl(c.authorId)}>
          <Avatar src={c.avatar} name={c.author} className={reply ? 'size-6' : 'size-10'} />
        </Link>
      ) : (
        <Avatar src={c.avatar} name={c.author} className={reply ? 'size-6' : 'size-10'} />
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 text-xs">
          {c.pinned && (
            <span className="flex items-center gap-1 text-muted">
              <Icon name="pin" className="size-3.5" /> {t('Pinned')}
            </span>
          )}
          <span className={`font-semibold ${c.byOwner ? 'rounded-full bg-raised-2 px-2 py-0.5' : ''}`}>{c.author}</span>
          <span className="text-muted">{c.published}</span>
        </div>
        <div className="mt-1 text-sm">
          <RichText text={c.text} onTime={(s) => seek(s)} />
        </div>
        <div className="mt-1 flex items-center gap-3 text-xs text-muted">
          {c.likes && (
            <span className="flex items-center gap-1">
              <Icon name="like" className="size-4" /> {c.likes}
            </span>
          )}
          {c.hearted && <Icon name="heart" className="size-4 text-brand" />}
        </div>
        {c.replies && (
          <button
            className="mt-2 flex items-center gap-1 rounded-full px-3 py-1.5 text-sm font-semibold text-[#3ea6ff] hover:bg-[#3ea6ff]/10"
            onClick={() => {
              setOpen(!open);
              if (!replies) load(c.replies!);
            }}
          >
            <Icon name={open ? 'collapse' : 'expand'} className="size-5" />
            {c.replyCount ? t('%@ replies', c.replyCount) : t('Replies')}
          </button>
        )}
        {open && (
          <div className="mt-3 flex flex-col gap-4">
            {replies?.items.map((r) => <Comment key={r.id} c={r} reply />)}
            {loading && <Spinner className="size-6" />}
            {replies?.next && !loading && (
              <button className="self-start text-sm font-semibold text-[#3ea6ff]" onClick={() => load(replies.next!)}>
                {t('Show more replies')}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export { tr, watchUrl };
