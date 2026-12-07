/**
 * 曲目多选状态（valtio）。
 *
 * 多选模式为全局单例（同一时刻一个列表处于多选），操作条根据当前
 * 上下文（是否自建歌单详情页）展示可用批量操作。
 */
import { proxy } from 'valtio'

export const trackSelection = proxy<{
  active: boolean
  /** 进入多选时所在的上下文（用于"从歌单删除"门） */
  contextPlaylistId: number | null
  selectedIds: number[]
}>({
  active: false,
  contextPlaylistId: null,
  selectedIds: [],
})

export const enterSelection = (firstTrackId: number, contextPlaylistId: number | null = null) => {
  trackSelection.active = true
  trackSelection.contextPlaylistId = contextPlaylistId
  trackSelection.selectedIds = [firstTrackId]
}

export const exitSelection = () => {
  trackSelection.active = false
  trackSelection.contextPlaylistId = null
  trackSelection.selectedIds = []
}

export const toggleSelect = (trackId: number) => {
  const index = trackSelection.selectedIds.indexOf(trackId)
  if (index >= 0) {
    trackSelection.selectedIds.splice(index, 1)
  } else {
    trackSelection.selectedIds.push(trackId)
  }
  // 全部取消后自动退出多选，避免空条悬挂
  if (trackSelection.selectedIds.length === 0) {
    exitSelection()
  }
}

export const selectAll = (trackIds: number[], max = 300) => {
  trackSelection.selectedIds = [...new Set(trackIds)].slice(0, max)
}

export const isSelected = (trackId: number) => trackSelection.selectedIds.includes(trackId)
