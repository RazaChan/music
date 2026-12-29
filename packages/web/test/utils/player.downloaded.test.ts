/**
 * player.ts 显式下载离线播放测试
 *
 * 目标行为：
 *  - playDownloaded 使用持久化的本地元数据与本地流地址，不请求在线曲目/音源
 *  - 已下载文件缺失时明确提示并停止，可通过重试恢复
 *  - 已下载队列切歌继续走本地文件，不把下载文件写入自动播放缓存
 *  - 切回普通列表恢复在线播放源；冷启动可直接恢复已下载曲目
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  howlSeek: vi.fn(() => 0),
  howlPause: vi.fn(),
  howlPlay: vi.fn(),
  howlPlaying: vi.fn(() => false),
  howlerVolume: vi.fn(),
  howlerUnload: vi.fn(),
  howlInstances: [] as Array<{
    options: Record<string, (...args: unknown[]) => void>
    handlers: Record<string, Array<() => void>>
    _src: string
  }>,
  fetchAudioSource: vi.fn(),
  fetchTracks: vi.fn(),
  fetchPersonalFM: vi.fn(() => new Promise(() => {})),
  cacheAudio: vi.fn(),
  toast: vi.fn(),
  resolveDownloaded: vi.fn(),
}))

vi.mock('howler', () => {
  class Howl {
    options: Record<string, (...args: unknown[]) => void>
    handlers: Record<string, Array<() => void>> = {}
    _src: string
    seek = mocks.howlSeek
    pause = mocks.howlPause
    play = mocks.howlPlay
    playing = mocks.howlPlaying
    once(event: string, cb: () => void) {
      const list = (this.handlers[event] ??= [])
      list.push(cb)
    }
    constructor(options: Record<string, (...args: unknown[]) => void> & { src?: string[] }) {
      this.options = options
      this._src = options.src?.[0] ?? ''
      mocks.howlInstances.push(this as never)
    }
  }
  return { Howl, Howler: { volume: mocks.howlerVolume, unload: mocks.howlerUnload } }
})

vi.mock('@/web/api/hooks/useTracks', () => ({
  fetchAudioSourceWithReactQuery: mocks.fetchAudioSource,
  fetchTracksWithReactQuery: mocks.fetchTracks,
}))
vi.mock('@/web/api/hooks/usePersonalFM', () => ({
  fetchPersonalFMWithReactQuery: mocks.fetchPersonalFM,
}))
vi.mock('@/web/api/hooks/usePlaylist', () => ({ fetchPlaylistWithReactQuery: vi.fn() }))
vi.mock('@/web/api/hooks/useAlbum', () => ({ fetchAlbumWithReactQuery: vi.fn() }))
vi.mock('@/web/api/hooks/useArtist', () => ({ fetchArtistWithReactQuery: vi.fn() }))
vi.mock('@/web/api/personalFM', () => ({ fmTrash: vi.fn() }))
vi.mock('@/web/api/r3play', () => ({ cacheAudio: mocks.cacheAudio }))
vi.mock('@/web/api/user', () => ({ scrobble: vi.fn() }))
vi.mock('@/web/api/downloadedAudio', () => ({
  resolveDownloadedAudioUrl: mocks.resolveDownloaded,
}))
vi.mock('react-hot-toast', () => ({ default: mocks.toast }))
vi.mock('@/web/utils/isLyricsWindow', () => ({ isLyricsWindow: false }))
vi.mock('@/web/states/settings', () => ({
  default: { audioQuality: 'exhigh', qqCookie: '', miguCookie: '', jooxCookie: '' },
}))

import { Mode, Player, State } from '@/web/utils/player'
import { downloaded } from '@/web/states/downloads'
import type { DownloadedItem } from '@/web/states/downloads'
import i18n from '@/web/i18n/i18n'

const lastHowl = () => mocks.howlInstances[mocks.howlInstances.length - 1]
const fireLoad = () => lastHowl().handlers['load']?.forEach(cb => cb())

const makeItem = (id: number): DownloadedItem => ({
  id,
  title: `Artist ${id} - Song ${id}`,
  filename: `Song ${id}.mp3`,
  savedPath: `C:\\dl\\Song ${id}.mp3`,
  finishedAt: 1,
  track: {
    name: `Song ${id}`,
    artists: [`Artist ${id}`],
    album: `Album ${id}`,
    coverUrl: 'https://p1.music.126.net/cover.jpg',
    durationMs: 210000,
    quality: { level: 'exhigh', br: 320000, source: 'netease' },
  },
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.howlInstances.length = 0
  downloaded.items = []
  mocks.howlPlaying.mockReturnValue(false)
  mocks.fetchAudioSource.mockResolvedValue({
    data: [{ url: 'https://m8.music.126.net/online.mp3', level: 'exhigh', br: 320000, source: 'netease' }],
  })
  mocks.fetchTracks.mockImplementation(({ ids }: { ids: number[] }) =>
    Promise.resolve({
      songs: ids.map(id => ({
        id,
        name: `Online ${id}`,
        ar: [{ id: 1, name: 'Online Artist' }],
        al: { id: 0, name: 'Online Album', picUrl: '' },
        dt: 1000,
      })),
    })
  )
  mocks.resolveDownloaded.mockImplementation((item: { id: number }) =>
    Promise.resolve({ url: `http://localhost:42710/r3playx/downloaded/${item.id}.mp3` })
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('playDownloaded', () => {
  it('uses local metadata and the local stream URL without online requests or auto caching', async () => {
    downloaded.items = [makeItem(7)]
    vi.stubGlobal('ipcRenderer', { invoke: vi.fn(), send: vi.fn() })
    const p = new Player()
    p.playDownloaded(7)

    await vi.waitFor(() => expect(mocks.howlInstances).toHaveLength(1))
    expect(p.playbackSource).toBe('downloaded')
    expect(p.trackList).toEqual([7])
    expect(p.trackID).toBe(7)
    expect(p.track?.name).toBe('Song 7')
    expect(p.track?.ar.map(artist => artist.name)).toEqual(['Artist 7'])
    expect(p.track?.al?.name).toBe('Album 7')
    expect(p.track?.al?.picUrl).toBe('https://p1.music.126.net/cover.jpg')
    expect(p.track?.dt).toBe(210000)
    expect(mocks.fetchTracks).not.toHaveBeenCalled()
    expect(mocks.fetchAudioSource).not.toHaveBeenCalled()
    expect(mocks.resolveDownloaded).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }))
    expect(lastHowl()._src).toContain('/r3playx/downloaded/7.mp3')
    expect(lastHowl()._src).toContain('dash-id=7')
    expect(p.audioQuality).toEqual({
      level: 'exhigh',
      br: 320000,
      source: 'netease',
      fromCache: false,
      fromDownloaded: true,
    })
    expect(p.originalLyricTrackID).toBe(7)

    fireLoad()
    expect(mocks.cacheAudio).not.toHaveBeenCalled()
  })

  it('reports a missing downloaded file explicitly and keeps it retryable', async () => {
    downloaded.items = [makeItem(7)]
    mocks.resolveDownloaded.mockResolvedValueOnce({ error: 'missing' })
    const p = new Player()
    p.playDownloaded(7)

    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(i18n.t('downloads.file-missing')))
    expect(p.state).toBe(State.Paused)
    expect(p.stoppedOnPlaybackFailure).toBe(true)
    expect(p.failedTrackIDs).toEqual([7])
    expect(mocks.howlInstances).toHaveLength(0)
    expect(mocks.fetchTracks).not.toHaveBeenCalled()
    expect(mocks.fetchAudioSource).not.toHaveBeenCalled()

    p.play()
    await vi.waitFor(() => expect(mocks.howlInstances).toHaveLength(1))
    expect(p.state).toBe(State.Playing)
    fireLoad()
    expect(p.failedTrackIDs).toEqual([])
    expect(p.stoppedOnPlaybackFailure).toBe(false)
  })

  it('advances through the downloaded queue without online calls and honors stored source', async () => {
    const youtubeItem = makeItem(8)
    youtubeItem.track = {
      ...youtubeItem.track!,
      quality: { level: 'standard', br: 128000, source: 'youtube' },
    }
    downloaded.items = [makeItem(7), youtubeItem]
    const p = new Player()
    p.playDownloaded(7)
    await vi.waitFor(() => expect(mocks.howlInstances).toHaveLength(1))
    fireLoad()

    p.nextTrack()
    await vi.waitFor(() => expect(mocks.howlInstances).toHaveLength(2))
    expect(p.trackID).toBe(8)
    expect(p.track?.name).toBe('Song 8')
    expect(p.playbackSource).toBe('downloaded')
    expect(p.audioQuality).toMatchObject({ source: 'youtube', fromDownloaded: true })
    expect(p.originalLyricTrackID).toBe(0)
    expect(lastHowl()._src).toContain('/r3playx/downloaded/8.mp3')
    expect(mocks.fetchTracks).not.toHaveBeenCalled()
    expect(mocks.fetchAudioSource).not.toHaveBeenCalled()
  })

  it('switching to a regular track list resets playback to online sources', async () => {
    downloaded.items = [makeItem(7)]
    const p = new Player()
    p.playDownloaded(7)
    await vi.waitFor(() => expect(mocks.howlInstances).toHaveLength(1))

    p.playAList([42])
    await vi.waitFor(() => expect(p.track?.id).toBe(42))
    expect(p.playbackSource).toBe('online')
    expect(mocks.fetchTracks).toHaveBeenCalledWith({ ids: [42] })
    await vi.waitFor(() => expect(mocks.fetchAudioSource).toHaveBeenCalled())
  })

  it('cold-start restores a downloaded track silently without online metadata or audio calls', async () => {
    downloaded.items = [makeItem(7)]
    const p = new Player()
    p.init({
      playbackSource: 'downloaded',
      trackList: [7],
      _trackIndex: 0,
      mode: 'trackList',
      _track: {
        id: 7,
        name: 'Song 7',
        ar: [{ id: 1, name: 'Artist 7' }],
        al: { id: 0, name: 'Album 7', picUrl: 'https://p1.music.126.net/cover.jpg' },
        dt: 210000,
      },
      _progress: 12.5,
    })
    expect(p.playbackSource).toBe('downloaded')
    expect(p.mode).toBe(Mode.TrackList)

    await vi.waitFor(() => expect(mocks.howlInstances).toHaveLength(1))
    expect(lastHowl()._src).toContain('/r3playx/downloaded/7.mp3')
    expect(lastHowl().options['autoplay']).toBe(false)
    expect(mocks.fetchTracks).not.toHaveBeenCalled()
    expect(mocks.fetchAudioSource).not.toHaveBeenCalled()

    fireLoad()
    expect(mocks.howlSeek).toHaveBeenCalledWith(12.5)
  })
})
