import { useRef, useState, type ReactNode } from 'react';
import { SPONSOR_CATEGORIES, useChannels, useLibrary, useSettings, toast, type Quality } from '../lib/store';
import { SEGMENT_COLORS, SEGMENT_NAMES } from '../lib/sponsorblock';
import { backupFileName, exportBackup, importTakeout, restoreBackup } from '../lib/backup';
import { clearErrors, readErrors } from '../lib/errors';
import { useDocumentTitle } from '../lib/hooks';
import { Avatar, Modal, Toggle } from '../components/ui';
import { Icon } from '../components/Icons';
import { useT } from '../lib/i18n';
import { SignInCard } from './Library';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-raised p-5">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      <div className="divide-y divide-[var(--line)]">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{label}</div>
        {hint && <div className="text-xs text-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex overflow-hidden rounded-full bg-raised-2 p-0.5">
      {options.map(([v, l]) => (
        <button key={v} className={`rounded-full px-3 py-1 text-sm ${value === v ? 'bg-[var(--fg)] text-[var(--bg)]' : ''}`} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

export default function Settings() {
  const t = useT();
  useDocumentTitle(t('Settings'));
  const s = useSettings();
  const ch = useChannels();
  const lib = useLibrary();
  const [word, setWord] = useState('');
  const [errors, setErrors] = useState(false);
  const restoreRef = useRef<HTMLInputElement>(null);
  const takeoutRef = useRef<HTMLInputElement>(null);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 pt-4">
      <h1 className="text-3xl font-bold">{t('Settings')}</h1>
      <SignInCard />

      <Section title={t('General')}>
        <Row label={t('Language')}>
          <Segmented value={s.language} options={[['en', 'English'], ['th', 'ไทย']]} onChange={(language) => s.set({ language })} />
        </Row>
        <Row label={t('Appearance')}>
          <Segmented value={s.theme} options={[['system', t('System')], ['dark', t('Dark')], ['light', t('Light')]]} onChange={(theme) => s.set({ theme })} />
        </Row>
      </Section>

      <Section title={t('Playback')}>
        <Row label={t('Default quality')} hint={t('Auto picks the best for your connection.')}>
          <select className="input w-auto" value={s.quality} onChange={(e) => s.set({ quality: e.target.value as Quality })}>
            <option value="auto">{t('Auto')}</option>
            {['2160', '1440', '1080', '720', '480', '360', '240', '144'].map((q) => (
              <option key={q} value={q}>
                {q}p
              </option>
            ))}
          </select>
        </Row>
        <Toggle label={t('Autoplay next video')} checked={s.autoplay} onChange={(autoplay) => s.set({ autoplay })} />
        <Row label={t('Player')} hint={t("JengTube's player has no ads and plays through this server. YouTube's player is embedded from YouTube and may show ads.")}>
          <Segmented value={s.playerMode} options={[['jengtube', 'JengTube'], ['youtube', 'YouTube']]} onChange={(playerMode) => s.set({ playerMode })} />
        </Row>
        <Toggle label={t('Keep Shorts out of lists')} hint={t('Shorts still show in a channel’s Shorts tab.')} checked={s.hideShorts} onChange={(hideShorts) => s.set({ hideShorts })} />
      </Section>

      <Section title="SponsorBlock">
        <Toggle label={t('Skip segments automatically')} hint={t('Parts marked by the SponsorBlock community, with Undo.')} checked={s.sponsorBlock} onChange={(sponsorBlock) => s.set({ sponsorBlock })} />
        {s.sponsorBlock && (
          <div className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-2">
            {SPONSOR_CATEGORIES.map((c) => (
              <label key={c} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-raised-2">
                <input
                  type="checkbox"
                  className="size-4 accent-[var(--color-brand)]"
                  checked={s.sponsorSkip.includes(c)}
                  onChange={(e) => s.set({ sponsorSkip: e.target.checked ? [...s.sponsorSkip, c] : s.sponsorSkip.filter((x) => x !== c) })}
                />
                <span className="size-3 rounded-sm" style={{ background: SEGMENT_COLORS[c] }} />
                <span className="text-sm">{t(SEGMENT_NAMES[c])}</span>
              </label>
            ))}
          </div>
        )}
      </Section>

      <Section title={t('Hidden words')}>
        <p className="py-2 text-xs text-muted">{t('Any video with one of these words in its title disappears from Home, Search, Subscriptions and Up next. Good for spoilers.')}</p>
        <form
          className="flex gap-2 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            ch.addKeyword(word);
            setWord('');
          }}
        >
          <input className="input" placeholder={t('Add a word')} value={word} onChange={(e) => setWord(e.target.value)} />
          <button className="btn btn-primary" disabled={!word.trim()}>
            {t('Add')}
          </button>
        </form>
        {ch.keywords.length > 0 && (
          <div className="flex flex-wrap gap-2 py-3">
            {ch.keywords.map((k) => (
              <span key={k} className="flex items-center gap-1 rounded-full bg-raised-2 py-1 pl-3 pr-1 text-sm">
                {k}
                <button className="rounded-full p-0.5 hover:bg-[var(--bg)]" onClick={() => ch.removeKeyword(k)} aria-label={t('Remove')}>
                  <Icon name="close" className="size-4" />
                </button>
              </span>
            ))}
          </div>
        )}
      </Section>

      <Section title={t('Blocked channels')}>
        {ch.blocked.length === 0 && ch.notRecommended.length === 0 && <p className="py-3 text-sm text-muted">{t('None. Block a channel from any video’s menu.')}</p>}
        {ch.blocked.map((c) => (
          <div key={c.id} className="flex items-center gap-3 py-2">
            <Avatar src={c.avatar} name={c.name} className="size-8" />
            <span className="flex-1 truncate text-sm">{c.name}</span>
            <button className="btn h-8 text-xs" onClick={() => ch.unblock(c.id)}>
              {t('Unblock')}
            </button>
          </div>
        ))}
        {ch.notRecommended.map((c) => (
          <div key={c.id} className="flex items-center gap-3 py-2">
            <Avatar src={c.avatar} name={c.name} className="size-8" />
            <span className="flex-1 truncate text-sm">
              {c.name} <span className="text-xs text-muted">({t('not recommended')})</span>
            </span>
            <button className="btn h-8 text-xs" onClick={() => ch.undoDontRecommend(c.id)}>
              {t('Undo')}
            </button>
          </div>
        ))}
        {ch.hiddenVideos.length > 0 && (
          <Row label={t('%@ hidden videos', ch.hiddenVideos.length)}>
            <button className="btn h-8 text-xs" onClick={() => useChannels.setState({ hiddenVideos: [] })}>
              {t('Show them again')}
            </button>
          </Row>
        )}
      </Section>

      <Section title={t('History and data')}>
        <Toggle label={t('Pause watch and search history')} checked={lib.paused} onChange={lib.setPaused} />
        <Row label={t('Search history')} hint={t('%@ searches', lib.searches.length)}>
          <button className="btn" onClick={() => lib.clearSearches()}>
            {t('Clear')}
          </button>
        </Row>
        <Row label={t('Watch history')} hint={t('%@ videos', lib.history.length)}>
          <button className="btn" onClick={() => confirm(t('Clear all watch history in this browser?')) && lib.clearHistory()}>
            {t('Clear')}
          </button>
        </Row>
        <Row label={t('Back up')} hint={t('Settings, history, searches, followed channels, groups, hidden items and watch time in one file. Works with the Android and iPhone apps.')}>
          <button
            className="btn"
            onClick={() => {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(exportBackup());
              a.download = backupFileName();
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 5000);
            }}
          >
            <Icon name="download" className="size-5" /> {t('Back up')}
          </button>
        </Row>
        <Row label={t('Restore')} hint={t('Adds what is in the file. Nothing here is deleted.')}>
          <button className="btn" onClick={() => restoreRef.current?.click()}>
            <Icon name="upload" className="size-5" /> {t('Restore')}
          </button>
          <input
            ref={restoreRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                toast(await restoreBackup(f), undefined, 6000);
              } catch (err: any) {
                toast(err.message);
              }
              e.target.value = '';
            }}
          />
        </Row>
        <Row label={t('Import subscriptions')} hint={t('subscriptions.csv from takeout.google.com (YouTube > subscriptions).')}>
          <button className="btn" onClick={() => takeoutRef.current?.click()}>
            <Icon name="upload" className="size-5" /> {t('Import')}
          </button>
          <input
            ref={takeoutRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              toast(t('%@ channels added', await importTakeout(f)));
              e.target.value = '';
            }}
          />
        </Row>
      </Section>

      <Section title={t('Troubleshooting')}>
        <Row label={t('Error log')} hint={t('Problems are kept in this browser only. Copy one to report it.')}>
          <button className="btn" onClick={() => setErrors(true)}>
            <Icon name="bug" className="size-5" /> {t('Open')}
          </button>
        </Row>
      </Section>

      <div className="flex flex-wrap justify-center gap-4 py-4 text-sm text-muted">
        <a href="/about.html" className="hover:underline">
          {t('About')}
        </a>
        <a href="/privacy.html" className="hover:underline">
          {t('Privacy Policy')}
        </a>
        <a href="/terms.html" className="hover:underline">
          {t('Terms of Service')}
        </a>
        <a href="https://github.com/Songnamz/JengTubeWeb" className="hover:underline" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </div>

      <Modal open={errors} onClose={() => setErrors(false)} title={t('Error log')} wide>
        <ErrorLog />
      </Modal>
    </div>
  );
}

function ErrorLog() {
  const t = useT();
  const [list, setList] = useState(readErrors());
  if (!list.length) return <p className="text-sm text-muted">{t('No errors.')}</p>;
  return (
    <>
      <button
        className="btn mb-3"
        onClick={() => {
          clearErrors();
          setList([]);
        }}
      >
        {t('Clear')}
      </button>
      <div className="flex flex-col gap-2">
        {list.map((e, i) => (
          <button
            key={i}
            className="rounded-lg bg-raised-2 p-3 text-left text-xs"
            onClick={() => {
              navigator.clipboard?.writeText(`${new Date(e.at).toISOString()} [${e.stage}] ${e.message} (${e.url})`);
              toast(t('Copied'));
            }}
          >
            <div className="text-muted">
              {new Date(e.at).toLocaleString()} · {e.stage}
            </div>
            <div className="mt-1 break-all font-mono">{e.message}</div>
          </button>
        ))}
      </div>
    </>
  );
}
