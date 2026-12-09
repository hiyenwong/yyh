import type { CollectionConfig } from 'payload'
import { mediaReferences, protectReferences } from '../lib/content/references'
import { isAuthenticated } from '../access/isAuthenticated'
import { imageMimes, validateUpload } from '../lib/media/validate-upload'

export function mediaCollection(directory: string): CollectionConfig {
  return {
    slug: 'media',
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
          args.req.file = await validateUpload(args.req.file)
        }
        return args
      }],
    },
    fields: [
      { name: 'alt', type: 'text', localized: true, required: true },
      { name: 'caption', type: 'textarea', localized: true },
      { name: 'gallerySection', type: 'text', localized: true, admin: { description: 'Optional heading for this image in a publication gallery.' } },
      { name: 'credit', type: 'text', required: true },
      { name: 'copyright', type: 'text', required: true },
    ],
  }
}
