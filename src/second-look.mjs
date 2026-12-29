import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import * as claims from './claims.mjs';

export {
  BROKEN, HELD, UNCHECKED, mountPinned, overall, parseClaims, readClaims,
} from './claims.mjs';

// The bytes of a file inside root, or null if there is no such file there.
export async function readInside(root, relative) {
  const base = await realpath(root);
  let file;
  try {
    file = await realpath(path.resolve(base, relative));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const inside = path.relative(base, file);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) return null;
  return (await stat(file)).isFile() ? readFile(file) : null;
}

const inProject = ({ checks, root }) => ({
  checks,
  readSubject: (relative) => readInside(root, relative),
});

export const recheck = (claim, options) =>
  claims.recheck(claim, inProject(options));

export const recheckAll = (list, options) =>
  claims.recheckAll(list, inProject(options));
