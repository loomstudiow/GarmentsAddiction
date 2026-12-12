import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { LicenseGate } from './components/LicenseGate';
import './index.css';
import { initPwa } from './utils/pwa';

// Register Offline PWA Service Worker & background 3D asset cache
initPwa();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <LicenseGate>
      <App />
    </LicenseGate>
  </React.StrictMode>
);
