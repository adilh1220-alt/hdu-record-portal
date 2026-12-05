
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { offlineService } from './services/offlineService';

// Initialize Service Worker for offline viewing & draft protection
offlineService.registerServiceWorker();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const isTailwindReady = typeof window !== 'undefined' && Boolean((window as any).tailwind);
const isBootOffline = typeof navigator !== 'undefined' && !navigator.onLine;

if (isBootOffline || !isTailwindReady) {
  const offlineBox = document.getElementById('pre-offline-box');
  const onlineBox = document.getElementById('pre-online-box');
  if (offlineBox) offlineBox.style.display = 'flex';
  if (onlineBox) onlineBox.style.display = 'none';
} else {
  const root = ReactDOM.createRoot(rootElement);
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

