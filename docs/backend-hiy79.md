# HIY-79: lock messages and biography restore failures

Explicit Payload `Locked` errors retain HTTP 423 and use the approved Chinese/English title and message in the existing error notification. Other error classes and permissions are not relabelled as locks. Editor identities are not added.

Biography Events alone replace the native Status component with a status component that retains the native successful restore request sequence (read published document, PATCH it back, reset the form). The confirmation remains visible on failure, uses a screen-reader alert and wraps at 390px. A 15-second deadline bounds the operation. In-flight submission is disabled and guarded against duplicate writes. A failed read permits retry; a write that loses its receipt or times out is unconfirmed and exposes Close only. Permission and lock refusals are mapped to their actual cause. Neither errors nor uncertainty reset inputs, change language, or automatically retry a write. Known successful responses update the form and document metadata.

## Accepted exception (director decision A)

After a successful server write whose response was lost, Payload's existing stale-data modal may appear when the unconfirmed restore window closes. It also remains possible when another editor saves during the request. This protection remains in place: no unknown version is accepted and no baseline is silently advanced. When that native modal is present, focus enters its keyboard-operable Reload control; otherwise focus returns to the restore trigger. Reload remains the user's decision and may discard unsaved input. This change does not claim to repair the underlying stale-data boundary or introduce a read-only reconciliation workflow.

## Evidence

Final verification uses a fresh independent database `test-results/backend-final/clean-run-2.db` and a built production server at `127.0.0.1:3418`, atop main `aa8fb3b`. Earlier investigation logs and screenshots remain under `test-results/backend-batch`.

`biography-restore-errors.spec.ts` and `lock-message.spec.ts`: 14 passed. Each interface language covers failed read, explicit permission refusal and successful retry, server success with lost response, another administrator's later draft edit with lost response, 15-second write timeout, successful restore and actual HTTP 423 lock refusal. Assertions include database draft state, input retention, no direct retry for unknown results, bounded loading, alert visibility, keyboard focus and 390px overflow. Real writes precede the simulated lost receipts, so the tests do not falsely assert that the server stayed unchanged. Screenshots and logs are under `test-results/backend-batch`.

Typecheck, lint, production build and coverage checks passed (58 files, 560 tests passed, 7 skipped). Existing media-save-integrity assertions now expect the approved English lock message while preserving their HTTP 423, file hashes and database/reference preservation checks. Queue overlap: #24 changes bilingual.ts edit configuration and save controls; preserve its save component overrides when integrating. No global transaction setting, WAL setting, schema migration or permission expansion is included.
