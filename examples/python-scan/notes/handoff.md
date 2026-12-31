# Handoff: Python functions keep their bodies

The scanner used to lose the body of a function whose parameters are on several
lines. The first version fixed that, and all its tests passed.

```claim
{
  "id": "first-version",
  "says": "Every Python function is found, with its whole body.",
  "about": { "path": "scan-first.mjs", "sha256": "13c68391e0f52ea2000dc7f644a393dc6869206e421d4cc05d5d072f52db9869" },
  "check": "finds-every-function",
  "with": { "files": 2000, "seed": 7 }
}
```

The second version works out which lines begin a statement before it looks for
functions.

```claim
{
  "id": "fixed-version",
  "says": "Every Python function is found, with its whole body.",
  "about": { "path": "scan-fixed.mjs", "sha256": "c0a0b7f5fd1279c60327368f62f4982778aa8a58a22b504b8865259cb240b507" },
  "check": "finds-every-function",
  "with": { "files": 2000, "seed": 7 }
}
```
