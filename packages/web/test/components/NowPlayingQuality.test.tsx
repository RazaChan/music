import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import player from '@/web/states/player'
import Info from '@/web/components/NowPlaying/Info'

vi.mock('@/web/states/player', async () => {
  const { proxy } = await import('valtio')
  return { default: proxy({ track: null, audioQuality: null }) }
})
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: () => '缓存' }) }))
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
