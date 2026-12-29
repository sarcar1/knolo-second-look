# Prove the check can fail

A check that looks at the wrong thing never finds a problem. Its result is the same
word as a real pass.

Before you trust a check, run it on a version that you know is wrong:

1. Break the code on purpose, in the way the claim rules out.
2. Run the check with the same arguments. It must report `BROKEN`.
3. If it does not, fix the check. Its earlier passes mean nothing.

Pick a small, rare mistake. A check that only notices a disaster will miss the kind
of bug that gets through review.

Example: a comparison ran 15,703 random queries and found no difference. The
function reloaded its data from the original bytes, so every query had searched the
same small image. One deliberately broken version would have shown it in seconds.
