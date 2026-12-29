import fs from 'node:fs'
import path from 'node:path'

export const DOWNLOADED_AUDIO_EXTENSIONS =
  /\.(mp3|flac|m4a|ogg|opus|aac|wav|webm)$/i

export type PrepareDownloadedAudioResult =
  | { ok: true; extension: string }
  | { ok: false; reason: 'invalid' | 'missing' }

export function isValidDownloadedAudioPath(savedPath: unknown): savedPath is string {
  return (
    typeof savedPath === 'string' &&
    savedPath.length > 0 &&
    path.isAbsolute(savedPath) &&
    DOWNLOADED_AUDIO_EXTENSIONS.test(savedPath)
  )
}

/**
 * Registry of explicitly downloaded audio files exposed to the local server.
 * Paths arrive from persisted download records; no directory scanning and no
 * automatic playback cache entries are registered here.
 */
export class DownloadedAudioRegistry {
  private paths = new Map<number, string>()

  async prepare(id: number, savedPath: string): Promise<PrepareDownloadedAudioResult> {
    if (!Number.isSafeInteger(id) || id <= 0 || !isValidDownloadedAudioPath(savedPath)) {
      this.paths.delete(id)
      return { ok: false, reason: 'invalid' }
    }

    let stat: fs.Stats
    try {
      stat = await fs.promises.stat(savedPath)
    } catch {
      this.paths.delete(id)
      return { ok: false, reason: 'missing' }
    }
    if (!stat.isFile() || stat.size <= 0) {
      this.paths.delete(id)
      return { ok: false, reason: 'invalid' }
    }

    this.paths.set(id, savedPath)
    return { ok: true, extension: path.extname(savedPath).slice(1).toLowerCase() }
  }

  resolve(id: number): { path: string; size: number } | null {
    const savedPath = this.paths.get(id)
    if (!savedPath) return null

    try {
      const stat = fs.statSync(savedPath)
      if (!stat.isFile() || stat.size <= 0) {
        this.paths.delete(id)
        return null
      }
      return { path: savedPath, size: stat.size }
    } catch {
      this.paths.delete(id)
      return null
    }
  }
}

export default new DownloadedAudioRegistry()
