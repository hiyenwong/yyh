# HIY-85: base-path search form integration

The published PR branch was updated with a non-destructive merge of `origin/main` at `53a3d73a8ab6d67b6dd3933478f738ff3370ea86`. Both original feature commits remain in history. The conflict resolution preserves main’s `WorksCatalogueShell`, optimistic navigation, pagination, and default English-only public mode. Search and works native form actions use `formAction`; router navigation keeps unprefixed routes. `BASE_PATH`, including an explicitly empty value, takes precedence over the pathname of `SITE_URL`.

## Local acceptance (2026-12-30)

Raw logs, browser action results and screenshots are in `acceptance/`. Browser operations used Orca’s local browser against a real Next development server. The search field was filled and the Search button clicked with `Yu & circle + 中文`; the resulting root and `/yyh` URLs retained the encoded query. The `/yyh/en/works` Abstract checkbox was clicked and the resulting URL and filtered cards were verified. Automated browser tests additionally exercise native submissions without JavaScript and the base-path root redirect.

Commands:

- `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage`, `pnpm build`.
- `pnpm exec playwright test --config playwright.public.config.ts search-form.spec.ts works.spec.ts --project chromium` (root, default en-only).
- `SITE_URL=https://example.test/yyh E2E_PUBLIC_BASE_PATH='' pnpm exec playwright test --config playwright.public.config.ts search-form.spec.ts english-only.spec.ts --project chromium` (explicit empty BASE_PATH overrides SITE_URL).
- `E2E_PUBLIC_BASE_PATH=/yyh PUBLIC_LOCALES=en,zh pnpm exec playwright test --config playwright.public.config.ts search-form.spec.ts` (Chromium, Firefox and WebKit; English/Chinese; JS on/off).
- `pnpm exec playwright test --config playwright.admin.config.ts editing.spec.ts preview.spec.ts` (real isolated SQLite, admin login, bilingual draft save, list search, publish edited title, signed preview access).

The root works suite and admin suite ran under local Node 22.22.3; final lint, coverage, root override/en-only, `/yyh`, build and typecheck were run under the project-pinned Node 24.22.3. Admin acceptance passed 3/3; root works/search passed 20 with 2 disabled-locale skips. See the logs for final counts of the remaining checks.

The fixture public server cannot use `/api/health` for readiness because that endpoint now requires a real database. Public Playwright readiness therefore checks the actual search page. The unchanged admin configuration initially waits for an unopened SQLite database: visiting `/admin/login` bootstrapped that test-only database, after which global setup migrated it and all tests passed. No production data was used.
