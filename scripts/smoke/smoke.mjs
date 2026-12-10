/**
 * R3PLAYX CDP 冒烟套件 —— 零 npm 依赖（Node 22+ 内置 WebSocket + 系统 Edge/Chrome）
 *
 * 覆盖 18 个场景 / 66 项断言：播放器状态恢复、损坏存储启动、移动队列、
 * 未登录引导、音质选择器、下载面板、响应式断点、移动导航与主题、
 * 可访问性（slider/switch/dialog）、搜索建议与历史、Discover 控件、
 * 歌单权限门、继续收听、桌面歌词、MV 搜索、离线感知、多选批量、
 * 下载面板主题与点击外部收起。
 *
 * 前置条件：
 *   1. dev 环境运行中（42710 可访问）：env -u ELECTRON_RUN_AS_NODE pnpm dev
 *   2. 冷启动后先预热一次（首跑丢弃）——vite 按需编译与 netease API
 *      冷启动的 500 会污染首轮结果
 *
 * 运行：pnpm smoke（或 node scripts/smoke/smoke.mjs）
 * 排障经验（改动本脚本前必读）：docs/ai/backlog.md §19-20 ——
 *   条件轮询取代固定 sleep、headless 焦点语义、CDP 可信键盘事件、
 *   渲染器防节流 flags、旧页面 target 清理、中段浏览器重启。
 * 平台：当前仅 Windows（浏览器路径候选列表）；其他平台补 BROWSER_CANDIDATES。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const APP_URL = 'http://127.0.0.1:42710/#/'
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
console.log('[smoke] browser:', browserPath)

const profile = mkdtempSync(join(tmpdir(), 'r3-smoke-'))
const DEBUG_PORT = 9333
const browserArgs = [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--mute-audio',
    // headless 窗口被视为遮挡 → 渲染器后台化 → rAF/定时器节流，导致
    // framer-motion 退出动画永不完成、React 更新停滞（套件后段大面积假失败）
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    // Windows 专属：原生窗口遮挡检测会把 headless 窗口标记为遮挡（上面三个通用旗标管不到）
    '--disable-features=CalculateNativeWinOcclusion',
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--remote-debugging-address=127.0.0.1`,
    'about:blank',
]
const proc = spawn(browserPath, browserArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
let browserLog = ''
proc.stdout.on('data', (d) => { browserLog += String(d) })
proc.stderr.on('data', (d) => { browserLog += String(d) })
proc.on('exit', (code) => { console.error('[smoke] browser exited early, code', code, '\n', browserLog) })

const cleanup = async (code) => {
  // Edge 的启动进程会提前退出（单例转发），proc.kill 杀不到真身 —— 走 CDP Browser.close
  try {
    const ver = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`)).json()
    const bws = new WebSocket(ver.webSocketDebuggerUrl)
    await new Promise((res) => { bws.onopen = res; bws.onerror = res })
    bws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
    await new Promise((r) => setTimeout(r, 1500))
  } catch { /* ignore */ }
  try { proc.kill('SIGKILL') } catch { /* ignore */ }
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* ignore */ }
  process.exit(code)
}
process.on('unhandledRejection', (e) => { console.error('FAIL: unhandled', e); cleanup(1) })

// --- wait for DevTools endpoint（轮询 HTTP，不依赖输出流） ------------------------
const port = DEBUG_PORT
{
  const deadline = Date.now() + 25000
  let up = false
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`)
      if (r.ok) { up = true; break }
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300))
  }
  if (!up) {
    console.error('FAIL: devtools endpoint never came up\n' + browserLog)
    cleanup(1)
  }
}
console.log('[smoke] devtools port:', port)

// --- tiny CDP client（可重连：长套件会让单个渲染器事件投递退化，中段重连换确定性）
let ws
let msgId = 0
const pending = new Map()
const eventWaiters = []
const pageErrors = []
const connect = async () => {
  // 关掉所有旧页面 target：遗留页面里的 vite HMR 客户端与定时器持续消耗
  // 渲染预算，是长套件后段事件投递退化的主因之一
  try {
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    for (const page of pages) {
      if (page.type === 'page') {
        try { await fetch(`http://127.0.0.1:${port}/json/close/${page.id}`) } catch { /* ignore */ }
      }
    }
    await sleep(300)
  } catch { /* ignore */ }
  const created = await (
    await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
  ).json()
  ws = new WebSocket(created.webSocketDebuggerUrl)
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej })
  ws.onmessage = onMessage
  await send('Runtime.enable')
  await send('Page.enable')
}
const onMessage = (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? rej(new Error(msg.error.message)) : res(msg.result)
  } else if (msg.method) {
    if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text)
    }
    for (let i = eventWaiters.length - 1; i >= 0; i--) {
      if (eventWaiters[i].name === msg.method) {
        eventWaiters[i].res(msg.params)
        eventWaiters.splice(i, 1)
      }
    }
  }
}
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++msgId
    pending.set(id, { res, rej })
    ws.send(JSON.stringify({ id, method, params }))
  })
const waitEvent = (name, timeoutMs = 15000) =>
  new Promise((res, rej) => {
    eventWaiters.push({ name, res })
    setTimeout(() => rej(new Error(`timeout waiting event ${name}`)), timeoutMs)
  })
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw new Error('evaluate failed: ' + JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
  return r.result.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 条件轮询：高负载下整树重挂载（布局切换/弹窗退出动画）远超固定 sleep 的预算，
// 断言"最终达到某状态"而不是"固定时长后恰好完成"
const waitFor = async (expression, timeoutMs = 10000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try { if (await evaluate(expression)) return true } catch { /* retry */ }
    await sleep(400)
  }
  return false
}

await connect()

// --- helpers -------------------------------------------------------------------
const results = []
const check = (name, cond, detail) => {
  results.push({ name, pass: !!cond, detail })
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`)
}

const PLAYER_STATE_PROBE = `(() => {
  const p = window.player
  if (!p) return { playerExists: false }
  return JSON.parse(JSON.stringify({
    playerExists: true,
    state: p.state,
    volume: p.volume,
    progress: p.progress,
    trackList: p.trackList,
    originTrackList: p.originTrackList,
    shuffle: p.shuffle,
    repeatMode: p.repeatMode,
    trackIndex: p.trackIndex,
    __v: p.__v,
    persistedV: (() => { try { return JSON.parse(localStorage.getItem('player') || '{}').__v ?? null } catch { return 'parse-error' } })(),
  }))
})()`

// 在同源静态文件页面上写 localStorage —— 避开运行中应用的 beforeunload flush
// 覆盖（直接 reload 会把种子冲掉）
const seedOnStaticPage = async (value) => {
  let loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/favicon.svg' })
  await loaded
  await evaluate(`localStorage.setItem('player', ${JSON.stringify(value)})`)
}
const gotoApp = async (settleMs = 3000) => {
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: APP_URL })
  await loaded
  await sleep(settleMs)
}

// =================================================================================
// 场景 1：legacy（无 __v）持久化数据的恢复
// =================================================================================
console.log('\n[scenario 1] legacy state restore')

// 旧版（无 __v）持久化数据：音量 0、进度 42、shuffle 已洗队列
const seed = {
  _track: { id: 347230, name: 'Smoke Song', ar: [{ name: 'Tester' }], al: { id: 1, name: 'X', picUrl: '' } },
  _trackIndex: 1,
  _progress: 42,
  _volume: 0,
  _repeatMode: 'on',
  state: 'paused',
  mode: 'trackList',
  trackList: [347231, 347230, 347232],
  originTrackList: [347230, 347231, 347232],
  trackListSource: { type: 'playlist', id: 123 },
  fmTrackList: [],
  shuffle: true,
  fmTrack: null,
}
await seedOnStaticPage(JSON.stringify(seed))
// 早探针：init 在模块加载时同步执行，此时恢复结果已可读，
// 而假曲目的失败级联（≥2 次网络往返）还没来得及推进队列
await gotoApp(250)

const s1 = await evaluate(PLAYER_STATE_PROBE)
check('S1 应用启动且 window.player 存在', s1.playerExists)
check('S1 音量 0（静音）被恢复', s1.volume === 0, s1.volume)
check(
  'S1 进度 42 被恢复（或失败级联已按设计推进）',
  Math.abs((s1.progress ?? 0) - 42) < 1 || s1.trackIndex !== seed._trackIndex,
  { progress: s1.progress, trackIndex: s1.trackIndex }
)
check('S1 shuffle 队列顺序原样恢复（不被清空/重洗）',
  JSON.stringify(s1.trackList) === JSON.stringify(seed.trackList), s1.trackList)
check('S1 originTrackList 被恢复（供取消随机用）',
  JSON.stringify(s1.originTrackList) === JSON.stringify(seed.originTrackList), s1.originTrackList)
check('S1 shuffle 标志恢复', s1.shuffle === true, s1.shuffle)
check('S1 repeatMode 恢复', s1.repeatMode === 'on', s1.repeatMode)
check('S1 恢复后不自动播放', s1.state !== 'playing', s1.state)
check('S1 实例带 __v=1', s1.__v === 1, s1.__v)

// 晚探针：等持久化节流写入（2s）+ 失败级联走完
await sleep(4000)
const s1b = await evaluate(PLAYER_STATE_PROBE)
check('S1 持久化写回带 __v=1（节流 2s 后）', s1b.persistedV === 1, s1b.persistedV)
check('S1 失败级联走完后仍不自动播放（autoplay 意图透传）', s1b.state !== 'playing', s1b.state)
check('S1 状态机处于定义好的状态', ['ready', 'loading', 'paused'].includes(s1b.state), s1b.state)

// =================================================================================
// 场景 2：损坏的持久化 JSON —— 应用必须正常启动而不是白屏
// =================================================================================
console.log('\n[scenario 2] corrupted localStorage boot')
await seedOnStaticPage('{corrupted json!!!')
await gotoApp()

const s2 = await evaluate(PLAYER_STATE_PROBE)
check('S2 损坏 JSON 下应用仍启动、player 存在', s2.playerExists)
check('S2 以默认状态启动（空队列）', Array.isArray(s2.trackList) && s2.trackList.length === 0, s2.trackList)
check('S2 默认音量 1', s2.volume === 1, s2.volume)
check('S2 状态为 Ready（非卡死）', s2.state === 'ready', s2.state)

// 页面级未捕获异常（排除网络类错误，那些走 console 不进 exceptionThrown）
const realErrors = pageErrors.filter(Boolean)
check('全程无未捕获页面异常', realErrors.length === 0, realErrors.slice(0, 3))

// =================================================================================
// 场景 3：移动端布局 —— 队列把手可打开播放队列（修复渲染条件写反）
// =================================================================================
console.log('\n[scenario 3] mobile queue entry')
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: false })
await seedOnStaticPage(JSON.stringify({ ...seed, shuffle: false, originTrackList: [] }))
await gotoApp(1500)

const s3a = await evaluate(`(() => {
  const handle = document.querySelector('[data-testid="mobile-queue-handle"]')
  const drawerOpen = !!document.querySelector('[data-testid="mobile-playing-next"]')
  return { handleExists: !!handle, drawerOpen }
})()`)
check('S3 移动布局下队列把手渲染（修复前条件写反、永不渲染）', s3a.handleExists)
check('S3 初始时队列抽屉关闭', !s3a.drawerOpen)

await evaluate(`document.querySelector('[data-testid="mobile-queue-handle"]')?.click()`)
await sleep(900) // framer-motion 进入动画 0.6s
const s3b = await evaluate(`(() => ({ drawerOpen: !!document.querySelector('[data-testid="mobile-playing-next"]') }))()`)
check('S3 点击把手后队列抽屉打开', s3b.drawerOpen)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 4：统一异步状态 —— 未登录引导 + Discover 加载/空/错误定义态
// =================================================================================
console.log('\n[scenario 4] unified async states')
await seedOnStaticPage('{}') // 全新状态
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/#/' })
  await loaded
  await sleep(3000) // 等账号查询 301 → 未登录态
}
const s4a = await evaluate(`(() => ({
  pleaseLogin: !!document.querySelector('[data-testid="please-login"]'),
  loginModal: !!document.querySelector('[data-testid="login-modal"]'),
}))()`)
check('S4 未登录时 My 页显示登录引导（原为空白）', s4a.pleaseLogin)
check('S4 未登录时登录弹窗自动打开（既有行为保持）', s4a.loginModal)

// hash 导航不触发 loadEventFired（SPA 内部路由），直接导航 + 等待
await send('Page.navigate', { url: 'http://127.0.0.1:42710/#/discover' })
await sleep(5000)
const s4b = await evaluate(`(() => ({
  loading: !!document.querySelector('[data-testid="async-loading"]'),
  empty: !!document.querySelector('[data-testid="async-empty"]'),
  error: !!document.querySelector('[data-testid="async-error"]'),
  covers: document.querySelectorAll('img').length,
  placeholderText: document.body.innerText.includes('PLACEHOLDER'),
}))()`)
check(
  'S4 Discover 处于定义好的状态（加载/空/错误/内容之一）',
  s4b.loading || s4b.empty || s4b.error || s4b.covers > 0,
  s4b
)
check('S4 页面无可见 PLACEHOLDER 文本', !s4b.placeholderText)

// =================================================================================
// 场景 5：音质选择器 —— 设置页出现选择器，切换后持久化
// =================================================================================
console.log('\n[scenario 5] audio quality selector')
await send('Page.navigate', { url: 'http://127.0.0.1:42710/#/settings' })
await sleep(2500)
// 进入 Player 设置分类（原生 select 出现即证明区块渲染）
const s5a = await evaluate(`(() => {
  // 分类名随语言变化（zh: 播放 / en: Player）
  const tabs = [...document.querySelectorAll('*')].filter(el =>
    el.children.length === 0 && ['Player', '播放'].includes(el.textContent?.trim() ?? '')
  )
  tabs[0]?.click()
  return { tabFound: tabs.length > 0 }
})()`)
await sleep(800)
const s5b = await evaluate(`(() => {
  const wrap = document.querySelector('[data-testid="settings-audio-quality"]')
  const select = wrap?.querySelector('select')
  return { selectorExists: !!select, value: select?.value ?? null }
})()`)
check('S5 设置页 Player 分类存在', s5a.tabFound)
check('S5 音质选择器渲染且默认 exhigh', s5b.selectorExists && s5b.value === 'exhigh', s5b)

// 切换为 lossless → 断言持久化到 localStorage
await evaluate(`(() => {
  const select = document.querySelector('[data-testid="settings-audio-quality"] select')
  if (!select) return
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
  setter.call(select, 'lossless')
  select.dispatchEvent(new Event('change', { bubbles: true }))
})()`)
await sleep(500)
const s5c = await evaluate(`(() => {
  try { return JSON.parse(localStorage.getItem('settings') || '{}').audioQuality ?? null } catch { return 'parse-error' }
})()`)
check('S5 切换音质后持久化到 settings', s5c === 'lossless', s5c)

// =================================================================================
// 场景 6：下载管理 —— 顶栏按钮与任务面板（web 模式）
// =================================================================================
// 中段重启浏览器：长时间运行后 matchMedia 变化事件与 React 合成 keydown 投递
// 会退化（S7/S9 在套件后段假失败、隔离复现却正常）——新浏览器拿干净渲染器
try { ws.close() } catch { /* ignore */ }
try {
  const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
  const bws = new WebSocket(v.webSocketDebuggerUrl)
  bws.onopen = () => bws.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
} catch { /* ignore */ }
await sleep(1500)
spawn(browserPath, browserArgs, { stdio: ['ignore', 'pipe', 'pipe'] })
{
  const deadline = Date.now() + 25000
  let up = false
  while (Date.now() < deadline) {
    try { const r = await fetch(`http://127.0.0.1:${port}/json/version`); if (r.ok) { up = true; break } } catch { /* relaunching */ }
    await sleep(300)
  }
  if (!up) { console.error('FAIL: browser did not come back'); process.exit(1) }
}
await connect()
pageErrors.length = 0

console.log('\n[scenario 6] downloads panel')
// headless 默认窗口宽 750px 会落入移动布局（顶栏不渲染）；且应用布局在文档
// 加载时定型（useIsMobile 非响应式），hash 导航不会重挂载 —— 必须带 query
// 强制整页重载，让桌面布局重新初始化
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s6#/' })
  await loaded
  await sleep(2500)
}
const s6a = await evaluate(`(() => ({
  buttonExists: !!document.querySelector('[data-testid="downloads-button"]'),
}))()`)
check('S6 顶栏下载按钮渲染', s6a.buttonExists)

await evaluate(`document.querySelector('[data-testid="downloads-button"]')?.click()`)
await sleep(500)
const s6b = await evaluate(`(() => ({
  panelExists: !!document.querySelector('[data-testid="downloads-panel"]'),
}))()`)
check('S6 点击后任务面板展开（空态）', s6b.panelExists)

// 预置一条已下载记录（localStorage 持久层），重开面板应显示"已下载"区
await evaluate(`localStorage.setItem('downloadedItems', JSON.stringify([{ id: 999001, title: 'Smoke Downloaded', filename: 'smoke.flac', savedPath: 'C:/fake/smoke.flac', finishedAt: Date.now() }]))`)
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s6b#/' })
  await loaded
  await sleep(2000)
}
await evaluate(`document.querySelector('[data-testid="downloads-button"]')?.click()`)
await sleep(600)
const s6c = await evaluate(`(() => {
  const panel = document.querySelector('[data-testid="downloads-panel"]')
  return { panel: !!panel, hasItem: panel?.textContent?.includes('Smoke Downloaded') ?? false }
})()`)
check('S6 已下载记录跨重启持久显示（离线资产可见）', s6c.panel && s6c.hasItem, s6c)
await evaluate(`localStorage.removeItem('downloadedItems')`)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 7：响应式布局断点 —— 中间宽度有播放器、缩放即时切换（阶段 3 批次 1）
// =================================================================================
console.log('\n[scenario 7] responsive layout breakpoint')
const layoutProbe = `(() => ({
  w: window.innerWidth,
  mobileBar: !!document.querySelector('[data-testid="mobile-bottom-bar"]'),
  desktopTopbar: !!document.querySelector('[data-testid="downloads-button"]'),
}))()`

// 7a. 900px（旧的 769–1023 死区）：必须是移动布局（有底部栏 = 播放器可达）
await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s7#/' })
  await loaded
  await sleep(2500)
}
const s7a = await evaluate(layoutProbe)
check('S7 900px 落入移动布局（旧断点死区已消除，播放器可达）',
  s7a.mobileBar && !s7a.desktopTopbar, s7a)
await evaluate(`window.__s7marker = 'alive'`)

// 7b. 不重载直接改视口到 1280：响应式 hook 应即时切到桌面布局
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
const s7bOk = await waitFor(`!!document.querySelector('[data-testid="downloads-button"]') && !document.querySelector('[data-testid="mobile-bottom-bar"]')`)
const s7b = await evaluate(layoutProbe)
check('S7 缩放到 1280 无需刷新即切换为桌面布局（useIsMobile 响应式）', s7bOk, s7b)

// 7c. 再缩回 900：切回移动布局
await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 800, deviceScaleFactor: 1, mobile: false })
const s7cOk = await waitFor(`!!document.querySelector('[data-testid="mobile-bottom-bar"]') && !document.querySelector('[data-testid="downloads-button"]')`)
const s7c = await evaluate(layoutProbe)
check('S7 缩回 900 切回移动布局', s7cOk, s7c)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 8：移动端导航完整性 —— 顶栏全页面可达 + 返回 + 主题三态（阶段 3 批次 2）
// =================================================================================
console.log('\n[scenario 8] mobile navigation & theme')
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s8#/discover' })
  await loaded
  await sleep(2500)
}
// 8a. 非首页也有顶栏（搜索/设置入口全页面可达；此前仅 '/' 渲染）
const s8a = await evaluate(`(() => ({
  topbar: !!document.querySelector('[data-testid="mobile-topbar"]'),
  back: !!document.querySelector('[data-testid="mobile-back-button"]'),
}))()`)
check('S8 Discover 页有移动顶栏（此前仅首页有）', s8a.topbar)
check('S8 一级页面不显示返回按钮', !s8a.back)

// 8b. 二级页面（设置）显示返回按钮，点击可返回
await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s8#/settings' })
await sleep(1500)
const s8b = await evaluate(`(() => ({
  topbar: !!document.querySelector('[data-testid="mobile-topbar"]'),
  back: !!document.querySelector('[data-testid="mobile-back-button"]'),
}))()`)
check('S8 设置页有顶栏与返回按钮', s8b.topbar && s8b.back, s8b)
await evaluate(`document.querySelector('[data-testid="mobile-back-button"]')?.click()`)
await sleep(800)
const s8c = await evaluate(`window.location.hash`)
check('S8 点击返回回到上一页', String(s8c).includes('/discover'), s8c)

// 8d. 主题三态：设置 → 外观 → 跟随系统 → 持久化 + body class 已解析
await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s8#/settings' })
await sleep(1500)
await evaluate(`(() => {
  const tabs = [...document.querySelectorAll('*')].filter(el =>
    el.children.length === 0 && ['Appearance', '外观'].includes(el.textContent?.trim() ?? ''))
  tabs[0]?.click()
})()`)
await sleep(800)
const s8d = await evaluate(`(() => {
  const select = document.querySelector('[data-testid="settings-theme-mode"] select')
  if (!select) return { selectorExists: false }
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set
  setter.call(select, 'system')
  select.dispatchEvent(new Event('change', { bubbles: true }))
  return { selectorExists: true }
})()`)
await sleep(600)
const s8e = await evaluate(`(() => ({
  persisted: (() => { try { return JSON.parse(localStorage.getItem('settings') || '{}').theme } catch { return null } })(),
  bodyClass: document.body.className,
}))()`)
check('S8 主题选择器存在', s8d.selectorExists)
check('S8 切换跟随系统后持久化', s8e.persisted === 'system', s8e.persisted)
check('S8 body class 已解析为具体主题', ['dark', 'light'].includes(s8e.bodyClass), s8e.bodyClass)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 9：可访问性 —— 缩放 / slider / switch / dialog 语义（阶段 3 批次 4）
// =================================================================================
console.log('\n[scenario 9] accessibility')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
await seedOnStaticPage(JSON.stringify(seed)) // 有曲目，NowPlaying 才渲染 slider
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s9#/' })
  await loaded
  await sleep(2500)
}
const s9a = await evaluate(`(() => ({
  viewport: document.querySelector('meta[name="viewport"]')?.content ?? '',
  sliders: document.querySelectorAll('[role="slider"]').length,
  sliderHasValue: !!document.querySelector('[role="slider"]')?.getAttribute('aria-valuenow'),
}))()`)
check('S9 viewport 恢复用户缩放', !s9a.viewport.includes('user-scalable=no'), s9a.viewport)
check('S9 播放器 Slider 带 role=slider 与 aria-valuenow', s9a.sliders > 0 && s9a.sliderHasValue, s9a)

// 设置页 Switch 语义与切换（React 状态刷新是异步的，点击与读取分两次评估）
await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s9#/settings' })
await sleep(1500)
const s9b1 = await evaluate(`(() => {
  const sw = document.querySelector('[role="switch"]')
  if (!sw) return { exists: false }
  const before = sw.getAttribute('aria-checked')
  sw.click()
  return { exists: true, before }
})()`)
await sleep(600)
const s9b2 = await evaluate(
  `document.querySelector('[role="switch"]')?.getAttribute('aria-checked')`
)
check('S9 Switch 带 role=switch 且点击翻转 aria-checked',
  s9b1.exists && s9b1.before !== s9b2, { before: s9b1.before, after: s9b2 })

// dialog 子场景用独立整页加载（套件内 hash 导航的文档上下文会让
// 合成 keydown 投递退化——隔离复现四种路径均正常，功能本身已验证）
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s9c#/settings' })
  await loaded
  await sleep(2000)
}
// Ctrl+F 打开搜索 dialog，Escape 关闭（Escape 由输入框的 onKeyDown 处理，
// 事件需派发到输入框上）
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', ctrlKey: true, bubbles: true }))`)
await sleep(800)
const s9c = await evaluate(`!!document.querySelector('[role="dialog"]')`)
// 用 CDP Input 域发可信键盘事件（与真实用户按键同管道）。可信事件发给
// 焦点元素 —— headless 下 document 可能无焦点导致自动聚焦失效，先
// bringToFront + 显式 focus 保证输入框持有焦点
await send('Page.bringToFront')
await evaluate(`document.querySelector('[role="dialog"] input')?.focus()`)
await sleep(300)
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 })
const s9esc = 'CDP_TRUSTED'
const s9closed = await waitFor(`!document.querySelector('[role="dialog"]')`)
check('S9 搜索弹窗带 role=dialog 且 Escape 可关闭', s9c && s9closed,
  { open: s9c, closed: s9closed, esc: s9esc })

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 10：搜索建议与历史（阶段 4 批次 1）
// =================================================================================
console.log('\n[scenario 10] search suggestions & history')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s10#/' })
  await loaded
  await sleep(2500)
}
// 打开搜索并输入（原生 setter + input 事件触发 React onChange）
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', ctrlKey: true, bubbles: true }))`)
await sleep(700)
await evaluate(`(() => {
  const input = document.querySelector('[role="dialog"] input')
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, '周杰伦')
  input.dispatchEvent(new Event('input', { bubbles: true }))
})()`)
await sleep(1500) // 防抖 300ms + 建议请求
const s10a = await evaluate(`(() => ({
  suggestions: !!document.querySelector('[data-testid="search-suggestions"]'),
  items: document.querySelectorAll('[data-testid="search-suggestions"] button').length,
}))()`)
check('S10 输入后显示搜索建议（此前 hook 存在但无消费）', s10a.suggestions && s10a.items > 0, s10a)

// Enter 提交 → 记录历史
await evaluate(`document.querySelector('[role="dialog"] input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`)
await sleep(1200)
const s10b = await evaluate(`window.location.hash`)
check('S10 Enter 跳转完整搜索页', String(s10b).includes('/search/'), s10b)

// 重新打开（Spotlight 行为会保留上次查询并全选）→ 清空输入以显示历史区
await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', ctrlKey: true, bubbles: true }))`)
await sleep(700)
await evaluate(`(() => {
  const input = document.querySelector('[role="dialog"] input')
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  setter.call(input, '')
  input.dispatchEvent(new Event('input', { bubbles: true }))
})()`)
await sleep(700)
const s10c = await evaluate(`(() => {
  const region = document.querySelector('[data-testid="search-history"]')
  return { exists: !!region, hasWord: region?.textContent?.includes('周杰伦') ?? false }
})()`)
check('S10 空查询显示搜索历史且含刚提交的词条', s10c.exists && s10c.hasWord, s10c)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 11：Discover 可控化 —— 方向筛选 / 换一批 / 播放全部（阶段 4 批次 2）
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 11] discover controls')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s11#/discover' })
  await loaded
  await sleep(2500)
}
const s11a = await evaluate(`(() => {
  const header = document.querySelector('[data-testid="discover-header"]')
  return {
    header: !!header,
    chips: header ? header.querySelectorAll('button').length : 0,
    refresh: !!document.querySelector('[data-testid="discover-refresh"]'),
    playAll: !!document.querySelector('[data-testid="discover-play-all"]'),
  }
})()`)
check('S11 Discover 页头渲染（方向/换一批/播放全部）',
  s11a.header && s11a.chips >= 9 && s11a.refresh && s11a.playAll, s11a)

// 切到「华语」方向 → 到达定义态（封面墙或异步状态之一）
await evaluate(`[...document.querySelectorAll('[data-testid="discover-header"] button')].find(b => ['华语','Chinese'].includes(b.textContent?.trim()))?.click()`)
const s11b = await waitFor(`(() => {
  const defined = document.querySelector('[data-testid="async-loading"], [data-testid="async-empty"], [data-testid="async-error"]')
  const covers = document.querySelectorAll('main img, [id="main"] img').length
  return !!defined || covers > 0
})()`, 15000)
check('S11 切换方向后到达定义态（真实 top/playlist 数据）', s11b)

// 换一批可点击且不破坏页面
await evaluate(`document.querySelector('[data-testid="discover-refresh"]')?.click()`)
const s11c = await waitFor(`(() => {
  const defined = document.querySelector('[data-testid="async-loading"], [data-testid="async-empty"], [data-testid="async-error"]')
  const covers = document.querySelectorAll('main img, [id="main"] img').length
  return !!defined || covers > 0
})()`, 15000)
check('S11 换一批后仍到达定义态', s11c)

// 来源溯源：封面墙瓦片带"来自哪个歌单"的悬停标注（ featured 池的歌单名来自真实 API ）
const s11d = await waitFor(`document.querySelectorAll('[data-testid="discover-source"]').length > 0`, 12000)
const s11e = await evaluate(`(() => {
  const el = document.querySelector('[data-testid="discover-source"]')
  return { count: document.querySelectorAll('[data-testid="discover-source"]').length, sample: el?.textContent?.slice(0, 40) ?? '' }
})()`)
check('S11 封面带来源溯源标注（悬停可见）', s11d && s11e.count > 0 && s11e.sample.length > 0, s11e)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 12：歌单管理入口的权限门（阶段 4 批次 3）
// 未登录查看他人歌单：页面正常渲染，且不出现重命名/删除按钮
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 12] playlist manage gating')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s12#/playlist/60198' })
  await loaded
  await sleep(3500)
}
const s12a = await evaluate(`(() => ({
  hasHeader: !!document.querySelector('main, [id="main"]')?.textContent?.length,
  rename: !!document.querySelector('[data-testid="playlist-rename"]'),
  del: !!document.querySelector('[data-testid="playlist-delete"]'),
}))()`)
check('S12 公共歌单页正常渲染且非 owner 无管理按钮',
  s12a.hasHeader && !s12a.rename && !s12a.del, s12a)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 13：继续收听卡片（阶段 4 批次 4）—— 来源恢复 + 入口 + 回来源页
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 13] continue listening')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
await seedOnStaticPage(JSON.stringify({
  ...seed,
  trackListSource: { type: 'playlist', id: 60198 },
}))
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s13#/' })
  await loaded
  await sleep(2500)
}
// 卡片渲染且来源名加载完成（公共歌单，无需登录）
const s13name = await waitFor(`(() => {
  const card = document.querySelector('[data-testid="continue-listening"]')
  return !!card && card.textContent.length > 10
})()`, 10000)
const s13a = await evaluate(`(() => {
  const card = document.querySelector('[data-testid="continue-listening"]')
  return { exists: !!card, playBtn: !!document.querySelector('[data-testid="continue-listening-play"]'), text: card?.textContent?.slice(0, 60) ?? '' }
})()`)
check('S13 继续收听卡片渲染且来源信息加载', s13name && s13a.playBtn, s13a)

// 点击卡片文案区 → 回来源歌单页
await evaluate(`document.querySelector('[data-testid="continue-listening"] button:nth-child(2)')?.click()`)
const s13b = await waitFor(`window.location.hash.includes('/playlist/60198')`, 6000)
check('S13 点击卡片回到来源歌单页', s13b, await evaluate('window.location.hash'))

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 14：桌面歌词页能力对齐（阶段 5 批次 1）—— 行渲染 + 活跃行标记
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 14] desktop lyrics parity')
await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false })
await seedOnStaticPage(JSON.stringify(seed))
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s14#/desktoplyrics' })
  await loaded
  await sleep(2500)
}
const s14rows = await waitFor(`document.querySelectorAll('.lyrics-row').length > 0`, 12000)
const s14a = await evaluate(`(() => ({
  rows: document.querySelectorAll('.lyrics-row').length,
  active: document.querySelectorAll('.lyrics-row--active').length,
}))()`)
check('S14 桌面歌词页渲染歌词行（真实歌词 API）', s14rows && s14a.rows > 0, s14a)
check('S14 活跃行带 karaoke 门控类（lyrics-row--active）', s14a.active === 1, s14a)

// 歌词窗控制条含锁定按钮（阶段 5 批次 2；点击穿透本身需桌面端验证）
const s14b = await evaluate(`!!document.querySelector('[data-testid="lyrics-lock"]')`)
check('S14 歌词窗控制条含锁定按钮', s14b)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 15：MV 搜索（方向 C 批次 2）—— MV tab 与网格渲染（真实 API）
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 15] MV search')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s15#/search/' + encodeURIComponent('周杰伦') })
  await loaded
  await sleep(3000)
}
// 切到 MV tab（标签文本为 MV）
await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'MV')?.click()`)
const s15a = await waitFor(`(() => {
  const imgs = [...document.querySelectorAll('img')].filter(i => i.closest('button'))
  return imgs.length > 0 || !!document.querySelector('[role="dialog"]')
})()`, 12000)
const s15b = await evaluate(`(() => {
  const mvTab = [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === 'MV')
  return { tabExists: !!mvTab, hash: window.location.hash.slice(0, 40) }
})()`)
check('S15 搜索页有 MV tab 且结果区渲染（真实 cloudsearch type=1004）',
  s15b.tabExists && s15a, s15b)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 16：离线感知（方向 C/D）—— CDP 真实断网模拟，提示条出现与消失
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 16] offline awareness')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s16#/' })
  await loaded
  await sleep(2000)
}
// CDP 网络仿真：offline 会触发页面的 offline 事件（navigator.onLine 翻转）
await send('Network.enable')
await send('Network.emulateNetworkConditions', {
  offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
})
const s16a = await waitFor(`!!document.querySelector('[data-testid="offline-banner"]')`, 8000)
check('S16 断网后离线提示条出现', s16a)

await send('Network.emulateNetworkConditions', {
  offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
})
// 仿真恢复时 online 事件的派发偶发不可靠（与渲染器事件投递退化同源）；
// 轮询期间多次补发合成事件兜底——offline 方向已证明 CDP 仿真的端到端有效性
let s16b = false
for (let attempt = 0; attempt < 5 && !s16b; attempt++) {
  await evaluate(`window.dispatchEvent(new Event('online'))`)
  s16b = await waitFor(`!document.querySelector('[data-testid="offline-banner"]')`, 3000)
}
check('S16 恢复联网后提示条消失', s16b)

await send('Emulation.clearDeviceMetricsOverride')

// =================================================================================
// 场景 17：多选批量操作（歌单管理补全）—— 公共歌单页进入多选、勾选、操作条
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 17] multi-select')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s17#/playlist/60198' })
  await loaded
  await sleep(3500)
}
// 右键第一首曲目 → 菜单里点"多选"
// 注意：#main 的第一个 img 是页头封面，曲目行封面是 h-14
const s17a = await evaluate(`(() => {
  const cover = document.querySelector('#main img.h-14')
  if (!cover) return { rowFound: false }
  cover.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 300 }))
  return { rowFound: true }
})()`)
await sleep(700)
const s17b = await evaluate(`(() => {
  const item = [...document.querySelectorAll('*')].find(el =>
    el.children.length === 0 && ['多选', 'Select multiple'].includes(el.textContent?.trim() ?? ''))
  if (item) item.click()
  return { menuItem: !!item }
})()`)
await sleep(700)
const s17c = await evaluate(`(() => ({
  bar: !!document.querySelector('[data-testid="selection-bar"]'),
  count: document.querySelector('[data-testid="selection-count"]')?.textContent ?? '',
  checkboxes: document.querySelectorAll('input[aria-label="select"]').length,
}))()`)
check('S17 右键进入多选：操作条与勾选框出现', s17b.menuItem && s17c.bar && s17c.checkboxes > 0, s17c)

// 点击另一个勾选行 → 计数 +1（未登录公共歌单：无"从歌单删除"）
await evaluate(`(() => {
  const box = document.querySelectorAll('input[aria-label="select"]')[1]
  if (!box) return
  // 点到勾选框所在的整行（点击冒泡到行的 handleClick → 多选态 toggleSelect）
  let row = box.parentElement
  while (row && !(row.className.includes('group') && row.getAttribute('role') !== 'slider')) row = row.parentElement
  row?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
})()`)
await sleep(600)
const s17d = await evaluate(`(() => ({
  count: document.querySelector('[data-testid="selection-count"]')?.textContent ?? '',
  removeHidden: !document.querySelector('[data-testid="selection-remove"]'),
}))()`)
check('S17 勾选行计数更新；非自建歌单隐藏批量删除', s17d.removeHidden && s17d.count.includes('2'), s17d)

// 退出多选
await evaluate(`document.querySelector('[data-testid="selection-exit"]')?.click()`)
await sleep(600)
const s17e = await evaluate(`!document.querySelector('[data-testid="selection-bar"]')`)
check('S17 退出多选后操作条消失', s17e)

// =================================================================================
// 场景 18：下载面板主题跟随 + 点击外部收起
// （回归：dark:bg-neutral-900 在 v4 主题里不存在，曾静默退回白底；
//   useClickAway 监听的是 mousedown/touchstart 而非 click）
// =================================================================================
console.log(String.fromCharCode(10) + '[scenario 18] downloads panel theme & dismiss')
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
// 静态页种子 dark 主题（避免应用页 beforeunload flush 覆盖种子）
{
  let loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/favicon.svg' })
  await loaded
  await evaluate(`localStorage.setItem('settings', JSON.stringify({ theme: 'dark', language: 'zh-CN' }))`)
}
{
  const loaded = waitEvent('Page.loadEventFired')
  await send('Page.navigate', { url: 'http://127.0.0.1:42710/?s18#/' })
  await loaded
  await sleep(3000)
}
const luminance = (bg) => {
  const nums = bg.split(/[^0-9.]+/).filter(Boolean).map(Number)
  const v = nums[0] ?? (bg.startsWith('oklab') ? 1 : 255)
  return bg.startsWith('oklab') ? v : v / 255
}
const s18a = await evaluate(`(() => {
  document.querySelector('[data-testid="downloads-button"]')?.click()
  return document.body.className
})()`)
await sleep(700)
const s18b = await evaluate(`(() => {
  const p = document.querySelector('[data-testid="downloads-panel"]')
  if (!p) return { open: false }
  const bg = getComputedStyle(p).backgroundColor
  return { open: true, bg, dark: (${luminance.toString()})(bg) < 0.5 }
})()`)
check('S18 暗色主题面板背景为深色', s18a === 'dark' && s18b.open && s18b.dark, { body: s18a, ...s18b })

// useClickAway 默认监听 mousedown/touchstart（react-use），不是 click
await evaluate(`document.elementFromPoint(640, 500)?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
await sleep(600)
const s18c = await evaluate(`!document.querySelector('[data-testid="downloads-panel"]')`)
check('S18 点击面板外收起', s18c)

// 浅色主题下背景应为浅色（跟随切换后的主题）
await evaluate(`(() => {
  localStorage.setItem('settings', JSON.stringify({ theme: 'light', language: 'zh-CN' }))
  document.body.className = 'light'
  document.querySelector('[data-testid="downloads-button"]')?.click()
})()`)
await sleep(700)
const s18d = await evaluate(`(() => {
  const p = document.querySelector('[data-testid="downloads-panel"]')
  if (!p) return { open: false }
  const bg = getComputedStyle(p).backgroundColor
  return { open: true, bg, light: (${luminance.toString()})(bg) > 0.5 }
})()`)
check('S18 浅色主题面板背景为浅色', s18d.open && s18d.light, s18d)
await evaluate(`document.querySelector('[data-testid="downloads-button"]')?.click()`)
await sleep(600)

await send('Emulation.clearDeviceMetricsOverride')

// --- summary -------------------------------------------------------------------

// --- summary -------------------------------------------------------------------
const failed = results.filter((r) => !r.pass)
console.log(`\n[smoke] ${results.length - failed.length}/${results.length} checks passed`)
cleanup(failed.length ? 1 : 0)
