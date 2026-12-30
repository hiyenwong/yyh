# HIY-69: exhibition publication status

The exhibition list now has an independent Publication Status / 发布状态 column. It displays Draft when neither language is public, Published when public content matches the draft, and Published with Unpublished changes when substantive content differs. The separate time status retains main's HIY-62 date-only calculation and labels.

The server cell reads both complete records at depth zero, with all locales and no fallback. It compares configured localized content and editable shared fields using the existing normalized content comparison. Version timestamps and version counts are not used. The public row remains available even after version history pruning. An unchanged draft save does not add a warning. Badges wrap and the secondary warning has a muted amber outline.

Final validation atop main `aa8fb3b` used a fresh SQLite database in `test-results/backend-final` and a built production server at `127.0.0.1:3418`. `exhibition-unpublished.spec.ts` passed: draft, published, unchanged save, substantive localized change, both interface languages, 390px layout and unchanged date-only time state. The full 31-case browser selection, typecheck, lint, production build and coverage checks passed.

Queue impact: HIY-62 / PR #19 is now integrated at `aa8fb3b`. Rebase resolution retains its exhibitionVenue column, preface fields and existing date/status behavior while adding this separate publication column. This work does not include #22's unrelated single-language version latest-marker sweep. No schema migration, deployment or release is required by this UI column.
