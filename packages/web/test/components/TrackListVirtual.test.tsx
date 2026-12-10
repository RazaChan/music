import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { VirtuosoMockContext } from 'react-virtuoso'
import { afterEach, expect, it, vi } from 'vitest'
import TrackListVirtual from '@/web/components/TrackList/TrackListVirtual'
import type { ReorderTrack } from '@/web/components/TrackList/useTrackDrag'
import { enterSelection, exitSelection } from '@/web/states/trackSelection'

vi.mock('@/web/states/player', async () => {
  const { proxy } = await import('valtio')
  return { default: proxy({ trackID: 0, state: 'paused' }) }
})
vi.mock('@/web/utils/trackActivation', () => ({ handleTrackRowEvent: vi.fn() }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { track: string }) =>
      options ? `Reorder ${options.track}` : key,
  }),
}))
vi.mock('@/web/components/TrackList/Track', () => ({
  default: ({ track, selectable, reorderHandle }: {
    track: Track
    selectable?: boolean
    reorderHandle?: ReactNode
  }) => (
    <div>
      {reorderHandle}
      {selectable && <input type='checkbox' aria-label={`Select ${track.name}`} />}
      {track.name}
    </div>
  ),
}))

const tracks = [{ id: 10, name: 'First song' }, { id: 20, name: 'Second song' }] as Track[]
const onPlay = vi.fn()

afterEach(() => {
  cleanup()
  exitSelection()
})

function list(onReorder?: ReorderTrack) {
  return (
    <VirtuosoMockContext.Provider value={{ viewportHeight: 300, itemHeight: 80 }}>
      <TrackListVirtual tracks={tracks} onPlay={onPlay} onReorder={onReorder} />
    </VirtuosoMockContext.Provider>
  )
}

it('keeps the actual virtual list rendering when sort permission is absent or removed', () => {
  const view = render(list())
  expect(screen.getByText('First song')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Reorder First song' })).toBeNull()

  view.rerender(list(vi.fn()))
  expect(screen.getByRole('button', { name: 'Reorder First song' })).toBeTruthy()
  view.rerender(list())

  expect(screen.getByText('Second song')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Reorder First song' })).toBeNull()
})

it('moves by track ID with the keyboard and hides handles in multi-select mode', async () => {
  const onReorder = vi.fn()
  render(list(onReorder))
  const handle = screen.getByRole('button', { name: 'Reorder First song' })
  fireEvent.keyDown(handle, { key: 'ArrowUp' })
  expect(onReorder).not.toHaveBeenCalled()
  fireEvent.keyDown(handle, { key: 'ArrowDown' })
  expect(onReorder).toHaveBeenCalledExactlyOnceWith(10, { id: 20, side: 'after' })

  await act(async () => enterSelection(10, 123))
  expect(screen.getByRole('checkbox', { name: 'Select First song' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Reorder First song' })).toBeNull()
})
