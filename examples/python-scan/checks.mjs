// The receiver wrote this check. It writes small Python files itself, so it knows
// where every function is without asking the scanner under test.
import { scanPython as first } from './scan-first.mjs';
import { scanPython as fixed } from './scan-fixed.mjs';

const versions = { 'scan-first.mjs': first, 'scan-fixed.mjs': fixed };

// Everyday sentences. The line breaks fall wherever the text happens to wrap.
// Without the one that has a colon, this check never finds the bug.
const SENTENCES = [
  'Load the saved quotes and return them in the order they arrived.',
  'The result is a small class that later calls can share.',
  'An empty list means that nothing was found.',
  'Use this when the class is already open and you only need one value.',
  'The caller has to close the file.',
  'Returns: the first items, up to the limit.',
];

function random(seed) {
  let state = seed >>> 0;
  return (limit) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % limit;
  };
}

function wrap(text, width, indent) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const line = lines.at(-1);
    if (line && line.length + word.length >= width) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines.map((line) => indent + line);
}

// Returns Python source and, for each function in it, its name and lines.
function writeModule(pick) {
  const lines = [];
  const expected = [];
  const count = 2 + pick(12);
  for (let i = 0; i < count; i += 1) {
    const start = lines.length + 1;
    const name = `step_${i}`;
    if (pick(2)) lines.push(`def ${name}(items, limit=10):`);
    else lines.push(`def ${name}(`, '    items,', '    limit=10,', '):');
    if (pick(2)) {
      const text = Array.from({ length: 1 + pick(3) }, () => SENTENCES[pick(SENTENCES.length)]);
      lines.push('    """', ...wrap(text.join(' '), 30 + pick(40), '    '), '    """');
    }
    lines.push('    return items[:limit]');
    expected.push(`${name} ${start}-${lines.length}`);
    lines.push('', '');
  }
  return { source: lines.join('\n'), expected };
}

function findsEveryFunction(scan, { files, seed }) {
  const pick = random(seed);
  let wrong = 0;
  let example = null;
  for (let i = 0; i < files; i += 1) {
    const { source, expected } = writeModule(pick);
    const found = scan('sample.py', source).map((it) => `${it.name} ${it.start}-${it.end}`);
    const lost = expected.filter((it) => !found.includes(it));
    if (!lost.length) continue;
    wrong += 1;
    if (!example || source.length < example.source.length) example = { lost, found, source };
  }
  return {
    held: wrong === 0,
    detail: `functions lost or cut short in ${wrong} of ${files} files`,
    counterexample: example,
  };
}

export default {
  'finds-every-function': {
    tests: 'writes random Python files and looks for every function it wrote, first line to last',
    params: { files: { min: 100, max: 100000 }, seed: { min: 1, max: 2 ** 31 } },
    // Misses only the twelfth function in a file, so the check has to be sensitive.
    knownBad: (values) =>
      findsEveryFunction((...args) => fixed(...args).filter((_, i) => i !== 11), values),
    run({ file, ...values }) {
      const scan = versions[file];
      return scan ? findsEveryFunction(scan, values) : null;
    },
  },
};
