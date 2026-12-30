// Re-runs each claim in a thread of its own, so that a check, or the code it
// tests, can't hang the tool, end it early or write into its output.
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { UNCHECKED } from './claims.mjs';

const WORKER = new URL('./apart-worker.mjs', import.meta.url);

// checks is the URL of the module with the receiver's checks.
export async function recheckApart(claims, { checks, root, seconds }) {
  const results = [];
  for (const claim of claims) results.push(await one(claim, { checks, root, seconds }));
  return results;
}

async function one(claim, { checks, root, seconds }) {
  const worker = new Worker(WORKER, { workerData: { checks, claim, root }, stdout: true });
  worker.stdout.pipe(process.stderr, { end: false });
  let loaded = false;
  let timer;
  const outcome = await new Promise((resolve) => {
    const late = () => resolve({ stopped: `did not finish in ${seconds} seconds` });
    timer = setTimeout(late, seconds * 1000);
    worker.on('message', (message) => {
      if (!message.loaded) return resolve(message);
      // A slow start should not count against the check.
      loaded = true;
      clearTimeout(timer);
      timer = setTimeout(late, seconds * 1000);
    });
    worker.on('error', (error) => resolve({ stopped: `stopped with an error: ${error?.message ?? error}` }));
    worker.on('exit', () => resolve({ stopped: 'ended before it gave a result' }));
  });
  clearTimeout(timer);
  const closed = worker.stdout.readableEnded ? null : once(worker.stdout, 'end');
  await worker.terminate();
  await closed;
  if (outcome.result) return outcome.result;
  if (!loaded) throw new Error(`Your checks could not be loaded: the module ${outcome.stopped}`);
  return { id: claim.id, says: claim.says, verdict: UNCHECKED, detail: `the check ${outcome.stopped}` };
}
