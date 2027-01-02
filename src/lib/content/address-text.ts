import { adminLabel } from '../../i18n/admin'
import { allowsTermChange } from './slug'

// HIY-67: what the admin says about addresses, shared by the server's refusals and the forms.
// The wording follows the approved boards and DC-016.

export const addressLabel = adminLabel('Web address', '网址标识')
export const addressPlaceholder = adminLabel('Added on save', '保存时自动生成')

export const characterHint = adminLabel('Use lowercase letters, numbers and hyphens.', '请使用小写英文字母、数字和连字符。')

export const addressErrors = {
  invalid: characterHint,
  reserved: adminLabel('The page itself uses this address. Choose another one.', '这个网址标识是页面自身占用的，请换一个。'),
  taken: adminLabel('Another record already uses this address. Choose another one.', '这个网址标识已被另一条记录使用，请换一个。'),
  locked: adminLabel('The address cannot change after the first publication.', '内容发布过后，网址标识不能再修改。'),
  fixedGenre: adminLabel('The home page and the work filters use this genre, so its address cannot change.', '首页和作品筛选按这个题材取内容，网址标识不能修改。'),
}

export const fixedGenreText = {
  noticeBefore: adminLabel('The home page and the work filters use this genre. ', '首页和作品筛选按这个题材取内容。'),
  noticeStrong: adminLabel('Its kind and web address cannot change, and it cannot be deleted.', '分类类型和网址标识不能修改，词条不能删除。'),
  noticeAfter: adminLabel(' You can still edit the name.', '名称可以修改。'),
  kind: adminLabel('This is a fixed genre, so its kind cannot be changed.', '固定题材，分类类型不能修改。'),
  noDelete: adminLabel('The home page and the work filters use this genre, so it cannot be deleted.', '首页和作品筛选按这个题材取内容，不能删除。'),
  // Answers a change of kind and a deletion that reach the server anyway.
  refusal: adminLabel('The home page and the work filters use this genre, so it keeps its kind and cannot be deleted.', '首页和作品筛选按这个题材取内容，不能修改类型，也不能删除。'),
  badge: adminLabel('Fixed genre', '固定题材'),
  listNote: adminLabel(
    'Figures, Abstract and Landscapes are fixed genres used by the home page and the work filters. You can rename them, but not change their kind or address, or delete them.',
    '人物、抽象、风景是首页和作品筛选使用的固定题材：可以改名称，不能改分类类型和网址标识，也不能删除。',
  ),
}

// Whether a field error is one of the server's refusals above, in either language.
export function isAddressError(message: unknown): boolean {
  return Object.values(addressErrors).some(({ en, zh }) => message === en || message === zh)
}

export function isFixedGenre(kind: unknown, slug: unknown): boolean {
  return typeof kind === 'string' && typeof slug === 'string' && !allowsTermChange({ kind, slug }, 'delete')
}

export type Paragraph = { text: { en: string; zh: string }; isStrong?: boolean }
export type AddressState = {
  isNew: boolean
  isTerm: boolean
  isBiography: boolean
  isFixed: boolean
  isPublished: boolean
  // Whether this page cannot tell if the address may still change.
  isUnknown: boolean
  // The refusal shown on the field, in either language.
  error?: string
}

const shared = adminLabel('The last part of the web address. The Chinese and English pages share it.', '网址最后的那一段。中文页和英文页共用一个。')
const emptyIsFine = adminLabel('You can leave this empty. It is created when you save.', '可以不填，保存时会自动生成。')

function newRecord({ isTerm, isBiography }: AddressState): Paragraph[] {
  if (isTerm) return [
    { text: emptyIsFine, isStrong: true },
    { text: adminLabel('It comes from the English name, or from any English letters in the Chinese name. If neither has letters, it is the year the term was created and a number.', '优先用英文名称，其次用中文名称里的英文字母；都没有时用“创建年份-序号”。') },
  ]
  if (isBiography) return [
    { text: adminLabel('You can leave this empty. When you save, it is made from the event’s year and a number, such as 1986-1.', '可以不填，保存时按事件年份生成“年份-序号”，例如 1986-1。'), isStrong: true },
    { text: shared },
  ]
  return [
    { text: emptyIsFine, isStrong: true },
    { text: shared },
    { text: adminLabel('It comes from the English title, or from any English letters in the Chinese title. If neither has letters, it is the year of this entry’s date and a number, such as 2027-1. If that is taken, -2 or -3 is added.', '优先用英文标题，其次用中文标题里的英文字母；两处都没有英文字母时，用内容日期的“年份-序号”，例如 2027-1。如果已被占用，会在后面加 -2、-3。') },
    { text: adminLabel('With no English letters in either title and no date yet, you get a temporary web address. Add the date and save, then use the “Generate again” button that appears here to replace it.', '如果标题里没有英文字母，又还没填日期，会先给一个临时的网址标识。补上日期并保存后，可以点这里出现的“重新生成”换掉它。') },
  ]
}

function refused(state: AddressState): Paragraph[] | undefined {
  const { error, isNew } = state
  if (!error) return undefined
  const is = (message: { en: string; zh: string }) => error === message.en || error === message.zh
  if (is(addressErrors.taken)) return [
    { text: isNew
      ? adminLabel('The other entry may still be a draft. No number is added to a web address you type. Type a different one, or clear the field to have one created.', '占用它的内容可能还是草稿。手动填写的网址标识如果重复，系统不会自动加数字，请改成别的，或清空后由系统生成。')
      : adminLabel('The other entry may still be a draft. No number is added to a web address you type. Type a different one, or choose “Generate again”.', '占用它的内容可能还是草稿。手动填写的网址标识如果重复，系统不会自动加数字，请改成别的，或点“重新生成”。') },
    { text: characterHint },
  ]
  if (is(addressErrors.reserved)) return [
    { text: adminLabel('A biography event cannot use “content”. The web address jumps straight to this entry on the timeline and cannot change after the first publication.', '生平事件不能用“content”。网址标识用于在年表页直接定位到这一条，首次发布后就不能再改。') },
    { text: characterHint },
  ]
  return undefined
}

// The text under the address field.
export function addressHelp(state: AddressState): Paragraph[] {
  const { isNew, isTerm, isFixed, isPublished } = state
  if (isFixed) return [{ text: addressErrors.fixedGenre }]
  if (isPublished) return [
    { text: addressErrors.locked },
    { text: adminLabel('This stays true after unpublishing, so links already shared never point somewhere else.', '撤回后也一样，这样已经分享出去的链接不会指向别处。') },
    { text: shared },
  ]
  const refusal = refused(state)
  if (refusal) return refusal
  if (isNew) return newRecord(state)
  if (state.isUnknown) return [{ text: shared }]
  if (isTerm) return [
    { text: adminLabel('Changing the name does not change the web address. To make a new one from the current name, choose “Generate again”.', '改了名称，网址标识不会自动跟着变。要按现在的名称换一个，点“重新生成”。') },
    { text: characterHint },
  ]
  return [
    { text: adminLabel('Created for you.', '已自动生成。') },
    { text: adminLabel('You can change it until you first publish. Publishing either language fixes it for good.', '首次发布前可以改；任一语言发布后就固定了。'), isStrong: true },
    { text: adminLabel('Changing the title does not change the web address. To make a new one from the current title, choose “Generate again”.', '改了标题，网址标识不会自动跟着变。要按现在的标题换一个，点“重新生成”。') },
    { text: characterHint },
    { text: shared },
  ]
}

export const regenerateText = {
  button: adminLabel('Generate again', '重新生成'),
  savesDraft: adminLabel('Saves the draft now, including your current changes.', '点击后立即保存草稿（含当前修改）'),
  savesAtOnce: adminLabel('Saves now, including your current changes.', '点击后立即保存（含当前修改）'),
}
