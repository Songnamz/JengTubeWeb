import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { Page } from './types';
import { useSettings } from './store';

/** A list that loads more as you scroll. Continuation tokens come from the server. */
export function usePaged<T>(key: unknown[], first: () => Promise<Page<T>>, more: (token: string) => Promise<Page<T>>, enabled = true) {
  const lang = useSettings((s) => s.language);
  const q = useInfiniteQuery({
    queryKey: [...key, lang],
    queryFn: ({ pageParam }) => (pageParam ? more(pageParam as string) : first()),
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.next || undefined,
    enabled,
  });
  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const p of q.data?.pages ?? [])
      for (const it of p.items as any[]) {
        const k = (it.type ?? '') + it.id;
        if (!seen.has(k)) {
          seen.add(k);
          out.push(it);
        }
      }
    return out;
  }, [q.data]);
  return { ...q, items };
}

export function useDocumentTitle(title?: string) {
  if (typeof document !== 'undefined') document.title = title ? `${title} - JengTube` : 'JengTube';
}
