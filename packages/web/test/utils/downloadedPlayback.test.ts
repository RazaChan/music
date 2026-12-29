import { afterEach, describe, expect, it, vi } from 'vitest'
import { IpcChannels } from '@/shared/IpcChannels'
import { resolveDownloadedAudioUrl } from '@/web/api/downloadedAudio'
import type { DownloadedItem } from '@/web/states/downloads'
import {
  buildDownloadedQueueTracks,
  buildTrackFromDownloaded,
  createDownloadedTrackMeta,
  createDownloadedTrackQuality,
  getDownloadedQuality,
  inferAudioSource,
} from '@/web/utils/downloadedPlayback'

afterEach(() => {
  vi.unstubAllGlobals()
})

const makeItem = (overrides: Partial<DownloadedItem> = {}): DownloadedItem => ({
  id: 7,
  title: 'Artist - Song',
  filename: 'Artist - Song.mp3',
  savedPath: 'C:\\dl\\Artist - Song.mp3',
  finishedAt: 1,
  ...overrides,
})

describe('resolveDownloadedAudioUrl', () => {
  it('registers the record over IPC and builds the local route URL', async () => {
    const invoke = vi.fn().mockResolvedValue({ ok: true, extension: 'flac' })
    vi.stubGlobal('ipcRenderer', { invoke })
    const result = await resolveDownloadedAudioUrl({ id: 7, savedPath: 'C:\\dl\\Song.flac' })
    expect(invoke).toHaveBeenCalledWith(IpcChannels.PrepareDownloadedAudio, {
      id: 7,
      savedPath: 'C:\\dl\\Song.flac',
    })
    expect(result).toEqual({
      url: `${window.location.origin}/r3playx/downloaded/7.flac`,
    })
  })

  it('maps missing and invalid results to explicit errors', async () => {
    const invoke = vi.fn()
    vi.stubGlobal('ipcRenderer', { invoke })
    invoke.mockResolvedValueOnce({ ok: false, reason: 'missing' })
    await expect(resolveDownloadedAudioUrl({ id: 7, savedPath: 'C:\\dl\\a.mp3' })).resolves.toEqual({
      error: 'missing',
    })
    invoke.mockResolvedValueOnce({ ok: false, reason: 'invalid' })
    await expect(resolveDownloadedAudioUrl({ id: 7, savedPath: 'C:\\dl\\a.mp3' })).resolves.toEqual({
      error: 'invalid',
    })
    invoke.mockRejectedValueOnce(new Error('ipc failed'))
    await expect(resolveDownloadedAudioUrl({ id: 7, savedPath: 'C:\\dl\\a.mp3' })).resolves.toEqual({
      error: 'invalid',
    })
  })

  it('is unsupported outside the desktop shell', async () => {
    expect(await resolveDownloadedAudioUrl({ id: 7, savedPath: 'C:\\dl\\a.mp3' })).toEqual({
      error: 'unsupported',
    })
  })
})

describe('downloaded playback metadata helpers', () => {
  it('builds a playable Track from saved metadata without online details', () => {
    const item = makeItem({
      track: {
        name: 'Song',
        artists: ['Artist A', 'Artist B'],
        album: 'Album',
        coverUrl: 'https://p1.music.126.net/cover.jpg',
        durationMs: 210000,
        quality: { level: 'exhigh', br: 320000, source: 'netease' },
      },
    })
    const track = buildTrackFromDownloaded(item)
    expect(track.id).toBe(7)
    expect(track.name).toBe('Song')
    expect(track.ar.map(artist => artist.name)).toEqual(['Artist A', 'Artist B'])
    expect(track.al?.name).toBe('Album')
    expect(track.al?.picUrl).toBe('https://p1.music.126.net/cover.jpg')
    expect(track.dt).toBe(210000)
  })

  it('falls back to the legacy title format for older records', () => {
    const track = buildTrackFromDownloaded(makeItem({ title: 'Legacy Artist - Legacy Song' }))
    expect(track.name).toBe('Legacy Song')
    expect(track.ar.map(artist => artist.name)).toEqual(['Legacy Artist'])

    const plain = buildTrackFromDownloaded(makeItem({ title: 'Only Title' }))
    expect(plain.name).toBe('Only Title')
    expect(plain.ar).toEqual([])
  })

  it('builds the downloaded queue from local metadata in queue order', () => {
    const first = makeItem({
      id: 1,
      title: 'A - One',
      track: { name: 'One', artists: ['A'] },
    })
    const second = makeItem({
      id: 2,
      title: 'B - Two',
      track: { name: 'Two', artists: ['B'] },
    })
    const queue = buildDownloadedQueueTracks([first, second], [2, 999, 1])
    expect(queue.map(track => ({ id: track.id, name: track.name }))).toEqual([
      { id: 2, name: 'Two' },
      { id: 1, name: 'One' },
    ])
  })

  it('reports downloaded quality without marking it as automatic cache', () => {
    const item = makeItem({
      track: {
        name: 'Song',
        artists: [],
        quality: { level: 'lossless', br: 850000, source: 'netease' },
      },
    })
    expect(getDownloadedQuality(item)).toEqual({
      level: 'lossless',
      br: 850000,
      source: 'netease',
      fromCache: false,
      fromDownloaded: true,
    })
  })

  it('captures metadata and infers the source from the audio url when needed', () => {
    const track = {
      id: 7,
      name: 'Song',
      ar: [{ id: 1, name: 'Artist' }],
      al: { name: 'Album', picUrl: 'https://p1.music.126.net/cover.jpg' },
      dt: 1234,
    } as Track
    const quality = createDownloadedTrackQuality(
      { level: 'standard', br: 128000, source: null },
      'http://m8.music.126.net/a.mp3'
    )
    expect(quality).toEqual({ level: 'standard', br: 128000, source: 'netease' })
    expect(createDownloadedTrackMeta(track, quality)).toEqual({
      name: 'Song',
      artists: ['Artist'],
      album: 'Album',
      coverUrl: 'https://p1.music.126.net/cover.jpg',
      durationMs: 1234,
      quality,
    })
    expect(createDownloadedTrackMeta(null, quality)).toBeUndefined()
    expect(inferAudioSource('https://rr1.googlevideo.com/x')).toBe('youtube')
    expect(inferAudioSource('https://example.com/x.mp3')).toBeNull()
  })
})
