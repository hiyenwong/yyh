# HIY-83 verification

## Approved reference

Director ruling: formal overview/timeline saved online at 2026-12-30 15:41, [MoDao canvas rcVRODyRVStkebm15YJ9I3](https://modao.cc/proto/sJVdrxyStjacpn1NJbL8fN/sharing?view_mode=read_only&screen=rbpVStjROWHqiNYBf&canvasId=rcVRODyRVStkebm15YJ9I3). The MCP read was refused by the account's 150 KB limit and was not retried. The online browser renderer remained readable. [Screenshot](modao-timeline.png) and [actual rendered layer declarations](modao-layers.json) preserve that evidence; no prototype was edited.

The selected header group translates by `(959.51, 89.99)`. Its panel layer `TtTTvIjJVTqtfAGFzGHNr5` translates by `(10, -45.99)` and is `890×114`, `#ebebeb`, radius `20`. Thus its canvas bounds are approximately `(969.51,44,890,114)`. The button layer declarations establish heights `40`, radii `10`, English widths `121 / 68 / 68 / 68 / 68 / 68 / 135`, and text insets `10` horizontally and `8` vertically. The row is at `y=103`, text at `y=111`, and its bottom is `15px` above the panel bottom. Director-approved text boxes: search by `(989,54,418,42)`, Clear Filter `(1728,58,88,18)`; these are not glyph-ink bounds.

## Change

All frontend shared mastheads use the same existing fluid desktop top padding as Works, rather than subtracting 17 pixels at every breakpoint. At 1920px the English wordmark DOM top remains `51.04px`, with visible text around the approved `y=58`; the change does not equate DOM top with glyph ink.

The timeline panel uses the measured background, padding, 18px/24px labels and 40px button frames. Only the referenced desktop composition uses the 46.375vw side panel. Below 1920px it stays in normal document flow and buttons wrap, so the enlarged labels cannot cover timeline content. Chinese labels retain their natural content widths instead of overflowing English-only 68px frames. The approved 1920px panel measures `(969.60,44,890.40,114)`, the button row `y=103..143`, Clear Filter `y=58`, and bottom padding `15`.

Works All is now a genuine link. Its native href and hydrated action both remove the facets/date range, reset page, and retain effective sort/perPage; modified clicks retain native link behavior. This also handles the existing HIY-83 pre-hydration All follow-up. It shares the existing clear-filter semantics.

## Checks and actual walkthrough

- `pnpm build`, `pnpm lint`, `pnpm typecheck`: passed.
- Unit suite: 24 files, 127 passed, 2 skipped.
- Real `next build` + `next start`, fixture content, single-language English: related Works/review-defects/HIY-83 tests passed **84/84**, Chromium/Firefox/WebKit.
- Separate bilingual build/start with `APP_ENV=test PUBLIC_LOCALES=en,zh`: related suite passed **114/114** across the same browsers. After the Chinese natural-width refinement and stronger text-bound checks, HIY-83 passed **18/18**, including genuinely held script responses and disabled JavaScript, first-click All in both languages.
- The test runner can use an explicit `E2E_PUBLIC_BASE_URL` to target a separately started production build; its default dev-server behavior remains unchanged.
- Orca browser: opened actual `/en/timeline` and `/zh/timeline` at 375/768/1024/1440/1920; [viewport measurements](viewport-metrics.json) show no horizontal overflow and 40px button heights. Clicked 1970s then Clear Filter at touch-enabled 375px. Opened Works and clicked All normally. Automated title comparisons also visit Works, timeline, About, Search and Home at every width in both languages.
- Orca touch viewport `375×844`: timeline labels and clear control remain usable and wrap ([English](local-en-375.png), [Chinese](local-zh-375.png)). Desktop screenshots: [English](local-en-1920.png), [Chinese](local-zh-1920.png).
- Backend: created an isolated local test administrator, logged into `/admin`, opened the dashboard and Artworks list, then inspected it at touch-enabled 375px; no horizontal document overflow. The database was migrated locally; no production data was changed.

HIY-76 remains blocked independently; these tests do not claim its initial HTML language issue is fixed. No merge, deployment or Linear state change was made. CI and QA are reported in the PR separately.
