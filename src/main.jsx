import React, { Suspense, lazy } from 'react';
import ReactDOM from 'react-dom/client';
import { GoogleAuthGate } from './components/GoogleAuthGate';
import './index.css';
import { initPwa } from './utils/pwa';

const App = lazy(() => import('./App'));

// Unregister legacy offline service workers so Google Auth access stays live online
initPwa();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <GoogleAuthGate>
      <Suspense
        fallback={
          <div className="min-h-screen w-full bg-gray-50 dark:bg-[#0d0e13] text-gray-900 dark:text-white flex flex-col items-center justify-center p-6">
            <div className="size-10 rounded-full border-2 border-brand-500/30 border-t-brand-500 animate-spin mb-3" />
            <p className="text-xs font-bold tracking-wide">Loading GarmentsAddiction Studio...</p>
          </div>
        }
      >
        <App />
      </Suspense>
    </GoogleAuthGate>
  </React.StrictMode>
);
