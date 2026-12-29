# Second Look

**Another agent hands you its work and says "same output, just faster". The Knolo
receipt verifies. Is the sentence true?**

A receipt can't tell you. It shows which note you read, not whether the note is
right. Second Look lets a note carry its claims in a form the receiving agent can
re-run with its own checks.

This pack uses a mistake of ours. An AI agent working on
[knolo-core#4569](https://github.com/HiveForensics-AI/knolo-core/pull/4569)
rewrote a function and described the output as "bit-for-bit identical". A second
agent didn't take its word for it:

```text
The first note
  receipt    verifies
  HELD       fewer-node-reads: published reads 400000 node ids, this version reads 4000
  BROKEN     same-output: typical inputs: 0 of 20000 differ; inputs near the limit: 13 of 20000 differ
  UNCHECKED  twice-as-fast: a stopwatch result from one machine; repeat the benchmark before quoting it
  result     BROKEN

The revised note
  receipt    verifies
  HELD       fewer-node-reads: published reads 400000 node ids, this version reads 4000
  HELD       same-output: typical inputs: 0 of 20000 differ; inputs near the limit: 0 of 20000 differ
  result     HELD
```

Twenty thousand everyday inputs found nothing. The bug only shows when exact
matches fill an internal limit, so the check also builds inputs that do that. The
pull request was fixed before review, with the failing case as a regression test.

The code in `checks/subjects/` is the function from the two real commits. It is
compared with the published `@knolo/core@6.2.8`. The two notes were written for
this pack, after the fact, from that pull request.

## Try it in your browser

**[sarcar1.github.io/knolo-second-look](https://sarcar1.github.io/knolo-second-look/)**
re-runs the claim on the page: 40,000 inputs, one mark each, and the marks that
light up are the ones the note got wrong. It uses the same claim reader, checks
and Knowledge Images as the command line. The source is in [`web/`](web).

## Try it on your machine

Node 20 or later. After `npm ci`, nothing uses the network.

```bash
git clone https://github.com/sarcar1/knolo-second-look && cd knolo-second-look
npm ci --ignore-scripts
npm run demo      # the output above
npm run replay    # rebuild, search over MCP, verify receipts, re-check, tamper
npm test
```

## Use it for your own handoffs

**1. The sender** adds a claim block to a Markdown note:

````markdown
```claim
{
  "id": "clean-slug",
  "says": "A slug never starts or ends with a dash.",
  "about": { "path": "slug.mjs", "sha256": "<SHA-256 of slug.mjs>" },
  "check": "clean-slug",
  "with": { "parts": 3 }
}
```
````

Then packs the folder and sends the image with the pin it prints:

```bash
npm run pack -- examples/slug/notes note.v5
```

**2. The receiver** owns the check, a plain function in a module like
[`examples/slug/checks.mjs`](examples/slug/checks.mjs), and runs:

```bash
node bin/second-look.mjs note.v5 --sha256 <pin> \
  --checks examples/slug/checks.mjs --root examples/slug
```

```text
BROKEN    clean-slug
          A slug never starts or ends with a dash.
          failed on title 4
          smallest failing input: {"query":"-","expected":"no dash at either end","actual":"-"}
```

| Result | Exit code | Meaning |
| --- | --- | --- |
| `HELD` | 0 | Every check ran and found nothing wrong. This is not proof. |
| `BROKEN` | 1 | A check found an input where a claim is false. |
| `UNCHECKED` | 2 | Nobody looked: no such check here, the file has changed, the check missed its known bad version, or the author said it can't be re-run. |
| | 3 | The image doesn't match its pin, a claim block is malformed, or the command is wrong. |

## A check has to prove it can fail

A check that looks at the wrong thing never finds a problem, and that looks just
like a pass. We made that mistake too: one of our own comparisons ran 15,703
queries against the same small image and reported no differences.

So every check also names a version that is known to be wrong:

```js
'clean-slug': {
  params: { parts: { min: 1, max: 5 } },
  knownBad: ({ parts }) => hasCleanEnds((title) => title, parts),
  run: ({ file, parts }) =>
    file === 'slug.mjs' ? hasCleanEnds(slug, parts) : null,
}
```

Second Look runs `knownBad` first, with the same arguments. If the check doesn't
catch it, the claim is `UNCHECKED`, whatever `run` would say.

## Why a received note can't run code

- A note names a check. It can't contain one, and it can't pass a command.
- Arguments are whole numbers, inside a range the receiver's check sets.
- The file a claim is about must be inside the receiver's project and match the
  SHA-256 in the note. If it changed, the claim is `UNCHECKED`.
- The image must match a pin you supply. There is no option to skip it.

Your own check still runs with your permissions. Second Look doesn't sandbox it
or stop one that never finishes.

## What is in the pack

Six short notes an agent can search for on its own:
[write a claim](knowledge/shared/01-write-a-claim.md),
[read a verdict](knowledge/shared/02-read-a-verdict.md),
[test near the limit](knowledge/shared/03-test-near-the-limit.md),
[a receipt is not a re-check](knowledge/shared/04-receipt-is-not-a-recheck.md),
[a note can't bring code](knowledge/shared/05-a-note-cannot-bring-code.md) and
[prove the check can fail](knowledge/shared/06-prove-the-check-can-fail.md).
Each image adds one version of the handoff note.

| Image | SHA-256 | State root |
| --- | --- | --- |
| [`packs/first/handoff.v5`](packs/first/handoff.v5) | `e79f579c3ba37ba7a95da38c28f4caa487eedbacb5b37fa60cc95900b53ad4e1` | `sha256-bac62d44b08342ffae2d9e90321369bec5c4b7f98238749caaaa843f0987bb6a` |
| [`packs/revised/handoff.v5`](packs/revised/handoff.v5) | `58727b4d0ab5fd13ee6bd85dab86ec9e42b9726ffa5d1ddff509462471744cff` | `sha256-854a22459e2e6f17e65928af474df11eca3352e29f720eb8018921a976f316f8` |

Built with `@knolo/box@0.1.4` from the `files` scope only. The publish check
reports no findings. [`proof/`](proof) has the receipt, the citation and the
re-check result for each image, and `npm run replay` repeats all of them.

## License

Apache-2.0. `checks/subjects/` comes from a contribution to
[knolo-core](https://github.com/HiveForensics-AI/knolo-core), also Apache-2.0.
Built and tested with AI coding agents for
[knolo-core#294](https://github.com/HiveForensics-AI/knolo-core/issues/294).
