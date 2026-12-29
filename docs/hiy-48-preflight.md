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

## Remaining runtime probes

The application was run on port 3124 with an isolated, temporary access override
for articles/artworks: an editor could read published records but could not
create, update, delete, or read versions. This fixture was removed after testing;
it is not the assignment implementation. Probe source and observed output are
in [probes](hiy-48/probes/). Five browser tests cover these seven items.

| Item | Observed result / implementation choice |
| --- | --- |
| 1. Media controls | Scoped CSS hides `.file-field__edit` and `.file-details__remove` without replacing Upload. Use an editor-only document component; retain all admin controls. Server enforcement is still required. |
| 2. Missing relationship | API retains numeric ID; native selector shows `Untitled - ID: 1` without private title. Keep native selector and add the specified locked display below it. |
| 3. Published plus newer draft | Initially missing in the read-only admin view (red). Fixed: force collection reads to live data when draft permission is absent, restrict virtual paired-language reads too, and select raw live data before home-page field localization. Runtime then shows the published text (green). |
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

Content assignments, editor-specific UI components and their final permission
enforcement remain to be implemented and retested on the actual mapped roles.
