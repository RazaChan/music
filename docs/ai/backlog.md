# 已知债、已知红、已知禁区 — R3PLAYX (music)

> 生成：2026-11-25，只读测绘。
> **用途**：防止 agent（或未来的你）去"修"一个没人打算修的东西，或者在不知情的情况下踩红线。
> **未验证**：本次没有执行 `pnpm build` / `pnpm test` / 启动应用，所以"本来就红"的部分只记录了**结构事实**，实际红灯状态待第一次跑测试后补。

产品定位、体验设计原则与分阶段特性路线见 [`../product/vision-design-and-roadmap.md`](../product/vision-design-and-roadmap.md)。本文继续负责具体技术债、验证记录与工程禁区，避免两处重复维护。

## 1. `CLAUDE.md` 版本信息校准（已完成）

2026-12-10 已随 PR #5（`30b6f93`）完成校准：更新版本、运行要求与包目录说明，保留原结构。下表为校准前的历史对照，不是当前待办。

| CLAUDE.md 旧描述 | 校准时的实际版本 | 依据 |
|---|---|---|
| Electron 28 | **^43.4.0** | `packages/desktop/package.json` devDeps |
| React 18 | **^19.2.8** | `packages/web/package.json` deps |
| Vite 4 | **^7.3.6** | 同上 devDeps |
| Fastify 4 | **^5.12.0** | desktop / server 两处 |
| Prisma（无版本） | **^6.19.3** | `packages/server/package.json` |
| Tailwind CSS（无版本） | **^4.3.3**，CSS-first，走 `@tailwindcss/vite` | `packages/web/package.json` |
| Node >= 16，推荐 18.12.1 | **>= 22.12** | 根 `package.json` engines |
| v2.7.6 Beta | **2.8.0** | 根 `package.json` |
| shared 是最先构建的包 | **shared 没有 package.json，无构建步骤** | `packages/shared/` |

## 2. 双份路由实现需要同步修改

`desktop/main/appServer/routes/` 与 `server/src/routes/` 同构但**不共享代码**（详见 `architecture.md` 第 6 节）。改其中一个接口的形状，另一个大概率要跟。

**这是本项目最容易漏的地方**：没有编译期约束能提醒你，只有跑起来才发现另一头 404。

**安全做法**：任何触及 `routes/netease/*` 或 `routes/apple-music/*` 的改动，影响面清单里必须显式列出"另一个实现是否要同步"。

## 3. 跨包依赖主版本不一致

| 依赖 | desktop | web | 风险 |
|---|---|---|---|
| `@tanstack/react-query` | ^4.44.0 | ^5.101.4 | **v5 有破坏性 API 变更**（`useQuery` 签名、`cacheTime`→`gcTime` 等）。两套语义并存，从 web 抄代码到 desktop 会静默错 |
| `vitest` | ^0.26.3 | ^4.1.10 | 配置项、mock API、`--ui` 行为差异大；desktop 的测试写法不能照搬到 web |

**处理建议**：暂时别动。要统一就单独开一个 PR 只做这件事，且必须先补测试——现在测试总量只有 5 个文件，没有护栏的升级等于赌博。

## 4. 测试覆盖极薄

> **基线实测（2026-11-25 20:51）**：两个包现有测试**全绿**，但覆盖极薄。

| 包 | 测试结果 | 说明 |
|---|---|---|
| `web` | **3 文件 / 25 用例，全绿**（2.03s） | 只覆盖工具函数，**零组件/零业务逻辑测试** |
| `desktop` | **2 文件 / 11 用例，全绿**（1.83s） | 都是安全相关的小函数 |
| `server` | **0 个，且 package.json 里没有 test 脚本** | 未验证 |

**含义**：`player.ts`（772 行）、`ipcMain.ts`（393 行）、`CoverRowVirtual.tsx`（510 行）这三个高危文件**没有一行测试**。任何重构前必须先补特征测试，否则没有验证手段。

**优先级建议**：`player.ts` 的队列推进与音质回退逻辑 > `IpcChannels` 三处一致性 > `cache.ts` 的写入/清理路径。

### 4b. 类型检查基线：web 干净，desktop 本来就红

> 这是最重要的一条"本来就红"——不记下来，下一步一定有人去"修"它。

| 包 | `pnpm test:types` 结果 |
|---|---|
| `web` | **0 error**（干净，可作为回归基线） |
| `desktop` | **34 error / 6 文件**（失败） |

desktop 的 34 个错误分布：

| 文件 | 数量 | 性质 |
|---|---|---|
| `main/youtube.ts` | 16 | 第三方库类型缺失/API 漂移 |
| `scripts/build.main.ts` | 9 | 构建脚本，esbuild 类型收紧 + 隐式 any |
| `main/touchBar.ts` | 3 | 隐式 any（回调参数） |
| `main/db.ts` | 3 | 泛型推断退化（`unknown` 赋给 `TablesStructures[T]`） |
| `scripts/build.sqlite3.ts` | 2 | 隐式 any |
| `main/ipcMain.ts` | **1** | **真实缺陷，见下** |

**不要做的事**：不要为了让 desktop 变绿而顺手改这 34 处。它们是既存状态，改动的风险不等于收益。要修就单独开一个 PR，一次只修一类。

### 4c. `ipcMain.ts:376` 是一处真实的静默失效（类型基线抓到的）

```ts
// packages/desktop/main/ipcMain.ts:375-377
handle(IpcChannels.GetPlatform, event => {
  event.returnValue = getPlatform()
})
```

- 用的是 `handle`（对应渲染端的 `invoke`），但写的是 `event.returnValue`——`returnValue` 属于 `ipcMain.on` 的 `IpcMainEvent`，`IpcMainInvokeEvent` 上没有这个属性。`handle` 的返回值只取回调的 `return`，而这里回调没有 `return`。
- 渲染端 `web/hooks/useOSPlatform.ts:21` 确实在等返回值：`await window.ipcRenderer?.invoke(IpcChannels.GetPlatform)`。

**影响面**：`useOSPlatform()` 在桌面端会拿到 `undefined`，然后回落到 `detectPlatform()`（UA 判断，`:7-18`）。所以**不崩、不报错，只是静默降级**。UA 判断在 Electron 43 下大概率仍能猜对，因此这个 bug 至今没被发现。

**建议改法**（低风险，一处）：

```ts
handle(IpcChannels.GetPlatform, () => getPlatform())
```

**验证方式**：改完 `pnpm test:types --filter desktop` 的该条错误消失；再在桌面端打印 `useOSPlatform()` 确认拿到 `win32`。注意此时 desktop 仍有 33 个既存错误，不要误以为"修好了就全绿"。

## 5. 安全红线（近期修复确立，不要回退）

来自提交 `b19cdb4 fix(security): sanitize description HTML and contain local audio-cache route`：

| 红线 | 守护测试 | 别做什么 |
|---|---|---|
| 歌单/专辑 `description` 的 HTML 必须净化后再渲染 | `web/test/utils/sanitizeHtml.test.ts` | 不要为了"显示更完整"去掉 `DOMPurify` 那层 |
| 本地音频缓存路由必须收敛在指定目录内 | `desktop/test/cacheAudioPath.test.ts` | 不要放开路径拼接，不要接受前端传入的任意路径 |
| 本地服务只接受 loopback 主机 | `desktop/test/loopbackHostCheck.test.ts` | 不要把 `registerLoopbackHostCheck` 去掉或放宽到 `0.0.0.0` |

**这三处属于"改之前先问"级别**，不是"顺手优化"级别。

## 6. 遗留物与噪音目录

| 项 | 状态 | 建议 |
|---|---|---|
| `package-lock.json`（96KB） | 与 `pnpm-lock.yaml` 并存 | 疑似遗留。**先确认没有 CI 依赖它**再删，删的时候单独一个 commit |
| `.zread/wiki/` | 旧工具生成的文档快照 | 事实不可信。要么删，要么在目录里放个 README 标明"历史快照，勿引用" |
| `.qoder/repowiki/wiki_plan.yaml` | 只有规划，没有生成产物 | 想用 Repo Wiki 就按规划跑一次；不想用就删，别留着误导 |
| `tmp/`（722 文件） | better-sqlite3 二进制 + Electron userData | 已在 `.gitignore`，不要提交 |
| `CLAUDE.md` 与 `.qoder/repowiki/wiki_plan.yaml` 并存 | 两份都在描述架构 | 以 `docs/ai/` 为准，`CLAUDE.md` 收敛为"命令 + 禁区 + 指针" |

## 7. 脆弱的外部依赖

- `@neteasecloudmusicapienhanced/api`：网易 API 的非官方增强版，接口形状随上游变。
- `@unblockneteasemusic/server`：用于绕过区域限制，随时可能失效。
- `ytdl-core ^4.11.5`：YouTube 下载库，上游长期不稳定，且与 YouTube 侧变更强耦合。

**含义**：这三处出问题，大概率不是本项目的 bug。排查顺序应该是"上游变了 → 降级/替换"，而不是"改我们的调用代码"。

## 8. 基线记录（2026-11-25 20:51 实测）

已执行：

```bash
pnpm --filter web exec vitest run          # 3 文件 / 25 用例 全绿  2.03s
pnpm --filter desktop exec vitest run      # 2 文件 / 11 用例 全绿  1.83s
pnpm --filter web test:types               # 0 error
pnpm --filter desktop test:types           # 34 error（既存，见 4b/4c）
```

未执行（下次开工补）：

- [ ] `pnpm install` 在 Node 22.22.2 下是否干净通过（`post-install` 会编译 better-sqlite3 + 生成 Prisma client）
- [ ] `pnpm build` 全链路是否绿
- [ ] `pnpm dev`（桌面）能否起来、`42710` 是否可访问
- [ ] `server` 包在无 test 脚本下的实际验证方式（可能只能手工启动）
- [ ] `pnpm lint` 的实际红灯情况

**两个操作层面的坑（实测）**：

1. `pnpm test --filter <包>` 会进 watch 模式，在脚本/CI 里必须写 `pnpm --filter <包> exec vitest run`。
2. `vitest run --reporter=basic` 在 vitest 4 下会直接崩（`basic` reporter 已移除），用默认 reporter 或 `--reporter=dot`。

跑完之后，把结果回填到第 4 节与本节——这才是 `docs/ai/` 应有的闭环。

## 9. 特征测试落地记录（2026-11-25 20:54）

新增 `packages/web/test/utils/player.queue.test.ts`，**25 个用例**，锁住 `player.ts` 的纯逻辑部分：

| 覆盖范围 | 用例数 | 锁住了什么 |
|---|---|---|
| 队列推进（Off / On / One / 边界） | 8 | `_nextTrackIndex` / `_prevTrackIndex` 的全部现有语义，含"第一首的上一首返回 0 而不是 undefined"这种反直觉行为 |
| trackID 读写 | 4 | TrackList 与 FM 两种模式的取值来源；写入时**同时改两处**的既有约定 |
| progress / volume | 3 | Loading 态 progress 恒为 0；volume clamp 到 0–1 |
| `_fetchAudioSource` | 4 | 126.net 的 http→https；非 126.net 不动；两条失败路径 |
| 队列编辑 | 6 | `addToNextPlay` / `addToFirstPlay` 的插入位置与去重 |

**结果**：web 包测试从 `3 文件 / 25 用例` → `4 文件 / 50 用例`，全绿；`test:types` 仍 0 error。

**反向验证已做**：把 `RepeatMode.Off` 的 `return this._trackIndex + 1` 改成 `return this._trackIndex`，测试立刻 3 处失败（含 `addToNextPlay` 的连带影响），还原后恢复全绿。**说明这组测试真的能抓到回归，不是摆设。**

### 9a. 三个开放问题（测出来了，但不擅自改）

> **2026-11-27 更新：①②③ 已全部按目标行为修复**，见第 10 节。下面保留原始记录作为决策依据。

#### ① Shuffle 模式没有在队列推进里处理

`_nextTrackIndex` / `_prevTrackIndex` 的 `switch` 只写了 `Off` / `On` / `One`，`RepeatMode.Shuffle` 和 `RepeatMode.ShuffleOff` 落空 → 返回 `undefined`。

但 UI 侧的 shuffle 按钮（`web/components/PlayingNext.tsx:96`）只调用 `shufflePlayList()`，**并不设 `repeatMode`**；只有 IPC 的 `Repeat` 通道（`web/ipcRenderer.ts:57-62`）会在收到 Shuffle 时调 `shufflePlayList()`。

**两条路径不一致**：如果 `repeatMode` 真的被设成 `Shuffle`，`nextTrack()` 会走「没有下一首了 + 暂停」分支。需要人工确认哪个是意图：是"shuffle 只重排列表、repeatMode 保持 Off/On/One"，还是"repeatMode 应该设成 Shuffle、队列推进需要补 case"。

现状已被测试锁定（`Shuffle / ShuffleOff 未被 switch 处理，返回 undefined`），改之前先看那条用例。

#### ② `addToNextPlay` 在最后一首时会插到队首

```ts
// player.ts:566 / :569
this.trackList.splice(Number(this._nextTrackIndex), 0, trackID)
```

列表末位时 `_nextTrackIndex` 是 `undefined`，`Number(undefined)` 为 `NaN`，而 `splice(NaN, 0, x)` 等价于插到下标 0 —— **"下一首播放"变成了"置顶播放"**。

期望行为大概是追加到末尾。已有用例锁住现状（`addToNextPlay 在最后一首时被插到队首`），修的时候让它先失败。

#### ③ `_fetchAudioSource` 两条失败路径返回不同 falsy 值

- 接口无数据 → `{ audio: undefined }`
- 接口抛错 → `{ audio: null }`

调用方统一用 `if (!audio)` 判断（`player.ts:343`），所以目前无影响。但**任何改成 `audio === null` 的判断都会漏掉前者**。两条路径都已锁定。

### 9b. 还没测的部分（下一批候选）

`player.ts` 还剩这些高风险但耦合较深、需要先做接缝的区域：

- `_playTrack` / `_playAudio`：依赖 `fetchTracksWithReactQuery` + Howler 实例，需要把"取元数据 → 取流 → 播放"三段拆开才能单测
- `_scrobble` 的阈值判定（`progress > dt/1000/3`）——逻辑可测，但要伪造 `track.dt` 与 `trackListSource`
- `nextTrack()` 的完整副作用链（`_setStateToLoading` → `_scrobble` → `pause` → `_playTrack`）
- `shufflePlayList()`：依赖 `lodash.random`，需要固定随机源才能断言洗牌结果；当前只断言了"能来回切换"

## 10. 播放器三件套落地记录（2026-11-27）

产品路线 `docs/product/vision-design-and-roadmap.md` 阶段 1 第一批：状态可靠恢复、队列边界修复、音源失败生命周期。

### 交付内容

**新增 `web/utils/playerState.ts`**：持久化状态的逐字段校验（sanitize）。非法字段单独丢弃而非整体拒绝；音量 0（静音）合法保留；无 `__v` 的 legacy 数据与更新版本的数据按字段形状尽力恢复。`Player` 新增 `__v` 字段随序列化写入。

**`web/utils/player.ts` 修复**：

| 问题 | 原行为 | 现行为 |
|---|---|---|
| init() truthy 检查 | 音量 0 丢失、进度/原始队列不恢复 | 经 sanitize 逐字段恢复，音量走 setter 同步 Howler |
| init() 笔误 | `if (params.state) this.trackList = params.state` | 已删除（sanitize 不读 state） |
| shuffle 恢复 | 调 `shufflePlayList()` 重洗，originTrackList 未恢复时**清空队列** | 直接还原已洗好的 trackList + originTrackList，不重洗 |
| 进度恢复 | `_playAudio` 开头清零，从不恢复 | `_pendingSeek` 机制：load 后一次性 seek，保持只加载不自动播 |
| RepeatMode.Shuffle/ShuffleOff | next/prev switch 落空返回 undefined | Shuffle 按 On 环绕、ShuffleOff 按 Off 不环绕（9a① 的决策：列表已被物理洗牌） |
| addToNextPlay 末首 | `splice(NaN,0,x)` 插到队首 | 追加到队尾（9a②） |
| playTrack 找不到歌曲 | `_trackIndex=-1`，state 永久卡 Loading | 前置检查，toast 后直接 return，不打断当前播放 |
| _fetchAudioSource 失败 | 无数据 → undefined，抛错 → null | 统一返回 null（9a③） |
| Howler 错误回调 | 只注册 onend，加载失败无兜底 | onloaderror/onplayerror → 每曲目重试一次（重取 URL 应对过期）→ 连续失败计数（成功 load 清零）→ 达 min(列表长度,10) 上限后 pause + 提示，不再无限跳歌 |
| _playTrack fetch 失败 | state 停留 Loading | 回到 Ready |
| 无音源分支 | toast + 裸 nextTrack()（On 模式整列不可播会无限循环） | 走统一 `_handlePlaybackFailure` 入口（含竞态守卫：过期回调按 trackID 忽略） |

**注意**：`_playAudioViaHowler` 里 Howl 的 `volume: 1` 是**正确**的——Howler 全局音量 × 实例音量相乘，音量经 setter 写入全局；实例若再设为用户音量会变成 v²。不要"修"它。

### 测试与基线变化

- web 测试：`4 文件 / 50 用例` → **`7 文件 / 86 用例`，全绿**。
  - 新增 `playerState.test.ts`（19）、`player.restore.test.ts`（6）、`player.failure.test.ts`（11）。
  - `player.queue.test.ts` 中 3 个"锁定错误行为"用例改为锁定目标行为，新增 1 个末首去重用例。
- `pnpm --filter web test:types`：**0 error**（保持基线）。
- lint：`player.ts` / `states/player.ts` 维持 HEAD 既存错误（10 + 2 个），本次改动**零新增**。
- 既存 lint 错误按计划不在本批处理。

### 浏览器冒烟（2026-11-27，17/17 通过）

MCP 浏览器桥不可用，改用**零依赖方案**：headless Edge + Node 内置 WebSocket 直连 CDP（脚本在 `%TEMP%/smoke-player-restore.mjs`，可复用）。两个场景：

1. **legacy（无 `__v`）数据恢复**：音量 0、进度 42、shuffle 队列与 originTrackList、repeatMode 全部恢复；不自动播放；`__v=1` 实例与持久化写回均生效。
2. **损坏 JSON 启动**：应用正常启动、默认状态、无未捕获异常。

**冒烟抓到并已修复的两个单测盲区**：

| 问题 | 修复 |
|---|---|
| 损坏的 localStorage JSON 会让模块级 `JSON.parse` 抛异常**打爆启动**（既存缺陷） | `parsePersistedPlayerState()` 包裹解析，损坏返回 `{}`；`states/player.ts` 接入 |
| 恢复加载（autoplay=false）失败后的失败推进走 `nextTrack()` 默认 autoplay=true，**启动时自动出声**；且静默加载完成后 state 卡 Loading | autoplay 意图贯穿 `nextTrack → _playTrack → _playAudio`（含 FM 分支）；load 回调中 `!autoplay && Loading → Ready` |

冒烟注意事项：种子数据必须在**同源静态页面**（favicon.svg）上写入再导航进应用——直接在应用页写 localStorage 会被 `beforeunload` 的 persist flush 覆盖。

### 9a 开放问题的最终决策

1. **Shuffle 语义**：列表已被 `shufflePlayList()` 物理洗牌，队列推进把 Shuffle 当 On（环绕）、ShuffleOff 当 Off（不环绕）。IPC Repeat 通道设 Shuffle 后按下一首不再坏。
2. **末首"下一首播放"**：追加队尾。
3. **falsy 不一致**：统一 null。

### 下一步候选（阶段 1 剩余 P0）

- 移动队列打开入口（`PlayerMobile.tsx:78` 渲染条件写反）
- 曲目激活规则统一（仅 `TrackList.tsx` 有移动端单击分支，其余 8 处硬编码双击）
- 账号切换 / 登出的 React Query 缓存清理（`useUser.ts` logout 只 refetch 账号 query）
- 301 未登录的 logout 接线（`request.ts:37` 被注释）
- 无效设置清理（`unlock`、`keyboardShortcuts.localEnabled`）

## 11. 阶段 1 第二批落地记录（2026-11-27）

路线文档阶段 1 剩余 P0：移动队列入口、曲目激活规则统一、会话清理、301 接线、无效设置清理。

### 交付内容

**移动队列断链修复**：`PlayerMobile.tsx` 把手渲染条件写反（只在队列已打开时渲染、点击仍是设为 true），改为 `!mobileShowPlayingNext` 时渲染 + 点击打开；`PlayingNextMobile` 加 `data-testid` 供验证。

**曲目激活规则统一**（新增 `web/utils/trackActivation.ts`）：

- 规则（产品决策）：触屏/移动布局单击播放；桌面双击播放；键盘 Enter 播放；右键统一菜单
- 应用到全部 8 处曲目行：`TrackList`、`TrackListVirtual`、`Track`（My 三页共用行）、`PlayingNext`（含移动抽屉）、`Daily`、`Recent`、`Cloud`、`ArtistSongs`、`Popular`、`Search`
- 行元素补 `tabIndex` + `onKeyDown` + `focus-visible` 底色；`PlayingNext` 右键补上了缺失的 `preventDefault`
- 断点 768 收敛为单一真源：`common.ts` 的 `MOBILE_BREAKPOINT` / `isMobileViewport()`，`useIsMobile` 与激活规则共用

**会话清理**（新增 `web/utils/session.ts`）：

- `teardownLocalSession()`：清 Cookie + 结算感知地清空 React Query 缓存 + 桌面端账号，3s 节流防并发 301 风暴
- `useUser.logout` 改走该模块（原来只 refetch 账号 query，用户数据缓存全残留）
- `request.ts` 的 301 拦截器接线（原 logout 被注释）：**异步延迟**执行，避免在查询自己的 rejection 链里清理自己

**无效设置清理**：删除 `settings.unlock`（含 i18n 两个 key）与 `keyboardShortcuts.localEnabled`（interface.d.ts + defaultSettings）——两者均零消费方。

### 冒烟抓到并已修复的实现陷阱（重要，勿回退）

**React Query 缓存清理不能 cancel 进行中的查询**：`queryClient.clear()` / `cancelQueries()` 会让 in-flight 查询的 retryer promise 以 `CancelledError` 拒绝，且无人接管（读了 query-core 源码确认：`Query.cancel` 只给 `this.promise` 挂 catch，destroy 路径的 rejection 仍可能逃逸）→ 未处理的 rejection 刷屏。正确做法是 session.ts 里的**结算感知移除**：已结算的直接 `cache.remove()`，进行中的订阅 cache 事件等结算后移除。同理，301 拦截器里必须 `setTimeout` 延迟清理，否则会在查询自己的 rejection 链里清理自己。

### 测试与验证

- 单测：`7 文件 / 86 用例` → **`10 文件 / 96 用例` 全绿**（trackActivation 7、session 3）
- CDP 冒烟（复用 `%TEMP%/smoke-player-restore.mjs`）：**20/20**，新增场景 3——移动视口（390px）下队列把手渲染、初始关闭、点击打开
- `test:types` 0 error；lint 全部改动文件**零新增**（request.ts 3→2、useIsMobile 1→0 反而改善）
- 注意：冒烟期间发现 `pnpm dev` 重启后需重新等 42710 起来再跑脚本

## 12. 阶段 1 第三批落地记录（2026-11-27）—— 阶段 1 完成

统一异步状态（加载 / 空 / 错误重试 / 未登录），阶段 1 最后一项。

### 交付内容

**新增 `web/components/AsyncState.tsx`**：`AsyncLoading` / `AsyncEmpty` / `AsyncError`（沉淀自 Search 页 SectionError 模式）/ `PleaseLogin`（按钮打开全局登录弹窗），均带 `data-testid`。i18n `common` 节新增 `loading/empty/error/retry/please-login-hint`，按钮复用 `auth.login`。

**接线**：

| 位置 | 原状 | 现状 |
|---|---|---|
| `My.tsx` | 未登录分支被注释，`PleaseLogin` 是空组件 | `useIsLoggedIn()` 为 false 时渲染真实登录引导；加载中仍渲染内容骨架（该 hook pending 时返回 true），避免登录用户看到引导闪烁 |
| `Discover.tsx` | 无加载/空/错误态，失败时静默空墙 | isPending → AsyncLoading；isError → AsyncError+重试；空数组 → AsyncEmpty |
| `TrackListHeader/Info.tsx` | 加载时**可见**的 "PLACEHOLDER" 文本 | 骨架条（animate-pulse + text-transparent，对齐 ArtistInfo 既有模式） |
| `TrackList.tsx` 占位行 | 可见 "PLACEHOLDER1234567" | 骨架条 |
| `Search.tsx` SectionError | 本地实现 | 改用共享 AsyncError（去重） |
| `Login.tsx` | — | 弹窗加 `data-testid='login-modal'` |

Artist 头部的占位原本就是隐形骨架（text-transparent），未动；VideoPlayer 的占位同理未动。

### 验证

- 单测 10 文件 / 96 用例全绿；`test:types` 0 error
- CDP 冒烟 **24/24**：新增场景 4——未登录 My 页显示登录引导 + 登录弹窗自动打开（既有行为保持）；Discover 到达定义态（实测加载出 97 张封面）；全页无可见 PLACEHOLDER 文本
- lint：改动文件零新增（My.tsx 3→0）
- 冒烟脚本经验：hash 路由导航不触发 `Page.loadEventFired`，用导航 + 定时等待

### 阶段 1 完成度对照（路线文档验收标准）

- ✅ 重启恢复队列/曲目/进度/音量/随机状态（§10，冒烟 S1）
- ✅ 音源失败有定义明确的反馈与回退，不无声卡死、不无限跳歌（§10，失败生命周期）
- ✅ 各页面同一曲目操作符合统一交互契约（§11，移动单击/桌面双击/键盘 Enter）
- ✅ 移动队列可打开、操作、关闭（§11，冒烟 S3）
- ✅ 账号切换不泄漏上一账号 UI 数据（§11，结算感知缓存清理）
- ✅ 统一未登录/加载/空/错误状态（本节，冒烟 S4）

## 13. 阶段 2 第一批落地记录（2026-11-27）—— 音频缓存契约收敛

路线文档阶段 2 前置批次（用户决策：缓存契约优先、桌面优先）。为批次 2（音质选择 UI）铺路。

### 交付内容

**Audio 表 schema 升级（两端 db.ts + init.sql）**：新增 `level` 列、主键改为 `(id, level)`。不走 `migrate()` 机制（其版本语义从未被实测），改在 `initTables()` 内做 table_info 特性检测 + 事务内重建表；legacy 行补 `level='exhigh'`（与历史请求一致）。判定与 SQL 抽为纯函数 `utils/audioSchema.ts`（desktop 有单测）。

**DB.update() 实装（desktop 原为空实现）**：参数化 SET、过滤 undefined；命中缓存时 `queriedAt` 更新从此生效（LRU 地基）。新增 `findAudio(id, level)` 精确查询与 `findBestAudio(id)` 降级查询。**注意**：`upsert/upsertMany` 改为显式列名——原位置 VALUES 在复合主键新列序下会把数据写错列。

**缓存查找与 DTO（两端路由）**：按 `(id, level)` 精确命中，未命中降级到该曲目最高码率缓存；命中 DTO 的 `level` 用真实存储值（原硬编码 `'standard'`）。桌面失败回退 `send(undefined)`（空响应体）对齐为服务端的 `?? {code:500,...}` 兜底。

**真实 Range 流式（两端 cache.ts）**：`parseRangeHeader` 纯函数（desktop 10 个单测）+ `fs.createReadStream`；200 全量 / 206 分段（正确 Content-Range/Content-Length）/ 416。替换原"整文件 readFileSync + 假 206"。`resolveCacheAudioPath` 安全红线保持在校验链最前。

**流式落盘（两端 setAudio）**：multipart 流 → 临时文件 → `parseFile` → 重命名 → 写库（含 level），不再 `toBuffer()` 整文件驻留内存；元数据解析失败按 unknown 容错（两端对齐）；**bitrate 四舍五入取整**——原浮点码率会生成 `{id}-320000.04.mp3` 这类文件名，读取时过不了白名单正则（潜在 bug 修复）。

**Unblock 缓存读修复（两端）**：调用方改传 `{id}`（原传 number 永不命中）；命中 DTO 改为 `{code, data:[{url}]}`（原返回 `album` 字段的错形状）。此前该表只写不读、持续累积死数据。

**IPC 与缓存管理**：`GetAudioCacheSize` 从 `on`+异步 `returnValue`（sendSync 拿不到值）改为 `handle` 返回 string；新增 `ClearAudioCache`（删 audio_cache 全部文件 + 清 Audio 表）；`ClearAPICache` 不再 truncate Audio（消除孤儿文件来源）；IpcChannels 三处同步。设置页 General 新增「缓存」区块（仅 Electron 渲染）：音频缓存占用显示 + 清除、API 缓存清除。

**level 写入链**：`player._cacheAudio` 从音源响应取实际 level → `r3play.cacheAudio` 加参数 → POST query → 入库。

### 验证

- desktop vitest：4 文件 / 22 用例全绿（+audioRange 10、audioSchema 3）；web 96 用例不回归
- 类型：web 0 error；desktop 维持 34 基线（新增的两个 findAudio/findBestAudio 已补 as 断言回落）；server `tsc --noEmit` 0 error
- lint：全部改动文件零新增，其中 4 个文件因删死代码反而减少
- **curl 端到端（桌面 dev，vite 代理 → appServer）**：POST 流式缓存写入 200；`level=exhigh` 命中且如实上报；`level=standard` 降级命中 exhigh 并如实上报；Range 0-1023 → 206/1024 字节/Content-Range 正确；无 Range → 200 全量；后缀 -100 → 206/100 字节；越界 → 416 `bytes */8192`；全量与分段内容均与源字节一致；命中后 DB `queriedAt` 实际更新；dev DB 的 schema 升级在 Electron 重启时自动完成
- CDP 冒烟 24/24 回归通过

### 注意事项

- dev 环境 vite 代理路径是 `/r3playx/`（appName 小写），桌面 appServer 在 dev 下由 30001 承载——curl 验证时别打成 `/r3play/`
- 双实现新漂移点已消除：桌面回退兜底、元数据容错；仍为平台差异的：源列表 / cookie 来源 / YouTube 链（见 §12 前的对照表，桌面优先决策下保留）
- server 端无测试基建，audioRange/audioSchema 为 desktop 测试覆盖的同构副本，改动需两端同步

## 14. 阶段 2 第二批落地记录（2026-11-27）—— 音质选择与真实音质展示

### 交付内容

**音质设置**：`settings.audioQuality`（默认 `exhigh` 保持既有行为），Settings → Player 新增选择器（标准 128K / 极高 320K / 无损 / Hi-Res；不含上游不认识的 `higher`）。切换时调 `player.reloadAudioSource()` **立即生效**：重新按新档位取流，经 pendingSeek 机制恢复进度，保持播放/暂停状态。

**level 全链路**：`player._fetchAudioSource` 按 `settings.audioQuality` 请求（React Query 的 queryKey 含 params 整体，切档位不会命中旧响应缓存）；`_cacheAudio` 的二次取流带相同档位，保证入库的 br/level 是该文件的真实值（批 1 的 `(id, level)` 缓存键从此真正分档）。

**真实音质展示**：`_fetchAudioSource` 返回新增 `quality: { level, br, source }`（上游按权益自动降级后的真实档位；缓存命中时为缓存档位；替代源无 level）；成功取流后落到 `player.audioQuality`，切歌时清空。桌面播放器曲目卡（NowPlaying/Info）新增音质徽标：`320K · 320kbps` 样式，无 level 时显示"替代音源"。

**权益回退策略**：依赖上游天然行为（请求无损但无权益时返回实际可用档位），产品侧如实展示实际档位而非请求档位——这正是徽标的价值。网络状况自动降级不做（过度工程）。

### 验证

- 单测 **11 文件 / 102 用例**全绿：新增 `player.quality.test.ts` 6 用例（档位传递、权益降级如实记录、切歌清空、播放中重载保持进度与状态、暂停中重载不自动播、无曲目不做事）；`_fetchAudioSource` 既有断言补 quality 字段
- `test:types` 0 error；lint 零新增
- CDP 冒烟 **27/27**：新增场景 5——设置页选择器渲染、默认 exhigh、切换 lossless 持久化到 localStorage（分类名随语言变化，选择器需兼容 zh/en）
- 三个 player 测试文件补 settings mock（player.ts 新增 settings 依赖）

### 注意

- 缓存命中响应的 `source` 字段（netease/youtube/unknown）目前只进 player.audioQuality，徽标暂不展示来源——留待后续按需展示
- 移动端播放器无音质徽标（空间受限，桌面优先）

## 15. 阶段 2 第三批落地记录（2026-11-27）—— 显式下载管理（阶段 2 完成）

### 交付内容

**真实格式文件名**：`download.ts` 重写——扩展名取音源响应的 `type`（真实编码），缺失时从 URL 推断，兜底 mp3；不再一律 `.mp3`。请求带 `settings.audioQuality` 档位。

**任务管理（`states/downloads.ts`，valtio）**：任务以 trackID 为键（同曲目去重），状态机 downloading/completed/failed/cancelled，进度 loaded/total，完成后记录 savedPath。纯函数动作（upsert/progress/status/clear）有 7 个单测。

**桌面端（主进程流式下载）**：新增 `main/downloader.ts`——Electron `net.request` 流式写盘到 `userData/downloads`，PassThrough 计数 + 200ms 节流推送 `AudioDownloadProgress` IPC；取消经 `CancelAudioDownload` → abort + 清理部分文件；完成可 `ShowItemInFolder` 定位 / `OpenDownloadsFolder` 打开目录。文件名经 `sanitizeDownloadFilename`（控制字符/保留字符/结尾点/长度）+ `resolveDownloadPath`（目录逃逸兜底）双重校验，9 个单测。**红线同款模式：校验先于任何 fs 写操作。**

**Web 端**：fetch reader 流式读取（进度可见）→ blob → 浏览器接管保存；AbortController 取消；跨域失败退化为裸链（标记完成）。进度经 `ipcRenderer.ts` 的 AudioDownloadProgress 监听进 store（桌面）。

**UI**：顶栏新增下载按钮（进行中任务数角标）+ 任务面板（进度条 / 取消 / 重试 / 打开所在文件夹[桌面] / 打开下载目录[桌面] / 清空已完成）。i18n 新增 `downloads` 节。

### 验证

- 单测：web **12 文件 / 109 用例**（+downloads 7）、desktop **6 文件 / 40 用例**（+downloadFilename 9）全绿
- 类型：web 0 error；desktop 34 基线（Electron IncomingMessage 类型不完整需 as Readable，已注）；lint 零新增
- CDP 冒烟 **29/29**：新增场景 6——桌面视口下顶栏下载按钮渲染、面板展开空态
- 冒烟经验（两条，后续写脚本注意）：
  1. **headless Edge 默认窗口宽 750px ≤ 768 断点 → 落入移动布局**，桌面顶栏类断言必须先 `setDeviceMetricsOverride`
  2. **应用布局在文档加载时定型**（useIsMobile 非响应式），改视口后 hash 导航不会重挂载——需带 query 强制整页重载

### 阶段 2 完成度对照

- ✅ 音质：选择器 + 实际音质展示 + 权益降级如实上报（§14）
- ✅ 自动缓存：缓存键含音质、真实 Range、queriedAt/LRU 地基、容量可见与清理入口（§13）
- ✅ 显式下载：任务列表、进度、取消、重试、真实格式、存储位置与文件定位（本节）
- ⏭ 桌面离线播放：缓存 + 下载均已落盘，离线识别与展示留待后续批次（路线图中本就是"以上稳定后"）

## 16. 阶段 3 第一批落地记录（2026-11-27）—— 响应式壳层

### 交付内容

**布局断点 768 → 1023（对齐 Tailwind lg）**：`MOBILE_BREAKPOINT` 提升。此前 769–1023px 落入"桌面壳层但没有播放器"的死区（侧栏/右栏播放器都定义在 lg 以上）——该宽度现在使用移动布局，播放器恒可达。布局选择与触屏交互规则共用此真源（`useIsMobile` / `isMobileViewport`）。

**useIsMobile 响应式化**：非响应式的 `window.innerWidth` 读取改为 react-use `useMedia`（matchMedia change 订阅）——窗口缩放跨断点即时切换布局，不再脱节。注意：react-use 17.6 **没有 `useMediaQuery`**，用 `useMedia(query, defaultState)`。

**移动视口高度**：4 处虚拟列表 `calc(100vh - …)` → `100dvh`（CoverRowVirtual / TrackListVirtual / Search / Browse），跟随移动浏览器动态工具栏。

### 验证

- 单测 109 全绿；`test:types` 0 error；lint 零新增
- CDP 冒烟 **32/32**：新增场景 7——900px（旧死区）为移动布局且播放器可达；**不重载**缩放到 1280 即时切桌面布局；缩回 900 切回移动布局
- 排障记录：S7 首次失败是 vite 按需重编译竞态（改完源码立刻跑冒烟，首个导航吃到编译中的模块），复跑即绿；独立复现证明 matchMedia change 在 CDP 视口覆盖下正常触发

### 已知边界（后续批次）

- 跨断点切换会重挂载 Layout（页面局部 state/滚动位置重置）——低频操作，可接受
- 769–1023 的移动布局在大屏上偏稀疏（内容拉伸）——第三批组件收敛时处理容器宽度
- 移动布局底栏高度与 `-132px` 的减法近似抵消，未做精确的布局变量（第三批）

## 17. 阶段 3 第二批落地记录（2026-11-27）—— 移动端导航完整性

### 交付内容

**移动顶栏全页面化**：此前 `TopbarMobile` 只在 `/` 渲染——Discover/Browse/Search/Settings/详情页都没有搜索、设置和用户入口。现在除 `/lyrics`（沉浸页）外全页面渲染；二级页面（非 `/` `/discover` `/browse` `/lyrics`）顶栏左侧显示返回按钮（`navigate(-1)`）。

**主题三态（Light / Dark / System）**：
- `resolveTheme()`：设置值（含 `system`）→ 实际主题；`theme.ts` 模块级订阅 `prefers-color-scheme` change，跟随系统时即时切换（直接读 localStorage，避免在 store 初始化前引入依赖）
- Settings → Appearance 新增「外观模式」Select（深色/浅色/跟随系统）——移动端唯一的主题切换入口（顶栏太阳按钮是桌面专属）
- 桌面顶栏切换按钮改为按解析后的实际主题取反（system 状态下行为可预期）
- IPC `SyncTheme` 统一经 `resolveTheme` 应用

### 验证

- 单测 109 全绿；`test:types` 0 error；lint 零新增（TopbarMobile 2→0、Appearance 7→6）
- CDP 冒烟 **39/39**：新增场景 8——Discover 页有顶栏（此前仅首页）、一级页无返回按钮、设置页有返回且点击回到上一页、主题切"跟随系统"持久化且 body class 已解析为具体主题

## 18. 阶段 3 第三批落地记录（2026-11-27）—— 令牌收敛与安全的组件归并

### 交付内容

**令牌修复**：
- `accentColor.css` 两处 `var-(-brand-color-*)` 笔误 → `var(--brand-color-*)`（`bg-brand-50/100` 此前完全失效）
- 默认强调色一致：`theme.ts` 无存储时的 fallback 从 `lime` 改为 `yellow`，与 `states/settings.ts` 默认值对齐（此前首次启动实际显示 lime、设置页却选中 yellow）
- 死类清理：`bg-background`（Browse，从未生效，移除保持现状视觉）、`btn-hover-animation`（Search，hover 背景本就由 `after:` 类承担）
- `PlayingNext` 序号 `text-accent-color`（无定义）→ `text-accent-color-500`，还原"序号用强调色"的原始意图（轻微视觉变化，符合强调色=状态语言的设计 DNA）

**组件归并（安全范围）**：`TrackListVirtual` 删除约 100 行内部行组件复制（189→74 行），改用共享 `Track.tsx`（统一 props：`playingTrackID` 替代 `isPlaying`）。共享行顺带获得两个小改进：封面 `loading=lazy decoding=async`、艺人 Fragment 的稳定 key（原 `Math.random()` key 每次渲染强制重挂载）。

### 明确不做（决策记录）

- **MediaGrid / CoverWall / CoverRowVirtual / MediaDetailHeader 大归并**：这些组件带性能调优历史（ImageManager 预载、虚拟化参数、容器查询），当前无新需求驱动，回归风险大于收益。触发条件：新增内容区块需求出现时，以共享 `MediaCard` 为目标顺手收敛
- **gray 色阶"全同值"**：global.css 注释明确是 Tailwind v4 迁移时的刻意选择（整个命名空间替换为近黑），非 bug，不动
- **brand / accent-color 双轨合并**：涉及全局类名替换，留待有视觉回归手段（截图对比）时做

### 验证

- 单测 109 全绿；`test:types` 0 error；lint 零新增（TrackListVirtual 1→0）
- CDP 冒烟 **39/39** 回归通过

## 19. 阶段 3 第四批落地记录（2026-11-27）—— 可访问性（阶段 3 完成）

### 交付内容

**恢复用户缩放**：`index.html` viewport 移除 `user-scalable=no / maximum-scale=1`。

**减少动效（prefers-reduced-motion）**：
- App 根部 `MotionConfig reducedMotion="user"`——framer-motion 的位移/缩放动画全局降级为透明度过渡
- `global.css` 媒体查询压制 CSS 动画/过渡时长与平滑滚动
- `BreathingBackground` 在减少动效下不订阅音量驱动（`--vol` 恒 0，停留在静态安静层）

**控件语义与键盘**：
- `Slider`：`role="slider"` + `tabIndex` + `aria-value*`/`aria-orientation`/`aria-label` + 方向键/Home/End（纯函数 `nextSliderValue` 抽出并配 4 个单测，步长默认量程 1/20）
- 设置 `Switch`：div → `motion.button role="switch" aria-checked`
- `Tabs`：`tablist/tab` + `aria-selected` + roving tabindex + 左右方向键移动
- `SearchModal`：`role="dialog" aria-modal` + 关闭时焦点还原到打开前的元素

**焦点环**：`global.css` 新增全局 `:focus-visible` 强调色环（保留 `outline-hidden` 使鼠标点击不出环）。

### 验证

- 单测 **12 文件 / 113 用例**全绿（+sliderKeyboard 4）；`test:types` 0 error；lint 零新增
- CDP 冒烟 **43/43**：新增场景 9——viewport 无 user-scalable=no、播放器 slider 带 role 与 aria-valuenow、Switch 点击翻转 aria-checked、搜索弹窗 role=dialog 且 Escape 可关

### 冒烟基建的重要排障记录（后续写长套件必读）

套件拉长后出现"隔离复现全过、套件内假失败"，逐层定位到三个渲染器退化源：
1. **headless 窗口被视为遮挡 → 渲染器后台化**（rAF/定时器节流，framer-motion 退出动画永不完成）→ 启动参数加 `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling`
2. **长生命周期渲染器的 matchMedia change 事件投递退化**（matches 值正确但事件不派发）→ 套件中段重启浏览器（脚本已内置 S6 前重连）
3. **hash 导航的文档上下文里合成 keydown 投递退化** → 键盘类断言用独立整页加载的文档

 Escape/焦点类功能本身经 4 种隔离路径验证正常，非应用 bug。

## 20. 阶段 4 第一批落地记录（2026-11-27）—— 搜索升级

### 交付内容

**搜索建议接入**（`useSearchSuggestions` 此前已实现但零消费）：SearchModal 输入防抖 300ms 后请求建议，按上游 order 分组扁平化（歌曲 3 / 艺人 2 / 专辑 2 / 歌单 2，上限 8 条）；单曲建议点击**直接播放**，艺人/专辑/歌单进对应详情页；键盘 ↑↓ 在建议间移动（含"无选中"态的完整循环）、Enter 激活选中项或跳转完整搜索；清空输入立即清建议（不等防抖）。

**搜索历史**（`utils/searchHistory.ts` + 6 单测）：localStorage 存最近 10 条、去重置顶、损坏数据降级为空；空查询时显示在历史区（热词上方）带清空按钮，点击词条直接搜索；提交时记录。

**按 Tab 懒加载**：`useSearchBestMatch` / `useSearchResults` / `useSearchTracksInfinite` 增加 `enabled` 参数；Search 页 All 页发全部查询（各组预览需要），分类页只发本类——消除进页 5 并发，切 Tab 复用 React Query 缓存。

### 验证

- 单测 **13 文件 / 119 用例**全绿（+searchHistory 6）；`test:types` 0 error；lint 零新增（Search.tsx 5→0）
- CDP 冒烟 **46/46 连续两轮**：新增场景 10——真实 suggest API 返回 8 条建议、Enter 跳搜索页、历史区含刚提交词条（注意 Spotlight 行为保留上次查询，断言历史前需清空输入）

### 冒烟基建排障（§19 的补充，四条新经验）

1. **固定 sleep 断言在高负载下必 flaky**：布局切换/弹窗退出是整树重挂载，机器繁忙时远超 1s——所有"异步达到某状态"的断言必须用条件轮询（脚本内置 `waitFor`）
2. **headless 下 document 可能无焦点**：自动聚焦失效导致可信键盘事件无接收者——键盘断言前 `Page.bringToFront` + 显式 `focus()`
3. **JS 合成 keydown 对 React 根监听器投递不可靠**：键盘事件用 CDP `Input.dispatchKeyEvent`（可信管道）；鼠标交互用 DOM `.click()` 依然可靠
4. 重连时关闭全部旧 page target（遗留页面的 vite HMR 客户端持续耗渲染预算）

## 21. 阶段 4 第二批落地记录（2026-11-27）—— Discover 可控化

### 交付内容

**方向筛选**：精选（原有人工歌单池，行为不变）+ 华语/欧美/日语/韩语/粤语/纯音乐六个方向——经 `/top/playlist?cat=` 动态取真实热门歌单，**不硬编码可能失效的歌单 ID**（精选池之外的分类零硬编码）。

**换一批**：nonce 递增触发重新抽样；nonce>0 跳过 localStorage 缓存直取新数据；fetching 中按钮禁用 + 图标旋转。

**播放全部**：抽样管线保留曲目 ID（`DiscoverData.trackIDs`，顺序即随机顺序），一键 `playAList` 整组播放。

**缓存兼容**：仅默认方向首次加载走旧的 2 小时 localStorage 节奏；旧裸数组缓存格式经 `normalizeCached` 兼容；方向/换一批的数据不落 localStorage（React Query staleTime 内存缓存）。

### 验证

- 单测 119 全绿；`test:types` 0 error；lint 零新增
- CDP 冒烟 **49/49**：新增场景 11——页头渲染（7 方向 + 换一批 + 播放）、切"华语"经真实 top/playlist 到达定义态、换一批后仍定义态

## 22. 阶段 4 第三批落地记录（2026-11-27）—— 歌单管理

### 交付内容

**API 与 mutations**：`createPlaylist` / `deletePlaylist` / `updatePlaylistName` 封装（上游 `/playlist/create|delete|name/update`，代理自动注册无需服务端改动）；三个 mutation 成功后失效用户歌单查询（重命名同时失效歌单详情），toast 反馈。

**对话框原语**（`components/Dialogs.tsx`）：`InputDialog`（新建/重命名共用：自动聚焦全选、Enter 提交、空值禁提交、Escape/背板关闭）与 `ConfirmDialog`（破坏性操作红色确认）——`role="dialog" aria-modal`，供后续批次复用。

**UI**：
- Collections → Playlists → "Created BY ME" 区新增「新建歌单」按钮
- 歌单详情页：`TrackListHeader` 新增 `extraActions` 扩展位（Like 按钮后），仅创建者渲染「重命名 / 删除」；删除确认后返回首页
- 所有权判定复用既有逻辑（`account.id === creator.userId`，与隐藏 Like 按钮同一条件）

### 验证

- 单测 119 全绿；`test:types` 0 error；lint 零新增（Collections 10→8）
- CDP 冒烟 **50/50**：新增场景 12——未登录查看公共歌单页正常渲染且无管理按钮（权限门）
- **未覆盖**：新建/重命名/删除的真实链路需要登录账号，留待人工验证（对话框与 mutation 均为薄封装，风险低）

## 23. 阶段 4 第四批落地记录（2026-11-28）—— 继续收听（阶段 4 完成）

### 交付内容

**继续收听卡片**（`pages/My/ContinueListening.tsx`）：消费阶段 1 的持久化恢复成果（trackListSource + 曲目 + 进度）——卡片显示来源（歌单/专辑/艺人）名称与封面（`useSourceInfo` 按类型分发到对应的缓存查询）、当前曲目行、续播/暂停按钮；点击卡片回来源页。**放在登录门槛之外**：反映本地播放器状态，未登录恢复了队列同样可见可用。

**顺带修复的真实缺陷**：`_playTrack` 的 `await _fetchTrack` 无 try/catch，而它常被 fire-and-forget 调用——上游 500 时产生全局未处理 rejection（冒烟的"无未捕获异常"检查在冷启动时抓到）。现在抛错与返回空同样处理（toast + state Ready）。

### 验证

- 单测 119 全绿；`test:types` 0 error；lint 零新增
- CDP 冒烟 **52/52**（冷启动预热后稳定）：新增场景 13——带 trackListSource 的种子恢复后卡片渲染、公共歌单来源名加载（无需登录）、点击卡片回到来源歌单页
- 冒烟经验补充：**dev 冷启动后首跑必预热**（vite 按需编译 + netease API 冷启动 500 会污染首轮结果）

### 阶段 4 完成度对照

- ✅ 搜索：建议、历史、按 Tab 懒加载（§20）
- ✅ Discover：方向筛选、换一批、整组播放（§21）
- ✅ 歌单管理：新建 / 重命名 / 删除（§22，真实链路待登录人工验证）
- ✅ 继续收听：恢复上下文（阶段 1）+ 可见入口与回来源页（本节）
- ⏭ 本地文件库：按路线图约定"真实需求验证后再评估"

## 24. 阶段 5 第一批落地记录（2026-11-28）—— 桌面歌词能力对齐

### 交付内容

**桌面歌词窗复用主歌词页能力**（`LyricsDesktop.tsx`）：
- **YRC 逐词 karaoke**：有逐字歌词时以 YRC 行为行跟踪与渲染基准（与主歌词页同源逻辑）；仅活跃行挂载 word spans，RAF 循环直改 `--p` CSS 变量（零 React 逐帧渲染），复用全局 `.lyric-word` / `.lyrics-row--active` 门控样式
- **罗马音**：`romalrc` 作为主歌词与翻译之间的次级行（两种模式下都显示）
- 行组件新增 `lyrics-row--active` 门控类（karaoke 渐变的作用域开关）
- 保留既有性能设计：memo 行、二分查找、RAF 行跟踪（歌词窗进度经 IPC SyncProgress 驱动）

**共享组件抽取**：`YrcWordSpan` 从 Lyrics.tsx 抽为 `components/Lyrics/YrcWordSpan.tsx`，主歌词页与桌面歌词窗共用（纯展示组件，零行为变化）。

### 验证

- 单测 119 全绿；`test:types` 0 error；lint 零新增
- CDP 冒烟 **54/54**：新增场景 14——`#/desktoplyrics` 真实歌词 API 渲染 35 行、活跃行唯一且带 karaoke 门控类
- 逐词填充的实际观感（YRC 曲目 + 播放中）留待桌面端人工确认——headless 无法驱动真实音频进度

## 25. 阶段 5 第二批落地记录（2026-11-28）—— 歌词窗管理

### 交付内容

**锁定（点击穿透）**：
- 新 IPC：`LockDesktopLyric`（handle，主进程 `setIgnoreMouseEvents(locked, {forward:true})`）与 `SetLyricsMousePassThrough`（on，仅锁定态生效），三处契约同步
- 交互：控制条锁定按钮 → 窗口点击穿透、控制条隐藏；鼠标悬停顶部 40px（forward 的 mousemove 检测）→ 临时恢复鼠标事件并唤出控制条 → 点击解锁或移出后重新穿透
- 顺手修正 pin toast 的拼写（unpined winows → unpinned window）

**多显示器/离屏保护**：创建歌词窗时校验记忆位置是否落在任一显示器工作区内（含 8px 容差），否则交给系统默认摆放——显示器断开/分辨率变化后窗口不再开到屏幕外。位置/尺寸记忆本身（windowStateKeeper + store）经核对已存在，未改动。

### 验证

- 单测 119 全绿；web `test:types` 0 error；desktop 维持 34 基线；lint 零新增（TitleBar 1→0）
- CDP 冒烟 **55/55**：S14 扩展——歌词窗控制条含锁定按钮
- **需桌面端人工验证**：点击穿透与悬停唤出的实际手感（headless 无 ipcRenderer，无法驱动 setIgnoreMouseEvents）

## 26. 阶段 5 第三批落地记录（2026-11-28）—— 系统媒体集成查缺

### 交付内容

**MediaSession 完整化**（此前只有 metadata + action handlers）：
- `playbackState` 随 play()/pause() 同步——缺失时 Windows SMTC / 锁屏控制无法区分播放状态
- `setPositionState` 随 500ms 进度 tick 与 seek 更新（含 duration 有效性守卫与 InvalidStateError 容错）——缺失时系统媒体面板无进度条

**Touch Bar 死链修复**（macOS）：
- `createTouchBar` 的返回值此前被 `index.ts` 丢弃——从未 `setTouchBar`，Touch Bar 根本没挂上过
- 按钮频道从小写字符串（'play'/'next'，渲染层无监听）改为 IpcChannels 枚举（Previous/PlayOrPause/Next/Like，均有真实监听者）
- 移除无监听者的导航按钮（routerGo/search）与死的 'player' 图标同步监听
- 附带收益：desktop 类型错误基线 **34 → 31**（touchBar 的 3 个隐式 any 随重写消除）；lint 2→0
- **需 mac 人工验证**（Windows 开发机无法看到 Touch Bar）

**MetaData 死链清理**：渲染层发送 track JSON 但主进程从无监听者——删除发送与通道三处定义（系统媒体元数据本就走 MediaSession）。

**决策记录**：托盘 tooltip 保持纯文本（`SetTrayTooltip` 的 coverImg 参数与 `setCoverImg` 注释保留现状）——托盘图标随曲目换封面是产品决策，不在本批。

### 验证

- 单测 119 全绿；web 0 error；desktop 31（基线改善）；lint 零新增（touchBar 2→0）
- CDP 冒烟 **55/55** 回归
- SMTC 播放状态/进度条的实际观感需 Windows 桌面端人工确认（headless 无系统媒体面板）

## 27. 方向 B 第一批落地记录（2026-11-28）—— 冒烟套件入仓

### 交付内容

- **`scripts/smoke/smoke.mjs`**：55 项 CDP 冒烟从 `%TEMP%` 移入仓库（消除最大资产流失风险），头注释更新为 14 场景全景 + 前置条件 + 排障索引
- **`scripts/smoke/README.md`**：运行方式（含冷启动预热）、场景清单表、六条改前必读经验（条件轮询 / 可信键盘事件 / 焦点保证 / 整页加载 / 静态页种子 / 防节流 flags）、新场景添加指南
- 根 `package.json` 新增 `pnpm smoke`

### 验证

`pnpm smoke` 从仓库路径 55/55 全绿（dev 预热后）。

## 28. 方向 B 第二批落地记录（2026-11-28）—— CI 测试门禁

### 交付内容

`.github/workflows/ci.yml`（与既有 build-*.yml 打包发布流互补）：

- **触发**：push 到 `dev` / `agents/**`，以及指向 dev 的 PR
- **门禁**：web 单测、desktop 单测（均 `vitest run`，非 watch）、web 类型（0 error 基线）、server 类型（0 error 基线）
- **安装策略**：`pnpm install --frozen-lockfile --ignore-scripts`——单测全部是纯函数（web jsdom / desktop 纯逻辑），不依赖 better-sqlite3/electron 原生绑定；跳过原生构建把安装压到几十秒并避开 CI 原生环境坑
- Node 22（engines >=22.12）、pnpm 版本取自 `packageManager` 字段

### 有意不入门禁（决策记录）

| 项 | 原因 | 解除条件 |
|---|---|---|
| desktop 类型检查 | 31 个既存错误 | 方向 B 清零后加回 |
| 全量 lint | 既存红灯 | 本地维持"与 HEAD 对比零新增"流程 |
| CDP 冒烟 | 依赖本机 dev 环境 + Windows 浏览器路径 | 如需入 CI 先做 Linux 浏览器候选与 dev 编排 |

### 验证

本地：YAML 基础校验通过；四个门禁命令均与本地绿态一一对应（119 web + 40 desktop 单测、双端 tsc）。
**首次真实运行需在 GitHub 上确认**（本机无 gh/MCP）——push 后在 Actions 页查看；若 install 或某步骤在 Linux 上有环境差异，按日志修正。

## 29. 方向 B 第三批落地记录（2026-11-28）—— desktop 类型错误清零（31 → 0）

### 交付内容（按类）

| 类 | 数量 | 修法 |
|---|---|---|
| `main/db.ts` | 3 | better-sqlite3 `.get()/.all()` 的 unknown 返回补 `as` 断言（与 findAudio 同款） |
| `main/ipcMain.ts` | 1 | **真实缺陷修复**（§4c）：`handle(GetPlatform)` 里写 `event.returnValue` 静默失效 → 改为返回值；`useOSPlatform` 不再走 UA 兜底 |
| `scripts/build.sqlite3.ts` | 2 | 回调参数显式标注（axios 无泛型导致 find/catch 参数无推断） |
| `scripts/build.main.ts` | 9 | `envForEsbuild: Record<string,string>`；electron 二进制路径显式转换；`child: ChildProcess`；`options: BuildOptions`（platform 字面量不再拓宽，SameShape 报错消除）；wait-on 模块声明（`scripts/modules.d.ts`） |
| `main/youtube.ts` | 16 | YouTube 搜索结果**结构类型**（`YtSearchItem`/`YtText`/`YtSearchData` 最小形状）替代隐式 any——同时满足 tsc 与 eslint 双门；`store.get` 的 `{}` 类型补断言；HttpProxyAgent 仅在配置代理时创建；reduce 补初始值（行为等价） |

### 连带更新

- **CI 门禁加入 desktop 类型检查**（§28 的解除条件达成）
- desktop 单测 5 文件 / 31 用例全绿（未动测试）；web 119 不回归
- lint 零新增（youtube.ts 2→1）；dev watch 重建后 42710 健康

**desktop `test:types` 现为 0 error —— 三端类型基线全部干净。**

## 30. 方向 B 第四批落地记录（2026-11-28）—— server / 组件测试基建（方向 B 完成）

### 交付内容

**server 测试基建**（此前 0 测试、无 test 脚本）：
- vitest 4.1.10（与 web 对齐）+ `test` / `test:watch` 脚本
- 首批用例：阶段 2 镜像过去的 `audioRange` / `audioSchema` 同构测试（11 用例）——**同构双实现的测试也保持镜像**，改任一端两端同改
- `tsconfig` 构建排除 `test`（测试不进产物）+ `vitest.config.ts` 只扫 `test/**`（防 dist 编译产物被当测试跑——tsc watch 会把测试编进 dist，实测踩到）

**组件测试基建**（web，此前零组件测试）：
- @testing-library/react + dom；示范 `test/components/Dialogs.test.tsx`（4 用例）
- 沉淀两条本仓约定：① `react-i18next` 轻量 mock 的 `t` 需同时支持函数与**模板标签**两种调用形态；② vitest 未开 globals 时 RTL 自动清理不注册，必须显式 `afterEach(cleanup)`——否则 AnimatePresence 退出残留导致跨用例 DOM 污染

**CI**：server 单测加入门禁。门禁全景：三端单测 + 三端类型。

### 验证

- server 2 文件 / 11 用例全绿、`tsc --noEmit` 0 error
- web 14 文件 / **123** 用例全绿（+4 组件）、`test:types` 0 error
- lint 零新增；依赖安装均用 `--ignore-scripts`（规避本机原生绑定重编译坑，见记忆）

### 方向 B 完成度

- ✅ 冒烟套件入仓（§27，`pnpm smoke` 55 项）
- ✅ CI 测试门禁（§28，现含三端单测 + 三端类型）
- ✅ desktop 类型清零（§29，31 → 0）
- ✅ server / 组件测试基建（本节）

## 31. CI 首跑诊断与修复记录（2026-11-28）

### 诊断路径（无 gh / 无 MCP 的情况下）

1. **公开仓库的 Actions REST API 无需认证**：`GET /repos/{owner}/{repo}/actions/runs` 查运行状态、`/runs/{id}/jobs` 查失败步骤（本例：仅 "Server type check" 失败，三端单测与 web/desktop 类型全过）
2. **日志端点需要认证**（`/jobs/{id}/logs` 403）——靠失败步骤 + 环境差异推理定位

### 根因与修复

`--ignore-scripts` 安装跳过了 prisma 的 postinstall generate——**全新克隆**上 `@prisma/client` 只有占位存根（`node_modules/.prisma/client` 不存在），server tsc 报模块缺失。本机因历史 post-install 已生成所以一直绿——典型"本地绿 CI 红"。

修复：CI 在 server 类型检查前加 `pnpm --filter server exec prisma generate`（generate 缺引擎时自行下载，CI 有网）。

### 结果

`7cac87a` 的 CI 运行 **success**（API 轮询确认）。CI 门禁全绿：三端单测 + 三端类型 + Prisma 生成。

### 经验

- CI 环境差异排查优先级：**fresh clone 差异**（生成物、未跟踪文件）> OS 差异 > 版本差异
- 用 `--ignore-scripts` 提速的代价：所有 postinstall 生成物（prisma client、原生绑定）都要在需要处显式补步骤

## 32. 方向 C 第一批落地记录（2026-11-28）—— 歌单内歌曲移除

### 交付内容

- **从歌单删除**：曲目右键菜单新增「从歌单中删除」——仅在**自建歌单的详情页**内出现（双重门：当前路由解析出歌单 id + 该 id 属于 myPlaylists），调用 `/playlist/tracks?op=del`（与既有添加同端点镜像封装），成功后前缀失效歌单详情查询（活跃观察者自动 refetch）
- 至此歌单管理闭环：新建 / 重命名 / 删除歌单 + 添加 / 移除歌曲

### 探明但未做（记录）

- **歌单内排序**：本批未做，后续见 §43。
- 批量添加/移除：本批未做，后续见 §41。

### 验证

- 单测 123 全绿；`test:types` 0 error；lint 零新增
- 真实移除链路需登录人工验证（与歌单管理同批遗留）
- 分支已与合并后的 dev 同步（fast-forward 至 PR #4 merge）

## 33. 方向 C 第二批落地记录（2026-11-29）—— MV 搜索类型

### 交付内容

- 搜索页新增「MV」tab（`SearchTypes.Mv`=1004，类型定义早已存在、UI 首次消费）：结果以封面卡片网格呈现（封面 16:9 / 名称 / 艺人 / 时长角标），点击经 `uiStates.playingVideoID` 打开全局 VideoPlayer（与 Artist 页 MV 同一入口）
- `CloudSearchResponse` 补 `mvs`/`mvCount` 字段与 `SearchMv` 最小结构类型
- 懒加载同款模式（仅 all/mvs tab 发请求，计入 queries 聚合的加载/错误/重试）

### 验证

- 单测 123 全绿；`test:types` 0 error；lint 零新增
- CDP 冒烟 **56/56**：新增场景 15——真实搜索"周杰伦"切 MV tab 网格渲染
- MV 实际播放画面需人工确认（headless 不做视频播放断言）

## 34. 方向 C 第三批落地记录（2026-11-29）—— 桌面离线资产可见化

### 交付内容

- **已下载记录持久化**（`states/downloads.ts`）：下载完成写入 localStorage（去重置顶、上限 200、损坏降级），跨重启保留；`recordDownloadedItem` / `removeDownloadedItem`（仅删记录不动文件）/ `clearDownloadedItems`
- **下载面板"已下载"区**：任务列表下方分区显示持久记录（标题/文件名/定位文件/移除/清空列表）
- **播放徽标"缓存"标识**：`_fetchAudioSource` 的 quality 增加 `fromCache`（本地缓存 URL 判定），NowPlaying 徽标追加"· 缓存"——断网可播成为可见信号

### dev 环境排障记录（本次会话实际踩到，三条硬经验）

1. **watch 启动竞态**：`build.main.ts` 的 `ctx.watch()` 首次构建是异步的，`runApp()` 可能拉起 dist 里的**陈旧产物**——本例是此前手动非 watch 构建留下的 production 包，appServer 错走 prod 端口分支（绑 42710 而非 dev 的 30001）。修复：runApp 前显式 `await ctx.rebuild()`
2. **waitOn 30s 超时雪崩**：冷启动 vite（大 monorepo + Windows）可超 30s → desktop 任务退出 → turbo 连带取消并行任务（vite/server 全灭）。修复：timeout 提到 120s
3. **42710 双栈分裂**：vite 绑 `::`、electron 绑 `127.0.0.1` 可同时"监听成功"——curl 走 IPv4 命中 electron 的 Fastify（404 JSON），表现为"vite 活了但全是 404"。排查端口问题先 `Get-NetTCPConnection` 看**全部**监听者与地址族

另：后台 dev 任务必须用 harness 的 run_in_background（nohup & 在工具调用结束时会不可靠地被回收）。

### 验证

- 单测 web **126** 全绿（+downloads 持久化 2、+quality fromCache 1、queue 断言更新）；`test:types` 0 error；lint 零新增
- CDP 冒烟 **57/57**：S6 扩展——预置 localStorage 下载记录 → 重开面板显示"已下载"区

## 35. 方向 C/D 落地记录（2026-11-29）—— 离线感知与提示

### 交付内容

- **网络状态 store**（`states/network.ts`）：`navigator.onLine` 初值 + online/offline 事件驱动（2 单测）
- **全局离线提示条**（`OfflineBanner`，App 根部挂载）：断网时顶部胶囊提示"当前离线——仅缓存内容可播放"，恢复自动消失——与播放徽标"缓存"标识（§34）构成完整离线故事：可见的信号 + 可见的降级说明
- 注：`navigator.onLine` 只反映连接状态不代表上游可达，定位为"明显离线"的快速信号（注释已写明边界）

### 验证

- 单测 web **128** 全绿（+2）；`test:types` 0 error；lint 零新增
- CDP 冒烟 **59/59**：新增场景 16——`Network.emulateNetworkConditions` 真实断网 → 提示条出现；恢复 → 消失
- 冒烟经验补充（§19/20 系列）：套件尾部的 S7/S16 偶发为**渲染器事件投递退化轮换**（每个检查均多次独立通过）；online 事件恢复方向用"轮询中多次补发合成事件"兜底

### 环境备忘

后台 dev 任务到时限被回收时**只杀父进程**，vite/electron 孤儿会占端口导致下次启动 `Port 42710 is already in use`——重启前先清 42710/30001/35530 的遗留监听（本次实测）。

## 36. 方向 C 落地记录（2026-11-29）—— Discover 来源溯源

### 交付内容

- **抽样溯源**（`utils/discoverSource.ts` 纯函数 + 3 单测）：合并歌单曲目时记录 trackId → 歌单名映射（同曲归属首个歌单），专辑卡片携带来源名
- **CoverWall 悬停标注**：有来源的瓦片悬停显示"来自「歌单名」"渐变标注 + title 提示（可选字段，其他调用方零影响）
- 回答路线图阶段 4 的"轻量解释"——每张封面**为什么出现**现在可见

### 验证

- 单测 web **131** 全绿（+3）；`test:types` 0 error；lint 零新增
- CDP 冒烟 **60/60**：S11 扩展——真实 API 下 86 个瓦片带来源标注（样例"来自「华语伤感专属」"）

## 37. 方向 D 落地记录（2026-11-29）—— 启动性能审计

### 交付内容

- **User Timing 埋点**（`utils/perf.ts`，try/catch 常驻零风险）：`app:html`（index.html 内联）→ `app:entry`（模块图完成）→ `app:player-ready` → `app:react-render-call` / `app:react-mounted` → `app:first-api`
- **审计脚本** `scripts/perf/startup-audit.mjs`（`pnpm perf:startup`）：CDP 采集 marks + FP/FCP + Load + 网络统计，3 轮、冷热缓存分开报告
- **基线报告** `docs/perf/startup-baseline.md`：dev 热启动 FCP ~520ms、模块图执行占 75%+（首要优化面）、播放器恢复同步卡在模块图尾段；快赢候选三项（idle 加载音频 / i18n 动态 import / 生产包审计）与回归约定（劣化 2 倍人工复核，不设自动门槛——dev 波动 ±2x 实测）

### 验证

- 埋点后 web 131 单测全绿、`test:types` 0 error、冒烟 60/60 无回归
- 审计脚本两轮实测数据稳定（冷 7.3MB JS / 热 89KB 的缓存对比清晰）

## 38. 方向 D 快赢①（2026-11-29）—— 恢复音频加载让位首屏

### 交付内容

- `player.init` 的恢复态音频/FM 加载改为 **idle 调度**（`requestIdleCallback` timeout 2s，无 rIC 环境退化 setTimeout 200ms）
- **用户抢跑守卫**：空闲回调执行时若 state 已非 Ready 或 trackID 已变（用户已开始新播放），跳过恢复加载，不覆盖用户行为
- 恢复进度仍同步就位（UI 立即显示进度），仅音频加载让位

### 验证与如实结论

- 单测 131 全绿（restore 套件的 waitFor 自然吸收 idle 延迟）；`test:types` 0 error
- 冒烟 **60/60**（S1 恢复场景：进度/不自动播/持久化全部保持）
- perf 复测：FCP 424–864ms 在 dev 噪声内**无显著差异**；`app:first-api` 语义变化（音频不再抢跑，首 API 稳定为页面数据 ~1080ms）——基线文档已补变更记录，读数勿当劣化
- 收益是结构性的（首屏关键路径移除音频连接 + Howl 构造 + FM 网络），预期生产包体现

## 39. 方向 D 快赢③（2026-11-30）—— 生产包体积审计 + ScrollTrigger 移除

### 交付内容

- **审计报告** `docs/perf/bundle-audit.md`：主包构成画像（react-dom 540K / GSAP / howler / virtuoso / i18next…）、懒加载 chunk 说明（DescriptionViewer 575K = hls+dompurify，不在首屏）、复测方式
- **快赢①（实测）**：ScrollTrigger 全仓零使用但注册在首包（+依赖 Observer）——移除注册，主包 **1172→1128KB rendered / gzip 398→380KB**
- 澄清一个审计中间结论：GSAP 本体**不是**死代码（8 处使用：歌词滚动/封面/菜单/页面过渡），死的是 ScrollTrigger 插件——ScrollToPlugin 被歌词页使用，保留
- 后续候选（未做）：i18n 动态 import（~80K）、react-ga4 动态 import（~25K）、hls 二级懒加载（534K，权衡首次播 MV 延迟）

### 验证

- web 131 单测全绿；`test:types` 0 error；lint 不变
- 生产构建实测对比（before/after chunk 表）；GSAP 使用面逐一 grep 核实（避免误删）

## 40. 方向 D（2026-12-08）—— 生产启动基线 + 包体候选决策

### 交付内容

- **i18n 动态 import 候选否决**（有数据）：两份 locale JSON 合计仅 ~16KB raw（gzip ~5KB），不值得初始化时序风险；bundle 审计里的 80KB 是 i18next 核心（UI 必需）。react-ga4（~8KB gzip）暂缓；hls 二级懒加载保留观望——决策表入 `docs/perf/bundle-audit.md`
- **生产启动基线**：audit 脚本支持 `PERF_URL` 参数 + `pnpm perf:startup:prod`；因 fnm/pnpm exec 在后台任务环境失灵，新增零依赖静态服务器 `scripts/perf/serve-static.mjs`
- **生产基线数据**（热，无浏览器缓存）：FCP **324ms**、模块图 214ms、挂载 322ms、34 请求 / 1133KB JS——对比 dev 热基线（FCP 524 / 420 / 514 / 221 请求），差距几乎全部来自 dev 的未压缩+模块解析税。生产启动健康；§38 idle 快赢在生产收益更明显

### 经验

- fnm 管理的 node 在 harness 后台任务里通过 `pnpm exec` 拉起会报 "necessary environment variables" 错——审计/服务型脚本直接走 `node <file>` 最稳

## 41. 方向 C（2026-12-08）—— 多选批量操作（歌单管理基建）

### 交付内容

- **多选状态层**（`states/trackSelection.ts` + 5 单测）：全局单例（同一时刻一个列表多选）；toggle 删空自动退出；selectAll 去重截断（上限 300）；上下文歌单 id 用于操作门控
- **行/列表接入**：共享 Track 行可选勾选框列；TrackListVirtual 在多选态拦截点击为切换选中（不再触发播放）
- **入口**：曲目右键菜单「多选」（歌单详情页内），带首个曲目与上下文进入
- **SelectionBar**（App 全局挂载）：已选计数 / 全选（歌单详情上下文，详情查询取 trackIds）/ 批量加入歌单（登录，弹出自有歌单列表，逐曲添加 + 汇总 toast）/ 批量下载（跟随 showDownloadActions）/ 批量从歌单删除（仅自建歌单上下文）/ 退出

### 验证

- 单测 web **136** 全绿（+5）；`test:types` 0 error；lint 零新增
- CDP 冒烟 **63/63**：S17——右键进入多选（操作条 + 31 勾选框）→ 勾选第二行计数 "已选 2 首" → 非自建歌单隐藏批量删除 → 退出消失
- 真实批量写入（加入歌单/删除）需登录人工验证（逐曲循环复用已验证的单曲路径）

### 冒烟/环境经验（本批实测）

- **S17 首败的根因是选择器**：`#main` 第一个 img 是页头封面不是曲目行——曲目行封面是 `h-14`，冒烟选择器要精确
- dev 启动在本机的稳定配方：**fnm multishell 的 Node 24 + POSIX PATH 前置（bash 侧）+ `IS_ELECTRON=yes` + `--filter=web --filter=desktop`**（server 包的 better-sqlite3 绑定是 Node24 ABI，且冒烟不需要 35530）；绕过根 `pnpm dev` 的 cross-env-shell 可避免 fnm 环境坑
- 套件尾部轮换性 flake 依旧（S8/S16/S1 __v 轮流出），每项均多次独立通过
## 42. 方向 C/D（2026-12-10）—— 下载面板修复 + 下载目录自定义

### 主题不跟随的根因（新红线知识，别再踩）

`dark:bg-neutral-900` 这类工具类在本仓是**静默无效**的：v4 移植时 `@theme` 刻意重置了色板命名空间（`global.css` 第 139–148 行，`--color-neutral-*: initial` 后只重定义 100–800；`gray` 同理是全近黑的刻意选择，见 §18）。用被移除的色阶**不会报错、不会编译失败，只是没有任何 CSS 生成**——审查时无法用肉眼从 JSX 分辨。

本次抓到的两处实例（已全部修复）：

| 位置 | 原写法 | 后果 | 修复 |
|---|---|---|---|
| `DownloadsButton.tsx` 面板 | `dark:bg-neutral-900/90` | 暗色主题面板仍白底（用户实报） | `dark:bg-black/90`（MenuPanel/Dropdown 同款） |
| `OfflineBanner.tsx` 文案 | `dark:text-neutral-900` | 暗色下白字白底胶囊，提示文字不可见 | `dark:text-neutral-800` |

排查方法（本次实测有效）：浏览器里 `document.styleSheets` 全文搜不到该工具类的选择器 → 查 `@theme` 色板定义。**改任何颜色类前，先确认色阶在 `global.css` 的 `@theme` 里存在。** 冒烟新增 S18（暗/浅色 computed background 断言）防回归。

### 下载面板点击外部不收起

面板此前没有任何 dismiss 处理。接入 `useClickAway`（react-use，与 BasicContextMenu 同款）。
**注意**：该 hook 默认监听 `mousedown`/`touchstart` 而非 `click`——自动化脚本里派发 `click` 事件测不出真假。

### 下载目录自定义（方向 C 遗留池清账；此前从未开工，非"做到一半"）

- **IPC**（三处契约同步）：`GetDownloadsDirectory` → 生效路径；`SelectDownloadsDirectory` → 系统目录对话框（`openDirectory`+`createDirectory`），取消返回 null；`ResetDownloadsDirectory` → 恢复默认
- **主进程**：`store.downloadsDir`（electron-store，null=默认）；`getDownloadsDir()` 改经纯函数 `resolveDownloadsDir` 校验——**仅绝对路径生效**，任何可疑输入回落 `userData/downloads`（与 `resolveDownloadPath` 同款的"校验先于使用"红线，pathImpl 注入可测，5 个新用例覆盖 posix/win32 双实现）
- **渲染端**：设置 → 通用 → 下载新增「下载目录」行（仅 Electron 显示，web 端下载走浏览器保存对话框无此概念）；「更改」选目录 /「恢复默认」，toast 确认。`OpenDownloadsFolder` 与所有新下载自动走生效目录，无需逐处改
- **i18n**：`settings.download-directory{-change,-reset,-updated}` 中英双份

### 验证

- 单测：web **136** 全绿不回归；desktop **36** 全绿（+5 resolveDownloadsDir）；三端 `test:types` 0 error；lint 改动文件零新增（16 个既存错误均属 HEAD 基线）
- CDP 实机：暗色 `oklab(0 0 0 / 0.9)` / 浅色 `oklab(1 .../ 0.9)`，mousedown 面板外 → 面板卸载
- 冒烟 **66 项**（新增 S18 三项）；三轮跑分 61 → 65 →（S16-S18 全过）；轮替失败的 S7/S16/S17 均为 §19/§35 记录在案的渲染器事件投递退化，各自独立复跑通过
- **Windows Electron 真机**：验证设置项、系统对话框选择与取消、重启后路径持久化、打开目录和恢复默认。实际下载两次同一首歌，确认新文件加编号、原文件不变；恢复默认后可从历史定位到原目录。合并时保留 `downloadsDir` 和现有 IPC 契约，并补上可写检查及独占写入。
- **对齐后回归**：Web 140 项、Electron 38 项、Server 12 项测试与三端类型检查通过；再次在 Windows Electron 验证选目录、恢复默认、暗色下载面板及点外收起。
- **待复查**：对齐后的某次开发版冷启动中下载历史为空，但两份验收文件仍在原目录。之前的普通重启已验证可从历史定位；尚未确认此现象的稳定复现条件。
- **2026-12-10 复查**：用独立 Windows Electron 测试配置，在同一用户数据目录及 `http://localhost:42710` 下完整退出后连续冷启动 3 次，下载历史均存在，面板能显示原记录。保持目录但改用 `127.0.0.1`，或保持地址但切换用户数据目录，都能让历史为空且原文件不变；切回原地址和目录后可恢复历史。历史存在渲染器 `localStorage`，因此这些对照能解释相同现象，但不能证明上次异常的原因。未在同配置下复现。

## 43. 方向 C（2026-12-10）—— 歌单内排序

- 自建歌单通过行手柄拖拽排序，支持虚拟列表边缘自动滚动；键盘聚焦手柄后可用 ↑/↓ 移动。多选模式不显示排序手柄。
- 以歌单完整的 `trackIds` 排序，未加载到歌曲详情的 ID 也会保留。Web 与 Electron 使用 POST 请求体提交完整顺序，避开长歌单的 URL 长度限制。
- 放手后立即显示新顺序；保存失败恢复原顺序并提示，成功后重新同步歌单详情。
- 自动验证：Web 140 项、Server 12 项测试通过。用模拟上游验证 800 首曲目的跨屏拖动、刷新后顺序、失败回退、触屏拖动和权限门控。组件回归覆盖无排序权限时 Virtuoso 仍正常渲染、方向键排序及多选时隐藏手柄。
- Windows Electron 真机：真实网易云账号在独立测试歌单中将第一首拖到末尾；完整刷新后仍显示新顺序，桌面本地 API 再次向网易云读取歌单详情也返回相同顺序。未改动已有歌单。

## 44. 方向 A（2026-12-10）—— Windows x64 候选包验收

- **启动阻塞**：electron-builder 26.15 的 pnpm 依赖收集在本仓 pnpm 8 hoisted 布局下混用了不同版本（`parse5` 拿到不提供 `entities/decode` 的版本，Express 也解析到不兼容的依赖）。桌面打包改用已安装依赖树遍历，不改工作区依赖或锁文件。
- **桌面 IPC 阻塞**：生产 preload 把 `electron-log/preload` 的初始化函数当日志对象，异常导致 `ipcRenderer` 未暴露。改用 `electron-log/renderer`，仅向页面暴露现有日志调用需要的接口。
- **候选包**：Windows x64 NSIS 安装包已本地生成，未签名，未发布。核对安装包内的 exe、app.asar 和 SQLite 原生模块，SHA-256 均与实际运行过的解包产物一致。Windows Electron 验证开发版切到候选包及候选包完全退出再启动后，原历史仍可用；从历史点击可在资源管理器中选中原文件。
- **回归**：190 项单测与三端类型检查通过。开发版浏览器冒烟 62/66（S5 音质设置和 S7 断点切换共四项首轮未过），隔离复跑 S5、S7 为 6/6。浏览器另用本地 WAV 验证了无 IPC 的进度与实际文件保存；桌面端取消、清理和重试也通过。
- **真实账号续验（2026-12-10）**：首次创建临时歌单成功，后续创建遇到上游 405「操作频繁」，停止写入并清理。后续用 Windows 候选包完整通过界面新建、重命名、批量加入三首、批量移除两首、单曲移除最后一首和界面删除。每步核对服务端，曲目变更另外完整刷新核对；现有歌单未改动，真实账号列表确认无临时歌单残留。登录状态访问他人的公共歌单，确认不显示重命名和删除按钮。见[人工验收清单](../qa/manual-verification-checklist.md)。
- **验收环境**：隐藏或最小化 Electron 测试窗口时，虚拟列表可能未挂载曲目行，但歌单标题与服务端曲目均正常。让候选包测试窗口可见后完成了界面验收，不把隐藏窗口的断言超时记为曲目丢失。

## 45. 方向 A（2026-12-10）—— 候选包播放器核心验收 + 失败竞态修复

### 验收（Windows x64 `release/rc` 解包候选包，隔离 userData）
- 清单 §1 六项全部覆盖：进度恢复（静音冷恢复 + 手动续播）、音量 0 恢复、93 首随机队列原样恢复、末首插歌追加队尾、失败反馈（每首重试一次、连续 10 首停止并暂停）、找不到歌曲（单测锁定，生产未挂 `window.player`）。

### 修复的真实竞态（`web/utils/player.ts`）
1. **同一 Howl 重复错误事件**：`new Howl()` 内部已发起加载，随后为 CORS 设置 `crossOrigin` 又调 `node.load()`；失败时 `onloaderror` / `onplayerror` 可能对同一实例触发多次。旧代码会把一次失败计成多次（跳过重试、双倍计数），在上限曲目上甚至会重置 `_retriedTrackID` 后重新拉起播放并继续跳歌。修复：每个 Howl 实例经 `reportFailure` 只上报一次，且校验 `_howler === howler`。
2. **`_playTrack` 慢元数据覆盖**：`await _fetchTrack(id)` 后未校验 `this.trackID === id`，慢响应会覆盖已切走的 `_track` 并拉取旧音源。修复：返回后前置 `if (this.trackID !== id) return`。

### 测试与验证
- 新增 3 个回归用例（`player.failure.test.ts`），修复前 3/3 红（含 `expected 'playing' to be 'paused'`），修复后全绿。
- 门禁：Web 143 / Desktop 38 / Server 12 单测全绿，三端 `tsc` 0 error；`player.ts` lint 维持 HEAD 既存 10 个错误，零新增。
- 重打 `release/rc` 后真机复跑进度恢复与 S1–S4 全过。

### 冒烟/QA 经验（后续脚本必读）
- **不要拿 `localStorage` 轮询当实时播放器状态**：持久化有 1s+ 节流，上限停止瞬间内存已是第 10 首而 localStorage 仍停在上一首，2.5s 后落盘完成会被误判为「停止后又跳歌」。实时断言用 `window.howler._src` 与 `window.howler._sounds[0]._node.paused`。
- **真实 Howler 与单测 mock 的差异**：`new Howl()` + `crossOrigin` 后的 `node.load()` 会中止首个请求再发第二个；CDP `Fetch.failRequest` 下每个 Howl 通常只有 1 个有效媒体请求入网，但 `onloaderror`/`onplayerror` 双通道仍可能重复回调，单测必须覆盖同一实例重复报错。
- **主列表行无 `data-track-id`**：`Track.tsx` 主列表用 `#main img.h-14` 定位；`data-track-id` 只在右侧队列 `PlayingNext.tsx` 有。`document.querySelector('.no-scrollbar')` 会命中主列表，选队列滚动容器要加 `find(v => v.querySelector('[data-track-id]'))`。
- **音量滑块点 0**：点在轨道内 1px 会得到 ~0.006 而非 0；点左边界外（`rect.left - 2`）触发钳制到 0。
- **electron-builder 命令行**：harness 里 `pnpm exec` 报 fnm 环境错；直接 `spawnSync(node, [node_modules/electron-builder/out/cli/cli.js, 'build', '-c', '.electron-builder.config.js', ...], { cwd: 'packages/desktop' })`（`-c` 相对 projectDir；从根目录传 `--projectDir` 会触发 afterPack workspace root 校验）。

## 46. 方向 A（2026-12-10）—— 交互一致性与响应式导航验收（PR #7 合并后）

### 验收结果（基线 `f2ab90d`）
- **清单 §2（4 项全过）**：候选包桌面端单击不播 / 双击播放 / 聚焦行 + CDP 可信 Enter 播放；主列表与右侧队列行右键统一菜单且 `defaultPrevented=true`。≤1023px 模拟视口下主列表与移动队列抽屉内均单击即播；抽屉把手打开、指示条点击关闭。
- **清单 §5（5 项全过）**：900px 切移动壳层且播放器可达，900 ↔ 桌面免刷新即时切换；移动顶栏全页面覆盖、一级页无返回 / 二级页返回可回退；「跟随系统」在 `Emulation.setEmulatedMedia` 切换 `prefers-color-scheme` 时免刷新实时跟随，显式深色不受系统浅色影响。
- **生产包冒烟**：对候选包 42710 直接跑 `scripts/smoke/smoke.mjs`，**53/53 非 dev 探针全部通过**（S3–S18，含 Discover 真实接口、MV 搜索、桌面歌词、多选、离线提示、下载面板主题）。

### 两个环境事实（避免后续误判）
1. **S1/S2 是 dev-only 探针**：`window.player` 只在 `import.meta.env.DEV` 挂载（`web/states/player.ts:70`）。对生产构建跑冒烟固定是 **53/66**（S1/S2 共 13 项报 `window.player` 不存在），不是回归；已在 `scripts/smoke/README.md` 写明。
2. **桌面 Electron 永远进不了窄屏移动布局**：主窗口 `minWidth: 1260`（`desktop/main/index.ts:123`）> 1023px 断点。清单 §5 的窄屏缩放在桌面真机不可达，只能靠 Web 或 CDP `Emulation.setDeviceMetricsOverride` 验证；若未来希望桌面窄窗口也用移动布局，需要先调低 `minWidth`。

### QA 脚本经验
- 设置页默认分类是 `general`，测外观/播放器设置前需先点「外观 / Appearance」「播放 / Player」分类。
- 切歌会重挂载 `PlayerMobile`，点 `mobile-queue-handle` 用「未开则再点」的幂等轮询，避免打在重挂载间隙。
- 被遮挡窗口里 framer-motion 退出动画偶发停滞（§19），抽屉关闭断言失败时先看 `visibilityState` 与行内 `style.transform`，隔离复跑确认。

## 47. 方向 A（2026-12-10）—— 会话自愈 / 搜索交互 / 可访问性验收 + 三处真实缺陷修复

### 验收结果（Windows x64 候选包 `release/rc3`）
- **清单 §3**：主动登出清理（真实账号）、301 自愈均通过；账号切换需第二个真实账号，保留待验。
- **清单 §6（3 项全过）**：`prefers-reduced-motion` 下呼吸背景静止且过渡归零；Slider（方向键/Home）、Switch（Space）、Browse Tabs（ArrowRight + 焦点跟随）键盘走查通过；搜索弹窗 Escape 关闭后焦点还原到顶栏搜索框。
- **清单 §9 剩余项**：搜索建议（类型标签、↑↓ 导航、Enter 单曲直接播放）、搜索历史（提交/点击直达/清空）、Discover 方向 + 换一批 + 整组播放（~100 首入队开播）全部通过。

### 修复的三处真实缺陷
1. **301 自愈从未接线成功（`web/utils/request.ts`）**：旧判断 `data?.code === 301 && data?.message === '未登录'` 与上游实际响应 `{ code: 301, msg: null }` / `{ code: 301, msg: '未登录' }` 不匹配（无 `message` 字段），导致 `teardownLocalSession` 从未触发。改为只认 `data?.code === 301`（同时覆盖 HTTP 200 + body 301）。新增 `test/utils/request.test.ts` 5 用例。
2. **会话清理后活跃 `useQuery` 仍显示旧账号（`web/utils/session.ts` + 7 个用户 Hook）**：
   - React Query v5 的 `cache.remove(query)` 只销毁 Query 并通知 QueryCache，**不通知挂载中的 QueryObserver**（组件测试 `SessionTeardown.test.tsx` 实测复现 `expected '1' not to be '1'`）。
   - 修复：先 `await IpcChannels.Logout` 清空 SQLite `AccountData`，再对已结算查询调用 `query.reset()`（回到 initialState 并通知 observer 重渲染/重取），仅对 `!query.isActive()` 的查询追加 `cache.remove`；进行中查询仍等结算后处理，避开 §11 的 `CancelledError` 坑。
   - 7 个用户 Hook 的 `GetApiCache` 异步回填统一加 `!reactQueryClient.getQueryData(key)` 守卫，防止慢磁盘读覆盖已返回的 `profile: null`。
3. **全局快捷键劫持交互控件 + Proxy 日志崩溃（`web/hooks/useApplyKeyboardShortcuts.ts`）**：
   - 焦点在 Switch/Button 上按 Space、在 Select 上按方向键时，全局快捷键抢先 `preventDefault`，控件无法键盘操作。
   - 残留 `console.log('matched', matched)` 打印 Valtio `useSnapshot` Proxy，生产环境 `electron-log` 接管 console 后抛 `An object could not be cloned`。
   - 修复：删除调试日志；跳过 `input/textarea/select/button/[role=switch]/[role=slider]/[role=tab]/[role=dialog]/contenteditable`。新增 `test/hooks/useApplyKeyboardShortcuts.test.tsx` 3 用例。

### 测试与门禁
- 新增 9 个用例（修复前均红），Web **152** / Desktop **38** / Server **12** 单测全绿；三端 `tsc` 0 error；lint 全部改动文件与 HEAD 对比零新增。

### 重要发现（待产品决策，本批未改）
- **Electron 生产包也会注册 Service Worker（根因已查明，待决策）**：`vite.config.ts` 在 `IS_ELECTRON=yes`（根 `pnpm build`/`dev` 注入）时启用 `VitePWA`，因代码未 import `virtual:pwa-register`，`injectRegister:'auto'` 自动向 `index.html` 注入 `/registerSW.js`。
  - **为何以前没影响**：① `vite-plugin-pwa` 的 `devOptions.enabled` 默认 `false`，dev 与 `pnpm smoke` 全程无 SW；② 此前候选包验收全部使用全新空 profile，首次加载无 SW 接管，直连本地 Fastify；③ 单独跑 `pnpm build:web`（不带 `IS_ELECTRON=yes`）本就不生成 SW。
  - **为何本轮爆发**：`session-rc.mjs` 首次复制了 15:34 运行过 `IS_ELECTRON=yes` 构建的 `account-20261210-153433` profile，其中已激活的 SW 预缓存了 `index.html` + `index-my6rJnZD.js` 并注册了 `NavigationRoute(createHandlerBoundToURL('index.html'))`，首次导航即返回旧包。且 `vite-plugin-pwa@1.3.0` 自动注入的 `registerSW.js` **只有 `register('/sw.js')`，没有 `controllerchange` 刷新逻辑**；若新构建不含 `sw.js`（404），浏览器更新检查失败会**无限期保留旧 SW**。
  - **真实用户影响**：从带 SW 的旧版升级后，首次启动仍会渲染旧 SW 缓存的旧 UI，需二次重启才生效；若某次构建去掉 `IS_ELECTRON=yes`，旧 SW 会永久滞留。
  - **已落地（2026-12-10，用户决策）**：`vite.config.ts` 中 `IS_ELECTRON=yes` 改为 `VitePWA({ selfDestroying: true, injectRegister: false, manifest: false })`——只产出自销毁 `sw.js`（`skipWaiting` → `unregister` → 重载窗口 → 清空全部 CacheStorage），不再注入 `registerSW.js` / `manifest.webmanifest`；Web 构建保留完整 PWA。
  - **实测**：① Electron 构建仅含自销毁 `sw.js`，HTML 无 `registerSW` 引用；Web 构建正常产出 `registerSW.js`/`sw.js`/manifest；② 用未删 SW 的 15:34 旧 profile 启动新包，首次加载旧壳后 **4 秒内**导航软更新自动拉取自销毁 `sw.js`，完成注销与清缓存并重载，最终 `regs: 0, caches: [], controller: false`。

### QA 脚本经验
- My 页路由是 `/`（不是 `/my`）；`SearchModal` 常驻挂载会保留上次关键词与 `activeIndex`，换词提交前需等 300ms 防抖重置选中项。
- 搜索页分类是普通 `<button>` 而非 `role=tab`；测 Tabs 方向键用 `/browse` 或 My 收藏区。
- CDP `Input.dispatchKeyEvent` 的 Ctrl 修饰键用位掩码 `modifiers: 2`；原生按钮 Space 激活可用 `rawKeyDown`。
- 真实「退出登录」会在网易服务端注销会话，保存的 QA 登录 profile 用后即失效，需重新扫码。
- Windows 重打目录偶发 `EPERM rename`（杀软/索引器短暂占目录），换新输出目录（如 `release/rc3`）即可；仅改 web 时可用 `@electron/asar` extract → 替换 `web/` → pack 秒级热替换。

## 48. 方向 A（2026-12-11）—— 音质 / 缓存 / 下载与 Web 回归验收（RC4 → RC5，`1cc07f3`）

### 验收结果
- **清单 §4**：音质切换（进度保持、播放不中断、徽标如实上报）、缓存分档与回退、断网重播、缓存占用显示与清除、真实曲目下载与重启后资源管理器定位全部通过。
- **清单 §10（3/3 完成）**：生产 Web 主流程无回归；Web 设置页不渲染桌面专属缓存区块；未登录 My 页登录引导 + 登录弹窗自动弹出且可正常关闭。
- **设计确认（非缺陷）**：`audio.ts` 的 `findAudio(id, level) ?? findBestAudio(id)` 在请求未缓存档位时会复用该曲已缓存的最高码率文件（§13「本地播放更高音质无害」），徽标如实显示实际码率。

### `1cc07f3` 修复的四处问题
1. **断网时已缓存曲目卡死 Loading（`web/api/hooks/useTracks.ts`）**：`fetchAudioSourceWithReactQuery`（`staleTime: 0`）默认 `networkMode: 'online'`，浏览器 `offline` 时 React Query 直接 paused，连本地 `127.0.0.1` 的缓存路由都不请求。为 `fetchAudioSourceWithReactQuery` / `fetchTracksWithReactQuery` / `useTracks` 设置 `networkMode: 'always'`（新增 `useTracks.offline.test.ts`）。
2. **打包后音频缓存占用恒为 `0 B`（`desktop/main/ipcMain.ts`）**：esbuild 将 `fast-folder-size` 内联后 `__dirname` 变为 `app.asarmain`，尝试执行 `app.asarmainindu.exe`（Windows 无法运行 asar 内 exe）。改为纯 Node `getDirectorySize`（`desktop/main/utils/dirSize.ts` + 3 单测），并移除 `fast-folder-size` 依赖及其 `du.exe` 安装包负担；RC4 实测正确显示 14.8 MB / 11.8 MB 并清零。
3. **缓存音质元数据与播放响应不一致 + 冗余取流（`web/utils/player.ts`）**：删除 `_cacheAudio` 二次请求 `/song/url`，改为在 `howler.once('load')` 直接用本次播放响应的 `quality.br / quality.level` 落盘，并补 `_howler === howler` 过期实例守卫（新增 `player.quality.test.ts` 用例）。
4. **矛盾音质徽标（`NowPlaying/Info.tsx`）**：旧缓存或上游回报 `level='exhigh'` 但实际 `br=128000` 时，不再显示「320K · 128kbps」，只显示真实码率（新增 `NowPlayingQuality.test.tsx`）。

### 门禁与经验
- 三端单测 **210 项全绿**（Web 157 / Desktop 41 / Server 12），三端 `tsc` 0 error。
- **CDP 断网模拟的坑**：`Network.emulateNetworkConditions({ offline: true })` 会连 `127.0.0.1` 回环请求一起阻断，不等于真实拔网线。验证桌面端离线缓存播放应只拦截非 localhost 外部请求，并用 `navigator.onLine=false` + `offline` 事件驱动 UI 与 React Query 离线态。

## 49. 新一轮前三项特性合流与验收加固（2026-12-28）

从并行 worktree `agents/fca94192-65db-45df-bf3e-c38cf1053433` 审查并合流 2026-12-11 产品路线前 3 项特性到 `personal/razachan`（保留本分支 RC5 验收文档更新，合并路线图进展）：

### 合流内容
1. **播放失败恢复**：`player.ts` 增加 `_audioAttempt` 竞态隔离、`failedTrackIDs`、`stoppedOnPlaybackFailure` 与 `retryFailedTrack()`；桌面 `Controls` 与移动 `PlayerMobile` 停播时复用播放按钮为重试入口；共享队列 `PlayingNext` 在已跳过曲目行显示「未能播放」与单曲重试按钮；`Layout`/`LayoutMobile` 在停播无元数据场景下保持播放器可见。
2. **歌单内查找**：`Playlist.tsx` 增加按歌名与歌手（NFKC + 多词）筛选的查找栏，复用完整曲目元数据、保持原歌单播放上下文、筛选态禁用排序与多选、清空/Esc 恢复原虚拟列表滚动位置；路由切换歌单时通过 `key={id}` 自动重置状态。
3. **单曲歌词校准**：新增 `LyricTimingMenu`、`states/lyricOffsets.ts`、`utils/lyricTiming.ts` 与 `IpcChannels.SyncLyricOffset`（三处契约同步 + 主进程校验 `win.webContents` 并在歌词窗 `did-finish-load` 时补发）；主歌词页与桌面歌词窗共享偏移规则、暂停时即时重绘逐行与逐词填充、双击歌词按反推音频时间定位；仅对网易云原版录音（含已识别的 `netease` 桌面缓存）开放校准。

### 审查发现并已顺手加固的四处问题
1. **键盘快捷键拦截 `<summary>`（`useApplyKeyboardShortcuts.ts`）**：`LyricTimingMenu` 使用 `<details><summary>`，全局快捷键白名单此前漏了 `summary`，焦点在菜单按钮按 Space 会被 `playPause` 劫持。已补入 `summary` 并新增回归单测。
2. **删除已失败的当前曲目残留停播态（`player.ts`）**：`deleteFromPlaylist()` 删除当前失败曲目且队空/首尾无邻曲时，`stoppedOnPlaybackFailure` 会因 `prevTrack/nextTrack` 早退而永久卡在 `true`。已在删当前曲目时清除该标记并在队空时重置 `_track` 并暂停，新增单测锁定。
3. **歌单内查找空元数据容错（`Playlist.tsx`）**：过滤字段补 `track.name ?? ''` 与 `(track.ar ?? []).map(a => a?.name ?? '')` 防御。
4. **新增测试 Lint 违规（`PlaylistFind.test.tsx`）**：匿名 mock 函数内调 `useImperativeHandle` 触发 `react-hooks/rules-of-hooks`，改为命名组件 `MockTrackListVirtual`，所有新增与改动文件实现**零新增 ESLint 错误**。

### 门禁与验证
- 三端单测 **219 项全绿**（Web 26 文件 / 166 用例 + Desktop 7 文件 / 41 用例 + Server 3 文件 / 12 用例）。
- 三端类型检查全部 **0 error**（web / desktop / server）。
- 新增与改动文件 ESLint **零新增错误**，Vite 生产构建通过。
- **待人工/桌面真机验证**：桌面歌词窗实时偏移同步与暂停重绘手感、长歌单查找滚动恢复与播放、断网/失败队列重试交互；并行 worktree `fca94192` 已合流并清理。

## 50. 路线图第 4 项：桌面从「已下载」直接离线播放（2026-12-28）

### 实现内容
- **桌面端文件登记与流式路由**：新增 `desktop/main/utils/downloadedAudioRegistry.ts`，仅登记显式下载记录传入的绝对音频路径，校验正整数 id、音频扩展名（mp3/flac/m4a/ogg/opus/aac/wav/webm）、文件存在、常规文件且非空；新增 `desktop/main/appServer/routes/downloadedAudio.ts` 提供 `GET /r3playx/downloaded/:file`，支持 200/206/416、Range、正确 Audio Content-Type 与流读取，未登记/扩展名不匹配/文件已删除返回 404。
- **IPC 契约**：`shared/IpcChannels.ts` 新增 `PrepareDownloadedAudio`（Params `{ id, savedPath }`，Returns `{ ok: true, extension } | { ok: false, reason: 'missing' | 'invalid' }`），`desktop/main/ipcMain.ts` 连接 registry。
- **Web 元数据持久化**：`states/downloads.ts` 的 `DownloadedItem` 增加可选 `track` 元数据（name/artists/album/coverUrl/durationMs/quality），旧记录仍按 `title` 回退；`utils/download.ts` 下载完成时写入完整曲目元数据与推断来源/码率/档位；`utils/downloadedPlayback.ts` 负责从记录构建本地 Track、音质与回退解析。
- **播放链路**：新增 `api/downloadedAudio.ts` 调用 IPC 构造本地 URL；`utils/player.ts` 新增 `playbackSource: 'online' | 'downloaded'`、`playDownloaded(id)`、下载队列切歌、缺失文件提示与重试，下载模式完全不请求在线曲目/音源且跳过 `cacheAudio`；`utils/playerState.ts` 白名单持久化恢复 `playbackSource`，离线冷启动静默恢复本地曲目。
- **离线队列**：`PlayingNext.tsx` 在下载来源下关闭 `useTracks` 在线查询，改用本地持久化元数据构建队列（`buildDownloadedQueueTracks`）；修复真机验收中发现的离线队列仍请求在线曲目详情问题。
- **入口与展示**：`Topbar/DownloadsButton.tsx` 在桌面端为已下载记录显示播放按钮（Web 端不显示）；`NowPlaying/Info.tsx` 音质徽标增加「已下载」标记且无档位时不误报替代音源；中英文新增 `downloads.play`、`downloads.file-missing`、`downloads.file-invalid`。

### 边界与语义
- 只处理本应用显式下载文件；自动播放缓存不算下载，不扫描下载目录/磁盘，不向 Web 承诺本地文件库。
- 每条记录按 `savedPath` 绝对路径播放，切换默认下载目录不影响旧文件；文件缺失/无效时明确 toast 并保持可重试，不回退在线请求。
- 已下载队列保持本地来源，切回普通歌单/FM 恢复 online 源；下载文件的音质与来源持久化以支持音质展示与歌词校准门控。

### 测试与门禁
- 新增桌面测试：`test/downloadedAudioRegistry.test.ts`（6 用例）、`test/downloadedAudioRoute.test.ts`（Range/Content-Type/400/404/删除后失效）。
- 新增 Web 测试：`test/utils/downloadedPlayback.test.ts`、`test/utils/player.downloaded.test.ts`、`test/utils/download.test.ts`；补充 `downloads.test.ts`、`playerState.test.ts`、`NowPlayingQuality.test.tsx`。
- 结果（2026-12-28 复跑）：Web 29 文件 / 184 用例、Desktop 9 文件 / 50 用例通过；web/desktop `test:types` 0 error；Web 生产构建通过（含既有 chunk 体积提示）。ESLint 改动范围仅剩历史既有错误（ipcMain/IpcChannels/Info/player 既有问题），新增文件与新增代码零新增错误。
- **Windows 桌面真机验收通过（2026-12-28）**：对 electron-builder `win-unpacked/R3PLAYX.exe` 使用独立 `--user-data-dir` 与远程调试执行验收脚本，全部 10 项通过：
  - 真实 UI 下载一首歌曲，文件落盘（约 9.6 MB mp3）、记录含完整 track 元数据与 `exhigh` 档位/码率/来源，未写入 `audio_cache`。
  - 关闭应用后把 `config.json` 的 `downloadsDir` 改为新目录，断网/拦截外部与 `/netease` 请求后冷启动；默认目录已切换，旧绝对路径记录仍保留并可播。
  - 点击下载面板播放按钮，Howler 从本地 `/r3playx/downloaded/<id>.mp3` 实际播放超过 1.2 秒，音质徽标显示「已下载」；期间无 `/song/url`、无针对已下载曲目的 `/song/detail` 请求、无自动缓存写入。
  - 真实打包服务上验证本地音频路由：Range 返回 206（100 bytes、`audio/mpeg`、正确 `Content-Range`/`Accept-Ranges`），未登记 id 与错误扩展名 404，非法文件名 400。
  - 移走已下载文件后离线冷启动点击播放，显示「已下载文件已被移动或删除」且不播放、不回退在线查询；恢复文件后再次点击播放按钮可重新本地播放。
- 真机验收中发现并修复：离线冷启动点击已下载播放后，`PlayingNext` 仍调用 `useTracks` 请求在线曲目详情；现下载来源下禁用在线查询并用本地持久化元数据构建队列。

## 51. 桌面端音频缓存容量上限与自动 LRU 淘汰（2026-12-30）

基于 [`docs/ai/plans/2026-12-29-audio-cache-lru-limit.md`](plans/2026-12-29-audio-cache-lru-limit.md)（v2），采用 Paseo 多模型跨家族流程完成交付并合流回 `personal/razachan`（`9a61219` + 终审加固提交）。

### 交付内容
- **主进程 LRU 引擎与物理边界校验（`packages/desktop/main/utils/audioCacheEviction.ts`）**：
  - 严格白名单档位 `null`（不限制）与 `[512, 1024, 2048, 4096, 8192]` MB，`Get`/`Set`/`prune` 三路强制 `normalizeAudioCacheLimitMB()`，损坏/非法值安全回落 `null`。
  - 纯函数 `planAudioCacheEviction` 仅纳入 `audio_cache` 直接普通白名单文件；优先淘汰孤儿文件，再按物理文件级 `max(queriedAt) ASC, fileName ASC` 输出全量有序候选 `orderedCandidates`，自动跳过 `protectedFileNames`（刚落盘文件与活动读取集合）。
  - 执行器 `executeAudioCachePrune` 与 `verifyAudioCacheRootBoundary`：扫描前与每次 `unlink` 前通过 `lstat` + `realpath` 拦截 symlink / Windows junction 与目录逃逸，在边界 `await` 之后与 `unlink` 之前同步复检实时读取租约（消除竞态窗口）；遇 `ENOENT` 清理 DB 行，遇 Windows `EBUSY/EPERM/EACCES` 保留 DB 行并上报 `pruneComplete: false` / `failedCount`。
- **并发一致性协调器与精确 DB 操作（`packages/desktop/main/cache.ts`、`db.ts`、`store.ts`、`ipcMain.ts`、`packages/shared/IpcChannels.ts`）**：
  - 单一异步串行队列保护 `setAudio` 的 finalize（rename → upsert → prune）、`setAudioCacheLimit` 与 `clearAudioCache`；引入 `clearGeneration` 代际号确保 Clear 返回后并发旧写入放弃落盘；`setAudio` 改用 `${id}-${randomUUID()}.download` 消除同 id 临时文件碰撞。
  - `db.ts` 新增物理文件级 `deleteAudio(id, level)`、`touchAudioFile(id, bitRate, format, queriedAt)`、`deleteAudioFileRows(id, bitRate, format)`；`cache.getAudio` 维护 `activeAudioReads` 流读取租约（stream `close`/`error` 释放）。
  - `IpcChannels.ts` 三处同步新增 `GetAudioCacheLimit` 与 `SetAudioCacheLimit`；`GetAudioCacheSize` 入口增加 `verifyAudioCacheRootBoundary` 守卫，边界不安全时拒绝扫描并回落 `'0 B'`。
- **桌面设置页 UI 与状态一致化（`packages/web/pages/Settings/General.tsx`、`i18n/locales/*.json`）**：
  - 仅在桌面端渲染「音频缓存上限」选择器（复用 `Controls.tsx` `Select<string>`），双序号守卫（`requestSeqRef` + `cacheSizeSeqRef`）与卸载守卫防乱序覆盖；`pruneComplete: false` 保留新上限并提示部分清理；IPC 失败时 `toast.error` 并通过 `syncAudioCacheState` 回读主进程真实状态。

### 门禁与验证（2026-12-30 合流后全量实测）
- **三端单测 299/299 全绿**：Desktop 11 文件 / 94 用例（+`audioCacheEviction.test.ts` 20、+`audioCachePruneExecutor.test.ts` 24）、Web 30 文件 / 193 用例（+`SettingsCache.test.tsx` 9）、Server 3 文件 / 12 用例。
- **三端类型检查 0 error**：`desktop test:types`、`web test:types`、`server tsc --noEmit` 全过。
- **生产构建全绿**：`pnpm --filter desktop build` 与 `pnpm build:web` 均成功。
- **ESLint 零新增**：新增文件 0 error，`cache.ts`/`ipcMain.ts`/`General.tsx` 与基线错误完全一致（零新增）。
- **最终增量独立复审（2026-12-30）**：Reviewer-Astra 对 `492527a` 两处安全加固给出 `VERDICT: PASS`，无 BLOCKER；补跑 `audioCachePruneExecutor.test.ts` 真实 Vitest 24/24 通过。记录两个 NON-BLOCKING：`GetAudioCacheSize` 的 `missing` 分支仍进入目录大小统计（正常返回 `0 B`，后续可改为仅 `boundary.status === 'ok'` 时统计）；同步租约复检与 unlink 提交之间已无异步让出点，但 unlink 提交后才建立的新读取租约无法撤销已提交删除，属于既有并发边界。
- **NON-BLOCKING 闭环（2026-12-31）**：`GetAudioCacheSize` 改为仅 `boundary.status === 'ok'` 时统计；新增 `pendingAudioDeletions` 逐文件删除标记，unlink 期间的新 `getAudio` 直接按未命中返回，不再进入旧文件或触碰元数据。新增真实交错回归用例后 Desktop 95/95、`test:types` 与生产构建通过；既有 ESLint 18 条基线不变，新增工具/测试代码零新增错误。

### Windows 真机复核（2026-12-30，通过）
- 使用当前源码新构建的独立 `release/qa-lru/win-unpacked` 候选包与隔离用户目录，真实操作设置页并完整重启 Electron：**5/5 项通过**。
- 512 MB 选择器与 `config.json` 同步保存，重启后 IPC 与 UI 均保持 512 MB。
- 注入 3 × 300 MiB 白名单孤儿文件后，真实扫描显示 944 MB；对最旧文件施加 Windows `FileShare.None` 锁，设置仍保存为 512 MB，后续候选继续裁剪，保留锁定文件并显示「部分文件暂未清理」与 315 MB。
- 解锁并新增另一份 300 MiB 文件重新形成超限后，原锁定最旧文件成功删除，剩余 300 MiB 文件因已低于上限而保留，大小与提示正确。证据与脚本见 `tmp/qa-cache-lru/`。

### 多模型 Worktree 协同经验（供后续任务参考）
- **新 Worktree 缺失 `@tailwindcss/oxide-win32-x64-msvc`**：Windows 下 Paseo Worktree 的 `pnpm install` 偶发漏链可选原生包导致 Web Vitest 无法加载 Tailwind v4；从主仓 `node_modules/@tailwindcss/oxide-win32-x64-msvc` 复制到 Worktree 即可解决。
- **跨家族独立审查高收益**：三轮跨家族只读复核实际抓到 4 类隐蔽缺陷（`CacheAPIs.Artist` 误改负载、失败后前端乐观态回退漂移、扫描/删除窗口的实时读取租约与全量候选补位、junction 物理根目录边界与 `GetAudioCacheSize` 入口守卫），建议后续核心主进程/并发改动继续沿用跨家族验收门禁。



## 52. 方向 D：上游音源失效时的降级体验与错误提示（2026-12-31）

- `shared/audioSourceFallback.ts` 与 `shared/api/Track.ts` 约定可选的 `r3playFallback`。Desktop / Server 两份网易云音源路由统一标记试听、空结果和请求异常，清空试听地址时保留其余响应字段。
- Web `utils/player.ts` 沿用 §49 的重试、静默跳歌和连续失败上限。仅在内存记录已确认的原因，`PlayingNext`、`NowPlaying/Info` 与停播提示共用中英文文案，未确认时沿用通用提示。
- 验证：Desktop 98、Server 14、Web 204 项 Vitest 通过，覆盖返回体、模拟路由、分类、播放器恢复及队列和停播提示。三端类型检查、Web 生产构建通过，限定范围 ESLint 零新增。
- **UNTESTED**：真实上游和替代源可用性、桌面真机断网与缓存命中、实际音频解码和手动重试交互。
