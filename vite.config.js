import { defineConfig } from 'vite';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Writes the list of built files into dist/sw.js, so the app works offline after the first visit.
// The list changes with every build, so browsers also notice every new version of the service worker.
function serviceWorkerManifest() {
  let outDir = 'dist';
  return {
    name: 'infiniti-sw-manifest',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const files = [];
      const walk = (dir) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) walk(p);
          else files.push(relative(outDir, p).split('\\').join('/'));
        }
      };
      walk(outDir);
      const list = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map')).sort();
      const swPath = join(outDir, 'sw.js');
      const sw = readFileSync(swPath, 'utf8');
      const mark = '/*__PRECACHE__*/ null';
      if (!sw.includes(mark)) throw new Error('sw.js: placeholder for the file list is missing');
      const manifest = { version: `${pkg.version}-${Date.now().toString(36)}`, files: list };
      writeFileSync(swPath, sw.replace(mark, JSON.stringify(manifest)));
    },
  };
}

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: { port: 5173 },
  preview: { port: 4173 },
  build: {
    // Chrome/Edge 111+, Firefox 114+, Safari 16.4+ (iPadOS 16.4+)
    target: ['chrome111', 'edge111', 'firefox114', 'safari16.4'],
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
  // the hand-tracking worker imports MediaPipe as an ES module
  worker: { format: 'es' },
  plugins: [serviceWorkerManifest()],
});
