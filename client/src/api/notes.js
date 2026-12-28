import api, { save } from './client.js';
import { isApp } from '../lib/platform.js';
import * as device from '../offline/sync.js';

export const getNotes = () => (isApp ? device.list('notes') : api.get('/notes'));
export const createNote = (data) => (isApp ? device.create('notes', data) : api.post('/notes', data));
export const getNote = (id) => (isApp ? device.get('notes', id) : api.get(`/notes/${id}`));
// `from`: the version the editor was showing, for the apps to notice changes made elsewhere
export const updateNote = (id, data, from) => (isApp ? device.update('notes', id, data, from) : save(`/notes/${id}`, data));
export const deleteNote = (id) => (isApp ? device.remove('notes', id) : api.delete(`/notes/${id}`));
