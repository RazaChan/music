/**
 * 显式下载任务状态（valtio）。
 *
 * 与「播放缓存」是两套产品模型：播放缓存自动、可过期、用户无感；
 * 这里的下载是显式任务 —— 有进度、可取消/重试、完成后可定位文件
 * （桌面端）或交给浏览器保存（Web 端）。
 */
import { proxy } from 'valtio'

export type DownloadStatus = 'downloading' | 'completed' | 'failed' | 'cancelled'

export interface DownloadTask {
  /** 以 trackID 作为任务 id：同一曲目同时只有一个任务 */
  id: number
  title: string
  filename: string
  status: DownloadStatus
  loaded: number
  /** 0 = 未知 */
  total: number
  /** 桌面端完成后的磁盘路径（用于"打开所在文件夹"） */
  savedPath?: string
  error?: string
  startedAt: number
}

export const downloads = proxy<{ tasks: DownloadTask[] }>({ tasks: [] })

export const upsertDownloadTask = (task: Omit<DownloadTask, 'startedAt'>) => {
  const existing = downloads.tasks.findIndex(t => t.id === task.id)
  if (existing >= 0) {
    downloads.tasks[existing] = { ...task, startedAt: Date.now() }
  } else {
    downloads.tasks.unshift({ ...task, startedAt: Date.now() })
  }
}

export const updateDownloadProgress = (id: number, loaded: number, total: number) => {
  const task = downloads.tasks.find(t => t.id === id)
  if (!task || task.status !== 'downloading') return
  task.loaded = loaded
  if (total > 0) task.total = total
}

export const setDownloadStatus = (
  id: number,
  status: DownloadStatus,
  extra?: Partial<Pick<DownloadTask, 'savedPath' | 'error'>>
) => {
  const task = downloads.tasks.find(t => t.id === id)
  if (!task) return
  task.status = status
  if (extra?.savedPath !== undefined) task.savedPath = extra.savedPath
  if (extra?.error !== undefined) task.error = extra.error
}

export const clearFinishedDownloads = () => {
  downloads.tasks = downloads.tasks.filter(t => t.status === 'downloading')
}

export const activeDownloadCount = () =>
  downloads.tasks.filter(t => t.status === 'downloading').length

// ── 已下载记录（持久化）────────────────────────────────────────────────
// 任务列表是会话态；已下载记录跨重启保留（localStorage），让磁盘上的
// 下载资产在应用内可见、可定位。移除仅删记录，不动磁盘文件。

export interface DownloadedTrackQuality {
  level: string | null
  br: number | null
  source: string | null
}

export interface DownloadedTrackMeta {
  name: string
  artists: string[]
  album?: string
  coverUrl?: string
  durationMs?: number
  quality?: DownloadedTrackQuality
}

export interface DownloadedItem {
  id: number
  title: string
  filename: string
  savedPath: string
  finishedAt: number
  /** 下载时保存的曲目信息与音质，供离线冷启动直接播放 */
  track?: DownloadedTrackMeta
}

const DOWNLOADED_STORAGE_KEY = 'downloadedItems'
const MAX_DOWNLOADED_ITEMS = 200

const loadDownloaded = (): DownloadedItem[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(DOWNLOADED_STORAGE_KEY) || '[]')
    if (!Array.isArray(raw)) return []
    return raw.filter(
      (item): item is DownloadedItem =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'number' &&
        typeof item.savedPath === 'string'
    )
  } catch {
    return []
  }
}

export const downloaded = proxy<{ items: DownloadedItem[] }>({ items: loadDownloaded() })

const persistDownloaded = () => {
  try {
    localStorage.setItem(DOWNLOADED_STORAGE_KEY, JSON.stringify(downloaded.items))
  } catch {
    /* ignore */
  }
}

export const recordDownloadedItem = (item: Omit<DownloadedItem, 'finishedAt'>) => {
  downloaded.items = [
    { ...item, finishedAt: Date.now() },
    // 同曲目去重置顶
    ...downloaded.items.filter(existing => existing.id !== item.id),
  ].slice(0, MAX_DOWNLOADED_ITEMS)
  persistDownloaded()
}

export const removeDownloadedItem = (id: number) => {
  downloaded.items = downloaded.items.filter(item => item.id !== id)
  persistDownloaded()
}

export const clearDownloadedItems = () => {
  downloaded.items = []
  persistDownloaded()
}
