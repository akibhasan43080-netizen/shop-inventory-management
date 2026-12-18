import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { enforceRuntimeGate } from './utils/runtimeGate';
import { purgeLegacyFirestoreIndexedDbCaches } from './utils/offlinePersistence';

// Enable PWA Service Worker & Installability
const ENABLE_PWA = true;

if (typeof window !== 'undefined') {
  // Automatically clear stale local Firestore IndexedDB caches left by older builds (preserves logins & Cloud Firestore)
  void purgeLegacyFirestoreIndexedDbCaches();
  try {
    const desc =
      Object.getOwnPropertyDescriptor(window, 'fetch') ||
      Object.getOwnPropertyDescriptor(Window.prototype, 'fetch');
    if (desc && desc.get && !desc.set && desc.configurable !== false) {
      let activeFetch = window.fetch;
      Object.defineProperty(window, 'fetch', {
        configurable: true,
        enumerable: true,
        get: () => activeFetch,
        set: (fn) => {
          if (typeof fn === 'function') {
            activeFetch = fn;
          }
        },
      });
    }
  } catch {
    // Ignore if window.fetch is non-configurable
  }

  if (ENABLE_PWA) {
    // Capture early beforeinstallprompt events before React finishes mounting
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      (window as unknown as { __arshodDeferredPwaPrompt?: Event }).__arshodDeferredPwaPrompt = e;
      window.dispatchEvent(new CustomEvent('arshod-pwa-prompt-ready'));
    });

    window.addEventListener('appinstalled', () => {
      (window as unknown as { __arshodDeferredPwaPrompt?: Event | null }).__arshodDeferredPwaPrompt = null;
    });

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        const hadController = Boolean(navigator.serviceWorker.controller);
        let reloadedForSwUpdate = false;

        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!hadController || reloadedForSwUpdate) return;
          reloadedForSwUpdate = true;
          window.location.reload();
        });

        navigator.serviceWorker
          .register('/sw.js', { updateViaCache: 'none' })
          .then((reg) => {
            void reg.update().catch(() => {});
            let lastCheckMs = Date.now();
            const checkForSwUpdate = () => {
              if (navigator.onLine === false) return;
              const now = Date.now();
              if (now - lastCheckMs < 60_000) return;
              lastCheckMs = now;
              void reg.update().catch(() => {});
            };
            window.addEventListener('online', checkForSwUpdate);
            document.addEventListener('visibilitychange', () => {
              if (document.visibilityState === 'visible') {
                checkForSwUpdate();
              }
            });
          })
          .catch((err) => {
            console.warn('Service worker registration failed:', err);
          });
      });
    }
  }
}

if (enforceRuntimeGate()) {
  createRoot(document.getElementById('root')!).render(<App />);
}
