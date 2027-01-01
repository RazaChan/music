/**
 * Discover 抽样管线的来源溯源（纯函数）。
 *
 * 封面墙的每张封面都来自某个歌单——合并曲目时记录 trackId → 来源歌单
 * `{ id, name }` 的映射，让"这张封面为什么出现"可以被回答并直达来源歌单。
 */

export interface SourcePlaylist {
  id?: number
  name?: string
  trackIds?: { id: number }[]
}

export interface TrackSource {
  id: number
  name: string
}

/** 校验来源歌单 ID：仅接受正的安全整数，不做字符串强制转换 */
export function isValidSourcePlaylistId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

/** 合并多个歌单的曲目并记录来源（同一曲目归属首个有效来源歌单） */
export function buildTrackSourceMap(
  playlists: SourcePlaylist[]
): { ids: number[]; trackSource: Map<number, TrackSource> } {
  const ids: number[] = []
  const trackSource = new Map<number, TrackSource>()
  for (const playlist of playlists) {
    const id = playlist?.id
    const name = playlist?.name
    const hasValidSource =
      isValidSourcePlaylistId(id) && typeof name === 'string' && name.trim().length > 0
    for (const track of playlist?.trackIds ?? []) {
      ids.push(track.id)
      if (hasValidSource && !trackSource.has(track.id)) {
        trackSource.set(track.id, { id, name })
      }
    }
  }
  return { ids, trackSource }
}
