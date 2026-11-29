import { css, cx } from '@emotion/css'
import Image from './Image'
import { resizeImage } from '@/web/utils/common'
import useBreakpoint from '@/web/hooks/useBreakpoint'
import { useNavigate } from 'react-router-dom'
import { prefetchAlbum } from '@/web/api/hooks/useAlbum'
import { prefetchPlaylist } from '@/web/api/hooks/usePlaylist'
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

const CoverWall = ({
  albums,
  playlists,
}: {
  albums?: { id: number; coverUrl: string; large: boolean; source?: string }[]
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
      {albums?.map(album => (
        <div
          key={album.id}
          className={cx('group relative', album.large && 'col-span-2 row-span-2')}
          title={album.source ? t('discover.from-playlist', { name: album.source }) : undefined}
        >
          <Image
            src={resizeImage(album.coverUrl, sizeForBreakpoint(album.large, breakpoint))}
            className='aspect-square h-full w-full rounded-20 lg:rounded-24'
            onClick={() => navigate(`/album/${album.id}`)}
            onMouseOver={() => prefetchAlbum({ id: album.id })}
          />
          {/* 来源溯源：悬停显示这张封面来自哪个歌单（Discover 传入） */}
          {album.source && (
            <div
              data-testid='discover-source'
              className='pointer-events-none absolute inset-x-0 bottom-0 line-clamp-1 rounded-b-20 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-left text-12 font-bold text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100 lg:rounded-b-24'
            >
              {t('discover.from-playlist', { name: album.source })}
            </div>
          )}
        </div>
      ))}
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
