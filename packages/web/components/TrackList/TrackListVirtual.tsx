import player from '@/web/states/player'
import { isSelected, toggleSelect, trackSelection } from '@/web/states/trackSelection'
import { handleTrackRowEvent, TrackRowEvent } from '@/web/utils/trackActivation'
import { cx } from '@emotion/css'
import { useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useSnapshot } from 'valtio'
import React from 'react'
import { Virtuoso } from 'react-virtuoso'
import type { StateSnapshot, VirtuosoHandle } from 'react-virtuoso'
import TrackRow from './Track'
import { useTrackDrag } from './useTrackDrag'
import type { ReorderTrack } from './useTrackDrag'

const trackKey = (index: number, track?: Track) => track?.id ?? index
const indexKey = (index: number) => index

function TrackList({
  tracks,
  onPlay,
  className,
  isLoading,
  Header,
  onReorder,
  savingOrder,
  toolbar,
  filtering = false,
  viewportRef,
  restoreViewport,
}: {
  tracks?: Track[]
  onPlay: (id: number) => void
  className?: string
  isLoading?: boolean
  placeholderRows?: number
  Header?: React.FC
  onReorder?: ReorderTrack
  savingOrder?: boolean
  toolbar?: React.ReactNode
  filtering?: boolean
  viewportRef?: React.Ref<VirtuosoHandle>
  restoreViewport?: StateSnapshot
}) {
  // Only subscribe to the two fields we actually render. Skipping `progress`
  // here is critical: without it, this list re-renders ~12×/s during playback.
  const { trackID, state } = useSnapshot(player)
  // 多选模式：行点击切换选中，不再触发播放
  const { active } = useSnapshot(trackSelection)
  const selecting = active && !filtering
  const reorder = selecting || filtering ? undefined : onReorder
  const surface = useRef<HTMLDivElement>(null)
  const drag = useTrackDrag(savingOrder ? undefined : reorder, tracks)
  const { t } = useTranslation()

  // 统一激活规则：移动单击 / 桌面双击 / 键盘 Enter（utils/trackActivation.ts）
  const handleClick = useCallback(
    (e: TrackRowEvent, id: number) => {
      if (trackSelection.active && !filtering) {
        toggleSelect(id)
        return
      }
      handleTrackRowEvent(e, id, { onPlay, isLoading, disableMultiSelect: filtering })
    },
    [filtering, isLoading, onPlay]
  )

  // No scrollSeekConfiguration: we render real <Track> rows during fast
  // scroll. Track is memoized + cover uses lazy <img>, so it's cheap; the
  // generous overscan/viewport keeps content mounted ahead of the user.
  const components = useMemo(() => ({ Header }), [Header])

  return (
    <div
      ref={surface}
      className={cx('@container flex flex-col', className)}
      style={{ height: 'calc(100dvh - 132px)' }}
      aria-busy={savingOrder}
      onPointerMove={reorder ? drag.move : undefined}
      onPointerUp={reorder ? drag.drop : undefined}
      onPointerCancel={reorder ? drag.cancel : undefined}
      onLostPointerCapture={reorder ? drag.cancel : undefined}
    >
      {toolbar}
      <Virtuoso
        key={filtering ? 'filtered' : 'all'}
        ref={viewportRef}
        restoreStateFrom={filtering ? undefined : restoreViewport}
        scrollerRef={drag.scrollerRef}
        className=' no-scrollbar'
        style={{ flex: '1 1 0%', minHeight: 0 }}
        data={tracks}
        computeItemKey={onReorder ? trackKey : indexKey}
        components={components}
        defaultItemHeight={80}
        overscan={2000}
        increaseViewportBy={{ top: 1600, bottom: 1600 }}
        totalCount={tracks?.length}
        itemContent={index => {
          const track = tracks?.[index]
          const dropSide = drag.target?.id === track?.id && drag.sourceId !== track?.id
            ? drag.target?.side
            : undefined
          const row = (
            <TrackRow
              key={track?.id ?? index}
              track={track}
              index={index}
              playingTrackID={trackID}
              state={state}
              handleClick={handleClick}
              selectable={selecting}
              selected={selecting ? isSelected(track?.id ?? 0) : undefined}
              reorderHandle={reorder && track && (
                <button
                  type='button'
                  aria-label={t('playlist.reorder-track', { track: track.name })}
                  aria-keyshortcuts='ArrowUp ArrowDown'
                  aria-disabled={savingOrder || undefined}
                  title={t('playlist.reorder-hint')}
                  className='mr-1 flex h-10 w-8 shrink-0 touch-none select-none items-center justify-center rounded-8 text-xl text-neutral-500 hover:bg-black/10 focus-visible:outline-2 aria-disabled:opacity-40 dark:text-neutral-400 dark:hover:bg-white/10'
                  style={{ cursor: savingOrder ? 'wait' : 'grab' }}
                  onPointerDown={event => surface.current && drag.start(event, track.id, surface.current)}
                  onClick={event => event.stopPropagation()}
                  onKeyDown={event => {
                    event.stopPropagation()
                    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                    event.preventDefault()
                    if (savingOrder) return
                    const up = event.key === 'ArrowUp'
                    const neighbor = tracks?.[index + (up ? -1 : 1)]
                    if (neighbor) reorder(track.id, { id: neighbor.id, side: up ? 'before' : 'after' })
                  }}
                >
                  <span aria-hidden='true'>⠿</span>
                </button>
              )}
            />
          )
          if (!reorder || !track) return row
          return (
            <div
              data-reorder-track={track.id}
              className={cx('relative flow-root', drag.sourceId === track.id && 'opacity-50')}
            >
              {dropSide && (
                <div
                  className={cx(
                    'pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded-full bg-brand-700',
                    dropSide === 'before' ? 'top-0' : 'bottom-0'
                  )}
                />
              )}
              {row}
            </div>
          )
        }}
      />
    </div>
  )
}

const TrackListVirtualMemo = React.memo(TrackList)
TrackListVirtualMemo.displayName = "TrackListVirtual"

export default TrackListVirtualMemo
