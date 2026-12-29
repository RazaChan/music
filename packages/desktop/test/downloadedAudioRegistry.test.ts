import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DownloadedAudioRegistry } from '../main/utils/downloadedAudioRegistry'

describe('DownloadedAudioRegistry', () => {
  let directory: string
  let registry: DownloadedAudioRegistry

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'r3playx-downloaded-'))
    registry = new DownloadedAudioRegistry()
  })

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  it('registers an existing absolute audio file and resolves its path and size', async () => {
    const file = path.join(directory, 'Song.MP3')
    await writeFile(file, 'abcdef')
    await expect(registry.prepare(1, file)).resolves.toEqual({ ok: true, extension: 'mp3' })
    expect(registry.resolve(1)).toEqual({ path: file, size: 6 })
  })

  it('rejects invalid ids, relative paths and non-audio extensions', async () => {
    const file = path.join(directory, 'song.mp3')
    const text = path.join(directory, 'notes.txt')
    await writeFile(file, 'abc')
    await writeFile(text, 'abc')
    for (const id of [0, -1, 1.5, Number.NaN]) {
      await expect(registry.prepare(id, file)).resolves.toEqual({ ok: false, reason: 'invalid' })
    }
    await expect(registry.prepare(1, 'song.mp3')).resolves.toEqual({ ok: false, reason: 'invalid' })
    await expect(registry.prepare(1, text)).resolves.toEqual({ ok: false, reason: 'invalid' })
    expect(registry.resolve(1)).toBeNull()
  })

  it('reports a missing file separately from an invalid path', async () => {
    const missing = path.join(directory, 'missing.flac')
    await expect(registry.prepare(2, missing)).resolves.toEqual({ ok: false, reason: 'missing' })
    expect(registry.resolve(2)).toBeNull()
  })

  it('rejects empty files and directories', async () => {
    const empty = path.join(directory, 'empty.mp3')
    await writeFile(empty, '')
    await expect(registry.prepare(3, empty)).resolves.toEqual({ ok: false, reason: 'invalid' })

    const folder = path.join(directory, 'folder.mp3')
    await mkdir(folder)
    await expect(registry.prepare(3, folder)).resolves.toEqual({ ok: false, reason: 'invalid' })
    expect(registry.resolve(3)).toBeNull()
  })

  it('drops the registered path once the file is removed', async () => {
    const file = path.join(directory, 'song.mp3')
    await writeFile(file, 'abc')
    await registry.prepare(4, file)
    await unlink(file)
    expect(registry.resolve(4)).toBeNull()
  })

  it('replaces an older registration for the same track and clears invalid updates', async () => {
    const first = path.join(directory, 'song.mp3')
    const second = path.join(directory, 'song.flac')
    await writeFile(first, 'abc')
    await writeFile(second, 'abcdef')
    await registry.prepare(5, first)
    await expect(registry.prepare(5, second)).resolves.toEqual({ ok: true, extension: 'flac' })
    expect(registry.resolve(5)?.path).toBe(second)

    await expect(registry.prepare(5, 'relative.flac')).resolves.toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(registry.resolve(5)).toBeNull()
  })
})
