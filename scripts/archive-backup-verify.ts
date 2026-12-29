import { resolve } from 'node:path'
import { verifyBackup } from '../src/lib/payload/backup'

// 备份 verify 入口：archive-backup 只有 create/scheduled/restore，verify 经本脚本进入（HIY-70）。
// 无副作用的 help：payload run 只透传位置参数（minimist 吃掉 -- 开头的 flag），所以 help 用裸词；
// 失败时非零退出。
const [target, ...rest] = process.argv.slice(2)

if (target === 'help' || target === '--help' || target === '-h') {
  console.log('Usage: pnpm payload run scripts/archive-backup-verify.ts <snapshot-dir>')
  process.exit(0)
}
if (!target || rest.length > 0) {
  console.error('Usage: pnpm payload run scripts/archive-backup-verify.ts <snapshot-dir>')
  process.exit(1)
}

try {
  const manifest = await verifyBackup(resolve(target))
  console.log(manifest)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
