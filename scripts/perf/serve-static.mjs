/**
 * 极简静态服务器 —— 为 perf:startup:prod 服务 packages/web/dist。
 * 只用 Node 内置模块，避开 fnm/pnpm exec 的环境问题；仅用于本地审计，
 * 不用于生产。
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join, extname, resolve } from 'node:path'

const ROOT = resolve(process.argv[2] || 'packages/web/dist')
const PORT = Number(process.argv[3] || 4173)

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    if (path === '/') path = '/index.html'
    const file = join(ROOT, path)
    if (!resolve(file).startsWith(ROOT)) {
      res.writeHead(403).end()
      return
    }
    const body = await readFile(file)
    res.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    })
    res.end(body)
  } catch {
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}')
  }
}).listen(PORT, () => console.log(`[serve-static] ${ROOT} on http://127.0.0.1:${PORT}`))
