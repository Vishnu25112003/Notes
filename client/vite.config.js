import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cpSync, readFileSync } from 'node:fs';

// `vite preview` serves the production build with the same security headers Vercel sends,
// so CSP problems show up locally before deploy.
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
const productionHeaders = Object.fromEntries(
  vercel.headers.find(h => h.source === '/(.*)').headers.map(h => [h.key, h.value])
);
const csp = productionHeaders['Content-Security-Policy'];

// Drawing fonts, minus the 13 MB Chinese one: that one still loads from the internet when a drawing needs it
const drawingFonts = {
  name: 'drawing-fonts',
  apply: 'build',
  writeBundle({ dir }) {
    cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', `${dir}/fonts`, { recursive: true, filter: f => !f.includes('Xiaolai') });
  },
};

// The apps have no web server to send the security policy, so it goes into the page (frame-ancestors only works as a header)
const cspInPage = {
  name: 'csp-in-page',
  transformIndexHtml: () => [{
    tag: 'meta', injectTo: 'head-prepend',
    attrs: { 'http-equiv': 'Content-Security-Policy', content: csp.replace(/frame-ancestors[^;]*; /, '') },
  }],
};

const apiProxy = { '/api': 'http://localhost:5000' };

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), drawingFonts, mode === 'app' && cspInPage],
  server: {
    proxy: apiProxy,
  },
  preview: {
    proxy: apiProxy,
    headers: productionHeaders,
  },
  optimizeDeps: {
    include: [
      '@excalidraw/excalidraw',
      'lodash.throttle',
      'lodash.debounce',
      'roughjs',
      'fuzzy',
    ],
  },
  build: {
    outDir: mode === 'app' ? 'dist-app' : 'dist',
    commonjsOptions: {
      include: [/lodash/, /roughjs/, /fuzzy/, /node_modules/],
    },
  },
}));
