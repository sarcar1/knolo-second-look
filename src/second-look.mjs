import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as claims from './claims.mjs';

export {
  BROKEN, HELD, UNCHECKED, mountPinned, overall, parseClaims, readClaims,
} from './claims.mjs';

const isInside = (base, file) => {
  const inside = path.relative(base, file);
  return inside !== '' && !inside.startsWith('..') && !path.isAbsolute(inside);
};

// The real path of a file inside root, or null if there is no such file there.
async function findInside(root, relative) {
  const base = await realpath(root);
  let file;
  try {
    file = await realpath(path.resolve(base, relative));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  return isInside(base, file) && (await stat(file)).isFile() ? file : null;
}

export async function readInside(root, relative) {
  const file = await findInside(root, relative);
  return file && readFile(file);
}

// Other files that the tested file loaded, or null if this Node version can't tell.
export async function alsoUsed({ about }, { root, importsOf }) {
  const base = await realpath(root);
  return importsOf(pathToFileURL(await findInside(root, about.path)).href, base);
}

// checksUrl is the address of the module with the checks. A check in the project
// may import the file it tests. One from elsewhere would import another copy.
async function inProject({ checks, root, checksUrl }) {
  return {
    checks,
    readSubject: (relative) => readInside(root, relative),
    subjectUrl: async (relative) => pathToFileURL(await findInside(root, relative)).href,
    mustUseUrl:
      checksUrl !== undefined &&
      !isInside(await realpath(root), await realpath(fileURLToPath(checksUrl))),
  };
}

export const recheck = async (claim, options) =>
  claims.recheck(claim, await inProject(options));

export const recheckAll = async (list, options) =>
  claims.recheckAll(list, await inProject(options));
