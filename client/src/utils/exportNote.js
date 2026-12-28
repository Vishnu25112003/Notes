import { generateHTML } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import TurndownService from 'turndown';
import { ImageBlock } from '../components/editor/ImageBlock.js';
import { saveFile } from '../lib/files.js';
import { DrawingBlock } from '../components/editor/DrawingBlock.js';
import { imageUrl, isWaiting, publicUrl } from '../offline/store.js';

const EXTENSIONS = [StarterKit, Underline, TextStyle, Color, ImageBlock, DrawingBlock];

function safeFilename(title) {
  return (title || 'Untitled').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 80) || 'Untitled';
}

// TipTap JSON -> clean HTML (drawings replaced by their exported PNG)
export function noteToHTML(content) {
  if (!content || !content.type) return '';
  const doc = new DOMParser().parseFromString(generateHTML(content, EXTENSIONS), 'text/html');
  doc.querySelectorAll('div[data-type="drawingBlock"]').forEach(div => {
    const url = div.getAttribute('exporturl') || div.getAttribute('exportUrl');
    if (url) {
      const img = doc.createElement('img');
      img.src = url;
      const w = div.getAttribute('data-width');
      img.style.cssText = `width:${w || '100%'};max-width:100%;border-radius:6px;`;
      div.replaceWith(img);
    } else {
      div.remove();
    }
  });
  doc.querySelectorAll('img').forEach(img => { img.style.maxWidth = '100%'; img.src = publicUrl(img.getAttribute('src')); });
  return doc.body.innerHTML;
}

// DOC and Markdown files point to the pictures on the internet
function needsOnlineImages(html) {
  if ([...new DOMParser().parseFromString(html, 'text/html').images].some(img => isWaiting(img.getAttribute('src')))) {
    throw new Error('PICTURES NOT UPLOADED YET: CONNECT TO THE INTERNET, OR USE PDF');
  }
  return html;
}

export function noteToText(title, content) {
  const html = noteToHTML(content);
  const el = document.createElement('div');
  el.style.cssText = 'position:absolute;left:-9999px;top:0;width:700px;';
  el.innerHTML = html;
  document.body.appendChild(el);
  const body = el.innerText.trim();
  document.body.removeChild(el);
  return `${title || 'Untitled'}\n\n${body}`;
}

export function noteToMarkdown(title, content) {
  const html = needsOnlineImages(noteToHTML(content));
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
  const md = turndown.turndown(html);
  return `# ${title || 'Untitled'}\n\n${md}\n`;
}

export function exportTxt(title, content) {
  return saveFile(new Blob([noteToText(title, content)], { type: 'text/plain;charset=utf-8' }), `${safeFilename(title)}.txt`);
}

export function exportMarkdown(title, content) {
  return saveFile(new Blob([noteToMarkdown(title, content)], { type: 'text/markdown;charset=utf-8' }), `${safeFilename(title)}.md`);
}

const DOC_STYLES = `
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #1a1a2e; line-height: 1.6; }
  h1.note-title { font-size: 26pt; margin-bottom: 4pt; }
  hr.title-rule { border: none; border-top: 1.5pt solid #7c6cff; margin-bottom: 14pt; }
  img { max-width: 100%; }
  blockquote { border-left: 3pt solid #7c6cff; margin-left: 0; padding-left: 12pt; color: #444; }
  pre { background: #f4f4f8; padding: 10pt; border-radius: 6pt; font-family: 'Courier New', monospace; }
  code { font-family: 'Courier New', monospace; }
`;

// The PDF is drawn inside the app's page, whose style reset removes heading sizes, list marks and spacing
const PDF_STYLES = `
  .note-pdf { font-family: 'Segoe UI', Arial, sans-serif; font-size: 11pt; color: #1a1a2e; line-height: 1.6; }
  .note-pdf h1 { font-size: 20pt; font-weight: 700; line-height: 1.3; margin: 12pt 0 6pt; }
  .note-pdf h1.note-title { font-size: 26pt; margin: 0 0 8pt; }
  .note-pdf h2 { font-size: 16pt; font-weight: 700; line-height: 1.3; margin: 10pt 0 5pt; }
  .note-pdf h3 { font-size: 13pt; font-weight: 700; line-height: 1.3; margin: 8pt 0 4pt; }
  .note-pdf p { margin: 0 0 7pt; min-height: 1em; }
  .note-pdf ul, .note-pdf ol { margin: 0 0 7pt; padding-left: 24pt; }
  .note-pdf ul { list-style: disc; }
  .note-pdf ol { list-style: decimal; }
  .note-pdf li p { margin: 0 0 2pt; }
  .note-pdf img { display: block; margin: 6pt 0; }
  body > div > img { display: inline !important; } /* html2canvas measures text with such an image; as a block it shifts all text down */
`;

function buildDocument(rawTitle, content) {
  const title = (rawTitle || 'Untitled').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>${DOC_STYLES}</style></head>
<body><h1 class="note-title">${title}</h1><hr class="title-rule">${noteToHTML(content)}</body></html>`;
}

// Word ignores % widths and needs both sides in pixels; an A4 page has room for about 600 x 900
async function sizeImagesForWord(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  await Promise.all([...doc.images].map(async img => {
    const width = 6 * (parseFloat(img.style.width) || 100);
    const picture = new Image();
    picture.src = imageUrl(img.src);
    try { await picture.decode(); } catch { return; } // can't be loaded: Word shows an empty frame anyway
    const scale = Math.min(width / picture.naturalWidth, 900 / picture.naturalHeight);
    img.width = Math.round(picture.naturalWidth * scale);
    img.height = Math.round(picture.naturalHeight * scale);
    img.style.width = '';
  }));
  return doc.documentElement.innerHTML;
}

// Word opens HTML saved with a .doc extension and preserves formatting/images
export async function exportDoc(title, content) {
  const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">${await sizeImagesForWord(needsOnlineImages(buildDocument(title, content)))}</html>`;
  return saveFile(new Blob(['﻿', html], { type: 'application/msword' }), `${safeFilename(title)}.doc`);
}

export async function exportPdf(title, content) {
  const { default: html2pdf } = await import('html2pdf.js');
  const el = document.createElement('div');
  el.className = 'note-pdf';
  el.innerHTML = `${buildDocument(title, content)}<style>${PDF_STYLES}</style>`;
  el.querySelectorAll('img').forEach(img => { img.src = imageUrl(img.getAttribute('src')); });
  const container = document.createElement('div');
  container.style.cssText = 'position:absolute;left:-9999px;top:0;width:720px;background:#fff;padding:8px;';
  container.appendChild(el);
  document.body.appendChild(container);
  try {
    const pdf = await html2pdf().set({
      margin: [12, 12, 14, 12],
      image: { type: 'jpeg', quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      pagebreak: { mode: ['css', 'legacy'] },
    }).from(el).outputPdf('blob');
    await saveFile(pdf, `${safeFilename(title)}.pdf`);
  } finally {
    document.body.removeChild(container);
  }
}
