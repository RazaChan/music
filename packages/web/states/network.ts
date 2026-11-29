/**
 * 网络在线状态（valtio）。
 *
 * 监听浏览器 online/offline 事件（Electron 渲染层与 Web 同样适用）。
 * 用途：离线时的全局提示（仅缓存内容可播）——与播放徽标的"缓存"
 * 标识共同构成离线体验闭环。注意 navigator.onLine 只反映网络连接，
 * 不代表上游 API 可达；它适合作为"明显离线"的快速信号。
 */
import { proxy } from 'valtio'

export const networkStatus = proxy<{ online: boolean }>({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
})

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    networkStatus.online = true
  })
  window.addEventListener('offline', () => {
    networkStatus.online = false
  })
}
