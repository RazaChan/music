import { isIosPwa, resizeImage } from '@/web/utils/common'
import player from '@/web/states/player'
import { Mode, State as PlayerState } from '@/web/utils/player'
import { useSnapshot } from 'valtio'
import useTracks from '@/web/api/hooks/useTracks'
import { css, cx } from '@emotion/css'
import Wave from './Animation/Wave'
import Icon from '@/web/components/Icon'
import { useWindowSize } from 'react-use'
import { playerWidth, topbarHeight } from '@/web/utils/const'
import useIsMobile from '@/web/hooks/useIsMobile'
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso'
import { openTrackContextMenu, shouldActivateTrackRow } from '@/web/utils/trackActivation'
import { isMobileViewport } from '@/web/utils/common'
import { useTranslation } from 'react-i18next'
import useHoverLightSpot from '../hooks/useHoverLightSpot'
import { motion } from 'framer-motion'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { audioFailureKey } from '@/web/utils/audioFailureReason'
import type { AudioSourceFailureReason } from '@/shared/audioSourceFallback'
import { RepeatMode } from '@/shared/playerDataTypes'
import { downloaded } from '@/web/states/downloads'
import { buildDownloadedQueueTracks } from '@/web/utils/downloadedPlayback'

const FMButton = ({ isFMMode }: { isFMMode: boolean }) => {
  const { t } = useTranslation()
  const { buttonRef, buttonStyle } = useHoverLightSpot()
  const [fm, setFM] = useState(isFMMode)
  const label = t(isFMMode ? 'player.disable-fm' : 'player.enable-fm')
  return (
    <motion.button
      type='button'
      ref={buttonRef}
      aria-label={label}
      title={label}
      onClick={() => {
        // FM开关
        player.mode = player.mode == Mode.FM ? Mode.TrackList : Mode.FM
        setFM(player.mode == Mode.FM)
        player.nextTrack()
      }}
      className={cx(
        'group relative text-neutral-300 transition duration-300 ease-linear',
        isFMMode
          ? 'text-brand-500 opacity-100 hover:opacity-80'
          : 'text-neutral-500 opacity-60 hover:opacity-100'
      )}
      style={buttonStyle}
    >
      <div className='absolute top-1/2  left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 blur group-hover:opacity-100'></div>
      {!fm && <Icon name='fm' className='h-7 w-7' />}
      {fm && <Icon name='fm' className='h-7 w-7' />}
    </motion.button>
  )
}

const RepeatButton = ({ trackMode }: { trackMode: boolean }) => {
  const { t } = useTranslation()
  const { buttonRef, buttonStyle } = useHoverLightSpot()
  const [repeat, setRepeat] = useState(0)
  const { repeatMode } = useSnapshot(player)
  useEffect(() => {
    if (repeatMode == RepeatMode.Off) {
      setRepeat(0)
    }
    if (repeatMode == RepeatMode.On) {
      setRepeat(1)
    }
    if (repeatMode == RepeatMode.One) {
      setRepeat(2)
    }
  }, [repeatMode])
  const label =
    repeat === 2
      ? t('player.disable-repeat')
      : repeat === 1
      ? t('player.enable-repeat-one')
      : t('player.enable-repeat')
  return (
    <motion.button
      type='button'
      ref={buttonRef}
      aria-label={label}
      title={label}
      onClick={() => {
        // 循环模式[关，开，单曲]
        const repeatloop = [RepeatMode.Off, RepeatMode.On, RepeatMode.One]
        setRepeat((repeat + 1) % 3)
        player.repeatMode = repeatloop[(repeat + 1) % 3]
      }}
      className={cx(
        trackMode ? 'block' : 'hidden',
        'group relative transition duration-300 ease-linear',
        repeat == 0 && 'text-neutral-500 opacity-60 hover:opacity-100',
        repeat > 0 && 'text-brand-500 opacity-100 hover:opacity-80'
      )}
      style={buttonStyle}
    >
      <div className='absolute top-1/2  left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 blur group-hover:opacity-100'></div>
      {repeat == 0 && <Icon name='repeat' className='h-7 w-7' />}
      {repeat == 1 && <Icon name='repeat' className='h-7 w-7' />}
      {repeat == 2 && <Icon name='repeat-1' className='h-7 w-7' />}
    </motion.button>
  )
}

const ShuffleButton = ({ trackMode }: { trackMode: boolean }) => {
  const { t } = useTranslation()
  const { buttonRef, buttonStyle } = useHoverLightSpot()
  const { shuffle } = useSnapshot(player)
  const isShuffle = Boolean(shuffle)
  const label = t(isShuffle ? 'player.disable-shuffle' : 'player.enable-shuffle')
  return (
    <motion.button
      type='button'
      ref={buttonRef}
      aria-label={label}
      title={label}
      onClick={() => {
        player.shufflePlayList()
      }}
      className={cx(
        trackMode ? 'block' : 'hidden',
        'group relative transition duration-300 ease-linear',
        isShuffle
          ? 'text-brand-500 opacity-100 hover:opacity-90'
          : 'text-neutral-500 opacity-60 hover:opacity-100'
      )}
      style={buttonStyle}
    >
      <Icon name='shuffle' className='h-7 w-7' />
      <div className='absolute top-1/2 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 blur group-hover:opacity-100'></div>
    </motion.button>
  )
}

const LocateCurrentButton = ({
  trackMode,
  canLocate,
  onLocate,
}: {
  trackMode: boolean
  canLocate: boolean
  onLocate: () => void
}) => {
  const { t } = useTranslation()
  const { buttonRef, buttonStyle } = useHoverLightSpot()
  const label = t('player.locate-current-track')
  return (
    <motion.button
      type='button'
      ref={buttonRef}
      disabled={!canLocate}
      aria-label={label}
      title={label}
      onClick={onLocate}
      className={cx(
        trackMode ? 'block' : 'hidden',
        'group relative text-neutral-500 transition duration-300 ease-linear',
        canLocate ? 'opacity-60 hover:opacity-100' : 'cursor-not-allowed opacity-30'
      )}
      style={buttonStyle}
    >
      <div className='absolute top-1/2 left-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 blur group-hover:opacity-100'></div>
      <Icon name='pin' className='h-6 w-6' />
    </motion.button>
  )
}

const Header = ({
  trackMode,
  isFMMode,
  queueCountLabel,
  canLocate,
  onLocateCurrent,
}: {
  trackMode: boolean
  isFMMode: boolean
  queueCountLabel: string | null
  canLocate: boolean
  onLocateCurrent: () => void
}) => {
  const { t } = useTranslation()
  return (
    <div
      className={cx(
        'absolute top-0 left-0 z-20 flex w-full items-center justify-between bg-contain bg-repeat-x px-7 pb-6 text-14 font-bold lg:px-0'
      )}
    >
      <div className='flex items-center'>
        <div className='bg-accent-color-700 mr-2 h-4 w-1 rounded-full'></div>
        <span>{t`player.queue`}</span>
        {queueCountLabel && (
          <span
            data-testid='queue-count'
            className='ml-2 text-12 font-medium text-neutral-500 tabular-nums dark:text-neutral-400'
          >
            {queueCountLabel}
          </span>
        )}
      </div>
      <div className='flex items-center gap-2'>
        <LocateCurrentButton
          trackMode={trackMode}
          canLocate={canLocate}
          onLocate={onLocateCurrent}
        />
        <RepeatButton trackMode={trackMode} />
        <ShuffleButton trackMode={trackMode} />
        <FMButton isFMMode={isFMMode} />
      </div>
    </div>
  )
}

// Module-level handlers — identity is stable across renders, so memo'd
// <Track/> rows don't re-render just because their parent did. We read
// the track id straight off the DOM via data-attr instead of capturing
// it in a closure.
// 统一激活规则：移动单击（含移动队列抽屉）/ 桌面双击 / 键盘 Enter
const onTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
  if (!shouldActivateTrackRow(e, isMobileViewport())) return
  const id = Number(e.currentTarget.dataset.trackId)
  if (id) player.playTrack(id)
}
const onTrackKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
  if (!shouldActivateTrackRow(e, isMobileViewport())) return
  const id = Number(e.currentTarget.dataset.trackId)
  if (id) player.playTrack(id)
}
const onTrackContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
  const id = Number(event.currentTarget.dataset.trackId)
  if (!id) return
  openTrackContextMenu(event, id)
}

const Track = memo(
  ({
    track,
    index,
    isPlaying,
    isPlayingState,
    failed,
    failureReason,
  }: {
    track?: Track
    index: number
    isPlaying: boolean
    // Only the active row needs to know if audio is actively playing
    // (controls the Wave animation). Other rows receive `false` and
    // never re-render when global player state flips.
    isPlayingState: boolean
    failed: boolean
    failureReason?: AudioSourceFailureReason
  }) => {
    const { t } = useTranslation()
    return (
      <div
        className={cx(
          'mb-5 flex items-center justify-between',
          'outline-none focus-visible:bg-black/5 dark:focus-visible:bg-white/5'
        )}
        tabIndex={0}
        data-track-id={track?.id ?? ''}
        onClick={onTrackClick}
        onContextMenu={onTrackContextMenu}
        onKeyDown={onTrackKeyDown}
      >
        {/* Cover */}
        <img
          alt='Cover'
          className='mr-4 aspect-square h-14 w-14 shrink-0 rounded-12'
          src={resizeImage(track?.al?.picUrl || '', 'sm')}
          loading='lazy'
          decoding='async'
        />

        {/* Track info */}
        <div className='mr-3 grow'>
          <div
            className={cx(
              'line-clamp-1 text-16 font-medium transition-colors duration-500',
              isPlaying ? 'text-accent-color-500' : 'text-black dark:text-white'
            )}
          >
            {track?.name}
          </div>
          <div className='line-clamp-1 mt-1 text-14 font-bold text-black/80  dark:text-white/80'>
            {failed ? t(audioFailureKey(failureReason)) : track?.ar.map(a => a.name).join(', ')}
          </div>
        </div>

        {/* Wave icon */}
        {failed && track ? (
          <button
            type='button'
            className='shrink-0 rounded-full p-2 hover:bg-black/10 dark:hover:bg-white/10'
            aria-label={`${t('common.retry-playback')}: ${track.name}`}
            title={t('common.retry-playback')}
            onKeyDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation()
              player.retryFailedTrack(track.id)
            }}
          >
            <Icon name='refresh' className='h-5 w-5' />
          </button>
        ) : isPlaying ? (
          <Wave playing={isPlayingState} />
        ) : (
          <div className='text-accent-color-500 text-16 font-medium dark:text-neutral-200'>
            {String(index + 1).padStart(2, '0')}
          </div>
        )}
      </div>
    )
  }
)
Track.displayName = 'PlayingNextTrack'

const TrackList = ({
  className,
  virtuosoRef,
  tracks,
  trackMode,
  playingIndex,
  isPlayingState,
  failedTrackIDs,
  failedTrackReasons,
}: {
  className?: string
  virtuosoRef: React.RefObject<VirtuosoHandle | null>
  tracks: Track[]
  trackMode: boolean
  playingIndex: number
  isPlayingState: boolean
  failedTrackIDs: readonly number[]
  failedTrackReasons: Readonly<Record<number, AudioSourceFailureReason>>
}) => {
  const { height } = useWindowSize()
  const isMobile = useIsMobile()
  const listHeight = height - topbarHeight - playerWidth - 24
  const listHeightMobile = height - 154 - 110 - (isIosPwa ? 34 : 0)

  // No scrollSeekConfiguration: real <Track> components always render during
  // scroll. Track is memoized + uses lazy <img>, so render cost is small;
  // the generous overscan ensures rows are mounted before they enter view.
  const components = useMemo(
    () => ({
      Header: () => <div className='h-8'></div>,
      Footer: () => <div className='h-8'></div>,
    }),
    []
  )

  // Stable itemContent — only re-creates when the *currently playing*
  // row changes. Without useCallback, every parent render hands Virtuoso
  // a new function, defeating row-level memoization.
  const itemContent = useCallback(
    (index: number, track: Track) => (
      <Track
        key={track?.id ?? index}
        track={track}
        index={index}
        isPlaying={index === playingIndex}
        isPlayingState={index === playingIndex && isPlayingState}
        failed={trackMode && !!track && failedTrackIDs.includes(track.id)}
        failureReason={track && failedTrackReasons[track.id]}
      />
    ),
    [playingIndex, isPlayingState, trackMode, failedTrackIDs, failedTrackReasons]
  )

  return (
    <motion.div>
      <div
        className={cx(css`
          mask-image: linear-gradient(to bottom, transparent 22px, black 42px);
        `)}
      >
        <Virtuoso
          ref={virtuosoRef}
          style={{
            height: `${isMobile ? listHeightMobile : listHeight}px`,
          }}
          totalCount={tracks.length}
          className={cx(
            !trackMode && 'pointer-events-none',
            'no-scrollbar relative z-10 w-full overflow-auto',
            className,
            css`
              mask-image: linear-gradient(to top, transparent 8px, black 42px);
            `
          )}
          fixedItemHeight={76}
          data={tracks}
          // Render ~1 viewport's worth of rows beyond the visible window
          // in either direction. 1200px (≈16 rows) was overkill — every
          // mounted row holds an <img>, and we already use lazy loading +
          // memoization, so a smaller buffer is faster on slow scroll
          // wheels and keeps mount cost low when the drawer first opens.
          overscan={600}
          increaseViewportBy={{ top: 600, bottom: 600 }}
          components={components}
          itemContent={itemContent}
        ></Virtuoso>
      </div>
    </motion.div>
  )
}

const PlayingNext = () => {
  // Subscribe only to the fields we actually render — never to player.progress,
  // which ticks ~12×/s and would re-render the entire virtualized list.
  const {
    trackList,
    trackIndex,
    state,
    fmTrackList,
    mode,
    failedTrackIDs,
    failedTrackReasons,
    playbackSource,
  } = useSnapshot(player)
  const { items: downloadedItems } = useSnapshot(downloaded)
  const virtuosoRef = useRef<VirtuosoHandle>(null)
  const trackMode = mode === Mode.TrackList
  const isFMMode = Mode.FM !== undefined && mode === Mode.FM
  const isDownloadedMode = playbackSource === 'downloaded'
  const { data: tracksRaw } = useTracks(
    { ids: trackMode ? trackList : fmTrackList },
    !isDownloadedMode
  )
  const downloadedTracks = useMemo(() => {
    if (!isDownloadedMode || !trackMode) return []
    return buildDownloadedQueueTracks(downloadedItems, trackList)
  }, [isDownloadedMode, trackMode, trackList, downloadedItems])
  // Stable identity: useTracks returns a new wrapper every render, but the
  // inner songs array only changes when ids do. Pin it so Virtuoso's data
  // prop doesn't churn and remount rows on unrelated re-renders (e.g. when
  // `state` flips between paused/playing).
  const tracks = useMemo(
    () => (isDownloadedMode ? downloadedTracks : tracksRaw?.songs ?? []),
    [isDownloadedMode, downloadedTracks, tracksRaw?.songs]
  )

  const playingIndex = useMemo(() => {
    if (!trackMode) return 0
    if (
      tracks.length === 0 ||
      !Number.isInteger(trackIndex) ||
      trackIndex < 0 ||
      trackIndex >= trackList.length
    ) {
      return -1
    }
    const currentTrackID = trackList[trackIndex]
    const renderedIDs = new Set(tracks.map(track => track?.id))
    if (!renderedIDs.has(currentTrackID)) return -1
    let occurrence = 0
    for (let i = 0; i < trackIndex; i += 1) {
      if (renderedIDs.has(trackList[i])) occurrence += 1
    }
    if (tracks[occurrence]?.id === currentTrackID) return occurrence
    return tracks.findIndex(track => track?.id === currentTrackID)
  }, [trackMode, tracks, trackIndex, trackList])
  const isPlayingState = state === 'playing'
  const hasValidPlayingIndex =
    trackMode && tracks.length > 0 && playingIndex >= 0 && playingIndex < tracks.length
  const queueCountLabel =
    trackMode && tracks.length > 0
      ? hasValidPlayingIndex
        ? `${playingIndex + 1} / ${tracks.length}`
        : `${tracks.length}`
      : null

  const handleLocateCurrent = useCallback(() => {
    if (!hasValidPlayingIndex) return
    const behavior: ScrollBehavior =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'auto'
        : 'smooth'
    virtuosoRef.current?.scrollToIndex({
      index: playingIndex,
      align: 'center',
      behavior,
    })
  }, [hasValidPlayingIndex, playingIndex])

  return (
    <>
      <Header
        trackMode={trackMode}
        isFMMode={isFMMode}
        queueCountLabel={queueCountLabel}
        canLocate={hasValidPlayingIndex}
        onLocateCurrent={handleLocateCurrent}
      />
      <TrackList
        virtuosoRef={virtuosoRef}
        tracks={tracks}
        trackMode={trackMode}
        playingIndex={playingIndex}
        isPlayingState={isPlayingState}
        failedTrackIDs={failedTrackIDs}
        failedTrackReasons={failedTrackReasons}
      />
    </>
  )
}

export default PlayingNext
