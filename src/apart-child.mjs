import { inspect } from 'node:util';
import { UNCHECKED, alsoUsed, recheck } from './second-look.mjs';
import { watchImports } from './uses.mjs';

// Stay until the parent has read the answer. It ends this process then.
const answer = (message) => {
  if (!process.connected) process.exit(1); // the code under test hung up
  process.channel.ref();
  process.send(message);
};
process.on('uncaughtException', (error) =>
  answer({ stopped: `stopped with an error: ${error?.message ?? error}` })
);

const { claim, checks: url, root } = await new Promise((resolve) => process.once('message', resolve));
const importsOf = watchImports();
const { default: checks } = await import(url);
if (!checks) throw new Error('it has no default export');
process.send({ loaded: true });
const result = await recheck(claim, { checks, root, checksUrl: url });
if (result.verdict !== UNCHECKED) result.alsoUsed = await alsoUsed(claim, { root, importsOf });
try {
  answer({ result });
} catch {
  // A function, for example, can't be sent. Its description can.
  const { counterexample, detail } = result;
  answer({
    result: { ...result, detail: String(detail), counterexample: { value: inspect(counterexample) } },
  });
}
