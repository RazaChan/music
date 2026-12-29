import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IpcChannels } from '@/shared/IpcChannels'
import General from '@/web/pages/Settings/General'

const toastMock = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  })
)

const translations: Record<string, string> = {
  'settings.title-cache': '缓存',
  'settings.audio-cache': '音频缓存',
  'settings.audio-cache-limit': '音频缓存上限',
  'settings.audio-cache-limit-unlimited': '不限制',
  'settings.audio-cache-limit-updated': '音频缓存上限已更新',
  'settings.audio-cache-limit-partial': '缓存上限已保存，部分文件暂未清理',
  'settings.audio-cache-limit-update-failed': '更新音频缓存上限失败，请重试',
  'settings.api-cache': 'API 缓存',
  'settings.clear-cache': '清除',
  'settings.cache-cleared': '缓存已清除',
}

vi.mock('react-hot-toast', () => ({ default: toastMock }))
vi.mock('@/web/pages/Settings/DownloadDirectorySetting', () => ({ default: () => null }))
vi.mock('react-i18next', async importOriginal => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (strings: TemplateStringsArray | string) => {
        const key = Array.isArray(strings) ? strings.join('') : String(strings)
        return translations[key] ?? key
      },
    }),
  }
})

type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const originalIpcRendererDescriptor = Object.getOwnPropertyDescriptor(window, 'ipcRenderer')

function restoreIpcRenderer() {
  if (originalIpcRendererDescriptor) {
    Object.defineProperty(window, 'ipcRenderer', originalIpcRendererDescriptor)
  } else {
    delete window.ipcRenderer
  }
}

function mockIpcRenderer(invokeImpl: ReturnType<typeof vi.fn>) {
  Object.defineProperty(window, 'ipcRenderer', {
    configurable: true,
    writable: true,
    value: {
      invoke: invokeImpl,
      send: vi.fn(),
      sendSync: vi.fn(),
      on: vi.fn(),
    },
  })
}

function getLimitSelect(): HTMLSelectElement {
  const wrapper = screen.getByTestId('settings-audio-cache-limit')
  const select = wrapper.querySelector('select')
  if (!select) throw new Error('Expected <select> inside settings-audio-cache-limit')
  return select
}

beforeEach(() => {
  vi.clearAllMocks()
  restoreIpcRenderer()
})

afterEach(() => {
  cleanup()
  restoreIpcRenderer()
  vi.restoreAllMocks()
})

describe('Settings General Cache', () => {
  it('Web 端无 ipcRenderer 时不渲染缓存区块', () => {
    delete window.ipcRenderer
    render(<General />)
    expect(screen.queryByTestId('settings-cache')).toBeNull()
  })

  it('桌面端挂载并行拉取并回显缓存大小与上限（含 null 与预设值）', async () => {
    const invokeUnlimited = vi.fn(async (channel: IpcChannels) => {
      if (channel === IpcChannels.GetAudioCacheSize) return '128 MB'
      if (channel === IpcChannels.GetAudioCacheLimit) return null
      return undefined
    })
    mockIpcRenderer(invokeUnlimited)

    render(<General />)
    await waitFor(() => {
      expect(screen.getByText('音频缓存 · 128 MB')).toBeTruthy()
      expect(getLimitSelect().value).toBe('unlimited')
    })
    expect(invokeUnlimited).toHaveBeenCalledWith(IpcChannels.GetAudioCacheSize)
    expect(invokeUnlimited).toHaveBeenCalledWith(IpcChannels.GetAudioCacheLimit)

    cleanup()

    const invokePreset = vi.fn(async (channel: IpcChannels) => {
      if (channel === IpcChannels.GetAudioCacheSize) return '640 MB'
      if (channel === IpcChannels.GetAudioCacheLimit) return 2048
      return undefined
    })
    mockIpcRenderer(invokePreset)

    render(<General />)
    await waitFor(() => {
      expect(screen.getByText('音频缓存 · 640 MB')).toBeTruthy()
      expect(getLimitSelect().value).toBe('2048')
    })
  })

  it('切换上限返回 pruneComplete: true 时刷新大小并触发 toast.success', async () => {
    const invoke = vi.fn(async (channel: IpcChannels) => {
      if (channel === IpcChannels.GetAudioCacheSize) return '1.5 GB'
      if (channel === IpcChannels.GetAudioCacheLimit) return null
      if (channel === IpcChannels.SetAudioCacheLimit) {
        return {
          limitMB: 512,
          cacheSize: '420 MB',
          pruneComplete: true,
          failedCount: 0,
        }
      }
      return undefined
    })
    mockIpcRenderer(invoke)

    render(<General />)
    await waitFor(() => {
      expect(screen.getByText('音频缓存 · 1.5 GB')).toBeTruthy()
      expect(getLimitSelect().value).toBe('unlimited')
    })

    fireEvent.change(getLimitSelect(), { target: { value: '512' } })

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(IpcChannels.SetAudioCacheLimit, { limitMB: 512 })
      expect(getLimitSelect().value).toBe('512')
      expect(screen.getByText('音频缓存 · 420 MB')).toBeTruthy()
      expect(toastMock.success).toHaveBeenCalledWith('音频缓存上限已更新')
    })
    expect(toastMock).not.toHaveBeenCalled()
    expect(toastMock.error).not.toHaveBeenCalled()
  })

  it('切换上限返回 pruneComplete: false 时保留新选中值、更新大小并触发非错误提示', async () => {
    const invoke = vi.fn(async (channel: IpcChannels) => {
      if (channel === IpcChannels.GetAudioCacheSize) return '1.1 GB'
      if (channel === IpcChannels.GetAudioCacheLimit) return 2048
      if (channel === IpcChannels.SetAudioCacheLimit) {
        return {
          limitMB: 512,
          cacheSize: '610 MB',
          pruneComplete: false,
          failedCount: 1,
        }
      }
      return undefined
    })
    mockIpcRenderer(invoke)

    render(<General />)
    await waitFor(() => {
      expect(getLimitSelect().value).toBe('2048')
      expect(screen.getByText('音频缓存 · 1.1 GB')).toBeTruthy()
    })

    fireEvent.change(getLimitSelect(), { target: { value: '512' } })

    await waitFor(() => {
      expect(getLimitSelect().value).toBe('512')
      expect(screen.getByText('音频缓存 · 610 MB')).toBeTruthy()
      expect(toastMock).toHaveBeenCalledWith('缓存上限已保存，部分文件暂未清理')
    })
    expect(toastMock.success).not.toHaveBeenCalled()
    expect(toastMock.error).not.toHaveBeenCalled()
  })

  it('IPC 抛错时保持原选中值并触发 toast.error', async () => {
    const invoke = vi.fn(async (channel: IpcChannels) => {
      if (channel === IpcChannels.GetAudioCacheSize) return '900 MB'
      if (channel === IpcChannels.GetAudioCacheLimit) return 2048
      if (channel === IpcChannels.SetAudioCacheLimit) {
        throw new Error('disk write failed')
      }
      return undefined
    })
    mockIpcRenderer(invoke)

    render(<General />)
    await waitFor(() => {
      expect(getLimitSelect().value).toBe('2048')
      expect(screen.getByText('音频缓存 · 900 MB')).toBeTruthy()
    })

    fireEvent.change(getLimitSelect(), { target: { value: '512' } })

    await waitFor(() => {
      expect(toastMock.error).toHaveBeenCalledWith('更新音频缓存上限失败，请重试')
    })
    expect(getLimitSelect().value).toBe('2048')
    expect(screen.getByText('音频缓存 · 900 MB')).toBeTruthy()
  })

  it('快速连续切换响应乱序返回时，晚到的旧响应不会覆盖新选中值与缓存大小', async () => {
    const first = createDeferred<{
      limitMB: number | null
      cacheSize: string
      pruneComplete: boolean
      failedCount: number
    }>()
    const second = createDeferred<{
      limitMB: number | null
      cacheSize: string
      pruneComplete: boolean
      failedCount: number
    }>()
    let setCalls = 0

    const invoke = vi.fn((channel: IpcChannels) => {
      if (channel === IpcChannels.GetAudioCacheSize) return Promise.resolve('1.2 GB')
      if (channel === IpcChannels.GetAudioCacheLimit) return Promise.resolve(2048)
      if (channel === IpcChannels.SetAudioCacheLimit) {
        setCalls += 1
        return setCalls === 1 ? first.promise : second.promise
      }
      return Promise.resolve(undefined)
    })
    mockIpcRenderer(invoke)

    render(<General />)
    await waitFor(() => {
      expect(getLimitSelect().value).toBe('2048')
      expect(screen.getByText('音频缓存 · 1.2 GB')).toBeTruthy()
    })

    fireEvent.change(getLimitSelect(), { target: { value: '512' } })
    fireEvent.change(getLimitSelect(), { target: { value: '8192' } })

    expect(invoke).toHaveBeenCalledWith(IpcChannels.SetAudioCacheLimit, { limitMB: 512 })
    expect(invoke).toHaveBeenCalledWith(IpcChannels.SetAudioCacheLimit, { limitMB: 8192 })

    second.resolve({
      limitMB: 8192,
      cacheSize: '1.2 GB',
      pruneComplete: true,
      failedCount: 0,
    })

    await waitFor(() => {
      expect(getLimitSelect().value).toBe('8192')
      expect(screen.getByText('音频缓存 · 1.2 GB')).toBeTruthy()
      expect(toastMock.success).toHaveBeenCalledTimes(1)
    })

    first.resolve({
      limitMB: 512,
      cacheSize: '400 MB',
      pruneComplete: true,
      failedCount: 0,
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(getLimitSelect().value).toBe('8192')
    expect(screen.getByText('音频缓存 · 1.2 GB')).toBeTruthy()
    expect(toastMock.success).toHaveBeenCalledTimes(1)
    expect(toastMock).not.toHaveBeenCalled()
    expect(toastMock.error).not.toHaveBeenCalled()
  })
})
