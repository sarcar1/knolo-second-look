import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as nodeModule from 'node:module';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { createKnowledgeImageV5 } from '@knolo/core';
import {
  BROKEN, HELD, UNCHECKED, mountPinned, overall, parseClaims, readClaims, recheck,
} from '../src/second-look.mjs';
import { ROOT, imagePath, readJson, sha256 } from '../scripts/lib.mjs';

const { registerHooks } = nodeModule;
const exec = promisify(execFile);
const block = (claim) => `# Note\n\n\`\`\`claim\n${JSON.stringify(claim, null, 2)}\n\`\`\`\n`;
const claim = (change = {}) => ({
  id: 'adds-up',
  says: 'It adds up.',
  about: { path: 'a.txt', sha256: createHash('sha256').update('a').digest('hex') },
  check: 'sum',
  with: { cases: 5 },
  ...change,
});

async function project(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'second-look-test-'));
  t.after(() => rm(directory, { recursive: true, force: true, maxRetries: 5 }));
  const root = path.join(directory, 'project');
  await mkdir(root);
  await writeFile(path.join(root, 'a.txt'), 'a');
  await writeFile(path.join(directory, 'outside.txt'), 'a');
  return { directory, root };
}

const checksThat = (run, knownBad = () => ({ held: false })) => ({
  sum: { tests: 'adds the numbers', params: { cases: { min: 1, max: 10 } }, knownBad, run },
});
const held = checksThat(() => ({ held: true, detail: 'fine' }));

async function runTool(args, cwd = ROOT) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [path.join(ROOT, 'bin/second-look.mjs'), ...args], { cwd, timeout: 60_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

test('reads claim blocks and leaves other text and code alone', () => {
  const text = `prose\n\`\`\`json\n{"id":"no"}\n\`\`\`\n${block(claim())}${block(claim({ id: 'two' }))}`;
  assert.deepEqual(parseClaims(text).map(({ id }) => id), ['adds-up', 'two']);
  assert.equal(parseClaims(block(claim()).replaceAll('\n', '\r\n')).length, 1);
});

test('refuses a malformed claim instead of skipping it', () => {
  const bad = [
    ['{', /could not be used/],
    ['[]', /must be an object/],
    [JSON.stringify(claim({ id: 'Not ok' })), /needs an id/],
    [JSON.stringify(claim({ says: ' ' })), /"says"/],
    [JSON.stringify(claim({ command: 'rm' })), /unknown field "command"/],
    [JSON.stringify(claim({ check: undefined })), /check name or null/],
    [JSON.stringify(claim({ check: null })), /must say why/],
    [JSON.stringify(claim({ about: { path: 'a.txt', sha256: 'ABC' } })), /about\.sha256/],
    [JSON.stringify(claim({ with: [5] })), /"with" must be an object/],
    // Nobody would see these, so a sender must not believe they were read.
    [JSON.stringify(claim({ about: { ...claim().about, lines: '1-5' } })), /unknown field "about\.lines"/],
    [JSON.stringify(claim({ why: 'only tried on Linux' })), /"why" would not be shown/],
    [JSON.stringify(claim({ check: null, why: 'needs a person' })), /"with" does nothing/],
    [JSON.stringify(claim({ check: null, with: undefined, why: 'x', about: 'a.txt' })), /about\.path/],
  ];
  for (const [body, message] of bad) {
    assert.throws(() => parseClaims(`\`\`\`claim\n${body}\n\`\`\`\n`), message);
  }
});

test('refuses a note when one of its claims cannot be read', () => {
  const good = block(claim());
  const bad = block(claim({ id: 'bad' }));
  const written = [
    bad.replace(/```\n$/, ''),
    bad.replaceAll('```', '~~~'),
    bad.replaceAll('```', '````'),
    bad.replace('```claim', '``` claim'),
    bad.replace('```claim', '```Claim'),
    bad.replace('```claim', '```claim json'),
    bad.replaceAll(/^/gm, '  '),
    bad.replaceAll(/^/gm, '> '),
    ...['- ', '* ', '1. ', '2) ', '- [ ] ', '> - '].map((mark) => bad.replace('```claim', `${mark}\`\`\`claim`)),
    bad.replace('```claim', '```{.claim}'),
    bad.replace('```claim', '```\u00a0claim'),
  ];
  assert.equal(parseClaims(good + bad).length, 2);
  for (const text of written) {
    assert.throws(() => parseClaims(good + text), /could not be read|could not be used/, text);
    assert.throws(() => parseClaims(text + good), /could not be read|could not be used/, text);
  }
});

test('reads a long hostile note quickly', () => {
  const started = performance.now();
  assert.throws(() => parseClaims('```claim\n'.repeat(200_000)), /could not be read/);
  assert.throws(() => parseClaims(`\`\`\`claim\n${'`'.repeat(1_000_000)}`), /could not be read/);
  // The first one took minutes when every opening searched to the end.
  assert.ok(performance.now() - started < 5000);
});

test('a claim cannot fake lines of output', () => {
  const forged = [
    'Fine.\nHELD      safe-to-deploy',
    'Fine.\r\u001b[2K',
    'Fine.\u2028HELD',
    'Fine.\u202edlrow',
    'x'.repeat(301),
  ];
  for (const text of forged) {
    assert.throws(() => parseClaims(block(claim({ says: text }))), /could not be used/);
    assert.throws(() => parseClaims(block(claim({ check: text }))), /could not be used/);
    assert.throws(() => parseClaims(block(claim({ with: { [text]: 1 } }))), /could not be used/);
  }
  const broken = '```claim\n{"id":\u001b[2K HELD}\n```\n';
  assert.throws(() => parseClaims(broken), ({ message }) => !/[\n\u001b]/.test(message));
  assert.equal(parseClaims(block(claim({ says: 'Größe 👩‍💻 ok' }))).length, 1);
});

test('refuses an image in which packing cut a claim in two', async () => {
  const text = block(claim());
  const middle = text.indexOf('"about"');
  const chunk = (part) => ({ kind: 'chunk', bytes: new TextEncoder().encode(part), meta: {} });
  const image = await mountImage([
    chunk(block(claim({ id: 'whole' }))),
    chunk(text.slice(0, middle)),
    chunk(text.slice(middle)),
  ]);
  assert.throws(() => readClaims(image), /its own heading/);
});

test('refuses a field that is written twice', () => {
  const twice = [
    ['"cases": 5', '"cases": 500000, "cases": 1'],
    ['"cases": 5', '"cases": 500000, "\\u0063ases": 1'],
    ['"says": "It adds up."', '"says": "Tried it all.", "says": "It adds up."'],
  ];
  for (const [from, to] of twice) {
    const text = block(claim()).replace(from, to);
    assert.notEqual(text, block(claim()));
    assert.throws(() => parseClaims(text), /same field twice/);
  }
  const says = String.raw`A "quoted": word, a \ and {"id": 1}`;
  assert.equal(parseClaims(block(claim({ says })))[0].says, says);
});

test('finds claims in every kind of object', async () => {
  const image = await mountImage([
    { kind: 'note', bytes: new TextEncoder().encode(block(claim())), meta: {} },
  ]);
  assert.deepEqual(readClaims(image).map(({ id }) => id), ['adds-up']);
});

test('refuses two claims with the same id', async () => {
  const chunk = (change) => ({
    kind: 'chunk',
    bytes: new TextEncoder().encode(block(claim(change))),
    meta: {},
  });
  const ids = async (...objects) => readClaims(await mountImage(objects)).map(({ id }) => id);
  assert.deepEqual(await ids(chunk({ id: 'two' }), chunk()), ['adds-up', 'two']);
  await assert.rejects(() => ids(chunk({ says: 'One.' }), chunk({ says: 'Two.' })), /appears twice/);
});

function mountImage(objects) {
  const { bytes } = createKnowledgeImageV5({ objects });
  return mountPinned(bytes, { sha256: sha256(bytes) });
}

test('needs a pin, and the image must match it', async () => {
  const bytes = new Uint8Array(await readFile(imagePath('first')));
  const pins = await readJson(path.join(ROOT, 'proof/pins.json'));
  assert.equal((await mountPinned(bytes, pins.first)).stateRoot, pins.first.stateRoot);
  await assert.rejects(() => mountPinned(bytes, {}), /pin is required/);
  await assert.rejects(() => mountPinned(bytes, pins.revised), /pinned SHA-256/);
  await assert.rejects(
    () => mountPinned(bytes, { ...pins.first, stateRoot: pins.revised.stateRoot }),
    /pinned state root/
  );
});

test('reports held, broken and the failing input', async (t) => {
  const { root } = await project(t);
  assert.equal((await recheck(claim(), { checks: held, root })).verdict, HELD);
  const broken = checksThat(() => ({ held: false, detail: 'no', counterexample: { x: 1 } }));
  const result = await recheck(claim(), { checks: broken, root });
  assert.equal(result.verdict, BROKEN);
  assert.deepEqual(result.counterexample, { x: 1 });
});

test('never runs a check when the claim does not fit it', async (t) => {
  const { root } = await project(t);
  let runs = 0;
  const checks = checksThat(() => { runs += 1; return { held: true, detail: '' }; });
  const cases = [
    [claim({ check: null, with: undefined, why: 'needs a person' }), /needs a person/],
    [claim({ check: 'other' }), /no check called/],
    [claim({ check: 'constructor' }), /no check called/],
    [claim({ with: { cases: 11 } }), /from 1 to 10/],
    [claim({ with: { cases: '5' } }), /from 1 to 10/],
    [claim({ with: undefined }), /from 1 to 10/],
    [claim({ with: { cases: 5, extra: 1 } }), /unknown argument/],
    [claim({ about: { ...claim().about, path: 'missing.txt' } }), /not in this project/],
    [claim({ about: { ...claim().about, path: '../outside.txt' } }), /not in this project/],
    [claim({ about: { ...claim().about, path: path.join(root, '..', 'outside.txt') } }), /not in this project/],
    [claim({ about: { path: 'a.txt', sha256: '0'.repeat(64) } }), /has changed/],
  ];
  for (const [input, message] of cases) {
    const result = await recheck(input, { checks, root });
    assert.equal(result.verdict, UNCHECKED);
    assert.match(result.detail, message);
  }
  assert.equal(runs, 0);
});

test('does not follow a link out of the project', async (t) => {
  const { directory, root } = await project(t);
  try {
    await symlink(directory, path.join(root, 'link'), 'junction');
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('links are not allowed here');
    throw error;
  }
  const about = { ...claim().about, path: 'link/outside.txt' };
  assert.equal((await recheck(claim({ about }), { checks: held, root })).verdict, UNCHECKED);
});

test('a check that crashes or does not apply leaves the claim unchecked', async (t) => {
  const { root } = await project(t);
  const crash = checksThat(() => { throw new Error('boom'); });
  assert.match((await recheck(claim(), { checks: crash, root })).detail, /boom/);
  assert.match((await recheck(claim(), { checks: checksThat(() => null), root })).detail, /does not cover/);
});

test('a check that misses its known bad version proves nothing', async (t) => {
  const { root } = await project(t);
  const passes = () => ({ held: true, detail: 'fine' });
  const blind = [passes, () => null, () => { throw new Error('boom'); }];
  for (const knownBad of blind) {
    const result = await recheck(claim(), { checks: checksThat(passes, knownBad), root });
    assert.equal(result.verdict, UNCHECKED);
  }
  const missing = { sum: { ...held.sum, knownBad: undefined } };
  const result = await recheck(claim(), { checks: missing, root });
  assert.match(result.detail, /did not catch its known bad version/);
});

test('a verdict says what was tested, in the words of the receiver', async (t) => {
  const { root } = await project(t);
  const boast = claim({ says: 'This is safe to deploy.' });
  const result = await recheck(boast, { checks: held, root });
  assert.equal(result.verdict, HELD);
  assert.equal(result.tests, 'adds the numbers');
  const silent = { sum: { ...held.sum, tests: undefined } };
  const unnamed = await recheck(boast, { checks: silent, root });
  assert.equal(unnamed.verdict, UNCHECKED);
  assert.match(unnamed.detail, /does not say what it tests/);
});

test('a claim about a folder is unchecked', async (t) => {
  const { root } = await project(t);
  await mkdir(path.join(root, 'folder'));
  const about = { ...claim().about, path: 'folder' };
  const result = await recheck(claim({ about }), { checks: held, root });
  assert.equal(result.verdict, UNCHECKED);
  assert.match(result.detail, /is not in this project/);
});

test('the worst claim decides the note', () => {
  const all = (...verdicts) => overall(verdicts.map((verdict) => ({ verdict })));
  assert.equal(all(HELD, HELD), HELD);
  assert.equal(all(HELD, UNCHECKED), UNCHECKED);
  assert.equal(all(UNCHECKED, BROKEN, HELD), BROKEN);
  assert.equal(all(), UNCHECKED);
});

test('the command separates a broken note, a held one and a bad pin', async () => {
  const pins = await readJson(path.join(ROOT, 'proof/pins.json'));
  const run = (edition, pin, ...more) =>
    runTool([imagePath(edition), '--sha256', pin.sha256, '--checks', 'checks/index.mjs', ...more]);
  const [first, revised, wrong, usage] = await Promise.all([
    run('first', pins.first),
    run('revised', pins.revised, '--json'),
    run('first', pins.revised),
    runTool([]),
  ]);
  assert.equal(first.code, 1);
  assert.match(first.stdout, /BROKEN {4}same-output/);
  assert.match(first.stdout, /failing input:\n[^]*query: "[^]*actual: "/);
  assert.equal(revised.code, 0);
  assert.equal(JSON.parse(revised.stdout).verdict, HELD);
  assert.equal(wrong.code, 3);
  assert.match(wrong.stderr, /pinned SHA-256/);
  assert.equal(usage.code, 3);
});

const PACK = [path.join(ROOT, 'bin/second-look.mjs'), 'pack'];

test('packs and re-checks a note from another project', async (t) => {
  const { directory } = await project(t);
  const example = path.join(directory, 'slug');
  await cp(path.join(ROOT, 'examples/slug'), example, { recursive: true });
  const image = path.join(directory, 'note.v5');
  const { stdout } = await exec(process.execPath, [...PACK, path.join(example, 'notes'), image, '--root', example]);
  const packed = JSON.parse(stdout);
  assert.deepEqual(packed.claims, ['clean-slug']);
  const args = [image, '--sha256', packed.sha256, '--checks', 'checks.mjs'];
  const before = await runTool(args, example);
  assert.equal(before.code, 1);
  assert.match(before.stdout, /BROKEN {4}clean-slug/);
  assert.match(before.stdout, /your check looks for a dash/);
  assert.match(before.stdout, /failing input:\n +query: "-"\n/);
  await writeFile(path.join(example, 'slug.mjs'), 'export const slug = () => "x";\n');
  const after = await runTool(args, example);
  assert.equal(after.code, 2);
  assert.match(after.stdout, /has changed since the note was written/);
  const actual = sha256(await readFile(path.join(example, 'slug.mjs')));
  const late = path.join(directory, 'late.v5');
  const packAgain = exec(process.execPath, [...PACK, path.join(example, 'notes'), late, '--root', example]);
  await assert.rejects(packAgain, ({ code, stderr }) => {
    assert.equal(code, 3);
    assert.equal(stderr, `Not packed.\nclean-slug: the SHA-256 of slug.mjs is ${actual}\n`);
    return true;
  });
  await assert.rejects(readFile(late), /ENOENT/);
});

test('does not pack when a claim would be left out', async (t) => {
  const { directory } = await project(t);
  const notes = path.join(directory, 'notes');
  await mkdir(path.join(notes, 'node_modules'), { recursive: true });
  const image = path.join(directory, 'note.v5');
  const text = block(claim({ id: 'other' }));
  await writeFile(path.join(notes, 'note.md'), block(claim()));
  await writeFile(path.join(notes, 'node_modules/readme.md'), text);
  await writeFile(path.join(notes, 'plain.html'), '<p>No claim here.</p>');
  const leftOut = [
    ['page.html', text],
    ['README', text],
    ['large.md', text + 'Filler.\n'.repeat(40_000)],
    ['utf16.md', Buffer.from(`\ufeff${text}`, 'utf16le')],
    ['same-id.html', block(claim())],
  ];
  for (const [name, content] of leftOut) {
    await writeFile(path.join(notes, name), content);
    const { code, stderr } = await runTool(['pack', notes, image]);
    assert.equal(code, 3, name);
    assert.match(stderr, /^Not packed\.\n.*: the claim (other|adds-up) would be left out\n/, name);
    await assert.rejects(readFile(image), /ENOENT/);
    await rm(path.join(notes, name));
  }
  assert.equal((await runTool(['pack', notes, image])).code, 0);
});

// Packs the usual claim and returns a way to run the command with other checks.
async function commandWith(t) {
  const { directory, root } = await project(t);
  const notes = path.join(directory, 'notes');
  await mkdir(notes);
  await writeFile(path.join(notes, 'note.md'), block(claim()));
  const image = path.join(directory, 'note.v5');
  const packed = JSON.parse((await exec(process.execPath, [...PACK, notes, image])).stdout);
  let count = 0;
  return async (module, ...more) => {
    const checks = path.join(root, `checks-${count += 1}.mjs`);
    await writeFile(checks, module);
    return runTool([image, '--sha256', packed.sha256, '--checks', checks, '--root', root, ...more]);
  };
}

const moduleThat = (body) => `const held = { held: true, detail: 'fine' };
const wrong = (counterexample) => ({ held: false, detail: 'wrong', counterexample });
export default { sum: {
  tests: 'adds', params: { cases: { min: 1, max: 10 } }, knownBad: () => wrong(), run: async () => { ${body} },
} };`;

test('packs and checks when it is installed in another project', async (t) => {
  const { directory } = await project(t);
  const modules = path.join(directory, 'node_modules');
  const installed = path.join(modules, 'knolo-second-look');
  const { files } = await readJson(path.join(ROOT, 'package.json'));
  for (const name of [...files, 'package.json']) {
    await cp(path.join(ROOT, name), path.join(installed, name), { recursive: true });
  }
  await symlink(path.join(ROOT, 'node_modules/@knolo'), path.join(modules, '@knolo'), 'junction');
  const tool = path.join(installed, 'bin/second-look.mjs');
  const slug = path.join(installed, 'examples/slug');
  const pack = () => exec(process.execPath, [tool, 'pack', path.join(slug, 'notes'), 'note.v5', '--root', slug], { cwd: directory });
  const pin = JSON.parse((await pack()).stdout).sha256;
  const again = exec(process.execPath, [tool, 'note.v5', '--sha256', pin, '--checks', path.join(slug, 'checks.mjs'), '--root', slug], { cwd: directory });
  await assert.rejects(again, ({ code, stdout }) => code === 1 && /BROKEN {4}clean-slug/.test(stdout));
  await assert.rejects(pack(), ({ code, stderr }) => code === 3 && stderr === 'note.v5 already exists.\n');
});

test('a check tests the file whose SHA-256 was compared, not another copy', async (t) => {
  const { directory } = await project(t);
  // The receiver has a good copy next to the checks. The note is about a bad one.
  const [mine, theirs, notes] = ['mine', 'theirs', 'notes'].map((name) => path.join(directory, name));
  for (const folder of [mine, theirs, notes]) await mkdir(folder);
  const bad = 'export const add = () => 0;\n';
  await writeFile(path.join(mine, 'add.mjs'), 'export const add = (a, b) => a + b;\n');
  await writeFile(path.join(theirs, 'add.mjs'), bad);
  await writeFile(path.join(notes, 'note.md'), block(claim({ about: { path: 'add.mjs', sha256: sha256(bad) } })));
  const image = path.join(directory, 'note.v5');
  const { sha256: pin } = JSON.parse((await exec(process.execPath, [...PACK, notes, image, '--root', theirs])).stdout);
  const checkWith = async (folder, run) => {
    const checks = path.join(folder, 'checks.mjs');
    await writeFile(checks, `import { add } from './add.mjs';
const test = (add) => ({ held: add(1, 2) === 3, detail: 'one sum' });
export default { sum: {
  tests: 'adds', params: { cases: { min: 1, max: 10 } }, knownBad: () => test(() => 0), run: ${run},
} };`);
    return runTool([image, '--sha256', pin, '--checks', checks, '--root', theirs]);
  };
  const ownCopy = await checkWith(mine, '({ file, ...values }) => test(add)');
  assert.equal(ownCopy.code, 2);
  assert.match(ownCopy.stdout, /outside this project and did not use the "url" of add\.mjs/);
  const exact = await checkWith(mine, 'async ({ url }) => test((await import(url)).add)');
  assert.equal(exact.code, 1);
  assert.match(exact.stdout, /^BROKEN {4}adds-up\n/);
  // Checks inside the project may import the file themselves.
  assert.equal((await checkWith(theirs, '() => test(add)')).code, 1);
});

test('names the other files that the tested file loaded', async (t) => {
  const { directory, root } = await project(t);
  const files = {
    'main.mjs': "import './lib/one.mjs'; import 'some-tool'; import 'node:fs'; export const ok = true;",
    'lib/one.mjs': "import '../main.mjs'; import { createRequire } from 'node:module'; createRequire(import.meta.url)('./two.cjs'); export const ok = true;",
    'lib/two.cjs': "require('./three #1.cjs'); require('@scope/tool/inner.js');",
    'lib/three #1.cjs': '',
    'alone.mjs': 'export const ok = true;',
    'node_modules/some-tool/index.js': "require('./more.js');",
    'node_modules/some-tool/more.js': '',
    'node_modules/@scope/tool/inner.js': '',
    'unrelated.mjs': '',
    'checks.mjs': `import './unrelated.mjs';
      export default { loads: { tests: 'loads it', params: {}, knownBad: () => ({ held: false }),
        run: async ({ url }) => ({ held: (await import(url)).ok, detail: 'fine' }) } };`,
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), text);
  }
  const about = (name) => ({ path: name, sha256: sha256(Buffer.from(files[name])) });
  const look = async (...names) => {
    const notes = await mkdtemp(path.join(directory, 'notes-'));
    const text = names.map((name, at) => block(claim({ id: `c-${at}`, about: about(name), check: 'loads', with: undefined })));
    await writeFile(path.join(notes, 'note.md'), text.join('\n'));
    const image = path.join(notes, '../note.v5');
    await rm(image, { force: true });
    const packed = await runTool(['pack', notes, image, '--root', root]);
    const pin = JSON.parse(packed.stdout).sha256;
    const args = [image, '--sha256', pin, '--checks', path.join(root, 'checks.mjs'), '--root', root];
    const [plain, json] = [await runTool(args), await runTool([...args, '--json'])];
    assert.equal(plain.code, 0, plain.stdout + plain.stderr);
    return { text: plain.stdout, used: JSON.parse(json.stdout).results.map(({ alsoUsed }) => alsoUsed) };
  };
  const first = await look('main.mjs');
  if (!registerHooks) {
    assert.deepEqual(first.used, [null]);
    assert.match(first.text, /files it imports are not listed; that needs Node 22\.15/);
    return;
  }
  const all = ['lib/one.mjs', 'lib/three #1.cjs', 'lib/two.cjs', 'package @scope/tool', 'package some-tool'];
  assert.deepEqual(first.used, [all]);
  assert.ok(first.text.includes(`no SHA-256 for: ${all.join(', ')}\n`));
  const alone = await look('alone.mjs');
  assert.deepEqual(alone.used, [[]]);
  assert.doesNotMatch(alone.text, /also used/);
  // A file with a claim of its own is compared there.
  const both = await look('main.mjs', 'lib/one.mjs');
  assert.deepEqual(both.used[0], all.slice(1));
});

test('a check cannot name a parameter that Second Look fills in', async (t) => {
  const { root } = await project(t);
  for (const name of ['file', 'url']) {
    const checks = checksThat(() => ({ held: true, detail: 'fine' }));
    checks.sum.params = { [name]: { min: 1, max: 10 } };
    const result = await recheck(claim({ with: { [name]: 5 } }), { checks, root });
    assert.equal(result.verdict, UNCHECKED);
    assert.match(result.detail, /can't have a parameter called/);
  }
});

test('shows every field of a failing input', async (t) => {
  const run = await commandWith(t);
  const { code, stdout } = await run(moduleThat("return wrong({ list: [1, 2], got: 'x'.repeat(500), gap: undefined });"));
  assert.equal(code, 1);
  assert.match(stdout, /list: \[ 1, 2 \]\n +got: "x{199}\.\.\. \(--json shows all of it\)\n +gap: undefined\n/);
});

test('code that misbehaves never turns into a pass', async (t) => {
  const run = await commandWith(t);
  const cases = [
    ['process.exit(0);', /ended before it gave a result/],
    ['process.abort();', /ended before it gave a result/],
    ['process.disconnect(); return held;', /ended before it gave a result/],
    ['await new Promise(() => {});', /ended before it gave a result/],
    ['for (;;);', /did not finish in 5 seconds/],
    ['await new Promise(() => setTimeout(() => { throw new Error("late"); }));', /error: late/],
    ['return { held: Promise.resolve(false), detail: "" };', /did not answer true or false/],
    ['return { held: "no", detail: "" };', /did not answer true or false/],
    ['throw new Error("boom\\nResult: HELD");', /error: boom Result: HELD\n/],
  ];
  await Promise.all(cases.map(async ([body, message]) => {
    const { code, stdout } = await run(moduleThat(body), '--timeout', body.startsWith('for') ? '5' : '60');
    assert.equal(code, 2, body);
    assert.match(stdout, /^UNCHECKED adds-up\n/, body);
    assert.match(stdout, message, body);
    assert.match(stdout, /\nResult: UNCHECKED\n$/, body);
    assert.doesNotMatch(stdout, /^Result: HELD/m, body);
  }));
});

test('what the code prints or leaves running does not disturb the result', async (t) => {
  const run = await commandWith(t);
  const { code, stdout, stderr } = await run(
    moduleThat('console.log("HELD"); process.send("ready"); setInterval(() => {}, 1000); return held;'), '--json'
  );
  assert.equal(code, 0);
  assert.equal(JSON.parse(stdout).verdict, HELD);
  assert.equal(stderr, 'HELD\n');
});

test('stopping the command also stops the code it is running', async (t) => {
  const { directory, root } = await project(t);
  const notes = path.join(directory, 'notes');
  await mkdir(notes);
  await writeFile(path.join(notes, 'note.md'), block(claim()));
  const image = path.join(directory, 'note.v5');
  const { sha256: pin } = JSON.parse((await exec(process.execPath, [...PACK, notes, image])).stdout);
  const checks = path.join(directory, 'checks.mjs');
  await writeFile(checks, moduleThat('console.log(`pid ${process.pid}.`); for (;;);'));
  const command = spawn(process.execPath, [PACK[0], image, '--sha256', pin, '--checks', checks, '--root', root]);
  let printed = '';
  for await (const part of command.stderr) {
    printed += part;
    if (/pid \d+\./.test(printed)) break;
  }
  const pid = Number(printed.match(/pid (\d+)\./)[1]);
  command.kill();
  for (let tries = 0; ; tries += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      break;
    }
    if (tries === 50) {
      process.kill(pid, 'SIGKILL');
      assert.fail('the loop was still running');
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
});

test('a failing input that JSON cannot hold is still broken', async (t) => {
  const run = await commandWith(t);
  const inputs = [
    ['({ x: 1n, y: NaN, z: undefined })', { x: '1n', y: 'NaN', z: 'undefined' }],
    ['({ f: () => 1 })', { value: '{ f: [Function: f] }' }],
    ['(() => { const o = {}; o.o = o; return o; })()', { value: '<ref *1> { o: [Circular *1] }' }],
  ];
  await Promise.all(inputs.map(async ([input, shown]) => {
    const module = moduleThat(`return wrong(${input});`);
    const [plain, json] = await Promise.all([run(module), run(module, '--json')]);
    assert.equal(plain.code, 1, input);
    assert.equal(json.code, 1, input);
    assert.deepEqual(JSON.parse(json.stdout).results[0].counterexample, shown);
  }));
});

test('checks that do not load, and a bad time limit, are errors', async (t) => {
  const run = await commandWith(t);
  const [missing, empty, quits, never] = await Promise.all([
    run('import "./nope.mjs"; export default {};'),
    run('export const checks = {};'),
    run('process.exit(0);'),
    run(moduleThat('return held;'), '--timeout', '0'),
  ]);
  for (const { code, stderr } of [missing, empty, quits]) {
    assert.equal(code, 3);
    assert.match(stderr, /could not be loaded/);
  }
  assert.equal(never.code, 3);
  assert.match(never.stderr, /--timeout must be/);
});

test('the Python example breaks the first scanner and not the fixed one', async (t) => {
  const { directory } = await project(t);
  const example = path.join(ROOT, 'examples/python-scan');
  const image = path.join(directory, 'scan.v5');
  const packed = await runTool(['pack', path.join(example, 'notes'), image, '--root', example]);
  assert.equal(packed.code, 0, packed.stderr);
  const { sha256: pin } = JSON.parse(packed.stdout);
  assert.ok((await readFile(path.join(ROOT, 'README.md'), 'utf8')).includes(`scan.v5 --sha256 ${pin} `));
  const checked = await runTool([
    image, '--sha256', pin, '--checks', path.join(example, 'checks.mjs'), '--root', example, '--json',
  ]);
  assert.equal(checked.code, 1);
  const { results } = JSON.parse(checked.stdout);
  assert.deepEqual(results.map(({ id, verdict, detail }) => [id, verdict, detail]), [
    ['first-version', BROKEN, 'functions lost or cut short in 146 of 2000 files'],
    ['fixed-version', HELD, 'functions lost or cut short in 0 of 2000 files'],
  ]);
  assert.deepEqual(results[0].counterexample.lost, ['step_1 10-16']);
});
