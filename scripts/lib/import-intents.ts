import { closeSync, fdatasyncSync, openSync, readFileSync, writeSync } from 'node:fs'

// 导入意图日志（HIY-70 B3）：每张图片一条状态机记录
// pending-create → created → zh-written → verified，只有 verified 才终结意图。
// 每条记录先 append + fdatasync 落盘，之后才发起对应的写库操作；create 响应前崩溃时，
// 进程内没拿到的 ID 可由日志中的 filename 与阶段恢复（重启扫描所有未达 verified 的意图，
// 核实库中实际记录后补齐或交人工决策）。
export type IntentStage = 'pending-create' | 'created' | 'zh-written' | 'verified'

export type ImportIntent = { filename: string; stage: IntentStage; id?: number; at: string }

// 失败记录：stage 为失败时所处状态机的阶段（update 失败 = 'created'，读回失败 = 'zh-written'），
// 'ownership' 表示归属判定失败，'lookup' 表示查库失败，'intent-log' 表示意图日志落盘失败。
// 记录含 filename、阶段、已知媒体 ID、locale 与错误码，供人工恢复（HIY-70 B3）。
export type ImportFailure = {
  filename: string
  stage: IntentStage | 'ownership' | 'lookup' | 'intent-log'
  id?: number
  locale?: 'zh'
  code?: string
  message: string
}

// 汇总去重：同一 filename+stage+message 只记一次
export function collectFailures(list: ImportFailure[]): (failure: ImportFailure) => void {
  const seen = new Set<string>()
  return (failure) => {
    const key = `${failure.filename}|${failure.stage}|${failure.message}`
    if (seen.has(key)) return
    seen.add(key)
    list.push(failure)
  }
}

export class IntentLog {
  constructor(readonly path: string) {}

  record(filename: string, stage: IntentStage, id?: number): ImportIntent {
    const intent: ImportIntent = { filename, stage, id, at: new Date().toISOString() }
    const line = `${JSON.stringify(intent)}\n`
    const fd = openSync(this.path, 'a', 0o600)
    try {
      writeSync(fd, line)
      fdatasyncSync(fd)
    } finally {
      closeSync(fd)
    }
    return intent
  }

  private readAll(): ImportIntent[] {
    let raw: string
    try {
      raw = readFileSync(this.path, 'utf8')
    } catch {
      return []
    }
    const intents: ImportIntent[] = []
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      try {
        intents.push(JSON.parse(line) as ImportIntent)
      } catch {
        // 跳过损坏行：一条坏记录不阻塞整体恢复
      }
    }
    return intents
  }

  lastStage(filename: string): IntentStage | undefined {
    let stage: IntentStage | undefined
    for (const intent of this.readAll()) {
      if (intent.filename === filename) stage = intent.stage
    }
    return stage
  }

  // 所有未达 verified 的意图（每个 filename 取最后一条记录）
  unverified(): { filename: string; stage: IntentStage; id?: number }[] {
    const latest = new Map<string, ImportIntent>()
    for (const intent of this.readAll()) latest.set(intent.filename, intent)
    return [...latest.values()]
      .filter((intent) => intent.stage !== 'verified')
      .map(({ filename, stage, id }) => ({ filename, stage, id }))
  }
}
