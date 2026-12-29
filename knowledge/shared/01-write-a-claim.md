# Write a claim another agent can re-run

A handoff note mixes facts, guesses and hopes. Put each statement the next agent
will rely on in its own claim block, under its own heading.

A claim block needs:

- `id`: a short name, used once in the image.
- `says`: one sentence that could turn out to be false, in 300 characters or fewer.
- `about`: the file it describes and that file's SHA-256.
- `check`: the name of a check the receiver already has, or `null`.
- `with`: plain whole numbers for that check, such as how many cases to try.
- `why`: required when `check` is `null`. Say what is missing.

Write "gives the same output as the published version", not "is safe". Nobody can
re-run "safe".

Leave the block out for background. A note may hold as much prose as it needs.
