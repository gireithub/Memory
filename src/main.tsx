import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initPwaUpdater } from './core/pwaUpdater';
import './index.css';

// Register offline PWA service worker in production builds with update notifications
if (import.meta.env.PROD) {
  initPwaUpdater(registerSW);
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
