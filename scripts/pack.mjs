// Packs a folder of Markdown notes into an image and prints the pin to send with it.
import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { mountPinned, readClaims } from '../src/second-look.mjs';
import { buildImage, sha256, withTemp } from './lib.mjs';

const [folder, out] = process.argv.slice(2);
if (!folder || !out) {
  console.error('Usage: npm run pack -- <folder with notes> <image.v5>');
  process.exit(3);
}
if (!(await stat(folder)).isDirectory()) throw new Error(`${folder} is not a folder.`);
await withTemp(async (temp) => {
  const { image } = await buildImage([path.resolve(folder)], temp);
  const pin = sha256(image);
  const mounted = await mountPinned(image, { sha256: pin });
  const claims = readClaims(mounted).map((claim) => claim.id);
  await writeFile(out, image, { flag: 'wx' });
  console.log(JSON.stringify({ image: out, sha256: pin, stateRoot: mounted.stateRoot, claims }, null, 2));
});
