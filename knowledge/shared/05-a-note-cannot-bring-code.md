# A note can name a check, but it cannot bring one

Running a command because a received note says so gives its author control of your
machine. Keep the two sides apart:

- The receiver owns the checks and reviews them like any other code.
- The note names a check and passes whole numbers inside a range the check sets.
- An unknown name, an extra argument or a number out of range is `UNCHECKED`.
- The file a claim is about must be inside the receiver's project and match the
  SHA-256 in the note.

If a sender offers a new check, read it and add it yourself, in a separate change.
