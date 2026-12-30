# HIY-77: existing empty-quote validation coverage

Main `53a3d73a8ab6d67b6dd3933478f738ff3370ea86` already guards `originalDoc.id` before loading saved quote text. The guard arrived with HIY-15, commit `31cf6b0`. No duplicate implementation or new wording was added.

On the independently migrated database `test-results/backend-batch/yyh.db`, the real server `127.0.0.1:3417` returned HTTP 400 for a new empty published quote in both interface languages, with the approved text: “发布前请至少填写一种语言的引文。” / “Enter the quote in at least one language before publishing.” Neither response reported Not Found.

The new browser regression `empty-quote.spec.ts` verifies those messages in the actual new-quote form, then publishes quotes with only English and only Chinese, updates existing quotes without resending their saved text, and saves an empty draft. Both language cases passed. The main integration baseline passed 32 files / 426 tests, with 5 skipped, including quote publishing validation. No production data, permissions or draft requirements changed.
