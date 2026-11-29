/**
 * states/network.ts 在线状态测试
 */
import { describe, expect, it } from 'vitest'
import { networkStatus } from '@/web/states/network'

describe('networkStatus', () => {
  it('初始值取 navigator.onLine（jsdom 默认为 true）', () => {
    expect(networkStatus.online).toBe(true)
  })

  it('offline / online 事件驱动状态切换', () => {
    window.dispatchEvent(new Event('offline'))
    expect(networkStatus.online).toBe(false)
    window.dispatchEvent(new Event('online'))
    expect(networkStatus.online).toBe(true)
  })
})
