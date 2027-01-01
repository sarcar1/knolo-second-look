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

Both sides install it in their own project. The example is a small one you can
copy and run as it is:

```bash
npm install --save-dev --ignore-scripts github:sarcar1/knolo-second-look#v3.1.0
cp -r node_modules/knolo-second-look/examples/slug slug
```

**1. The sender** adds a claim block to a Markdown note:

````markdown
```claim
{
  "id": "clean-slug",
  "says": "A slug never starts or ends with a dash.",
  "about": { "path": "slug.mjs", "sha256": "<64 hex digits>" },
  "check": "clean-slug",
  "with": { "parts": 3 }
}
```
````

Then packs the folder and sends the image with the pin it prints:

```bash
npx second-look pack slug/notes note.v5 --root slug
```

With `--root`, a claim about a file that is missing or has changed isn't packed,
and the message gives the right SHA-256. Put 64 zeros in the note at first and
copy it from there.

Nothing is packed either if a claim would be left out. Knolo Box skips files over
256 KiB and types such as `.html`, and the message names each file it would skip.

**2. The receiver** owns the check, a plain function in a module like
[`slug/checks.mjs`](examples/slug/checks.mjs), and runs:

```bash
npx second-look note.v5 --sha256 <pin> --checks slug/checks.mjs --root slug
```

```text
BROKEN    clean-slug
          the note says: A slug never starts or ends with a dash.
          your check looks for a dash at either end of the slugs of short, awkward titles
          failed on title 4
          failing input:
            query: "-"
            expected: "no dash at either end"
            actual: "-"
```

| Result | Exit code | Meaning |
| --- | --- | --- |
| `HELD` | 0 | Every check ran and found nothing wrong. This is not proof. |
| `BROKEN` | 1 | A check found an input where a claim is false. |
| `UNCHECKED` | 2 | Nobody looked: no such check here, the file has changed, the check may have tested another copy, it crashed, ran out of time or missed its known bad version, or the author said it can't be re-run. |
| | 3 | The image doesn't match its pin, a claim block is malformed, your checks don't load, or the command is wrong. |

## A check has to prove it can fail

A check that looks at the wrong thing never finds a problem, and that looks just
like a pass. We made that mistake too: one of our own comparisons ran 15,703
queries against the same small image and reported no differences.

So every check also names a version that is known to be wrong:

```js
'clean-slug': {
  tests: 'looks for a dash at either end of the slugs of short, awkward titles',
  params: { parts: { min: 1, max: 5 } },
  knownBad: ({ parts }) => hasCleanEnds((title) => title, parts),
  run: async ({ file, url, parts }) =>
    file === 'slug.mjs' ? hasCleanEnds((await import(url)).slug, parts) : null,
}
```

Second Look runs `knownBad` first, with the same arguments. If the check doesn't
catch it, the claim is `UNCHECKED`, whatever `run` would say.

`url` is the address of the exact file whose SHA-256 was compared with the note.
Import that one. A check that imports `./slug.mjs` itself tests the copy next to the
check, and that can be another version. Up to version 2.5 Second Look didn't notice:
with a good copy next to the check and a broken file from the sender, it said `HELD`.
Now a check from outside the `--root` project that never uses `url` gives `UNCHECKED`.

The note's SHA-256 covers one file. If that file imports others, the result depends on
them too, and the sender's copies may differ from yours. So the command names every
other file and package the tested file loaded:

```text
HELD      clean-slug
          ...
          also used, but the note has no SHA-256 for: trim.mjs
```

Ask the sender for a claim about that file as well, and it is compared like the first
one. Files that the code only reads are not listed. Neither is anything before Node
22.15, and the command says so.

If the code you are checking may not crash either, catch that inside your check
and return `held: false`. Second Look can't tell a crash in the code from a crash
in the check.

## It happened to us again

On 31 December the same mistake turned up in another of our pull requests,
[knolo-core#524](https://github.com/HiveForensics-AI/knolo-core/pull/524). It fixes a
scanner that lost the body of some Python functions. Our first version did that, and
all its tests passed. It also made other functions disappear.

We found out by comparing it with Python's own parser on 211,685 definitions in real
code: 513 were gone, all in 24 of 10,725 files.
[`examples/python-scan/`](examples/python-scan) has both versions of the scanner, and a
check that writes small Python files itself, so it knows what is in them:

```bash
node bin/second-look.mjs pack examples/python-scan/notes scan.v5 --root examples/python-scan
node bin/second-look.mjs scan.v5 --sha256 44d151f1e6a748c56127372c8d3e391b20e15c23cc1414af62f6c2e5e0597c3f --checks examples/python-scan/checks.mjs --root examples/python-scan
```

```text
BROKEN    first-version
          functions lost or cut short in 146 of 2000 files
          failing input:
            lost: [ 'step_1 10-16' ]
HELD      fixed-version
          functions lost or cut short in 0 of 2000 files
```

(Shortened. The command also prints the claim, what the check tests, and the file.)

The check was written after we knew about the bug, and our first try at it still said
`HELD` for the wrong version. The bug needs a colon in a docstring, and none of the files
it wrote had one. So `HELD` means that this check found nothing. An answer you didn't
make up yourself, such as another program's, finds more.

## What a sender can't get past you

- **A big promise next to a small check.** The sender writes the sentence, so it
  could say "safe to deploy". Your check says in your own words what it `tests`,
  and Second Look prints the two together. A verdict is about the second one.
- **A claim that quietly goes missing.** If any claim block in the image can't be
  read, Second Look refuses the whole image. Otherwise a mistyped claim would
  look the same as no claim. That includes a block inside a list or a quote.
- **A reservation nobody sees.** A sender could write "only tried on Linux" in a field
  that isn't shown. Such a claim is refused, so doubts have to go in the sentence.
- **Faked output.** A claim can't contain line breaks or terminal codes, so it
  can't print a `HELD` line of its own.
- **Two answers in one claim.** JSON lets a field appear twice and quietly keeps
  the last one. You could read "500,000 cases" while one was tried, so Second
  Look refuses it.

## Why a received note can't run code

- A note names a check. It can't contain one, and it can't pass a command.
- Arguments are whole numbers, inside a range the receiver's check sets.
- The file a claim is about must be inside the receiver's project and match the
  SHA-256 in the note. If it changed, the claim is `UNCHECKED`.
- The image must match a pin you supply. There is no option to skip it.

Your own check, and the code it tests, still run with your permissions. Second
Look isn't a sandbox.

## When the code under test misbehaves

A hang or a crash must not look like a pass, so the command runs each claim in a
process of its own. This catches accidents. Code written to cheat the check needs
a sandbox.

- After 60 seconds the check is stopped and the claim is `UNCHECKED`. Change the
  limit with `--timeout <seconds>`.
- If the code crashes or calls `process.exit(0)`, the claim is `UNCHECKED`. Before
  version 2.2 an exit ended the whole command with code 0, the code for `HELD`.
- Anything it prints goes to standard error, so `--json` output stays valid.
- A check has to answer `true` or `false`. A forgotten `await` leaves a promise,
  which JavaScript counts as true, so that is `UNCHECKED` too.

## What is in the pack

Six short notes an agent can search for on its own:
[write a claim](knowledge/shared/01-write-a-claim.md),
[read a verdict](knowledge/shared/02-read-a-verdict.md),
[test near the limit](knowledge/shared/03-test-near-the-limit.md),
[a receipt is not a re-check](knowledge/shared/04-receipt-is-not-a-recheck.md),
[a note can't bring code](knowledge/shared/05-a-note-cannot-bring-code.md) and
[prove the check can fail](knowledge/shared/06-prove-the-check-can-fail.md).
Each image adds one version of the handoff note.

An agent can ask in plain words. [`proof/questions.json`](proof/questions.json) has 14
questions, such as "Does a valid receipt mean the answer is true?". In both images the
published MCP server gives the right note first for 13 of them and second for the
other, and `npm run replay` asks them all again. We wrote the notes and the questions
ourselves, so this is a small test, not a benchmark. A question that the pack doesn't
cover can still bring back a note, so read it before you use it.

The file uses the format of `knolo eval`, which is in knolo-core's `staging` branch but
not in a release yet.

| Image | SHA-256 | State root |
| --- | --- | --- |
| [`packs/first/handoff.v5`](packs/first/handoff.v5) | `7b60b467bdaf220427302551c56a58016fe3245aa5c4a3ed9c0e196db4f5dd8f` | `sha256-ff81c6cfc1174633adf015a2deb31673fbf14b10cde44fad36e931910b2a2abf` |
| [`packs/revised/handoff.v5`](packs/revised/handoff.v5) | `5498fe1840154fb7df4c33d033ee2d3bc559f46bf9b5b0d10a43351bab128ee1` | `sha256-23b7e78f042043c9569a835ab83d326616993157afbca4f4814fc33a7d2fe7ad` |

Built with `@knolo/box@0.1.4` from the `files` scope only. The publish check
reports no findings. [`proof/`](proof) has the receipt, the citation and the
re-check result for each image, and `npm run replay` repeats all of them.

## License

Apache-2.0. `checks/subjects/` comes from a contribution to
[knolo-core](https://github.com/HiveForensics-AI/knolo-core), also Apache-2.0.
Built and tested with AI coding agents for
[knolo-core#294](https://github.com/HiveForensics-AI/knolo-core/issues/294).
