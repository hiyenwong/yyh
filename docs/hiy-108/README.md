# HIY-108: public 404 language

Verified locally on 2026-12-30 (Taipei) from main `53a3d73a` with a real Next development server and Orca browser. Issue: https://linear.app/hiyenwong/issue/HIY-108.

## Reproduction and change

`/yyh/zh/preview/home` without an authorised preview returned HTTP 404 but showed six Chinese navigation links and the title `Draft preview`. Unknown locales such as `/yyh/fr/missing` bypassed the custom 404 because the layout rejected the locale before rendering its boundary.

The layout now chooses a released public language for its chrome, leaving route validation to the page. Preview content still uses its requested locale and existing authorisation; a request-cached loader lets metadata distinguish a missing preview from a valid draft. Missing previews receive the same public-language 404 metadata as other missing pages. Bilingual mode retains Chinese chrome, localised titles and the custom bilingual body. The existing custom 404 component and custom 500 handling remain intact.

## Real browser operations

- Opened `/yyh/zh/preview/home` before changes and captured its six Chinese navigation links (`raw/before-zh-preview.json`).
- Opened `/yyh/en/no/such/deep/page` after changes, read its DOM and title, and saved [the English page](screenshots/en-only.png). It returned 404, had `lang=en`, title `Page not found | Yu Youhan Archive`, English custom heading and navigation, zero Han characters and no `/yyh/zh` links. Clicked the custom **Home** link and reached `/yyh/en`.
- Restarted the server with `PUBLIC_LOCALES=en,zh`, opened `/yyh/zh/no-such-page`, and saved [the bilingual page](screenshots/bilingual-zh.png). It returned 404 with title `页面未找到 | 余友涵档案`, Chinese navigation, the original bilingual heading and both Home links. Clicked **首页** and reached `/yyh/zh`.

Raw browser receipts, DOM capture, screenshots and server/test logs are retained beside this report. The receipts contain original temporary screenshot paths; permanent image copies are above.

## Checks

- New `not-found.spec.ts`: 11 paths, in both modes, Chromium/Firefox/WebKit: **33 + 33 passed** with `/yyh` base path. Checks cover HTTP status, initial HTML title, hydrated title, custom heading, navigation language, forbidden links and Home navigation.
- Unit suite: **127 passed, 2 skipped** (24 files).
- ESLint and TypeScript: passed.

Reproduce against a local server on port 3188 with `APP_ENV=test CONTENT_SOURCE=fixture SITE_URL=http://127.0.0.1:3188/yyh pnpm dev --hostname 127.0.0.1 --port 3188`. For bilingual mode also set `PUBLIC_LOCALES=en,zh`. The temporary Playwright config used the repository public config with `webServer: undefined` and `use.baseURL: http://127.0.0.1:3188`; run `BASE_PATH=/yyh pnpm exec playwright test not-found.spec.ts --config=<temporary-config>` (also set `PUBLIC_LOCALES=en,zh` in the bilingual test process).
