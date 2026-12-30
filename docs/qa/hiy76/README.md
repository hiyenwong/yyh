# HIY-76 — blocked, not fixed

2026-12-30 investigation on Next.js **16.5.1**, React **19.3.1**, Node **24.22.3**. No implementation from this investigation is retained. No upgrade, dependency patch, custom server, proxy body transformation, merge or deployment is authorized.

## Framework reproduction

1. Install the locked dependencies with `pnpm install --frozen-lockfile`.
2. Set the required development-only test values for `APP_ENV=test`, `CONTENT_SOURCE=fixture`, `DATABASE_URL`, `MEDIA_DIR`, `PAYLOAD_SECRET` and `PREVIEW_SECRET` (both secrets at least 32 characters).
3. Run `pnpm build`, then `pnpm start --hostname 127.0.0.1 --port 3116` with the same environment.
4. Request `/en/no-such-page` and `/en/works/unpublished-example` using a normal browser user agent. The original response is a 404, but the document begins `<html id="__next_error__">`, without `lang`. The title is `Page not found | Yu Youhan Archive`. The section/navigation is recovered by client JavaScript; the initial response is insufficient for a no-JavaScript visitor.

[Original response body](original-response.html.txt) is retained verbatim from the isolated fixture server. In installed `next/dist/server/app-render/app-render.js`, `getErrorRSCPayload()` constructs an `html` error shell with only `id: '__next_error__'`. This identifies the observed mechanism; it does not establish that every Next.js version or every not-found path has this behavior.

Moving the HTML document to a frontend group layout outside `[locale]`, forwarding the locale from proxy request headers, and removing the not-found metadata export did not change that initial shell. All these experiments were reverted.

## Rejected minimal internal rewrite experiment

The director approved only a minimal proof before any public-path preflight expansion. The isolated proof added a temporary `/en/archive-not-found` page returning the existing not-found component inside the normal locale layout. A single `/en/hiy76-proof` proxy rule rewrote to that page using `NextResponse.rewrite(destination, { status: 404 })`.

| Check | Original missing route | Internal rewrite proof |
| --- | --- | --- |
| HTTP status | 404 | **200 OK** (requested 404 overwritten) |
| Initial `<html>` | `id="__next_error__"`, no language | `lang="en"` |
| Initial heading/body | Framework error shell | Complete `Page not found` section and site layout |
| Browser URL | Original missing URL | Original proof URL |
| Internal route exposure | None | `x-middleware-rewrite: http://localhost:3116/en/archive-not-found` |

[Experimental response headers](rejected-rewrite.headers.txt) and [experimental response body](rejected-rewrite-response.html.txt) are retained verbatim. The required combination of real 404 + complete language-marked HTML failed. Per the director's instruction, work stopped at that proof; no archive existence queries, route preflight, caching, publication race logic or path expansion was implemented. The temporary page and proxy rule were removed.

## Outstanding acceptance

HIY-76 remains a technical blocker and is **not QA-passed**. A later, separately approved investigation must first prove a framework-supported complete not-found document with real GET/HEAD 404 status, initial `lang`, and RSC/client navigation compatibility. Then verify both public-locale configurations, no-language fallback, unpublished/missing details, publication/retraction/deletion and concurrent changes, failures, previews and valid pages. The existing single-language `/zh` → `/en` 307 and query preservation must remain intact; no Chinese public entry may be enabled. No such claims are made by this report.
