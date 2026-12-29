// D2b 操作序列（B2 矩阵第三行两段读回）
// 1) createClient + execute PRAGMA busy_timeout=5000（connect 连接）
// 2) client.transaction('write') —— sqlite3.js:123-127：取当前连接 BEGIN、交还原连接、#db=null
// 3) 事务句柄连接读回 PRAGMA busy_timeout（预期 5000）
// 4) tx.commit()
// 5) client.execute(...) —— #getDb() 懒新建连接（sqlite3.js:160-164）
// 6) 新连接读回 PRAGMA busy_timeout（预期 0 = 已知 timeout=0 路径）
import { createRequire } from 'module'
const require = createRequire('/Users/hiyenwong/orca/workspaces/yyh/thresher/node_modules/.pnpm/@payloadcms+db-sqlite@3.94.2_payload@3.94.2_graphql@16.15.0_typescript@6.0.3_/node_modules/@payloadcms/db-sqlite/dist/index.js')
const { createClient } = require('@libsql/client')
const c = createClient({ url: 'file:' + process.argv[2] })
console.log('step1 connect连接设 timeout=5000')
await c.execute('PRAGMA busy_timeout = 5000')
const tx = await c.transaction('write')
console.log('step2 transaction() 已取得事务句柄')
const onTx = await tx.execute('PRAGMA busy_timeout')
console.log('step3 事务句柄连接读回 busy_timeout =', onTx.rows[0].timeout)
await tx.execute("INSERT INTO works VALUES ('tx')")
await tx.commit()
console.log('step4 commit 完成')
await c.execute('SELECT 1')
const after = await c.execute('PRAGMA busy_timeout')
console.log('step5/6 事务后懒新建连接读回 busy_timeout =', after.rows[0].timeout)
await Promise.resolve(c.close()).catch(() => {})
