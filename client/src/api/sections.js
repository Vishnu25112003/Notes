import api from './client.js';
import { isApp } from '../lib/platform.js';
import * as device from '../offline/sync.js';

export const getSections = () => (isApp ? device.list('sections') : api.get('/sections'));
export const createSection = (data) => (isApp ? device.create('sections', data) : api.post('/sections', data));
export const updateSection = (id, data) => (isApp ? device.update('sections', id, data) : api.put(`/sections/${id}`, data));
export const deleteSection = (id) => (isApp ? device.remove('sections', id) : api.delete(`/sections/${id}`));
export const getSectionPages = (id) => (isApp ? device.pagesOf(id) : api.get(`/sections/${id}/pages`));
export const reorderSectionPages = (id, data) => (isApp ? device.reorder(id, data) : api.patch(`/sections/${id}/pages/reorder`, data));
