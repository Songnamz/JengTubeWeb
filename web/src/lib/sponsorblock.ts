import type { SponsorCategory } from './store';

export interface Segment {
  category: SponsorCategory | string;
  start: number;
  end: number;
  uuid: string;
}

// Privacy: only the first 4 characters of the SHA-256 of the video ID are sent.
async function hashPrefix(id: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 4);
}

const cache = new Map<string, Promise<Segment[]>>();

export function segments(id: string): Promise<Segment[]> {
  if (!cache.has(id)) {
    cache.set(
      id,
      (async () => {
        try {
          const prefix = await hashPrefix(id);
          const cats = encodeURIComponent(JSON.stringify(['sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'preview', 'music_offtopic', 'filler']));
          const r = await fetch(`https://sponsor.ajay.app/api/skipSegments/${prefix}?categories=${cats}&actionTypes=${encodeURIComponent('["skip","mute"]')}`);
          if (!r.ok) return [];
          const list: any[] = await r.json();
          const mine = list.find((v) => v.videoID === id);
          return (mine?.segments ?? []).map((s: any) => ({ category: s.category, start: s.segment[0], end: s.segment[1], uuid: s.UUID }));
        } catch {
          return [];
        }
      })(),
    );
  }
  return cache.get(id)!;
}

export const SEGMENT_COLORS: Record<string, string> = {
  sponsor: '#00d400',
  selfpromo: '#ffff00',
  interaction: '#cc00ff',
  intro: '#00ffff',
  outro: '#0202ed',
  preview: '#008fd6',
  music_offtopic: '#ff9900',
  filler: '#7300ff',
};

export const SEGMENT_NAMES: Record<string, string> = {
  sponsor: 'Sponsor',
  selfpromo: 'Self-promotion',
  interaction: 'Subscribe reminder',
  intro: 'Intro',
  outro: 'End cards and credits',
  preview: 'Preview or recap',
  music_offtopic: 'Non-music part',
  filler: 'Filler and jokes',
};
