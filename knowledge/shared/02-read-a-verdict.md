# Read a verdict

`BROKEN` means the check found an input where the claim is false. One is enough.
Stop, and send the failing input back to the author.

`HELD` means the check looked and found nothing. It is not proof. Read how many
cases it tried, and which kind, before you rely on it.

The sender wrote the sentence. The receiver wrote the check. A verdict is about
what the check tests, so compare the two. "Safe to deploy" next to a check that
looks for a dash tells you about the dash.

`UNCHECKED` means nobody looked. The check may be missing here, the file may have
changed since the note was written, the check may have missed its known bad
version, or the author said the claim cannot be re-run. Treat it as an unverified
statement, never as a pass.

A note is only as good as its worst claim: one `BROKEN` breaks it, and one
`UNCHECKED` leaves it unchecked.
