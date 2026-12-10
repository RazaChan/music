export type TrackDropTarget = {
  id: number
  side: 'before' | 'after'
}

// Work on the full ID list, not the rendered rows or the fetched song metadata.
export function movePlaylistTrack(ids: number[], sourceId: number, target: TrackDropTarget) {
  const source = ids.indexOf(sourceId)
  const anchor = ids.indexOf(target.id)
  if (source < 0 || anchor < 0 || source === anchor) return ids

  const slot = anchor + (target.side === 'after' ? 1 : 0)
  const destination = slot > source ? slot - 1 : slot
  if (source === destination) return ids

  const next = ids.slice()
  next.splice(source, 1)
  next.splice(destination, 0, sourceId)
  return next
}
