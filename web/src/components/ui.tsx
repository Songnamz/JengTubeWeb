import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icons';
import { useToasts } from '../lib/store';
import { tr, useT } from '../lib/i18n';

export function Spinner({ className = '' }: { className?: string }) {
  return <div className={`size-8 animate-spin rounded-full border-[3px] border-[var(--bg-3)] border-t-brand ${className}`} />;
}

export function Center({ children }: { children: ReactNode }) {
  return <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 p-8 text-center">{children}</div>;
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useT();
  return (
    <Center>
      <Icon name="info" className="size-10 text-muted" />
      <p className="max-w-md text-muted">{(error as any)?.message || t('Something went wrong')}</p>
      {retry && (
        <button className="btn" onClick={retry}>
          {t('Try again')}
        </button>
      )}
    </Center>
  );
}

export function Empty({ icon = 'info', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <Center>
      <Icon name={icon} className="size-12 text-muted" />
      <p className="text-lg font-medium">{title}</p>
      {children && <div className="max-w-md text-sm text-muted">{children}</div>}
    </Center>
  );
}

export function Avatar({ src, name, className = 'size-9' }: { src?: string; name?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed)
    return (
      <div className={`${className} flex shrink-0 items-center justify-center rounded-full bg-raised-2 text-sm font-semibold uppercase text-muted`}>
        {(name || '?').replace(/^@/, '').slice(0, 1)}
      </div>
    );
  return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`${className} shrink-0 rounded-full bg-raised object-cover`} />;
}

/** Calls onMore when the sentinel scrolls into view. */
/**
 * Loads more as you scroll. On pages with a footer it does so a few times and then asks, so
 * the footer can be reached; `endless` keeps loading (Up next, comments).
 */
export function LoadMore({ onMore, loading, hasMore, endless }: { onMore: () => void; loading?: boolean; hasMore?: boolean; endless?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const autoLoads = useRef(0);
  const auto = endless || autoLoads.current < 3;
  useEffect(() => {
    if (!hasMore || loading || !auto) return;
    const io = new IntersectionObserver(
      (e) => {
        if (!e[0].isIntersecting) return;
        autoLoads.current++;
        onMore();
      },
      { rootMargin: '800px' },
    );
    if (ref.current) io.observe(ref.current);
    return () => io.disconnect();
  }, [onMore, loading, hasMore, auto]);
  if (!hasMore) return null;
  return (
    <div ref={ref} className="flex justify-center py-6">
      {loading ? (
        <Spinner />
      ) : (
        !auto && (
          <button className="btn" onClick={onMore}>
            {tr('Show more')}
          </button>
        )
      )}
    </div>
  );
}

export function Toasts() {
  const { toasts, dismiss } = useToasts();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(72px+env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6 md:left-6 md:right-auto md:items-start">
      {toasts.map((t) => (
        <div key={t.id} className="pointer-events-auto flex max-w-md items-center gap-4 rounded-lg bg-[#323232] px-4 py-3 text-sm text-white shadow-xl">
          <span className="flex-1">{t.text}</span>
          {t.action && (
            <button
              className="font-semibold text-[#3ea6ff] hover:underline"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title?: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div
        className={`max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-raised p-5 shadow-2xl sm:rounded-2xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-md'}`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        {title && (
          <div className="mb-4 flex items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">{title}</h2>
            <button className="icon-btn -mr-2 hover:bg-raised-2" onClick={onClose} aria-label="Close">
              <Icon name="close" />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** A dropdown that positions itself next to its button and closes on outside click. */
export function Dropdown({ button, children, align = 'right' }: { button: (open: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: 'left' | 'right' }) {
  const [pos, setPos] = useState<{ x: number; y: number; up: boolean } | null>(null);
  const anchor = useRef<HTMLSpanElement>(null);
  const open = () => {
    const r = anchor.current!.getBoundingClientRect();
    const up = r.bottom > window.innerHeight - 320;
    setPos({ x: align === 'right' ? window.innerWidth - r.right : r.left, y: up ? window.innerHeight - r.top : r.bottom, up });
  };
  const close = () => setPos(null);
  useEffect(() => {
    if (!pos) return;
    const s = () => close();
    window.addEventListener('scroll', s, { passive: true, capture: true });
    window.addEventListener('resize', s);
    return () => {
      window.removeEventListener('scroll', s, { capture: true });
      window.removeEventListener('resize', s);
    };
  }, [pos]);
  return (
    <>
      <span ref={anchor} className="inline-flex">
        {button(open)}
      </span>
      {pos &&
        createPortal(
          <div className="fixed inset-0 z-[65]" onClick={close} onContextMenu={(e) => (e.preventDefault(), close())}>
            <div
              className="card-menu fixed max-h-[70vh] overflow-y-auto"
              style={{ [align === 'right' ? 'right' : 'left']: Math.max(8, pos.x), [pos.up ? 'bottom' : 'top']: pos.y + 4 }}
              onClick={(e) => e.stopPropagation()}
            >
              {children(close)}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-4 py-3">
      <span className="flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
      <input type="checkbox" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="relative h-6 w-11 shrink-0 rounded-full bg-raised-2 transition-colors peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand-2 after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:shadow after:transition-transform peer-checked:after:translate-x-5" />
    </label>
  );
}

/** Text with links, timestamps and hashtags made clickable. */
export function RichText({ text, onTime, className = '' }: { text: string; onTime?: (t: number) => void; className?: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+|\b(?:\d{1,2}:)?\d{1,2}:\d{2}\b|#[\p{L}\p{N}_]+)/gu);
  return (
    <span className={`whitespace-pre-wrap break-words ${className}`}>
      {parts.map((p, i) => {
        if (!p) return null;
        if (/^https?:\/\//.test(p)) {
          const yt = p.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})/);
          return (
            <a key={i} href={yt ? `/watch?v=${yt[1]}` : p} target={yt ? undefined : '_blank'} rel="noreferrer noopener" className="text-[#3ea6ff] hover:underline">
              {p.length > 60 ? p.slice(0, 57) + '…' : p}
            </a>
          );
        }
        if (/^(?:\d{1,2}:)?\d{1,2}:\d{2}$/.test(p) && onTime) {
          const sec = p.split(':').reduce((a, x) => a * 60 + Number(x), 0);
          return (
            <button key={i} className="text-[#3ea6ff] hover:underline" onClick={() => onTime(sec)}>
              {p}
            </button>
          );
        }
        if (p.startsWith('#') && p.length > 1)
          return (
            <a key={i} href={`/search?q=${encodeURIComponent(p)}`} className="text-[#3ea6ff] hover:underline">
              {p}
            </a>
          );
        return <span key={i}>{p}</span>;
      })}
    </span>
  );
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 mt-6 flex items-center justify-between gap-4 first:mt-0">
      <h2 className="text-xl font-bold">{children}</h2>
      {action}
    </div>
  );
}
