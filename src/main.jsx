import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { GoogleAuthGate } from './components/GoogleAuthGate';
import './index.css';
import { initPwa } from './utils/pwa';

// Unregister legacy offline service workers so Google Auth access stays live online
initPwa();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <GoogleAuthGate>
      <App />
    </GoogleAuthGate>
  </React.StrictMode>
);
