import Header from './components/Header.jsx';
import Docs from './pages/Docs.jsx';
import Explore from './pages/Explore.jsx';
import Integrate from './pages/Integrate.jsx';
import Launch from './pages/Launch.jsx';
import Portfolio from './pages/Portfolio.jsx';
import TokenPage from './pages/TokenPage.jsx';
import { RouterProvider, useRoute } from './router.jsx';
import { LaunchpadProvider, ToastProvider, WalletProvider } from './state.jsx';

function Routes() {
  const { path } = useRoute();
  if (path.startsWith('/token/')) return <TokenPage token={path.slice('/token/'.length)} />;
  if (path === '/launch') return <Launch />;
  if (path === '/portfolio') return <Portfolio />;
  if (path === '/docs') return <Docs />;
  if (path === '/integrate') return <Integrate />;
  return <Explore />;
}

export default function App() {
  return (
    <RouterProvider>
      <ToastProvider>
        <WalletProvider>
          <LaunchpadProvider>
            <Header />
            <main className="main">
              <Routes />
            </main>
            <footer className="footer">
              crypto_junkie · trading involves risk · not affiliated with PancakeSwap or Genius.fun
            </footer>
          </LaunchpadProvider>
        </WalletProvider>
      </ToastProvider>
    </RouterProvider>
  );
}
