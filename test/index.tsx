import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css'; // CRITICAL: Mandatory for Tailwind CSS v4 styles
import App from './App';

// Global error and unhandled-rejection overlay lives in index.html (one handler, safe DOM). LOG-10

const rootElement = document.getElementById('root');
const splashScreen = document.getElementById('splash-screen');

if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

// Add logic to hide splash screen after app is mounted
if (splashScreen) {
  setTimeout(() => {
    splashScreen.classList.add('fade-out');
    setTimeout(() => {
      splashScreen.style.display = 'none';
    }, 500);
  }, 500);
}
