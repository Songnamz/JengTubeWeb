import { useState } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { ChannelTab, Post } from '../lib/types';
import { useFeedFilter, useSettings, toast } from '../lib/store';
import { usePaged, useDocumentTitle } from '../lib/hooks';
import { Avatar, Dropdown, ErrorState, LoadMore, Modal, RichText, Spinner, Center } from '../components/ui';
import { GridSkeleton, ItemGrid, VideoRow } from '../components/Cards';
import { Icon } from '../components/Icons';
import { useT } from '../lib/i18n';

const TAB_LABELS: Record<ChannelTab, string> = {
  home: 'Home',
  videos: 'Videos',
  shorts: 'Shorts',
  live: 'Live',
  releases: 'Releases',
  podcasts: 'Podcasts',
  playlists: 'Playlists',
  posts: 'Posts',
};

export default function Channel() {
  const t = useT();
  const id = decodeURIComponent(useParams().id ?? '');
  const lang = useSettings((s) => s.language);
  const info = useQuery({ queryKey: ['channel', id, lang], queryFn: () => api.channel(id), staleTime: 20 * 60 * 1000 });
  const [tab, setTab] = useState<ChannelTab>('videos');
  const [about, setAbout] = useState(false);
  const ch = info.data;
  useDocumentTitle(ch?.name);

  if (info.isLoading)
    return (
      <Center>
        <Spinner />
      </Center>
    );
  if (info.error || !ch) return <ErrorState error={info.error} retry={() => info.refetch()} />;
  const tabs = ch.tabs.filter((x) => x !== 'home' || ch.tabs.length > 1);
  const current = tabs.includes(tab) ? tab : tabs.includes('videos') ? 'videos' : tabs[0];

  return (
    <div className="mx-auto max-w-[1400px]">
      {ch.banner && <img src={ch.banner} alt="" className="mt-2 aspect-[6/1] w-full rounded-xl object-cover" />}
      <div className="flex flex-col gap-4 py-5 sm:flex-row sm:items-center sm:gap-6">
        <Avatar src={ch.avatar} name={ch.name} className="size-20 sm:size-36" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold sm:text-4xl">{ch.name}</h1>
          <div className="mt-1 text-sm text-muted">{[ch.handle, ch.subscribers, ch.videoCount].filter(Boolean).join(' • ')}</div>
          {ch.description && (
            <button className="mt-1 line-clamp-1 max-w-2xl text-left text-sm text-muted" onClick={() => setAbout(true)}>
              {ch.description} <span className="font-semibold text-[var(--fg)]">{t('…more')}</span>
            </button>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Dropdown
              button={(open) => (
                <button className="icon-btn size-9 bg-raised" onClick={open} aria-label={t('More actions')}>
                  <Icon name="more" className="size-5" />
                </button>
              )}
            >
              {(close) => (
                <>
                  <button
                    className="menu-item"
                    onClick={() => {
                      navigator.clipboard?.writeText(`https://www.youtube.com/channel/${ch.id}`);
                      toast(t('Link copied'));
                      close();
                    }}
                  >
                    <Icon name="link" className="size-5" /> {t('Copy link')}
                  </button>
                </>
              )}
            </Dropdown>
          </div>
        </div>
      </div>
      <div className="sticky top-14 z-20 -mx-3 flex gap-1 overflow-x-auto border-b border-line bg-glass px-3 backdrop-blur scrollbar-none md:-mx-6 md:px-6">
        {tabs.map((x) => (
          <button key={x} className={`shrink-0 border-b-2 px-4 py-3 text-sm font-medium ${current === x ? 'border-[var(--fg)]' : 'border-transparent text-muted hover:text-[var(--fg)]'}`} onClick={() => setTab(x)}>
            {t(TAB_LABELS[x])}
          </button>
        ))}
      </div>
      <div className="pt-5">{current === 'posts' ? <Posts id={ch.id} /> : <TabList key={current} id={ch.id} tab={current} />}</div>
      <Modal open={about} onClose={() => setAbout(false)} title={t('About')}>
        <RichText text={ch.description ?? ''} className="text-sm" />
      </Modal>
    </div>
  );
}

function TabList({ id, tab }: { id: string; tab: ChannelTab }) {
  const t = useT();
  const [sort, setSort] = useState('');
  const filter = useFeedFilter();
  const q = usePaged(['chtab', id, tab, sort], () => api.channelTab(id, tab, sort || undefined), api.more);
  const sortable = tab === 'videos' || tab === 'shorts' || tab === 'live';
  const items = tab === 'shorts' ? q.items : filter(q.items);
  return (
    <>
      {sortable && (
        <div className="mb-5 flex gap-2">
          {[
            ['', 'Latest'],
            ['popular', 'Popular'],
            ['oldest', 'Oldest'],
          ].map(([v, l]) => (
            <button key={v} className={`chip ${sort === v ? 'chip-active' : ''}`} onClick={() => setSort(v)}>
              {t(l)}
            </button>
          ))}
        </div>
      )}
      {q.isLoading ? (
        <GridSkeleton />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <Center>
          <p className="text-muted">{t('Nothing here')}</p>
        </Center>
      ) : tab === 'shorts' ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {items.map((v) =>
            v.type === 'video' ? (
              <a key={v.id} href={`/watch?v=${v.id}`} className="group">
                <div className="aspect-[9/16] overflow-hidden rounded-xl bg-raised">
                  <img src={v.thumbnail} alt="" loading="lazy" className="size-full object-cover transition-transform group-hover:scale-[1.03]" />
                </div>
                <div className="mt-2 line-clamp-2 text-sm font-medium">{v.title}</div>
                {v.views && <div className="text-xs text-muted">{v.views}</div>}
              </a>
            ) : null,
          )}
        </div>
      ) : (
        <ItemGrid items={items} />
      )}
      <LoadMore onMore={() => q.fetchNextPage()} loading={q.isFetchingNextPage} hasMore={q.hasNextPage} />
    </>
  );
}

function Posts({ id }: { id: string }) {
  const t = useT();
  const lang = useSettings((s) => s.language);
  const first = useQuery({ queryKey: ['posts', id, lang], queryFn: () => api.channelTab(id, 'posts') });
  const [more, setMore] = useState<{ posts: Post[]; next?: string }>({ posts: [] });
  const [loading, setLoading] = useState(false);
  if (first.isLoading) return <Spinner className="mx-auto" />;
  if (first.error) return <ErrorState error={first.error} />;
  const posts = [...(first.data?.posts ?? []), ...more.posts];
  const next = more.posts.length ? more.next : first.data?.next;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      {posts.length === 0 && <p className="text-center text-muted">{t('Nothing here')}</p>}
      {posts.map((p) => (
        <article key={p.id} className="rounded-xl border border-line p-4">
          <div className="flex items-center gap-3">
            <Avatar src={p.avatar} name={p.author} className="size-10" />
            <div>
              <div className="text-sm font-semibold">{p.author}</div>
              <div className="text-xs text-muted">{p.published}</div>
            </div>
          </div>
          <div className="mt-3 text-sm">
            <RichText text={p.text} />
          </div>
          {p.images.length > 0 && (
            <div className={`mt-3 grid gap-2 ${p.images.length > 1 ? 'grid-cols-2' : ''}`}>
              {p.images.map((src) => (
                <img key={src} src={src} alt="" loading="lazy" className="w-full rounded-lg object-cover" />
              ))}
            </div>
          )}
          {p.video?.type === 'video' && (
            <div className="mt-3">
              <VideoRow v={p.video} />
            </div>
          )}
          {p.likes && (
            <div className="mt-3 flex items-center gap-1 text-xs text-muted">
              <Icon name="like" className="size-4" /> {p.likes}
            </div>
          )}
        </article>
      ))}
      <LoadMore
        hasMore={!!next}
        loading={loading}
        onMore={async () => {
          setLoading(true);
          try {
            const r = await api.morePosts(next!);
            setMore((m) => ({ posts: [...m.posts, ...r.posts], next: r.next }));
          } finally {
            setLoading(false);
          }
        }}
      />
    </div>
  );
}
