# Handoff: faster claim-graph query expansion

Subject: `expandQueryWithGraph` in HiveForensics-AI/knolo-core, pull request 4569,
commit `feefbae8`. It replaces a sort of every label, and a scan of every node for
each edge, with lookups.

## Claim: same output

The pull request described the output as bit-for-bit identical.

```claim
{
  "id": "same-output",
  "says": "This version returns the same expanded query as the published function.",
  "about": { "path": "checks/subjects/expand-v1.mjs", "sha256": "dbc2a6fa04b76ec27a6e72ec73ea08dedac297c1ecf19633ae366fc2bd5e4a89" },
  "check": "same-output-as-published",
  "with": { "cases": 20000, "seed": 987 }
}
```

## Claim: fewer node reads

Each edge used to search the node list from the start.

```claim
{
  "id": "fewer-node-reads",
  "says": "This version reads fewer node ids than the published function on a large graph.",
  "about": { "path": "checks/subjects/expand-v1.mjs", "sha256": "dbc2a6fa04b76ec27a6e72ec73ea08dedac297c1ecf19633ae366fc2bd5e4a89" },
  "check": "fewer-node-reads",
  "with": { "nodes": 2000 }
}
```

## Claim: twice as fast

```claim
{
  "id": "twice-as-fast",
  "says": "This version is 2.02 times faster on a graph with 10,000 nodes.",
  "check": null,
  "why": "a stopwatch result from one machine; repeat the benchmark before quoting it"
}
```
