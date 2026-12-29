# Handoff: faster claim-graph query expansion

Subject: `expandQueryWithGraph` in HiveForensics-AI/knolo-core, pull request 4569,
commit `6fa7f4fa`. It replaces a sort of every label, and a scan of every node for
each edge, with lookups.

## Claim: same output

The first version skipped one candidate when exact matches alone filled the limit.
This version keeps it, and a regression test covers it.

```claim
{
  "id": "same-output",
  "says": "This version returns the same expanded query as the published function.",
  "about": { "path": "checks/subjects/expand-v2.mjs", "sha256": "7ae1c2d5a54147626460f21ef7a8442cbf3c12551fd2ce14419907e77de091ac" },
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
  "about": { "path": "checks/subjects/expand-v2.mjs", "sha256": "7ae1c2d5a54147626460f21ef7a8442cbf3c12551fd2ce14419907e77de091ac" },
  "check": "fewer-node-reads",
  "with": { "nodes": 2000 }
}
```

