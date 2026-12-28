/**
 * request.ts 响应拦截器测试 —— 上游 301 自愈接线
 *
 * 上游 @neteasecloudmusicapienhanced/api 未登录时抛出 HTTP 301，
 * body 为 { code: 301, msg: null } 或 { code: 301, msg: '未登录' }（没有 message 字段），
 * 桌面与 server 路由均原样转发 error.body（见 backlog §2）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  teardown: vi.fn(() => Promise.resolve()),
  errorInterceptor: undefined as ((err: unknown) => Promise<never>) | undefined,
  request: vi.fn(),
}))

vi.mock('axios', () => ({
  default: {
    create: () => ({
      interceptors: {
        request: { use: vi.fn() },
        response: {
          use: (_ok: unknown, bad: (err: unknown) => Promise<never>) => {
            mocks.errorInterceptor = bad
          },
        },
      },
      request: mocks.request,
    }),
  },
}))
vi.mock('@/web/utils/session', () => ({ teardownLocalSession: mocks.teardown }))
vi.mock('@/web/utils/perf', () => ({ perfMarkOnce: vi.fn() }))

import '@/web/utils/request'

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('request.ts 301 未登录拦截', () => {
  it.each([
    ['msg 为 null（无 cookie 访问 /user/account 的真实形状）', { code: 301, msg: null }],
    ['msg 为「未登录」', { code: 301, msg: '未登录' }],
    ['message 为「未登录」（兼容旧形状）', { code: 301, message: '未登录' }],
  ])('HTTP 301 + %s → 延迟触发本地会话清理并继续抛错', async (_label, data) => {
    const err = { response: { status: 301, data } }
    await expect(mocks.errorInterceptor!(err)).rejects.toBe(err)
    await vi.waitFor(() => expect(mocks.teardown).toHaveBeenCalledTimes(1))
  })

  it('HTTP 200 但 body code=301 同样触发清理', async () => {
    const err = { response: { status: 200, data: { code: 301, msg: '未登录' } } }
    await expect(mocks.errorInterceptor!(err)).rejects.toBe(err)
    await vi.waitFor(() => expect(mocks.teardown).toHaveBeenCalledTimes(1))
  })

  it('非 301 错误（500 / 网络错误）不触发会话清理', async () => {
    await expect(
      mocks.errorInterceptor!({ response: { status: 500, data: { code: 500, message: 'boom' } } })
    ).rejects.toBeDefined()
    await expect(mocks.errorInterceptor!({ message: 'Network Error' })).rejects.toBeDefined()
    await new Promise(r => setTimeout(r, 20))
    expect(mocks.teardown).not.toHaveBeenCalled()
  })
})
