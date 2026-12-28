import api from './client.js';
import { shrinkPhoto } from '../lib/files.js';

export async function uploadImage(file) {
  const form = new FormData();
  form.append('image', await shrinkPhoto(file));
  const data = await api.post('/upload/image', form);
  return data.url;
}
