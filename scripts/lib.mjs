import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { McpStdioClient } from './mcp-client.mjs';

const exec = promisify(execFile);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EDITIONS = ['first', 'revised'];
export const QUERY = 'returns same expanded query as the published function';
const AGENT = 'second-look';

const bin = (name, file) => path.join(ROOT, 'node_modules', '@knolo', name, 'bin', file);
export const cli = (...args) => run(bin('cli', 'knolo.mjs'), args);
const box = (...args) => run(bin('box', 'knolo-box.mjs'), args);

async function run(script, args) {
  return (await exec(process.execPath, [script, ...args], { encoding: 'utf8' })).stdout;
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
export const writeJson = (file, value) =>
  writeFile(file, `${JSON.stringify(value, null, 2)}\n`);
export const imagePath = (edition) => path.join(ROOT, 'packs', edition, 'handoff.v5');
export const policyPath = (edition) => path.join(ROOT, 'packs', edition, 'policy.json');

export async function withTemp(work) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'second-look-'));
  try {
    return await work(directory);
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
}

export const buildEdition = (edition, temp) =>
  buildImage(
    [path.join(ROOT, 'knowledge', 'shared'), path.join(ROOT, 'knowledge', edition)],
    path.join(temp, edition)
  );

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

// Asks the published MCP server for the claim, the way a receiving agent would,
// and exports the receipt of that search as a portable bundle.
export async function searchWithReceipt(edition, pin, temp, bundle) {
  const auditDir = path.join(temp, `audit-${edition}`);
  await mkdir(auditDir, { recursive: true });
  const config = path.join(temp, `mcp-${edition}.json`);
  await writeJson(config, {
    agentId: AGENT,
    auditDir,
    mounts: [
      {
        id: edition,
        path: imagePath(edition),
        sha256: pin.sha256,
        stateRoot: pin.stateRoot,
        policyPath: policyPath(edition),
        agents: [AGENT],
        principal: 'box:reader',
      },
    ],
  });
  const client = new McpStdioClient(process.execPath, [
    bin('mcp', 'knolo-mcp.mjs'),
    '--config',
    config,
  ]);
  try {
    await client.initialize();
    const found = await client.callTool('knolo_search', {
      imageIds: [edition],
      query: QUERY,
      limit: 3,
    });
    const receiptId = found.receipts?.[0]?.receiptId ?? found.hits?.[0]?.receiptId;
    if (!receiptId || !found.hits?.length) throw new Error(`${edition}: nothing found`);
    await cli(
      'receipt', 'export', receiptId,
      '--audit-dir', auditDir,
      '--policy', policyPath(edition),
      '--principal', 'box:reader',
      '--out', bundle
    );
    return { hits: found.hits.map((hit) => hit.objectId) };
  } finally {
    await client.close();
  }
}
