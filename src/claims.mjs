// Reads the claims in a pinned Knowledge Image and re-runs the ones it can.
// This file runs in Node and in a browser. second-look.mjs adds file access.
import { mountKnowledgeImageV5 } from '@knolo/core';

export const HELD = 'HELD';
export const BROKEN = 'BROKEN';
export const UNCHECKED = 'UNCHECKED';

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA256 = /^[0-9a-f]{64}$/;
// The body stops at the next fence. A search to the end of the note for every
// opening would let a note with thousands of them hang the reader.
const FENCE = /^```claim[ \t]*\r?\n((?:(?!```)[^\n]*\n)*)```[ \t]*$/gm;
// Anything that looks like the start of a claim block, however it is written:
// in a quote, in a list, or with other marks around the word.
const OPENER = /^(?:[ \t>*+-]|\d+[.)]|\[[ x]\])*(?:`{3,}|~{3,})[^\p{L}\p{N}`~\r\n]*claims?\b.*$/gimu;
// Line breaks, terminal codes and direction marks could fake lines of output.
export const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_C}]/u;
const JSON_STRING = /"(?:[^"\\]|\\.)*"(\s*:)?/g;
const MAX_TEXT = 300;
const KEYS = new Set(['id', 'says', 'about', 'check', 'with', 'why']);
const ABOUT_KEYS = new Set(['path', 'sha256']);

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}
const isRecord = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function fail(id, message) {
  throw new Error(`Claim ${id}: ${message}`);
}

function onlyPlainText(key, value) {
  for (const text of [key, value]) {
    if (typeof text !== 'string') continue;
    if (UNPRINTABLE.test(text)) {
      throw new Error('it contains a line break or a control character');
    }
    if (text.length > MAX_TEXT) {
      throw new Error(`it contains a text of more than ${MAX_TEXT} characters`);
    }
  }
  return value;
}

const countFields = (value) =>
  value === null || typeof value !== 'object'
    ? 0
    : Object.values(value).reduce(
        (total, inner) => total + countFields(inner),
        Array.isArray(value) ? 0 : Object.keys(value).length
      );

// JSON.parse keeps the last of two equal fields. A reader may believe the first.
function parseBlock(body) {
  const claim = JSON.parse(body, onlyPlainText);
  const written = [...body.matchAll(JSON_STRING)].filter(([, colon]) => colon);
  if (written.length !== countFields(claim)) {
    throw new Error('it has the same field twice');
  }
  return claim;
}

export function parseClaims(text) {
  const claims = [];
  const blocks = [...text.matchAll(FENCE)];
  // A skipped claim would look like a note without it, so refuse the whole note.
  // Packing can also cut a claim in two when a long note has no headings.
  if ((text.match(OPENER) ?? []).length !== blocks.length) {
    throw new Error(
      'A claim block could not be read. Start it with ```claim and end it with ```, each alone on a line with nothing in front, so not in a list or a quote. In a long note, give each claim its own heading, or it can be cut in two when the note is packed.'
    );
  }
  for (const [, body] of blocks) {
    let claim;
    try {
      claim = parseBlock(body);
    } catch (error) {
      const why = error.message.replace(new RegExp(UNPRINTABLE, 'gu'), ' ');
      throw new Error(`A claim block could not be used: ${why}`);
    }
    if (!isRecord(claim)) throw new Error('A claim block must be an object.');
    if (typeof claim.id !== 'string' || !ID.test(claim.id)) {
      throw new Error('A claim needs an id made of a-z, 0-9 and single dashes.');
    }
    for (const key of Object.keys(claim)) {
      if (!KEYS.has(key)) fail(claim.id, `unknown field "${key}"`);
    }
    if (typeof claim.says !== 'string' || !claim.says.trim()) {
      fail(claim.id, 'needs a "says" sentence');
    }
    if (claim.check !== null || claim.about !== undefined) {
      if (
        !isRecord(claim.about) ||
        typeof claim.about.path !== 'string' ||
        !SHA256.test(claim.about.sha256)
      ) {
        fail(claim.id, 'needs about.path and about.sha256 for the file it describes');
      }
      for (const key of Object.keys(claim.about)) {
        if (!ABOUT_KEYS.has(key)) fail(claim.id, `unknown field "about.${key}"`);
      }
    }
    // The sender may write a reservation in a field that nobody would show.
    if (claim.check === null) {
      if (typeof claim.why !== 'string' || !claim.why.trim()) {
        fail(claim.id, 'has no check, so it must say why');
      }
      if (claim.with !== undefined) fail(claim.id, 'has no check, so "with" does nothing');
    } else {
      if (typeof claim.check !== 'string') fail(claim.id, 'needs a check name or null');
      if (claim.why !== undefined) {
        fail(claim.id, 'has a check, so "why" would not be shown; put it in "says"');
      }
      if (claim.with !== undefined && !isRecord(claim.with)) {
        fail(claim.id, '"with" must be an object');
      }
    }
    claims.push(claim);
  }
  return claims;
}

export function readClaims(image) {
  const claims = [];
  const seen = new Set();
  const decoder = new TextDecoder();
  // Any object can hold text that a search returns, so look at all of them.
  for (const object of image.objects) {
    for (const claim of parseClaims(decoder.decode(object.bytes))) {
      if (seen.has(claim.id)) fail(claim.id, 'appears twice in this image');
      seen.add(claim.id);
      claims.push({ ...claim, objectId: object.id });
    }
  }
  return claims.sort((a, b) => (a.id < b.id ? -1 : 1));
}

export async function mountPinned(bytes, pin) {
  if (!SHA256.test(pin?.sha256 ?? '')) {
    throw new Error('A pin is required: the SHA-256 of the image as 64 hex digits.');
  }
  if ((await sha256(bytes)) !== pin.sha256) {
    throw new Error('The image does not match the pinned SHA-256.');
  }
  const image = mountKnowledgeImageV5(bytes);
  if (pin.stateRoot !== undefined && image.stateRoot !== pin.stateRoot) {
    throw new Error('The image does not match the pinned state root.');
  }
  return image;
}

function readArguments(claim, params) {
  const given = claim.with ?? {};
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(params, key)) return { problem: `unknown argument "${key}"` };
  }
  const values = {};
  for (const [key, { min, max }] of Object.entries(params)) {
    const value = Object.hasOwn(given, key) ? given[key] : undefined;
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      return { problem: `"${key}" must be a whole number from ${min} to ${max}` };
    }
    values[key] = value;
  }
  return { values };
}

// readSubject returns the bytes of a file in the receiver's project, or null.
// subjectUrl returns the address of that same file. With mustUseUrl, a check that
// never asks for it is not trusted, because it may have tested another copy.
export async function recheck(claim, { checks, readSubject, subjectUrl, mustUseUrl = false }) {
  const base = { id: claim.id, says: claim.says };
  const unchecked = (detail) => ({ ...base, verdict: UNCHECKED, detail });
  if (claim.check === null) return unchecked(claim.why);
  if (!Object.hasOwn(checks, claim.check)) {
    return unchecked(`this machine has no check called "${claim.check}"`);
  }
  const bytes = await readSubject(claim.about.path);
  if (!bytes) return unchecked(`${claim.about.path} is not in this project`);
  if ((await sha256(bytes)) !== claim.about.sha256) {
    return unchecked(`${claim.about.path} has changed since the note was written`);
  }
  const check = checks[claim.check];
  if (typeof check.tests !== 'string' || !check.tests.trim()) {
    return unchecked(`"${claim.check}" does not say what it tests`);
  }
  for (const key of ['file', 'url']) {
    if (Object.hasOwn(check.params, key)) {
      return unchecked(`"${claim.check}" can't have a parameter called "${key}"`);
    }
  }
  const { values, problem } = readArguments(claim, check.params);
  if (problem) return unchecked(problem);
  const url = await subjectUrl?.(claim.about.path);
  let usedUrl = false;
  const input = Object.defineProperty({ ...values, file: claim.about.path }, 'url', {
    // Hidden from "...values", so collecting the arguments doesn't count as use.
    enumerable: false,
    get() {
      usedUrl = true;
      return url;
    },
  });
  // A check that cannot fail looks exactly like a pass, so it first has to catch
  // a version that is known to be wrong, with the same arguments.
  let result;
  try {
    const control = await check.knownBad?.(values);
    if (control?.held !== false) {
      return unchecked(`"${claim.check}" did not catch its known bad version`);
    }
    result = await check.run(input);
  } catch (error) {
    return unchecked(`the check stopped with an error: ${error.message}`);
  }
  if (!result) return unchecked(`"${claim.check}" does not cover ${claim.about.path}`);
  if (mustUseUrl && !usedUrl) {
    return unchecked(
      `"${claim.check}" is outside this project and did not use the "url" of ${claim.about.path}, so it may have tested another copy`
    );
  }
  // A forgotten await leaves a promise here, and a promise counts as true.
  if (typeof result.held !== 'boolean') {
    return unchecked(`"${claim.check}" did not answer true or false`);
  }
  return {
    ...base,
    // The sender wrote "says". The receiver wrote this.
    tests: check.tests,
    verdict: result.held ? HELD : BROKEN,
    detail: result.detail,
    ...(result.held || !result.counterexample
      ? {}
      : { counterexample: result.counterexample }),
  };
}

export async function recheckAll(claims, options) {
  const results = [];
  for (const claim of claims) results.push(await recheck(claim, options));
  return results;
}

// A broken claim outranks an unchecked one. A note with no claims is unchecked.
export function overall(results) {
  if (results.some((result) => result.verdict === BROKEN)) return BROKEN;
  if (!results.length || results.some((result) => result.verdict !== HELD)) {
    return UNCHECKED;
  }
  return HELD;
}
