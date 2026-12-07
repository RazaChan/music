/**
 * 启动性能审计 —— 零依赖 CDP 采集（Node 22+，系统 Edge/Chrome）。
 *
 * 测量渲染层启动链（时间零点 navigationStart）：
 *   app:html        HTML 解析最早锚点（index.html 内联脚本）
 *   app:entry       模块图加载与执行完成（main.tsx 顶部）
 *   app:player-ready 播放器持久化恢复完成（states/player.ts）
 *   app:react-render-call / app:react-mounted  React 渲染调用 / 首次提交
 *   app:first-api   首个 API 成功返回（request.ts 拦截器）
 * 外加浏览器原生指标（FP/FCP、DOMContentLoaded、Load）与网络统计
 * （请求数 / JS 传输字节）。
 *
 * 注意：dev 模式数字是**未压缩 + 按需编译**的相对基线，绝对值不代表
 * 生产包；用途是相对阶段占比与改动间的回归对比。
 *
 * 前置：dev 运行且已预热（42710 可访问）。运行：pnpm perf:startup
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const APP_URL = process.env.PERF_URL ?? 'http://127.0.0.1:42710/#/'
const RUNS = 3
const SETTLE_MS = 3500 // 等 first-api 等尾部埋点
const BROWSER_CANDIDATES = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
]

const browserPath = BROWSER_CANDIDATES.find(existsSync)
if (!browserPath) {
  console.error('FAIL: no Edge/Chrome found')
  process.exit(1)
}

const profile = mkdtempSync(join(tmpdir(), 'r3-perf-'))
const DEBUG_PORT = 9345
const proc = spawn(
  browserPath,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--mute-audio',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${DEBUG_PORT}`,
    '--remote-debugging-address=127.0.0.1',
    'about:blank',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] }
)

const cleanup = async code => {
  try {
    const ver = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json()
    const bws = new WebSocket(ver.webSocketDebuggerUrl)
    await new Promise(res => { bws.onopen = res; bws.onerror = res })
    bws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
    await new Promise(r => setTimeout(r, 1500))
  } catch { /* ignore */ }
  try { proc.kill('SIGKILL') } catch { /* ignore */ }
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(code)
}
process.on('unhandledRejection', e => { console.error('FAIL: unhandled', e); cleanup(1) })

// devtools endpoint
{
  const deadline = Date.now() + 25000
  let up = false
  while (Date.now() < deadline) {
    try { const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); if (r.ok) { up = true; break } } catch { /* retry */ }
    await new Promise(r => setTimeout(r, 300))
  }
  if (!up) { console.error('FAIL: devtools never came up'); cleanup(1) }
}

let ws, msgId = 0
const pending = new Map()
const connect = async () => {
  try {
    const pages = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()
    for (const page of pages) {
      if (page.type === 'page') {
        try { await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/close/${page.id}`) } catch { /* ignore */ }
      }
    }
    await new Promise(r => setTimeout(r, 300))
  } catch { /* ignore */ }
  const created = await (
    await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?about:blank`, { method: 'PUT' })
  ).json()
  ws = new WebSocket(created.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data)
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id)
      pending.delete(msg.id)
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result)
    }
  }
  await send('Runtime.enable')
  await send('Page.enable')
}
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++msgId
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(r.exceptionDetails))
  return r.result.value
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

const COLLECT = `(() => {
  const marks = {}
  for (const m of performance.getEntriesByType('mark')) {
    if (m.name.startsWith('app:')) marks[m.name] = Math.round(m.startTime)
  }
  const paints = {}
  for (const p of performance.getEntriesByType('paint')) {
    paints[p.name] = Math.round(p.startTime)
  }
  const nav = performance.getEntriesByType('navigation')[0] || {}
  const resources = performance.getEntriesByType('resource')
  let jsBytes = 0, jsCount = 0
  for (const r of resources) {
    if (r.initiatorType === 'script' || r.name.endsWith('.ts') || r.name.endsWith('.tsx') || r.name.includes('.js')) {
      jsCount++
      jsBytes += r.transferSize || 0
    }
  }
  return {
    marks, paints,
    domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
    loadEvent: Math.round(nav.loadEventEnd || 0),
    requestCount: resources.length,
    jsCount,
    jsKB: Math.round(jsBytes / 1024),
  }
})()`

const median = arr => {
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)] ?? 0
}

console.log(`[perf] browser: ${browserPath}`)
console.log(`[perf] ${RUNS} runs against ${APP_URL} (dev mode — relative baseline)\n`)

const runs = []
for (let i = 1; i <= RUNS; i++) {
  await connect()
  await send('Page.navigate', { url: APP_URL + '?perf=' + i })
  await sleep(SETTLE_MS + 2500)
  const data = await evaluate(COLLECT)
  runs.push(data)
  console.log(`run ${i}:`, JSON.stringify(data.marks), `fp=${data.paints['first-paint'] ?? '-'} fcp=${data.paints['first-contentful-paint'] ?? '-'} js=${data.jsKB}KB/${data.jsCount}`)
}

// run 1 是冷浏览器缓存（vite dev 全量模块传输），其余为热缓存 —— 分开报告
const cold = runs[0]
const warm = runs.slice(1)
const markNames = [...new Set(runs.flatMap(r => Object.keys(r.marks)))]

console.log('\n===== cold (run 1, empty browser cache) =====')
for (const name of markNames) {
  if (cold.marks[name] !== undefined) console.log(name.padEnd(24), cold.marks[name])
}
console.log('first-contentful-paint'.padEnd(24), cold.paints['first-contentful-paint'] ?? '-')
console.log('js transferred (KB)'.padEnd(24), cold.jsKB)

console.log('\n===== warm median (runs 2..N, ms since navigationStart) =====')
for (const name of markNames.sort((a, b) => median(warm.map(r => r.marks[a] ?? 0)) - median(warm.map(r => r.marks[b] ?? 0)))) {
  console.log(name.padEnd(24), median(warm.map(r => r.marks[name] ?? 0)))
}
console.log('first-paint'.padEnd(24), median(warm.map(r => r.paints['first-paint'] ?? 0)))
console.log('first-contentful-paint'.padEnd(24), median(warm.map(r => r.paints['first-contentful-paint'] ?? 0)))
console.log('domContentLoaded'.padEnd(24), median(warm.map(r => r.domContentLoaded)))
console.log('loadEvent'.padEnd(24), median(warm.map(r => r.loadEvent)))
console.log('requests'.padEnd(24), median(warm.map(r => r.requestCount)))
console.log('js transferred (KB)'.padEnd(24), median(warm.map(r => r.jsKB)))

await cleanup(0)
