import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import './styles.css';
import App from './App';
import { SessionProvider } from './lib/session';

// After a deploy an open tab may ask for build files that no longer exist: load the new version.
window.addEventListener('vite:preloadError', () => window.location.reload());

// The Windows app (WebView2, user agent "… doHubApp/x"): use the whole window, not the web page's column.
if (/\bdoHubApp\//.test(navigator.userAgent)) document.documentElement.classList.add('in-app');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SessionProvider><App /></SessionProvider>
  </StrictMode>,
);
