import { defineConfig } from 'vite';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ipadServer } from './server/ipad-plugin.mjs';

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
      // app/ is the new Infiniti, a page of its own: it does not belong in this app's offline copy
      const list = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map') && !f.startsWith('app/')).sort();
      const swPath = join(outDir, 'sw.js');
      const sw = readFileSync(swPath, 'utf8');
      const mark = '/*__PRECACHE__*/ null';
      if (!sw.includes(mark)) throw new Error('sw.js: placeholder for the file list is missing');
      const manifest = { version: `${pkg.version}-${Date.now().toString(36)}`, files: list };
      writeFileSync(swPath, sw.replace(mark, JSON.stringify(manifest)));
    },
  };
}

// Hover effects only where a pointer can hover: on a touch screen (iPad) a tapped button would otherwise
// stay "hovered" until the next tap elsewhere. The .vhover twins (the hand cursor) keep working everywhere.
function hoverOnlyWithMouse() {
  const wrapped = (rule) => {
    for (let p = rule.parent; p; p = p.parent) if (p.type === 'atrule' && /\(hover:\s*hover\)/.test(p.params)) return true;
    return false;
  };
  return {
    postcssPlugin: 'infiniti-hover-media',
    Rule(rule, { AtRule }) {
      if (!rule.selector.includes(':hover') || wrapped(rule)) return;
      const hover = rule.selectors.filter((s) => s.includes(':hover'));
      const rest = rule.selectors.filter((s) => !s.includes(':hover'));
      const media = new AtRule({ name: 'media', params: '(hover: hover)' });
      media.append(rule.clone({ selectors: hover }));
      rule.after(media);
      if (rest.length) rule.selectors = rest;
      else rule.remove();
    },
  };
}
hoverOnlyWithMouse.postcss = true;

export default defineConfig(({ mode }) => ({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: { port: 5173 },
  preview: { port: mode === 'ipad' ? 4174 : 4173 },
  build: {
    // Chrome/Edge 111+, Firefox 114+, Safari 16.4+ (iPadOS 16.4+)
    target: ['chrome111', 'edge111', 'firefox114', 'safari16.4'],
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1600,
    sourcemap: false,
  },
  css: { postcss: { plugins: [hoverOnlyWithMouse()] } },
  // the hand-tracking worker imports MediaPipe as an ES module
  worker: { format: 'es' },
  // `npm run ipad`: HTTPS in the home network, a QR code and the paired path to the Claude proxy
  plugins: [serviceWorkerManifest(), ...(mode === 'ipad' ? ipadServer() : [])],
}));
