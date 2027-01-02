import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArchiveImage } from '../../src/lib/content/types'
import {
  IMPORT_COPYRIGHT, LEGACY_IMPORT_CREDIT, importImageWithOps, recoverUnverifiedImages, type MediaOps,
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
        // A credit the importer must no longer send would show up here.
        credit: (input.data as { credit?: string }).credit, copyright: input.data.copyright,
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
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ filename, stage: 'created', locale: 'zh', message: 'update failed' })
    expect(intents.lastStage(filename)).toBe('created')

    const second = fakeOps(store)
    const id = await importImageWithOps(second.ops, intents, en, zh, onFailure)
    expect(id).toBe(store.get(filename)?.id)
    expect(second.calls.create).toBe(0)
    expect(store.get(filename)?.altZh).toBe('圆 zh')
    expect(intents.lastStage(filename)).toBe('verified')
  })

  it('HIY-134：新素材不写 credit，归属靠前台不渲染的 copyright 标记', async () => {
    const { ops } = fakeOps(store)
    await importImageWithOps(ops, intents, en, zh, onFailure)
    expect(store.get(filename)?.credit).toBeUndefined()
    expect(store.get(filename)?.copyright).toBe(IMPORT_COPYRIGHT)
    expect([store.get(filename)?.altEn, store.get(filename)?.altZh]).toEqual(['Circle en', '圆 zh'])
  })

  it.each([
    ['新记录（无 credit）', undefined],
    ['清理后 credit 为空串', ''],
    ['历史记录（仍带占位 credit）', LEGACY_IMPORT_CREDIT],
  ])('HIY-134 重跑幂等：%s 复用、不重建、不改 credit', async (_case, credit) => {
    store.set(filename, { id: 7, altEn: 'en', altZh: '圆 zh', credit, copyright: IMPORT_COPYRIGHT })
    const { ops, calls } = fakeOps(store)
    await expect(importImageWithOps(ops, intents, en, zh, onFailure)).resolves.toBe(7)
    expect(calls).toEqual({ create: 0, update: 0 })
    expect(store.get(filename)?.credit).toBe(credit)
    expect(failures).toEqual([])
  })

  it('HIY-134：带导入 copyright 但有人工署名的素材按歧义拒绝', async () => {
    store.set(filename, { id: 9, altEn: 'manual', altZh: null, credit: 'Photographer', copyright: IMPORT_COPYRIGHT })
    const { ops, calls } = fakeOps(store)
    await expect(importImageWithOps(ops, intents, en, zh, onFailure)).rejects.toThrow('ambiguous ownership')
    expect(calls).toEqual({ create: 0, update: 0 })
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
    store.set(filename, { id: 9, altEn: 'manual', altZh: null, credit: LEGACY_IMPORT_CREDIT, copyright: 'Else' })
    const { ops, calls } = fakeOps(store)
    await expect(importImageWithOps(ops, intents, en, zh, onFailure)).rejects.toThrow('ambiguous ownership')
    expect(calls.update).toBe(0)
  })

  it('已有非空 zh alt 的归属素材：保留不覆盖，意图终结 verified', async () => {
    store.set(filename, { id: 7, altEn: 'en', altZh: '人工翻译', credit: LEGACY_IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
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
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ filename, stage: 'pending-create', message: 'create failed' })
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

  it('失败不传播成功 ID：调用方拿不到 id，异常上抛，缓存不被写入', async () => {
    const { ops } = fakeOps(store, { failFirstUpdate: true })
    const cache = new Map<string, number>()
    let caught: unknown
    try {
      // 模拟 saveImage 的传播路径：失败不得进入 mediaIds 缓存
      cache.set('circle', await importImageWithOps(ops, intents, en, zh, onFailure))
    } catch (error) {
      caught = error
    }
    expect(caught).toBeTruthy()
    expect(cache.size).toBe(0)
    expect(failures).toHaveLength(1)
  })

  it('间隙矩阵·pending→created：create 已提交但响应丢失（库有记录、意图停 pending-create）→ 恢复扫描补齐 verified', async () => {
    // 真实注入：create 先把文档写入库再抛错（响应丢失），意图只剩 pending-create
    const flaky: MediaOps = {
      ...fakeOps(store).ops,
      create: async (input) => {
        const doc: Stored = { id: 17, altEn: input.data.alt, altZh: null, copyright: input.data.copyright }
        store.set(input.file.name, doc)
        throw new Error('response lost after commit')
      },
    }
    await expect(importImageWithOps(flaky, intents, en, zh, onFailure)).rejects.toThrow('response lost')
    expect(intents.lastStage(filename)).toBe('pending-create')
    expect(store.size).toBe(1)

    const recovered = await recoverUnverifiedImages(fakeOps(store).ops, intents, new Map([[filename, '圆 zh']]), onFailure)
    expect(recovered).toEqual([{ filename, action: 'filled' }])
    expect(store.get(filename)?.altZh).toBe('圆 zh')
    expect(intents.lastStage(filename)).toBe('verified')
  })

  it('间隙矩阵·created→zh：意图停 created、归属素材 alt 缺失 → 重跑补写到 verified', async () => {
    store.set(filename, { id: 5, altEn: 'en', altZh: null, credit: LEGACY_IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    intents.record(filename, 'created', 5)
    const id = await importImageWithOps(fakeOps(store).ops, intents, en, zh, onFailure)
    expect(id).toBe(5)
    expect(store.get(filename)?.altZh).toBe('圆 zh')
    expect(intents.lastStage(filename)).toBe('verified')
  })

  it('间隙矩阵·zh→verify：意图停 zh-written 但 alt 已落库 → 重跑直接 verified 不重复写', async () => {
    store.set(filename, { id: 6, altEn: 'en', altZh: '圆 zh', credit: LEGACY_IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    intents.record(filename, 'zh-written', 6)
    const { ops, calls } = fakeOps(store)
    const id = await importImageWithOps(ops, intents, en, zh, onFailure)
    expect(id).toBe(6)
    expect(calls.update).toBe(0)
    expect(intents.lastStage(filename)).toBe('verified')
  })

  it('readAlt 抛错（如 BUSY）记入失败汇总，含 id/locale/code', async () => {
    const busy: MediaOps = {
      findExisting: async () => undefined,
      create: async () => ({ id: 21 }),
      update: async () => {},
      readAlt: async () => { throw Object.assign(new Error('read BUSY'), { code: 'SQLITE_BUSY' }) },
    }
    await expect(importImageWithOps(busy, intents, en, zh, onFailure)).rejects.toThrow('read BUSY')
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ filename, stage: 'zh-written', id: 21, locale: 'zh', code: 'SQLITE_BUSY' })
  })

  it('findExisting 抛错记入失败汇总（stage=lookup）', async () => {
    const down: MediaOps = {
      findExisting: async () => { throw new Error('find failed') },
      create: async () => { throw new Error('not used') },
      update: async () => {},
      readAlt: async () => null,
    }
    await expect(importImageWithOps(down, intents, en, zh, onFailure)).rejects.toThrow('find failed')
    expect(failures[0]).toMatchObject({ filename, stage: 'lookup', message: 'find failed' })
  })

  it('意图日志落盘失败（pending-create，ENOSPC）：记入汇总、抛错、不调用 create', async () => {
    const broken = new IntentLog(join(root, 'intents.jsonl'))
    let createCalled = 0
    broken.record = () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }) }
    const ops: MediaOps = {
      ...fakeOps(store).ops,
      create: async (input) => { createCalled += 1; return fakeOps(store).ops.create(input) },
    }
    await expect(importImageWithOps(ops, broken, en, zh, onFailure)).rejects.toThrow('ENOSPC')
    expect(createCalled).toBe(0)
    expect(failures[0]).toMatchObject({ filename, stage: 'intent-log', code: 'ENOSPC' })
  })

  it('意图日志落盘失败（后续阶段 verified 记录）：不返回成功 ID', async () => {
    const flakyLog = new IntentLog(join(root, 'intents.jsonl'))
    const realRecord = flakyLog.record.bind(flakyLog)
    let blocked = false
    flakyLog.record = ((filename: string, stage: string, id?: number) => {
      if (blocked) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })
      return realRecord(filename, stage as never, id)
    }) as typeof flakyLog.record
    const ops: MediaOps = {
      findExisting: async () => ({ id: 31, credit: LEGACY_IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT }),
      create: async () => { throw new Error('not used') },
      update: async () => {},
      readAlt: async () => '已有',
    }
    blocked = true
    let id: number | undefined
    try {
      id = await importImageWithOps(ops, flakyLog, en, zh, onFailure)
    } catch {
      // 预期抛错
    }
    expect(id).toBeUndefined()
    expect(failures.some((f) => f.stage === 'intent-log' && f.code === 'ENOSPC')).toBe(true)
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
    store.set(filename, { id: 1, altEn: 'en', altZh: null, credit: LEGACY_IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    intents.record(filename, 'created', 1)
    // verified 场景：意图 zh-written，但 alt 其实已写入
    store.set('modao-local-blue.webp', { id: 2, altEn: 'en', altZh: '已有', credit: LEGACY_IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    intents.record('modao-local-blue.webp', 'zh-written', 2)
    // left-pending 场景：意图 created 但库中无记录
    intents.record('modao-local-missing.webp', 'created', 3)
    // reported 场景：意图 created 但素材归属不明
    store.set('modao-local-foreign.webp', { id: 4, altEn: 'en', altZh: null })
    intents.record('modao-local-foreign.webp', 'created', 4)

    const results = await recoverUnverifiedImages(ops, intents, new Map([
      [filename, '圆 zh'],
      ['modao-local-blue.webp', '蓝色'],
    ]), (f) => failures.push(f))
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

  it('pending-create 意图恢复：库无记录保留待建；库有归属记录但来源未知则报告', async () => {
    const { ops } = fakeOps(store)
    // 库无记录：left-pending（正常导入流程会重建）
    intents.record('modao-local-absent.webp', 'pending-create')
    // 库有归属记录但来源表里没有它的 zh alt：reported 并入失败汇总
    store.set('modao-local-unknown.webp', { id: 8, altEn: 'en', altZh: null, credit: LEGACY_IMPORT_CREDIT, copyright: IMPORT_COPYRIGHT })
    intents.record('modao-local-unknown.webp', 'pending-create', 8)

    const results = await recoverUnverifiedImages(ops, intents, new Map(), (f) => failures.push(f))
    expect(results).toEqual([
      { filename: 'modao-local-absent.webp', action: 'left-pending' },
      { filename: 'modao-local-unknown.webp', action: 'reported' },
    ])
    expect(failures).toHaveLength(1)
    expect(failures[0]).toMatchObject({ filename: 'modao-local-unknown.webp', stage: 'pending-create', id: 8 })
  })
})
