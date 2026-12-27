import { useEffect, useRef } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';

export const isApp = import.meta.env.MODE === 'app';
export const isAndroid = isApp && Capacitor.isNativePlatform();

// Links other people open must carry the website's address, not the app's internal one
export const WEB_ORIGIN = isApp ? import.meta.env.VITE_SITE : window.location.origin;

// Android sends /api natively to the website's address. On Windows, desktop/main.js forwards the relative path.
export const API_ORIGIN = isAndroid ? import.meta.env.VITE_SITE : import.meta.env.VITE_API_URL || '';

const AppTheme = isAndroid ? registerPlugin('AppTheme') : null;

// Colours what surrounds the page: Android's bars, the Windows title bar, a phone browser's toolbar
export function applySystemTheme(theme) {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]').content = bg;
  AppTheme?.set({ dark: theme === 'dark' });
}

// ── Android Back button: closes the top-most open layer, else goes back, else leaves the app ──
const layers = [];

export function useBackClose(onClose, open = true) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!open) return undefined;
    const close = () => ref.current?.();
    layers.push(close);
    return () => { layers.splice(layers.indexOf(close), 1); };
  }, [open]);
}

export async function listenForBack() {
  if (!isAndroid) return;
  const { App } = await import('@capacitor/app');
  App.addListener('backButton', ({ canGoBack }) => {
    if (layers.length) layers.at(-1)();
    else if (canGoBack && !['/', '/auth'].includes(window.location.pathname)) window.history.back();
    else App.minimizeApp();
  });
}
