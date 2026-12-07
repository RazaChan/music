/**
 * 多选操作条：多选模式下浮于底部中央，提供批量操作。
 *
 * 操作按上下文门控：
 *  - 加入歌单：需登录（自有歌单列表非空）
 *  - 从歌单删除：仅在自建歌单详情页进入的多选（contextPlaylistId 属于 myPlaylists）
 *  - 下载：跟随 settings.showDownloadActions
 *  - 全选：仅歌单详情页上下文（列表 id 可从详情查询获得）
 */
import { useMemo, useState } from 'react'
import { useSnapshot } from 'valtio'
import { useTranslation } from 'react-i18next'
import { AnimatePresence, motion } from 'framer-motion'
import toast from 'react-hot-toast'
import { exitSelection, selectAll, trackSelection } from '@/web/states/trackSelection'
import useUserPlaylists, { useMutationRemoveSongFromPlaylist } from '@/web/api/hooks/useUserPlaylists'
import useUser from '@/web/api/hooks/useUser'
import usePlaylist from '@/web/api/hooks/usePlaylist'
import settings from '@/web/states/settings'
import { addSongToPlayList } from '@/web/api/playlist'
import { downloadTrack } from '@/web/utils/download'
import { ease } from '@/web/utils/const'

const SelectionBar = () => {
  const { t } = useTranslation()
  const { active, selectedIds, contextPlaylistId } = useSnapshot(trackSelection)
  const user = useUser()
  const { data: playlists } = useUserPlaylists()
  const { data: playlistDetail } = usePlaylist({ id: contextPlaylistId ?? 0 })
  const removeSong = useMutationRemoveSongFromPlaylist()
  const [showPlaylists, setShowPlaylists] = useState(false)
  const { showDownloadActions } = useSnapshot(settings)

  const myPlaylists = useMemo(
    () => (playlists?.playlist ?? []).filter(p => p.userId === user?.data?.account?.id),
    [playlists, user]
  )
  const canRemoveFromPlaylist = !!(
    contextPlaylistId && myPlaylists.some(p => p.id === contextPlaylistId)
  )
  const allTrackIds = useMemo(
    () => (playlistDetail?.playlist?.trackIds ?? []).map(t => t.id),
    [playlistDetail]
  )

  if (!active) return null
  const ids = selectedIds as number[]

  const batchAddToPlaylist = async (pid: number) => {
    setShowPlaylists(false)
    let failed = 0
    for (const id of ids) {
      try {
        const res = await addSongToPlayList({ op: 'add', pid, tracks: String(id) })
        if (res?.code !== 200) failed++
      } catch {
        failed++
      }
    }
    toast.success(
      failed === 0
        ? t`selection.added-n`.replace('{n}', String(ids.length))
        : t`selection.added-n-failed`.replace('{n}', String(ids.length - failed)).replace('{f}', String(failed))
    )
  }

  return (
    <>
      <AnimatePresence>
        {active && (
          <motion.div
            data-testid='selection-bar'
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.2, ease }}
            className='fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2 shadow-2xl backdrop-blur-xl'
            style={{ background: 'rgba(30,30,34,0.92)', color: '#fff' }}
          >
            <span className='px-1 text-14 font-bold' data-testid='selection-count'>
              {t`selection.selected-n`.replace('{n}', String(ids.length))}
            </span>

            {contextPlaylistId && allTrackIds.length > 0 && (
              <button
                onClick={() => selectAll(allTrackIds)}
                className='rounded-full bg-white/10 px-3 py-1 text-12 font-bold hover:bg-white/20'
              >
                {t`selection.select-all`}
              </button>
            )}

            {myPlaylists.length > 0 && (
              <div className='relative'>
                <button
                  data-testid='selection-add-to-playlist'
                  onClick={() => setShowPlaylists(v => !v)}
                  className='rounded-full bg-white/10 px-3 py-1 text-12 font-bold hover:bg-white/20'
                >
                  {t`context-menu.add-to-playlist`}
                </button>
                {showPlaylists && (
                  <div
                    data-testid='selection-playlist-popover'
                    className='absolute bottom-9 left-1/2 max-h-64 w-56 -translate-x-1/2 overflow-y-auto rounded-12 bg-neutral-800 p-1 shadow-2xl'
                  >
                    {myPlaylists.map(p => (
                      <button
                        key={p.id}
                        onClick={() => batchAddToPlaylist(p.id)}
                        className='block w-full truncate rounded-8 px-3 py-2 text-left text-13 font-bold hover:bg-white/10'
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {showDownloadActions && (
              <button
                onClick={() => ids.forEach(id => downloadTrack(id))}
                className='rounded-full bg-white/10 px-3 py-1 text-12 font-bold hover:bg-white/20'
              >
                {t`context-menu.download`}
              </button>
            )}

            {canRemoveFromPlaylist && (
              <button
                data-testid='selection-remove'
                onClick={() => {
                  ids.forEach(id => removeSong.mutate({ pid: contextPlaylistId!, trackId: id }))
                }}
                className='rounded-full bg-white/10 px-3 py-1 text-12 font-bold text-red-400 hover:bg-white/20'
              >
                {t`context-menu.remove-from-playlist`}
              </button>
            )}

            <button
              data-testid='selection-exit'
              onClick={exitSelection}
              className='rounded-full bg-white/10 px-3 py-1 text-12 font-bold hover:bg-white/20'
            >
              {t`common.cancel`}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

export default SelectionBar
