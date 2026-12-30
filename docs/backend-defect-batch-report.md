# Backend defect batch: delivery and technical blockers

Base: `aa8fb3bd01162572ef72a3a1a1fd46c8ed08037b` (main, including HIY-62 / PR #19). No merge, deployment, release tag, version bump, Linear status change or Linear comment is part of this delivery.

## Per-issue result

| Issue | Result | Implementation / evidence |
| --- | --- | --- |
| HIY-69 | Delivered | `f91239e`: separate publication-status column; complete public/draft content comparison, no timestamp heuristic, wrapped bilingual warning. Preserves main's venue/preface fields and date-only time-state calculation. Three states and unchanged draft save pass in both interfaces and at 390px. |
| HIY-77 | Already covered; regression added | `b4829ea`: the originalDoc ID guard and approved bilingual text already exist in main through `31cf6b0`. Actual new-quote UI rejects empty publication correctly; either language alone, existing saved quote text, and empty draft save remain valid. |
| HIY-79 | Delivered with director-approved exception A | `a2b99fa`: actual lock errors localize without changing status/permissions; biography restore ends loading on failure/deadline, retains input, supports safe retry, and treats lost write receipts as uncertain without direct retry. Real restore success with lost receipt and another administrator's intervening edit are tested. The native stale-data guard can still take focus after closing an uncertain restore; no unknown baseline is accepted. |
| HIY-92 | Delivered | `09e4d10`: English publication suppresses the intermediate draft-save success toast and displays one persistent final form notice. Confirmed Chinese draft save plus real English HTTP 409 uses the exact approved warning. Six bilingual success/partial/failure cases check stored public/draft values, conflict field text, one final notice and retained input. |
| HIY-71 | Existing coverage verified | No duplicate fix. Five existing save-twice cases pass, including failed English validation followed by correction and saving again. Baseline synchronization arrived with PR #5 / `31cf6b09b96b28173ce27b0e697d5f390ba5fa4b`. |
| HIY-72 | Not reproduced on current main; regression added | `fc8a06c`: administrator and editor both open the actual relationship drawer, select through the native first-column selection button, save, and verify the stored rich-text relationship ID. No page errors and no permission expansion. |
| HIY-82 | Not reproduced on current main; regression added | `fc8a06c`: publish Chinese, type more on the same quote page, save and verify the retained draft without a false stale-user warning. No duplicate timestamp fix. |
| HIY-78 | Not fixed; technical blocker | Global transaction options break the existing self-managed historical migration. The authorized target-operation prototype passes 18 sequential cases but fails 2 concurrent/reuse cases in both journal modes. No prototype/configuration is included in this PR. |
| HIY-93 | Not fixed; depends on HIY-78 boundary | The quote sourceUrl leak was reproduced in isolation. Baseline-check design B was approved, but check and publication must share a reliable atomic boundary. Implementation and formal homepage verification remain blocked; no baseline bypass or automatic confirmation was introduced. |

All initial eight issues and their full comments were read, plus the subsequently authorized HIY-92. Reads had partial=false, hasMore=false, capReached=false and no truncated comment bodies. HIY-69/79 proceeded only after the coordinator relayed the director's wording and project-management verification.

## Final verification

Fresh independently migrated database: `test-results/backend-final/clean-run-2.db`; media: its independent clean-media directory. Built Next production server: `http://127.0.0.1:3418`. No production or other active workspace database was used.

- Production build: passed.
- Lint, typecheck and diff whitespace checks: passed.
- Coverage: 58 files passed, 560 tests passed, 7 skipped; statements 94.81%, branches 88.11%, functions 95.4%, lines 96.92%.
- Final real-browser selection: **31 passed**, including 14 lock/restore cases, six aggregate-publication cases, bilingual empty-quote validation, exhibition state comparison, both relationship roles, post-publication editing and five existing repeated-save cases.
- Media integrity retains its refused-save/file-hash/reference assertions; four legacy lock-message expectations were updated to the approved text, and the 18-case integrity file passed.

The final browser command selected `exhibition-unpublished.spec.ts`, `empty-quote.spec.ts`, `partial-publication.spec.ts`, `biography-restore-errors.spec.ts`, `lock-message.spec.ts`, `backend-existing-coverage.spec.ts` and `save-twice.spec.ts`. Earlier failed development/reused-data runs remain in the evidence directory. The final production run uses fresh data and passes all 31; no failure was counted as a pass or removed from coverage.

Logs: `test-results/backend-final/{build,lint,typecheck,coverage,ui-final}.log`. Final screenshots retain their named HIY-69/79/92 paths under `test-results/backend-batch`.

## HIY-78/93 durable handoff

Evidence is separately archived at `/Users/hiyenwong/Library/Application Support/rtk/yyh-backend-evidence-20261230-seafan`, including `hiy78-evidence.zip`, SHA256 manifest, minimal reproduction, exact dependency versions, owner/connection timing, raw SQL traces and before/after assertions. These experimental files are intentionally outside the PR.

Global transaction options: two suites / 37 tests did not execute because the existing migration's BEGIN IMMEDIATE failed; that route was withdrawn. Target-only prototype: 18 passed / 2 failed, repeated in rollback and WAL modes. A failed retry's exact owner session sees B-changed before commit and Payload returns it; after native commit resolves, both root raw SQL and an independent read-only node:sqlite connection omit it. This excludes solely relying on a Payload read cache, but does not establish the underlying root cause. Transaction busy_timeout is observed on the owner connection immediately after begin: initially 10000 after migration, later 0 despite adapter configuration 5000. Sessions, SQL, times and independent-reader rows are preserved.

This is isolated prototype evidence, not evidence that production experienced the same incident and not a proven libSQL root cause. The coordinator relayed a stop decision: no further prototype expansion, formal HIY-78 implementation or HIY-93 implementation in this batch. Reliable concurrent commit, connection reuse, durable writes and rollback must be independently demonstrated before reopening that gate. Database transaction tests do not claim to roll back files, logging, cache invalidation or network effects. WAL, the adapter and historical migrations remain unchanged.

## Queue and review impact

- HIY-62 / #19 is already in the base; its fields, labels and date-state logic were preserved during rebase.
- #22 / HIY-109 owns stale latest-version marker sweeping. None of that implementation is copied here; it remains separate from HIY-78 atomicity.
- #24 / HIY-81 owns preserving text typed while a save is in flight. Its save-control overrides must be retained when integrating the adjacent bilingual.ts/import-map changes.
- #21 / HIY-48 changes assignment permissions. Repeat role regressions with an appropriately assigned editor after it integrates; an unassigned editor's intentional write refusal must remain intact.
- #20 / HIY-63 owns article summary/body merging; this batch does not implement it.

Submit the PR for independent review and QA. GitHub checks are read separately after PR creation; local passing checks do not imply that asynchronous CI has completed. No merge or production enablement is authorized here.
