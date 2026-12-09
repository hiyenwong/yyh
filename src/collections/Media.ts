import type { CollectionConfig } from 'payload'
import { adminLabel } from '../i18n/admin'
import { mediaReferences, protectReferences } from '../lib/content/references'
import { isAuthenticated } from '../access/isAuthenticated'
import { imageMimes, validateUpload } from '../lib/media/validate-upload'

export function mediaCollection(directory: string): CollectionConfig {
  return {
    slug: 'media',
    labels: { singular: adminLabel('Media', '媒体'), plural: adminLabel('Media', '媒体') },
    access: {
      read: () => true,
      create: isAuthenticated,
      update: isAuthenticated,
      delete: isAuthenticated,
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
    },
    hooks: {
      beforeDelete: [protectReferences(mediaReferences)],
      beforeOperation: [async ({ args, operation }) => {
        if ((operation === 'create' || operation === 'update' || operation === 'updateByID') && args.req.file) {
          args.req.file = await validateUpload(args.req.file, args.req)
        }
        return args
      }],
    },
    fields: [
      { name: 'alt', label: adminLabel('Alternative Text', '替代文字'), type: 'text', localized: true, required: true },
      { name: 'caption', label: adminLabel('Caption', '图片说明'), type: 'textarea', localized: true },
      { name: 'gallerySection', label: adminLabel('Gallery Section', '图册区块'), type: 'text', localized: true, admin: { description: adminLabel('Optional heading for this image in a publication gallery.', '可为这张图片指定出版物图册中的区块标题。') } },
      { name: 'credit', label: adminLabel('Credit', '署名'), type: 'text', required: true },
      { name: 'copyright', label: adminLabel('Copyright', '版权'), type: 'text', required: true },
    ],
  }
}
