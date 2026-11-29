# 生产包体积审计 — 2026-11-30

> 采集：`pnpm --filter web build`（web 生产构建）+ `dist/stats.html`
> （rollup-plugin-visualizer，已在 vite.config 无条件启用）。
> 口径：web 生产包；桌面渲染包同构（差异仅 PWA 插件）。

## 总览

| 指标 | 审计前 | 快赢后（本批） |
|---|---|---|
| 主包（index-*.js） | 1172 KB / gzip 398 KB | **1128 KB / gzip 380 KB** |
| 懒加载 DescriptionViewer chunk | 575 KB / gzip 180 KB | 不变（含 hls.js 534K + dompurify 130K） |
| 其余 chunk | 0.6–32 KB（路由级分割健康） | 不变 |

## 主包构成（rendered，降序）

| 模块 | 大小 | 处置 |
|---|---|---|
| react-dom/client | 540 KB | 框架本体，必需 |
| ~~GSAP ScrollTrigger (+Observer)~~ | ~~136 KB~~ | **本批移除**：全仓零使用（快赢①，实测 -45KB rendered / -17.5KB gzip） |
| GSAP core + CSSPlugin + ScrollToPlugin | ~230 KB | 8 处使用（歌词滚动/封面/菜单/页面过渡），保留 |
| howler | 111 KB | 播放器核心，首屏合理（恢复需要） |
| react-virtuoso | 87 KB | 列表基建，保留 |
| i18next (+语言包) | 80 KB+ | 候选：语言包动态 import（快赢②，未做） |
| react-ga4 | 25 KB | 候选：initGA 时动态 import（小收益） |
| svg-icons sprite | 42 KB | 图标系统，保留 |

## 懒加载 chunk 说明

`DescriptionViewer` chunk（575 KB）实为"详情页增强包"：hls.js（MV 播放）
+ dompurify（描述净化）——**不在首屏路径**，路由级懒加载已生效。
vite 的 >500KB 警告来自它，可接受（或后续把 hls 再降为视频播放时动态 import）。

## 已执行快赢

### ① 移除 ScrollTrigger 注册（2026-11-30）

- 审计发现：`gsapSetup.ts` 注册了 ScrollTrigger（110KB）+ 其依赖 Observer（26KB），
  但**全仓零使用**（GSAP 实际使用面：core/ScrollToPlugin 的 8 处调用）
- 处置：移除注册与 re-export（`gsapSetup.ts` 留注释说明如何恢复）
- 实测：主包 -45KB rendered / -17.5KB gzip

## 后续候选（未做）

1. **i18n 语言包动态 import**（首包再减 ~80KB+，中风险：初始化时序）
2. **react-ga4 动态 import**（~25KB，低风险小收益）
3. **hls.js 二级懒加载**（点 MV 播放才加载，DetailViewer chunk 再减 534KB——
   影响的是首次播 MV 的延迟，需权衡）

## 复测方式

```bash
pnpm --filter web build        # chunk 表
# 模块级明细：dist/stats.html（浏览器打开可交互浏览）
```
