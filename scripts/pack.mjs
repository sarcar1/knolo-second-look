// Packs a folder of Markdown notes into an image and prints the pin to send with it.
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { mountPinned, readClaims, readInside } from '../src/second-look.mjs';
import { buildImage, sha256, withTemp } from './lib.mjs';

const USAGE = `Usage: npm run pack -- <folder with notes> <image.v5> [--root <directory>]

  --root <directory>  project the claims are about; refuses a claim whose file
                      is missing or no longer has the SHA-256 in the note`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { root: { type: 'string' } },
  });
  const [folder, out] = positionals;
  if (positionals.length !== 2) throw new Error(USAGE);
  if (!(await stat(folder)).isDirectory()) throw new Error(`${folder} is not a folder.`);
  await withTemp(async (temp) => {
    const { image } = await buildImage([path.resolve(folder)], temp);
    const pin = sha256(image);
    const mounted = await mountPinned(image, { sha256: pin });
    const claims = readClaims(mounted);
    if (values.root !== undefined) await checkFiles(claims, values.root);
    await writeFile(out, image, { flag: 'wx' });
    const ids = claims.map(({ id }) => id);
    console.log(JSON.stringify({ image: out, sha256: pin, stateRoot: mounted.stateRoot, claims: ids }, null, 2));
  });
} catch (error) {
  console.error(error.code === 'EEXIST' ? `${error.path} already exists.` : error.message);
  process.exitCode = 3;
}

// A receiver cannot check a claim about a file that has changed.
async function checkFiles(claims, root) {
  const problems = [];
  for (const { id, about } of claims) {
    if (!about) continue;
    const bytes = await readInside(root, about.path);
    if (!bytes) problems.push(`${id}: ${about.path} is not in ${root}`);
    else if (sha256(bytes) !== about.sha256) {
      problems.push(`${id}: the SHA-256 of ${about.path} is ${sha256(bytes)}`);
    }
  }
  if (problems.length) throw new Error(`Not packed.\n${problems.join('\n')}`);
}
