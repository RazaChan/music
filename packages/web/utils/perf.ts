/**
 * 启动性能埋点（User Timing API）。
 *
 * 极低成本（performance.mark 是浏览器原生、微秒级），常驻开启；
 * 由 scripts/perf/startup-audit.mjs 采集，用于启动基线与回归对比。
 * 命名约定：app:<阶段>。时间零点为 navigationStart。
 */
export const perfMark = (name: string) => {
  try {
    performance.mark(name)
  } catch {
    /* SSR / 老环境无 User Timing —— 埋点永远不该影响功能 */
  }
}

/** 只标记一次（如"首个 API 返回"这类由拦截器触发的点） */
const fired = new Set<string>()
export const perfMarkOnce = (name: string) => {
  if (fired.has(name)) return
  fired.add(name)
  perfMark(name)
}
