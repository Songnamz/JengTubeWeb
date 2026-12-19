import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation, useNavigate, useSearchParams } from 'react-router';
import { Icon } from './Icons';
import { api } from '../lib/api';
import { useSettings, toast } from '../lib/store';
import { useT, tr } from '../lib/i18n';
import { channelUrl, watchUrl } from '../lib/format';

const YT_LINK = /(?:youtube\.com|youtu\.be)\//i;

export async function openLinkOrSearch(q: string, navigate: (to: string) => void) {
  if (YT_LINK.test(q)) {
    try {
      const r = await api.resolve(q.trim());
      if (r.kind === 'video') return navigate(watchUrl(r.id, { list: r.playlistId, t: r.t }));
      if (r.kind === 'channel') return navigate(channelUrl(r.id));
      if (r.kind === 'playlist') return navigate(`/playlist?list=${r.id}`);
    } catch {
      toast(tr("That link couldn't be opened"));
    }
  }
  navigate(`/search?q=${encodeURIComponent(q)}`);
}

function SearchBox({ onDone, autoFocus }: { onDone?: () => void; autoFocus?: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const loc = useLocation();
  const [q, setQ] = useState(loc.pathname === '/search' ? params.get('q') ?? '' : '');
  const [open, setOpen] = useState(false);
  const [sugg, setSugg] = useState<string[]>([]);
  const [sel, setSel] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const [listening, setListening] = useState(false);

  useEffect(() => {
    if (loc.pathname === '/search') setQ(params.get('q') ?? '');
  }, [loc.pathname, params]);

  useEffect(() => {
    const term = q.trim();
    if (!term || YT_LINK.test(term)) {
      setSugg([]);
      return;
    }
    const h = setTimeout(() => api.suggest(term).then(setSugg).catch(() => {}), 150);
    return () => clearTimeout(h);
  }, [q]);

  const options = sugg.slice(0, 10).map((s) => ({ text: s }));

  const go = (term: string) => {
    if (!term.trim()) return;
    setOpen(false);
    input.current?.blur();
    onDone?.();
    openLinkOrSearch(term.trim(), navigate);
  };

  const SR: any = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const voice = () => {
    if (!SR) return;
    const r = new SR();
    r.lang = useSettings.getState().language === 'th' ? 'th-TH' : 'en-US';
    r.interimResults = true;
    r.onresult = (e: any) => {
      const text = [...e.results].map((x: any) => x[0].transcript).join('');
      setQ(text);
      if (e.results[e.results.length - 1].isFinal) go(text);
    };
    r.onend = () => setListening(false);
    r.onerror = () => setListening(false);
    setListening(true);
    r.start();
  };

  return (
    <div className="relative flex w-full items-center gap-2">
      <form
        className="flex h-10 flex-1 items-center overflow-hidden rounded-full border border-line bg-base focus-within:border-brand-2"
        onSubmit={(e) => {
          e.preventDefault();
          go(sel >= 0 && options[sel] ? options[sel].text : q);
        }}
      >
        <input
          ref={input}
          autoFocus={autoFocus}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(-1);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(options.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(-1, s - 1));
            } else if (e.key === 'Escape') {
              setOpen(false);
              input.current?.blur();
            }
          }}
          placeholder={t('Search or paste a YouTube link')}
          className="h-full min-w-0 flex-1 bg-transparent px-4 text-[15px] outline-none"
          enterKeyHint="search"
          aria-label={t('Search')}
        />
        {q && (
          <button type="button" className="icon-btn size-9" onClick={() => (setQ(''), input.current?.focus())} aria-label={t('Clear')}>
            <Icon name="close" className="size-5" />
          </button>
        )}
        <button className="flex h-full w-14 items-center justify-center border-l border-line bg-raised hover:bg-raised-2" aria-label={t('Search')}>
          <Icon name="search" className="size-5" />
        </button>
      </form>
      {SR && (
        <button className={`icon-btn bg-raised ${listening ? 'animate-pulse text-brand' : ''}`} onClick={voice} aria-label={t('Search by voice')}>
          <Icon name="mic" className="size-5" />
        </button>
      )}
      {open && options.length > 0 && (
        <div className="card-menu absolute left-0 right-0 top-12 z-50 sm:right-12">
          {options.map((o, i) => (
            <div key={o.text} className={`flex items-center ${i === sel ? 'bg-raised-2' : ''} hover:bg-raised-2`}>
              <button className="flex flex-1 items-center gap-3 px-4 py-2 text-left text-[15px]" onMouseDown={(e) => e.preventDefault()} onClick={() => go(o.text)}>
                <Icon name="search" className="size-5 text-muted" />
                <span>{o.text}</span>
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Logo() {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-1.5 px-1" aria-label="JengTube">
      <img src="/logo.svg" alt="" className="size-8" />
      <span className="text-xl font-bold tracking-tight">
        Jeng<span className="text-brand">Tube</span>
      </span>
    </Link>
  );
}

function Header({ onMenu }: { onMenu: () => void }) {
  const t = useT();
  const [mobileSearch, setMobileSearch] = useState(false);
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 bg-glass px-2 backdrop-blur md:gap-4 md:px-4">
      {mobileSearch ? (
        <>
          <button className="icon-btn" onClick={() => setMobileSearch(false)} aria-label={t('Back')}>
            <Icon name="back" />
          </button>
          <SearchBox autoFocus onDone={() => setMobileSearch(false)} />
        </>
      ) : (
        <>
          <button className="icon-btn hidden md:inline-flex" onClick={onMenu} aria-label={t('Menu')}>
            <Icon name="menu" />
          </button>
          <Logo />
          <div className="mx-auto hidden w-full max-w-2xl md:block">
            <SearchBox />
          </div>
          <div className="ml-auto flex items-center gap-1 md:ml-0 md:w-10">
            <button className="icon-btn md:hidden" onClick={() => setMobileSearch(true)} aria-label={t('Search')}>
              <Icon name="search" />
            </button>
          </div>
        </>
      )}
    </header>
  );
}

function SideLink({ to, icon, label, compact }: { to: string; icon: string; label: string; compact?: boolean }) {
  return (
    <NavLink
      to={to}
      end={to === '/'}
      className={({ isActive }) =>
        compact
          ? `flex flex-col items-center gap-1 rounded-lg py-4 text-[10px] hover:bg-raised ${isActive ? 'font-semibold' : ''}`
          : `flex items-center gap-5 rounded-lg px-3 py-2 text-sm hover:bg-raised ${isActive ? 'bg-raised font-semibold' : ''}`
      }
    >
      <Icon name={icon} className="size-6" />
      <span className="truncate">{label}</span>
    </NavLink>
  );
}

function Sidebar({ open }: { open: boolean }) {
  const t = useT();
  if (!open)
    return (
      <nav className="sticky top-14 hidden h-[calc(100vh-56px)] w-[72px] shrink-0 flex-col gap-1 px-1 md:flex">
        <SideLink compact to="/" icon="home" label={t('Home')} />
      </nav>
    );
  return (
    <nav className="sticky top-14 hidden h-[calc(100vh-56px)] w-60 shrink-0 flex-col overflow-y-auto px-3 pb-6 scrollbar-none hover:[scrollbar-width:thin] md:flex">
      <SideLink to="/" icon="home" label={t('Home')} />
      <div className="mt-4 border-t border-line px-3 pt-4 text-xs leading-5 text-muted">
        <a href="/about.html" className="mr-2 hover:underline">
          {t('About')}
        </a>
        <a href="/privacy.html" className="mr-2 hover:underline">
          {t('Privacy')}
        </a>
        <a href="/terms.html" className="hover:underline">
          {t('Terms')}
        </a>
        <p className="mt-2">{t('Not affiliated with YouTube or Google.')}</p>
      </div>
    </nav>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const watch = loc.pathname === '/watch';
  const [side, setSide] = useState(() => window.innerWidth >= 1280);
  return (
    <div className="min-h-screen">
      <Header onMenu={() => setSide((s) => !s)} />
      <div className="flex">
        {!watch && <Sidebar open={side} />}
        <main className={`min-w-0 flex-1 pb-[calc(96px+env(safe-area-inset-bottom))] md:pb-24 ${watch ? '' : 'px-3 md:px-6'}`}>{children}</main>
      </div>
    </div>
  );
}
