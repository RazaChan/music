import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { reserveDownloadFile } from '../main/utils/downloadDestination'

it('preserves an existing file and reserves different paths for concurrent downloads', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'r3playx-download-'))
  const original = path.join(directory, 'song.flac')
  await writeFile(original, 'existing file')
  try {
    const results = await Promise.all([
      reserveDownloadFile(directory, 'song.flac'),
      reserveDownloadFile(directory, 'song.flac'),
    ])
    try {
      expect(results.map(file => path.basename(file.path)).sort()).toEqual([
        'song (2).flac',
        'song (3).flac',
      ])
      expect(await readFile(original, 'utf8')).toBe('existing file')
    } finally {
      await Promise.all(results.map(async file => {
        await file.handle.close()
        await unlink(file.path)
      }))
    }
  } finally {
    await unlink(original)
    await rmdir(directory)
  }
})
