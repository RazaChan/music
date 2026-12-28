export const LYRIC_OFFSET_STEP_MS = 100
export const MAX_LYRIC_OFFSET_MS = 5000

export function clampLyricOffset(ms: number) {
  if (!Number.isFinite(ms)) return 0
  return Math.min(MAX_LYRIC_OFFSET_MS, Math.max(-MAX_LYRIC_OFFSET_MS, Math.round(ms)))
}

/** A positive offset delays the lyrics, without seeking the audio. */
export const lyricTimeAt = (audioTime: number, offsetMs: number) => audioTime - offsetMs / 1000

/** Seek to the audio time at which this adjusted lyric line appears. */
export const audioTimeAtLyric = (lineTime: number, offsetMs: number) =>
  Math.max(0, lineTime + offsetMs / 1000)

export function findLyricLine(time: number, lines: readonly { time: number }[]) {
  let low = 0
  let high = lines.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (lines[mid].time <= time) low = mid + 1
    else high = mid
  }
  return Math.max(0, low - 1)
}

/** Provider names alone cannot distinguish alternate recordings. */
export function isOriginalLyricRecording(audio: string, source: string | null, fromCache: boolean) {
  if (source === 'netease') return true
  if (source || fromCache) return false
  try {
    const host = new URL(audio).hostname
    return host.endsWith('.music.126.net') || host === 'music.126.net'
  } catch {
    return false
  }
}
