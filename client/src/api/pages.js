import api, { save } from './client.js';
import { isApp } from '../lib/platform.js';
import * as device from '../offline/sync.js';

export const createPage = (data) => (isApp ? device.create('pages', data) : api.post('/pages', data));
export const getPage = (id) => (isApp ? device.get('pages', id) : api.get(`/pages/${id}`));
// `from`: the version the editor was showing, for the apps to notice changes made elsewhere
export const updatePage = (id, data, from) => (isApp ? device.update('pages', id, data, from) : save(`/pages/${id}`, data));
export const deletePage = (id) => (isApp ? device.remove('pages', id) : api.delete(`/pages/${id}`));
