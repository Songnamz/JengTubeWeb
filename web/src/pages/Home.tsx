import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { usePaged, useDocumentTitle } from '../lib/hooks';
import { useChannels, useFeedFilter, useLibrary, useSettings } from '../lib/store';
import { GridSkeleton, ItemGrid } from '../components/Cards';
import { ErrorState, LoadMore } from '../components/ui';
import { useT } from '../lib/i18n';
import { Icon } from '../components/Icons';

const CATEGORIES = [
  ['for_you', 'For you'],
  ['music', 'Music'],
  ['gaming', 'Gaming'],
  ['news', 'News'],
  ['movies', 'Movies'],
  ['live', 'Live'],
  ['podcasts', 'Podcasts'],
] as const;

function ForYou() {
  const t = useT();
  const lang = useSettings((s) => s.language);
  const filter = useFeedFilter({ recommendations: true });
  const [round, setRound] = useState(0);
  const q = useQuery({
    queryKey: ['foryou', lang, round],
    staleTime: 30 * 60 * 1000,
    queryFn: () => {
      const history = useLibrary.getState().history;
      const ids = [...new Set(history.map((h) => h.videoId))];
      // A couple of the latest plus a few random ones from further back, so each refresh differs.
      const seeds = [...ids.slice(0, 3), ...ids.slice(3, 60).sort(() => Math.random() - 0.5).slice(0, 4)];
      const channels = useChannels.getState().followed.map((c) => c.id);
      return api.forYou(seeds, channels, ids.slice(0, 30));
    },
  });
  if (q.isLoading) return <GridSkeleton />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const items = filter(q.data?.items ?? []);
  const empty = useLibrary.getState().history.length === 0 && useChannels.getState().followed.length === 0;
  return (
    <>
      {empty && (
        <div className="mb-6 flex items-center gap-3 rounded-xl bg-raised p-4 text-sm">
          <Icon name="info" className="size-5 shrink-0 text-muted" />
          {t('Watch a few videos or follow channels and this becomes your own feed. Popular videos for now.')}
        </div>
      )}
      <ItemGrid items={items} />
      <div className="flex justify-center py-8">
        <button className="btn" onClick={() => setRound((r) => r + 1)}>
          <Icon name="replay" className="size-5" /> {t('Show different videos')}
        </button>
      </div>
    </>
  );
}

function Category({ id }: { id: string }) {
  const filter = useFeedFilter({ recommendations: true });
  const q = usePaged(['home', id], () => api.home(id), api.more);
  if (q.isLoading) return <GridSkeleton />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return (
    <>
      <ItemGrid items={filter(q.items)} />
      <LoadMore onMore={() => q.fetchNextPage()} loading={q.isFetchingNextPage} hasMore={q.hasNextPage} />
    </>
  );
}

export default function Home() {
  const t = useT();
  useDocumentTitle();
  const [cat, setCat] = useState<string>(() => sessionStorage.getItem('jt-home-cat') || 'for_you');
  const pick = (c: string) => {
    setCat(c);
    sessionStorage.setItem('jt-home-cat', c);
  };
  return (
    <div>
      <div className="sticky top-14 z-20 -mx-3 mb-4 flex gap-3 overflow-x-auto bg-glass px-3 py-3 backdrop-blur scrollbar-none md:-mx-6 md:px-6">
        {CATEGORIES.map(([id, label]) => (
          <button key={id} className={`chip ${cat === id ? 'chip-active' : ''}`} onClick={() => pick(id)}>
            {t(label)}
          </button>
        ))}
      </div>
      {cat === 'for_you' ? <ForYou /> : <Category key={cat} id={cat} />}
    </div>
  );
}
