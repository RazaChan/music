import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import Playlist from '@/web/pages/Playlist/Playlist'

const { playPlaylist, songs } = vi.hoisted(() => ({
  playPlaylist: vi.fn(),
  songs: Array.from({ length: 800 }, (_, index) => ({
    id: index + 1,
    name: index === 798 ? 'Morning Light' : `Song ${index + 1}`,
    ar: [{ name: index === 798 ? '林子' : 'Another Artist' }],
  })),
}))

vi.mock('@/web/states/player', () => ({ default: { playPlaylist } }))
vi.mock('@/web/components/PageTransition', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('@/web/pages/Playlist/Header', () => ({ default: () => <h1>Test playlist</h1> }))
vi.mock('@/web/api/playlist', () => ({ updatePlaylistTrackOrder: vi.fn() }))
vi.mock('@/web/api/hooks/usePlaylist', () => ({
  default: ({ id }: { id: number }) => ({
    data: {
      playlist: {
        id,
        trackIds: songs.map(({ id }) => ({ id })),
        trackCount: songs.length,
        creator: { userId: 1 },
      },
    },
  }),
}))
vi.mock('@/web/api/hooks/useTracks', () => ({ default: () => ({ data: { songs } }) }))
vi.mock('@/web/api/hooks/useUser', () => ({ default: () => ({ data: { account: { id: 1 } } }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/web/components/TrackList/TrackListVirtual', async () => {
  const { useImperativeHandle } = await import('react')
  function MockTrackListVirtual({ tracks, onPlay, toolbar, onReorder, viewportRef, restoreViewport }: {
    tracks: Array<{ id: number; name: string }>
    onPlay: (id: number) => void
    toolbar: React.ReactNode
    onReorder?: () => void
    viewportRef: React.Ref<import('react-virtuoso').VirtuosoHandle>
    restoreViewport?: import('react-virtuoso').StateSnapshot
  }) {
    useImperativeHandle(viewportRef, () => ({
      getState: callback => callback({ scrollTop: 6400, ranges: [] }),
      scrollTo: vi.fn(),
      scrollBy: vi.fn(),
      scrollToIndex: vi.fn(),
      scrollIntoView: vi.fn(),
      autoscrollToBottom: vi.fn(),
    }))
    return (
      <>
        {toolbar}
        <output aria-label='List state'>
          {tracks.length}:{onReorder ? 'sortable' : 'filtered'}:{restoreViewport?.scrollTop ?? 0}
        </output>
        {tracks.slice(0, 2).map(track => (
          <button key={track.id} onClick={() => onPlay(track.id)}>{track.name}</button>
        ))}
      </>
    )
  }
  return { default: MockTrackListVirtual }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('finds a track beyond the first 500 by song and artist, keeps playlist playback, and restores the viewport', () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/playlist/42']}>
        <Routes>
          <Route path='/playlist/:id' element={<Playlist />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const input = screen.getByRole('textbox', { name: 'playlist.find-in-playlist' })
  expect(screen.getByLabelText('List state').textContent).toBe('800:sortable:0')

  fireEvent.change(input, { target: { value: ' ＭＯＲＮＩＮＧ   林子 ' } })
  expect(screen.getByLabelText('List state').textContent).toContain('1:filtered:')
  fireEvent.click(screen.getByRole('button', { name: 'Morning Light' }))
  expect(playPlaylist).toHaveBeenCalledExactlyOnceWith(42, 799)

  fireEvent.change(input, { target: { value: 'no matches expected' } })
  expect(screen.getByRole('status', { name: '' }).textContent).toBe('playlist.find-empty')
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.getByLabelText('List state').textContent).toBe('800:sortable:6400')
})
