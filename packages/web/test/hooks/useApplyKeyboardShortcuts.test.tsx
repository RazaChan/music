/**
 * 全局快捷键与交互控件冲突回归 —— 候选包 §6.2 键盘走查抓到：
 *  1. 焦点在 Switch/Button 上按 Space 被全局 playPause preventDefault，Switch 无法键盘切换
 *  2. shortcuts 来自 Valtio useSnapshot（Proxy），console.log('matched', matched) 在生产 electron-log 下抛克隆异常
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { proxy } from 'valtio'

const mocks = vi.hoisted(() => ({
  playOrPause: vi.fn(),
  nextTrack: vi.fn(),
}))

vi.mock('@/web/hooks/useOSPlatform', () => ({ default: () => 'win32' }))
vi.mock('@/web/hooks/useKeyboardShortcuts', () => ({
  default: () =>
    proxy({
      playPause: [['Space'], null],
      next: [['ArrowRight'], null],
      previous: [['ArrowLeft'], null],
      volumeUp: [['ArrowUp'], null],
      volumeDown: [['ArrowDown'], null],
      favorite: [['KeyL'], null],
    }),
}))
vi.mock('@/web/states/player', async () => {
  const { proxy } = await import('valtio')
  return { default: proxy({ playOrPause: mocks.playOrPause, nextTrack: mocks.nextTrack, prevTrack: vi.fn(), volume: 0.5, track: null }) }
})
vi.mock('@/web/api/hooks/useUserLikedTracksIDs', () => ({
  useMutationLikeATrack: () => ({ mutateAsync: vi.fn() }),
}))

import useApplyKeyboardShortcuts from '@/web/hooks/useApplyKeyboardShortcuts'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Harness() {
  useApplyKeyboardShortcuts()
  return (
    <div>
      <button role='switch' aria-checked='false'>
        Toggle
      </button>
      <select aria-label='theme'>
        <option value='dark'>Dark</option>
      </select>
      <details>
        <summary>Lyric timing</summary>
        <div>Options</div>
      </details>
    </div>
  )
}

describe('useApplyKeyboardShortcuts', () => {
  it('焦点在 Switch/Button 上按 Space：不拦截默认行为、不触发全局播放', () => {
    render(<Harness />)
    const sw = screen.getByRole('switch')
    sw.focus()
    const ev = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true })
    sw.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(mocks.playOrPause).not.toHaveBeenCalled()
  })

  it('焦点在 Summary（如歌词校准菜单触发器）上按 Space：不拦截默认行为、不触发全局播放', () => {
    render(<Harness />)
    const summary = screen.getByText('Lyric timing')
    summary.focus()
    const ev = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true })
    summary.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(mocks.playOrPause).not.toHaveBeenCalled()
  })

  it('焦点在 Select 上按方向键：不触发全局切歌/调音量', () => {
    render(<Harness />)
    const select = screen.getByLabelText('theme')
    select.focus()
    const ev = new KeyboardEvent('keydown', { code: 'ArrowRight', key: 'ArrowRight', bubbles: true, cancelable: true })
    select.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
    expect(mocks.nextTrack).not.toHaveBeenCalled()
  })

  it('非交互区域按 Space：正常触发播放暂停，且 Valtio Proxy 不引发异常', () => {
    render(<Harness />)
    const ev = new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true, cancelable: true })
    document.body.dispatchEvent(ev)
    expect(mocks.playOrPause).toHaveBeenCalledTimes(1)
  })
})
