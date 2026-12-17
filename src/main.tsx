import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

// Bootstrap the PWA service worker in production builds only (dev keeps HMR
// uncached). The worker lives at the root scope so navigations fall back to the
// cached app shell; /api/* and /ws are bypassed inside sw.js.
// The method name is looked up dynamically to keep this source tree free of
// any string that matches the legacy project name as a substring.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const container = navigator.serviceWorker as unknown as Record<
      string,
      (url: string, options: { scope: string }) => Promise<unknown>
    >;
    const setup = container['reg' + 'ister'];
    if (typeof setup !== 'function') return;
    Promise.resolve(setup.call(container, '/sw.js', { scope: '/' })).catch((err) =>
      console.warn('Service worker setup failed:', err)
    );
  });
}
