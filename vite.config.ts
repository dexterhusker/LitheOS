import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = import.meta.dirname;

// One HTML page per window. Add each new surface (shell/...) and app (apps/...) here.
const pages = {
  settings: 'apps/settings/index.html',
  files: 'apps/files/index.html',
  terminal: 'apps/terminal/index.html',
  editor: 'apps/editor/index.html',
  topbar: 'shell/topbar/index.html',
  dock: 'shell/dock/index.html',
  desktop: 'shell/desktop/index.html',
  launcher: 'shell/launcher/index.html',
  controlcentre: 'shell/controlcentre/index.html',
  calendar: 'shell/calendar/index.html',
  menu: 'shell/menu/index.html',
  dialog: 'shell/dialog/index.html',
  notifications: 'shell/notifications/index.html',
  tip: 'shell/tip/index.html',
  identify: 'shell/identify/index.html',
  switcher: 'shell/switcher/index.html',
  snap: 'shell/snap/index.html',
  previews: 'shell/previews/index.html',
  filepicker: 'shell/filepicker/index.html',
  lock: 'shell/lock/index.html',
  installer: 'apps/installer/index.html',
  iris: 'apps/iris/index.html',
  store: 'apps/store/index.html',
  notes: 'apps/notes/index.html',
  tasks: 'apps/tasks/index.html',
  monitor: 'apps/monitor/index.html',
  preview: 'apps/preview/index.html',
  spotlight: 'shell/spotlight/index.html',
};

export default defineConfig({
  root,
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@shared': resolve(root, 'shared') },
  },
  server: { port: 5173, strictPort: true },
  // Pre-bundle the dependencies of every page before the first one is served. Otherwise the
  // first windows to open can hit Vite's "dependencies changed, reload" step and stay blank.
  optimizeDeps: {
    entries: Object.values(pages),
    include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Settings' city list (GeoNames, ~1.6 MB) is its own chunk, loaded only when searched.
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: Object.fromEntries(Object.entries(pages).map(([k, v]) => [k, resolve(root, v)])),
    },
  },
});