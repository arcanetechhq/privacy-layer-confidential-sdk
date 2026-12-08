# A Plan requires its note random

A second Plan with the same recipients and amounts must not reuse the first Plan's note commitments. Each Plan carries one note random, and that random is part of every note the Plan creates. A Plan document with no note random, or with an empty one, is refused when it is read. Plans drafted before the field existed are not opened.

## Considered Options

- Leave the field optional and keep the earlier note labels when it is absent. Rejected: every caller had to remember the omission, and those labels let two Plans share commitments.

The service note salt stays as it is. A new salt would change every commitment. A new note random changes one Plan.
