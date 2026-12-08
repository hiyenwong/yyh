# YYH Public Website Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the bilingual, responsive public artist website from the Modao prototype using real CMS content contracts and fully tested browsing interactions.

**Architecture:** Next.js React Server Components render content through `ContentRepository`; small client islands only manage URL controls, keyboard navigation and media rails. Fixture and Payload adapters run the same contract suite, while production uses Payload only.

**Tech Stack:** TypeScript 6.0.3, Next.js 16.5.1, React 19.3.1, Payload 3.94.2, SQLite, CSS Modules, next-intl 4.17.1, Vitest 5.1.2, Playwright 1.65.2, axe and Lighthouse CI.

**Spec:** `docs/superpowers/specs/2026-12-09-yyh-official-site-design.md`

**Depends on:** `docs/superpowers/plans/2026-12-09-yyh-backend-cms.md` Tasks 1–9. Frontend component and fixture tests can run independently of a running CMS.

## Global Constraints

- Use TypeScript, React Server Components by default and `'use client'` only at demonstrated interaction boundaries.
- Use CSS Modules and design tokens; do not add Tailwind, a generic UI kit, GSAP or a global state library.
- Never import Payload config, database clients or `server-only` modules into a Client Component.
- Public routes are `/en` and `/zh`; `/` redirects to `/en`; invalid locales and slugs return real 404 responses.
- Use `APP_ENV=test CONTENT_SOURCE=fixture` for independent frontend verification and `CONTENT_SOURCE=payload` for integrated verification.
- Filters, sorting, pagination, timeline facets and expansion state must be represented in canonical URLs.
- Images use real dimensions and `next/image`; production pages must not load assets from `modao.cc`.
- Animation is limited to 120–200ms transform/opacity and is disabled under reduced motion.
- Business-code coverage must remain >=80%; every task follows RED → GREEN → refactor before commit.

## Review Focus

- Fixture and Payload adapters can diverge on drafts, fallback and pagination; Task 1 runs the same contract tests against both.
- Viewer ordering can break across page boundaries or stale filters; Task 5 tests first/last items, cross-page navigation and stale slugs.
- Timeline URLs can become contradictory when facets and expanded groups combine; Task 6 tests parsing, round trips and back/forward navigation.
- Desktop artwork layouts can overflow or obscure images on mobile; Tasks 5, 8, 9 and 12 test 320–1920px and three aspect ratios.
- Visual tests can pass while keyboard and reduced-motion behavior fail; every interactive task has keyboard assertions and Task 12 performs a final manual checklist.

---

### Task 1: Fixture Repository and Public Content Boundary

**Files:**
- Create: `src/lib/content/fixture-repository.ts`, `src/lib/content/index.ts`, `tests/fixtures/content/public.ts`, `tests/fixtures/content/index.ts`
- Modify: `src/lib/content/repository.ts`
- Modify: `tests/contracts/content-repository.contract.ts`
- Test: `tests/unit/fixture-repository.test.ts`

**Interfaces:**
- Consumes: `ContentRepository`, public DTOs and query types from backend Task 7.
- Produces: `FixtureContentRepository implements ContentRepository` and `getContentRepository(): ContentRepository` selecting `payload` or `fixture` from validated environment.

- [ ] **Step 1: Write failing fixture contract tests**

```ts
it.each(['fixture', 'payload'] as const)('%s satisfies public content contracts', async source => {
  const repository = await createTestRepository(source)
  const page = await repository.listArtworks('en', defaultArtworkFilters)
  expect(page.docs).toHaveLength(20)
  expect(page.totalDocs).toBe(25)
  expect(page.docs.every(item => item.status === undefined)).toBe(true)
})
```

Add cases for missing slugs, en/zh fields, draft exclusion, search, timeline and all detail getters.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:unit -- tests/unit/fixture-repository.test.ts tests/contracts/content-repository.contract.ts`  
Expected: FAIL because the fixture adapter and source selection are missing.

- [ ] **Step 3: Implement deterministic fixtures and source selection**

Create 25 fictional artworks, three aspect ratios, published/draft records, exhibitions, literature/news, publications and biography events. `APP_ENV=production` with fixture content must throw before serving any page.

- [ ] **Step 4: Run both adapter contract suites**

Run: `pnpm test:unit -- tests/unit/fixture-repository.test.ts && pnpm test:int -- tests/contracts/content-repository.contract.ts`  
Expected: PASS for fixture and Payload with identical observable behavior.

- [ ] **Step 5: Commit**

```bash
git add src/lib/content tests
git commit -m "feat: add deterministic public fixture content repository"
```

### Task 2: Design Tokens, Locale Routing and Site Shell

**Files:**
- Create: `src/app/(frontend)/layout.tsx`, `src/app/(frontend)/page.tsx`
- Create: `src/app/(frontend)/(standard)/[locale]/layout.tsx`, `src/app/(frontend)/not-found.tsx`
- Create: `src/components/shell/SiteHeader.tsx`, `src/components/shell/SiteFooter.tsx`, `src/components/shell/SkipLink.tsx`, `src/components/shell/LocaleSwitcher.tsx`, `src/components/shell/shell.module.css`
- Create: `src/styles/tokens.css`, `src/styles/globals.css`, `src/styles/typography.css`, `src/i18n/request.ts`, `src/i18n/messages/en.ts`, `src/i18n/messages/zh.ts`
- Create: `src/assets/fonts/InterVariable.woff2`, `src/assets/fonts/NewsreaderVariable.woff2`, `src/assets/fonts/LICENSES.md`
- Test: `tests/unit/locale.test.ts`, `tests/e2e/public/shell.spec.ts`

**Interfaces:**
- Produces: `assertLocale(value: string): Locale` and standard shell used by home, works, timeline, about and search.
- Produces: header links Home/Works/Exhibition/Biography/About with `aria-current`, footer and language-preserving switcher.

- [ ] **Step 1: Write failing locale and shell tests**

Test `/` redirects to `/en`, unsupported locale returns 404, `lang` is correct, skip link targets main content, navigation current states match the route and language switching preserves path/query. Verify the shell with keyboard and at 320/1440px.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:unit -- tests/unit/locale.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/shell.spec.ts`  
Expected: FAIL because public layouts do not exist.

- [ ] **Step 3: Implement layouts, routing and visual tokens**

Use `--color-canvas: #efefef`, `--color-surface: #f7f7f4`, `--color-ink: #111111`, `--color-muted: #666666`, `--color-line: #d4d4cf` and a visible accessible focus color. Self-host licensed Inter sans and Newsreader serif Latin subsets with system Chinese fallbacks, `font-display: swap`; do not add more families.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test:unit -- tests/unit/locale.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm build && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/shell.spec.ts`  
Expected: PASS, no double `<html>`/`<body>` with Payload layout and no horizontal overflow.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add bilingual public shell and editorial design tokens"
```

### Task 3: Editorial Homepage

**Files:**
- Create: `src/app/(frontend)/(standard)/[locale]/page.tsx`
- Create: `src/components/home/EditorialHome.tsx`, `src/components/home/HomeArtworkSection.tsx`, `src/components/home/HomeExhibitionSection.tsx`, `src/components/home/HomeLiteratureSection.tsx`, `src/components/home/home.module.css`
- Create: `src/components/media/ArtworkImage.tsx`, `src/components/media/ResponsiveMedia.tsx`, `src/components/media/media.module.css`
- Test: `tests/e2e/public/home.spec.ts`, `tests/e2e/public/visual.spec.ts`

**Interfaces:**
- Consumes: `repository.getHomePage(locale)` and related public DTOs.
- Produces: `ArtworkImage` with required width/height, alt, credit, `sizes`, contain/crop intent and lazy/eager policy.

- [ ] **Step 1: Write failing homepage behavior and visual tests**

Assert curated content appears once, every card has a valid destination, missing optional sections do not collapse the grid, only the LCP image is eager and all other below-fold images are lazy. Capture 320/768/1024/1440 screenshots.

- [ ] **Step 2: Run tests to verify they fail**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/home.spec.ts`  
Expected: FAIL because the homepage and media components are missing.

- [ ] **Step 3: Implement the editorial grid**

Use named CSS Grid areas and deliberately varied spans for figure/abstract/landscape, exhibitions and quotations. Do not reduce the design to uniform cards. Render all copy and images from the repository.

- [ ] **Step 4: Run tests to verify they pass**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/home.spec.ts tests/e2e/public/visual.spec.ts`  
Expected: PASS; no empty links, layout overflow or layout shift from missing image dimensions.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: implement CMS-driven editorial homepage"
```

### Task 4: Artwork Index, URL Filters and Pagination

**Files:**
- Create: `src/app/(frontend)/(standard)/[locale]/works/page.tsx`
- Create: `src/components/works/WorksIndex.tsx`, `WorkTile.tsx`, `WorksFilterPanel.tsx`, `WorksPagination.tsx`, `works.module.css`
- Create: `src/lib/works/search-params.ts`
- Test: `tests/unit/artwork-search-params.test.ts`, `tests/e2e/public/works.spec.ts`

**Interfaces:**
- Produces: `parseArtworkSearchParams(input: URLSearchParams): ArtworkFilters` with default limit 20 and whitelisted sort.
- Produces: `updateArtworkQuery(input, change): string` resetting page to 1 for filter/sort changes.

- [ ] **Step 1: Write failing parser and browsing tests**

Use table tests for repeated keys, OR within groups, AND across groups, All, invalid enum/year/page and canonical serialization. E2E must verify Figure+Abstract+Oil+1970s, true result count, page reset, 20+5 pagination, empty state and refresh/back/share restoration.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:unit -- tests/unit/artwork-search-params.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/works.spec.ts`  
Expected: FAIL because parser and page are missing.

- [ ] **Step 3: Implement server listing and thin client controls**

Await Next 16 `searchParams`, parse once and query the repository. Keep the grid and pagination as RSC links; use native fieldsets, checkboxes and select controls in the client filter panel with an `aria-live` result count.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test:unit -- tests/unit/artwork-search-params.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/works.spec.ts`  
Expected: PASS with no client-side fetching of the whole catalog.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add URL-driven artwork filtering sorting and pagination"
```

### Task 5: Artwork Viewer and Browsing Context

**Files:**
- Create: `src/app/(frontend)/(immersive)/[locale]/works/[slug]/page.tsx`
- Create: `src/components/viewer/ArtworkViewer.tsx`, `ViewerKeyboardNavigation.tsx`, `viewer.module.css`
- Create: `src/lib/viewer/context.ts`
- Test: `tests/unit/viewer-context.test.ts`, `tests/e2e/public/viewer.spec.ts`

**Interfaces:**
- Produces: `getViewerLinks(sequence: string[], slug: string, returnUrl: string): { previous?: string; next?: string; close: string }`.
- Consumes: repository `getArtwork`, `getArtworkSequence` and the current canonical artwork filters.

- [ ] **Step 1: Write failing viewer tests**

Cover square/wide/tall images, inherited filter order, page boundaries, first/last disabled controls, stale context fallback, direct deep link, X/Escape return, ArrowLeft/ArrowRight, focus restoration and image failure. Ensure editable targets do not trigger shortcuts.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:unit -- tests/unit/viewer-context.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/viewer.spec.ts`  
Expected: FAIL because viewer route and context helpers are missing.

- [ ] **Step 3: Implement one responsive viewer template**

Use the selected no-display-stage visual: warm canvas, left metadata, central contained artwork and real links for navigation. On mobile place metadata and controls in document flow with safe-area padding; do not maintain separate square/wide/tall components.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test:unit -- tests/unit/viewer-context.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/viewer.spec.ts`  
Expected: PASS with no dead arrows, cropped artwork or lost list context.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add contextual accessible artwork viewer"
```

### Task 6: Aggregated Timeline and Shareable Expansion State

**Files:**
- Create: `src/app/(frontend)/(standard)/[locale]/timeline/page.tsx`
- Create: `src/components/timeline/Timeline.tsx`, `TimelineFilters.tsx`, `TimelineYearGroup.tsx`, `timeline.module.css`
- Create: `src/lib/timeline/search-params.ts`
- Test: `tests/unit/timeline-search-params.test.ts`, `tests/e2e/public/timeline.spec.ts`

**Interfaces:**
- Produces: `parseTimelineSearchParams(input: URLSearchParams): TimelineQuery` and canonical update helpers for `from`, `to`, `types`, `expanded`.
- Consumes: `repository.getTimeline(locale, query)` returning source-linked entries.

- [ ] **Step 1: Write failing timeline parser and interaction tests**

Test combined types, decades, per-year More/Collapse, no results, deduplication and correct source links. Expanded state uses `router.replace`; type/year filters use push so Back restores the previous filter.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:unit -- tests/unit/timeline-search-params.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/timeline.spec.ts`  
Expected: FAIL because timeline components are missing.

- [ ] **Step 3: Implement the timeline without duplicating content**

Render a large-year vertical axis, type-specific entries and stable year sections. Desktop filters become disclosure controls and wrapping decade navigation on mobile; current state comes only from URL, not scroll position.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test:unit -- tests/unit/timeline-search-params.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/timeline.spec.ts`  
Expected: PASS with no 1970s-selected/other-decade contradiction.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add aggregated timeline with shareable filters"
```

### Task 7: Complete About Page

**Files:**
- Create: `src/app/(frontend)/(standard)/[locale]/about/page.tsx`
- Create: `src/components/about/AboutPage.tsx`, `QuoteList.tsx`, `PhotoArchive.tsx`, `about.module.css`
- Test: `tests/e2e/public/about.spec.ts`

**Interfaces:**
- Consumes: `repository.getAboutPage(locale)` and public settings contact email.

- [ ] **Step 1: Write failing About tests**

Assert full rich-text biography is present, quotes include sources, photos/collections have captions and credits, email is a valid `mailto`, optional sections degrade gracefully and no content is clipped at a card boundary.

- [ ] **Step 2: Run test to verify it fails**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/about.spec.ts`  
Expected: FAIL because the route is missing.

- [ ] **Step 3: Implement the complete About template**

Use a readable two-column desktop composition and single-column mobile flow. Render structured Lexical content without raw HTML injection.

- [ ] **Step 4: Run test to verify it passes**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/about.spec.ts`  
Expected: PASS in en/zh with complete text and working contact link.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add complete bilingual artist biography page"
```

### Task 8: Exhibition Detail and Accessible Media Rail

**Files:**
- Create: `src/app/(frontend)/(immersive)/[locale]/exhibitions/[slug]/page.tsx`
- Create: `src/components/exhibitions/ExhibitionDetail.tsx`, `src/components/media/MediaRail.tsx`, `exhibition.module.css`
- Test: `tests/e2e/public/exhibition.spec.ts`

**Interfaces:**
- Produces: `MediaRail` with previous/next controls, native scroll-snap, current-position status and no autoplay.
- Consumes: exhibition DTO with ordered gallery and canonical artworks.

- [ ] **Step 1: Write failing exhibition tests**

Test direct deep link, fixed timeline fallback, metadata/poster/body, gallery keyboard controls, reduced motion, published artwork links and omitted draft artworks. Verify gallery controls do not obscure images at 320px.

- [ ] **Step 2: Run test to verify it fails**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/exhibition.spec.ts`  
Expected: FAIL because the exhibition route and rail are missing.

- [ ] **Step 3: Implement the exhibition and media rail**

Use poster/metadata split followed by readable body, installation views and works. Keep the rail native and manually operated, with 44×44px minimum controls.

- [ ] **Step 4: Run test to verify it passes**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/exhibition.spec.ts`  
Expected: PASS with keyboard-equivalent navigation and no automatic movement.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add exhibition detail and accessible installation gallery"
```

### Task 9: Article and Publication Reading Templates

**Files:**
- Create: `src/app/(frontend)/(immersive)/[locale]/articles/[slug]/page.tsx`
- Create: `src/app/(frontend)/(immersive)/[locale]/publications/[slug]/page.tsx`
- Create: `src/components/articles/ArticleDetail.tsx`, `article.module.css`
- Create: `src/components/publications/PublicationDetail.tsx`, `PublicationLightbox.tsx`, `publication.module.css`
- Test: `tests/e2e/public/editorial-details.spec.ts`

**Interfaces:**
- Produces: safe `RichTextRenderer` usage and keyboard-accessible `PublicationLightbox` with focus trap, Escape and focus restoration.

- [ ] **Step 1: Write failing reading and lightbox tests**

Test literature/news labels and sources, long-form measure, dangerous rich-text payload rejection, publication ordered sections, selectable contents/bibliography text, deep-link return and complete lightbox keyboard behavior.

- [ ] **Step 2: Run test to verify it fails**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/editorial-details.spec.ts`  
Expected: FAIL because detail templates are missing.

- [ ] **Step 3: Implement focused reading layouts**

Use centered serif article text, structured bibliography and publication photography. Text photographed in books must also have selectable transcription; do not add PDF download or purchase controls.

- [ ] **Step 4: Run test to verify it passes**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/editorial-details.spec.ts`  
Expected: PASS including no XSS, accessible lightbox and mobile reading without overflow.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add article and publication reading experiences"
```

### Task 10: Global Search

**Files:**
- Create: `src/app/(frontend)/(standard)/[locale]/search/page.tsx`
- Create: `src/components/search/SearchDialog.tsx`, `SearchResults.tsx`, `search.module.css`
- Create: `src/lib/search/query.ts`
- Test: `tests/unit/search-query.test.ts`, `tests/e2e/public/search.spec.ts`

**Interfaces:**
- Produces: `normalizeSearchQuery(value: string): string` enforcing trimmed length 2–80 at the UI boundary.
- Consumes: `repository.searchContent(locale, query, page)`.

- [ ] **Step 1: Write failing query and search-dialog tests**

Test empty/short/long input, Chinese and English results, grouped types, pagination, no results, error recovery, query URL, autofocus, Escape and focus return. Confirm searches never include draft fixture entries.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:unit -- tests/unit/search-query.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/search.spec.ts`  
Expected: FAIL because search UI is missing.

- [ ] **Step 3: Implement the search dialog and RSC results**

Use a labelled native input, deterministic submit navigation and repository-driven results. Do not add a client-side full-content index or promise relevance ranking.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test:unit -- tests/unit/search-query.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/search.spec.ts`  
Expected: PASS with shareable queries and complete keyboard operation.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add bilingual grouped archive search"
```

### Task 11: Metadata, Sitemap, Structured Data and Not Found

**Files:**
- Create: `src/app/sitemap.ts`, `src/app/robots.ts`, `src/lib/seo/metadata.ts`, `src/lib/seo/json-ld.ts`
- Modify: all public `page.tsx` files to use the shared metadata helpers
- Test: `tests/unit/json-ld.test.ts`, `tests/e2e/public/seo.spec.ts`

**Interfaces:**
- Produces: `buildContentMetadata(input): Metadata` and typed JSON-LD builders for Person, VisualArtwork, Event, Article and Book.

- [ ] **Step 1: Write failing SEO tests**

Assert unique title/description, canonical, en/zh alternates, noindex preview, only published sitemap URLs, correct structured data and real 404 for unknown locale/slug. Filter combinations canonicalize to the base works index.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:unit -- tests/unit/json-ld.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/seo.spec.ts`  
Expected: FAIL because SEO helpers are missing.

- [ ] **Step 3: Implement shared metadata and sitemap generation**

Use the same published repository methods as visible pages; never create sitemap entries from fixture data in production or from drafts in any environment.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test:unit -- tests/unit/json-ld.test.ts && APP_ENV=test CONTENT_SOURCE=fixture pnpm build && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public -- tests/e2e/public/seo.spec.ts`  
Expected: PASS and no prototype hash fallback remains.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add localized SEO structured data and real not-found routes"
```

### Task 12: Responsive, Accessibility, Cross-Browser and Performance Gate

**Files:**
- Create: `tests/e2e/public/accessibility.spec.ts`, `tests/e2e/public/reduced-motion.spec.ts`, `tests/e2e/public/cross-browser.spec.ts`
- Create: `scripts/check-bundle-budgets.ts`, `lighthouserc.json`, `.github/workflows/ci-frontend.yml`
- Modify: component CSS only where a failing measurement identifies a concrete issue

**Interfaces:**
- Produces: repeatable production-build verification for fixture and Payload adapters.

- [ ] **Step 1: Write failing quality-gate checks**

Add axe checks for every template in en/zh with zero critical/serious issues; keyboard-only core flow; 200% zoom; reduced motion; no horizontal overflow at 320/375/768/1024/1440/1920; Chrome/Firefox/WebKit; bundle-budget assertions and Lighthouse targets from the spec.

- [ ] **Step 2: Run checks and record concrete failures**

Run: `APP_ENV=test CONTENT_SOURCE=fixture pnpm build && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public`  
Expected: at least one new quality assertion fails until the full gate is implemented; record exact page, viewport and metric for each failure.

- [ ] **Step 3: Fix measured accessibility, layout and performance defects**

Prefer semantic HTML, CSS and image-size corrections. Do not hide content, disable assertions or update screenshots without reviewing the visual difference.

- [ ] **Step 4: Run fixture and real-Payload verification**

Run: `pnpm lint && pnpm typecheck && pnpm test:unit && pnpm test:int && APP_ENV=test CONTENT_SOURCE=fixture pnpm build && APP_ENV=test CONTENT_SOURCE=fixture pnpm test:e2e:public && APP_ENV=test CONTENT_SOURCE=payload pnpm test:e2e:public`  
Expected: PASS; coverage >=80%, no critical/serious axe findings and all bundle/Lighthouse budgets met.

- [ ] **Step 5: Perform final design and code review**

Compare key pages against the Modao prototype at desktop widths, review mobile as a deliberate reflow rather than a scaled screenshot, and complete manual keyboard/reduced-motion checks. Resolve CRITICAL/HIGH review findings and rerun Step 4.

- [ ] **Step 6: Commit**

```bash
git add src tests scripts .github lighthouserc.json package.json pnpm-lock.yaml
git commit -m "test: verify public website accessibility responsive design and performance"
```

---

## Frontend Completion Criteria

- All eight core templates work in English and Chinese with fixture and Payload repositories.
- Search, artwork filters, pagination, viewer sequence and timeline state survive refresh, sharing and browser history.
- No prototype dead links, fake filters, placeholder metadata or Modao runtime dependencies remain.
- Mobile layouts, keyboard flows, reduced motion and focus restoration are tested rather than inferred from screenshots.
- Production build, contract tests, E2E, visual checks and performance budgets pass before deployment.
