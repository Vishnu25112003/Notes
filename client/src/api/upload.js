import api from './client.js';
import { shrinkPhoto } from '../lib/files.js';
import { isApp } from '../lib/platform.js';
import { addImage } from '../offline/store.js';

const LIMIT = 10 * 1024 * 1024; // the server's own limit

// In the apps an image of your own note is kept on the device and uploaded with the note. In a note someone shared with
// you it must be online at once, because everyone else sees it.
export async function uploadImage(file, { shared = false } = {}) {
  const small = await shrinkPhoto(file);
  if (isApp && !shared) {
    if (small.size > LIMIT) throw 'The image is larger than 10 MB';
    return addImage(small);
  }
  const form = new FormData();
  form.append('image', small);
  const data = await api.post('/upload/image', form);
  return data.url;
}
