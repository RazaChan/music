import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CoverWall from '@/web/components/CoverWall'

const prefetchAlbumMock = vi.hoisted(() => vi.fn())
const prefetchPlaylistMock = vi.hoisted(() => vi.fn())

vi.mock('@/web/api/hooks/useAlbum', () => ({
  prefetchAlbum: prefetchAlbumMock,
}))
vi.mock('@/web/api/hooks/usePlaylist', () => ({
  prefetchPlaylist: prefetchPlaylistMock,
}))
vi.mock('@/web/hooks/useBreakpoint', () => ({
  default: () => 'lg',
}))
vi.mock('@/web/hooks/useIsMobile', () => ({
  default: () => false,
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) =>
      key === 'discover.from-playlist' ? `来自「${options?.name ?? ''}」` : key,
  }),
}))

const LocationProbe = () => {
  const { pathname } = useLocation()
  return <div data-testid='current-path'>{pathname}</div>
}

const renderCoverWall = (props: React.ComponentProps<typeof CoverWall>) =>
  render(
    <MemoryRouter initialEntries={['/discover']}>
      <LocationProbe />
      <Routes>
        <Route path='/discover' element={<CoverWall {...props} />} />
        <Route path='/album/:id' element={<div data-testid='album-page'>album</div>} />
        <Route path='/playlist/:id' element={<div data-testid='playlist-page'>playlist</div>} />
      </Routes>
    </MemoryRouter>
  )

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(cleanup)

describe('CoverWall', () => {
  it('有效来源渲染语义链接并独立导航到歌单，不触发专辑导航或预取', () => {
    renderCoverWall({
      albums: [
        {
          id: 10,
          coverUrl: 'https://example.com/album-10.jpg',
          large: false,
          source: '歌单A',
          sourcePlaylistId: 123,
        },
      ],
    })

    const link = screen.getByRole('link', { name: '来自「歌单A」' })
    expect(link.getAttribute('href')).toBe('/playlist/123')
    expect(link.getAttribute('data-testid')).toBe('discover-source')

    fireEvent.mouseOver(link)
    expect(prefetchPlaylistMock).not.toHaveBeenCalled()
    expect(prefetchAlbumMock).not.toHaveBeenCalled()

    fireEvent.click(link)
    expect(screen.getByTestId('current-path').textContent).toBe('/playlist/123')
    expect(screen.getByTestId('playlist-page')).toBeTruthy()
    expect(screen.queryByTestId('album-page')).toBeNull()
  })

  it('点击封面仍导航专辑且悬停封面仍调用 prefetchAlbum', () => {
    const { container } = renderCoverWall({
      albums: [
        {
          id: 10,
          coverUrl: 'https://example.com/album-10.jpg',
          large: false,
          source: '歌单A',
          sourcePlaylistId: 123,
        },
      ],
    })

    const img = container.querySelector('img')
    expect(img).toBeTruthy()
    const coverWrapper = img!.parentElement!

    fireEvent.mouseOver(coverWrapper)
    expect(prefetchAlbumMock).toHaveBeenCalledWith({ id: 10 })
    expect(prefetchPlaylistMock).not.toHaveBeenCalled()

    fireEvent.click(coverWrapper)
    expect(screen.getByTestId('current-path').textContent).toBe('/album/10')
    expect(screen.getByTestId('album-page')).toBeTruthy()
  })

  it.each([
    ['缺失 id', undefined],
    ['0', 0],
    ['负数', -1],
    ['小数', 1.5],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['超安全整数', Number.MAX_SAFE_INTEGER + 1],
    ['字符串 id', '123' as unknown as number],
  ])('旧缓存仅名称或非法来源 id（%s）降级为非交互文本且不生成链接', (_label, sourcePlaylistId) => {
    renderCoverWall({
      albums: [
        {
          id: 10,
          coverUrl: 'https://example.com/album-10.jpg',
          large: false,
          source: '旧缓存歌单',
          sourcePlaylistId,
        },
      ],
    })

    const label = screen.getByTestId('discover-source')
    expect(label.tagName).toBe('DIV')
    expect(label.textContent).toBe('来自「旧缓存歌单」')
    expect(screen.queryByRole('link')).toBeNull()
    expect(label.className).toContain('pointer-events-none')
    expect(label.className).not.toContain('pointer-events-auto')

    fireEvent.click(label)
    expect(screen.getByTestId('current-path').textContent).toBe('/discover')
  })

  it('无来源名或空白来源名不渲染链接或标注', () => {
    renderCoverWall({
      albums: [
        { id: 1, coverUrl: 'https://example.com/1.jpg', large: false },
        { id: 2, coverUrl: 'https://example.com/2.jpg', large: false, source: '   ', sourcePlaylistId: 123 },
      ],
    })

    expect(screen.queryByTestId('discover-source')).toBeNull()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('来源链接支持键盘聚焦，并包含 hover/focus/pointer-coarse 门控与单行截断类', () => {
    renderCoverWall({
      albums: [
        {
          id: 10,
          coverUrl: 'https://example.com/album-10.jpg',
          large: false,
          source: '一个非常非常非常非常非常非常长的歌单名称用于测试单行截断效果',
          sourcePlaylistId: 456,
        },
      ],
    })

    const link = screen.getByRole('link')
    link.focus()
    expect(document.activeElement).toBe(link)

    const classes = link.className.split(/\s+/)
    expect(classes).toContain('pointer-events-none')
    expect(classes).toContain('opacity-0')
    expect(classes).toContain('group-hover:opacity-100')
    expect(classes).toContain('group-hover:pointer-events-auto')
    expect(classes).toContain('focus:opacity-100')
    expect(classes).toContain('focus:pointer-events-auto')
    expect(classes).toContain('group-focus-within:opacity-100')
    expect(classes).toContain('group-focus-within:pointer-events-auto')
    expect(classes).toContain('pointer-coarse:opacity-100')
    expect(classes).toContain('pointer-coarse:pointer-events-auto')
    expect(classes).toContain('rounded-b-20')
    expect(classes).toContain('lg:rounded-b-24')
    expect(classes).toContain('bottom-0')
    expect(classes).toContain('inset-x-0')
    const clampedText = link.querySelector('span')
    expect(clampedText?.className).toContain('line-clamp-1')
  })

  it('playlists 分支保持原有导航与 prefetchPlaylist 行为且无来源标注', () => {
    const { container } = renderCoverWall({
      playlists: [
        {
          id: 200,
          coverUrl: 'https://example.com/playlist-200.jpg',
          large: true,
        },
      ],
    })

    expect(screen.queryByTestId('discover-source')).toBeNull()
    const img = container.querySelector('img')
    expect(img).toBeTruthy()
    const wrapper = img!.parentElement!

    fireEvent.mouseOver(wrapper)
    expect(prefetchPlaylistMock).toHaveBeenCalledWith({ id: 200 })

    fireEvent.click(wrapper)
    expect(screen.getByTestId('current-path').textContent).toBe('/playlist/200')
    expect(screen.getByTestId('playlist-page')).toBeTruthy()
  })
})
