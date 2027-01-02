import { statSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { diskDatabasePath, getLibsqlCreateClient } from '../../../../lib/payload/serialized-write'

// 探测连接须用服务端同一份 libsql（见 getLibsqlCreateClient，HIY-145），且整个进程复用一条：libsql 0.4.7 的
// close() 要到 GC 才释放描述符，每次探测新开会在健康检查的频率下堆积。库文件被换掉时按 inode 重开。
let probe: { file: string; client: ReturnType<ReturnType<typeof getLibsqlCreateClient>> } | undefined

function dropProbe(): void {
  probe?.client.close()
  probe = undefined
}

async function probeDatabase(): Promise<void> {
  const path = diskDatabasePath()
  try {
    // 缺库时 statSync 抛错：libsql 打开即建库，不先挡掉会造出一个空库并报 ok。
    const { dev, ino } = statSync(path)
    const file = `${path}:${dev}:${ino}`
    if (probe?.file !== file) {
      dropProbe()
      probe = { file, client: getLibsqlCreateClient()({ url: pathToFileURL(path).href }) }
    }
    await probe.client.execute('SELECT 1 FROM sqlite_master LIMIT 1')
  } catch (error) {
    dropProbe()
    throw error
  }
}

export async function GET(): Promise<Response> {
  if (!process.env.DATABASE_URL) {
    return Response.json({ status: 'error', database: 'unavailable', reason: 'DATABASE_URL is not set' }, { status: 503 })
  }
  try {
    await probeDatabase()
    return Response.json({ status: 'ok', database: 'ok' })
  } catch {
    return Response.json({ status: 'error', database: 'unavailable', reason: 'database check failed' }, { status: 503 })
  }
}
