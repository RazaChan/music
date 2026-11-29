/**
 * GSAP 全局配置 — 注册插件 + 设置默认缓动
 *
 * 在 App 入口（main.tsx）顶部 import 一次即可。
 * 其他组件直接从这里 re-export gsap，确保插件在使用前已注册。
 *
 * 2026-11-30 包体审计（docs/perf/bundle-audit.md）：ScrollTrigger 全仓零使用，
 * 移除注册（连带其依赖 Observer，合计 ~136KB rendered / ~40KB gzip 出首包）。
 * 若未来需要滚动触发效果，重新引入并在此注册。
 */
import { gsap } from 'gsap'
import { ScrollToPlugin } from 'gsap/ScrollToPlugin'

gsap.registerPlugin(ScrollToPlugin)

// 全局默认缓动 — 比 CSS ease-out 更有"弹性感"
gsap.defaults({
  ease: 'power2.out',
  duration: 0.5,
})

export { gsap }
