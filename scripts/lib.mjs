import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildImage, knoloBin, run, writeJson } from '../src/pack.mjs';
import { McpStdioClient } from './mcp-client.mjs';

export { readJson, sha256, withTemp, writeJson } from '../src/pack.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EDITIONS = ['first', 'revised'];
export const QUERY = 'returns same expanded query as the published function';
const AGENT = 'second-look';

export const cli = (...args) => run(knoloBin('cli', 'knolo.mjs'), args);
export const imagePath = (edition) => path.join(ROOT, 'packs', edition, 'handoff.v5');
export const policyPath = (edition) => path.join(ROOT, 'packs', edition, 'policy.json');

export const buildEdition = (edition, temp) =>
  buildImage(
    [path.join(ROOT, 'knowledge', 'shared'), path.join(ROOT, 'knowledge', edition)],
    path.join(temp, edition)
  );

// Opens an image in the published MCP server, the way a receiving agent would.
async function withServer(edition, pin, temp, use) {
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
    knoloBin('mcp', 'knolo-mcp.mjs'),
    '--config',
    config,
  ]);
  const search = (query) =>
    client.callTool('knolo_search', { imageIds: [edition], query, limit: 3 });
  try {
    await client.initialize();
    return await use(search, auditDir);
  } finally {
    await client.close();
  }
}

// Searches for the claim and exports the receipt of that search as a portable bundle.
export const searchWithReceipt = (edition, pin, temp, bundle) =>
  withServer(edition, pin, temp, async (search, auditDir) => {
    const found = await search(QUERY);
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
  });

// Asks every question and gives the place of its note in the first three results, or 0.
export const askQuestions = (edition, pin, temp, image, questions) =>
  withServer(edition, pin, temp, async (search) => {
    const paths = new Map(image.objects.map(({ id, meta }) => [id, meta?.path]));
    const places = [];
    for (const { question, expectedSources: [source] } of questions) {
      const { hits } = await search(question);
      places.push(hits.findIndex((hit) => paths.get(hit.objectId) === source) + 1);
    }
    return places;
  });
