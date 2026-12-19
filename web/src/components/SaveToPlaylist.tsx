import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal, Spinner } from './ui';
import { Icon } from './Icons';
import { youtube } from '../lib/google';
import { toast } from '../lib/store';
import { useT } from '../lib/i18n';

export function SaveToPlaylist({ videoId, onClose }: { videoId: string; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['g-playlists'], queryFn: youtube.playlists });
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const add = async (id: string, title: string) => {
    setBusy(true);
    try {
      await youtube.addToPlaylist(id, videoId);
      toast(t('Saved to %@', title));
      onClose();
    } catch (e: any) {
      toast(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={t('Save to playlist')}>
      {q.isLoading && <Spinner className="mx-auto" />}
      {q.error && <p className="text-sm text-muted">{(q.error as Error).message}</p>}
      <div className="-mx-2 flex flex-col">
        {q.data?.map((p) => (
          <button key={p.id} disabled={busy} className="flex items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-raised-2" onClick={() => add(p.id, p.title)}>
            <Icon name="playlist" className="size-5 text-muted" />
            <span className="flex-1 truncate">{p.title}</span>
            <span className="text-xs text-muted">{p.count}</span>
          </button>
        ))}
      </div>
      <form
        className="mt-4 flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          try {
            const id = await youtube.createPlaylist(name.trim());
            qc.invalidateQueries({ queryKey: ['g-playlists'] });
            await add(id, name.trim());
          } catch (err: any) {
            toast(err.message);
            setBusy(false);
          }
        }}
      >
        <input className="input" placeholder={t('New playlist')} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary" disabled={busy || !name.trim()}>
          {t('Create')}
        </button>
      </form>
    </Modal>
  );
}
