import api, { save } from './client.js';
import { isApp } from '../lib/platform.js';
import * as device from '../offline/sync.js';

export const createPage = (data) => (isApp ? device.create('pages', data) : api.post('/pages', data));
export const getPage = (id) => (isApp ? device.get('pages', id) : api.get(`/pages/${id}`));
export const updatePage = (id, data) => (isApp ? device.update('pages', id, data) : save(`/pages/${id}`, data));
export const deletePage = (id) => (isApp ? device.remove('pages', id) : api.delete(`/pages/${id}`));
