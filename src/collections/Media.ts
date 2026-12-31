import type { CollectionConfig } from 'payload'
import { adminLabel } from '../i18n/admin'
import { mediaReferencesEndpoint, protectMediaReferences } from '../lib/media/references'
import { manageAnyAccess } from '../access/collections'
import { isAdmin } from '../access/isAdmin'
import { guardEditorMedia } from '../lib/media/editor-access'
import { imageMimes, validateUpload } from '../lib/media/validate-upload'
import { checkPairedLanguage, languagePairs, refusePairedPublication, refusePairedSaveBeforeUpload, rememberPair, savePairedLanguage } from '../fields/language-pair'
import { refuseMediaSaveBeforeUpload } from '../lib/media/refuse-save-before-upload'
import { handleMissingMediaFile } from '../lib/media/missing-file-handler'
import { acquireMediaWriteLock } from '../lib/media/media-write-lock'
import { captureMediaRollbackSnapshot, recordCreatedMediaId } from '../lib/media/media-rollback'

export function mediaCollection(directory: string): CollectionConfig {
  return {
    slug: 'media',
    labels: { singular: adminLabel('Media', '媒体'), plural: adminLabel('Media', '媒体') },
    access: {
      read: () => true,
      create: manageAnyAccess,
      update: manageAnyAccess,
      delete: isAdmin,
    },
    upload: {
      staticDir: directory,
      mimeTypes: imageMimes,
      focalPoint: true,
      imageSizes: [
        { name: 'thumbnail', width: 480, withoutEnlargement: true },
        { name: 'card', width: 960, withoutEnlargement: true },
        { name: 'detail', width: 1920, withoutEnlargement: true },
      ],
      adminThumbnail: 'thumbnail',
      handlers: [handleMissingMediaFile],
    },
    endpoints: [mediaReferencesEndpoint],
    admin: { defaultColumns: ['filename', 'alt', '_other_alt', 'credit', 'updatedAt'], components: { beforeList: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/ListLanguage#ListLanguage'], edit: { beforeDocumentControls: ['/components/admin/MediaReferences#MediaReferences', '/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguagePair#LanguagePair', '/components/admin/SavedAtOnce#SavedAtOnce'], SaveButton: '/components/admin/SaveAtOnce#SaveAtOnce' } } },
    hooks: {
      beforeDelete: [protectMediaReferences],
      beforeChange: [refusePairedPublication('immediate'), checkPairedLanguage('immediate')],
      afterChange: [recordCreatedMediaId, savePairedLanguage('immediate')],
      // `guardEditorMedia` MUST stay strictly first so unauthorized editors are rejected with 403
      // before upload validation, per-id lock acquisition, or rollback snapshot reads.
      beforeOperation: [
        guardEditorMedia,
        rememberPair,
        async ({ args, operation }) => {
          if ((operation === 'create' || operation === 'update' || operation === 'updateByID') && args.req.file) {
            args.req.file = await validateUpload(args.req.file, args.req)
          }
          return args
        },
        acquireMediaWriteLock,
        refusePairedSaveBeforeUpload('immediate'),
        refuseMediaSaveBeforeUpload,
        captureMediaRollbackSnapshot,
      ],
    },
    fields: languagePairs([
      { name: 'alt', label: adminLabel('Alternative Text', '替代文字'), type: 'text', localized: true, required: true },
      { name: 'caption', label: adminLabel('Caption', '图片说明'), type: 'textarea', localized: true },
      { name: 'gallerySection', label: adminLabel('Gallery Section', '图册区块'), type: 'text', localized: true, admin: { description: adminLabel('Optional heading for this image in a publication gallery.', '可为这张图片指定出版物图册中的区块标题。') } },
      { name: 'credit', label: adminLabel('Credit', '署名'), type: 'text' },
      { name: 'copyright', label: adminLabel('Copyright', '版权'), type: 'text' },
    ]),
  }
}
