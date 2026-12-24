import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { usePlayer } from './state';
import { api } from '../lib/api';
import type { Chapter, Playback } from '../lib/types';
import { toast, useSettings } from '../lib/store';
import { segments as loadSegments, SEGMENT_NAMES, type Segment } from '../lib/sponsorblock';
import { activeCues, captionSource, findTrack, langName, loadCaptions, translateOptions, type Cue } from './captions';
import { Icon } from '../components/Icons';
import { clock, watchUrl } from '../lib/format';
import { tr, useT } from '../lib/i18n';
import { logError } from '../lib/errors';
import { SeekBar } from './SeekBar';
import { loadYouTubeApi } from './ytEmbed';

/** What the shared logic needs from either engine. */
interface Ctl {
  play: () => void;
  pause: () => void;
  seek: (t: number) => void;
  time: () => number;
  duration: () => number;
  paused: () => boolean;
}

type Engine = 'shaka' | 'progressive' | 'embed';

let shakaLib: any = null;
async function getShaka() {
  if (!shakaLib) {
    const mod: any = await import('shaka-player/dist/shaka-player.compiled.js');
    shakaLib = mod.default ?? mod;
    shakaLib.polyfill.installAll();
  }
  return shakaLib;
}

// The player's DOM node and the mini player's dock, for moving the player synchronously.
let hostEl: HTMLDivElement | null = null;

const DOCK =
  'fixed z-40 bottom-[calc(8px+env(safe-area-inset-bottom))] inset-x-2 md:inset-x-auto md:bottom-4 md:right-4 md:w-[400px] rounded-xl overflow-hidden shadow-2xl bg-raised ring-1 ring-black/20';

function dock(el: HTMLDivElement) {
  el.removeAttribute('style');
  el.className = DOCK;
}

/**
 * Shows the player in the mini dock right now. The watch page calls this as it goes away,
 * so there's no frame with the player floating where the page used to be.
 */
export function parkPlayer() {
  if (hostEl) dock(hostEl);
}

/**
 * The player lives in one element that never moves in the document: moving an iframe (YouTube's
 * player) reloads it, and moving a video pauses it. It is laid over the watch page's slot, or
 * shown as the mini player.
 */
export function GlobalPlayer() {
  const host = useMemo(() => {
    const d = document.createElement('div');
    d.className = 'hidden';
    document.body.appendChild(d);
    hostEl = d;
    return d;
  }, []);
  const slot = usePlayer((s) => s.slot);
  const now = usePlayer((s) => s.now);
  const theater = useSettings((s) => s.theater);

  useLayoutEffect(() => {
    if (!now) {
      host.removeAttribute('style');
      host.className = 'hidden';
      return;
    }
    if (!slot) {
      dock(host);
      return;
    }
    host.className = `z-20 overflow-hidden bg-black ${theater ? '' : 'lg:rounded-xl'}`;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      const r = slot.getBoundingClientRect();
      // On phones the slot sticks under the header while scrolling: follow it on screen.
      // Elsewhere it scrolls with the page, so pin the player to the page instead.
      const sticky = getComputedStyle(slot.parentElement!).position === 'sticky';
      Object.assign(host.style, {
        position: sticky ? 'fixed' : 'absolute',
        top: `${r.top + (sticky ? 0 : scrollY)}px`,
        left: `${r.left + (sticky ? 0 : scrollX)}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    };
    const onScroll = () => {
      if (host.style.position === 'fixed') frame = requestAnimationFrame(place);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(slot);
    ro.observe(document.body);
    addEventListener('resize', place);
    addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      removeEventListener('resize', place);
      removeEventListener('scroll', onScroll);
    };
  }, [slot, now, host, theater]);

  return createPortal(now ? <PlayerView key="player" mini={!slot} /> : null, host);
}

interface Props {
  mini: boolean;
}

function PlayerView({ mini }: Props) {
  const t = useT();
  const navigate = useNavigate();
  const now = usePlayer((s) => s.now)!;
  const details = usePlayer((s) => s.details);
  const seekRequest = usePlayer((s) => s.seekRequest);
  const settings = useSettings();
  const videoRef = useRef<HTMLVideoElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const shakaRef = useRef<any>(null);

  const [pb, setPb] = useState<Playback>();
  const [engine, setEngine] = useState<Engine>(settings.playerMode === 'youtube' ? 'embed' : 'shaka');
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [controls, setControls] = useState(true);
  const [menu, setMenu] = useState<null | 'main' | 'quality' | 'speed' | 'subs' | 'cc' | 'cc2' | 'audio'>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [cues1, setCues1] = useState<Cue[]>([]);
  const [cues2, setCues2] = useState<Cue[]>([]);
  const [heights, setHeights] = useState<number[]>([]);
  const [currentHeight, setCurrentHeight] = useState<number>();
  const [flash, setFlash] = useState<{ icon: string; key: number }>();
  const [ended, setEnded] = useState(false);
  const undone = useRef(new Set<string>());
  const hideTimer = useRef<number>(undefined);
  const failRef = useRef<() => void>(() => {});
  const retried = useRef(false);
  const [embedAt, setEmbedAt] = useState<number>();
  const ytHostRef = useRef<HTMLDivElement>(null);
  const ytRef = useRef<any>(null);
  // Volume of YouTube's embedded player, read back from it so its own controls stay in step.
  const [ytVol, setYtVol] = useState({ volume: 1, muted: false });
  const engineRef = useRef<Engine>(engine);
  engineRef.current = engine;
  const ctl = useCallback((): Ctl => {
    const yt = ytRef.current;
    if (engineRef.current === 'embed' && yt?.getCurrentTime)
      return {
        play: () => yt.playVideo(),
        pause: () => yt.pauseVideo(),
        seek: (t) => yt.seekTo(t, true),
        time: () => yt.getCurrentTime() || 0,
        duration: () => yt.getDuration() || 0,
        paused: () => yt.getPlayerState() !== 1,
      };
    const v = videoRef.current!;
    return {
      play: () => void v?.play().catch(() => {}),
      pause: () => v?.pause(),
      seek: (t) => v && (v.currentTime = t),
      time: () => v?.currentTime ?? 0,
      duration: () => (v && isFinite(v.duration) ? v.duration : 0),
      paused: () => v?.paused ?? true,
    };
  }, []);

  const chapters: Chapter[] = details?.id === now.id ? details.chapters : [];
  const live = pb?.live ?? details?.live ?? false;

  // --- Loading ---------------------------------------------------------------

  useEffect(() => {
    let cancelled = false;
    const video = videoRef.current!;
    setPb(undefined);
    setLoading(true);
    setEnded(false);
    setTime(0);
    setDuration(0);
    setSegments([]);
    setCues1([]);
    setCues2([]);
    setHeights([]);
    undone.current.clear();
    retried.current = false;
    setEmbedAt(undefined);
    setEngine(settings.playerMode === 'youtube' ? 'embed' : 'shaka');
    usePlayer.setState({ time: 0, duration: 0 });
    const start = now.start ?? 0;
    if (settings.sponsorBlock) loadSegments(now.id).then((s) => !cancelled && setSegments(s));

    if (settings.playerMode === 'youtube') {
      setEngine('embed');
      setLoading(false);
      // Captions and seek-bar pictures still come from JengTube.
      api.play(now.id).then((d) => !cancelled && setPb(d)).catch(() => {});
      return () => {
        cancelled = true;
      };
    }

    (async () => {
      let data: Playback;
      try {
        data = await api.play(now.id);
      } catch (e: any) {
        if (cancelled) return;
        logError('play', `${now.id}: ${e.message}`);
        setEngine('embed');
        setLoading(false);
        return;
      }
      if (cancelled) return;
      setPb(data);

      const tryShaka = async (url: string) => {
        const shaka = await getShaka();
        if (!shaka.Player.isBrowserSupported()) throw new Error('MSE not supported');
        if (!shakaRef.current) {
          const p = new shaka.Player();
          await p.attach(video);
          p.addEventListener('error', (ev: any) => {
            const code = ev.detail?.code;
            logError('shaka', `${location.search}: error ${code} ${ev.detail?.data?.[1] ?? ''}`);
            // Critical errors stop playback: try another source, then YouTube's player.
            if (ev.detail?.severity === 2) failRef.current();
          });
          p.addEventListener('variantchanged', () => updateTracks());
          p.addEventListener('adaptation', () => updateTracks());
          p.addEventListener('trackschanged', () => updateTracks());
          shakaRef.current = p;
        }
        const p = shakaRef.current;
        p.configure({
          streaming: { bufferingGoal: 40, rebufferingGoal: 1.5, bufferBehind: 30, retryParameters: { maxAttempts: 3, baseDelay: 500, timeout: 20000 } },
          abr: { enabled: true, defaultBandwidthEstimate: 5_000_000, restrictToElementSize: false },
          preferredAudio: [{ role: 'main', language: '', channelCount: 2, codec: '', label: '', spatialAudio: false }],
          manifest: { dash: { ignoreMinBufferTime: true } },
        });
        await p.load(url, data.live ? undefined : start || undefined);
        applyQuality(settings.quality);
        updateTracks();
      };

      const attempts: [Engine, () => Promise<void>][] = [];
      if (data.dash) attempts.push(['shaka', () => tryShaka(data.dash!)]);
      if (data.hls) attempts.push(['shaka', () => tryShaka(data.hls!)]);
      if (data.progressive && !data.live)
        attempts.push([
          'progressive',
          async () => {
            if (shakaRef.current) await shakaRef.current.unload();
            video.src = data.progressive!;
            if (start) video.currentTime = start;
          },
        ]);
      for (const [eng, run] of attempts) {
        try {
          await run();
          if (cancelled) return;
          setEngine(eng);
          setLoading(false);
          video.playbackRate = settings.speed;
          video.play().catch(() => {
            // Autoplay with sound was blocked: show the play button.
            setPlaying(false);
          });
          return;
        } catch (e: any) {
          if (cancelled) return;
          logError('load', `${now.id} ${eng}: ${e?.message ?? e?.code ?? e}`);
        }
      }
      setEngine('embed');
      setLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now.id, settings.playerMode]);

  useEffect(
    () => () => {
      shakaRef.current?.destroy();
      shakaRef.current = null;
    },
    [],
  );

  // Captions: one or two languages, drawn by the page (so both show at once).
  useEffect(() => {
    if (!pb) return;
    // A language the video lacks is machine-translated by YouTube from one of its tracks.
    const a = captionSource(pb.captions, settings.captions);
    const b = captionSource(pb.captions, settings.captionsSecond);
    setCues1([]);
    setCues2([]);
    if (a) loadCaptions(now.id, a.lang, a.auto, a.tlang).then(setCues1).catch(() => toast(tr('Captions unavailable')));
    if (b && JSON.stringify(b) !== JSON.stringify(a)) loadCaptions(now.id, b.lang, b.auto, b.tlang).then(setCues2).catch(() => {});
  }, [pb, settings.captions, settings.captionsSecond, now.id]);

  // YouTube cut the stream off (it does for some videos): get other streams once, then
  // continue in YouTube's embedded player from the same moment.
  useEffect(() => {
    failRef.current = async () => {
      const v = videoRef.current;
      const at = v?.currentTime ?? 0;
      if (!retried.current && pb?.client) {
        retried.current = true;
        try {
          const next = await api.play(now.id, [pb.client]);
          const url = next.dash ?? next.hls;
          if (url && shakaRef.current) {
            setPb(next);
            await shakaRef.current.load(url, at || undefined);
            v?.play().catch(() => {});
            return;
          }
        } catch {
          /* fall through */
        }
      }
      shakaRef.current?.unload().catch(() => {});
      setEmbedAt(at);
      setEngine('embed');
    };
  }, [pb, now.id]);

  // --- Quality ---------------------------------------------------------------

  const updateTracks = useCallback(() => {
    const p = shakaRef.current;
    if (!p) return;
    const tracks = p.getVariantTracks();
    setHeights([...new Set<number>(tracks.map((x: any) => x.height).filter(Boolean))].sort((a, b) => b - a));
    setCurrentHeight(tracks.find((x: any) => x.active)?.height ?? undefined);
  }, []);

  const applyQuality = useCallback((q: string) => {
    const p = shakaRef.current;
    if (!p) return;
    if (q === 'auto') {
      p.configure({ abr: { enabled: true } });
      return;
    }
    const want = Number(q);
    const tracks: any[] = p.getVariantTracks();
    const active = tracks.find((x) => x.active);
    const sameAudio = tracks.filter((x) => !active || x.audioId === active.audioId || x.language === active.language);
    const fit = sameAudio.filter((x) => (x.height ?? 0) <= want).sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || b.bandwidth - a.bandwidth)[0] ?? sameAudio.sort((a, b) => (a.height ?? 0) - (b.height ?? 0))[0];
    if (fit) {
      p.configure({ abr: { enabled: false } });
      p.selectVariantTrack(fit, true);
    }
  }, []);

  // --- Events ----------------------------------------------------------------

  const onTime = () => {
    const v = videoRef.current!;
    if (v.buffered.length) {
      for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= v.currentTime) setBuffered(v.buffered.end(i));
    }
    tick();
  };

  /** Shared by both engines, a few times a second while playing. */
  const tick = () => {
    const c = ctl();
    const ct = c.time();
    setTime(ct);
    usePlayer.setState({ time: ct });
    // SponsorBlock
    if (settings.sponsorBlock && segments.length) {
      for (const s of segments) {
        if (!settings.sponsorSkip.includes(s.category as any) || undone.current.has(s.uuid)) continue;
        if (ct >= s.start && ct < s.end - 0.4 && s.end - s.start > 0.5) {
          c.seek(s.end);
          undone.current.add(s.uuid);
          toast(tr('Skipped: %@', tr(SEGMENT_NAMES[s.category] ?? s.category)), {
            label: tr('Undo'),
            run: () => ctl().seek(s.start),
          });
          break;
        }
      }
    }
  };

  const onEnded = () => {
    const s = usePlayer.getState();
    if (s.loop === 'one') {
      ctl().seek(0);
      ctl().play();
      return;
    }
    const next = s.next(useSettings.getState().autoplay);
    if (!next && !usePlayer.getState().source) setEnded(true);
  };

  // Keep the URL in step when the player moves on by itself.
  const nowId = now.id;
  useEffect(() => {
    if (mini) return;
    const u = new URL(location.href);
    if (u.pathname === '/watch' && u.searchParams.get('v') !== nowId) {
      const src = usePlayer.getState().source;
      navigate(watchUrl(nowId, { list: src && src.kind !== 'queue' ? src.id : undefined }));
    }
  }, [nowId, mini, navigate]);

  useEffect(() => {
    if (!seekRequest) return;
    const c = ctl();
    c.seek(seekRequest.t);
    if (c.paused()) c.play();
  }, [seekRequest, ctl]);

  // YouTube's embedded player, driven through its API so history, SponsorBlock, chapters,
  // autoplay and JengTube's captions keep working.
  const tickRef = useRef(tick);
  tickRef.current = tick;
  const endedRef = useRef(onEnded);
  endedRef.current = onEnded;
  useEffect(() => {
    if (engine !== 'embed' || !ytHostRef.current) return;
    let alive = true;
    let timer = 0;
    const el = document.createElement('div');
    ytHostRef.current.replaceChildren(el);
    loadYouTubeApi()
      .then((YT) => {
        if (!alive) return;
        ytRef.current = new YT.Player(el, {
          host: 'https://www.youtube-nocookie.com',
          videoId: now.id,
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, rel: 0, playsinline: 1, modestbranding: 1, start: Math.floor(embedAt ?? now.start ?? 0) || undefined, hl: useSettings.getState().language, iv_load_policy: 3 },
          events: {
            onReady: (e: any) => {
              e.target.setPlaybackRate?.(useSettings.getState().speed);
              const st = useSettings.getState();
              e.target.setVolume?.(Math.round(st.volume * 100));
              if (st.muted) e.target.mute?.();
              else e.target.unMute?.();
              e.target.playVideo();
              const d = e.target.getDuration();
              if (d) {
                setDuration(d);
                usePlayer.setState({ duration: d });
              }
            },
            onStateChange: (e: any) => {
              const st = e.data;
              const isPlaying = st === 1;
              setPlaying(isPlaying);
              usePlayer.setState({ playing: isPlaying });
              if (st === 1) {
                const d = e.target.getDuration();
                setDuration(d);
                usePlayer.setState({ duration: d });
              }
              if (st === 0) endedRef.current();
            },
            onError: (e: any) => logError('embed', `${now.id}: YouTube player error ${e.data}`),
          },
        });
        timer = window.setInterval(() => {
          const yt = ytRef.current;
          if (yt?.getCurrentTime && yt.getPlayerState?.() === 1) tickRef.current();
          if (yt?.getVolume) {
            const volume = yt.getVolume() / 100;
            const muted = !!yt.isMuted();
            setYtVol((o) => (o.volume === volume && o.muted === muted ? o : { volume, muted }));
          }
        }, 250);
      })
      .catch((e) => logError('embed', e.message));
    return () => {
      alive = false;
      clearInterval(timer);
      try {
        ytRef.current?.destroy?.();
      } catch {
        /* already gone */
      }
      ytRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, now.id, embedAt]);

  // Media Session: lock screen, headset and keyboard media keys.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({
      title: details?.title || now.title,
      artist: details?.channelName || now.channelName,
      album: 'JengTube',
      artwork: [
        { src: `https://i.ytimg.com/vi/${now.id}/mqdefault.jpg`, sizes: '320x180', type: 'image/jpeg' },
        { src: `https://i.ytimg.com/vi/${now.id}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' },
      ],
    });
    const set = (a: MediaSessionAction, h: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(a, h);
      } catch {
        /* unsupported */
      }
    };
    set('play', () => ctl().play());
    set('pause', () => ctl().pause());
    set('seekbackward', () => ctl().seek(ctl().time() - 10));
    set('seekforward', () => ctl().seek(ctl().time() + 10));
    set('seekto', (d) => d.seekTime != null && ctl().seek(d.seekTime));
    set('nexttrack', () => usePlayer.getState().next(true));
    set('previoustrack', () => (ctl().time() > 5 || !usePlayer.getState().prev() ? ctl().seek(0) : undefined));
  }, [now, details, ctl]);

  // --- Controls --------------------------------------------------------------

  const poke = useCallback(() => {
    setControls(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!videoRef.current?.paused) {
        setControls(false);
        setMenu(null);
      }
    }, 2800);
  }, []);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (ended) {
      setEnded(false);
      v.currentTime = 0;
    }
    if (v.paused) v.play().catch(() => {});
    else v.pause();
    setFlash({ icon: v.paused ? 'pause' : 'play', key: Date.now() });
  }, [ended]);

  const seekBy = useCallback((d: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min((v.duration || 0) - 0.5, v.currentTime + d));
    setFlash({ icon: d > 0 ? 'forward10' : 'rewind10', key: Date.now() });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const el = rootRef.current as any;
    const v = videoRef.current as any;
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (el?.requestFullscreen) {
      await el.requestFullscreen().catch(() => {});
      // Phones: turn to landscape for wide videos.
      try {
        if (v && v.videoWidth > v.videoHeight) await (screen.orientation as any).lock?.('landscape');
      } catch {
        /* not allowed */
      }
    } else if (v?.webkitEnterFullscreen) v.webkitEnterFullscreen();
  }, []);

  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const togglePip = useCallback(async () => {
    const v = videoRef.current as any;
    if (!v) return;
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else if (v.requestPictureInPicture) await v.requestPictureInPicture().catch(() => {});
    else if (v.webkitSetPresentationMode) v.webkitSetPresentationMode('picture-in-picture');
  }, []);

  // Set the embedded player's volume and remember it, like the native player does.
  const setEmbedVolume = useCallback((volume: number, muted: boolean) => {
    const yt = ytRef.current;
    if (!yt?.setVolume) return;
    // Unmuting at zero volume would still be silent: bring it back to an audible level.
    if (!muted && volume === 0) volume = 0.5;
    yt.setVolume(Math.round(volume * 100));
    if (muted) yt.mute();
    else yt.unMute();
    setYtVol({ volume, muted });
    useSettings.getState().set({ volume, muted });
  }, []);

  // Keyboard shortcuts (watch page only, and not while typing).
  useEffect(() => {
    if (mini) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable="true"]') || e.ctrlKey || e.metaKey || e.altKey) return;
      const v = videoRef.current;
      if (!v) return;
      let handled = true;
      // YouTube's embedded player: the shortcuts that work through its API.
      if (engine === 'embed') {
        const c = ctl();
        const jump = (d: number) => c.seek(Math.max(0, c.time() + d));
        switch (e.key) {
          case ' ':
          case 'k':
            if (el.closest('button') && e.key === ' ') return;
            if (c.paused()) c.play();
            else c.pause();
            break;
          case 'j':
            jump(-10);
            break;
          case 'l':
            jump(10);
            break;
          case 'ArrowLeft':
            jump(-5);
            break;
          case 'ArrowRight':
            jump(5);
            break;
          case 'ArrowUp':
            setEmbedVolume(Math.min(1, ytVol.volume + 0.05), false);
            break;
          case 'ArrowDown':
            setEmbedVolume(Math.max(0, ytVol.volume - 0.05), ytVol.muted);
            break;
          case 'm':
            setEmbedVolume(ytVol.volume, !ytVol.muted);
            break;
          case 'f':
            toggleFullscreen();
            break;
          case 't':
            settings.set({ theater: !useSettings.getState().theater });
            break;
          case 'N':
            usePlayer.getState().next(true);
            break;
          case 'P':
            usePlayer.getState().prev();
            break;
          default:
            if (/^[0-9]$/.test(e.key) && c.duration()) c.seek((c.duration() * Number(e.key)) / 10);
            else handled = false;
        }
        if (handled) e.preventDefault();
        return;
      }
      switch (e.key) {
        case ' ':
        case 'k':
          if (el.closest('button') && e.key === ' ') return;
          togglePlay();
          break;
        case 'j':
          seekBy(-10);
          break;
        case 'l':
          seekBy(10);
          break;
        case 'ArrowLeft':
          seekBy(-5);
          break;
        case 'ArrowRight':
          seekBy(5);
          break;
        case 'ArrowUp':
          v.volume = Math.min(1, v.volume + 0.05);
          break;
        case 'ArrowDown':
          v.volume = Math.max(0, v.volume - 0.05);
          break;
        case 'm':
          v.muted = !v.muted;
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 't':
          settings.set({ theater: !useSettings.getState().theater });
          break;
        case 'i':
          togglePip();
          break;
        case 'c':
          settings.set({ captions: useSettings.getState().captions ? '' : pb ? pickDefaultCaption(pb) : '' });
          break;
        case 'N':
          usePlayer.getState().next(true);
          break;
        case 'P':
          usePlayer.getState().prev();
          break;
        case '>':
          v.playbackRate = Math.min(3, v.playbackRate + 0.25);
          break;
        case '<':
          v.playbackRate = Math.max(0.25, v.playbackRate - 0.25);
          break;
        default:
          if (/^[0-9]$/.test(e.key) && v.duration) v.currentTime = (v.duration * Number(e.key)) / 10;
          else handled = false;
      }
      if (handled) {
        e.preventDefault();
        poke();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mini, engine, togglePlay, seekBy, toggleFullscreen, togglePip, poke, pb, settings, ctl, ytVol, setEmbedVolume]);

  // Double-tap the sides on touch screens to jump 10 seconds.
  const lastTap = useRef<{ at: number; x: number }>({ at: 0, x: 0 });
  const onSurfaceClick = (e: React.MouseEvent) => {
    if (mini) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width;
    const touch = matchMedia('(pointer: coarse)').matches;
    if (touch) {
      const nowT = Date.now();
      if (nowT - lastTap.current.at < 300 && (x < 0.35 || x > 0.65)) {
        seekBy(x < 0.35 ? -10 : 10);
        lastTap.current = { at: 0, x };
        return;
      }
      lastTap.current = { at: nowT, x };
      if (controls) {
        setControls(false);
        setMenu(null);
      } else poke();
      return;
    }
    if (menu) {
      setMenu(null);
      return;
    }
    togglePlay();
  };

  const currentChapter = useMemo(() => {
    let c: Chapter | undefined;
    for (const ch of chapters) if (ch.start <= time) c = ch;
    return c;
  }, [chapters, time]);

  const lines = useMemo(() => [...activeCues(cues1, time), ...activeCues(cues2, time)], [cues1, cues2, time]);

  const title = details?.id === now.id ? details.title : now.title;
  const channelName = details?.id === now.id ? details.channelName : now.channelName;
  const showControls = controls || !playing || !!menu;

  // --- Render ----------------------------------------------------------------

  return (
    <div className={mini ? 'flex items-stretch md:flex-col' : 'size-full'}>
      <div
        ref={rootRef}
        className={
          mini
            ? 'relative w-36 shrink-0 aspect-video bg-black md:w-full group'
            : `group/player relative size-full bg-black overflow-hidden select-none ${showControls ? '' : 'cursor-none'}`
        }
        onMouseMove={mini ? undefined : poke}
        onMouseLeave={() => playing && !menu && setControls(false)}
      >
        <video
          ref={videoRef}
          className={`size-full ${engine === 'embed' ? 'hidden' : ''}`}
          playsInline
          autoPlay
          preload="auto"
          poster={`https://i.ytimg.com/vi/${now.id}/hqdefault.jpg`}
          onPlay={() => {
            setPlaying(true);
            usePlayer.setState({ playing: true });
            poke();
          }}
          onPause={() => {
            setPlaying(false);
            usePlayer.setState({ playing: false });
            setControls(true);
          }}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => {
            setBuffering(false);
            setEnded(false);
          }}
          onCanPlay={() => setBuffering(false)}
          onTimeUpdate={onTime}
          onDurationChange={(e) => {
            const d = e.currentTarget.duration;
            setDuration(isFinite(d) ? d : 0);
            usePlayer.setState({ duration: isFinite(d) ? d : 0 });
          }}
          onEnded={onEnded}
          onRateChange={(e) => settings.set({ speed: e.currentTarget.playbackRate })}
          onVolumeChange={(e) => settings.set({ volume: e.currentTarget.volume, muted: e.currentTarget.muted })}
          onLoadedMetadata={(e) => {
            e.currentTarget.volume = settings.volume;
            e.currentTarget.muted = settings.muted;
          }}
          onError={() => {
            if (engine === 'progressive') {
              logError('video', `${now.id}: progressive failed`);
              failRef.current();
            }
          }}
        />

        {engine === 'embed' && <div ref={ytHostRef} className="absolute inset-0 [&>iframe]:size-full" />}

        {/* Subtitles and volume for YouTube's embedded player, just above its own control bar */}
        {engine === 'embed' && !mini && (
          <div
            className={`absolute bottom-14 left-3 flex items-center rounded-full bg-black/70 pr-1 text-white transition-opacity duration-200 group-hover/player:pointer-events-auto group-hover/player:opacity-100 ${playing && !menu ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
          >
            {pb && pb.captions.length > 0 && (
              <button
                className={`icon-btn hover:bg-white/15 ${settings.captions || settings.captionsSecond ? 'text-white' : 'text-white/60'}`}
                onClick={() => setMenu(menu === 'subs' ? null : 'subs')}
                aria-label={t('Subtitles')}
              >
                <Icon name="cc" />
              </button>
            )}
            {!IOS && (
              <div className="pr-2">
                <VolumeControl
                  muted={ytVol.muted}
                  volume={ytVol.volume}
                  onMute={() => setEmbedVolume(ytVol.volume, !(ytVol.muted || ytVol.volume === 0))}
                  onVolume={(v) => setEmbedVolume(v, v === 0)}
                />
              </div>
            )}
          </div>
        )}

        {engine !== 'embed' && (
          <div className="absolute inset-0" onClick={onSurfaceClick} onDoubleClick={() => !mini && !matchMedia('(pointer: coarse)').matches && toggleFullscreen()} />
        )}

        {/* Captions */}
        {!mini && lines.length > 0 && (
          <div className={`pointer-events-none absolute inset-x-0 flex flex-col items-center gap-1 px-4 text-center transition-all ${engine === 'embed' ? 'bottom-16' : showControls ? 'bottom-20' : 'bottom-6'}`}>
            {lines.map((c, i) => (
              <span
                key={i}
                className={`jt-cues whitespace-pre-line rounded bg-black/70 px-2 py-0.5 text-white ${fullscreen ? 'text-2xl md:text-3xl' : 'text-base md:text-xl'} ${i >= activeCues(cues1, time).length ? 'text-yellow-200' : ''}`}
              >
                {c.text}
              </span>
            ))}
          </div>
        )}

        {/* Loading and buffering */}
        {(loading || (buffering && playing)) && engine !== 'embed' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="size-12 animate-spin rounded-full border-4 border-white/25 border-t-white" />
          </div>
        )}

        {flash && !mini && (
          <div key={flash.key} className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="flex size-16 animate-[ping_0.5s_ease-out_1] items-center justify-center rounded-full bg-black/50 text-white opacity-0">
              <Icon name={flash.icon} className="size-9" />
            </div>
          </div>
        )}

        {ended && !mini && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/60">
            <button className="flex flex-col items-center gap-2 text-white" onClick={togglePlay}>
              <Icon name="replay" className="size-14" />
              <span className="text-sm">{t('Watch again')}</span>
            </button>
          </div>
        )}

        {/* Mini overlay */}
        {mini && engine !== 'embed' && (
          <div className="absolute inset-0 hidden items-center justify-center gap-6 bg-black/40 text-white group-hover:md:flex">
            <button className="icon-btn hover:bg-white/20" onClick={() => usePlayer.getState().prev()} aria-label={t('Previous')}>
              <Icon name="prev" />
            </button>
            <button className="icon-btn size-12 hover:bg-white/20" onClick={togglePlay} aria-label={playing ? t('Pause') : t('Play')}>
              <Icon name={playing ? 'pause' : 'play'} className="size-9" />
            </button>
            <button className="icon-btn hover:bg-white/20" onClick={() => usePlayer.getState().next(true)} aria-label={t('Next')}>
              <Icon name="next" />
            </button>
          </div>
        )}
        {mini && (
          <>
            <button
              className="absolute left-1 top-1 hidden size-8 items-center justify-center rounded-full bg-black/50 text-white group-hover:md:flex"
              onClick={() => navigate(watchUrl(now.id, { list: usePlayer.getState().source?.kind !== 'queue' ? usePlayer.getState().source?.id : undefined }))}
              aria-label={t('Open')}
            >
              <Icon name="open" className="size-4" />
            </button>
            <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/20">
              <div className="h-full bg-brand" style={{ width: `${duration ? (time / duration) * 100 : 0}%` }} />
            </div>
          </>
        )}

        {/* Full controls */}
        {!mini && engine !== 'embed' && (
          <div
            className={`absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-3 pb-1.5 pt-10 text-white transition-opacity duration-200 ${showControls ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
          >
            {!live && (
              <SeekBar
                time={time}
                duration={duration}
                buffered={buffered}
                chapters={chapters}
                segments={settings.sponsorBlock ? segments : []}
                storyboard={pb?.storyboard}
                onSeek={(s) => {
                  const v = videoRef.current!;
                  v.currentTime = s;
                  setTime(s);
                }}
                onScrub={poke}
              />
            )}
            <div className="flex items-center gap-0.5 md:gap-1">
              <button className="icon-btn hover:bg-white/15" onClick={togglePlay} aria-label={playing ? t('Pause') : t('Play')}>
                <Icon name={ended ? 'replay' : playing ? 'pause' : 'play'} className="size-7" />
              </button>
              <button className="icon-btn hover:bg-white/15" onClick={() => usePlayer.getState().next(true)} aria-label={t('Next')}>
                <Icon name="next" />
              </button>
              <Volume video={videoRef} muted={settings.muted} volume={settings.volume} />
              <div className="ml-1 flex min-w-0 items-center gap-2 text-xs tabular-nums md:text-sm">
                {live ? (
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className="size-2 rounded-full bg-brand" /> {t('LIVE')}
                  </span>
                ) : (
                  <span className="whitespace-nowrap">
                    {clock(time)} / {clock(duration)}
                  </span>
                )}
                {currentChapter && (
                  <span className="hidden truncate text-white/80 sm:inline">
                    · {currentChapter.title}
                  </span>
                )}
              </div>
              <div className="flex-1" />
              {pb && pb.captions.length > 0 && (
                <button
                  className={`icon-btn hover:bg-white/15 ${settings.captions || settings.captionsSecond ? 'text-white' : 'text-white/60'}`}
                  onClick={() => setMenu(menu === 'subs' ? null : 'subs')}
                  aria-label={t('Subtitles')}
                >
                  <Icon name="cc" />
                </button>
              )}
              <button className="icon-btn hover:bg-white/15" onClick={() => setMenu(menu ? null : 'main')} aria-label={t('Settings')}>
                <Icon name="settings" className={`size-6 transition-transform ${menu ? 'rotate-45' : ''}`} />
              </button>
              <button className="icon-btn hidden hover:bg-white/15 md:inline-flex" onClick={togglePip} aria-label={t('Picture-in-picture')}>
                <Icon name="pip" />
              </button>
              <button className="icon-btn hidden hover:bg-white/15 lg:inline-flex" onClick={() => settings.set({ theater: !settings.theater })} aria-label={t('Theater mode')}>
                <Icon name="theater" />
              </button>
              <button className="icon-btn hover:bg-white/15" onClick={toggleFullscreen} aria-label={t('Fullscreen')}>
                <Icon name={fullscreen ? 'fullscreenExit' : 'fullscreen'} />
              </button>
            </div>
          </div>
        )}

        {menu && !mini && (
          <SettingsMenu
            menu={menu}
            setMenu={setMenu}
            pb={pb}
            heights={heights}
            currentHeight={currentHeight}
            onQuality={(q) => {
              settings.set({ quality: q as any });
              applyQuality(q);
              setMenu(null);
            }}
            onSpeed={(s) => {
              if (videoRef.current) videoRef.current.playbackRate = s;
              setMenu(null);
            }}
            onAudio={(lang) => {
              shakaRef.current?.selectAudioLanguage(lang);
              setMenu(null);
            }}
          />
        )}
      </div>

      {mini && (
        <div className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1 md:py-2">
          <button
            className="min-w-0 flex-1 text-left"
            onClick={() => navigate(watchUrl(now.id, { list: usePlayer.getState().source?.kind !== 'queue' ? usePlayer.getState().source?.id : undefined }))}
          >
            <div className="truncate text-sm font-medium">{title}</div>
            <div className="truncate text-xs text-muted">{channelName}</div>
          </button>
          <button className="icon-btn md:hidden" onClick={togglePlay} aria-label={playing ? t('Pause') : t('Play')}>
            <Icon name={playing ? 'pause' : 'play'} />
          </button>
          <button className="icon-btn" onClick={() => usePlayer.getState().close()} aria-label={t('Close')}>
            <Icon name="close" />
          </button>
        </div>
      )}
    </div>
  );
}

function pickDefaultCaption(pb: Playback): string {
  const lang = useSettings.getState().language;
  const want = pb.captions.find((c) => c.lang.startsWith(lang) && !c.auto) ?? pb.captions.find((c) => !c.auto) ?? pb.captions[0];
  return want?.lang ?? '';
}

// iOS fixes the volume to the hardware buttons: a slider there would do nothing.
const IOS = typeof navigator !== 'undefined' && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

function Volume({ video, muted, volume }: { video: React.RefObject<HTMLVideoElement | null>; muted: boolean; volume: number }) {
  return (
    <VolumeControl
      muted={muted}
      volume={volume}
      onMute={() => {
        const v = video.current;
        if (!v) return;
        // Unmuting at zero volume would still be silent: bring it back to an audible level.
        if (v.muted || v.volume === 0) {
          if (v.volume === 0) v.volume = 0.5;
          v.muted = false;
        } else v.muted = true;
      }}
      onVolume={(n) => {
        const v = video.current;
        if (!v) return;
        v.volume = n;
        v.muted = n === 0;
      }}
    />
  );
}

function VolumeControl({ muted, volume, onMute, onVolume }: { muted: boolean; volume: number; onMute: () => void; onVolume: (v: number) => void }) {
  const t = useT();
  return (
    <div className="flex items-center">
      <button className="icon-btn hover:bg-white/15" onClick={onMute} aria-label={muted ? t('Unmute') : t('Mute')}>
        <Icon name={muted || volume === 0 ? 'mute' : 'volume'} />
      </button>
      <input
        type="range"
        min={0}
        max={1}
        step={0.02}
        value={muted ? 0 : volume}
        onChange={(e) => onVolume(Number(e.target.value))}
        className={`jt-range w-16 sm:w-20 ${IOS ? 'hidden' : ''}`}
        aria-label={t('Volume')}
      />
    </div>
  );
}

/** Two caption settings name the same language ('th' and 'th-TH' do; '' only matches ''). */
const sameLang = (a: string, b: string) => (a.split('-')[0] || '') === (b.split('-')[0] || '');

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

function SettingsMenu({
  menu,
  setMenu,
  pb,
  heights,
  currentHeight,
  onQuality,
  onSpeed,
  onAudio,
}: {
  menu: 'main' | 'quality' | 'speed' | 'subs' | 'cc' | 'cc2' | 'audio';
  setMenu: (m: any) => void;
  pb?: Playback;
  heights: number[];
  currentHeight?: number;
  onQuality: (q: string) => void;
  onSpeed: (s: number) => void;
  onAudio: (lang: string) => void;
}) {
  const t = useT();
  const s = useSettings();
  const loop = usePlayer((p) => p.loop);
  const translated = (lang: string) => `${langName(lang, s.language)} (${t('auto-translated')})`;
  const capName = (lang: string) => {
    if (!lang) return t('Off');
    return (pb && findTrack(pb.captions, lang)?.name) ?? translated(lang);
  };
  const row = (icon: string, label: string, value: string, onClick: () => void) => (
    <button className="flex w-full items-center gap-3 px-4 py-2.5 text-sm hover:bg-white/10" onClick={onClick}>
      <Icon name={icon} className="size-5" />
      <span className="flex-1 text-left">{label}</span>
      <span className="text-white/70">{value}</span>
      <Icon name="chevronRight" className="size-5 text-white/60" />
    </button>
  );
  const option = (label: string, active: boolean, onClick: () => void) => (
    <button key={label} className="flex w-full items-center gap-3 px-4 py-2 text-sm hover:bg-white/10" onClick={onClick}>
      <span className="w-5">{active && <Icon name="check" className="size-5" />}</span>
      <span className="text-left">{label}</span>
    </button>
  );
  const header = (label: string, back: 'main' | 'subs' = 'main') => (
    <button className="flex w-full items-center gap-2 border-b border-white/10 px-3 py-2.5 text-sm font-medium hover:bg-white/10" onClick={() => setMenu(back)}>
      <Icon name="back" className="size-5" /> {label}
    </button>
  );

  return (
    <div
      className="absolute bottom-14 right-3 z-10 max-h-[70%] w-72 overflow-y-auto rounded-xl bg-black/90 py-1 text-white shadow-2xl backdrop-blur"
      onClick={(e) => e.stopPropagation()}
    >
      {menu === 'main' && (
        <>
          {heights.length > 0 && row('hd', t('Quality'), s.quality === 'auto' ? `${t('Auto')}${currentHeight ? ` (${currentHeight}p)` : ''}` : `${currentHeight ?? s.quality}p`, () => setMenu('quality'))}
          {row('speed', t('Playback speed'), s.speed === 1 ? t('Normal') : `${s.speed}×`, () => setMenu('speed'))}
          {pb && pb.captions.length > 0 && row('cc', t('Subtitles'), [s.captions, s.captionsSecond].filter(Boolean).map(capName).join(' + ') || t('Off'), () => setMenu('subs'))}
          {pb && pb.audioLangs.length > 1 && row('audio', t('Audio track'), '', () => setMenu('audio'))}
          <button
            className="flex w-full items-center gap-3 px-4 py-2.5 text-sm hover:bg-white/10"
            onClick={() => usePlayer.getState().setLoop(loop === 'one' ? 'off' : 'one')}
          >
            <Icon name="loopOne" className="size-5" />
            <span className="flex-1 text-left">{t('Loop video')}</span>
            <span className={`h-5 w-9 rounded-full p-0.5 transition-colors ${loop === 'one' ? 'bg-brand' : 'bg-white/30'}`}>
              <span className={`block size-4 rounded-full bg-white transition-transform ${loop === 'one' ? 'translate-x-4' : ''}`} />
            </span>
          </button>
          <button className="flex w-full items-center gap-3 px-4 py-2.5 text-sm hover:bg-white/10" onClick={() => s.set({ autoplay: !s.autoplay })}>
            <Icon name="next" className="size-5" />
            <span className="flex-1 text-left">{t('Autoplay')}</span>
            <span className={`h-5 w-9 rounded-full p-0.5 transition-colors ${s.autoplay ? 'bg-brand' : 'bg-white/30'}`}>
              <span className={`block size-4 rounded-full bg-white transition-transform ${s.autoplay ? 'translate-x-4' : ''}`} />
            </span>
          </button>
        </>
      )}
      {menu === 'quality' && (
        <>
          {header(t('Quality'))}
          {heights.map((h) => option(`${h}p${h >= 2160 ? ' 4K' : h >= 1440 ? ' QHD' : h >= 720 ? ' HD' : ''}`, s.quality === String(h), () => onQuality(String(h))))}
          {option(t('Auto'), s.quality === 'auto', () => onQuality('auto'))}
        </>
      )}
      {menu === 'speed' && (
        <>
          {header(t('Playback speed'))}
          {SPEEDS.map((sp) => option(sp === 1 ? t('Normal') : `${sp}×`, s.speed === sp, () => onSpeed(sp)))}
        </>
      )}
      {menu === 'subs' && pb && (
        <>
          {header(t('Subtitles'))}
          {(
            [
              [t('Off'), '', ''],
              [langName('th', s.language), 'th', ''],
              [langName('en', s.language), 'en', ''],
              [`${langName('th', s.language)} + ${langName('en', s.language)}`, 'th', 'en'],
              [`${langName('en', s.language)} + ${langName('th', s.language)}`, 'en', 'th'],
            ] as const
          ).map(([label, a, b]) =>
            option(label, sameLang(s.captions, a) && sameLang(s.captionsSecond, b), () => {
              s.set({ captions: a, captionsSecond: b });
              setMenu(null);
            }),
          )}
          <div className="my-1 border-t border-white/10" />
          {row('cc', t('Subtitles'), capName(s.captions), () => setMenu('cc'))}
          {row('translate', t('Second subtitles'), capName(s.captionsSecond), () => setMenu('cc2'))}
        </>
      )}
      {(menu === 'cc' || menu === 'cc2') && pb && (
        <>
          {header(menu === 'cc' ? t('Subtitles') : t('Second subtitles'), 'subs')}
          {option(t('Off'), !(menu === 'cc' ? s.captions : s.captionsSecond), () => {
            s.set(menu === 'cc' ? { captions: '' } : { captionsSecond: '' });
            setMenu('subs');
          })}
          {pb.captions.map((c) =>
            option(c.name, (menu === 'cc' ? s.captions : s.captionsSecond) === c.lang, () => {
              s.set(menu === 'cc' ? { captions: c.lang } : { captionsSecond: c.lang });
              setMenu('subs');
            }),
          )}
          {translateOptions(pb.captions).map((l) =>
            option(translated(l), (menu === 'cc' ? s.captions : s.captionsSecond) === l, () => {
              s.set(menu === 'cc' ? { captions: l } : { captionsSecond: l });
              setMenu('subs');
            }),
          )}
        </>
      )}
      {menu === 'audio' && pb && (
        <>
          {header(t('Audio track'))}
          {pb.audioLangs.map((a) => option(`${a.name}${a.default ? ` (${t('original')})` : ''}`, false, () => onAudio(a.lang)))}
        </>
      )}
    </div>
  );
}
