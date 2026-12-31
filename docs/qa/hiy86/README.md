# HIY-86 verification

The director approved all six subitems, including missing date/size values last in both directions, legal zero retained, and existing business tie-breaks preserved. PR #23's artwork card composition is outside this change; this batch does not duplicate its image/card geometry work.

## Implementation and acceptance mapping

1. **X1, old filter resurrection:** external header/history navigations immediately establish the destination's validated control state, rather than clearing the optimistic ref and then rebuilding from the old URL's server props. Older in-flight responses cannot replace newer intent. A matching latest response is authoritative, including legitimate server page clamps after filtering.
2. **X2, pending page size:** pagination derives available pages from the pending page size and the known result count. The next page action also clamps against that current size. A 40 → 20 change with 21 results immediately exposes page 2 before its RSC response returns.
3. **X3, native Go:** the jump control is a separate GET form. It preserves effective facets, year range, sort, perPage, locale and base path. Both native submissions and hydrated submissions share positive-integer/overflow clamp behavior; invalid input restores the current effective page. The native URL uses `goToPage` plus the existing `page` fallback; normalized list/viewer state strips the submit-only parameter. Enter works even where the Go button is visually hidden on desktop.
4. **Last-page focus:** previous/next keep the same anchor DOM nodes. At a boundary they retain keyboard focus, expose `aria-disabled`, and have no href, so Enter cannot navigate beyond the list. Existing visible focus styling remains in force.
5. **No-JS 1050–1200px overlap:** a noscript-only style makes the masthead participate in normal document flow in this range; the first entire card starts below it. Other widths and hydrated sticky behavior retain their existing composition.
6. **Missing sort values:** an empty-date/missing-area guard runs before the existing comparator. It is independent of sort direction, treats area `0` as present, and retains existing date strings, area calculations and deterministic title/slug tie-breaks. List slices and viewer sequences continue sharing `listWorks`.

## Verification design

The fixture previously contained 17 works, insufficient to exercise a second page. Four explicitly test-only records now make exactly 21, including zero/known/missing areas. `includeTestExamples:false` excludes all of them from CMS design import; a unit assertion verifies that boundary. Existing out-of-bounds scroll regression uses `perPage=40` so it still reaches the same scrollable Trees work when page 99 is clamped. Existing design/sticky tests explicitly select `#works-filter` now that the page correctly has a second native form.

`hiy86.spec.ts` holds actual RSC responses while performing X1's three actions and X2's size/next actions, asserts a request really is pending, and then releases it. It also covers latest-request canonical page clamping, disabled-JavaScript Go and Enter in both languages, 375px and desktop jump validation, 1050/1100/1200px no-JS card separation, both date/size directions and pagination consistency. Unit tests cover zero, same-value and same-missing deterministic order, URL validation and stale/matching server snapshots.

## Actual browser operations

All tests target an explicitly started `next build` + `next start` service, not a mocked route renderer. Single-language and bilingual builds use separate runs; bilingual is the allowed `APP_ENV=test PUBLIC_LOCALES=en,zh` override and does not open Chinese production entry points.

Orca browser walkthrough: `/en/works?perPage=40` → select 20 → focus Next → Enter → page 2. [Captured focus state](last-page-focus.json) confirms the last-page Next remains focused, disabled, and the document has no horizontal overflow ([desktop screenshot](last-page-desktop.png)). At touch-enabled 375×844, `/en/works?sort=title-asc` → enter 2 → tap Go preserves sort and opens page 2 ([screenshot](go-touch-375.png)). Both language lists are also inspected at 375/768/1024/1440/1920.

Backend regression walkthrough: opened `/admin/collections/artworks` using the isolated local administrator, opened and closed the mobile menu, and typed into list search at touch-enabled 375px. [Measurement](admin-touch-check.json) and [screenshot](admin-touch-375.png) record no horizontal overflow. No production data or backend behavior was changed. Disabled-JavaScript walkthroughs are automated real Chromium/Firefox/WebKit browser contexts connected to the same production build; they are distinct from the Orca normal-script walkthrough.

Initial verification on the original base: bilingual full public suite **198 passed / 21 mode skips** across Chromium/Firefox/WebKit; single-language targeted suites **93 passed** across the same browsers. Coverage suite **56 files, 556 passed / 7 skipped**; unit **130 passed / 2 skipped**. Lint, typecheck and both production builds passed.

The previously unpublished commits were then rebased without conflicts onto `aa8fb3b` (2.0.0), which includes #18's English-only not-found follow-up and #23's artwork geometry. Neither existing fix was duplicated or reverted. Post-integration coverage: **58 files, 563 passed / 7 skipped** (94.83% statements, 88.35% branches, 95.4% functions, 96.93% lines); lint/typecheck passed. Final single-language production-build public suite: **300 passed / 3 mode skips**, all three browsers. The final bilingual run and CI are recorded with the PR.

No PR merge, deployment, release/tag operation or Linear state change is part of this batch. HIY-76 remains blocked as documented separately.
