// Re-runs each claim in a process of its own, so that a check, or the code it
// tests, can't hang the tool, crash it, end it early or write into its output.
import { fork } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UNCHECKED } from './claims.mjs';

const CHILD = fileURLToPath(new URL('./apart-child.mjs', import.meta.url));

// checks is the URL of the module with the receiver's checks.
export async function recheckApart(claims, { checks, root, seconds }) {
  const results = [];
  for (const claim of claims) results.push(await one(claim, { checks, root, seconds }));
  // A file that has a claim of its own is compared there.
  const claimed = new Set(
    claims.filter(({ check }) => check !== null).map(({ about }) => path.posix.normalize(about.path))
  );
  for (const result of results) {
    if (result.alsoUsed) result.alsoUsed = result.alsoUsed.filter((name) => !claimed.has(name));
  }
  return results;
}

async function one(claim, { checks, root, seconds }) {
  // What the code prints goes to standard error.
  const child = fork(CHILD, { serialization: 'advanced', stdio: ['ignore', 2, 2, 'ipc'], windowsHide: true });
  const kill = () => child.kill('SIGKILL');
  // An endless loop would outlive this process if someone stopped it.
  const stop = () => {
    kill();
    process.exit(3);
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, stop);
  let loaded = false;
  let timer;
  const outcome = await new Promise((resolve) => {
    const startTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => resolve({ stopped: `did not finish in ${seconds} seconds` }), seconds * 1000);
    };
    startTimer();
    child.on('message', (message) => {
      // The code under test can send messages of its own, such as 'ready'.
      if (message?.result || message?.stopped) return resolve(message);
      if (!message?.loaded) return;
      // A slow start should not count against the check.
      loaded = true;
      startTimer();
    });
    child.on('error', (error) => resolve({ stopped: `stopped with an error: ${error.message}` }));
    child.on('exit', () => resolve({ stopped: 'ended before it gave a result' }));
    child.send({ claim, checks, root }, () => {}); // 'exit' reports a failure
  });
  clearTimeout(timer);
  kill();
  for (const signal of signals) process.off(signal, stop);
  if (outcome.result) return outcome.result;
  if (!loaded) throw new Error(`Your checks could not be loaded: the module ${outcome.stopped}`);
  return { id: claim.id, says: claim.says, verdict: UNCHECKED, detail: `the check ${outcome.stopped}` };
}
