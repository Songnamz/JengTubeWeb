import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { usePlayer } from '../player/state';
import { useQuery } from '@tanstack/react-query';
import { useLibrary, useSettings, useWatchTime, dayKey, toast } from '../lib/store';
import { useGoogle, youtube } from '../lib/google';
import { useDocumentTitle } from '../lib/hooks';
import { Avatar, Empty, ErrorState, SectionTitle, Spinner, Center } from '../components/ui';
import { ItemGrid, VideoCard, VideoRow } from '../components/Cards';
import { Icon } from '../components/Icons';
import { useT } from '../lib/i18n';
import { ago, minutes } from '../lib/format';
import type { VideoItem } from '../lib/types';
import type { WatchEntry } from '../lib/store';

const fromWatch = (h: WatchEntry): VideoItem => ({
  type: 'video',
  id: h.videoId,
  title: h.title,
  channelName: h.channelName,
  channelId: h.channelId,
  thumbnail: h.thumbnailUrl || `https://i.ytimg.com/vi/${h.videoId}/mqdefault.jpg`,
  duration: h.durationSeconds,
  published: ago(h.watchedAt),
});

export function SignInCard() {
  const t = useT();
  const { account, clientId, signIn, signOut } = useGoogle();
  const [busy, setBusy] = useState(false);
  if (account)
    return (
      <div className="flex items-center gap-4 rounded-2xl bg-raised p-4">
        <Avatar src={account.avatar} name={account.name} className="size-14" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-lg font-semibold">{account.name}</div>
          <div className="text-sm text-muted">{t('Signed in with Google')}</div>
        </div>
        <button className="btn" onClick={() => signIn(true).catch((e) => toast(e.message))}>
          {t('Switch account')}
        </button>
        <button className="btn" onClick={signOut}>
          {t('Sign out')}
        </button>
      </div>
    );
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-raised p-5 sm:flex-row sm:items-center">
      <div className="flex-1">
        <div className="font-semibold">{t('Sign in with Google (optional)')}</div>
        <div className="text-sm text-muted">{t('See your YouTube playlists and liked videos, like videos, and subscribe. JengTube works without an account too.')}</div>
      </div>
      <button
        className="btn btn-primary"
        disabled={!clientId || busy}
        title={!clientId ? t('Google sign-in is not set up on this server') : undefined}
        onClick={async () => {
          setBusy(true);
          try {
            await signIn();
          } catch (e: any) {
            toast(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <Icon name="google" className="size-5" /> {t('Sign in')}
      </button>
    </div>
  );
}

export default function Library() {
  const t = useT();
  useDocumentTitle(t('You'));
  const history = useLibrary((s) => s.history);
  const saved = useLibrary((s) => s.saved);
  const account = useGoogle((s) => s.account);
  const today = useWatchTime((s) => s.days[dayKey()]?.s ?? 0);
  const playlists = useQuery({ queryKey: ['g-playlists'], queryFn: youtube.playlists, enabled: !!account });
  return (
    <div className="mx-auto max-w-[1800px] pt-4">
      <SignInCard />
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['/history', 'history', t('History'), String(history.length)],
          ['/saved', 'saveOutline', t('Saved'), String(saved.length)],
          ['/watch-time', 'timer', t('Watch time'), minutes(today)],
          ['/settings', 'settings', t('Settings'), ''],
        ].map(([to, icon, label, sub]) => (
          <Link key={to} to={to} className="flex items-center gap-3 rounded-xl bg-raised p-4 hover:bg-raised-2">
            <Icon name={icon} className="size-6" />
            <div>
              <div className="font-medium">{label}</div>
              {sub && <div className="text-xs text-muted">{sub}</div>}
            </div>
          </Link>
        ))}
      </div>

      {history.length > 0 && (
        <>
          <SectionTitle action={<Link to="/history" className="btn">{t('View all')}</Link>}>{t('History')}</SectionTitle>
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {history.slice(0, 12).map((h) => (
              <VideoCard key={h.videoId} v={fromWatch(h)} showAvatar={false} />
            ))}
          </div>
        </>
      )}
      {saved.length > 0 && (
        <>
          <SectionTitle action={<Link to="/saved" className="btn">{t('View all')}</Link>}>{t('Saved')}</SectionTitle>
          <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {saved.slice(0, 6).map((v) => (
              <VideoCard key={v.id} v={v} showAvatar={false} />
            ))}
          </div>
        </>
      )}
      {account && (
        <>
          <SectionTitle action={<Link to="/liked" className="btn">{t('Liked videos')}</Link>}>{t('Your playlists')}</SectionTitle>
          {playlists.isLoading ? <Spinner /> : playlists.error ? <ErrorState error={playlists.error} /> : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {playlists.data?.map((p) => (
                <Link key={p.id} to={`/my-playlist/${p.id}`} className="group">
                  <div className="relative aspect-video overflow-hidden rounded-xl bg-raised">
                    {p.thumbnail && <img src={p.thumbnail} alt="" loading="lazy" className="size-full object-cover" />}
                    <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded bg-black/80 px-1.5 py-0.5 text-xs text-white">
                      <Icon name="playlist" className="size-3.5" /> {p.count}
                    </span>
                  </div>
                  <div className="mt-2 line-clamp-2 text-sm font-semibold">{p.title}</div>
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function History() {
  const t = useT();
  useDocumentTitle(t('History'));
  const { history, removeWatch, clearHistory, paused, setPaused } = useLibrary();
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const list = history.filter((h) => !q || h.title.toLowerCase().includes(q.toLowerCase()) || h.channelName.toLowerCase().includes(q.toLowerCase()));
    const out = new Map<string, WatchEntry[]>();
    const fmt = new Intl.DateTimeFormat(useSettings.getState().language === 'th' ? 'th-TH' : 'en', { weekday: 'long', day: 'numeric', month: 'long' });
    const todayK = dayKey();
    const yesterdayK = dayKey(new Date(Date.now() - 86400000));
    for (const h of list.slice(0, 500)) {
      const k = dayKey(new Date(h.watchedAt));
      const label = k === todayK ? t('Today') : k === yesterdayK ? t('Yesterday') : fmt.format(new Date(h.watchedAt));
      if (!out.has(label)) out.set(label, []);
      out.get(label)!.push(h);
    }
    return [...out.entries()];
  }, [history, q, t]);
  return (
    <div className="mx-auto flex max-w-6xl flex-col-reverse gap-8 pt-4 lg:flex-row">
      <div className="min-w-0 flex-1">
        <h1 className="mb-4 text-3xl font-bold">{t('Watch history')}</h1>
        {history.length === 0 && <Empty icon="history" title={t('Nothing watched yet')} />}
        {groups.map(([label, list]) => (
          <section key={label} className="mb-6">
            <h2 className="mb-3 text-lg font-semibold">{label}</h2>
            <div className="flex flex-col gap-3">
              {list.map((h) => (
                <div key={h.videoId} className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <VideoRow v={fromWatch(h)} large />
                  </div>
                  <button className="icon-btn size-9" onClick={() => removeWatch(h.videoId)} aria-label={t('Remove')}>
                    <Icon name="close" className="size-5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
      <aside className="flex shrink-0 flex-col gap-3 lg:sticky lg:top-20 lg:h-fit lg:w-72">
        <input className="input" placeholder={t('Search watch history')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button
          className="btn justify-start"
          onClick={() => {
            if (confirm(t('Clear all watch history in this browser?'))) clearHistory();
          }}
        >
          <Icon name="delete" className="size-5" /> {t('Clear all watch history')}
        </button>
        <button className="btn justify-start" onClick={() => setPaused(!paused)}>
          <Icon name={paused ? 'play' : 'pause'} className="size-5" /> {paused ? t('Turn on watch history') : t('Pause watch history')}
        </button>
        <p className="text-xs text-muted">{t('History stays in this browser. It is used for "For you" and to resume where you stopped.')}</p>
      </aside>
    </div>
  );
}

export function Saved() {
  const t = useT();
  useDocumentTitle(t('Saved'));
  const saved = useLibrary((s) => s.saved);
  return (
    <div className="mx-auto max-w-[1800px] pt-4">
      <h1 className="mb-4 text-3xl font-bold">{t('Saved')}</h1>
      {saved.length === 0 ? <Empty icon="saveOutline" title={t('Nothing saved yet')}>{t('Use "Save for later" on any video.')}</Empty> : <ItemGrid items={saved} />}
    </div>
  );
}

export function Liked() {
  const t = useT();
  useDocumentTitle(t('Liked videos'));
  const account = useGoogle((s) => s.account);
  const q = useQuery({ queryKey: ['g-liked'], queryFn: youtube.liked, enabled: !!account });
  if (!account) return <Center><SignInCard /></Center>;
  return (
    <div className="mx-auto max-w-[1800px] pt-4">
      <h1 className="mb-4 text-3xl font-bold">{t('Liked videos')}</h1>
      {q.isLoading ? <Spinner className="mx-auto" /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} /> : <ItemGrid items={q.data ?? []} />}
    </div>
  );
}

export function MyPlaylist() {
  const t = useT();
  const id = useParams().id!;
  const q = useQuery({
    queryKey: ['g-playlist', id],
    // Through the YouTube Data API, so private playlists open too.
    queryFn: () => youtube.playlistItems(id),
  });
  const navigate = useNavigate();
  const play = (shuffle: boolean) => {
    const items = q.data ?? [];
    if (!items.length) return;
    const i = shuffle ? Math.floor(Math.random() * items.length) : 0;
    usePlayer.getState().setShuffle(shuffle);
    usePlayer.getState().load({ id: items[i].id, title: items[i].title, channelName: items[i].channelName }, { queue: items, index: i, source: { kind: 'queue', id, title: t('Playlist') } });
    navigate(`/watch?v=${items[i].id}`);
  };
  return (
    <div className="mx-auto max-w-5xl pt-4">
      {q.data && q.data.length > 0 && (
        <div className="mb-4 flex gap-2">
          <button className="btn btn-primary" onClick={() => play(false)}><Icon name="play" className="size-5" /> {t('Play all')}</button>
          <button className="btn" onClick={() => play(true)}><Icon name="shuffle" className="size-5" /> {t('Shuffle')}</button>
        </div>
      )}
      {q.isLoading ? <Spinner className="mx-auto" /> : q.error ? <ErrorState error={q.error} retry={() => q.refetch()} /> : q.data?.length ? (
        <div className="flex flex-col gap-1">
          {q.data.map((v, i) => <VideoRow key={v.id + i} v={v} index={i} />)}
        </div>
      ) : (
        <Empty icon="playlist" title={t('This playlist is private or empty')}>
          <a className="text-[#3ea6ff]" href={`https://www.youtube.com/playlist?list=${id}`} target="_blank" rel="noreferrer">{t('Open on YouTube')}</a>
        </Empty>
      )}
    </div>
  );
}

export function WatchTimePage() {
  const t = useT();
  useDocumentTitle(t('Watch time'));
  const days = useWatchTime((s) => s.days);
  const { watchLimitMinutes, set } = useSettings();
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() - (6 - i) * 86400000);
    return { d, k: dayKey(d), s: days[dayKey(d)]?.s ?? 0 };
  });
  const max = Math.max(60, ...last7.map((x) => x.s));
  const week = last7.reduce((a, x) => a + x.s, 0);
  const channels: Record<string, number> = {};
  for (const x of last7) for (const [c, s] of Object.entries(days[x.k]?.c ?? {})) channels[c] = (channels[c] ?? 0) + s;
  const top = Object.entries(channels).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const fmt = new Intl.DateTimeFormat(useSettings.getState().language === 'th' ? 'th-TH' : 'en', { weekday: 'short' });
  return (
    <div className="mx-auto max-w-3xl pt-4">
      <h1 className="text-3xl font-bold">{t('Watch time')}</h1>
      <div className="mt-6 grid grid-cols-2 gap-3">
        <div className="rounded-xl bg-raised p-4">
          <div className="text-sm text-muted">{t('Today')}</div>
          <div className="text-2xl font-bold">{minutes(last7[6].s)}</div>
        </div>
        <div className="rounded-xl bg-raised p-4">
          <div className="text-sm text-muted">{t('Last 7 days')}</div>
          <div className="text-2xl font-bold">{minutes(week)}</div>
          <div className="text-xs text-muted">{t('Daily average %@', minutes(week / 7))}</div>
        </div>
      </div>
      <div className="mt-6 flex h-48 items-end gap-2 rounded-xl bg-raised p-4" role="img" aria-label={t('Watch time in the last 7 days')}>
        {last7.map((x) => (
          <div key={x.k} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <div className="text-[10px] text-muted">{x.s >= 60 ? Math.round(x.s / 60) : ''}</div>
            <div className={`w-full max-w-10 rounded-t ${x.k === dayKey() ? 'bg-brand' : 'bg-[var(--fg-2)]/50'}`} style={{ height: `${(x.s / max) * 100}%`, minHeight: x.s ? 2 : 0 }} />
            <div className="text-xs text-muted">{fmt.format(x.d)}</div>
          </div>
        ))}
      </div>
      <h2 className="mb-2 mt-8 text-lg font-semibold">{t('Channels this week')}</h2>
      {top.length === 0 && <p className="text-sm text-muted">{t('Nothing watched yet')}</p>}
      {top.map(([c, s]) => (
        <div key={c} className="flex items-center gap-3 py-1.5">
          <span className="min-w-0 flex-1 truncate text-sm">{c}</span>
          <div className="h-2 w-1/3 overflow-hidden rounded bg-raised">
            <div className="h-full bg-brand" style={{ width: `${(s / top[0][1]) * 100}%` }} />
          </div>
          <span className="w-24 text-right text-xs text-muted">{minutes(s)}</span>
        </div>
      ))}
      <h2 className="mb-2 mt-8 text-lg font-semibold">{t('Daily limit')}</h2>
      <p className="mb-3 text-sm text-muted">{t('Get a reminder when you pass this much watching in a day.')}</p>
      <select className="input w-auto" value={watchLimitMinutes} onChange={(e) => set({ watchLimitMinutes: Number(e.target.value) })}>
        <option value={0}>{t('No limit')}</option>
        {[15, 30, 45, 60, 90, 120, 180, 240].map((m) => (
          <option key={m} value={m}>
            {minutes(m * 60)}
          </option>
        ))}
      </select>
    </div>
  );
}
