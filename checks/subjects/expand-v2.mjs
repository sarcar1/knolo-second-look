// expandQueryWithGraph as proposed in HiveForensics-AI/knolo-core#4569 at commit
// 6fa7f4fa, compiled from TypeScript. Only the imports were changed. Apache-2.0.
import { expandLabelToTerms, normalize, tokenize } from '../core-internals.mjs';
function compareCodeUnits(a, b) {
    return a < b ? -1 : a > b ? 1 : 0;
}
function hasOwn(value, key) {
    return Object.prototype.hasOwnProperty.call(value, key);
}
export function expandQueryWithGraph(pack, queryString, opts = {}) {
    const graph = pack.claimGraph;
    if (!graph || graph.nodes.length === 0 || graph.edges.length === 0)
        return queryString;
    const rawMax = opts.maxExtraTerms;
    const maxExtraTerms = typeof rawMax === 'number' && Number.isFinite(rawMax)
        ? Math.max(1, Math.trunc(rawMax))
        : 12;
    const predicates = new Set((opts.predicates ?? ['defined_as', 'is', 'mentions', 'ref']).map((p) => normalize(p)));
    const qTokens = tokenize(queryString).map((t) => t.term);
    if (qTokens.length === 0)
        return queryString;
    const qSet = new Set(qTokens);
    const candidateLimit = maxExtraTerms * 4;
    const candidateNodeIds = new Set();
    const rawLabelToId = graph.index?.labelToId;
    if (rawLabelToId && typeof rawLabelToId === 'object') {
        for (const token of qSet) {
            if (!hasOwn(rawLabelToId, token))
                continue;
            const nodeId = rawLabelToId[token];
            if (typeof nodeId === 'string')
                candidateNodeIds.add(nodeId);
        }
        const sortedTokens = [...qSet].sort(compareCodeUnits);
        if (candidateNodeIds.size >= candidateLimit) {
            // Exact matches alone filled the limit. The prefix scan still visits the
            // first label in code-unit order before it stops, so keep that candidate.
            let firstLabel;
            for (const labelNorm of Object.keys(rawLabelToId)) {
                if (typeof rawLabelToId[labelNorm] !== 'string')
                    continue;
                if (firstLabel === undefined || labelNorm < firstLabel)
                    firstLabel = labelNorm;
            }
            if (firstLabel !== undefined && firstLabel.startsWith(sortedTokens[0]))
                candidateNodeIds.add(rawLabelToId[firstLabel]);
        }
        else {
            const tokenBuckets = sortedTokens.map(() => []);
            for (const labelNorm of Object.keys(rawLabelToId)) {
                const nodeId = rawLabelToId[labelNorm];
                if (typeof nodeId !== 'string')
                    continue;
                for (let t = 0; t < sortedTokens.length; t += 1) {
                    if (labelNorm.startsWith(sortedTokens[t])) {
                        tokenBuckets[t].push([labelNorm, nodeId]);
                    }
                }
            }
            for (let t = 0; t < tokenBuckets.length; t += 1) {
                const bucket = tokenBuckets[t];
                if (bucket.length === 0)
                    continue;
                bucket.sort((a, b) => compareCodeUnits(a[0], b[0]));
                for (let i = 0; i < bucket.length; i += 1) {
                    candidateNodeIds.add(bucket[i][1]);
                    if (candidateNodeIds.size >= candidateLimit)
                        break;
                }
                if (candidateNodeIds.size >= candidateLimit)
                    break;
            }
        }
    }
    if (candidateNodeIds.size === 0)
        return queryString;
    const edgeById = new Map();
    for (let i = 0; i < graph.edges.length; i += 1) {
        const edge = graph.edges[i];
        if (edge)
            edgeById.set(edge.id, edge);
    }
    const nodeById = new Map();
    for (let i = 0; i < graph.nodes.length; i += 1) {
        const node = graph.nodes[i];
        if (node && !nodeById.has(node.id)) {
            nodeById.set(node.id, node);
        }
    }
    const rawOutIdx = graph.index?.out;
    const outIdx = rawOutIdx && typeof rawOutIdx === 'object' ? rawOutIdx : null;
    const extraTerms = new Set();
    const sortedNodeIds = [...candidateNodeIds].sort(compareCodeUnits);
    for (const nodeId of sortedNodeIds) {
        const rawEdgeIds = outIdx !== null && hasOwn(outIdx, nodeId) ? outIdx[nodeId] : undefined;
        const edgeIds = [];
        if (Array.isArray(rawEdgeIds)) {
            for (let i = 0; i < rawEdgeIds.length; i++) {
                if (!hasOwn(rawEdgeIds, i))
                    continue;
                const edgeId = rawEdgeIds[i];
                if (typeof edgeId === 'string')
                    edgeIds.push(edgeId);
            }
            edgeIds.sort(compareCodeUnits);
        }
        for (const edgeId of edgeIds) {
            const edge = edgeById.get(edgeId);
            if (!edge || !predicates.has(normalize(edge.p)))
                continue;
            const target = nodeById.get(edge.to);
            if (!target)
                continue;
            for (const term of expandLabelToTerms(target.label)) {
                if (!qSet.has(term))
                    extraTerms.add(term);
                if (extraTerms.size >= maxExtraTerms)
                    break;
            }
            if (extraTerms.size >= maxExtraTerms)
                break;
        }
        if (extraTerms.size >= maxExtraTerms)
            break;
    }
    if (extraTerms.size === 0)
        return queryString;
    return `${queryString} ${[...extraTerms].sort(compareCodeUnits).join(' ')}`.trim();
}
