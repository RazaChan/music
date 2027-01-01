/**
 * player.ts 音源失败生命周期测试（2026-11-26 播放器三件套 · 失败处理）
 *
 * 目标行为：
 *  - 每首曲目失败时先重试一次（重新取 URL，应对过期链接），不计数不跳歌
 *  - 重试后仍失败：计数 +1 并跳下一首
 *  - 连续失败达到上限 min(列表长度, 10)：暂停并提示，不无限跳歌
 *  - 成功 load 后计数清零；过期回调（trackID 已变）被忽略
 *  - playTrack 找不到歌曲 / fetch 曲目失败：state 不卡 Loading
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  }>,
  fetchAudioSource: vi.fn(),
  fetchTracks: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('howler', () => {
  class Howl {
    options: Record<string, (...args: unknown[]) => void>
    handlers: Record<string, Array<() => void>> = {}
    // _cacheAudio 会读 _howler._src（真实 Howler 的内部字段）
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
vi.mock('@/web/api/hooks/usePersonalFM', () => ({ fetchPersonalFMWithReactQuery: vi.fn() }))
vi.mock('@/web/api/hooks/usePlaylist', () => ({ fetchPlaylistWithReactQuery: vi.fn() }))
vi.mock('@/web/api/hooks/useAlbum', () => ({ fetchAlbumWithReactQuery: vi.fn() }))
vi.mock('@/web/api/hooks/useArtist', () => ({ fetchArtistWithReactQuery: vi.fn() }))
vi.mock('@/web/api/personalFM', () => ({ fmTrash: vi.fn() }))
vi.mock('@/web/api/r3play', () => ({ cacheAudio: vi.fn() }))
vi.mock('@/web/api/user', () => ({ scrobble: vi.fn() }))
vi.mock('react-hot-toast', () => ({ default: mocks.toast }))
vi.mock('@/web/utils/isLyricsWindow', () => ({ isLyricsWindow: false }))
// player.ts 依赖 settings（audioQuality / 源站 cookie），测试里固定为可控对象
vi.mock('@/web/states/settings', () => ({
  default: { audioQuality: 'exhigh', qqCookie: '', miguCookie: '', jooxCookie: '' },
}))

import i18n from '@/web/i18n/i18n'
import { Mode, Player, State } from '@/web/utils/player'
import { RepeatMode } from '@/shared/playerDataTypes'

function makePlayer(trackList: number[], trackIndex: number): Player {
  const p = new Player()
  p.trackList = [...trackList]
  p.mode = Mode.TrackList
  ;(p as unknown as { _trackIndex: number })._trackIndex = trackIndex
  return p
}

const playAudio = (p: Player, autoplay = true) =>
  (p as unknown as { _playAudio: (a?: boolean) => Promise<void> })._playAudio(autoplay)
const internals = (p: Player) =>
  p as unknown as { _consecutiveFailures: number; _retriedTrackID: number | null }

const lastHowl = () => mocks.howlInstances[mocks.howlInstances.length - 1]
const fireLoad = () => lastHowl().handlers['load']?.forEach(cb => cb())
const fireError = (type: 'onloaderror' | 'onplayerror' = 'onloaderror') =>
  lastHowl().options[type]?.()

beforeEach(() => {
  vi.clearAllMocks()
  mocks.howlInstances.length = 0
  mocks.fetchAudioSource.mockResolvedValue({ data: [{ url: 'https://m8.music.126.net/a.mp3' }] })
  mocks.fetchTracks.mockImplementation(({ ids }: { ids: number[] }) =>
    Promise.resolve({ songs: ids.map(id => ({ id, name: `t${id}`, ar: [], al: {} })) })
  )
})

describe('音源失败生命周期', () => {
  it('shows a confirmed reason on stop and clears it on successful load', async () => {
    const p = makePlayer([11], 0)
    mocks.fetchAudioSource.mockRejectedValue(new Error('network'))
    await playAudio(p)
    await vi.waitFor(() => expect(p.stoppedOnPlaybackFailure).toBe(true))
    expect(p.failedTrackReasons).toEqual({ 11: 'upstream_error' })
    expect(mocks.toast).toHaveBeenCalledWith(i18n.t('common.failure-reason-upstream-error'))

    mocks.fetchAudioSource.mockResolvedValue({ data: [{ url: 'local.mp3' }] })
    await playAudio(p, false)
    fireLoad()
    expect(p.failedTrackReasons).toEqual({})
    expect(p.failedTrackIDs).toEqual([])
  })

  it('keeps an unconfirmed empty result generic', async () => {
    const p = makePlayer([11], 0)
    mocks.fetchAudioSource.mockResolvedValue({ data: [] })
    await playAudio(p)
    await vi.waitFor(() => expect(p.stoppedOnPlaybackFailure).toBe(true))
    expect(p.failedTrackReasons).toEqual({})
    expect(mocks.toast).toHaveBeenCalledWith('无法播放此歌曲')
  })

  it('reports offline cache misses and resets reasons on queue replacement', async () => {
    const p = makePlayer([11], 0)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      mocks.fetchAudioSource.mockRejectedValue(new Error('offline'))
      await playAudio(p)
      await vi.waitFor(() => expect(p.stoppedOnPlaybackFailure).toBe(true))
      expect(p.failedTrackReasons[11]).toBe('offline_uncached')
      p.playAList([])
      expect(p.failedTrackReasons).toEqual({})
    } finally {
      online.mockRestore()
    }
  })

  it('uses the stream error message in FM without marking the queue', async () => {
    const p = makePlayer([], 0)
    p.mode = Mode.FM
    p.fmTrackList = [11]
    await playAudio(p)
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances).toHaveLength(2))
    fireError('onplayerror')
    expect(mocks.toast).toHaveBeenCalledWith(i18n.t('common.failure-reason-stream-load-error'))
    expect(p.failedTrackReasons).toEqual({})
  })

  it('首次失败重试一次（重新取 URL），不计数、不跳歌', async () => {
    const p = makePlayer([11, 22], 0)
    await playAudio(p)
    expect(mocks.howlInstances.length).toBe(1)

    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2))
    expect(mocks.fetchAudioSource).toHaveBeenCalledTimes(2)
    expect(internals(p)._consecutiveFailures).toBe(0)
    expect(p.trackIndex).toBe(0)
  })

  it('重试后再次失败：计数 +1 并跳到下一首', async () => {
    const p = makePlayer([11, 22], 0)
    await playAudio(p)
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2))

    fireError()
    await vi.waitFor(() => expect(p.trackIndex).toBe(1))
    expect(internals(p)._consecutiveFailures).toBe(1)
    expect(p.failedTrackIDs).toEqual([11])
    expect(p.failedTrackReasons).toEqual({ 11: 'stream_load_error' })
    expect(p.stoppedOnPlaybackFailure).toBe(false)
    expect(mocks.toast).not.toHaveBeenCalled()
    // 跳到 22 后会为它建新 Howl
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(3))
  })

  it('only switches back to a skipped song when explicitly retried', async () => {
    const p = makePlayer([11, 22], 0)
    const response = { data: [], r3playFallback: { reason: 'unblock_unavailable' } }
    mocks.fetchAudioSource.mockResolvedValueOnce(response).mockResolvedValueOnce(response)
    await playAudio(p)
    await vi.waitFor(() => expect(p.trackID).toBe(22))
    await vi.waitFor(() => expect(p.state).toBe(State.Playing))
    fireLoad()
    expect(p.failedTrackIDs).toEqual([11])

    expect(p.failedTrackReasons[11]).toBe('unblock_unavailable')
    expect(mocks.toast).not.toHaveBeenCalled()
    p.retryFailedTrack(11)
    await vi.waitFor(() => expect(p.state).toBe(State.Playing))
    fireLoad()
    expect(p.trackID).toBe(11)
    expect(p.trackList).toEqual([11, 22])
    expect(p.failedTrackIDs).toEqual([])
    expect(p.failedTrackReasons).toEqual({})
  })

  it('offers retry at a failed queue tail, but not at a natural end', async () => {
    const p = makePlayer([11, 22], 1)
    mocks.fetchAudioSource.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [] })
    await playAudio(p, false)
    await vi.waitFor(() => expect(p.stoppedOnPlaybackFailure).toBe(true))
    expect(p.state).toBe(State.Paused)
    expect(mocks.howlPlay).not.toHaveBeenCalled()
    p.nextTrack()
    expect(p.stoppedOnPlaybackFailure).toBe(true)

    p.retryFailedTrack(22)
    await vi.waitFor(() => expect(p.state).toBe(State.Playing))
    fireLoad()
    lastHowl().options.onend()
    expect(p.state).toBe(State.Paused)
    expect(p.stoppedOnPlaybackFailure).toBe(false)
    expect(p.failedTrackIDs).toEqual([])
  })

  it('ignores a stale source response after explicitly starting the same song again', async () => {
    const p = makePlayer([11], 0)
    let finishOldRequest!: (value: { data: Array<{ url: string }> }) => void
    mocks.fetchAudioSource.mockImplementationOnce(() => new Promise(resolve => {
      finishOldRequest = resolve
    }))
    const oldRequest = playAudio(p)
    await p.playTrack(11)
    await vi.waitFor(() => expect(p.state).toBe(State.Playing))
    finishOldRequest({ data: [{ url: 'https://m8.music.126.net/old.mp3' }] })
    await oldRequest
    expect(mocks.howlInstances).toHaveLength(1)
  })

  it('clears failure state when deleting the failed current track from the queue', async () => {
    const p = makePlayer([11], 0)
    mocks.fetchAudioSource.mockResolvedValueOnce({ data: [] }).mockResolvedValueOnce({ data: [] })
    await playAudio(p, false)
    await vi.waitFor(() => expect(p.stoppedOnPlaybackFailure).toBe(true))
    expect(p.failedTrackIDs).toEqual([11])

    p.failedTrackReasons = { 11: 'offline_uncached' }
    p.deleteFromPlaylist(11)
    expect(p.failedTrackReasons).toEqual({})
    expect(p.trackList).toEqual([])
    expect(p.failedTrackIDs).toEqual([])
    expect(p.stoppedOnPlaybackFailure).toBe(false)
    expect(p.state).toBe(State.Paused)
  })

  it('连续失败达到上限 min(列表长度,10) 后暂停并提示，不无限跳歌', async () => {
    const p = makePlayer([11, 22, 33], 0)
    p.repeatMode = RepeatMode.On // 环绕模式下若无上限会无限循环
    await playAudio(p) // Howl#1 (11)

    // 每首：失败 → 重试（新 Howl）→ 再失败 → 跳下一首（新 Howl）
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2)) // retry 11
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(3)) // advance → 22
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(4)) // retry 22
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(5)) // advance → 33
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(6)) // retry 33
    fireError() // 第 3 次连续失败 → 达到上限

    expect(p.state).toBe(State.Paused)
    expect(mocks.toast).toHaveBeenCalledWith('多首歌曲无法播放，已停止播放')
    // 不再推进：之后不再创建新 Howl
    await new Promise(r => setTimeout(r, 20))
    expect(mocks.howlInstances.length).toBe(6)
    // 每首只 fetch 了一次元数据（11 是测试直接 playAudio 的）
    expect(mocks.fetchTracks).toHaveBeenCalledTimes(2)
  })

  it('过期回调被忽略：错误回来时 trackID 已变', async () => {
    const p = makePlayer([11, 22], 0)
    await playAudio(p)
    const staleHowl = lastHowl()

    await p.playTrack(22)
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2))

    staleHowl.options.onloaderror()
    expect(internals(p)._consecutiveFailures).toBe(0)
    expect(internals(p)._retriedTrackID).toBeNull()
    expect(p.trackIndex).toBe(1)
  })

  it('成功 load 后失败计数与重试标记清零', async () => {
    const p = makePlayer([11, 22], 0)
    await playAudio(p)
    fireError() // 重试
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2))

    fireLoad()
    expect(internals(p)._consecutiveFailures).toBe(0)
    expect(internals(p)._retriedTrackID).toBeNull()
  })

  it('接口无 URL 也走统一失败入口：重试一次后跳歌', async () => {
    mocks.fetchAudioSource.mockResolvedValue({ data: [] })
    const p = makePlayer([11, 22], 0)
    await playAudio(p)
    // 重试重新取了一次 URL
    await vi.waitFor(() => expect(mocks.fetchAudioSource).toHaveBeenCalledTimes(2))
    // 仍无 URL → 跳到 22（随后 22 也会失败并触发上限停止，属于预期连锁）
    await vi.waitFor(() => expect(p.trackIndex).toBe(1))
    // 从未创建过 Howl（没有可用 URL）
    expect(mocks.howlInstances.length).toBe(0)
  })

  it('onplayerror 与 onloaderror 走同一入口', async () => {
    const p = makePlayer([11, 22], 0)
    await playAudio(p)
    fireError('onplayerror')
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2))
    expect(mocks.fetchAudioSource).toHaveBeenCalledTimes(2)
    expect(internals(p)._consecutiveFailures).toBe(0)
  })

  it('恢复路径（autoplay=false）的失败推进不自动播放，静默加载后回到 Ready', async () => {
    const p = makePlayer([11, 22], 0)
    p.state = State.Ready
    await playAudio(p, false) // 模拟 init 的恢复加载（只加载不播）
    fireError() // 失败 → 重试
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2))
    fireError() // 再失败 → 推进到 22，必须保留 autoplay=false
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(3))

    expect(p.trackIndex).toBe(1)
    expect(lastHowl().options['autoplay']).toBe(false)
    expect(p.state).not.toBe(State.Playing)

    // 静默加载完成：从 Loading 回到 Ready，不卡加载态
    fireLoad()
    expect(p.state).toBe(State.Ready)
  })
})

describe('playTrack / _playTrack 的状态归宿', () => {
  it('playTrack 找不到歌曲：toast 后返回，不打断当前播放状态', async () => {
    const p = makePlayer([11, 22], 0)
    p.state = State.Playing
    await p.playTrack(999)
    expect(mocks.toast).toHaveBeenCalledWith('播放失败，歌曲不在列表内')
    expect(p.trackIndex).toBe(0)
    expect(p.state).toBe(State.Playing)
    expect(mocks.howlPause).not.toHaveBeenCalled()
  })

  it('fetch 曲目信息失败：state 回到 Ready，不卡 Loading', async () => {
    mocks.fetchTracks.mockResolvedValue({ songs: [] })
    const p = makePlayer([11], 0)
    // _playTrack 在 playTrack 内是 fire-and-forget，用 waitFor 等异步链完成
    p.playTrack(11)
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('加载歌曲信息失败'))
    expect(p.state).toBe(State.Ready)
  })
})

describe('真实 Howler 双请求/异步竞态回归（候选包 S4 抓到）', () => {
  it('同一 Howl 的 onloaderror + onplayerror 重复触发只算一次失败，不跳过首次重试', async () => {
    const p = makePlayer([11, 22], 0)
    await playAudio(p)
    const first = lastHowl()

    // new Howl() 与 crossOrigin 后的 node.load() 会让同一实例触发多次错误
    first.options.onloaderror()
    first.options.onloaderror()
    first.options.onplayerror()

    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2))
    expect(p.trackIndex).toBe(0)
    expect(internals(p)._consecutiveFailures).toBe(0)
    expect(mocks.fetchAudioSource).toHaveBeenCalledTimes(2)
  })

  it('达到失败上限的 Howl 重复报错：暂停后不再推进或重新出声', async () => {
    const p = makePlayer([11, 22], 0)
    await playAudio(p) // Howl#1 (11)
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(2)) // retry 11
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(3)) // advance 22
    fireError()
    await vi.waitFor(() => expect(mocks.howlInstances.length).toBe(4)) // retry 22
    fireError() // 22 第二次失败 → 达到上限 2

    expect(p.state).toBe(State.Paused)
    expect(mocks.toast).toHaveBeenCalledWith('多首歌曲无法播放，已停止播放')
    const countAtCap = mocks.howlInstances.length

    // 同一 Howl 的其余错误事件（node.load 第二请求 / play rejection）不得再次推进
    lastHowl().options.onloaderror()
    lastHowl().options.onplayerror()
    await new Promise(r => setTimeout(r, 20))

    expect(p.state).toBe(State.Paused)
    expect(p.trackIndex).toBe(1)
    expect(mocks.howlInstances.length).toBe(countAtCap)
  })

  it('_playTrack 慢元数据返回时曲目已切走：不覆盖当前曲目也不拉取旧音源', async () => {
    let resolveSlow!: (v: { songs: Array<{ id: number; name: string; ar: never[]; al: object }> }) => void
    mocks.fetchTracks.mockImplementation(({ ids }: { ids: number[] }) => {
      if (ids[0] === 11) {
        return new Promise(r => {
          resolveSlow = r
        })
      }
      return Promise.resolve({ songs: ids.map(id => ({ id, name: `t${id}`, ar: [], al: {} })) })
    })
    const p = makePlayer([11, 22], 0)
    p.playTrack(11)
    await p.playTrack(22)
    await vi.waitFor(() => expect(p.track?.id).toBe(22))

    resolveSlow({ songs: [{ id: 11, name: 'slow-11', ar: [], al: {} }] })
    await new Promise(r => setTimeout(r, 20))

    expect(p.track?.id).toBe(22)
    expect(mocks.fetchAudioSource).not.toHaveBeenCalledWith(expect.objectContaining({ id: 11 }))
  })
})
