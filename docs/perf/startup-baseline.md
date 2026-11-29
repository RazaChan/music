# 启动性能基线 — 2026-11-29

> 采集：`pnpm perf:startup`（scripts/perf/startup-audit.mjs，CDP + User Timing 埋点）
> 环境：Windows 11 / headless Edge / **dev 模式**（未压缩 + vite 按需编译）
>
> **口径声明**：dev 数字是**相对基线**——绝对值不代表生产包（生产为压缩打包），
> 用途是阶段占比分析与改动间的回归对比。生产基线需对打包产物另测。

## 基线数据（3 轮，run1 为冷浏览器缓存）

| 阶段（自 navigationStart，ms） | 冷 | 热（中位） |
|---|---|---|
| `app:html`（HTML 解析锚点） | 23 | 24 |
| `app:player-ready`（模块图内：播放器持久化恢复完成） | 582 | 404 |
| `app:entry`（模块图加载执行完成） | 599 | 420 |
| `app:react-render-call` | 600 | 420 |
| `app:react-mounted`（React 首次提交） | 723 | 514 |
| `app:first-api`（首个 API 成功返回） | 713 | 481 |
| First Contentful Paint | 728 | 524 |
| Load 事件 | ~1050 | 688 |
| JS 传输量 | **7337 KB**（206 模块） | 89 KB（缓存命中） |

## 阶段占比解读（热启动 ~520ms FCP）

```text
HTML(24) ──► 模块图执行 ~400ms ──► entry(420) ──► React 挂载 ~90ms ──► mounted(514)
                 ▲ 大头                          FCP ≈ 524
                 └ 其中播放器恢复（player-ready 于 ~404）占模块图后段
```

## 嫌疑点排序（按数据）

1. **模块图执行 ~400ms（占热启动 75%+）**：`main.tsx` 同步 import 链上的
   重依赖与副作用模块——framer-motion、GSAP（`gsapSetup`）、Howler、
   `virtual:svg-icons-register`、i18n 全量语言包。**生产构建会压缩但不改
   执行顺序**——这是生产启动的主要优化面
2. **播放器恢复同步卡在模块图里**（player-ready 距 entry 仅 ~16ms，即
   恢复几乎占满模块图尾段）：`states/player.ts` 模块加载即 `init()` →
   sanitize + Howler 构造 + `_playAudio(false)` 触发网络——与首屏渲染抢资源
3. React 挂载 ~90ms、首 API ~481ms：健康，无异常瀑布

## 快赢候选（下一批可选，按预期收益）

| 候选 | 预期收益 | 风险 |
|---|---|---|
| ~~播放器恢复的音频加载推迟到 `requestIdleCallback`~~ **已落地（§38）** | 结构性：音频 fetch/Howl 构造/FM 网络不再竞争首屏关键路径 | 已验证：60 项冒烟无回归 |
| i18n 语言包改动态 import | 首包减小 | 中（初始化时序） |
| 生产包体积审计（rollup-plugin-visualizer 已在 devDeps） | 定位生产首包构成 | 无（纯分析） |

## 回归约定

- dev 数字波动大（实测 run 间 ±2x），**不设自动门槛**；约定：`pnpm perf:startup`
  热启动 FCP 相比本基线（~520ms）**劣化超 2 倍**时人工复核
- 生产基线：发版流程中用打包产物 + `vite preview` 测一次，记录于本文档


## 变更记录

### 2026-11-29 快赢①落地（backlog §38）

恢复态音频/FM 加载改为 idle 调度（`requestIdleCallback` timeout 2s + 用户抢跑守卫）。
复测观察（3 轮热启动）：

- FCP 424–864ms（基线 336–540）——**在 dev 噪声内，无显著差异**；收益是结构性的
  （首屏关键路径上少了音频连接与 Howl 构造），预期在生产包上体现
- **`app:first-api` 语义变化**：此前首个 API 常是恢复音频的 fetch（抢跑），
  现在稳定为页面数据查询（~1080ms）——这正是改动目的，读数时勿当作劣化
- 功能回归：冒烟 60/60（含 S1 恢复场景的进度/不自动播/持久化断言）
