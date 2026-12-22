/**
 * Online Application Service Worker Cleanup
 * Ensures returning users always receive fresh live builds and live Google Auth checks.
 */

const listeners = new Set();

const state = {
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

export function triggerOfflineAssetCaching() {}

export function initPwa() {
  if (typeof window === 'undefined') return;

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

  // Unregister any legacy offline Service Workers so online Google Auth & revocations always run live
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        regs.forEach((reg) => reg.unregister().catch(() => {}));
      })
      .catch(() => {});
  }
}
