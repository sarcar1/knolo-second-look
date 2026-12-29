// The receiver's checks. A handoff note can name one of these and pass it plain
// values. It cannot add a check, change one, or choose the test inputs.
import { expandQueryWithGraph as published } from '@knolo/core';
import { expandQueryWithGraph as v1 } from './subjects/expand-v1.mjs';
import { expandQueryWithGraph as v2 } from './subjects/expand-v2.mjs';

export const subjects = {
  'checks/subjects/expand-v1.mjs': v1,
  'checks/subjects/expand-v2.mjs': v2,
};

// Drops the last added term, but only when it added several: a rare mistake, so
// the check has to be sensitive to notice it.
export function withoutLastTerm(pack, query, options) {
  const expanded = published(pack, query, options);
  const added = expanded.slice(query.length).trim().split(' ');
  return added.length > 3 ? expanded.slice(0, expanded.lastIndexOf(' ')) : expanded;
}

function random(seed) {
  let state = seed >>> 0;
  return (limit) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 8) % limit;
  };
}

const WORDS = [
  'a', 'ab', 'abc', 'abd', 'b', 'ba', 'bab', 'c', 'ca', 'cab', 'd', 'da',
  'constructor', 'é', 'éa',
];

// Typical inputs use a short query and the default limit. Inputs near the limit
// use a long query and room for only one extra term, so exact matches can fill
// the candidate list before the prefix scan starts.
export function makeCase(pick, nearLimit) {
  const word = () => WORDS[pick(WORDS.length)];
  const size = 1 + pick(14);
  const nodes = [];
  const edges = [];
  const labelToId = {};
  const out = {};
  for (let i = 0; i < size; i += 1) {
    const label = pick(3) ? word() : `${word()} ${word()}`;
    const id = `n${pick(size + 2)}`;
    nodes.push({ id, label });
    if (pick(10)) labelToId[pick(5) ? label : word()] = id;
  }
  const edgeCount = 1 + pick(20);
  for (let i = 0; i < edgeCount; i += 1) {
    const edge = {
      id: `e${pick(25)}`,
      from: `n${pick(size + 2)}`,
      to: `n${pick(size + 2)}`,
      p: ['is', 'ref', 'mentions', 'other'][pick(4)],
    };
    edges.push(edge);
    (out[edge.from] ??= []).push(edge.id);
  }
  const words = nearLimit ? 6 + pick(10) : 1 + pick(3);
  return {
    pack: { claimGraph: { nodes, edges, index: { labelToId, out } } },
    query: Array.from({ length: words }, word).join(' '),
    options: nearLimit ? { maxExtraTerms: 1 } : {},
  };
}

// Yields null for a case where both versions agree, and the case itself where
// they do not.
export function* compare(candidate, cases, seed, nearLimit) {
  const pick = random(seed);
  for (let i = 0; i < cases; i += 1) {
    const input = makeCase(pick, nearLimit);
    const expected = published(input.pack, input.query, input.options);
    const actual = candidate(input.pack, input.query, input.options);
    yield expected === actual ? null : { ...input, expected, actual };
  }
}

function compareOutputs(candidate, cases, seed, nearLimit) {
  let different = 0;
  let smallest = null;
  for (const failure of compare(candidate, cases, seed, nearLimit)) {
    if (!failure) continue;
    different += 1;
    const { pack, query, options } = failure;
    const size = JSON.stringify({ pack, query, options }).length;
    if (!smallest || size < smallest.size) smallest = { size, example: failure };
  }
  return { different, example: smallest?.example ?? null };
}

// Counts how often a function reads the id of a node in a chain-shaped graph.
// A count is the same on every machine. A stopwatch is not.
export function countNodeReads(expand, size) {
  let reads = 0;
  const label = (i) => `topic${String(i).padStart(5, '0')}`;
  const nodes = Array.from({ length: size }, (_, i) => ({
    get id() {
      reads += 1;
      return `n${i}`;
    },
    label: label(i),
  }));
  const edges = [];
  const labelToId = {};
  const out = {};
  for (let i = 0; i < size; i += 1) {
    labelToId[label(i)] = `n${i}`;
    // Every edge points at the last node, whose label repeats the query word.
    // No extra term is ever added, so the function visits every candidate.
    const edge = { id: `e${i}`, from: `n${i}`, to: `n${size - 1}`, p: 'is' };
    edges.push(edge);
    out[edge.from] = [edge.id];
  }
  nodes[size - 1].label = 'topic';
  expand(
    { claimGraph: { nodes, edges, index: { labelToId, out } } },
    'topic',
    { maxExtraTerms: 50 }
  );
  return reads;
}

function sameOutput(candidate, { cases, seed }) {
  const typical = compareOutputs(candidate, cases, seed, false);
  const nearLimit = compareOutputs(candidate, cases, seed, true);
  return {
    held: typical.different + nearLimit.different === 0,
    detail:
      `typical inputs: ${typical.different} of ${cases} differ; ` +
      `inputs near the limit: ${nearLimit.different} of ${cases} differ`,
    counterexample: nearLimit.example ?? typical.example,
  };
}

function fewerReads(candidate, { nodes }) {
  const before = countNodeReads(published, nodes);
  const after = countNodeReads(candidate, nodes);
  return {
    held: after < before,
    detail: `published reads ${before} node ids, this version reads ${after}`,
  };
}

// Every check also names a version that is known to be wrong. Second Look runs
// that one first, and does not trust a check that lets it through.
export default {
  'same-output-as-published': {
    tests: 'compares the text both versions return, on random small graphs',
    params: { cases: { min: 1000, max: 500000 }, seed: { min: 1, max: 2 ** 31 } },
    knownBad: (values) => sameOutput(withoutLastTerm, values),
    run({ file, ...values }) {
      const candidate = subjects[file];
      return candidate ? sameOutput(candidate, values) : null;
    },
  },
  'fewer-node-reads': {
    tests: 'counts how often each version reads a node id, on one large graph',
    params: { nodes: { min: 10, max: 20000 } },
    // The published function never reads fewer node ids than itself.
    knownBad: (values) => fewerReads(published, values),
    run({ file, ...values }) {
      const candidate = subjects[file];
      return candidate ? fewerReads(candidate, values) : null;
    },
  },
};
