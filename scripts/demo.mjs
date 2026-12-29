// Shows both notes: the receipt verifies each time, and the re-check disagrees once.
import path from 'node:path';
import checks from '../checks/index.mjs';
import { readFile } from 'node:fs/promises';
import { mountPinned, overall, readClaims, recheckAll } from '../src/second-look.mjs';
import { EDITIONS, ROOT, cli, imagePath, readJson } from './lib.mjs';

const pins = await readJson(path.join(ROOT, 'proof', 'pins.json'));
for (const edition of EDITIONS) {
  const bundle = path.join(ROOT, 'proof', `${edition}.receipt.json`);
  const receipt = JSON.parse(await cli('receipt', 'verify', bundle, '--pack', imagePath(edition)));
  const image = await mountPinned(new Uint8Array(await readFile(imagePath(edition))), pins[edition]);
  const results = await recheckAll(readClaims(image), { checks, root: ROOT });
  console.log(`The ${edition} note`);
  console.log(`  receipt    ${receipt.ok ? 'verifies' : 'does not verify'}`);
  for (const { verdict, id, detail } of results) {
    console.log(`  ${verdict.padEnd(10)} ${id}: ${detail}`);
  }
  console.log(`  result     ${overall(results)}\n`);
}
