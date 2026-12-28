import axios from 'axios';
import { API_ORIGIN, isAndroid } from '../lib/platform.js';

// Same-origin in every environment: Vite proxies /api in dev, Vercel rewrites /api to Render in production.
// The session lives in an httpOnly cookie, so no token is ever readable from JavaScript.
const api = axios.create({ baseURL: `${API_ORIGIN}/api` });

// Names this phone in the device list and asks for the longer app sign-in. On Windows, desktop/main.js does it.
if (isAndroid) {
  const model = navigator.userAgent.match(/Android [^;]*; ([^;)]+?)(?: Build|\)|;)/)?.[1];
  api.defaults.headers.common['X-Notespace-App'] = encodeURIComponent(`Android app${model ? ` on ${model}` : ''}`);
}

api.interceptors.response.use(
  r => r.data,
  e => {
    if (e.response?.status === 401) {
      window.dispatchEvent(new Event('auth:expired'));
    }
    return Promise.reject(e.config?.raw ? e : e.response?.data?.error || e.message);
  }
);

export const isOffline = e => !navigator.onLine || e === 'Network Error';

// Reads wait for note saves already on the way, so a list or note opened right after leaving an editor is never old
const saves = new Set();
export function save(url, data) {
  const sent = api.put(url, data);
  saves.add(sent);
  const done = () => saves.delete(sent);
  sent.then(done, done);
  return sent;
}
api.interceptors.request.use(async config => {
  while (config.method === 'get' && saves.size) {
    await Promise.allSettled(saves);
    await new Promise(r => setTimeout(r)); // lets a waiting newer save start first
  }
  return config;
});

export default api;
