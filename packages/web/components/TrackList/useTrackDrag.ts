import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import type { TrackDropTarget } from '@/web/utils/playlistTrackOrder'

type Drag = {
  id: number
  pointerId: number
  surface: HTMLDivElement
  x: number
  y: number
}

export type ReorderTrack = (id: number, target: TrackDropTarget) => void

export function useTrackDrag(reorder?: ReorderTrack, tracks?: Track[]) {
  const scroller = useRef<HTMLElement | null>(null)
  const drag = useRef<Drag | null>(null)
  const frame = useRef(0)
  const [sourceId, setSourceId] = useState<number>()
  const [target, setTarget] = useState<TrackDropTarget>()

  const scrollerRef = useCallback((node: HTMLElement | Window | null) => {
    scroller.current = node instanceof HTMLElement ? node : null
  }, [])

  const release = useCallback(() => {
    const active = drag.current
    drag.current = null
    cancelAnimationFrame(frame.current)
    frame.current = 0
    if (active?.surface.hasPointerCapture(active.pointerId)) {
      active.surface.releasePointerCapture(active.pointerId)
    }
  }, [])

  const cancel = useCallback(() => {
    if (!drag.current) return
    release()
    setSourceId(undefined)
    setTarget(undefined)
  }, [release])

  // If rows or permissions change during a gesture, discard the old drop.
  const enabled = !!reorder
  useEffect(() => {
    cancel()
  }, [cancel, enabled, tracks])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !drag.current) return
      event.preventDefault()
      cancel()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', cancel)
      release()
    }
  }, [cancel, release])

  function hitTest(x: number, y: number): TrackDropTarget | undefined {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-reorder-track]')
    if (!row || !scroller.current?.contains(row)) return
    const { top, height } = row.getBoundingClientRect()
    return { id: Number(row.dataset.reorderTrack), side: y < top + height / 2 ? 'before' : 'after' }
  }

  function updateDrag() {
    frame.current = 0
    const active = drag.current
    const list = scroller.current
    if (!active || !list) return
    const { x, y } = active
    const { left, right, top, bottom } = list.getBoundingClientRect()
    const visibleBottom = Math.min(bottom, window.innerHeight)
    const visibleTop = Math.max(top, 0)
    const edge = Math.min(64, (visibleBottom - visibleTop) / 3)
    const inside = x >= left && x < right && y >= visibleTop && y < visibleBottom
    const next = inside ? hitTest(x, y) : undefined
    setTarget(previous => previous?.id === next?.id && previous?.side === next?.side ? previous : next)
    if (!inside || edge <= 0) return

    const speed = Math.max(0, 1 - (visibleBottom - y) / edge) -
      Math.max(0, 1 - (y - visibleTop) / edge)
    if (!speed) return
    list.scrollTop += Math.sign(speed) * Math.ceil(Math.abs(speed) * 28)
    frame.current = requestAnimationFrame(updateDrag)
  }

  function start(event: PointerEvent<HTMLButtonElement>, id: number, surface: HTMLDivElement) {
    if (!enabled || !event.isPrimary || event.button !== 0 || drag.current) return
    event.preventDefault()
    surface.setPointerCapture(event.pointerId)
    drag.current = { id, pointerId: event.pointerId, surface, x: event.clientX, y: event.clientY }
    setSourceId(id)
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (active?.pointerId !== event.pointerId) return
    active.x = event.clientX
    active.y = event.clientY
    if (!frame.current) frame.current = requestAnimationFrame(updateDrag)
  }

  function drop(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (active?.pointerId !== event.pointerId) return
    const destination = hitTest(event.clientX, event.clientY)
    cancel()
    if (destination && destination.id !== active.id) reorder?.(active.id, destination)
  }

  return { scrollerRef, sourceId, target, start, move, drop, cancel }
}
