/**
 * Discover 抽样管线的来源溯源（纯函数）。
 *
 * 封面墙的每张封面都来自某个歌单——合并曲目时记录 trackId → 歌单名
 * 的映射，让"这张封面为什么出现"可以被回答（悬停显示来源）。
 */

export interface SourcePlaylist {
  name?: string
  trackIds?: { id: number }[]
}

/** 合并多个歌单的曲目并记录来源（同一曲目归属首个出现的歌单） */
export function buildTrackSourceMap(
  playlists: SourcePlaylist[]
): { ids: number[]; trackSource: Map<number, string> } {
  const ids: number[] = []
  const trackSource = new Map<number, string>()
  for (const playlist of playlists) {
    const name = playlist?.name
    for (const track of playlist?.trackIds ?? []) {
      ids.push(track.id)
      if (name && !trackSource.has(track.id)) {
        trackSource.set(track.id, name)
      }
    }
  }
  return { ids, trackSource }
}
