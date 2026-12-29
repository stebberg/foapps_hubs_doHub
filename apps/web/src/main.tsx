import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import './styles.css';
import App from './App';
import { SessionProvider } from './lib/session';

// iPhone/iPad: iOS zooms into a text field whose text is under 16px when it gets focus, and the page then has to be
// zoomed out by hand. maximum-scale=1 stops that; Safari still lets you pinch to zoom.
if (/iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) {
  const vp = document.querySelector('meta[name="viewport"]');
  const content = vp?.getAttribute('content') ?? '';
  if (vp && !content.includes('maximum-scale')) vp.setAttribute('content', `${content}, maximum-scale=1`);
}

// After a deploy an open tab may ask for build files that no longer exist: load the new version.
window.addEventListener('vite:preloadError', () => window.location.reload());

// The Windows app (WebView2, user agent "… doHubApp/x"): use the whole window, not the web page's column.
if (/\bdoHubApp\//.test(navigator.userAgent)) document.documentElement.classList.add('in-app');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider><App /></SessionProvider>
  </StrictMode>,
);
