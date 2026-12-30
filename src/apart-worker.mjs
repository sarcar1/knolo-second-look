import { inspect } from 'node:util';
import { parentPort, workerData } from 'node:worker_threads';
import { recheck } from './second-look.mjs';

const { claim, root } = workerData;
const { default: checks } = await import(workerData.checks);
if (!checks) throw new Error('it has no default export');
parentPort.postMessage({ loaded: true });
const result = await recheck(claim, { checks, root });
try {
  parentPort.postMessage({ result });
} catch {
  // A function, for example, can't be sent. Its description can.
  const { counterexample, detail } = result;
  parentPort.postMessage({
    result: { ...result, detail: String(detail), counterexample: { value: inspect(counterexample) } },
  });
}
