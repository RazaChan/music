import { useParams } from 'react-router-dom'
import PageTransition from '@/web/components/PageTransition'
import TrackList from '../../components/TrackList/TrackListVirtual'
import player from '@/web/states/player'
import usePlaylist from '@/web/api/hooks/usePlaylist'
import Header from './Header'
import useTracks from '@/web/api/hooks/useTracks'
import useUser from '@/web/api/hooks/useUser'
import { updatePlaylistTrackOrder } from '@/web/api/playlist'
import { FetchPlaylistResponse, PlaylistApiNames } from '@/shared/api/Playlists'
import { movePlaylistTrack, TrackDropTarget } from '@/web/utils/playlistTrackOrder'
import { trackSelection } from '@/web/states/trackSelection'
import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import toast from 'react-hot-toast'
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSnapshot } from 'valtio'
import type { StateSnapshot, VirtuosoHandle } from 'react-virtuoso'
import Icon from '@/web/components/Icon'

const normalizeFindText = (text: string) => text.normalize('NFKC').toLowerCase().trim()

const Playlist = ({ id }: { id: number }) => {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const term = normalizeFindText(query)
  const { active: selecting } = useSnapshot(trackSelection)
  const input = useRef<HTMLInputElement>(null)
  const viewport = useRef<VirtuosoHandle>(null)
  const savedViewport = useRef<StateSnapshot>(undefined)
  const updateQuery = (value: string) => {
    if (!term && normalizeFindText(value)) {
      viewport.current?.getState(snapshot => { savedViewport.current = snapshot })
    }
    setQuery(value)
  }
  useLayoutEffect(() => {
    if (selecting && query) {
      setQuery('')
      return
    }
    if (term) viewport.current?.scrollTo({ top: 0 })
  }, [term, selecting, query])

  const queryClient = useQueryClient()
  const { data: user } = useUser()
  const { data, isPlaceholderData, isFetching } = usePlaylist({ id })
  const playlist = data?.playlist
  const trackIds = playlist?.trackIds
  const ids = useMemo(() => trackIds?.map(track => track.id) ?? [], [trackIds])
  // Metadata is independent of order. Keep one track query when the same songs move.
  const metadataIds = useMemo(() => [...ids].sort((a, b) => a - b), [ids])

  const { data: playlistTracks, isFetching: fetchingTracks } = useTracks({
    ids: metadataIds,
  })

  const queryKey = [PlaylistApiNames.FetchPlaylist, { id }]
  const mutationKey = ['playlistTrackOrder', id]
  const savingOrder = useIsMutating({ mutationKey }) > 0
  const order = useMutation({
    mutationKey,
    mutationFn: async ({ next }: { previous: NonNullable<Playlist['trackIds']>; next: number[] }) => {
      const response = await updatePlaylistTrackOrder(id, next)
      if (response?.code !== 200) throw new Error('Unable to save playlist order')
    },
    onSuccess: (_data, { previous, next }) => {
      // Don't overwrite a newer server snapshot (e.g. a concurrent add or remove).
      queryClient.setQueryData<FetchPlaylistResponse>(queryKey, current => {
        if (!current || current.playlist.trackIds !== previous) return current
        const entries = new Map(previous.map(track => [track.id, track]))
        return {
          ...current,
          playlist: { ...current.playlist, trackIds: next.map(track => entries.get(track)!) },
        }
      })
    },
    onError: () => { toast.error(t('playlist.reorder-failed')) },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey })
    },
  })
  const pendingIds = order.isPending && order.variables?.previous === trackIds
    ? order.variables?.next
    : undefined
  const detailTracks = playlist?.tracks
  const songDetails = playlistTracks?.songs
  const tracks = useMemo(() => {
    if (!ids.length) return detailTracks ?? songDetails
    const byId = new Map(detailTracks?.map(track => [track.id, track]))
    songDetails?.forEach(track => byId.set(track.id, track))
    return (pendingIds ?? ids).flatMap(trackId => {
      const track = byId.get(trackId)
      return track ? [track] : []
    })
  }, [detailTracks, ids, pendingIds, songDetails])

  const visibleTracks = useMemo(() => {
    if (!term) return tracks
    const words = term.split(/\s+/)
    return tracks?.filter(track => {
      const fields = [track.name ?? '', ...(track.ar ?? []).map(artist => artist?.name ?? '')].map(normalizeFindText)
      return words.every(word => fields.some(field => field.includes(word)))
    })
  }, [term, tracks])
  const incompleteResults = ids.length > (tracks?.length ?? 0)

  const canReorder = !term && playlist?.id === id &&
    !!user?.account?.id && user.account.id === playlist.creator?.userId &&
    !isPlaceholderData && !!trackIds && ids.length === playlist.trackCount &&
    new Set(ids).size === ids.length && (tracks?.length ?? 0) > 1

  const reorderTrack = (sourceId: number, target: TrackDropTarget) => {
    if (!canReorder || isFetching || trackSelection.active || queryClient.isMutating({ mutationKey })) return
    const current = queryClient.getQueryData<FetchPlaylistResponse>(queryKey)
    if (current?.playlist.trackIds !== trackIds) return
    const next = movePlaylistTrack(ids, sourceId, target)
    if (next !== ids) order.mutate({ previous: trackIds, next })
  }

  return (
    <PageTransition>
      <div className='h-full'>
        <TrackList
          Header={term ? undefined : Header}
          tracks={visibleTracks}
          onPlay={trackID => { void player.playPlaylist(playlist?.id, trackID) }}
          onReorder={canReorder ? reorderTrack : undefined}
          savingOrder={canReorder && (savingOrder || isFetching)}
          filtering={!!term}
          viewportRef={viewport}
          restoreViewport={savedViewport.current}
          toolbar={
            <div className='mb-3 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2'>
              <div className='flex w-full max-w-xs items-center gap-2 rounded-12 bg-black/5 px-3 dark:bg-white/10'>
                <Icon name='search' className='h-4 w-4 shrink-0 opacity-60' />
                <input
                  ref={input}
                  type='text'
                  inputMode='search'
                  aria-label={t('playlist.find-in-playlist')}
                  placeholder={t('playlist.find-in-playlist')}
                  value={query}
                  disabled={selecting || isPlaceholderData || !tracks?.length}
                  onChange={event => updateQuery(event.target.value)}
                  onKeyDown={event => {
                    if (event.key !== 'Escape' || event.nativeEvent.isComposing || !query) return
                    event.preventDefault()
                    event.stopPropagation()
                    updateQuery('')
                  }}
                  className='min-w-0 flex-1 bg-transparent py-2 text-sm disabled:opacity-50'
                />
                {!!query && (
                  <button
                    type='button'
                    aria-label={t('playlist.clear-find')}
                    onClick={() => {
                      updateQuery('')
                      input.current?.focus()
                    }}
                    className='rounded-full p-1.5 hover:bg-black/10 dark:hover:bg-white/10'
                  >
                    <Icon name='x' className='h-4 w-4' />
                  </button>
                )}
              </div>
              {!!term && (
                <span role='status' className='text-sm text-black/60 dark:text-white/60'>
                  {incompleteResults && fetchingTracks && !visibleTracks?.length
                    ? t('playlist.find-loading')
                    : t(visibleTracks?.length ? 'playlist.find-results' : 'playlist.find-empty',
                      { count: visibleTracks?.length ?? 0 })}
                  {incompleteResults && (!fetchingTracks || !!visibleTracks?.length) &&
                    ` · ${t(fetchingTracks ? 'playlist.find-loading' : 'playlist.find-partial')}`}
                </span>
              )}
            </div>
          }
          className='z-10 mt-10'
        />
      </div>
    </PageTransition>
  )
}

const PlaylistMemo = React.memo(() => {
  const id = Number(useParams().id)
  return <Playlist key={id} id={id} />
})
PlaylistMemo.displayName = "Playlist"
export default PlaylistMemo
