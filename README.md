# JengTube Web

An ad-free YouTube client for the browser: the web version of the JengTube Android and iPhone apps.
It's live at <https://jengtube.songnam.xyz>.

- **Frontend** (`web/`): React 19, Vite, Tailwind CSS v4, TanStack Query, zustand and Shaka Player.
  It's a single-page app: the player keeps playing in a mini player while you browse.
- **Backend** (`server/`): Node 22, Hono and youtubei.js. It talks to YouTube's InnerTube API, builds
  DASH manifests, proxies video so YouTube never sees the viewer's IP, turns captions into WebVTT,
  and caches answers in memory.

Your data (history, followed channels, groups, settings, watch time) stays in the browser's
localStorage. The backup file works with the Android and iPhone apps. The server keeps no logs of
what anyone watches.

## Features

- Home (For you, Music, Gaming, News, Movies, Live, Popular, Podcasts), search with filters and suggestions
- Player with qualities up to 4K/8K, audio tracks, subtitles plus a second subtitle line, speed,
  chapters, seek-bar previews, SponsorBlock, picture-in-picture, theater mode, keyboard shortcuts,
  Media Session, resume, loop and autoplay
- Queue, playlists and mixes; a mini player that survives navigation
- Comments with replies, transcripts with search, downloads (video up to 1080p via ffmpeg, or audio)
- Channels with every tab, posts and sorting; follow channels without an account, channel groups, and an RSS feed
- Hidden words, blocked channels, "not interested", hide Shorts, daily watch-time limit and stats
- Optional Google sign-in (YouTube Data API, in the browser): your playlists, liked videos, like,
  subscribe, and import your subscriptions. Google Takeout `subscriptions.csv` import works too.
- English and Thai, light and dark themes, installable PWA with a share target

Some videos can't be streamed through the server: YouTube cuts the stream off. Those play in
YouTube's embedded player, controlled through its IFrame API so history, SponsorBlock, chapters,
autoplay and JengTube's captions still work. Settings lets you use YouTube's player for every video.

## Run it

```sh
cp .env.example .env      # optional, see below
docker compose up -d --build
```

The app listens on `127.0.0.1:8092`. Put it behind a reverse proxy or a Cloudflare tunnel for HTTPS.

### Settings (`.env`)

| Variable | What it does |
| --- | --- |
| `GOOGLE_CLIENT_ID` | The OAuth client ID for Google sign-in. Leave it empty to turn sign-in off. |
| `PROXY_SECRET` | Any long random string. It keeps video links valid across restarts; without it they last until the next restart. |

### Google sign-in

1. In Google Cloud Console, turn on the **YouTube Data API v3** in a project.
2. Set up the OAuth consent screen with the scope `https://www.googleapis.com/auth/youtube`.
3. Create an OAuth client ID of type **Web application** and add your site, for example
   `https://jengtube.songnam.xyz`, under *Authorized JavaScript origins*. No redirect URI is needed.
4. Put the client ID in `.env` as `GOOGLE_CLIENT_ID` and restart.

Tokens stay in the browser. The server never sees them.

## Develop

```sh
cd server && npm install && npm run dev     # API on :8093
cd web && npm install && npm run dev        # Vite on :5173, forwards /api to :8093
```

`npm run build` in each folder makes a production build. The Dockerfile builds both.

## Layout

```
server/src/index.ts      routes, static files, SPA fallback
server/src/yt.ts         YouTube: search, videos, streams, comments, channels, playlists, feeds
server/src/media.ts      video proxy, HLS rewriting, DASH manifests, captions, downloads
server/src/normalize.ts  turns youtubei.js objects into plain items
web/src/player/          the player, its controls, captions and state
web/src/pages/           Home, Search, Watch, Channel, Playlist, Subscriptions, Library, Settings
web/src/lib/             API client, stores, i18n, Google, backup, SponsorBlock
web/public/              privacy, terms and about pages, icons, manifest
```

## Legal

JengTube isn't affiliated with YouTube or Google. Read the [Privacy Policy](web/public/privacy.html)
and the [Terms of Service](web/public/terms.html).
