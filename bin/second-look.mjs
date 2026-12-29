#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  BROKEN,
  HELD,
  mountPinned,
  overall,
  readClaims,
  recheckAll,
} from '../src/second-look.mjs';

const USAGE = `Usage: second-look <image.v5> --sha256 <pin> --checks <module> [options]

  --sha256 <hex>       SHA-256 the image must have
  --state-root <root>  V5 state root the image must have
  --checks <module>    your own checks; never load this file from the sender
  --root <directory>   project the claims are about (default: current directory)
  --json               print the results as JSON

Exit codes: 0 every claim held, 1 a claim is broken, 2 something was not
checked, 3 the image or the command could not be used.`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      sha256: { type: 'string' },
      'state-root': { type: 'string' },
      checks: { type: 'string' },
      root: { type: 'string', default: '.' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
  } else {
    if (positionals.length !== 1 || !values.sha256 || !values.checks) {
      throw new Error(USAGE);
    }
    const image = await mountPinned(new Uint8Array(await readFile(positionals[0])), {
      sha256: values.sha256,
      stateRoot: values['state-root'],
    });
    const claims = readClaims(image);
    const { default: checks } = await import(
      pathToFileURL(path.resolve(values.checks)).href
    );
    const results = await recheckAll(claims, { checks, root: values.root });
    const verdict = overall(results);
    if (values.json) {
      console.log(JSON.stringify({ verdict, stateRoot: image.stateRoot, results }, null, 2));
    } else {
      for (const { verdict: each, id, says, tests, detail, counterexample } of results) {
        console.log(`${each.padEnd(10)}${id}`);
        console.log(`          the note says: ${says}`);
        if (tests) console.log(`          your check ${tests}`);
        console.log(`          ${detail}`);
        if (counterexample) {
          console.log('          failing input:');
          for (const [name, value] of Object.entries(counterexample)) {
            const text = String(JSON.stringify(value));
            const shown = text.length > 200 ? `${text.slice(0, 200)}... (--json shows all of it)` : text;
            console.log(`            ${name}: ${shown}`);
          }
        }
        console.log();
      }
      if (!results.length) console.log('No claims in this image.\n');
      console.log(`Result: ${verdict}`);
    }
    process.exitCode = verdict === HELD ? 0 : verdict === BROKEN ? 1 : 2;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 3;
}
