# Test near the limit, not only in the middle

A rewrite that is faster usually takes a shortcut when a list is full, empty or
already sorted. Random everyday inputs rarely reach that shortcut, so a large
number of passing cases can say very little.

1. Find every limit in the code: a maximum, an early `break`, an early `return`.
2. Make the limit small, so inputs reach it often.
3. Make inputs that fill it exactly, and inputs that pass it by one.
4. Count those cases apart from the everyday ones, and report both numbers.
5. Keep the smallest failing input. It becomes the regression test.

The receiver picks the inputs. An author who missed a case will also miss it when
choosing what to test.
