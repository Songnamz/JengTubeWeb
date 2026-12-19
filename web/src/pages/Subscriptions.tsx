import { useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useChannels, useFeedFilter, toast } from '../lib/store';
import { useGoogle, youtube } from '../lib/google';
import { importTakeout } from '../lib/backup';
import { useDocumentTitle } from '../lib/hooks';
import { Avatar, Empty, ErrorState, Modal } from '../components/ui';
import { GridSkeleton, ItemGrid } from '../components/Cards';
import { Icon } from '../components/Icons';
import { useT } from '../lib/i18n';
import { channelUrl } from '../lib/format';
import { GroupPicker } from './Channel';

export default function Subscriptions() {
  const t = useT();
  useDocumentTitle(t('Subscriptions'));
  const [params, setParams] = useSearchParams();
  const { followed, groups } = useChannels();
  const [group, setGroup] = useState<string>('all');
  const manage = params.get('manage') === '1';
  const filter = useFeedFilter();
  const account = useGoogle((s) => s.account);
  const fileRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [limit, setLimit] = useState(60);

  const ids = useMemo(() => {
    const g = groups.find((x) => x.id === group);
    return (g ? g.channels : followed).map((c) => c.id);
  }, [group, groups, followed]);

  const feed = useQuery({
    queryKey: ['feed', ids.slice().sort().join(',')],
    queryFn: () => api.feed(ids),
    enabled: ids.length > 0,
    staleTime: 10 * 60 * 1000,
  });

  const avatars = useMemo(() => new Map(followed.map((c) => [c.id, c.avatar])), [followed]);
  const items = useMemo(() => filter((feed.data?.items ?? []).map((v) => ({ ...v, channelAvatar: v.channelAvatar ?? avatars.get(v.channelId ?? '') }))), [feed.data, filter, avatars]);

  const importGoogle = async () => {
    setImporting(true);
    try {
      const list = await youtube.subscriptions();
      const n = useChannels.getState().followMany(list);
      toast(t('%@ channels added', n));
    } catch (e: any) {
      toast(e.message);
    } finally {
      setImporting(false);
    }
  };

  const importBar = (
    <div className="flex flex-wrap gap-2">
      {account ? (
        <button className="btn" onClick={importGoogle} disabled={importing}>
          <Icon name="google" className="size-5" /> {importing ? t('Importing…') : t('Add my YouTube subscriptions')}
        </button>
      ) : (
        <button className="btn" onClick={() => useGoogle.getState().signIn().catch((e) => toast(e.message))} disabled={!useGoogle.getState().clientId}>
          <Icon name="google" className="size-5" /> {t('Sign in to add your YouTube subscriptions')}
        </button>
      )}
      <button className="btn" onClick={() => fileRef.current?.click()}>
        <Icon name="upload" className="size-5" /> {t('Import from Google Takeout')}
      </button>
      <input
        ref={fileRef}
        type="file"
        accept=".csv,text/csv"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const n = await importTakeout(f);
          toast(t('%@ channels added', n));
          e.target.value = '';
        }}
      />
    </div>
  );

  if (!followed.length)
    return (
      <Empty icon="subs" title={t("You don't follow any channels yet")}>
        <p className="mb-4">{t('Follow channels to see their new videos here. No Google account needed: following stays in this browser.')}</p>
        <div className="flex justify-center">{importBar}</div>
      </Empty>
    );

  return (
    <div className="mx-auto max-w-[1800px]">
      <div className="sticky top-14 z-20 -mx-3 flex items-center gap-3 overflow-x-auto bg-glass px-3 py-3 backdrop-blur scrollbar-none md:-mx-6 md:px-6">
        <button className={`chip ${group === 'all' ? 'chip-active' : ''}`} onClick={() => setGroup('all')}>
          {t('All')}
        </button>
        {groups.map((g) => (
          <button key={g.id} className={`chip ${group === g.id ? 'chip-active' : ''}`} onClick={() => setGroup(g.id)}>
            {g.name}
          </button>
        ))}
        <div className="flex-1" />
        <button className="chip flex items-center gap-1.5" onClick={() => setParams({ manage: '1' })}>
          <Icon name="edit" className="size-4" /> {t('Manage')}
        </button>
      </div>

      <div className="mb-5 flex gap-4 overflow-x-auto pb-2 scrollbar-none">
        {(groups.find((g) => g.id === group)?.channels ?? followed).slice(0, 40).map((c) => (
          <Link key={c.id} to={channelUrl(c.id)} className="flex w-16 shrink-0 flex-col items-center gap-1">
            <Avatar src={c.avatar} name={c.name} className="size-14" />
            <span className="w-full truncate text-center text-xs text-muted">{c.name}</span>
          </Link>
        ))}
      </div>

      {ids.length === 0 ? (
        <Empty icon="group" title={t('This group is empty')}>
          {t('Open a channel and tap "Add to group".')}
        </Empty>
      ) : feed.isLoading ? (
        <GridSkeleton />
      ) : feed.error ? (
        <ErrorState error={feed.error} retry={() => feed.refetch()} />
      ) : (
        <>
          <ItemGrid items={items.slice(0, limit)} />
          {items.length > limit && (
            <div className="flex justify-center py-8">
              <button className="btn" onClick={() => setLimit((l) => l + 60)}>
                {t('Show more')}
              </button>
            </div>
          )}
        </>
      )}

      <Manage open={manage} onClose={() => setParams({})} importBar={importBar} />
    </div>
  );
}

function Manage({ open, onClose, importBar }: { open: boolean; onClose: () => void; importBar: React.ReactNode }) {
  const t = useT();
  const { followed, groups, unfollow, renameGroup, removeGroup } = useChannels();
  const [q, setQ] = useState('');
  const [picker, setPicker] = useState<{ id: string; name: string; avatar?: string } | null>(null);
  const list = followed.filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal open={open} onClose={onClose} title={t('Channels you follow')} wide>
      <div className="mb-4">{importBar}</div>
      {groups.length > 0 && (
        <div className="mb-4">
          <div className="mb-2 text-sm font-semibold">{t('Groups')}</div>
          <div className="flex flex-col gap-1">
            {groups.map((g) => (
              <div key={g.id} className="flex items-center gap-2">
                <input className="input h-9" defaultValue={g.name} onBlur={(e) => e.target.value.trim() && renameGroup(g.id, e.target.value.trim())} />
                <span className="w-16 shrink-0 text-xs text-muted">{t('%@ channels', g.channels.length)}</span>
                <button className="icon-btn size-9" onClick={() => removeGroup(g.id)} aria-label={t('Delete')}>
                  <Icon name="delete" className="size-5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      <input className="input mb-2" placeholder={t('Search channels')} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="text-xs text-muted">{t('%@ channels', followed.length)}</div>
      <div className="mt-2 flex flex-col">
        {list.map((c) => (
          <div key={c.id} className="flex items-center gap-3 py-1.5">
            <Avatar src={c.avatar} name={c.name} className="size-8" />
            <Link to={channelUrl(c.id)} onClick={onClose} className="min-w-0 flex-1 truncate text-sm hover:underline">
              {c.name}
            </Link>
            <button className="icon-btn size-9" onClick={() => setPicker(c)} aria-label={t('Add to group')}>
              <Icon name="group" className="size-5" />
            </button>
            <button className="btn h-8 text-xs" onClick={() => unfollow(c.id)}>
              {t('Unfollow')}
            </button>
          </div>
        ))}
      </div>
      {picker && <GroupPicker channel={picker} onClose={() => setPicker(null)} />}
    </Modal>
  );
}
