import type { Field, GlobalConfig } from 'payload'
import { email as validateEmail, text as validateText, textarea as validateTextarea, upload as validateUpload } from 'payload/shared'
import { guardManagedOperations, manageAccess } from '../access/collections'
import { protectLockedHomeItems } from './home-locks'
import { homeWorkLabels, publishedEntries, publishedQuotes, validateFeaturedArtwork, validateHomeList, validateHomeWorks, worksInGroup } from '../fields/home'
import { readPublished } from '../fields/publishing'
import { retiredAdmin } from '../fields/retired'
import { adminLabel } from '../i18n/admin'
import { blockDirectRestore, keepHomePublished, restoreHomeAsDraft } from './home-versions'
import { homeLimits, homeWorkFields, homeWorkGroups, type HomeListField, type HomeWorkGroup } from '../lib/content/home'
import { homePreviewLink } from '../lib/content/preview'
import { checkPairedLanguage, languagePairs, refusePairedPublication, rememberPair, savePairedLanguage } from '../fields/language-pair'
import { publishOneLanguage } from '../lib/payload/publish-one-language'
import { discardGlobalDraft } from '../lib/payload/discard-draft'
import { releaseLockOnError, releaseLockOnValidationFailure } from '../lib/payload/serialized-write'

type HomeSection = 'hero' | 'works' | 'exhibitions' | 'literature' | 'studio'

function section(name: HomeSection): Field {
  return {
    name: `${name}Section`, type: 'ui',
    admin: { components: { Field: { path: '/components/admin/HomeSection#HomeSection', clientProps: { section: name } } } },
  }
}

function listAdmin(field: HomeListField, collection: 'artworks' | 'exhibitions' | 'quotes') {
  return {
    appearance: 'drawer' as const, isSortable: true,
    components: { afterInput: [{ path: '/components/admin/HomeSelection#HomeSelection', clientProps: { collection, limit: homeLimits[field] } }] },
  }
}

function works(group: HomeWorkGroup): Field {
  const name = homeWorkFields[group]
  return {
    name, label: homeWorkLabels[group], type: 'relationship', relationTo: 'artworks', hasMany: true,
    filterOptions: worksInGroup(group), validate: releaseLockOnValidationFailure(validateHomeWorks(group)), admin: listAdmin(name, 'artworks'),
  }
}

const oneLanguage = publishOneLanguage({ global: 'homePage' })

export const HomePage: GlobalConfig = {
  slug: 'homePage',
  label: adminLabel('Home Page', '首页设置'),
  access: { read: readPublished('homePage'), readVersions: manageAccess('homePage'), update: manageAccess('homePage') },
  versions: { drafts: { validate: true }, max: 50 },
  hooks: {
    beforeOperation: [guardManagedOperations('homePage'), blockDirectRestore, rememberPair, oneLanguage.beforeOperation],
    beforeValidate: [releaseLockOnError(protectLockedHomeItems)],
    beforeChange: [
      releaseLockOnError(refusePairedPublication('shared-status')),
      releaseLockOnError(checkPairedLanguage('shared-status')),
      releaseLockOnError(keepHomePublished),
    ],
    // Globals have no afterError hook: guardManagedOperations rejects before acquiring the write lock,
    // beforeValidate/beforeChange/field validators/savePairedLanguage release immediately on error, and afterChange/watchdog backstop the rest.
    afterChange: [oneLanguage.afterChange, releaseLockOnError(savePairedLanguage('shared-status')), oneLanguage.releaseLock],
  },
  endpoints: [restoreHomeAsDraft, discardGlobalDraft('homePage')],
  admin: {
    components: { elements: {
      // The default button wipes rich-text edits made while the save flies (HIY-81); this one merges like autosave.
      SaveDraftButton: '/components/admin/SaveDraftKeepingChanges#SaveDraftKeepingChanges',
      PublishButton: '/components/admin/PublishMenu#PublishMenu', UnpublishButton: '/components/admin/NoUnpublish#NoUnpublish', beforeDocumentControls: ['/components/admin/PermissionNotice#PermissionNotice', '/components/admin/LanguagePair#LanguagePair', '/components/admin/NarrowPreview#NarrowPreview'], Status: '/components/admin/RevertToPublished#RevertToPublished',
    } },
    preview: (_, { locale, req }) => homePreviewLink(locale, req),
    livePreview: {
      url: ({ locale, req }) => homePreviewLink(locale.code, req),
      openByDefault: true,
      breakpoints: [
        // HomeSection scales this one to fit the preview column.
        { name: 'desktop', label: '桌面 / Desktop', width: '100%', height: '100%' },
        { name: 'mobile', label: '手机 / Mobile', width: 390, height: 844 },
      ],
    },
  },
  fields: languagePairs([{
    name: 'portraitNotice', type: 'ui',
    admin: { components: { Field: '/components/admin/PortraitNotice#PortraitNotice' } },
  }, {
    type: 'tabs',
    tabs: [
      {
        label: adminLabel('Opening', '首屏'),
        fields: [
          section('hero'),
          {
            name: 'featuredArtwork', label: adminLabel('Featured Artwork', '首屏代表作'), type: 'relationship', relationTo: 'artworks',
            filterOptions: publishedEntries, validate: releaseLockOnValidationFailure(validateFeaturedArtwork),
            admin: { appearance: 'drawer', components: { afterInput: [{ path: '/components/admin/HomeSelection#HomeSelection', clientProps: { collection: 'artworks', limit: 1 } }] }, description: adminLabel(
              'One artwork. It may also appear in the works section. If none is selected, the first published artwork is shown.',
              '选 1 件，也可以同时出现在作品区。不选时，自动显示第一件已发布的作品。',
            ) },
          },
          { name: 'briefYear', label: adminLabel('Brief year', '简介年份'), type: 'text', validate: releaseLockOnValidationFailure(validateText) },
          {
            name: 'introduction', label: adminLabel('Introduction', '简介'), type: 'textarea', localized: true,
            validate: releaseLockOnValidationFailure(validateTextarea),
            admin: { description: adminLabel('Also shown at the top of the timeline page.', '这段简介也会显示在年表页顶部。') },
          },
        ],
      },
      {
        label: adminLabel('Works', '作品'),
        description: adminLabel(
          'Choose works for each group and drag to order them. If all four groups are empty, published works are shown automatically.',
          '分组选择作品，拖动可调整顺序。四组都不选时，前台自动显示已发布的作品。',
        ),
        fields: [
          section('works'),
          ...homeWorkGroups.map(works),
          {
            name: 'featuredPortrait', label: adminLabel('Featured Portrait', '肖像'), type: 'upload', relationTo: 'media',
            // Retired (HIY-66 A25): the portrait is now the 5th published figure work. The stored value is kept for one release.
            validate: releaseLockOnValidationFailure(validateUpload), admin: retiredAdmin,
          },
        ],
      },
      {
        label: adminLabel('Exhibitions', '展览'),
        description: adminLabel(
          'If nothing is selected, published exhibitions are shown automatically. A single exhibition with at least three images fills the whole section with its images. The page picks which image each place uses.',
          '不选时，前台自动显示已发布的展览。只选 1 个且图片不少于 3 张时，会用它的图片铺满展览区。每个位置用哪张图由前台决定。',
        ),
        fields: [
          section('exhibitions'),
          {
            name: 'featuredExhibitions', label: adminLabel('Featured Exhibitions', '精选展览'), type: 'relationship', relationTo: 'exhibitions', hasMany: true,
            filterOptions: publishedEntries, validate: releaseLockOnValidationFailure(validateHomeList('featuredExhibitions', 'exhibitions')),
            admin: listAdmin('featuredExhibitions', 'exhibitions'),
          },
        ],
      },
      {
        label: adminLabel('Literature', '文献'),
        description: adminLabel(
          'With exactly two quotes, both repeat to fill the section. The first two quotes also appear in the works section. Each quote is shown only in the languages it is written in.',
          '只有 2 条时，两条会重复出现，铺满文献区。前两条还会出现在作品区。金句填了哪种语言，就只在哪种语言的首页显示。',
        ),
        fields: [
          section('literature'),
          {
            name: 'quotes', label: adminLabel('Quotes', '金句'), type: 'relationship', relationTo: 'quotes', hasMany: true,
            filterOptions: publishedQuotes, validate: releaseLockOnValidationFailure(validateHomeList('quotes', 'quotes')), admin: listAdmin('quotes', 'quotes'),
          },
        ],
      },
      {
        label: adminLabel('Studio', '工作室'),
        fields: [
          section('studio'),
          {
            name: 'studioLogo', label: adminLabel('Studio Logo', '工作室标志'), type: 'upload', relationTo: 'media',
            validate: releaseLockOnValidationFailure(validateUpload),
            admin: { description: adminLabel('The studio section is hidden without a logo.', '没有标志时，前台不显示工作室区。') },
          },
          {
            name: 'studioEmail', label: adminLabel('Studio Email', '工作室邮箱'), type: 'email',
            validate: releaseLockOnValidationFailure(validateEmail),
            admin: { description: adminLabel('Shown as the Email link in the homepage Studio section. Hidden when blank.', '用于首页工作室区的 Email 链接，留空时隐藏。') },
          },
          {
            name: 'studioWechatId', label: adminLabel('Studio WeChat ID', '工作室微信号'), type: 'text',
            validate: releaseLockOnValidationFailure(validateText),
            admin: { description: adminLabel('Shown in the WeChat popup on the homepage Studio section. WeChat is hidden when both ID and QR code are blank.', '用于首页工作室区 WeChat 弹层展示。微信号和二维码均留空时隐藏 WeChat 入口。') },
          },
          {
            name: 'studioWechatQr', label: adminLabel('Studio WeChat QR Code', '工作室微信二维码'), type: 'upload', relationTo: 'media',
            validate: releaseLockOnValidationFailure(validateUpload),
            admin: { description: adminLabel('Optional QR code image shown in the WeChat popup on the homepage.', '可选，用于首页 WeChat 弹层展示二维码图片。') },
          },
        ],
      },
    ],
  }], { trackShared: true }),
}
