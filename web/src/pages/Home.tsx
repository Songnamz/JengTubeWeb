import { useState } from 'react';
import { api } from '../lib/api';
import { usePaged, useDocumentTitle } from '../lib/hooks';
import { useFeedFilter } from '../lib/store';
import { GridSkeleton, ItemGrid } from '../components/Cards';
import { ErrorState, LoadMore } from '../components/ui';
import { useT } from '../lib/i18n';

const CATEGORIES = [
  ['popular', 'Popular'],
  ['music', 'Music'],
  ['gaming', 'Gaming'],
  ['news', 'News'],
  ['movies', 'Movies'],
  ['live', 'Live'],
  ['podcasts', 'Podcasts'],
] as const;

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
  const [cat, setCat] = useState<string>(() => CATEGORIES.some(([id]) => id === sessionStorage.getItem('jt-home-cat')) ? sessionStorage.getItem('jt-home-cat')! : 'popular');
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
      <Category key={cat} id={cat} />
      <footer className="mt-10 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted md:hidden">
        <a href="/about.html" className="hover:underline">{t('About')}</a>
        <a href="/privacy.html" className="hover:underline">{t('Privacy')}</a>
        <a href="/terms.html" className="hover:underline">{t('Terms')}</a>
        <span className="w-full text-center">{t('Not affiliated with YouTube or Google.')}</span>
      </footer>
    </div>
  );
}
