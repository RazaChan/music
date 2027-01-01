import { css, cx } from '@emotion/css'
import Image from './Image'
import { resizeImage } from '@/web/utils/common'
import useBreakpoint from '@/web/hooks/useBreakpoint'
import { Link, useNavigate } from 'react-router-dom'
import { prefetchAlbum } from '@/web/api/hooks/useAlbum'
import { prefetchPlaylist } from '@/web/api/hooks/usePlaylist'
import { isValidSourcePlaylistId } from '@/web/utils/discoverSource'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
const sizes = {
  small: {
    sm: 'sm',
    md: 'sm',
    lg: 'sm',
    xl: 'sm',
    '2xl': 'md',
  },
  large: {
    sm: 'md',
    md: 'md',
    lg: 'md',
    xl: 'md',
    '2xl': 'lg',
  },
} as const

// The breakpoint union includes 'xs', which has no entry in the size tables
// above (extra-small renders with the small tile sizes) — index through a
// widened record so the lookup stays type-safe.
const sizeForBreakpoint = (
  large: boolean,
  breakpoint: string
): Parameters<typeof resizeImage>[1] =>
  (sizes[large ? 'large' : 'small'] as Record<string, Parameters<typeof resizeImage>[1]>)[
    breakpoint
  ] ?? (large ? 'md' : 'sm')

const sourceOverlayClass =
  'pointer-events-none absolute inset-x-0 bottom-0 rounded-b-20 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-left text-12 font-bold text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100 lg:rounded-b-24'

const sourceLinkClass = cx(
  sourceOverlayClass,
  'cursor-pointer group-hover:pointer-events-auto group-focus-within:pointer-events-auto group-focus-within:opacity-100 focus:pointer-events-auto focus:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100'
)

const CoverWall = ({
  albums,
  playlists,
}: {
  albums?: {
    id: number
    coverUrl: string
    large: boolean
    source?: string
    sourcePlaylistId?: number
  }[]
  playlists?: { id: number; coverUrl: string; large: boolean }[]
}) => {
  const navigate = useNavigate()
  const { t } = useTranslation()
  const breakpoint = useBreakpoint()

  return (
    <div
      className={cx(
        'grid w-full grid-flow-row-dense grid-cols-4 lg:grid-cols-8',
        css`
          gap: 13px;
        `
      )}
    >
      {albums?.map(album => {
        const hasValidSourceName = typeof album.source === 'string' && album.source.trim().length > 0
        const sourceLabel = hasValidSourceName
          ? t('discover.from-playlist', { name: album.source })
          : undefined
        const sourcePlaylistId =
          hasValidSourceName && isValidSourcePlaylistId(album.sourcePlaylistId)
            ? album.sourcePlaylistId
            : undefined

        return (
          <div
            key={album.id}
            className={cx('group relative', album.large && 'col-span-2 row-span-2')}
            title={sourceLabel}
          >
            <Image
              src={resizeImage(album.coverUrl, sizeForBreakpoint(album.large, breakpoint))}
              className='aspect-square h-full w-full rounded-20 lg:rounded-24'
              onClick={() => navigate(`/album/${album.id}`)}
              onMouseOver={() => prefetchAlbum({ id: album.id })}
            />
            {/* 来源溯源：有有效歌单 ID 时直达歌单；旧缓存仅名称或非法 ID 时降级为纯文本标注 */}
            {sourceLabel &&
              (sourcePlaylistId !== undefined ? (
                <Link
                  to={`/playlist/${sourcePlaylistId}`}
                  data-testid='discover-source'
                  className={sourceLinkClass}
                >
                  <span className='line-clamp-1'>{sourceLabel}</span>
                </Link>
              ) : (
                <div data-testid='discover-source' className={sourceOverlayClass}>
                  <span className='line-clamp-1'>{sourceLabel}</span>
                </div>
              ))}
          </div>
        )
      })}
      {playlists?.map(playlist => (
        <Image
          src={resizeImage(playlist.coverUrl, sizeForBreakpoint(playlist.large, breakpoint))}
          key={playlist.id}
          className={cx(
            'aspect-square h-full w-full rounded-20 lg:rounded-24',
            playlist.large && 'col-span-2 row-span-2'
          )}
          onClick={() => navigate(`/playlist/${playlist.id}`)}
          onMouseOver={() => {
            prefetchPlaylist({ id: playlist.id })
          }}
        />
      ))}
    </div>
  )
}

export default CoverWall
