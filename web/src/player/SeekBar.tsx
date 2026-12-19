import { useRef, useState } from 'react';
import type { Chapter, Storyboard } from '../lib/types';
import type { Segment } from '../lib/sponsorblock';
import { SEGMENT_COLORS } from '../lib/sponsorblock';
import { clock } from '../lib/format';

interface Props {
  time: number;
  duration: number;
  buffered: number;
  chapters: Chapter[];
  segments: Segment[];
  storyboard?: Storyboard;
  onSeek: (t: number) => void;
  onScrub?: () => void;
}

/** Seek bar with chapter gaps, SponsorBlock parts, and a picture while hovering or dragging. */
export function SeekBar({ time, duration, buffered, chapters, segments, storyboard, onSeek, onScrub }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<number | null>(null);

  const at = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (duration || 0);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!duration) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    setDrag(at(e.clientX));
    onScrub?.();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!duration) return;
    const t = at(e.clientX);
    setHover(t);
    if (drag != null) {
      setDrag(t);
      onScrub?.();
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (drag != null) {
      onSeek(at(e.clientX));
      setDrag(null);
    }
  };

  const shown = drag ?? time;
  const pct = (t: number) => (duration ? Math.min(100, (t / duration) * 100) : 0);
  const preview = drag ?? hover;
  const parts = chapters.length > 1 ? chapters.map((c, i) => ({ start: c.start, end: chapters[i + 1]?.start ?? duration })) : [{ start: 0, end: duration }];
  const chapterAt = (t: number) => {
    let c: Chapter | undefined;
    for (const ch of chapters) if (ch.start <= t) c = ch;
    return c;
  };

  let thumb: React.CSSProperties | null = null;
  if (preview != null && storyboard) {
    const per = storyboard.cols * storyboard.rows;
    const idx = Math.min(storyboard.count - 1, Math.floor((preview * 1000) / (storyboard.interval || 1)));
    const sheet = Math.floor(idx / per);
    const inSheet = idx % per;
    const col = inSheet % storyboard.cols;
    const row = Math.floor(inSheet / storyboard.cols);
    thumb = {
      width: storyboard.width,
      height: storyboard.height,
      backgroundImage: `url("${storyboard.template.replace('$M', String(sheet))}")`,
      backgroundPosition: `-${col * storyboard.width}px -${row * storyboard.height}px`,
      backgroundSize: `${storyboard.cols * storyboard.width}px auto`,
    };
  }

  return (
    <div
      className="group/seek relative flex h-5 cursor-pointer touch-none items-center"
      ref={ref}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => setHover(null)}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="relative flex h-1 w-full gap-0.5 transition-[height] group-hover/seek:h-1.5">
        {parts.map((p, i) => (
          <div key={i} className="relative h-full overflow-hidden bg-white/25" style={{ width: `${pct(p.end - p.start)}%` }}>
            <div className="absolute inset-y-0 left-0 bg-white/40" style={{ width: `${Math.max(0, Math.min(100, ((buffered - p.start) / (p.end - p.start || 1)) * 100))}%` }} />
            <div className="absolute inset-y-0 left-0 bg-brand" style={{ width: `${Math.max(0, Math.min(100, ((shown - p.start) / (p.end - p.start || 1)) * 100))}%` }} />
          </div>
        ))}
        {segments.map((s) => (
          <div
            key={s.uuid}
            className="pointer-events-none absolute inset-y-0 opacity-90"
            style={{ left: `${pct(s.start)}%`, width: `${pct(s.end - s.start)}%`, background: SEGMENT_COLORS[s.category] ?? '#0f0' }}
          />
        ))}
      </div>
      <div
        className={`pointer-events-none absolute size-3.5 -translate-x-1/2 rounded-full bg-brand transition-transform ${drag != null ? 'scale-100' : 'scale-0 group-hover/seek:scale-100'}`}
        style={{ left: `${pct(shown)}%` }}
      />
      {preview != null && duration > 0 && (
        <div
          className="pointer-events-none absolute bottom-6 flex -translate-x-1/2 flex-col items-center gap-1"
          style={{ left: `clamp(${(storyboard?.width ?? 60) / 2}px, ${pct(preview)}%, calc(100% - ${(storyboard?.width ?? 60) / 2}px))` }}
        >
          {thumb && <div className="rounded-md bg-black ring-2 ring-white/80" style={thumb} />}
          {chapterAt(preview) && <div className="max-w-56 truncate text-xs font-medium text-white drop-shadow">{chapterAt(preview)!.title}</div>}
          <div className="rounded bg-black/80 px-1.5 py-0.5 text-xs tabular-nums text-white">{clock(preview)}</div>
        </div>
      )}
    </div>
  );
}
