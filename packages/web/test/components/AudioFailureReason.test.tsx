import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { Mode } from '@/web/utils/player'
import player from '@/web/states/player'
import PlayingNext from '@/web/components/PlayingNext'
import Info from '@/web/components/NowPlaying/Info'
import i18n from '@/web/i18n/i18n'

vi.mock('@/web/utils/player', () => ({ Mode: { TrackList: 'trackList' }, State: {} }))
vi.mock('@/web/states/player', async () => {
  const { proxy } = await import('valtio')
  return {
    default: proxy({
      track: { id: 11, name: 'Song', ar: [] },
      trackID: 11,
      trackIndex: 0,
      trackList: [11, 22],
      mode: Mode.TrackList,
      failedTrackIDs: [11, 22],
      failedTrackReasons: { 11: 'offline_uncached' },
      stoppedOnPlaybackFailure: true,
      retryFailedTrack: vi.fn(),
    }),
  }
})
vi.mock('@/web/states/downloads', async () => {
  const { proxy } = await import('valtio')
  return { downloaded: proxy({ items: [] }) }
})
vi.mock('@/web/api/hooks/useTracks', () => ({
  default: () => ({ data: { songs: [{ id: 11, name: 'Song' }, { id: 22, name: 'Other' }] } }),
}))
vi.mock('react-virtuoso', () => ({
  Virtuoso: ({ data, itemContent }: {
    data: Track[]
    itemContent: (index: number, track: Track) => React.ReactNode
  }) => <>{data.map((track, index) => itemContent(index, track))}</>,
}))
vi.mock('@/web/components/Icon', () => ({ default: () => null }))
vi.mock('@/web/components/ArtistsInLine', () => ({ default: () => null }))
vi.mock('@/web/components/NowPlaying/Progress', () => ({ default: () => null }))
vi.mock('@/web/utils/trackActivation', () => ({}))
vi.mock('@/web/hooks/useHoverLightSpot', () => ({ default: () => ({}) }))
vi.mock('@/web/hooks/useIsMobile', () => ({ default: () => false }))

afterEach(cleanup)

it('shows the confirmed queue reason, generic fallback and per-track retry', () => {
  render(<PlayingNext />)
  expect(screen.getByText(i18n.t('common.failure-reason-offline-uncached'))).toBeTruthy()
  expect(screen.getByText(i18n.t('common.playback-failed'))).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: i18n.t('common.retry-playback') + ': Song' }))
  expect(player.retryFailedTrack).toHaveBeenCalledWith(11)
})

it('shows the stopped track reason and hides it when playback resumes', async () => {
  render(<MemoryRouter><Info /></MemoryRouter>)
  expect(screen.getByTestId('now-playing-failure-reason').textContent).toBe(
    i18n.t('common.failure-reason-offline-uncached')
  )
  act(() => {
    player.stoppedOnPlaybackFailure = false
  })
  await waitFor(() => expect(screen.queryByTestId('now-playing-failure-reason')).toBeNull())
})
