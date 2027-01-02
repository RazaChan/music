import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { forwardRef, useImperativeHandle } from 'react'
import type { VirtuosoHandle } from 'react-virtuoso'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RepeatMode } from '@/shared/playerDataTypes'
import type { DownloadedItem } from '@/web/states/downloads'
import { downloaded } from '@/web/states/downloads'
import player from '@/web/states/player'
import { Mode } from '@/web/utils/player'
import PlayingNext from '@/web/components/PlayingNext'
import i18n from '@/web/i18n/i18n'

const { scrollToIndex, trackQuerySpy, songsRef, retryFailedTrack, shufflePlayList, nextTrack } =
  vi.hoisted(() => ({
    scrollToIndex: vi.fn(),
    trackQuerySpy: vi.fn(),
    songsRef: { current: [] as Track[] },
    retryFailedTrack: vi.fn(),
    shufflePlayList: vi.fn(),
    nextTrack: vi.fn(),
  }))

vi.mock('@/web/utils/player', () => ({
  Mode: { TrackList: 'trackList', FM: 'fm' },
  State: { Playing: 'playing', Paused: 'paused' },
}))

vi.mock('@/web/states/player', async () => {
  const { proxy } = await import('valtio')
  return {
    default: proxy({
      track: { id: 1, name: 'Song 1', ar: [{ id: 1, name: 'Artist 1' }], al: { id: 1, name: 'Album', picUrl: 'https://example.com/cover.jpg' }, dt: 180000 },
      trackID: 1,
      trackIndex: 0,
      trackList: [] as number[],
      fmTrackList: [] as number[],
      mode: 'trackList',
      state: 'paused',
      repeatMode: 'off',
      shuffle: false,
      playbackSource: 'online',
      failedTrackIDs: [] as number[],
      failedTrackReasons: {} as Record<number, string>,
      retryFailedTrack,
      shufflePlayList,
      nextTrack,
    }),
  }
})

vi.mock('@/web/states/downloads', async () => {
  const { proxy } = await import('valtio')
  return { downloaded: proxy({ items: [] as DownloadedItem[] }) }
})

vi.mock('@/web/api/hooks/useTracks', () => ({
  default: (params: { ids: number[] }, enabled = true) => {
    trackQuerySpy(params, enabled)
    return { data: { songs: enabled ? songsRef.current : [] } }
  },
}))

vi.mock('react-virtuoso', () => {
  const MockVirtuoso = forwardRef<
    VirtuosoHandle,
    {
      data: Track[]
      itemContent: (index: number, track: Track) => React.ReactNode
    }
  >(function MockVirtuoso({ data, itemContent }, ref) {
    useImperativeHandle(ref, () => ({
      getState: vi.fn(),
      scrollTo: vi.fn(),
      scrollBy: vi.fn(),
      scrollToIndex,
      scrollIntoView: vi.fn(),
      autoscrollToBottom: vi.fn(),
    }))
    return <div data-testid='mock-virtuoso'>{data.map((track, index) => itemContent(index, track))}</div>
  })
  return { Virtuoso: MockVirtuoso }
})

vi.mock('@/web/components/Icon', () => ({
  default: ({ name }: { name: string }) => <span data-icon={name} />,
}))
vi.mock('@/web/utils/trackActivation', () => ({}))
vi.mock('@/web/hooks/useHoverLightSpot', () => ({ default: () => ({}) }))
vi.mock('@/web/hooks/useIsMobile', () => ({ default: () => false }))

const makeSongs = (count: number): Track[] =>
  Array.from(
    { length: count },
    (_, i) =>
      ({
        id: i + 1,
        name: `Song ${i + 1}`,
        ar: [{ id: i + 1, name: `Artist ${i + 1}` }],
        al: { id: 1, name: 'Album', picUrl: 'https://example.com/cover.jpg' },
        dt: 180000,
      }) as Track
  )

const makeDownloadedItems = (count: number): DownloadedItem[] =>
  Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    title: `Artist ${i + 1} - Song ${i + 1}`,
    filename: `song-${i + 1}.mp3`,
    savedPath: `C:\\Music\\song-${i + 1}.mp3`,
    finishedAt: 1700000000000 + i,
    track: {
      name: `Offline Song ${i + 1}`,
      artists: [`Offline Artist ${i + 1}`],
      album: 'Offline Album',
      coverUrl: 'https://example.com/cover.jpg',
      quality: { level: 'exhigh', br: 320000, source: 'netease' },
    },
  }))

const mockPlayer = player as unknown as {
  trackIndex: number
  trackList: number[]
  fmTrackList: number[]
  mode: Mode
  state: string
  repeatMode: RepeatMode
  shuffle: boolean
  playbackSource: 'online' | 'downloaded'
  failedTrackIDs: number[]
  failedTrackReasons: Record<number, string>
}

const originalMatchMedia = window.matchMedia

const setReducedMotion = (reduced: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' ? reduced : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }))
}

beforeEach(async () => {
  await i18n.changeLanguage('zh-CN')
  const songs = makeSongs(300)
  songsRef.current = songs
  player.trackList = songs.map(s => s.id)
  player.fmTrackList = []
  mockPlayer.trackIndex = 11
  player.mode = Mode.TrackList
  player.state = 'paused' as typeof player.state
  mockPlayer.repeatMode = RepeatMode.Off
  mockPlayer.shuffle = false
  mockPlayer.playbackSource = 'online'
  shufflePlayList.mockImplementation(() => {
    mockPlayer.shuffle = !mockPlayer.shuffle
  })
  player.failedTrackIDs = []
  player.failedTrackReasons = {}
  downloaded.items = []
  setReducedMotion(false)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  window.matchMedia = originalMatchMedia
})

describe('PlayingNext', () => {
  it('shows current queue progress count in TrackList mode', () => {
    render(<PlayingNext />)
    expect(screen.getByTestId('queue-count').textContent).toBe('12 / 300')
  })

  it.each([-1, 300, Number.NaN, 1.5, Number.POSITIVE_INFINITY])(
    'falls back to total count and disables locate button when trackIndex is %s',
    invalidIndex => {
      mockPlayer.trackIndex = invalidIndex
      render(<PlayingNext />)
      expect(screen.getByTestId('queue-count').textContent).toBe('300')
      const locateBtn = screen.getByRole('button', { name: i18n.t('player.locate-current-track') })
      expect((locateBtn as HTMLButtonElement).disabled).toBe(true)
      fireEvent.click(locateBtn)
      expect(scrollToIndex).not.toHaveBeenCalled()
    }
  )

  it('scrolls to current track with smooth behavior by default', () => {
    render(<PlayingNext />)
    const locateBtn = screen.getByRole('button', { name: i18n.t('player.locate-current-track') })
    expect((locateBtn as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(locateBtn)
    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith({
      index: 11,
      align: 'center',
      behavior: 'smooth',
    })
  })

  it('uses auto scroll behavior when prefers-reduced-motion is reduce', () => {
    setReducedMotion(true)
    render(<PlayingNext />)
    const locateBtn = screen.getByRole('button', { name: i18n.t('player.locate-current-track') })
    fireEvent.click(locateBtn)
    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith({
      index: 11,
      align: 'center',
      behavior: 'auto',
    })
  })

  it('hides count and TrackList-only buttons in FM mode', () => {
    player.mode = Mode.FM
    player.fmTrackList = [1, 2]
    render(<PlayingNext />)
    expect(screen.queryByTestId('queue-count')).toBeNull()
    const locateBtn = screen.getByRole('button', {
      name: i18n.t('player.locate-current-track'),
      hidden: true,
    })
    const repeatBtn = screen.getByRole('button', {
      name: i18n.t('player.enable-repeat'),
      hidden: true,
    })
    const shuffleBtn = screen.getByRole('button', {
      name: i18n.t('player.enable-shuffle'),
      hidden: true,
    })
    const fmBtn = screen.getByRole('button', { name: i18n.t('player.disable-fm') })
    expect(locateBtn.className).toContain('hidden')
    expect(repeatBtn.className).toContain('hidden')
    expect(shuffleBtn.className).toContain('hidden')
    expect(fmBtn.getAttribute('type')).toBe('button')
    expect(fmBtn.getAttribute('title')).toBe(i18n.t('player.disable-fm'))
    fireEvent.click(locateBtn)
    expect(scrollToIndex).not.toHaveBeenCalled()
  })

  it('hides count and disables locate button when queue is empty', () => {
    songsRef.current = []
    player.trackList = []
    mockPlayer.trackIndex = 0
    render(<PlayingNext />)
    expect(screen.queryByTestId('queue-count')).toBeNull()
    const locateBtn = screen.getByRole('button', { name: i18n.t('player.locate-current-track') })
    expect((locateBtn as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(locateBtn)
    expect(scrollToIndex).not.toHaveBeenCalled()
  })

  it('counts and locates tracks in downloaded offline mode without enabling useTracks', () => {
    player.playbackSource = 'downloaded'
    const items = makeDownloadedItems(5)
    downloaded.items = items
    player.trackList = items.map(item => item.id)
    mockPlayer.trackIndex = 3
    render(<PlayingNext />)
    expect(trackQuerySpy).toHaveBeenCalledWith({ ids: [1, 2, 3, 4, 5] }, false)
    expect(screen.getByTestId('queue-count').textContent).toBe('4 / 5')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('player.locate-current-track') }))
    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith({
      index: 3,
      align: 'center',
      behavior: 'smooth',
    })
  })

  it('counts, highlights and locates the right track when an earlier downloaded item is removed', () => {
    player.playbackSource = 'downloaded'
    const [, item2, item3] = makeDownloadedItems(3)
    downloaded.items = [item2, item3]
    player.trackList = [1, 2, 3]
    mockPlayer.trackIndex = 1
    render(<PlayingNext />)
    expect(screen.getByTestId('queue-count').textContent).toBe('1 / 2')
    expect(screen.getByText('Offline Song 2').className).toContain('text-accent-color-500')
    expect(screen.getByText('Offline Song 3').className).not.toContain('text-accent-color-500')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('player.locate-current-track') }))
    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith({
      index: 0,
      align: 'center',
      behavior: 'smooth',
    })
  })

  it('disables locate, clears highlight and falls back to total when current downloaded item is removed even if trackIndex stays in range', () => {
    player.playbackSource = 'downloaded'
    const [item1, , item3] = makeDownloadedItems(3)
    downloaded.items = [item1, item3]
    player.trackList = [1, 2, 3]
    mockPlayer.trackIndex = 1
    render(<PlayingNext />)
    expect(screen.getByTestId('queue-count').textContent).toBe('2')
    expect(screen.getByText('Offline Song 1').className).not.toContain('text-accent-color-500')
    expect(screen.getByText('Offline Song 3').className).not.toContain('text-accent-color-500')
    const locateBtn = screen.getByRole('button', { name: i18n.t('player.locate-current-track') })
    expect((locateBtn as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(locateBtn)
    expect(scrollToIndex).not.toHaveBeenCalled()
  })

  it('maps duplicate track IDs to the correct rendered occurrence after removing an earlier downloaded item', () => {
    player.playbackSource = 'downloaded'
    const [, item2] = makeDownloadedItems(2)
    downloaded.items = [item2]
    player.trackList = [2, 1, 2]
    mockPlayer.trackIndex = 2
    render(<PlayingNext />)
    expect(screen.getByTestId('queue-count').textContent).toBe('2 / 2')
    fireEvent.click(screen.getByRole('button', { name: i18n.t('player.locate-current-track') }))
    expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith({
      index: 1,
      align: 'center',
      behavior: 'smooth',
    })
  })

  it('handles out-of-bounds index safely when some downloaded items are missing', () => {
    player.playbackSource = 'downloaded'
    downloaded.items = makeDownloadedItems(2)
    player.trackList = [1, 2, 3]
    mockPlayer.trackIndex = 2
    render(<PlayingNext />)
    expect(screen.getByTestId('queue-count').textContent).toBe('2')
    const locateBtn = screen.getByRole('button', { name: i18n.t('player.locate-current-track') })
    expect((locateBtn as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(locateBtn)
    expect(scrollToIndex).not.toHaveBeenCalled()
  })

  it('exposes accessible type, aria-label and title on all 4 header buttons in zh-CN and en-US', async () => {
    render(<PlayingNext />)

    const locateBtn = screen.getByRole('button', { name: i18n.t('player.locate-current-track') })
    const repeatBtn = screen.getByRole('button', { name: i18n.t('player.enable-repeat') })
    const shuffleBtn = screen.getByRole('button', { name: i18n.t('player.enable-shuffle') })
    const fmBtn = screen.getByRole('button', { name: i18n.t('player.enable-fm') })

    for (const [btn, key] of [
      [locateBtn, 'player.locate-current-track'],
      [repeatBtn, 'player.enable-repeat'],
      [shuffleBtn, 'player.enable-shuffle'],
      [fmBtn, 'player.enable-fm'],
    ] as const) {
      expect(btn.getAttribute('type')).toBe('button')
      expect(btn.getAttribute('aria-label')).toBe(i18n.t(key))
      expect(btn.getAttribute('title')).toBe(i18n.t(key))
    }

    fireEvent.click(repeatBtn)
    expect(repeatBtn.getAttribute('aria-label')).toBe(i18n.t('player.enable-repeat-one'))
    expect(repeatBtn.getAttribute('title')).toBe(i18n.t('player.enable-repeat-one'))

    fireEvent.click(repeatBtn)
    expect(repeatBtn.getAttribute('aria-label')).toBe(i18n.t('player.disable-repeat'))
    expect(repeatBtn.getAttribute('title')).toBe(i18n.t('player.disable-repeat'))

    fireEvent.click(shuffleBtn)
    expect(shufflePlayList).toHaveBeenCalledTimes(1)
    expect(mockPlayer.repeatMode).toBe(RepeatMode.One)
    await waitFor(() => {
      expect(shuffleBtn.getAttribute('aria-label')).toBe(i18n.t('player.disable-shuffle'))
      expect(shuffleBtn.getAttribute('title')).toBe(i18n.t('player.disable-shuffle'))
    })

    await act(async () => {
      await i18n.changeLanguage('en-US')
    })
    expect(locateBtn.getAttribute('aria-label')).toBe('Locate current track')
    expect(locateBtn.getAttribute('title')).toBe('Locate current track')
    expect(fmBtn.getAttribute('aria-label')).toBe('Enable Personal FM')
    expect(fmBtn.getAttribute('title')).toBe('Enable Personal FM')
    expect(shuffleBtn.getAttribute('aria-label')).toBe('Disable shuffle')
    expect(shuffleBtn.getAttribute('title')).toBe('Disable shuffle')

    fireEvent.click(shuffleBtn)
    expect(shufflePlayList).toHaveBeenCalledTimes(2)
    await waitFor(() => {
      expect(shuffleBtn.getAttribute('aria-label')).toBe('Enable shuffle')
      expect(shuffleBtn.getAttribute('title')).toBe('Enable shuffle')
    })
  })

  it('keeps failed track reason and per-track retry entry working', () => {
    const songs = makeSongs(2)
    songsRef.current = songs
    player.trackList = [1, 2]
    mockPlayer.trackIndex = 0
    player.failedTrackIDs = [1, 2]
    player.failedTrackReasons = { 1: 'offline_uncached' }
    render(<PlayingNext />)
    expect(screen.getByText(i18n.t('common.failure-reason-offline-uncached'))).toBeTruthy()
    expect(screen.getByText(i18n.t('common.playback-failed'))).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: `${i18n.t('common.retry-playback')}: Song 1` }))
    expect(retryFailedTrack).toHaveBeenCalledWith(1)
  })
})
