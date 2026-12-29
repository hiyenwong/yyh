import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArchiveImage } from '../../src/lib/content/types'
import {
  IMPORT_COPYRIGHT, IMPORT_CREDIT, importImageWithOps, recoverUnverifiedImages, type MediaOps,
} from '../../scripts/lib/import-local-design'
import { IntentLog, type ImportFailure } from '../../scripts/lib/import-intents'

const en: ArchiveImage = { url: '/media/circle', alt: 'Circle en', width: 100, height: 100 }
const zh: ArchiveImage = { url: '/media/circle', alt: '圆 zh', width: 100, height: 100 }
const filename = 'modao-local-circle.webp'

type Stored = { id: number; altEn: string; altZh: string | null; credit?: string; copyright?: string }

type FakeOptions = { failCreate?: boolean; failFirstUpdate?: boolean; silentUpdate?: boolean }

function fakeOps(store: Map<string, Stored>, opts: FakeOptions = {}) {
  let nextId = 1
  const calls = { create: 0, update: 0 }
  const find = (id: number) => [...store.values()].find((doc) => doc.id === id)
  const ops: MediaOps = {
    findExisting: async (name) => {
      const doc = store.get(name)
      return doc && { id: doc.id, credit: doc.credit, copyright: doc.copyright }
    },
    create: async (input) => {
      calls.create += 1
      if (opts.failCreate) throw new Error('create failed')
      const doc: Stored = {
        id: nextId++, altEn: input.data.alt, altZh: null,
        credit: input.data.credit, copyright: input.data.copyright,
      }
      store.set(input.file.name, doc)
      return { id: doc.id }
    },
    update: async (id, data) => {
      calls.update += 1
      if (opts.failFirstUpdate && calls.update === 1) throw new Error('update failed')
      const doc = find(id)
      if (doc && !opts.silentUpdate) doc.altZh = data.alt
    },
    readAlt: async (id) => find(id)?.altZh ?? null,
  }
  return { ops, calls }
}

describe('importImageWithOps 幂等导入（HIY-70 B3）', () => {
  let root: string
  let intents: IntentLog
  let failures: ImportFailure[]
  let onFailure: (failure: ImportFailure) => void
  let store: Map<string, Stored>

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yyh-import-test-'))
    intents = new IntentLog(join(root, 'intents.jsonl'))
    failures = []
    onFailure = (failure) => failures.push(failure)
    store = new Map()
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('新素材走完整状态机到 verified，zh alt 落库', async () => {
    const { ops } = fakeOps(store)
    const id = await importImageWithOps(ops, intents, en, zh, onFailure)
    expect(id).toBe(1)
    expect(store.get(filename)?.altZh).toBe('圆 zh')
    expect(intents.lastStage(filename)).toBe('verified')
    expect(failures).toEqual([])
  })

  it('第二写失败：媒体保留、记录 filename+阶段，重跑补齐且不重复建条目', async () => {
    const first = fakeOps(store, { failFirstUpdate: true })
    await expect(importImageWithOps(first.ops, intents, en, zh, onFailure)).rejects.toThrow('update failed')
    expect(store.get(filename)?.altZh).toBeNull()
    expect(failures).toEqual([{ filename, stage: 'created', message: 'update failed' }])
    expect(intents.lastStage(filename)).toBe('created')

    const second = fakeOps(store)
    const id = await importImageWithOps(second.ops, intents, en, zh, onFailure)
    expect(id).toBe(store.get(filename)?.id)
    expect(second.calls.create).toBe(0)
    expect(store.get(filename)?.altZh).toBe('圆 zh')
    expect(intents.lastStage(filename)).toBe('verified')
  })

  it('同名冲突（无归属标记）拒绝补写、不触碰人工文件', async () => {
    store.set(filename, { id: 9, altEn: 'manual', altZh: null, credit: 'Someone', copyright: 'Else' })
    const { ops, calls } = fakeOps(store)
    await expect(importImageWithOps(ops, intents, en, zh, onFailure)).rejects.toThrow('filename conflict')
    expect(calls.update).toBe(0)
    expect(store.get(filename)?.altZh).toBeNull()
    expect(failures[0]?.stage).toBe('ownership')
  })

  it('归属标记部分命中（歧义）拒绝并报人工', async () => {
    store.set(filename, { id: 9, altEn: 'manual', altZh: null, credit: IMPORT_CREDIT, copyright: 'Else' })
    const { ops, calls } = fakeOps(store)
    await expect(importImageWithOps(ops, intents, en, zh, onFailure)).rejects.toThrow('ambiguous ownership')
    expect(calls.update).toBe(0)
  })

  it('已有非空 zh alt 的归属素材：保留不覆盖，意图终结 verified', async () => {
    store.set(filename, { id: 7, altEn: 'en', altZh: '人工翻译', credit: IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    const { ops, calls } = fakeOps(store)
    const id = await importImageWithOps(ops, intents, en, zh, onFailure)
    expect(id).toBe(7)
    expect(calls.update).toBe(0)
    expect(store.get(filename)?.altZh).toBe('人工翻译')
    expect(intents.lastStage(filename)).toBe('verified')
  })

  it('create 响应前崩溃（模拟）：意图停在 pending-create，重跑幂等重建', async () => {
    const first = fakeOps(store, { failCreate: true })
    await expect(importImageWithOps(first.ops, intents, en, zh, onFailure)).rejects.toThrow('create failed')
    expect(intents.lastStage(filename)).toBe('pending-create')
    expect(failures).toEqual([{ filename, stage: 'pending-create', message: 'create failed' }])
    expect(store.size).toBe(0)

    const second = fakeOps(store)
    await expect(importImageWithOps(second.ops, intents, en, zh, onFailure)).resolves.toBe(1)
    expect(intents.lastStage(filename)).toBe('verified')
  })

  it('读回核验失败（update 静默未落库）：stage=zh-written 报错', async () => {
    const { ops } = fakeOps(store, { silentUpdate: true })
    await expect(importImageWithOps(ops, intents, en, zh, onFailure)).rejects.toThrow('read-back empty')
    expect(failures[0]?.stage).toBe('zh-written')
    expect(intents.lastStage(filename)).toBe('zh-written')
  })

  it('失败不传播成功 ID：调用方拿不到 id，异常上抛', async () => {
    const { ops } = fakeOps(store, { failFirstUpdate: true })
    let caught: unknown
    try {
      await importImageWithOps(ops, intents, en, zh, onFailure)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeTruthy()
    expect(failures).toHaveLength(1)
  })
})

describe('recoverUnverifiedImages 重启恢复（HIY-70 B3）', () => {
  let root: string
  let intents: IntentLog
  let failures: ImportFailure[]
  let store: Map<string, Stored>

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'yyh-recover-test-'))
    intents = new IntentLog(join(root, 'intents.jsonl'))
    failures = []
    store = new Map()
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('未 verified 意图：缺失 alt 补齐、已有 alt 终结、库无记录留 pending、无归属报人工', async () => {
    const { ops } = fakeOps(store)
    // filled 场景：意图 created，归属素材、zh alt 缺失
    store.set(filename, { id: 1, altEn: 'en', altZh: null, credit: IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    intents.record(filename, 'created', 1)
    // verified 场景：意图 zh-written，但 alt 其实已写入
    store.set('modao-local-blue.webp', { id: 2, altEn: 'en', altZh: '已有', credit: IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    intents.record('modao-local-blue.webp', 'zh-written', 2)
    // left-pending 场景：意图 created 但库中无记录
    intents.record('modao-local-missing.webp', 'created', 3)
    // reported 场景：意图 created 但素材归属不明
    store.set('modao-local-foreign.webp', { id: 4, altEn: 'en', altZh: null })
    intents.record('modao-local-foreign.webp', 'created', 4)

    const results = await recoverUnverifiedImages(ops, intents, new Map([[filename, '圆 zh']]), (f) => failures.push(f))
    expect(results).toEqual([
      { filename, action: 'filled' },
      { filename: 'modao-local-blue.webp', action: 'verified' },
      { filename: 'modao-local-missing.webp', action: 'left-pending' },
      { filename: 'modao-local-foreign.webp', action: 'reported' },
    ])
    expect(store.get(filename)?.altZh).toBe('圆 zh')
    expect(intents.lastStage(filename)).toBe('verified')
    expect(intents.lastStage('modao-local-blue.webp')).toBe('verified')
    expect(failures).toHaveLength(1)
    expect(failures[0]?.filename).toBe('modao-local-foreign.webp')
  })
})
