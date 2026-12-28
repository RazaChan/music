import { proxy } from 'valtio'
import { clampLyricOffset } from '@/web/utils/lyricTiming'

export const LYRIC_OFFSETS_KEY = 'lyric-offsets'

function readOffsets(raw: string | null): Record<number, number> {
  try {
    const entries = Object.entries(JSON.parse(raw ?? '{}'))
    return Object.fromEntries(entries.flatMap(([id, value]) => {
      if (!/^[1-9]\d*$/.test(id) || typeof value !== 'number') return []
      const offset = clampLyricOffset(value)
      return offset ? [[id, offset]] : []
    }))
  } catch {
    return {}
  }
}

function loadOffsets() {
  try {
    return readOffsets(localStorage.getItem(LYRIC_OFFSETS_KEY))
  } catch {
    return {}
  }
}

export const lyricOffsets = proxy({ byTrack: loadOffsets() })
export const desktopLyricOffset = proxy({ trackID: 0, offsetMs: 0 })

export function setLyricOffset(trackID: number, ms: number) {
  if (!Number.isSafeInteger(trackID) || trackID <= 0) return
  const offset = clampLyricOffset(ms)
  if (offset) lyricOffsets.byTrack[trackID] = offset
  else delete lyricOffsets.byTrack[trackID]
  try {
    localStorage.setItem(LYRIC_OFFSETS_KEY, JSON.stringify(lyricOffsets.byTrack))
  } catch {
    // Keep the adjustment available for this session if storage is disabled.
  }
}

window.addEventListener('storage', event => {
  if (event.key === LYRIC_OFFSETS_KEY) lyricOffsets.byTrack = readOffsets(event.newValue)
})
