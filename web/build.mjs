// Bundles the page into web/dist. The checker, the checks and @knolo/core are the
// same files the command line uses.
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const web = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(web, '..');
const dist = path.join(web, 'dist');
const core = path.join(root, 'node_modules', '@knolo', 'core', 'dist');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await build({
  entryPoints: [path.join(web, 'main.mjs'), path.join(web, 'style.css')],
  outdir: dist,
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  loader: { '.woff2': 'file' },
  plugins: [
    {
      // A browser cannot look inside node_modules, so resolve the helpers now.
      name: 'core-internals',
      setup(context) {
        context.onLoad({ filter: /core-internals\.mjs$/ }, () => ({
          resolveDir: core,
          contents: `export { normalize, tokenize } from './tokenize.js';
            export { expandLabelToTerms } from './graph/claim_graph.js';`,
        }));
      },
    },
  ],
});
const copy = (from, to = from) =>
  cp(path.join(root, from), path.join(dist, to), { recursive: true });
await cp(path.join(web, 'index.html'), path.join(dist, 'index.html'));
await cp(
  path.join(web, 'node_modules/@fontsource-variable/bricolage-grotesque/LICENSE'),
  path.join(dist, 'font-license.txt')
);
await copy('packs');
await copy('proof');
await copy('checks/subjects');
