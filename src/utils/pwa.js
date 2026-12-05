/**
 * Offline PWA Manager for GarmentsAddiction
 * Handles Service Worker registration, background 3D model precaching,
 * online/offline status, and cross-platform install prompts (Android, Desktop, iOS).
 */

let deferredInstallPrompt = null;
let swRegistration = null;
const listeners = new Set();

const state = {
  canInstall: false,
  isStandalone: false,
  isIOS: false,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  offlineReady: false,
  cacheProgress: 0
};

function notify() {
  const snapshot = { ...state };
  listeners.forEach((cb) => {
    try {
      cb(snapshot);
    } catch (e) {}
  });
}

export function subscribePwa(cb) {
  listeners.add(cb);
  cb({ ...state });
  return () => listeners.delete(cb);
}

export function getPwaState() {
  return { ...state };
}

export async function promptPwaInstall() {
  if (!deferredInstallPrompt) return false;
  try {
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    state.canInstall = false;
    notify();
    return outcome === 'accepted';
  } catch (e) {
    return false;
  }
}

export function triggerOfflineAssetCaching() {
  if (!swRegistration) return;
  const target = swRegistration.active || navigator.serviceWorker?.controller;
  if (target) {
    target.postMessage({ type: 'CACHE_ALL_MODELS' });
  }
}

export function initPwa() {
  if (typeof window === 'undefined') return;

  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator.standalone === true;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent || '') && !window.MSStream;

  state.isStandalone = Boolean(isStandalone);
  state.isIOS = Boolean(isIOS);
  state.isOnline = navigator.onLine;
  notify();

  window.addEventListener('online', () => {
    state.isOnline = true;
    notify();
  });

  window.addEventListener('offline', () => {
    state.isOnline = false;
    notify();
  });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    state.canInstall = true;
    notify();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    state.canInstall = false;
    state.isStandalone = true;
    notify();
  });

  if ('serviceWorker' in navigator) {
    if (import.meta.env.DEV) {
      // Unregister any stale dev service worker so Vite HMR & source updates are never cached
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((r) => r.unregister().catch(() => {}));
      }).catch(() => {});
      return;
    }

    navigator.serviceWorker.addEventListener('message', (event) => {
      const data = event.data || {};
      if (data.type === 'OFFLINE_CACHE_PROGRESS') {
        state.cacheProgress = data.progress || 0;
        state.offlineReady = Boolean(data.ready);
        notify();
      }
    });

    const base = import.meta.env.BASE_URL || './';
    const swUrl = base.endsWith('/') ? `${base}sw.js` : `${base}/sw.js`;

    navigator.serviceWorker
      .register(swUrl, { scope: base })
      .then((reg) => {
        swRegistration = reg;

        const requestStatusAndWarmCache = () => {
          const worker = reg.active || navigator.serviceWorker.controller;
          if (!worker) return;
          worker.postMessage({ type: 'GET_OFFLINE_STATUS' });
          // Defer background caching until initial 3D studio assets finish loading so mobile bandwidth & CPU stay unobstructed
          const startWarm = () => {
            setTimeout(() => {
              if (navigator.onLine && !state.offlineReady) {
                worker.postMessage({ type: 'CACHE_ALL_MODELS' });
              }
            }, 8000);
          };
          if (document.readyState === 'complete') {
            startWarm();
          } else {
            window.addEventListener('load', startWarm, { once: true });
          }
        };

        if (reg.active) {
          requestStatusAndWarmCache();
        }
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'activated') {
              requestStatusAndWarmCache();
            }
          });
        });
      })
      .catch((err) => {
        console.warn('Service Worker registration note:', err);
      });
  }
}
