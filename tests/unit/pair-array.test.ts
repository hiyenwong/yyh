import { describe, expect, it } from 'vitest'
import {
  changedArrayOther, collectSubmittedArrays, freshRowIndex,
  keepNewerArrayMain, keepNewerArrayShared, mergeKeptRows, planArrayOtherWrite, replaceArrayRows, rowId,
} from '../../src/fields/pair-array'
import { findScrollRow, adjustedRowScroll } from '../../src/components/admin/narrow-bar'

type Row = Record<string, unknown>

// The form's row: Chinese text, the English copy, and the two baselines the page opened with.
const formRow = (id: number | string | undefined, zh: string, en: string | undefined, openedZh: string, openedEn: string | undefined, url = 'https://x.example', openedUrl = url): Row => ({
  ...(id !== undefined ? { id } : {}),
  label: zh,
  _other_label: en,
  _orig_label: openedZh,
  _base_label: openedEn,
  url,
  _sbase_url: openedUrl,
})

const savedRow = (id: number | string, zh: string | null, en: string | null, url = 'https://x.example') => ({ id, label: { zh, en }, url })

describe('collectSubmittedArrays', () => {
  it('collects rows with pair copies and splits them by marker', () => {
    const [entry] = collectSubmittedArrays({ socialLinks: [formRow(1, '甲', 'A', '甲', 'A'), formRow('65a1'.padEnd(24, '0'), '乙', 'B', '乙', undefined)] })
    expect(entry.path).toBe('socialLinks')
    expect(entry.rows).toHaveLength(2)
    expect(entry.rows[0]).toMatchObject({ id: '1', other: { label: 'A' }, base: { label: 'A' }, orig: { label: '甲' }, main: { label: '甲' }, shared: { url: 'https://x.example' }, sharedBase: { url: 'https://x.example' } })
    // The id is the pairing key, whatever shape it came in.
    expect(entry.rows[1].id).toBe('65a1'.padEnd(24, '0'))
    expect(entry.rows[1].other).toEqual({ label: 'B' })
    expect(entry.rows[1].base).toEqual({})
  })

  it('sees a bare shared value (no _sbase_ baseline, as the real form sends) as shared', () => {
    // The social-links form has no _sbase_url input: url arrives plain. It must still ride the
    // other-language write, and a paired text with its _other_ copy must never be taken for shared.
    const row: Row = { id: '1', label: '甲', _other_label: 'A', _orig_label: '甲', _base_label: 'A', url: 'https://x.example' }
    const [entry] = collectSubmittedArrays({ socialLinks: [row] })
    expect(entry.rows[0].shared).toEqual({ url: 'https://x.example' })
    expect(entry.rows[0].sharedBase).toEqual({})
    expect('label' in entry.rows[0].shared).toBe(false)
  })

  it('finds arrays nested in groups, by path', () => {
    const [entry] = collectSubmittedArrays({ group: { socialLinks: [formRow(1, '甲', 'A', '甲', 'A')] } })
    expect(entry.path).toBe('group.socialLinks')
  })

  it('leaves arrays without pair copies alone', () => {
    expect(collectSubmittedArrays({ socialLinks: [{ label: '甲', url: 'u' }] })).toEqual([])
    expect(collectSubmittedArrays({ nothing: 'here' })).toEqual([])
  })
})

describe('rowId', () => {
  it('reads ids in every shape as the pairing key', () => {
    expect(rowId({ id: 7 })).toBe('7')
    expect(rowId({ id: '7' })).toBe('7')
    expect(rowId({ id: '65a1b2c3d4e5f60718293a4b' })).toBe('65a1b2c3d4e5f60718293a4b')
    expect(rowId({})).toBeUndefined()
    expect(rowId('nope')).toBeUndefined()
  })
})

describe('the main language kept per row', () => {
  it('keeps the saved Chinese of untouched rows, matched by id after a reorder', () => {
    // The page moved row 3 first and left every row's Chinese as it was opened.
    const saved = [savedRow(1, '甲', 'A'), savedRow(2, '乙', 'B'), savedRow(3, '丙', 'C')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(3, '丙', 'C', '丙', 'C'), formRow(1, '甲', 'A', '甲', 'A'), formRow(2, '乙', 'B', '乙', 'B')] })[0].rows
    const { kept, clashes } = keepNewerArrayMain('socialLinks', submitted, saved, 'zh')
    expect(clashes).toEqual([])
    // Position 0 is saved row 3: its saved Chinese stands (someone may have renamed it since).
    expect(kept[0]).toEqual({ label: '丙' })
    expect(kept[1]).toEqual({ label: '甲' })
    expect(kept[2]).toEqual({ label: '乙' })
  })

  it('a deleted row leaves no entry and causes no clash', () => {
    const saved = [savedRow(1, '甲', 'A'), savedRow(2, '乙', 'B')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(2, '乙', 'B', '乙', 'B')] })[0].rows
    const { kept, clashes } = keepNewerArrayMain('socialLinks', submitted, saved, 'zh')
    expect(clashes).toEqual([])
    expect(kept).toEqual({ 0: { label: '乙' } })
  })

  it('an added row is written as sent, with no clash to check', () => {
    const saved = [savedRow(1, '甲', 'A')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(1, '甲', 'A', '甲', 'A'), formRow('65a1'.padEnd(24, '0'), '新', 'New', '', undefined)] })[0].rows
    const { kept, clashes } = keepNewerArrayMain('socialLinks', submitted, saved, 'zh')
    expect(clashes).toEqual([])
    expect(kept).toEqual({ 0: { label: '甲' } })
  })

  it('a duplicated row keeps the copy as sent and never clashes with its source row', () => {
    const saved = [savedRow(1, '甲', 'A')]
    const copy = { ...formRow('65b2'.padEnd(24, '0'), '甲', 'A', '甲', 'A') }
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(1, '甲改', 'A', '甲', 'A'), copy] })[0].rows
    const { kept, clashes } = keepNewerArrayMain('socialLinks', submitted, saved, 'zh')
    // The source row changed on the page (甲改): saved 甲 still matches the original, no one else touched it.
    expect(clashes).toEqual([])
    expect(kept).toEqual({})
  })

  it('refuses a row the page and someone else both changed, wherever the row now sits', () => {
    const saved = [savedRow(1, '被别人改', 'A'), savedRow(2, '乙', 'B')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(2, '乙', 'B', '乙', 'B'), formRow(1, '我改的', 'A', '甲', 'A')] })[0].rows
    const { clashes } = keepNewerArrayMain('socialLinks', submitted, saved, 'zh')
    expect(clashes).toEqual(['socialLinks.1.label'])
  })

  it('merges kept values into the submitted array without touching other keys', () => {
    const merged = mergeKeptRows({ socialLinks: [{ id: 1, label: '旧', url: 'u', _other_label: 'A' }] }, 'socialLinks', { 0: { label: '新' } })
    expect(merged.socialLinks).toEqual([{ id: 1, label: '新', url: 'u', _other_label: 'A' }])
  })
})

describe('the shared values kept per row', () => {
  it('keeps the saved url of untouched rows after a move', () => {
    const saved = [savedRow(1, '甲', 'A', 'https://a'), savedRow(2, '乙', 'B', 'https://b')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(2, '乙', 'B', '乙', 'B', 'https://b'), formRow(1, '甲', 'A', '甲', 'A', 'https://a')] })[0].rows
    const { kept, clashes } = keepNewerArrayShared('socialLinks', submitted, saved)
    expect(clashes).toEqual([])
    expect(kept).toEqual({ 0: { url: 'https://b' }, 1: { url: 'https://a' } })
  })

  it('refuses when the page and someone else both changed one row’s url', () => {
    const saved = [savedRow(1, '甲', 'A', 'https://other')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(1, '甲', 'A', '甲', 'A', 'https://mine', 'https://a')] })[0].rows
    const { kept, clashes } = keepNewerArrayShared('socialLinks', submitted, saved)
    expect(clashes).toEqual(['socialLinks.0.url'])
    expect(kept).toEqual({})
  })
})

describe('the other language checked per row', () => {
  it('flags an English text the page changed which someone else changed too', () => {
    const saved = [savedRow(1, '甲', 'Someone Else')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(1, '甲', 'Mine', '甲', 'A')] })[0].rows
    expect(changedArrayOther('socialLinks', submitted, saved, 'en')).toEqual(['socialLinks.0.label'])
  })

  it('does not flag an English text left as it was, nor one only the page changed', () => {
    const saved = [savedRow(1, '甲', 'Someone Else'), savedRow(2, '乙', 'B')]
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(1, '甲', 'A', '甲', 'A'), formRow(2, '乙', 'Mine', '乙', 'B')] })[0].rows
    expect(changedArrayOther('socialLinks', submitted, saved, 'en')).toEqual([])
  })

  it('leaves a copy without its baseline alone, like the scalar texts (an API writer path)', () => {
    // A script that sends only _other_label carries no baseline: nothing to be newer than, so no
    // clash even though the saved text differs from what the script sends.
    const saved = [savedRow(1, '甲', 'Someone Else')]
    const submitted = collectSubmittedArrays({ socialLinks: [{ id: 1, label: '甲', _other_label: 'Mine', _orig_label: '甲', url: 'u' }] })[0].rows
    expect(changedArrayOther('socialLinks', submitted, saved, 'en')).toEqual([])
  })

  it('never flags a row this save creates, even when its English is renamed (the QA duplicate sequence)', () => {
    // Duplicating a saved link copies its baseline; renaming only the copy in the same save has
    // no saved copy to clash with, so it must not 409.
    const saved = [savedRow(1, '微博', 'Weibo')]
    const submitted = collectSubmittedArrays({
      socialLinks: [formRow(1, '微博', 'Weibo', '微博', 'Weibo'), formRow('65b1c2d3e4f5061728394a5b6', '微博', 'Weibo Copy', '微博', 'Weibo')],
    })[0].rows
    expect(changedArrayOther('socialLinks', submitted, saved, 'en')).toEqual([])
  })
})

describe('the other-language write planned per row', () => {
  const collected = (rows: Row[]) => collectSubmittedArrays({ socialLinks: rows })

  it('writes the English of each row next to its own id, after a reorder of the Chinese page', () => {
    const submitted = collected([formRow(2, '乙', 'B2', '乙', 'B'), formRow(1, '甲', 'A', '甲', 'A')])
    const doc = { socialLinks: [savedRow(1, '甲', 'A'), savedRow(2, '乙', 'B')] }
    const plan = planArrayOtherWrite('socialLinks', submitted, doc, [savedRow(1, '甲', 'A'), savedRow(2, '乙', 'B')], 'en')!
    expect(plan.rows).toEqual([{ id: 1, label: 'A', url: 'https://x.example' }, { id: 2, label: 'B2', url: 'https://x.example' }])
    expect(plan.changedPaths).toEqual(['socialLinks.1.label'])
  })

  it('adds a new row’s English beside the row the save created for it', () => {
    const tempId = '65a1'.padEnd(24, '0')
    const submitted = collected([formRow(1, '甲', 'A', '甲', 'A'), formRow(tempId, '新', 'New', '', undefined)])
    const doc = { socialLinks: [savedRow(1, '甲', 'A'), savedRow(tempId, '新', null)] }
    const plan = planArrayOtherWrite('socialLinks', submitted, doc, [savedRow(1, '甲', 'A')], 'en')!
    expect(plan.rows).toEqual([{ id: 1, label: 'A', url: 'https://x.example' }, { id: tempId, label: 'New', url: 'https://x.example' }])
  })

  it('deleting a row drops it from the write; duplicating copies the English of the source row', () => {
    const tempId = '65c3'.padEnd(24, '0')
    const submitted = collected([formRow(3, '丙', 'C', '丙', 'C'), formRow(tempId, '丙', 'C', '丙', 'C')])
    const doc = { socialLinks: [savedRow(3, '丙', 'C'), savedRow(tempId, '丙', null)] }
    const plan = planArrayOtherWrite('socialLinks', submitted, doc, [savedRow(1, '甲', 'A'), savedRow(3, '丙', 'C')], 'en')!
    expect(plan.rows).toEqual([{ id: 3, label: 'C', url: 'https://x.example' }, { id: tempId, label: 'C', url: 'https://x.example' }])
  })

  it('keeps the saved English of a row the page did not change, and writes a cleared copy as blank', () => {
    const untouched = formRow(1, '甲', 'A', '甲', 'A')
    const cleared = formRow(2, '乙', '', '乙', 'B')
    const submitted = collected([untouched, cleared])
    const saved = [savedRow(1, '甲', 'A'), savedRow(2, '乙', 'B')]
    const doc = { socialLinks: saved }
    const plan = planArrayOtherWrite('socialLinks', submitted, doc, saved, 'en')!
    expect(plan.rows).toEqual([{ id: 1, label: 'A', url: 'https://x.example' }, { id: 2, label: '', url: 'https://x.example' }])
    expect(plan.changedPaths).toEqual(['socialLinks.1.label'])
    expect(plan.changedRows).toEqual([{ rowId: '2', name: 'label', value: '' }])
  })

  it('a blank new row writes a blank and is not a change', () => {
    const tempId = '65d4'.padEnd(24, '0')
    const submitted = collected([formRow(tempId, '', '', '', undefined)])
    const doc = { socialLinks: [savedRow(tempId, '', null)] }
    const plan = planArrayOtherWrite('socialLinks', submitted, doc, [], 'en')!
    expect(plan.rows).toEqual([{ id: tempId, label: null, url: 'https://x.example' }])
    expect(plan.changedPaths).toEqual([])
  })

  it('writes a copy that has no baseline instead of dropping it (the API-writer path)', () => {
    // No _base_label on the row: the planner compares against the saved text and writes the
    // submitted copy. A baseline-less write is an intentional replacement, never a silent skip.
    const submitted = collected([{ id: 1, label: '甲', _other_label: 'Mine', _orig_label: '甲', url: 'https://x.example' }])
    const saved = [savedRow(1, '甲', 'Someone Else')]
    const doc = { socialLinks: saved }
    const plan = planArrayOtherWrite('socialLinks', submitted, doc, saved, 'en')!
    expect(plan.rows).toEqual([{ id: 1, label: 'Mine', url: 'https://x.example' }])
    expect(plan.changedPaths).toEqual(['socialLinks.0.label'])
    expect(plan.changedRows).toEqual([{ rowId: '1', name: 'label', value: 'Mine' }])
  })

  it('returns nothing for an array the form did not send', () => {
    expect(planArrayOtherWrite('socialLinks', [], { socialLinks: [] }, [], 'en')).toBeUndefined()
  })
})

describe('row helpers', () => {
  it('places fresh doc rows in the order the form sent them', () => {
    const submitted = collectSubmittedArrays({ socialLinks: [formRow(9, '甲', 'A', '甲', 'A'), formRow('e'.padEnd(24, '0'), '一', '1', '', undefined), formRow('f'.padEnd(24, '0'), '二', '2', '', undefined)] })[0].rows
    const docRows = [savedRow(9, '甲', 'A'), savedRow(10, '一', null), savedRow(11, '二', null)]
    expect(freshRowIndex(submitted, docRows, docRows[1])).toBe(0)
    expect(freshRowIndex(submitted, docRows, docRows[2])).toBe(1)
  })

  it('replaces an array without touching the rest of the data', () => {
    const replaced = replaceArrayRows({ socialLinks: [1], other: 'kept' }, 'socialLinks', [2])
    expect(replaced).toEqual({ socialLinks: [2], other: 'kept' })
  })
})

describe('the narrow-screen row scroll', () => {
  it('finds the row Payload’s fixed-offset scroll was aimed at', () => {
    const entries = [
      { id: 'scroll-x-row-0', top: 640 },
      { id: 'scroll-x-row-1', top: 740 }, // 740 = 640 + 100: this is the target of scrollBy({top: 640})
      { id: 'not-a-row', top: 740 },
    ]
    expect(findScrollRow(entries, 640)).toBe('scroll-x-row-1')
    expect(findScrollRow(entries, 500)).toBeNull()
  })

  it('adjusts the offset to the measured sticky height, keeping the rest of the scroll', () => {
    expect(adjustedRowScroll({ top: 640, behavior: 'smooth' }, 117, 740)).toEqual({ top: 623, behavior: 'smooth' })
    expect(adjustedRowScroll({ top: 640 }, 100, 740)).toBeNull()
    expect(adjustedRowScroll({ top: 640, left: 3 }, 117, 740)).toBeNull()
    expect(adjustedRowScroll({}, 117, 740)).toBeNull()
    expect(findScrollRow([{ id: 'scroll-a-row-2', top: 201 }], 101)).toBe('scroll-a-row-2')
  })

  it('the scroll helpers are exported for tests', () => {
    expect(typeof findScrollRow).toBe('function')
    expect(typeof adjustedRowScroll).toBe('function')
  })
})
