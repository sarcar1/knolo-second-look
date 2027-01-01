// Repeats everything in proof/ on this machine and fails on any difference.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import checks from '../checks/index.mjs';
import { mountPinned, overall, readClaims, recheckAll } from '../src/second-look.mjs';
import {
  EDITIONS, ROOT, askQuestions, buildEdition, cli, imagePath, readJson, searchWithReceipt,
  sha256, withTemp,
} from './lib.mjs';

const proof = (name) => path.join(ROOT, 'proof', name);
const pins = await readJson(proof('pins.json'));
const { questions } = await readJson(proof('questions.json'));
const done = (text) => console.log(`ok  ${text}`);

await withTemp(async (temp) => {
  await Promise.all(EDITIONS.map(async (edition) => {
    const pin = pins[edition];
    const bytes = new Uint8Array(await readFile(imagePath(edition)));
    const image = await mountPinned(bytes, pin);
    done(`${edition}: the image matches its pin`);

    const rebuilt = await buildEdition(edition, temp);
    assert.equal(sha256(rebuilt.image), pin.sha256);
    done(`${edition}: building it again from knowledge/ gives the same bytes`);

    const saved = proof(`${edition}.receipt.json`);
    assert.equal(JSON.parse(await cli('receipt', 'verify', saved, '--pack', imagePath(edition))).ok, true);
    const cite = JSON.parse(await cli('receipt', 'cite', saved, '--pack', imagePath(edition)));
    assert.deepEqual(cite, await readJson(proof(`${edition}.cite.json`)));
    done(`${edition}: the saved receipt verifies and gives the saved citation`);

    const claims = readClaims(image);
    const bundle = path.join(temp, `${edition}.receipt.json`);
    const { hits } = await searchWithReceipt(edition, pin, temp, bundle);
    assert.equal(JSON.parse(await cli('receipt', 'verify', bundle, '--pack', imagePath(edition))).ok, true);
    assert.ok(hits.includes(claims.find((claim) => claim.id === 'same-output').objectId));
    done(`${edition}: a new MCP search finds the claim, and its receipt verifies`);

    const places = await askQuestions(edition, pin, temp, image, questions);
    const missed = questions.filter((_, i) => !places[i]).map(({ id }) => id);
    assert.deepEqual(missed, [], `${edition}: questions that don't find their note`);
    const first = places.filter((place) => place === 1).length;
    done(`${edition}: ${questions.length} plain questions find the right note in the first three results, ${first} as the first`);

    const results = await recheckAll(claims, { checks, root: ROOT });
    assert.deepEqual({ verdict: overall(results), results }, await readJson(proof(`${edition}.recheck.json`)));
    done(`${edition}: the re-check gives the saved result, ${overall(results)}`);
  }));

  const [first, revised] = EDITIONS;
  const receipt = proof(`${first}.receipt.json`);
  await assert.rejects(cli('receipt', 'verify', receipt, '--pack', imagePath(revised)));
  done('the first receipt is refused for the revised image');

  const damaged = path.join(temp, 'damaged.v5');
  const bytes = new Uint8Array(await readFile(imagePath(first)));
  bytes[bytes.length - 1] ^= 1;
  await writeFile(damaged, bytes);
  await assert.rejects(cli('receipt', 'verify', receipt, '--pack', damaged));
  await assert.rejects(() => mountPinned(bytes, pins[first]), /pinned SHA-256/);
  done('an image with one changed bit is refused');
});
