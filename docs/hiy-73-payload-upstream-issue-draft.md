# [Upstream Issue Draft — Local Only] Local upload operations delete/overwrite existing files before validation/DB commit and leave orphan files on failure

> **状态说明**：本文件为 **本地留档草稿**，供团队内部评审与后续人工评估是否向上游提交；**严禁自动向任何外部公开 GitHub 仓库提交**。

---

## Title

`fix(uploads): local file deletions and writes occur before validation/DB commit and leave orphans or corrupt existing media on failure`

## Environment

- **Payload version**: `3.94.2`
- **Database adapter**: `@payloadcms/db-sqlite@3.94.2` (also reproducible on any adapter when `beforeChange`, DB constraints/triggers, `afterChange`, or `commitTransaction` fail)
- **Node.js**: `24.22.3`
- **Sharp**: `0.34.5`
- **Local storage**: default (`upload.disableLocalStorage` unset / `false`)

## Summary

In `payload@3.94.2`, local upload lifecycle operations (`create`, `updateByID`, bulk `update`, `deleteByID`, bulk `delete`) perform destructive filesystem mutations **before** collection/field validation, database writes, `afterChange` hooks, and `commitTransaction` complete, and perform **no filesystem rollback** in `catch` blocks:

1. **Early unlink of derived sizes during image generation** (`packages/payload/src/uploads/image-resizing/createImageSizes.ts`, compiled `dist/uploads/image-resizing/createImageSizes.js:178-185`):
   - `createImageSizes` immediately executes `await fs.unlink(imagePath)` if `fileExists(imagePath)` is true — *before* lock checks, `beforeValidate`, `beforeChange`, or DB writes, and without checking `disableLocalStorage`.
2. **In-place overwrite forced during local crop / focal-point reprocessing** (`packages/payload/src/uploads/generateFileData.ts`, compiled `dist/uploads/generateFileData.js:91-96`):
   - Reprocessing a local file sets `overwriteExistingFiles = true`, skipping `getSafeFileName` and forcing the cropped output to collide with and overwrite/delete the live filename before validation or DB persistence succeeds.
3. **Destructive ordering in `updateDocument`** (`packages/payload/src/collections/operations/utilities/update.ts`, compiled `dist/collections/operations/utilities/update.js:90-99,152-154`):
   - `deleteAssociatedFiles` runs **before** `beforeValidate`, `beforeChange`, and `db.updateOne` (deleting the live original and all derived sizes immediately).
   - `uploadFiles` runs **before** collection `beforeChange` and field-level `beforeChange` / validation (unlike `createOperation`, which already runs `uploadFiles` after `beforeChange`).
4. **No post-commit delete deferral and no error cleanup in operations** (`create.js`, `updateByID.js`, `update.js`, `deleteByID.js`, `delete.js`):
   - `deleteByID` and bulk `delete` call `deleteAssociatedFiles` **before** `db.deleteOne` and `commitTransaction`. If a DB constraint/trigger, `afterDelete` hook, or `commitTransaction` fails, the DB row remains intact while all media files on disk are permanently deleted.
   - `create`, `updateByID`, and bulk `update` never clean up files written by `uploadFiles` in their `catch` blocks, leaving orphan files on disk whenever `db.create`, `db.updateOne`, `afterChange`, or `commitTransaction` throws.
5. **Non-atomic file writes** (`packages/payload/src/uploads/saveBufferToFile.ts`, compiled `dist/uploads/saveBufferToFile.js:8-17`):
   - Writes directly via `fs.writeFile(filePath, buffer)` instead of writing to a sibling temporary file and atomically renaming (`fs.rename`), risking truncated/corrupted files on crash or partial failure.

Additionally, Payload currently exposes neither an `afterCommit` hook nor a universal `onRollback` hook (note that `afterError` only fires for REST/GraphQL via `routeError` and is bypassed by Local API calls and per-document errors in bulk `update`), so applications cannot cleanly solve this purely through collection hooks or `disableLocalStorage: true`.

## Minimal Reproduction

### Setup

1. Create a standard Payload `3.94.2` project with a local upload collection (`media`) containing a required field (e.g. `alt: { type: 'text', required: true }`) and at least one `imageSizes` entry (`thumbnail: { width: 480 }`).
2. Seed one valid image document (`id = 1`, original + `thumbnail` on disk).

### Case A: `updateByID` fails in `beforeChange` or field validation (replacement or crop)

1. Attach a `beforeChange` hook on `media` that throws an `APIError('rejected', 400)` (or send `alt: ''` with a replacement file or `uploadEdits[crop]` query).
2. Send `PATCH /api/media/1` with a new file (or `uploadEdits[crop]`).
3. **Observed**:
   - The request returns `400` and the DB row still points to the old filename;
   - However, the old original and derived sizes were already deleted by `deleteAssociatedFiles` / `createImageSizes` (or overwritten in place on crop), and the new replacement files written by `uploadFiles` are left orphaned on disk;
   - Subsequent `GET /api/media/file/<old-filename>` fails with HTTP `500` (`File ... is missing on the disk`).

### Case B: `updateByID` / `create` fails in DB write, `afterChange`, or `commitTransaction`

1. Install a database `BEFORE UPDATE` / `BEFORE INSERT` trigger (or fail in `afterChange` or `commitTransaction`).
2. Upload a new file via `POST /api/media` or replace/crop `PATCH /api/media/1`.
3. **Observed**:
   - For `create`: newly uploaded files remain as orphans on disk even though no DB record was created.
   - For `updateByID`: old files are already deleted/overwritten and new files remain as orphans while the DB still references the old filename.

### Case C: `deleteByID` fails in DB write or `commitTransaction`

1. Install a `BEFORE DELETE` trigger (or foreign-key constraint / failing `commitTransaction`) on `media`.
2. Send `DELETE /api/media/1`.
3. **Observed**:
   - Delete fails with `500` and the DB row still exists, but `deleteAssociatedFiles` already unlinked all files on disk.

## Expected Behavior

- **Zero destructive mutations before commit**: Existing files (originals and derived sizes) are never unlinked or overwritten until after all validation, hooks, DB writes, and `commitTransaction` succeed.
- **Immutable filenames on crop/reprocess**: Local crop / focal-point reprocessing generates a new unique filename via `getSafeFileName` rather than forcing `overwriteExistingFiles = true`.
- **Atomic writes**: New files are written to a sibling temporary path and renamed atomically (`fs.rename`).
- **Deterministic cleanup on failure**: If `uploadFiles` fails mid-batch, or if DB persistence / `afterChange` / `commitTransaction` fails (via REST, Local API, or bulk operations), all newly created files from that operation are unlinked in `catch`, leaving zero orphan files and zero byte changes to previously committed files.

## Proposed Upstream Fix Direction

1. Remove the early `fs.unlink(imagePath)` in `createImageSizes`.
2. Stop forcing `overwriteExistingFiles = true` in `generateFileData` for local file reprocessing so `getSafeFileName` allocates a fresh non-colliding filename.
3. Make `saveBufferToFile` (and `sourcePath` copy in `uploadFiles`) write via sibling temp file + `fs.rename`, and clean up partial writes if `uploadFiles` rejects.
4. In `updateDocument` (`collections/operations/utilities/update.ts`), move `uploadFiles` after `beforeChange` (both collection and field validation, matching `createOperation`) and defer `deleteAssociatedFiles` into an operation/transaction-scoped file transaction handle.
5. In `create`, `updateByID`, `update`, `deleteByID`, and `delete`:
   - Flush deferred deletes only **after** `commitTransaction(req)` succeeds (skipping any path in the newly committed path set and logging unlink errors without turning a committed write into a 500);
   - Clean up newly created file paths in `catch` (and per-document `catch` in bulk `update`) after `killTransaction(req)`.
6. (Optional follow-up) Expose official `afterCommit` / `onRollback` operation lifecycle hooks so cloud storage adapters and custom upload handlers can participate in the same transactional semantics.
