import { fileURLToPath } from 'node:url';

// The root is this folder, so the dev server and the build work from anywhere.
const root = fileURLToPath(new URL('.', import.meta.url));

// The pins library shows a comment's pin on any page where an element with
// the same words turns up, and every box has buttons with the same words.
// Here a pin shows only on its own page, the box it was put on; the comment
// list still lists it, with a link to that box. The build stops if the
// library's code changed, so the pins never quietly spread again.
const PIN_FROM = 'const anchors = anchorsOf(c);\n        let pos = null;';
const PIN_TO = 'const anchors = c.page && c.page !== route ? [] : anchorsOf(c);\n        let pos = null;';
const pinsOnOwnPage = {
  name: 'chiefman-pins-on-own-page',
  transform(code, id) {
    if (!/[\\/]reviewlution[\\/]dist-lib[\\/]lib\.js$/.test(id.split('?')[0])) return null;
    if (!code.includes(PIN_FROM)) throw new Error('reviewlution changed: update the pin patch in vite.config.mjs');
    return code.replace(PIN_FROM, PIN_TO);
  },
};

export default {
  root,
  base: './',
  plugins: [pinsOnOwnPage],
  // The dev server bundles libraries ahead without plugins; this one must go
  // through the patch above.
  optimizeDeps: { exclude: ['reviewlution'] },
  server: { host: '127.0.0.1', port: 5199, strictPort: false },
  build: { outDir: 'dist', emptyOutDir: true },
  oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
};
