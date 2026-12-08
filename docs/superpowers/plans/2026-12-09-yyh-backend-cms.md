# YYH Backend and CMS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver a tested TypeScript Next.js/Payload CMS with SQLite, bilingual content, media, role-based admin, public content queries, preview and backups.

**Architecture:** One Next.js App Router application hosts Payload Admin, Payload APIs and server-only content repositories. Payload stores content in a persistent SQLite file and media in a persistent local directory; all public reads pass through published-only repository functions.

**Tech Stack:** TypeScript 6.0.3, Node.js 24.22.3, pnpm 10.31.0, Next.js 16.5.1, React 19.3.1, Payload 3.94.2, `@payloadcms/db-sqlite` 3.94.2, Lexical, Vitest 5.1.2, Playwright 1.65.2.

**Spec:** `docs/superpowers/specs/2026-12-09-yyh-official-site-design.md`

## Global Constraints

- Use TypeScript only for application, CMS, scripts and tests; enable `strict: true`.
- Use Node.js 24.22.3 and pnpm 10.31.0; commit `pnpm-lock.yaml`.
- Pin `payload` and every `@payloadcms/*` package to exactly 3.94.2.
- Use `@payloadcms/db-sqlite`; never add PostgreSQL, Docker database services or serverless ephemeral storage.
- Production runs one Node process against `DATABASE_URL=file:/var/lib/yyh/yyh.db` and `MEDIA_DIR=/var/lib/yyh/media`.
- Public Local API calls use `overrideAccess: false`, `draft: false`, explicit locale and depth <= 1.
- Both English and Chinese required fields must be complete before an item is published.
- Every task follows RED → GREEN → refactor, then commits only its listed files.
- Business-code statements, branches, functions and lines coverage must each be >= 80%.

## Review Focus

- Draft content can leak through Local API defaults, relationship expansion, search or sitemap; Task 8 and Task 10 test anonymous access to every public query.
- SQLite tests can interfere through shared files and locked databases; Task 1 and Task 10 use one temporary file per worker and serial admin E2E.
- Relationships maintained on both entities can disagree; Task 5 and Task 6 allow only one editable side and test reverse queries.
- Fixture data can accidentally reach production; Task 9 and the frontend plan require `CONTENT_SOURCE=fixture` to fail when `APP_ENV=production`.
- Database-only backups omit uploaded art; Task 9 tests restoration of both SQLite and media with checksums.

---

### Task 1: Application and SQLite Test Foundation

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `.gitignore`, `.env.example`, `.nvmrc`
- Create: `vitest.unit.config.ts`, `vitest.integration.config.ts`, `playwright.admin.config.ts`, `playwright.public.config.ts`
- Create: `src/lib/env.ts`, `src/app/(payload)/api/health/route.ts`, `tests/unit/env.test.ts`, `tests/integration/health.test.ts`, `tests/setup/integration-db.ts`

**Interfaces:**
- Produces: `getEnv(): { APP_ENV: 'development'|'test'|'production'; DATABASE_URL: string; MEDIA_DIR: string; CONTENT_SOURCE: 'payload'|'fixture' }`.
- Produces: `GET /api/health -> { status: 'ok' }` without filesystem or secrets in the response.

- [ ] **Step 1: Scaffold the pinned application and test tooling**

Create package scripts for `dev`, `build`, `start`, `lint`, `typecheck`, `test:unit`, `test:int`, `test:e2e:admin`, `test:e2e:public`, `generate:types` and `payload`. Pin versions from the spec and set `packageManager` to `pnpm@10.31.0` and Node engine to `24.22.3`.

- [ ] **Step 2: Write failing environment and health tests**

```ts
it('rejects fixture content in production', () => {
  expect(() => parseEnv({ APP_ENV: 'production', CONTENT_SOURCE: 'fixture' })).toThrow(
    'Fixture content is forbidden in production',
  )
})

it('returns a minimal health response', async () => {
  expect(await GET()).toMatchObject({ status: 200 })
})
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm install && pnpm test:unit -- tests/unit/env.test.ts && pnpm test:int -- tests/integration/health.test.ts`  
Expected: FAIL because `parseEnv` and the health route are not implemented.

- [ ] **Step 4: Implement environment validation and health response**

Implement `parseEnv(input: NodeJS.ProcessEnv)` with clear missing-variable errors, `getEnv()` as its production wrapper and the health route. Configure each integration worker to use a unique file under `test-results/db/` and clean it in teardown.

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm test:unit -- tests/unit/env.test.ts && pnpm test:int -- tests/integration/health.test.ts && pnpm typecheck`  
Expected: PASS and no TypeScript errors.

- [ ] **Step 6: Commit**

```bash
git add package.json pnpm-lock.yaml tsconfig.json next.config.ts eslint.config.mjs vitest*.config.ts playwright*.config.ts src tests .env.example .nvmrc .gitignore
git commit -m "chore: establish TypeScript application and SQLite test foundation"
```

### Task 2: Payload, SQLite, Authentication and Roles

**Files:**
- Create: `src/payload.config.ts`, `src/collections/Users.ts`, `src/lib/payload/server.ts`
- Create: `src/app/(payload)/layout.tsx`, `src/app/(payload)/admin/[[...segments]]/page.tsx`, `src/app/(payload)/api/[...slug]/route.ts`
- Create: `src/access/isAdmin.ts`, `src/access/isAuthenticated.ts`, `scripts/create-admin.ts`
- Create: `src/migrations/`, `tests/integration/cms/auth-access.test.ts`, `tests/e2e/admin/auth.spec.ts`

**Interfaces:**
- Produces: `getPayloadClient(): Promise<Payload>`.
- Produces: `isAdmin: Access`, `isAuthenticated: Access`.
- Produces: User `role: 'admin'|'editor'`; editor cannot administer users or roles.

- [ ] **Step 1: Write failing authentication and role-matrix tests**

Cover anonymous denial, admin user creation, editor content access, editor denial on `/api/users`, five failed logins locking the account for 15 minutes, and non-enumerating login errors. Add one admin Playwright login test and one editor attempt to open user management.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/cms/auth-access.test.ts`  
Expected: FAIL because Payload and Users are not configured.

- [ ] **Step 3: Implement Payload with SQLite and secure Users**

Configure `sqliteAdapter({ client: { url: env.DATABASE_URL } })`, `push: false`, localization `en`/`zh` with default `en`, Lexical, Users auth, `maxLoginAttempts: 5`, `lockTime: 900000`, HttpOnly cookies and exact-origin CORS/CSRF. `create-admin.ts` reads credentials from environment and refuses known example passwords.

- [ ] **Step 4: Generate and verify migrations**

Run: `pnpm payload migrate:create initial && pnpm payload migrate && pnpm generate:types`  
Expected: migration applies to an empty SQLite file and generated types compile.

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm test:int -- tests/integration/cms/auth-access.test.ts && pnpm build && pnpm test:e2e:admin -- tests/e2e/admin/auth.spec.ts`  
Expected: PASS; `/admin` login succeeds for provisioned users only.

- [ ] **Step 6: Commit**

```bash
git add src scripts tests
git commit -m "feat: add Payload SQLite admin authentication and roles"
```

### Task 3: Media and Reusable Taxonomy

**Files:**
- Create: `src/collections/Media.ts`, `src/collections/TaxonomyTerms.ts`, `src/fields/seo.ts`, `src/fields/date.ts`
- Create: `src/lib/media/validate-upload.ts`, `tests/integration/cms/media-taxonomy.test.ts`, `tests/e2e/admin/media.spec.ts`, `tests/fixtures/media/`

**Interfaces:**
- Produces: `Media` upload sizes `thumbnail=480`, `card=960`, `detail=1920`, original width/height, localized alt/caption and required credit/copyright.
- Produces: `TaxonomyTerm { kind: 'genre'|'medium'|'support'; name; slug }` with unique `(kind, slug)`.
- Produces: shared `dateField` and `seoField` configurations.

- [ ] **Step 1: Write failing media and taxonomy tests**

Test JPEG/PNG/WebP/AVIF acceptance; reject SVG/HTML, mismatched magic bytes, files >20 MiB and path-traversal names. Verify stripped EXIF GPS, stable dimensions, localized alt, required rights metadata and duplicate `(kind, slug)` rejection.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/cms/media-taxonomy.test.ts`  
Expected: FAIL because collections and validation do not exist.

- [ ] **Step 3: Implement collections and upload validation**

Store uploads under `MEDIA_DIR`, generate Sharp derivatives, permit only image MIME types and verify decoded content. Prevent changing a taxonomy term's kind after it is referenced; block deletion when references exist.

- [ ] **Step 4: Run tests and admin upload verification**

Run: `pnpm payload migrate:create media_taxonomy && pnpm test:int -- tests/integration/cms/media-taxonomy.test.ts && pnpm test:e2e:admin -- tests/e2e/admin/media.spec.ts`  
Expected: PASS; uploaded square, wide and tall fixtures have correct derivatives.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add managed artwork media and taxonomy terms"
```

### Task 4: Artwork Collection and Validation

**Files:**
- Create: `src/collections/Artworks.ts`, `src/lib/content/slug.ts`, `src/lib/content/dates.ts`
- Create: `tests/integration/cms/artworks.test.ts`, `tests/unit/dates.test.ts`, `tests/e2e/admin/artworks.spec.ts`

**Interfaces:**
- Produces: Artwork fields from the spec, including localized title/body, shared slug, catalogue number, structured date, taxonomy relationships, numeric dimensions, `sizeBucket`, images and SEO.
- Produces: `normalizeSlug(value: string): string`, `deriveYear(dateValue: string): number`.

- [ ] **Step 1: Write failing artwork tests**

Test slug format/uniqueness, en/zh required publishing fields, day/month/year precision, numeric positive dimensions, `sizeBucket=s|m|l|unknown`, primary-image requirement and taxonomy kind matching. Verify `1989-01` is never inferred as both title and catalogue number.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/cms/artworks.test.ts && pnpm test:unit -- tests/unit/dates.test.ts`  
Expected: FAIL because Artworks and date helpers are missing.

- [ ] **Step 3: Implement the collection and validation hooks**

Generate slug only on creation when empty; never change it on title edits. Derive year from UTC date, preserve date precision, and expose exhibitions/articles/publications only through read-only reverse queries.

- [ ] **Step 4: Run tests and migration verification**

Run: `pnpm payload migrate:create artworks && pnpm test:unit -- tests/unit/dates.test.ts && pnpm test:int -- tests/integration/cms/artworks.test.ts && pnpm test:e2e:admin -- tests/e2e/admin/artworks.spec.ts`  
Expected: PASS; editor can create bilingual artwork drafts and publish valid records.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add bilingual artwork catalog with validated metadata"
```

### Task 5: Exhibitions and Canonical Artwork Relationships

**Files:**
- Create: `src/collections/Exhibitions.ts`, `src/lib/content/references.ts`
- Create: `tests/integration/cms/exhibitions.test.ts`, `tests/e2e/admin/exhibitions.spec.ts`

**Interfaces:**
- Produces: Exhibition dates, venue, poster, gallery, localized body and ordered `artworks` relationship as the sole editable artwork-exhibition side.
- Produces: `assertNoUnpublishedRequiredReferences(document): Promise<void>`.

- [ ] **Step 1: Write failing exhibition and relationship tests**

Test end date before start, localized required fields, ordered artwork references, duplicate artwork prevention and reverse lookup from artwork. Publishing an exhibition must not silently publish a draft artwork; public reverse lookup omits it.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/cms/exhibitions.test.ts`  
Expected: FAIL because Exhibitions is not defined.

- [ ] **Step 3: Implement exhibition schema and reference checks**

Store only `exhibitions.artworks`; calculate the artwork-side list by querying this field. Validate dates and required media, and block destructive deletion of referenced content.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm payload migrate:create exhibitions && pnpm test:int -- tests/integration/cms/exhibitions.test.ts && pnpm test:e2e:admin -- tests/e2e/admin/exhibitions.spec.ts`  
Expected: PASS and no duplicate relationship arrays.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add exhibitions with canonical artwork relationships"
```

### Task 6: Articles, Publications and Biography Events

**Files:**
- Create: `src/collections/Articles.ts`, `src/collections/Publications.ts`, `src/collections/BiographyEvents.ts`
- Create: `tests/integration/cms/editorial-content.test.ts`, `tests/e2e/admin/editorial-content.spec.ts`

**Interfaces:**
- Produces: Article `type=literature|news`, author/source/date/body and canonical related-artwork/exhibition relations.
- Produces: Publication normalized unique nullable ISBN, bibliography, contents text, gallery and canonical relations.
- Produces: BiographyEvent for standalone life events only, not duplicated entity timeline cards.

- [ ] **Step 1: Write failing editorial tests**

Test article type/source behavior, rich-text unsafe HTML rejection, ISBN normalization and sparse uniqueness, publication contents text, biography date precision and reference deletion protection. Include the prototype's same-ISBN/different-date fixture as a validation warning requiring content review.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/cms/editorial-content.test.ts`  
Expected: FAIL because collections are missing.

- [ ] **Step 3: Implement the three collections and Lexical serializer restrictions**

Use controlled Lexical nodes, localized editorial fields and one editable side for each relation. Do not add commerce, PDF download or comments.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm payload migrate:create editorial_content && pnpm test:int -- tests/integration/cms/editorial-content.test.ts && pnpm test:e2e:admin -- tests/e2e/admin/editorial-content.spec.ts`  
Expected: PASS for CRUD, versions, relationships and rich-text safety.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add articles publications and biography events"
```

### Task 7: Globals and Content Repository Contract

**Files:**
- Create: `src/globals/HomePage.ts`, `src/globals/AboutPage.ts`, `src/globals/SiteSettings.ts`
- Create: `src/lib/content/contracts.ts`, `src/lib/content/repository.ts`, `src/lib/content/payload-repository.ts`
- Create: `tests/contracts/content-repository.contract.ts`, `tests/integration/cms/globals-repository.test.ts`

**Interfaces:**
- Produces: `ContentRepository` with `getHomePage`, `getAboutPage`, `getSiteSettings`, `listArtworks`, `getArtwork`, `getArtworkSequence`, `getTimeline`, `getExhibition`, `getArticle`, `getPublication`, `searchContent`.
- Produces: shared `Locale`, `ArtworkFilters`, `ArtworkSort`, `TimelineType`, `Paginated<T>` and public DTO types exactly as specified.
- Produces: `getContentRepository(): ContentRepository`; production only permits the Payload adapter.

- [ ] **Step 1: Write failing globals and repository contract tests**

Assert home curations reference real content, About returns complete localized body and settings expose only public fields. Define reusable contract tests for missing records returning null and drafts never being returned.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/cms/globals-repository.test.ts`  
Expected: FAIL because globals and repository do not exist.

- [ ] **Step 3: Implement globals and the repository boundary**

Register singleton globals, restrict settings writes to admin, and route every read through `ContentRepository`. Use explicit `select`, `depth <= 1`, locale and published access in `PayloadContentRepository`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm payload migrate:create globals && pnpm test:int -- tests/integration/cms/globals-repository.test.ts tests/contracts/content-repository.contract.ts`  
Expected: PASS; public DTOs contain no users, versions or internal fields.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: add site globals and public content repository"
```

### Task 8: Artwork Query, Viewer Sequence and Search

**Files:**
- Create: `src/lib/content/artwork-query.ts`, `src/lib/content/search.ts`, `src/app/(payload)/api/search/route.ts`
- Create: `tests/integration/content/artwork-query.test.ts`, `tests/integration/content/search.test.ts`, `tests/fixtures/content/valid.ts`

**Interfaces:**
- Produces: `listArtworks(locale, filters)`, `getArtworkSequence(locale, filters)` and `searchContent(locale, query, page)` from `ContentRepository`.
- Produces: `GET /api/search` with query length 2–80 and page size 20.

- [ ] **Step 1: Write failing 25-artwork query tests**

Fixtures must produce 20 items on page 1 and 5 on page 2. Test OR within each taxonomy group, AND across groups, inclusive years, every sort with ID tie-break, invalid enum rejection, empty results, cross-page viewer sequence and Chinese/English substring search. Anonymous draft and direct-ID attempts must return no content.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/content/artwork-query.test.ts tests/integration/content/search.test.ts`  
Expected: FAIL because query functions are not implemented.

- [ ] **Step 3: Implement bounded SQLite queries and search**

Use Payload `where` composition and indexed columns where supported; do not load the full catalog into JS. Add stable ID secondary sorting and select only DTO fields. Apply 30 requests/minute/IP to search with 429 and `Retry-After`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test:int -- tests/integration/content/artwork-query.test.ts tests/integration/content/search.test.ts`  
Expected: PASS, including draft isolation and stable pagination.

- [ ] **Step 5: Commit**

```bash
git add src tests
git commit -m "feat: implement artwork filtering viewer sequence and search"
```

### Task 9: Timeline, Preview, Revalidation and Recovery

**Files:**
- Create: `src/lib/content/timeline.ts`, `src/app/(payload)/api/timeline/route.ts`
- Create: `src/app/(payload)/api/preview/route.ts`, `src/app/(payload)/api/revalidate/route.ts`, `src/lib/payload/cache.ts`
- Create: `src/hooks/revalidateContent.ts`, `src/lib/rate-limit.ts`, `src/middleware.ts`
- Create: `scripts/backup.ts`, `scripts/restore-check.ts`, `tests/integration/content/timeline.test.ts`, `tests/integration/security/preview.test.ts`, `tests/integration/ops/backup.test.ts`

**Interfaces:**
- Produces: `getTimeline(locale, query): Promise<TimelineYear[]>` aggregating five published source types without duplicate content records.
- Produces: signed five-minute preview bound to collection/id/locale and valid editor session; preview responses are private, no-store and noindex.
- Produces: `backupSite(destination: string): Promise<BackupManifest>` and `verifyBackup(manifestPath: string): Promise<void>`.

- [ ] **Step 1: Write failing timeline, preview and backup tests**

Timeline tests cover decade/type filters, stable source ordering, deduplication, no drafts and source links. Preview tests cover missing session, tampered/expired token, external redirect and cache headers. Backup test changes a source file after backup, restores to an isolated directory and verifies database counts and media checksums.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:int -- tests/integration/content/timeline.test.ts tests/integration/security/preview.test.ts tests/integration/ops/backup.test.ts`  
Expected: FAIL because the modules are missing.

- [ ] **Step 3: Implement timeline aggregation and protected preview**

Query the five published entity sources, normalize to timeline entries and group by UTC year. Require editor session and HMAC token for Draft Mode; allow only mapped internal paths. Revalidate exact content tags after publish/update/delete.

- [ ] **Step 4: Implement API limits, security headers and SQLite/media backup**

Apply `/api` 120 requests/minute/IP and stricter search limits. Add nonce-based public CSP and standard security headers; keep a separately tested Payload-compatible admin policy. Use SQLite online backup plus media copy, never a plain copy of an active database file.

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm test:int -- tests/integration/content/timeline.test.ts tests/integration/security/preview.test.ts tests/integration/ops/backup.test.ts && pnpm build`  
Expected: PASS; restored database and media are usable and no draft enters public cache.

- [ ] **Step 6: Commit**

```bash
git add src scripts tests next.config.ts
git commit -m "feat: add timeline secure preview revalidation and site backups"
```

### Task 10: Seed, Full Backend Verification and Delivery

**Files:**
- Create: `scripts/seed.ts`, `tests/fixtures/content/invalid/`, `tests/e2e/admin/publishing.spec.ts`
- Create: `.github/workflows/ci-backend.yml`, `Dockerfile`, `.dockerignore`, `docs/operations.md`

**Interfaces:**
- Produces: `pnpm seed` inserts deterministic development fixtures only when `APP_ENV=development` and the database is empty.
- Produces: one-command backend CI using temporary SQLite files, with no external database service.

- [ ] **Step 1: Write failing publishing workflow and seed-safety tests**

The E2E flow must log in as editor, create en/zh artwork, upload three aspect ratios, link an exhibition, save draft, preview, publish and verify public repository visibility. Seed tests must refuse non-development and non-empty databases. Invalid fixtures must cover duplicate slug, bad date, bad MIME, missing alt/rights and conflicting ISBN.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test:e2e:admin -- tests/e2e/admin/publishing.spec.ts`  
Expected: FAIL because deterministic seed and complete workflow setup are missing.

- [ ] **Step 3: Implement deterministic seed and standalone delivery configuration**

Create 25 artworks and related published/draft content using clearly fictional test records. Configure Next standalone output, non-root container, persistent `/var/lib/yyh` mount, migration as a separate deployment step and no fixture content in production.

- [ ] **Step 4: Run the complete backend verification**

Run: `pnpm lint && pnpm typecheck && pnpm test:unit && pnpm test:int && pnpm build && pnpm test:e2e:admin`  
Expected: PASS with >=80% business-code coverage; fresh empty-database migration and admin publishing workflow both succeed.

- [ ] **Step 5: Perform independent code and security review**

Review the complete diff for draft access bypasses, unsafe upload handling, dual-side relationships, secrets, arbitrary query depth and missing tests. Resolve CRITICAL/HIGH findings and rerun Step 4.

- [ ] **Step 6: Commit**

```bash
git add scripts tests .github Dockerfile .dockerignore docs/operations.md package.json pnpm-lock.yaml
git commit -m "test: verify complete CMS publishing and standalone delivery"
```

---

## Backend Completion Criteria

- A fresh checkout can migrate an empty SQLite file, start Next.js and provision an admin without manual SQL.
- Admin and editor can complete their allowed workflows; anonymous writes and draft reads fail.
- All content types, globals, relationships, search and timeline return the specified TypeScript DTOs.
- Uploads survive process replacement; a tested backup restores both content and media.
- `pnpm build`, all backend tests and the role/publishing E2E suite pass before frontend implementation starts.
