import { describe, expect, it } from 'vitest'
import { movePlaylistTrack } from '@/web/utils/playlistTrackOrder'

describe('movePlaylistTrack', () => {
  it('moves in both directions without removing IDs for unrendered songs', () => {
    const ids = [1, 2, 3, 4, 5]
    expect(movePlaylistTrack(ids, 1, { id: 4, side: 'after' })).toEqual([2, 3, 4, 1, 5])
    expect(movePlaylistTrack(ids, 5, { id: 2, side: 'before' })).toEqual([1, 5, 2, 3, 4])
    expect(ids).toEqual([1, 2, 3, 4, 5])
  })

  it('does not save when dropped back into the same slot or onto a stale target', () => {
    const ids = [1, 2, 3]
    expect(movePlaylistTrack(ids, 2, { id: 1, side: 'after' })).toBe(ids)
    expect(movePlaylistTrack(ids, 2, { id: 3, side: 'before' })).toBe(ids)
    expect(movePlaylistTrack(ids, 2, { id: 2, side: 'before' })).toBe(ids)
    expect(movePlaylistTrack(ids, 2, { id: 99, side: 'after' })).toBe(ids)
  })
})
