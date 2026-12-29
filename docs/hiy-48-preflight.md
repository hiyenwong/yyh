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

The other seven preflight items are pending. This record does not claim that
content-assignment permissions have been implemented or verified.
