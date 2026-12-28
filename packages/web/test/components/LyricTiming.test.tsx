import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import LyricTimingMenu from '@/web/components/Lyrics/LyricTimingMenu'
import LyricsDesktop from '@/web/pages/Lyrics/LyricsDesktop'
import { desktopLyricOffset, lyricOffsets, LYRIC_OFFSETS_KEY, setLyricOffset } from '@/web/states/lyricOffsets'
import { audioTimeAtLyric, isOriginalLyricRecording, lyricTimeAt } from '@/web/utils/lyricTiming'

const { audioTime, lyricResponse } = vi.hoisted(() => ({
  audioTime: 2.25,
  lyricResponse: { yrc: { lyric: '[1000,1000](1000,1000,0)First\n[2000,1000](2000,1000,0)Second' } },
}))

vi.mock('@/web/states/player', async () => {
  const { proxy } = await import('valtio')
  return { default: proxy({ trackID: 42, liveCurrentTime: () => audioTime }) }
})
vi.mock('@/web/utils/audioTime', () => ({
  subscribeAudioTime: (listener: (time: number) => void) => {
    listener(audioTime)
    return () => {}
  },
}))
vi.mock('@/web/api/hooks/useLyric', () => ({ default: () => ({ data: lyricResponse }) }))
vi.mock('@/web/components/LyricsWindow/LyricsWindowTitleBar', () => ({ default: () => null }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  cleanup()
  lyricOffsets.byTrack = {}
  desktopLyricOffset.trackID = 0
  desktopLyricOffset.offsetMs = 0
  localStorage.removeItem(LYRIC_OFFSETS_KEY)
  vi.restoreAllMocks()
})

it('repaints the active desktop line and word fill while the audio clock is paused', async () => {
  const previousScrollTo = HTMLElement.prototype.scrollTo
  HTMLElement.prototype.scrollTo = vi.fn()
  try {
    const { container } = render(<LyricsDesktop />)
    const activeWord = () => container.querySelector<HTMLElement>('.lyric-word')
    expect(activeWord()?.textContent).toBe('Second')
    expect(activeWord()?.style.getPropertyValue('--p')).toBe('0.250')

    await act(async () => Object.assign(desktopLyricOffset, { trackID: 42, offsetMs: 500 }))
    expect(activeWord()?.textContent).toBe('First')
    expect(activeWord()?.style.getPropertyValue('--p')).toBe('0.750')

    await act(async () => { desktopLyricOffset.trackID = 43 })
    expect(activeWord()?.textContent).toBe('Second')
  } finally {
    HTMLElement.prototype.scrollTo = previousScrollTo
  }
})

it('writes and resets only the current track adjustment, with inverse lyric seeking', () => {
  setLyricOffset(43, -200)
  const view = render(<LyricTimingMenu trackID={42} offsetMs={0} />)
  fireEvent.click(screen.getByText('lyric-timing.later'))
  expect(JSON.parse(localStorage.getItem(LYRIC_OFFSETS_KEY)!)).toEqual({ 42: 100, 43: -200 })
  expect(lyricTimeAt(2, 100)).toBe(1.9)
  expect(audioTimeAtLyric(1.9, 100)).toBe(2)
  view.rerender(<LyricTimingMenu trackID={42} offsetMs={100} />)
  fireEvent.click(screen.getByText('lyric-timing.reset'))
  expect(lyricOffsets.byTrack).toEqual({ 43: -200 })
})

it('only applies saved timings to original recordings, including identified cache entries', () => {
  expect(isOriginalLyricRecording('https://m8.music.126.net/a.mp3', null, false)).toBe(true)
  expect(isOriginalLyricRecording('http://127.0.0.1/r3playx/audio/a.mp3', 'netease', true)).toBe(true)
  expect(isOriginalLyricRecording('https://example.org/a.mp3', 'youtube', false)).toBe(false)
  expect(isOriginalLyricRecording('https://example.org/?cdn=m8.music.126.net', null, false)).toBe(false)
  expect(isOriginalLyricRecording('http://127.0.0.1/r3playx/audio/a.mp3', 'unknown', true)).toBe(false)
})
