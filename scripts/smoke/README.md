# CDP 冒烟套件

对运行中的 dev 环境做真实浏览器端到端检查：18 个场景 / 66 项断言，覆盖
播放器状态恢复、移动布局、可访问性、搜索建议、下载面板等核心路径。

> **对生产包跑冒烟的预期**：S1/S2 的 13 项探针读取 `window.player`，该实例仅在
> `import.meta.env.DEV` 下挂载（`web/states/player.ts`）。若把本脚本指向生产构建
> （如候选包 42710），S1/S2 会报 `window.player` 不存在，其余 **53/53 应全过**——
> 这不是回归；S1/S2 请对 dev 环境运行。

**零 npm 依赖**：Node 22+ 内置 WebSocket 直连 Chrome DevTools Protocol，
浏览器用系统 Edge/Chrome（当前仅支持 Windows 路径，其他平台在
`smoke.mjs` 的 `BROWSER_CANDIDATES` 里补充）。

## 运行

```bash
# 1. 启动 dev（Windows agent shell 必须去掉 ELECTRON_RUN_AS_NODE）
env -u ELECTRON_RUN_AS_NODE pnpm dev

# 2. 冷启动后先预热一次（首跑结果丢弃）——vite 按需编译与
#    netease API 冷启动的一次性 500 会污染首轮
pnpm smoke

# 3. 正式运行
pnpm smoke
```

全绿输出 `N/N checks passed`；任何 FAIL 带上下文详情。

## 场景清单

| # | 场景 | 关键断言 |
|---|---|---|
| S1 | legacy 持久化数据恢复 | 音量 0 / 进度 / shuffle 队列 / `__v` 写回 / 不自动播放 |
| S2 | 损坏 localStorage 启动 | 不白屏、默认状态、无未捕获异常 |
| S3 | 移动队列入口 | 把手渲染（旧 bug 条件写反）、点击开抽屉 |
| S4 | 未登录态 | My 页登录引导、登录弹窗自动打开、Discover 定义态、无可见 PLACEHOLDER |
| S5 | 音质选择器 | 渲染、默认 exhigh、切换持久化 |
| S6 | 下载面板 | 顶栏按钮、面板空态 |
| S7 | 响应式断点 | 900px 移动布局、缩放免刷新切换（响应式 useIsMobile） |
| S8 | 移动导航与主题 | 顶栏全页面、返回按钮、主题三态持久化 |
| S9 | 可访问性 | viewport 可缩放、slider/switch 语义、dialog + Escape |
| S10 | 搜索建议与历史 | 真实 suggest API、Enter 跳转、历史区 |
| S11 | Discover 控件 | 方向筛选（真实 top/playlist）、换一批 |
| S12 | 歌单权限门 | 非 owner 无管理按钮 |
| S13 | 继续收听 | 来源卡片渲染、点击回来源页 |
| S14 | 桌面歌词 | 歌词行渲染、活跃行门控、锁定按钮 |
| S15 | MV 搜索 | MV tab 与真实 cloudsearch(type=1004) 结果区 |
| S16 | 离线感知 | 断网出现离线提示条，恢复联网消失 |
| S17 | 多选批量 | 右键进入多选、计数更新、非自建歌单隐藏批量删除 |
| S18 | 下载面板主题与收起 | 暗/浅色 computed 背景、点击面板外收起 |

## 改动本脚本前必读

`docs/ai/backlog.md` §19–20 记录了全部排障经验，要点：

1. **异步断言一律用 `waitFor` 条件轮询**，不要用固定 sleep——高负载下
   整树重挂载（布局切换/弹窗退出）远超 1s
2. **键盘事件用 CDP `Input.dispatchKeyEvent`**（可信管道），并先
   `Page.bringToFront` + 显式 `focus()`——JS 合成 keydown 对 React
   根监听器投递不可靠，headless 下 document 可能无焦点
3. 鼠标交互用 DOM `.click()` 可靠；React 受控输入用原生 setter +
   `input` 事件
4. **hash 导航不重挂载文档**——需要特定布局/干净上下文时带 query
   强制整页加载（`?s7#/`）
5. 种子 localStorage 必须在**同源静态页**（favicon.svg）写入再导航进
   应用——运行中的应用会在 beforeunload 用 persist flush 覆盖种子
6. 渲染器防节流 flags 与中段浏览器重启已内置，勿删

## 添加新场景

在 `// --- summary ---` 之前追加：设置视口 → （必要时）静态页种子 →
带 query 整页加载 → `waitFor` 轮询断言 → `check(name, cond, detail)`。
组件侧配合 `data-testid`（现有例子见 SearchModal / DownloadsButton /
ContinueListening）。
