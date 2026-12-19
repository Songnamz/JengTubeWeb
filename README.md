# JengTube Web

An ad-free YouTube client for the browser: the web version of the JengTube Android and iPhone apps.
It's live at <https://jengtube.songnam.xyz>.

- **Frontend** (`web/`): React 19, Vite, Tailwind CSS v4, TanStack Query, zustand and Shaka Player.
  It's a single-page app: the player keeps playing in a mini player while you browse.
- **Backend** (`server/`): Node 22, Hono and youtubei.js. It talks to YouTube's InnerTube API, builds
  DASH manifests, proxies video so YouTube never sees the viewer's IP, turns captions into WebVTT,
  and caches answers in memory.

It's a public site with nothing to sign in to. It keeps no history or accounts: only player
preferences (quality, speed, volume, subtitles) are saved, in the browser's localStorage. The server
keeps no logs of what anyone watches. Following channels, history, Google sign-in and backups are
in the Android and iPhone apps.

## Features

- Home (Popular, Music, Gaming, News, Movies, Live, Podcasts), search with filters and suggestions
- Player with qualities up to 4K/8K, audio tracks, subtitles plus a second subtitle line, speed,
  chapters, seek-bar previews, SponsorBlock, picture-in-picture, theater mode, keyboard shortcuts,
  Media Session, loop and autoplay
- Queue, playlists and mixes; a mini player that survives navigation
- Comments with replies, transcripts with search, downloads (video up to 1080p via ffmpeg, or audio)
- Channels with every tab, posts and sorting; Shorts are kept out of lists
- English and Thai (follows the browser), light and dark themes (follow the system), installable PWA with a share target

Some videos can't be streamed through the server: YouTube cuts the stream off. Those play in
YouTube's embedded player, controlled through its IFrame API so SponsorBlock, chapters, autoplay
and JengTube's captions still work.

## Run it

```sh
cp .env.example .env      # optional, see below
docker compose up -d --build
```

The app listens on `127.0.0.1:8092`. Put it behind a reverse proxy or a Cloudflare tunnel for HTTPS.

### Settings (`.env`)

| Variable | What it does |
| --- | --- |
| `PROXY_SECRET` | Any long random string. It keeps video links valid across restarts; without it they last until the next restart. |

## Develop

```sh
cd server && npm install && npm run dev     # API on :8093
cd web && npm install && npm run dev        # Vite on :5173, forwards /v1 to :8093
```

`npm run build` in each folder makes a production build. The Dockerfile builds both.

## Layout

```
server/src/index.ts      routes, static files, SPA fallback
server/src/yt.ts         YouTube: search, videos, streams, comments, channels, playlists, home categories
server/src/media.ts      video proxy, HLS rewriting, DASH manifests, captions, downloads
server/src/normalize.ts  turns youtubei.js objects into plain items
web/src/player/          the player, its controls, captions and state
web/src/pages/           Home, Search, Watch, Channel, Playlist
web/src/lib/             API client, stores, i18n, SponsorBlock
web/public/              privacy, terms and about pages, icons, manifest
```

## Legal

JengTube isn't affiliated with YouTube or Google. Read the [Privacy Policy](web/public/privacy.html)
and the [Terms of Service](web/public/terms.html).
