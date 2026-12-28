import { registerPlugin } from '@capacitor/core';
import { isAndroid } from './platform.js';

const AppFiles = isAndroid ? registerPlugin('AppFiles') : null;

// Without the "data:…," in front
export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// Downloads don't work inside the Android app, so there the file goes to the share sheet
export async function saveFile(blob, filename) {
  if (AppFiles) return AppFiles.share({ name: filename, type: blob.type.split(';')[0], data: await blobToBase64(blob) });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const MAX_SIDE = 2560;

// Phone photos can be over the server's 10 MB limit, and far larger than any screen
export async function shrinkPhoto(file) {
  if (file.size < 2 * 1024 * 1024 || file.type === 'image/gif') return file;
  try {
    const picture = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // JPEG has no transparency
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file; // a format this browser can't read: the server decides
  }
}
