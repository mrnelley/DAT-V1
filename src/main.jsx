import React from 'react';
import { createRoot } from 'react-dom/client';
import WorkspaceApp from './workspace/WorkspaceApp.jsx';
import { metricStore } from './features/metric-entry/hostedStore.js';
import './workspace/workspace.css';

createRoot(document.getElementById('root')).render(
  <React.StrictMode><WorkspaceApp store={metricStore} /></React.StrictMode>,
);

// Retire the old cache-first shell so releases and authenticated requests use the network.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistration('/').then(registration => registration?.update()).catch(error => {
    console.warn('Could not update the previous Compass service worker.', error);
  });
}
