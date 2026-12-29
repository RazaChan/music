import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetchAudioSource: vi.fn(),
  fetchTracks: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  invoke: vi.fn(),
}))

vi.mock('@/web/api/hooks/useTracks', () => ({
  fetchAudioSourceWithReactQuery: mocks.fetchAudioSource,
  fetchTracksWithReactQuery: mocks.fetchTracks,
}))
vi.mock('@/web/states/settings', () => ({ default: { audioQuality: 'exhigh' } }))
vi.mock('react-hot-toast', () => ({ default: mocks.toast }))
vi.mock('@/web/i18n/i18n', () => ({ default: { t: (key: string) => key } }))

import { downloadTrack } from '@/web/utils/download'
import { downloaded, downloads } from '@/web/states/downloads'
import { IpcChannels } from '@/shared/IpcChannels'

beforeEach(() => {
  vi.clearAllMocks()
  downloads.tasks = []
  downloaded.items = []
  mocks.fetchAudioSource.mockResolvedValue({
    data: [
      {
        url: 'http://m8.music.126.net/a.mp3',
        type: 'mp3',
        level: 'exhigh',
        br: 320000,
        source: null,
      },
    ],
  })
  mocks.fetchTracks.mockResolvedValue({
    songs: [
      {
        id: 7,
        name: 'Song',
        ar: [{ id: 1, name: 'Artist' }],
        al: { id: 0, name: 'Album', picUrl: 'https://p1.music.126.net/cover.jpg' },
        dt: 210000,
      },
    ],
  })
  mocks.invoke.mockResolvedValue({ path: 'C:\\dl\\Artist - Song.mp3' })
  vi.stubGlobal('ipcRenderer', { invoke: mocks.invoke })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('downloadTrack desktop metadata', () => {
  it('persists local track metadata and quality with the downloaded record', async () => {
    await downloadTrack(7)

    expect(mocks.invoke).toHaveBeenCalledWith(IpcChannels.DownloadAudioToDisk, {
      id: 7,
      url: 'https://m8.music.126.net/a.mp3',
      filename: 'Artist - Song.mp3',
    })
    expect(downloaded.items).toHaveLength(1)
    expect(downloaded.items[0]).toMatchObject({
      id: 7,
      title: 'Artist - Song',
      savedPath: 'C:\\dl\\Artist - Song.mp3',
      track: {
        name: 'Song',
        artists: ['Artist'],
        album: 'Album',
        coverUrl: 'https://p1.music.126.net/cover.jpg',
        durationMs: 210000,
        quality: { level: 'exhigh', br: 320000, source: 'netease' },
      },
    })
  })
})
