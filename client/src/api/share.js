import api, { save } from './client.js';
import { isApp } from '../lib/platform.js';
import { lastCopy } from '../offline/sync.js';

// Receiver
const list = () => api.get('/share/shared-with-me');
export const getSharedWithMe = () => (isApp ? lastCopy('list', list) : list());
export const resolveShared = (type, id) => api.get(`/share/${type}/${id}`);
// To open it: without a connection the apps show the last copy, to read only
export const openShared = (type, id) => (isApp ? lastCopy(`${type}/${id}`, () => resolveShared(type, id), res => res.status === 'ok') : resolveShared(type, id));
export const saveShared = (type, id, data) => save(`/share/${type}/${id}/content`, data);
export const requestAccess = (type, id) => api.post(`/share/${type}/${id}/request`);
export const cloneShared = (type, id) => api.post(`/share/${type}/${id}/clone`);
export const createSharedSectionPage = (id, data) => api.post(`/share/section/${id}/pages`, data);

// Owner
export const getPendingRequestCount = () => api.get('/share/requests/count');
export const getShareSettings = (type, id) => api.get(`/share/${type}/${id}/settings`);
export const updateShareSettings = (type, id, data) => api.put(`/share/${type}/${id}/settings`, data);
export const addShareUser = (type, id, username) => api.post(`/share/${type}/${id}/users`, { username });
export const removeShareUser = (type, id, userId) => api.delete(`/share/${type}/${id}/users/${userId}`);
export const approveRequest = (type, id, userId) => api.post(`/share/${type}/${id}/requests/${userId}/approve`);
export const denyRequest = (type, id, userId) => api.delete(`/share/${type}/${id}/requests/${userId}`);
