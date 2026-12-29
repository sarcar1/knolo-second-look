// Rebuilds packs/ and proof/ from knowledge/. Run it after changing a note.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { checkKnowledgePublishV5 } from '@knolo/core';
import checks from '../checks/index.mjs';
import { mountPinned, overall, readClaims, recheckAll } from '../src/second-look.mjs';
import {
  EDITIONS, ROOT, buildEdition, cli, imagePath, policyPath, searchWithReceipt,
  sha256, withTemp, writeJson,
} from './lib.mjs';

const proof = path.join(ROOT, 'proof');

async function build(edition, temp) {
  const { image, policy } = await buildEdition(edition, temp);
  const report = checkKnowledgePublishV5(image, { license: 'Apache-2.0', allowPrivate: false });
  if (!report.ok || report.findings.length) {
    throw new Error(`${edition} is not ready to publish: ${JSON.stringify(report.findings)}`);
  }
  const pin = { sha256: sha256(image), stateRoot: report.stateRoot, bytes: image.length, chunks: report.chunks };
  await mkdir(path.dirname(imagePath(edition)), { recursive: true });
  await writeFile(imagePath(edition), image);
  await writeJson(policyPath(edition), policy);

  const bundle = path.join(proof, `${edition}.receipt.json`);
  const cite = path.join(proof, `${edition}.cite.json`);
  await Promise.all([bundle, cite].map((file) => rm(file, { force: true })));
  await searchWithReceipt(edition, pin, temp, bundle);
  await cli('receipt', 'verify', bundle, '--pack', imagePath(edition));
  await cli('receipt', 'cite', bundle, '--pack', imagePath(edition), '--out', cite);

  const results = await recheckAll(readClaims(await mountPinned(image, pin)), { checks, root: ROOT });
  await writeJson(path.join(proof, `${edition}.recheck.json`), { verdict: overall(results), results });
  return [edition, pin];
}

await mkdir(proof, { recursive: true });
const pins = await withTemp((temp) => Promise.all(EDITIONS.map((edition) => build(edition, temp))));
await writeJson(path.join(proof, 'pins.json'), Object.fromEntries(pins));
console.log(JSON.stringify(Object.fromEntries(pins), null, 2));
