import axios from 'axios';
import { API_ORIGIN } from '../lib/platform.js';

// Same-origin in every environment: Vite proxies /api in dev, Vercel rewrites /api to Render in production.
// The session lives in an httpOnly cookie, so no token is ever readable from JavaScript.
const api = axios.create({ baseURL: `${API_ORIGIN}/api` });

api.interceptors.response.use(
  r => r.data,
  e => {
    if (e.response?.status === 401) {
      window.dispatchEvent(new Event('auth:expired'));
    }
    return Promise.reject(e.response?.data?.error || e.message);
  }
);

export default api;
