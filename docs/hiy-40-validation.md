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

## Inactive navigation colour decision

P1-1 specified foreground `#6C6C6C` on the `#DDDDD5` canvas, which is only **3.845:1** relative-luminance contrast, below the 4.5:1 AA requirement for normal text. The owner decided to replace the annotated `#6C6C6C` with `#606060` (rgb 96,96,96; **4.605:1** on `#DDDDD5`), based on the design director's review and the owner's approval. `#606060` is used only for the inactive header navigation, search icon and language link (`.navigation a` in `shell.module.css`, the single definition); hover and selected stay `#111111`. Filter labels, decade/catalogue-year inactive items and the `#54544E` caption text are unchanged, and `#606060` is not used on the `#CCCCCC` timeline background. The axe assertions are unchanged and not relaxed.

Before this decision the unchanged axe test failed on the English and Chinese pages in all three browsers for the inactive navigation and language links. Re-check results after the colour change are recorded in the PR description.

Other limitations: existing MoDao export version needs stakeholder confirmation; missing CMS content remains empty or explicitly undated; final visual acceptance belongs to HIY-47. No Linear issue is automatically marked complete.

## Design basis and decisions DC-001 / DC-002

- **Design source**: the Modao online prototype (https://modao.cc/proto/sJVdrxyStjacpn1NJbL8fN/sharing?view_mode=device), section "正式页总" only (other sections hold older drafts). The PDF is not a design baseline. The 31 feedback annotations remain valid; where an annotation conflicts with the prototype, the prototype wins, and conflicts are reported by annotation number, canvas and difference.
- **DC-001** (approved, takes priority over the prototype): inactive header navigation, search icon and language switch use `#606060` (4.605:1 on `#DDDDD5`), not the prototype's `#6C6C6C`.
- **DC-002** (owner-approved, director's review): the four About panels (portrait, quotes, photograph, collection) use the prototype's 890:790 ratio at 761px and wider. In the prototype canvas "正式页总 / 简介" (1920 wide) all four panel rectangles are 890×790 (read-only from the public share). The earlier 1.5 ratio had no source in the repository; it was introduced in commit bafd7a8. `--panel-half` (the vertical offset that puts the quotes top at the photograph panel's midpoint) is recomputed for the new ratio.

## About quote panel (D-05)

Pictures inside the quote body are shown on their own centred line, keep their proportions, never exceed the panel's inner width, are never enlarged, and are limited in height to 10vw (761–1023px) or 12vw (1024px and wider). Below 761px the layout stays a single column. Panel padding, font size and paragraph spacing are not adjusted.

Director's rule: from 1024px, a short quote with one picture keeps the quote, photograph and collection panels the same height (difference under 2px). At 761–1023px the quote panel alone may grow when its content does not fit; the photograph and collection panels do not change height, the quote top stays aligned with the photograph panel's midpoint, the bottom padding stays 2vw, and nothing is cropped, truncated or scrolled. Very long text may grow the quote panel at any width. The admin shows this guidance beside "Quotes body".

Measured at 890:790 (real admin uploads 640×400, 400×1200, 1600×400; Chromium, Firefox, WebKit; en and zh): the three panels differ by at most 0.02px at 768, 1024, 1280, 1440 and 1920px (panel heights 316, 422, 527, 593, 790px); the quote top is within 0.02px of the photograph midpoint; no panel overlaps another and there is no horizontal scroll, including at 375px.
