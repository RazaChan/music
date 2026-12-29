import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import player from '@/web/states/player'
import Info from '@/web/components/NowPlaying/Info'

vi.mock('@/web/states/player', async () => {
  const { proxy } = await import('valtio')
  return { default: proxy({ track: null, audioQuality: null }) }
})
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      ({
        'common.cached': '缓存',
        'downloads.downloaded-section': '已下载',
        'common.alternative-source': '替代音源',
      })[key] ?? key,
  }),
}))
vi.mock('@/web/components/ArtistsInLine', () => ({ default: () => null }))
vi.mock('@/web/components/NowPlaying/Progress', () => ({ default: () => null }))

afterEach(cleanup)

it.each([
  ['exhigh', 128000, '128kbps · 缓存'],
  ['exhigh', 320000, '320K · 320kbps · 缓存'],
  ['lossless', 850000, '无损 · 850kbps · 缓存'],
])('缓存徽标如实显示 %s / %i', (level, br, expected) => {
  player.audioQuality = { level, br, source: 'netease', fromCache: true }
  render(<MemoryRouter><Info /></MemoryRouter>)
  expect(screen.getByTestId('now-playing-quality').textContent).toBe(expected)
})

it('已下载曲目显示已下载标记', () => {
  player.audioQuality = {
    level: 'exhigh',
    br: 320000,
    source: 'netease',
    fromCache: false,
    fromDownloaded: true,
  }
  render(<MemoryRouter><Info /></MemoryRouter>)
  expect(screen.getByTestId('now-playing-quality').textContent).toBe('320K · 320kbps · 已下载')
})

it('无档位的已下载曲目不误报为替代音源', () => {
  player.audioQuality = {
    level: null,
    br: null,
    source: null,
    fromCache: false,
    fromDownloaded: true,
  }
  render(<MemoryRouter><Info /></MemoryRouter>)
  expect(screen.getByTestId('now-playing-quality').textContent).toBe('已下载')
})
