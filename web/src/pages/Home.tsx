import { useState } from 'react';
import { api } from '../lib/api';
import { usePaged, useDocumentTitle } from '../lib/hooks';
import { useFeedFilter } from '../lib/store';
import { GridSkeleton, ItemGrid } from '../components/Cards';
import { ErrorState, LoadMore } from '../components/ui';
import { useT } from '../lib/i18n';

const CATEGORIES = [
  ['thai_music', 'Thai Hits'],
  ['popular', 'Popular'],
  ['music', 'Music'],
  ['gaming', 'Gaming'],
  ['news', 'News'],
  ['movies', 'Movies'],
  ['live', 'Live'],
  ['podcasts', 'Podcasts'],
] as const;

// The chip you picked is kept while you move around the site; a fresh page load starts on Thai Hits.
let lastCategory: string = CATEGORIES[0][0];

function Category({ id }: { id: string }) {
  const filter = useFeedFilter({ recommendations: true });
  const q = usePaged(['home', id], () => api.home(id), api.more);
  if (q.isLoading) return <GridSkeleton />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return (
    <>
      <ItemGrid items={filter(q.items)} list={q.data?.pages[0]?.list} />
      <LoadMore onMore={() => q.fetchNextPage()} loading={q.isFetchingNextPage} hasMore={q.hasNextPage} />
    </>
  );
}

export default function Home() {
  const t = useT();
  useDocumentTitle();
  const [cat, setCat] = useState(lastCategory);
  const pick = (c: string) => {
    setCat(c);
    lastCategory = c;
  };
  return (
    <div>
      <div className="sticky top-14 z-20 -mx-3 mb-4 flex gap-3 overflow-x-auto bg-base px-3 py-3 scrollbar-none md:-mx-6 md:px-6">
        {CATEGORIES.map(([id, label]) => (
          <button key={id} className={`chip ${cat === id ? 'chip-active' : ''}`} onClick={() => pick(id)}>
            {t(label)}
          </button>
        ))}
      </div>
      <Category key={cat} id={cat} />
    </div>
  );
}
