import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout, openLinkOrSearch } from './components/Layout';
import { Toasts, Spinner, Center, Empty } from './components/ui';
import { GlobalPlayer } from './player/Player';
import { applyTheme, useSettings } from './lib/store';
import { useGoogle } from './lib/google';
import { useT } from './lib/i18n';
import Home from './pages/Home';

const Search = lazy(() => import('./pages/Search'));
const Watch = lazy(() => import('./pages/Watch'));
const Channel = lazy(() => import('./pages/Channel'));
const Playlist = lazy(() => import('./pages/Playlist'));
const Subscriptions = lazy(() => import('./pages/Subscriptions'));
const Settings = lazy(() => import('./pages/Settings'));
const Library = lazy(() => import('./pages/Library'));
const History = lazy(() => import('./pages/Library').then((m) => ({ default: m.History })));
const Saved = lazy(() => import('./pages/Library').then((m) => ({ default: m.Saved })));
const Liked = lazy(() => import('./pages/Library').then((m) => ({ default: m.Liked })));
const MyPlaylist = lazy(() => import('./pages/Library').then((m) => ({ default: m.MyPlaylist })));
const WatchTime = lazy(() => import('./pages/Library').then((m) => ({ default: m.WatchTimePage })));

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5 * 60 * 1000, gcTime: 30 * 60 * 1000, retry: 1, refetchOnWindowFocus: false } },
});

/** Opens links shared to the installed app, and youtube.com-style paths. */
function Share() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  useEffect(() => {
    const text = [params.get('url'), params.get('text'), params.get('title')].filter(Boolean).join(' ');
    const link = text.match(/https?:\/\/\S+/)?.[0] ?? text;
    if (link) openLinkOrSearch(link, (to) => navigate(to, { replace: true }));
    else navigate('/', { replace: true });
  }, [params, navigate]);
  return (
    <Center>
      <Spinner />
    </Center>
  );
}

function YouTubePath() {
  const loc = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const m = loc.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]{11})/);
    if (m) navigate(`/watch?v=${m[1]}`, { replace: true });
    else if (loc.pathname.startsWith('/@')) navigate(`/channel/${encodeURIComponent(decodeURIComponent(loc.pathname.slice(1)))}`, { replace: true });
  }, [loc, navigate]);
  return null;
}

function NotFound() {
  const t = useT();
  const loc = useLocation();
  if (/^\/(shorts|live|embed)\/|^\/@/.test(loc.pathname)) return <YouTubePath />;
  return <Empty icon="info" title={t('Page not found')} />;
}

function Effects() {
  const theme = useSettings((s) => s.theme);
  const language = useSettings((s) => s.language);
  useEffect(() => {
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = matchMedia('(prefers-color-scheme: light)');
    const on = () => applyTheme('system');
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [theme]);
  useEffect(() => {
    document.documentElement.lang = language;
    queryClient.invalidateQueries();
  }, [language]);
  useEffect(() => {
    fetch('/config.json')
      .then((r) => (r.ok ? r.json() : {}))
      .then((c: any) => useGoogle.getState().setClientId(c.googleClientId || undefined))
      .catch(() => {});
  }, []);
  return null;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Effects />
        <Layout>
          <Suspense
            fallback={
              <Center>
                <Spinner />
              </Center>
            }
          >
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/search" element={<Search />} />
              <Route path="/results" element={<Search />} />
              <Route path="/watch" element={<Watch />} />
              <Route path="/channel/:id" element={<Channel />} />
              <Route path="/playlist" element={<Playlist />} />
              <Route path="/subscriptions" element={<Subscriptions />} />
              <Route path="/you" element={<Library />} />
              <Route path="/history" element={<History />} />
              <Route path="/saved" element={<Saved />} />
              <Route path="/liked" element={<Liked />} />
              <Route path="/my-playlist/:id" element={<MyPlaylist />} />
              <Route path="/watch-time" element={<WatchTime />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/share" element={<Share />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </Layout>
        <GlobalPlayer />
        <Toasts />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
