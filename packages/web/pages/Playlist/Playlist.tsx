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
import React, { useMemo } from 'react'

const Playlist = () => {
  const id = Number(useParams().id)
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: user } = useUser()
  const { data, isPlaceholderData, isFetching } = usePlaylist({ id })
  const playlist = data?.playlist
  const trackIds = playlist?.trackIds
  const ids = useMemo(() => trackIds?.map(track => track.id) ?? [], [trackIds])
  // Metadata is independent of order. Keep one track query when the same songs move.
  const metadataIds = useMemo(() => [...ids].sort((a, b) => a - b), [ids])

  const { data: playlistTracks } = useTracks({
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

  const canReorder = playlist?.id === id &&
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
          Header={ Header }
          tracks={tracks}
          onPlay={trackID => { void player.playPlaylist(playlist?.id, trackID) }}
          onReorder={canReorder ? reorderTrack : undefined}
          savingOrder={canReorder && (savingOrder || isFetching)}
          className='z-10 mt-10'
        />
      </div>
    </PageTransition>
  )
}

const PlaylistMemo = React.memo(Playlist)
PlaylistMemo.displayName = "Playlist"
export default PlaylistMemo
