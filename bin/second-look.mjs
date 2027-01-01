#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { inspect, parseArgs } from 'node:util';
import { packNotes } from '../src/pack.mjs';
import { recheckApart } from '../src/apart.mjs';
import { UNPRINTABLE } from '../src/claims.mjs';
import {
  BROKEN,
  HELD,
  mountPinned,
  overall,
  readClaims,
} from '../src/second-look.mjs';

const USAGE = `Usage: second-look <image.v5> --sha256 <pin> --checks <module> [options]
       second-look pack <folder with notes> <image.v5> [--root <directory>]

Re-check the claims in an image:

  --sha256 <hex>       SHA-256 the image must have
  --state-root <root>  V5 state root the image must have
  --checks <module>    your own checks; never load this file from the sender
  --root <directory>   project the claims are about (default: current directory)
  --timeout <seconds>  time limit for each claim (default: 60)
  --json               print the results as JSON

Pack notes into an image and print its pin:

  --root <directory>   refuse a claim whose file is missing in this project, or
                       no longer has the SHA-256 in the note

Exit codes: 0 every claim held, 1 a claim is broken, 2 something was not
checked, 3 the image or the command could not be used.`;

// Errors and failing inputs can hold text from the code under test. Keep each on
// its own line, so that it can't look like a verdict.
const print = (text) => console.log(String(text).replace(new RegExp(UNPRINTABLE, 'gu'), ' '));

const show = (value) =>
  typeof value === 'string'
    ? JSON.stringify(value)
    : inspect(value, { breakLength: Infinity, compact: true, depth: 10, maxArrayLength: null, maxStringLength: null });

// JSON has no NaN, -0, undefined, BigInt, Map, Set or loops, so write those as text.
const asJson = (key, value) => {
  if (key === 'counterexample') {
    try {
      JSON.stringify(value, asJson);
    } catch {
      return { value: inspect(value) };
    }
  }
  const kept =
    typeof value === 'number'
      ? Number.isFinite(value) && !Object.is(value, -0)
      : !['bigint', 'undefined'].includes(typeof value) && !(value instanceof Map || value instanceof Set);
  return kept ? value : inspect(value);
};

async function pack(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { root: { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } },
  });
  if (values.help) return console.log(USAGE);
  if (positionals.length !== 2) throw new Error(USAGE);
  console.log(JSON.stringify(await packNotes(...positionals, values), null, 2));
}

async function check(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      sha256: { type: 'string' },
      'state-root': { type: 'string' },
      checks: { type: 'string' },
      root: { type: 'string', default: '.' },
      timeout: { type: 'string', default: '60' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(USAGE);
  if (positionals.length !== 1 || !values.sha256 || !values.checks) {
    throw new Error(USAGE);
  }
  const seconds = Number(values.timeout);
  if (!(seconds > 0 && seconds <= 86400)) {
    throw new Error('--timeout must be a number of seconds, at most 86400.');
  }
  const image = await mountPinned(new Uint8Array(await readFile(positionals[0])), {
    sha256: values.sha256,
    stateRoot: values['state-root'],
  });
  const claims = readClaims(image);
  const results = await recheckApart(claims, {
    checks: pathToFileURL(path.resolve(values.checks)).href,
    root: values.root,
    seconds,
  });
  const verdict = overall(results);
  if (values.json) {
    console.log(JSON.stringify({ verdict, stateRoot: image.stateRoot, results }, asJson, 2));
  } else {
    for (const { verdict: each, id, says, tests, detail, alsoUsed, counterexample } of results) {
      print(`${each.padEnd(10)}${id}`);
      print(`          the note says: ${says}`);
      if (tests) print(`          your check ${tests}`);
      print(`          ${detail}`);
      if (alsoUsed === null) {
        print('          files it imports are not listed; that needs Node 22.15 or later');
      } else if (alsoUsed?.length) {
        const shown = alsoUsed.slice(0, 10).join(', ');
        const more = alsoUsed.length > 10 ? ` and ${alsoUsed.length - 10} more (--json shows all)` : '';
        print(`          also used, but the note has no SHA-256 for: ${shown}${more}`);
      }
      if (counterexample) {
        console.log('          failing input:');
        for (const [name, value] of Object.entries(counterexample)) {
          const text = show(value);
          const shown = text.length > 200 ? `${text.slice(0, 200)}... (--json shows all of it)` : text;
          print(`            ${name}: ${shown}`);
        }
      }
      console.log();
    }
    if (!results.length) console.log('No claims in this image.\n');
    console.log(`Result: ${verdict}`);
  }
  process.exitCode = verdict === HELD ? 0 : verdict === BROKEN ? 1 : 2;
}

try {
  const [first, ...rest] = process.argv.slice(2);
  await (first === 'pack' ? pack(rest) : check(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 3;
}
