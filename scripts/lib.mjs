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
    knoloBin('mcp', 'knolo-mcp.mjs'),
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
