import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import api from '../api/client.js';
import { isAndroid, isApp } from '../lib/platform.js';
import { forgetLock } from '../lib/lock.js';
import { eraseDevice, startSync, stopSync } from '../offline/sync.js';

const AuthContext = createContext(null);
export const LAST_USER = 'ns_last_user';
const SIGN_OUT = 'ns_sign_out'; // signed out without a connection: the server still has to hear it

export function AuthProvider({ children }) {
  const [status, setStatus] = useState('loading'); // 'loading' | 'unauthenticated' | 'authenticated'
  const [username, setUsername] = useState(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    // Drop the pre-cookie token left behind by older versions of the app
    try { localStorage.removeItem('ns_token'); } catch { /* storage unavailable */ }

    // Otherwise the next start would sign the same person in again
    if (localStorage.getItem(SIGN_OUT)) {
      setStatus('unauthenticated');
      api.post('/auth/logout').then(() => localStorage.removeItem(SIGN_OUT)).catch(() => {});
      return;
    }

    // With no known user, the app shows the sign-in screen at once: the server can take 30 s to wake up.
    // It still asks, because the phone may have closed before saving the name of someone who is signed in.
    const waiting = !isApp || !!localStorage.getItem(LAST_USER);
    if (!waiting) setStatus('unauthenticated');
    // The apps open with the notes on the device and ask the server meanwhile
    else if (isApp) {
      const last = localStorage.getItem(LAST_USER);
      startSync(last); setUsername(last); setStatus('authenticated');
    }

    api.post('/auth/session/verify')
      .then(data => {
        if (data.valid) {
          if (isApp) startSync(data.username);
          setUsername(data.username); setStatus('authenticated');
          try { localStorage.setItem(LAST_USER, data.username); } catch { /* ignore */ }
        } else if (waiting) { stopSync(); setStatus('unauthenticated'); }
      })
      .catch((err) => {
        if (!waiting) return; // a late answer must not sign out someone who has just signed in
        // No connection is not the same as signed out: let the last user reach the encrypted offline vault.
        // Every other page still needs the server, and the vault itself asks for the master password.
        const last = (() => { try { return localStorage.getItem(LAST_USER); } catch { return null; } })();
        if (last && (navigator.onLine === false || err === 'Network Error')) {
          setUsername(last); setOffline(true); setStatus('authenticated');
        } else if (!isApp) setStatus('unauthenticated');
      });
  }, []);

  useEffect(() => {
    const handler = () => { stopSync(); setStatus('unauthenticated'); setUsername(null); };
    window.addEventListener('auth:expired', handler);
    return () => window.removeEventListener('auth:expired', handler);
  }, []);

  // The server has already set the session cookie by the time this runs
  const login = useCallback((user) => {
    if (isApp) startSync(user);
    setUsername(user);
    setOffline(false);
    try { localStorage.removeItem(SIGN_OUT); localStorage.setItem(LAST_USER, user); } catch { /* ignore */ }
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    if (isApp) await eraseDevice().catch(() => {}); // before the sign-out: an answer of 401 would leave the notes here
    await api.post('/auth/logout').catch(() => { try { localStorage.setItem(SIGN_OUT, '1'); } catch { /* ignore */ } });
    // The PIN belongs to the person who set it
    if (isApp && !isAndroid) { await forgetLock().catch(() => {}); localStorage.removeItem('ns_pin_offered'); }
    try { localStorage.removeItem(LAST_USER); } catch { /* ignore */ }
    // Signing out removes this device's encrypted vault copy too, for shared computers
    if (username) import('../vault/lib/offlineStore.js').then(m => m.offlineStore.clear(username)).catch(() => {});
    setUsername(null);
    setStatus('unauthenticated');
  }, [username]);

  return (
    <AuthContext.Provider value={{ status, username, offline, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
