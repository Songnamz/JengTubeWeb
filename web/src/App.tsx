import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout, openLinkOrSearch } from './components/Layout';
import { Toasts, Spinner, Center, Empty } from './components/ui';
import { GlobalPlayer } from './player/Player';
import { applyTheme, useSettings } from './lib/store';
import { useT } from './lib/i18n';
import Home from './pages/Home';

const Search = lazy(() => import('./pages/Search'));
const Watch = lazy(() => import('./pages/Watch'));
const Channel = lazy(() => import('./pages/Channel'));
const Playlist = lazy(() => import('./pages/Playlist'));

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
