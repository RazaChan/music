/**
 * 离线音源查询回归 —— 候选包 §4.3 断网重播抓到：
 * fetchAudioSourceWithReactQuery 默认 networkMode:'online' + staleTime:0，
 * 浏览器 offline 时 React Query 直接 paused，连本地 127.0.0.1 的缓存路由都不请求，
 * 导致已缓存曲目在断网时永久卡在 Loading。
 */
import { onlineManager } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetchAudioSource: vi.fn(async () => ({
    code: 200,
    data: [{ id: 1, url: 'http://127.0.0.1:42710/r3playx/audio/1-320000.mp3', level: 'exhigh', br: 320000 }],
  })),
  fetchTracks: vi.fn(),
}))

vi.mock('@/web/api/track', () => ({
  fetchAudioSource: mocks.fetchAudioSource,
  fetchTracks: mocks.fetchTracks,
}))
vi.mock('@/web/states/settings', () => ({
  default: { qqCookie: '', miguCookie: '', jooxCookie: '' },
}))

import reactQueryClient from '@/web/utils/reactQueryClient'
import { fetchAudioSourceWithReactQuery } from '@/web/api/hooks/useTracks'

afterEach(() => {
  onlineManager.setOnline(true)
  reactQueryClient.clear()
  vi.clearAllMocks()
})

describe('离线状态下的音源查询', () => {
  it('浏览器离线时仍立即执行查询（桌面端可命中本地 Fastify 音频缓存）', async () => {
    onlineManager.setOnline(false)
    const result = await Promise.race([
      fetchAudioSourceWithReactQuery({ id: 1, level: 'exhigh' }),
      new Promise(resolve => setTimeout(() => resolve('STILL_PAUSED'), 200)),
    ])
    expect(result).not.toBe('STILL_PAUSED')
    expect(mocks.fetchAudioSource).toHaveBeenCalledTimes(1)
    expect((result as { data: Array<{ url: string }> }).data[0].url).toContain('r3playx')
  })
})
