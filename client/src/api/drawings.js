import api from './client.js';
import { isApp } from '../lib/platform.js';
import * as device from '../offline/sync.js';

export const createDrawing = (data) => (isApp ? device.create('drawings', data) : api.post('/drawings', data));
export const getDrawing = (id) => (isApp ? device.get('drawings', id) : api.get(`/drawings/${id}`));
// `from`: the version the editor was showing, for the apps to notice changes made elsewhere
export const updateDrawing = (id, data, from) => (isApp ? device.update('drawings', id, data, from) : api.put(`/drawings/${id}`, data));
export const exportDrawing = (id, data) => (isApp ? device.exportDrawing(id, data.pngBase64) : api.post(`/drawings/${id}/export`, data));
export const deleteDrawing = (id) => (isApp ? device.remove('drawings', id) : api.delete(`/drawings/${id}`));
