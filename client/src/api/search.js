import api from './client.js';
import { isApp } from '../lib/platform.js';
import * as device from '../offline/sync.js';

export const search = (q) => (isApp ? device.search(q) : api.get(`/search?q=${encodeURIComponent(q)}`));
