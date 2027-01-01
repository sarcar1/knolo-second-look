// Finds the other files that a tested file loads. The note has a SHA-256 for one
// file, and what that file does can depend on files it imports.
import * as module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const plain = (url) => url.replace(/[?#].*$/, '');

// Call this before the checks load. It returns a function that lists what the
// file at a URL loaded, directly or through other files: paths inside the project,
// and names of packages. The answer is null before Node 22.15, which can't tell.
export function watchImports() {
  if (!module.registerHooks) return () => null;
  const loaded = new Map();
  module.registerHooks({
    resolve(specifier, context, next) {
      const found = next(specifier, context);
      const from = plain(context.parentURL ?? '');
      if (!loaded.has(from)) loaded.set(from, new Set());
      loaded.get(from).add(plain(found.url));
      return found;
    },
  });
  return (url, root) => {
    const names = new Set();
    const seen = new Set([plain(url)]);
    for (const from of seen) {
      for (const to of loaded.get(from) ?? []) {
        if (!to.startsWith('file:') || seen.has(to)) continue;
        const file = fileURLToPath(to);
        const inPackage = file.split(/[\\/]node_modules[\\/]/);
        if (inPackage.length > 1) {
          // A package can load hundreds of files. Its name is enough.
          const [scope, name] = inPackage.at(-1).split(/[\\/]/);
          names.add(`package ${scope.startsWith('@') ? `${scope}/${name}` : scope}`);
        } else {
          seen.add(to);
          names.add(path.relative(root, file).replaceAll('\\', '/'));
        }
      }
    }
    return [...names].sort();
  };
}
