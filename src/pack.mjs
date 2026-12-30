// Packs a folder of Markdown notes into an image with @knolo/box.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { mountPinned, parseClaims, readClaims, readInside } from './second-look.mjs';

const exec = promisify(execFile);
const AGENT = 'second-look';

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
export const writeJson = (file, value) =>
  writeFile(file, `${JSON.stringify(value, null, 2)}\n`);

// The command of a Knolo package. npm puts the package next to this one when
// Second Look is installed in another project, and inside it in a clone.
export function knoloBin(name, file) {
  const folders = createRequire(import.meta.url).resolve.paths(`@knolo/${name}`);
  const found = folders
    .map((folder) => path.join(folder, '@knolo', name, 'bin', file))
    .find((candidate) => existsSync(candidate));
  if (!found) throw new Error(`@knolo/${name} is not installed. Run npm install first.`);
  return found;
}

export async function run(script, args) {
  return (await exec(process.execPath, [script, ...args], { encoding: 'utf8' })).stdout;
}

const box = (...args) => run(knoloBin('box', 'knolo-box.mjs'), args);

export async function withTemp(work) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'second-look-'));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

// Builds one image from the given folders with Box, reading nothing else on this
// machine, and exports it for sharing.
export async function buildImage(folders, work) {
  const files = path.join(work, 'files');
  await mkdir(files, { recursive: true });
  for (const folder of folders) await cp(folder, files, { recursive: true });
  const output = path.join(work, 'box');
  const exported = path.join(work, 'export');
  const config = path.join(work, 'box.json');
  await writeJson(config, {
    agentId: AGENT,
    agents: [AGENT],
    grokHome: path.join(work, 'empty'),
    output,
    scopes: {
      files: { roots: [files] },
      skills: { roots: [] },
      memory: { roots: [] },
      transcripts: { roots: [] },
    },
  });
  await box('build', '--config', config, '--strict');
  await box('export', '--config', config, '--out', exported, '--license', 'Apache-2.0', '--scope', 'files');
  return {
    image: new Uint8Array(await readFile(path.join(exported, 'files.v5'))),
    policy: await readJson(path.join(output, 'policy.json')),
  };
}

// Writes the image and returns the pin to send with it.
export async function packNotes(folder, out, { root } = {}) {
  if (!(await stat(folder)).isDirectory()) throw new Error(`${folder} is not a folder.`);
  return withTemp(async (temp) => {
    const { image } = await buildImage([path.resolve(folder)], temp);
    const pin = sha256(image);
    const mounted = await mountPinned(image, { sha256: pin });
    const claims = readClaims(mounted);
    await checkNothingLeftOut(folder, claims);
    if (root !== undefined) await checkFiles(claims, root);
    try {
      await writeFile(out, image, { flag: 'wx' });
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error(`${out} already exists.`);
      throw error;
    }
    return { image: out, sha256: pin, stateRoot: mounted.stateRoot, claims: claims.map(({ id }) => id) };
  });
}

// Box skips some files, such as large ones and .html. The sender has to know when that drops a claim.
async function checkNothingLeftOut(folder, claims) {
  const packed = new Set(claims.map(({ id }) => id));
  const problems = [];
  for (const file of (await readdir(folder, { recursive: true })).sort()) {
    if (/(^|[\\/])(node_modules|\.git)([\\/]|$)/.test(file)) continue;
    const bytes = await readFile(path.join(folder, file)).catch(() => null);
    if (!bytes) continue; // a folder
    try {
      for (const { id } of parseClaims(readText(bytes))) {
        // Each packed claim accounts for one block, so a second one was left out.
        if (!packed.delete(id)) problems.push(`${file}: the claim ${id} would be left out`);
      }
    } catch (error) {
      problems.push(`${file}: ${error.message}`);
    }
  }
  if (problems.length) {
    throw new Error(
      `Not packed.\n${problems.join('\n')}\nBox packs .md, .mdx, .markdown and .txt files with UTF-8 text, up to 256 KiB each, and leaves out folders such as dist.`
    );
  }
}

// Windows PowerShell can write UTF-16, which Box does not read as text.
const readText = (bytes) =>
  new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : 'utf-8').decode(bytes);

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
