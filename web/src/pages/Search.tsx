import { useSearchParams } from 'react-router';
import { useState } from 'react';
import { api, type SearchFilters } from '../lib/api';
import { usePaged, useDocumentTitle } from '../lib/hooks';
import { useFeedFilter } from '../lib/store';
import { ItemGrid } from '../components/Cards';
import { Empty, ErrorState, LoadMore, Spinner, Center } from '../components/ui';
import { Icon } from '../components/Icons';
import { useT } from '../lib/i18n';

const FILTERS: { key: keyof SearchFilters; label: string; options: [string, string][] }[] = [
  { key: 'type', label: 'Type', options: [['all', 'All'], ['video', 'Videos'], ['channel', 'Channels'], ['playlist', 'Playlists'], ['movie', 'Movies']] },
  { key: 'duration', label: 'Length', options: [['all', 'Any length'], ['short', 'Under 4 minutes'], ['medium', '4–20 minutes'], ['long', 'Over 20 minutes']] },
  { key: 'date', label: 'Upload date', options: [['all', 'Any time'], ['hour', 'Last hour'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['year', 'This year']] },
  { key: 'sort', label: 'Sort by', options: [['relevance', 'Relevance'], ['date', 'Upload date'], ['views', 'View count'], ['rating', 'Rating']] },
  { key: 'features', label: 'Features', options: [['', 'Any'], ['live', 'Live'], ['4k', '4K'], ['hd', 'HD'], ['subtitles', 'Subtitles/CC'], ['creative_commons', 'Creative Commons']] },
];

export default function Search() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  useDocumentTitle(q);
  const [showFilters, setShowFilters] = useState(false);
  const filters: SearchFilters = Object.fromEntries(FILTERS.map((f) => [f.key, params.get(f.key) ?? undefined]));
  const filter = useFeedFilter();
  const list = usePaged(['search', q, filters], () => api.search(q, filters), api.more, !!q);
  const active = FILTERS.filter((f) => filters[f.key] && filters[f.key] !== 'all' && filters[f.key] !== 'relevance').length;
  const set = (key: string, v: string) => {
    const p = new URLSearchParams(params);
    if (!v || v === 'all' || v === 'relevance') p.delete(key);
    else p.set(key, v);
    setParams(p, { replace: true });
  };

  return (
    <div className="mx-auto max-w-6xl pt-3">
      <div className="mb-4 flex items-center gap-2">
        <button className={`btn ${active ? 'btn-primary' : ''}`} onClick={() => setShowFilters((s) => !s)}>
          <Icon name="sort" className="size-5" /> {t('Filters')}
          {active > 0 && ` (${active})`}
        </button>
      </div>
      {showFilters && (
        <div className="mb-6 grid grid-cols-2 gap-6 rounded-xl bg-raised p-4 sm:grid-cols-3 lg:grid-cols-5">
          {FILTERS.map((f) => (
            <div key={f.key}>
              <div className="mb-2 border-b border-line pb-2 text-xs font-semibold uppercase tracking-wide text-muted">{t(f.label)}</div>
              {f.options.map(([v, label]) => {
                const on = (filters[f.key] ?? (f.key === 'sort' ? 'relevance' : f.key === 'features' ? '' : 'all')) === v;
                return (
                  <button key={v} className={`block py-1 text-left text-sm ${on ? 'font-semibold' : 'text-muted hover:text-[var(--fg)]'}`} onClick={() => set(f.key, v)}>
                    {t(label)}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}
      {list.isLoading ? (
        <Center>
          <Spinner />
        </Center>
      ) : list.error ? (
        <ErrorState error={list.error} retry={() => list.refetch()} />
      ) : list.items.length === 0 ? (
        <Empty icon="search" title={t('No results')} />
      ) : (
        <>
          <ItemGrid items={filter(list.items)} rows />
          <LoadMore onMore={() => list.fetchNextPage()} loading={list.isFetchingNextPage} hasMore={list.hasNextPage} />
        </>
      )}
    </div>
  );
}
