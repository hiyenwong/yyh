# HIY-40 implementation and validation

Implementation scope: HIY-41 (About), HIY-42 (timeline), HIY-43 (editorial), HIY-44 (shell), HIY-45 (exhibitions), HIY-46 (works). The 31 individual feedback items are mapped in `hiy-40-feedback-map.md`.

The original checkout was read only. All edits, installed dependencies, generated types, migrations and local test configuration are confined to `/Users/hiyenwong/orca/workspaces/yyh/hiy-40-46-remediation`, branch `hiyenwong/hiy-40-46-remediation`, based on `origin/main` at `9b66807`. No deployment, merge or release is performed.

## Sources and implementation

- Read the installed Next 16.5.1 guides for CSS, server/client components and `useRouter` before editing.
- Read all 31 non-empty PDF annotations from the 15-page feedback PDF at `/Users/hiyenwong/ai_github/yyh/docs/YYH网站_前端_反馈_20261223.pdf`. Pages 5 and 6 are controls without annotations.
- Correction: the 18-page MoDao design PDF does contain the About design on page 9, including biography body, quotes, photograph, collection and their text. Verified SHA256: a9a5eb531e9bfe4ce6f90063f697f5af75d2f09e80743a8ced339901d007c24d. The earlier statement that this export lacked About was incorrect. Design version confirmation and final visual acceptance remain open; the page is available for HIY-47 comparison.
- Preserved the existing bilingual Lexical body editor and upload support. Integration coverage verifies image uploads remain populated in article bodies and quote bodies, and verifies new metadata fields through the archive adapter.
- Added a migration for exhibition organizer/co-organizer, publication place, brief year, and quote body. Existing photograph and collection information is supplied by each media item's localized caption and credit, rather than duplicated fields.

## Running locally

Requires Node 24.22.3 and pnpm 10.31.0. Run `pnpm install --frozen-lockfile`. Create an ignored `.env` from `.env.example` and set separate random `PAYLOAD_SECRET` and `PREVIEW_SECRET` values of at least 32 characters. An isolated local `.env` has already been prepared; do not copy a production environment or database.

Fixture preview:

```sh
APP_ENV=test CONTENT_SOURCE=fixture pnpm dev --hostname 127.0.0.1 --port 3104
```

Use `/en/works`, `/en/timeline`, `/en/about` and their `/zh` equivalents. `/en/exhibitions/test-overflow-exhibition` is explicitly synthetic fixture content for eight-line expansion and two-image autoplay. An additional undated literature fixture exercises the per-year two-entry limit. Fixture mode is blocked outside `APP_ENV=test`.

CMS validation uses a separate SQLite database created and removed by the integration harness. For a persistent local CMS, use `CONTENT_SOURCE=payload`, configure local `DATABASE_URL` and `MEDIA_DIR`, run `pnpm payload migrate`, create an admin, then populate/publish bilingual records. Fill Home Page → Brief year, About Page → Quotes body, Media → Caption/Credit, and the new editorial metadata fields. Missing historical dates and text are not reconstructed. Production migrations and content population remain outside this task.

## Evidence

- `pnpm lint`, `pnpm typecheck`, `pnpm build`: passed.
- `pnpm test:unit`: 35 passed.
- `pnpm test:int`: 22 passed, including clean-database migrations and populated rich-text images.
- `pnpm test:coverage`: passed; statements 93.01%, branches 86.13%, functions 96.94%, lines 95.06%.
- Public E2E runs use Chromium, Firefox and WebKit; both locales and six widths (320, 375, 768, 1024, 1440, 1920) are covered by the feedback layout test. Final result: 57 passed, 6 failed. All six failures are the unchanged axe color-contrast checks (two locales × three browsers); all 57 functional and layout tests passed.
- Playwright screenshots: `test-results/public/feedback-viewer.png`, `test-results/public/feedback-about.png`. Accessibility failure snapshots are in each `test-results/public/accessibility-*/error-context.md`.
- Orca interactive browser use was unavailable (`browser_use_disabled`); no settings were changed. Visual evidence was captured by the existing Playwright test harness.

## Unresolved design acceptance

P1-1 explicitly requires foreground `#6C6C6C`; the existing canvas is `#DDDDD5`. Relative-luminance contrast is **3.845:1**, below the 4.5:1 AA requirement for normal text. Navigation is normal weight (400), with `clamp(.75rem, 1.35vw, 1.3rem)` sizing: 12px at 320px width and 19.44px at 1440px width. The shared header affects every public page where navigation is displayed; detail/viewer pages hide it.

The existing, unchanged axe test fails on the English and Chinese homepages in all three browsers for the inactive navigation and language links. It stops at the homepage on this failure; this is not evidence of a complete axe audit of subsequent pages. Separate layout coverage continues across the changed pages. The coordinator explicitly required retaining both the specified color and the original axe checks, and prohibited changing size/background or masking the failure. P1-1 is implemented to the requested color; accessibility acceptance remains open. No claim of all checks passing or full acceptance is made.

Other limitations: existing MoDao export version needs stakeholder confirmation; missing CMS content remains empty or explicitly undated; final visual acceptance belongs to HIY-47. No Linear issue is automatically marked complete.
