import { describe, expect, it } from 'vitest'
import type { Field } from 'payload'
import { BiographyEvents } from '../../src/collections/BiographyEvents'

// HIY-65（后台反馈 A20–A24）的集合配置：列表年份/类型/正文/状态；表单日期 → 类型 → 正文；
// 标题、摘要、图片与排序退役（不再编辑，数据保留，零 admin.hidden）。
function findField(fields: Field[], name: string): Field | undefined {
  for (const field of fields) {
    if ('name' in field && field.name === name) return field
    if ('fields' in field && field.fields) {
      const found = findField(field.fields, name)
      if (found) return found
    }
    if (field.type === 'tabs') {
      for (const tab of field.tabs) {
        const found = findField(tab.fields, name)
        if (found) return found
      }
    }
  }
  return undefined
}

describe('biography events collection (HIY-65)', () => {
  it('lists year, type, body, and status, and calls the record by its year', () => {
    expect(BiographyEvents.admin?.useAsTitle).toBe('year')
    expect(BiographyEvents.admin?.defaultColumns).toEqual(['year', 'type', 'bodyPreview', 'bodyPreviewEn', '_status'])
  })

  it('searches the date and the body text of both languages, not the retired title', () => {
    expect(BiographyEvents.admin?.listSearchableFields).toEqual(['dateValue', 'searchText', 'searchText.en'])
  })

  it('has no address code of its own: setSlug already fills the address', () => {
    expect(BiographyEvents.hooks?.beforeValidate?.map(({ name }) => name)).not.toContain('fillBiographySlug')
  })

  it('has the date group, the type select, and the merged body — no title input, and image and sort order kept as retired fields', () => {
    for (const name of ['dateValue', 'datePrecision', 'year', 'type', 'body', 'summary', 'bodyBackup', 'bodyPreview', 'bodyPreviewEn', 'title', 'image', 'sortOrder', 'searchText']) {
      expect(findField(BiographyEvents.fields, name), name).toBeDefined()
    }
    for (const name of ['_other_title', '_other_summary', '_other_searchText']) {
      expect(findField(BiographyEvents.fields, name), name).toBeUndefined()
    }
  })

  it('types the record brief or biography, biography by default', () => {
    const type = findField(BiographyEvents.fields, 'type')
    expect(type).toMatchObject({ type: 'select', required: true, defaultValue: 'biography' })
    expect((type as { options: { value: string }[] }).options.map(({ value }) => value)).toEqual(['brief', 'biography'])
  })

  it('retires title, summary, image and sort order without hiding them (NoField, not admin.hidden)', () => {
    // DC-003：退休的内容字段用 NoField 组件（不用 admin.hidden，避免被双语发布处理跳过而泄露草稿）。
    // （集合自身的发布机器字段 publishedOnce 与各 _ 前缀的并排虚拟字段沿用既有 admin.hidden 惯例，不在此列。）
    for (const name of ['title', 'summary', 'bodyBackup']) {
      const field = findField(BiographyEvents.fields, name)
      expect(String(field?.admin?.components?.Field)).toContain('/NoField#NoField')
      expect(field?.admin && 'hidden' in field.admin ? field.admin.hidden : undefined).not.toBe(true)
    }
    // 图片退役后仍可从事件上移除（RetiredImage），排序没有任何入口。
    expect(String(findField(BiographyEvents.fields, 'image')?.admin?.components?.Field)).toContain('/RetiredImage#RetiredImage')
    expect(String(findField(BiographyEvents.fields, 'sortOrder')?.admin?.components?.Field)).toContain('/NoField#NoField')
    for (const name of ['type', 'body', 'dateValue', 'datePrecision', 'year']) {
      const field = findField(BiographyEvents.fields, name)
      expect(field?.admin && 'hidden' in field.admin ? field.admin.hidden : undefined).not.toBe(true)
    }
    const title = findField(BiographyEvents.fields, 'title')
    expect(title && 'required' in title ? title.required : undefined).toBeFalsy()
    expect(findField(BiographyEvents.fields, 'body')).toMatchObject({ type: 'richText', localized: true, required: true })
  })
})
