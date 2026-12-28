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

// ── A share link opened from another app (Android) or clicked inside the Windows app (desktop/main.js) ──
export function listenForLinks(open) {
  const go = url => {
    const path = new URL(url).pathname;
    if (/^\/shared\/(note|page|section)\/[0-9a-f]{24}$/.test(path)) open(path);
  };
  const onOpen = e => go(e.detail);
  window.addEventListener('app:open', onOpen);
  const fresh = window.location.pathname === '/'; // the link that started the app counts once, not after a reload
  const listener = isAndroid && import('@capacitor/app').then(async ({ App }) => {
    const launch = fresh && await App.getLaunchUrl();
    if (launch?.url) go(launch.url);
    return App.addListener('appUrlOpen', ({ url }) => go(url));
  });
  return () => {
    window.removeEventListener('app:open', onOpen);
    if (listener) listener.then(l => l.remove());
  };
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
