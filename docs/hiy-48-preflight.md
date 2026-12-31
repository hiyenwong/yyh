# HIY-48 local preflight

Base: `origin/main` at `53a3d73`. Runtime: Node 24.22.3, Next 16.5.1,
Payload 3.94.2, Chromium, isolated migrated SQLite database; no production data.

## Item 6 — refused saves and publications

The original immediate-save form retained its text after HTTP 403, 423 and 500,
but cleared its modified flag and disabled the save button. All three cases
failed the retry assertion before the fix.

The shared retry submission hook now restores only the modified flag after an
unsuccessful submission. It does not reset fields or advance paired-language
baselines. Immediate saves retain the existing keyboard shortcut and upload
guard. Publication controls only accept successful responses; the existing
direct English-publication path also restores retry state on failure.

After the fix, each of the three HTTP statuses is covered for both immediate
save and publication: error visible, text retained, button enabled, actual retry
succeeds, button returns to its saved state. Existing repeated bilingual saves,
including failed English media validation followed by correction, also pass.

```
E2E_ADMIN_PORT=3121 pnpm exec playwright test --config playwright.admin.config.ts \
  hiy48-preflight.spec.ts save-twice.spec.ts --reporter=line
# 11 passed (24.2s)
pnpm typecheck
# passed
```

ESLint on changed files and `git diff --check` passed. The admin test harness
creates its empty isolated database before the health readiness check; migration
and test-user creation remain in global setup.

## Pre-implementation runtime probes

The application was run on port 3124 with an isolated, temporary access override
for articles/artworks: an editor could read published records but could not
create, update, delete, or read versions. This fixture was removed after testing;
it is not the assignment implementation. Probe source and observed output are
in [probes](hiy-48/probes/). Five browser tests cover these seven items.

| Item | Observed result / implementation choice |
| --- | --- |
| 1. Media controls | Scoped CSS hides `.file-field__edit` and `.file-details__remove` without replacing Upload. Use an editor-only document component; retain all admin controls. Server enforcement is still required. |
| 2. Missing relationship | API retains numeric ID; native selector shows `Untitled - ID: 1` without private title. Keep native selector and add the specified locked display below it. |
| 3. Published plus newer draft | Initially missing in the read-only admin view (red). Fixed: force collection reads to live data when draft permission is absent and restrict virtual paired-language reads. The final home-page access rule requires published status, which also prevents draft replacement. Runtime shows published text (green). |
| 4. Versions | Native version link is absent with readVersions denied. |
| 5. Global menu | Native read-only Site Settings still has a dots menu; scoped `.doc-controls__dots` CSS successfully hides it. |
| 7. Navigation label | Native navigation has no read-only marker. Use the approved fallback: explanatory page-top notice. |
| 8. List checkboxes | Native selection remains; selecting the rows exposes no Edit/Delete/Unpublish operation. Use the approved fallback. |

Runtime result: **5 passed (29.2s)**. Item 6 separately passed the six rejection/
retry cases above. The published-read fix additionally passed **34 integration
tests**, including an unpublished-only record returning 404, no private paired
text in the response, denied version reads, and live home-page data despite a
newer draft. Typecheck, changed-file ESLint, and whitespace checks passed.

An additional existing language-pair-saves suite has an intermittent failure in
the quote take-down/republish tests (`leaves en/zh private ...`). The same family
of failures reproduces with all published-read changes removed; a baseline log
is retained under probes. It is not counted as a passing check or silently fixed
in this task.

## Final implementation and mapping

Implemented the eight `assignedCollections` choices, checkbox UI, empty-assignment
dashboard notice, and read-only page notices. The new migration only creates
`users_assigned_collections`; its up/down test checks unchanged legacy user rows,
empty initial assignments, unchanged administrator privileges and foreign keys.

Default mapping: no existing editor is granted anything; admins check each editor
individually. Home Page/About Page are separate opt-in keys. Site Settings/users
remain admin-only. Media upload/text editing follows any content/page assignment;
file replacement, cropping, focal changes and deletion are admin-only. Taxonomy
create/update follows artworks; its deletion is admin-only. Quotes are independent.

Early guards precede paired-language hooks and file processing. Language status,
translation review, versions, restores, discard-draft and bulk writes use the same
resource permission. Preview generation and each preview request recheck it.
Read-only search/sort/distinct predicates also require the queried language to be
public, preventing inference through a hidden language.

Home references retain unreadable IDs and display a lock; removal is refused with
409 and the UI offers putting the ID back. Drafts containing such references save;
publication errors expose IDs only. Restore/discard operations enforce the same
lock. Rich-text/relationship media references are scanned across published data
and latest drafts; historical-only references warn without preventing deletion.
Restoring a historical rich-text version after deletion was tested without a 500.

The temporary global beforeRead workaround was removed: Payload 3.94.2's version
reader treats that hook's return value as a version wrapper. The final published
access filter needs no such hook and retains working native global version views.
An integration regression checks that the version wrapper remains intact.

## Final local validation

- Production **build + start**, real Chromium, isolated migrated database:
  `hiy48-permissions`, `hiy48-preflight`, `save-twice`, `dashboard-order`:
  **20 passed (24.9s)**. Includes native admin bulk upload of two independently
  cropped images, all eight assignment checkboxes, revocation of all assignments,
  immediate preview invalidation, read-only views, media text saving, and English/
  Chinese layouts at 1440/1024/768/390/320px without horizontal overflow.
- PR #16 file-integrity browser regression: **1 passed (1.8s)** after updating
  the old test's request identity to an admin (file replacement is now admin-only).
- New permission/privacy/home/version integration checks plus discard-draft
  regressions: **38 passed**; the migration test separately passed.
- Public fixture site, Chromium: **49 passed, 7 existing skips (30.0s)**.
- Typecheck, ESLint, production build and whitespace check passed.
- Expanded backend browser suite: **211 passed, 1 skipped, 2 failed** before the
  old media fixture identity correction above. That case now passes in isolation.
  The remaining quote English-publication status case is still failing and needs
  director/QA investigation together with the existing quote failures below.
- Coverage run: **571 passed, 7 skipped, 2 failed**. Statements **94.42%**,
  branches **88.20%**, functions **95.04%**, lines **96.88%**, all above the
  configured 80% thresholds. The nonzero exit is retained: quote take-down/
  single-language draft-preservation cases remain unstable, with the same family
  of failures reproduced before these changes. This is **not** a fully green
  coverage or expanded regression run and no tests were hidden or newly skipped.

Reproduction (Node 24.22.3 on PATH, ordinary local Payload environment set):

```sh
APP_ENV=test PUBLIC_LOCALES=en,zh pnpm build
PUBLIC_LOCALES=en,zh E2E_ADMIN_PORT=3125 pnpm exec playwright test \
  --config playwright.hiy48.config.ts hiy48-permissions.spec.ts \
  hiy48-preflight.spec.ts save-twice.spec.ts dashboard-order.spec.ts
pnpm test:coverage --coverage.reportOnFailure
```

The bilingual override is honored only in test mode; production's English-only
default is unchanged. Firefox/WebKit were not exercised. Scoped Payload control
selectors need a regression check when Payload is upgraded.

Screenshots: [English desktop](hiy-48/screenshots/assignments-en-1440.png),
[Chinese 320px](hiy-48/screenshots/assignments-zh-320.png).

## Review and merge hold

Deliver as a draft PR to YYH网站总监 first; only after approval, pass to QA.
No merge or auto-merge is authorized. PR #5/#17 live verification must close
before merge is advanced. The open quote test failures also remain explicit
review/QA blockers; this task did not change their publication algorithm.
