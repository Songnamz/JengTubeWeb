import { useSearchParams, useNavigate, Link } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { PlaylistInfo, VideoItem } from '../lib/types';
import { useSettings, useFeedFilter } from '../lib/store';
import { useDocumentTitle } from '../lib/hooks';
import { ErrorState, LoadMore, Spinner, Center } from '../components/ui';
import { VideoRow } from '../components/Cards';
import { Icon } from '../components/Icons';
import { useT } from '../lib/i18n';
import { channelUrl, watchUrl } from '../lib/format';
import { usePlayer } from '../player/state';

export default function Playlist() {
  const t = useT();
  const [params] = useSearchParams();
  const id = params.get('list') ?? '';
  const lang = useSettings((s) => s.language);
  const navigate = useNavigate();
  const filter = useFeedFilter();
  const q = useInfiniteQuery({
    queryKey: ['playlist-page', id, lang],
    queryFn: async ({ pageParam }) => (pageParam ? api.morePlaylist(pageParam) : api.playlist(id)),
    initialPageParam: '',
    getNextPageParam: (last) => last.next || undefined,
  });
  const info = q.data?.pages[0] as PlaylistInfo | undefined;
  useDocumentTitle(info?.title);
  if (q.isLoading)
    return (
      <Center>
        <Spinner />
      </Center>
    );
  if (q.error || !info) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const items = filter(q.data!.pages.flatMap((p) => p.items as VideoItem[]));

  const play = (shuffle = false) => {
    if (!items.length) return;
    const i = shuffle ? Math.floor(Math.random() * items.length) : 0;
    usePlayer.getState().setShuffle(shuffle);
    usePlayer.getState().load({ id: items[i].id, title: items[i].title, channelName: items[i].channelName }, { queue: items, index: i, source: { kind: 'playlist', id, title: info.title } });
    navigate(watchUrl(items[i].id, { list: id }));
  };

  return (
    <div className="mx-auto flex max-w-[1400px] flex-col gap-6 pt-4 lg:flex-row">
      <div className="shrink-0 overflow-hidden rounded-2xl bg-gradient-to-b from-raised-2 to-raised p-5 lg:sticky lg:top-20 lg:h-[calc(100vh-100px)] lg:w-[360px]">
        {info.thumbnail && <img src={info.thumbnail} alt="" className="aspect-video w-full rounded-xl object-cover" />}
        <h1 className="mt-4 text-2xl font-bold">{info.title}</h1>
        {info.channelName &&
          (info.channelId ? (
            <Link to={channelUrl(info.channelId)} className="mt-2 block font-semibold hover:underline">
              {info.channelName}
            </Link>
          ) : (
            <div className="mt-2 font-semibold">{info.channelName}</div>
          ))}
        <div className="mt-1 text-sm text-muted">{[info.count && t('%@ videos', info.count.replace(/\D/g, '') || info.count), info.views, info.updated].filter(Boolean).join(' • ')}</div>
        <div className="mt-4 flex gap-2">
          <button className="btn btn-primary flex-1" onClick={() => play(false)}>
            <Icon name="play" className="size-5" /> {t('Play all')}
          </button>
          <button className="btn flex-1" onClick={() => play(true)}>
            <Icon name="shuffle" className="size-5" /> {t('Shuffle')}
          </button>
        </div>
        {info.description && <p className="mt-4 line-clamp-6 whitespace-pre-line text-sm text-muted">{info.description}</p>}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {items.map((v, i) => (
          <VideoRow key={v.id + i} v={v} list={id} index={i} />
        ))}
        <LoadMore onMore={() => q.fetchNextPage()} loading={q.isFetchingNextPage} hasMore={q.hasNextPage} />
      </div>
    </div>
  );
}
