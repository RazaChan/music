/**
 * 会话清理组件回归 —— 候选包 301 验收抓到：
 * 仍挂载的 useQuery 在 cache.remove 后是否还残留旧账号数据
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import reactQueryClient from '@/web/utils/reactQueryClient'
import { teardownLocalSession } from '@/web/utils/session'

afterEach(cleanup)
beforeEach(() => {
  loggedIn = true
  reactQueryClient.getQueryCache().clear()
})

let loggedIn = true

function Probe() {
  const { data } = useQuery({
    queryKey: ['user', 'account'],
    queryFn: async () => (loggedIn ? { profile: { userId: 1 } } : { profile: null }),
  })
  return <div data-testid='uid'>{data?.profile?.userId ?? 'logged-out'}</div>
}

describe('teardownLocalSession 活跃查询清理', () => {
  it('挂载中的 useQuery 在会话清理后立即丢弃旧账号数据', async () => {
    render(
      <QueryClientProvider client={reactQueryClient}>
        <Probe />
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByTestId('uid').textContent).toBe('1'))

    loggedIn = false
    await act(async () => {
      await teardownLocalSession()
    })
    await waitFor(() => expect(screen.getByTestId('uid').textContent).toBe('logged-out'))

    expect(screen.getByTestId('uid').textContent).not.toBe('1')
  })
})
