import { BrowserWindow, ipcMain, app, screen, BrowserWindowConstructorOptions, App } from 'electron'
import { join } from 'path'
import store from './store'
import { IpcChannels, IpcChannelsParams } from '@/shared/IpcChannels'
import { handleLyricsWinClose } from './ipcMain'
import { appName } from './env'
import windowStateKeeper from 'electron-window-state'

const on = <T extends keyof IpcChannelsParams>(
  channel: T,
  listener: (event: Electron.IpcMainEvent, params: IpcChannelsParams[T]) => void
) => {
  ipcMain.on(channel, listener)
}

const handle = <T extends keyof IpcChannelsParams>(
  channel: T,
  listener: (event: Electron.IpcMainInvokeEvent, params: IpcChannelsParams[T]) => void
) => {
  return ipcMain.handle(channel, listener)
}

export class LyricsWindow {
  win: BrowserWindow | null = null

  constructor(pWin: BrowserWindow) {
    this.createWindow(pWin)
    this.handlePinDesktopLyrics(this.win as BrowserWindow)
    this.registerIPCListeners(pWin)
  }

  createWindow(pWin: BrowserWindow) {
    let lyricsWindowStateKeeper = windowStateKeeper({
      defaultWidth: 300,
      defaultHeight: 600,
      path: `${app.getPath('userData')}/WindowsState`,
      file: 'lyricsWindowStateKeeper.json',
    })
    // 多显示器保护：记忆位置必须落在某块屏幕的工作区内，否则交给系统
    // 默认摆放（显示器断开/分辨率变化后窗口不再开到屏幕外）
    const savedX = lyricsWindowStateKeeper.x ?? (store.get('lyricsWindow.x') as number | undefined)
    const savedY = lyricsWindowStateKeeper.y ?? (store.get('lyricsWindow.y') as number | undefined)
    const positionOnScreen = (x?: number, y?: number): boolean => {
      if (typeof x !== 'number' || typeof y !== 'number') return false
      return screen.getAllDisplays().some(display => {
        const area = display.workArea
        return x >= area.x - 8 && y >= area.y - 8 && x < area.x + area.width && y < area.y + area.height
      })
    }
    const restorePosition = positionOnScreen(savedX, savedY)
    const options: BrowserWindowConstructorOptions = {
      title: appName + 'Lyrics',
      webPreferences: {
        preload: join(__dirname, 'rendererPreload.js'),
        sandbox: false,
      },
      width: lyricsWindowStateKeeper.width || store.get('lyricsWindow.width'),
      height: lyricsWindowStateKeeper.height || store.get('lyricsWindow.height'),
      x: restorePosition ? savedX : undefined,
      y: restorePosition ? savedY : undefined,
      minWidth: 300,
      maxWidth: 300,
      minHeight: 640,
      maxHeight: 640,
      titleBarStyle: 'hidden',
      trafficLightPosition: { x: 12, y: 6 },
      fullscreenable: false,
      resizable: false,
      minimizable: true,
      frame: false,
      transparent: true,
      backgroundColor: 'rgba(0, 0, 0, 0)',
    }
    this.win = new BrowserWindow(options)
    lyricsWindowStateKeeper.manage(this.win)
    this.win.webContents.setAudioMuted(true)
    // Web server, load the web server to the electron
    // const url = `http://localhost:${process.env.ELECTRON_WEB_SERVER_PORT}`
    const url = `http://localhost:${process.env.ELECTRON_WEB_SERVER_PORT}/#/desktoplyrics`
    this.win.loadURL(url)

    this.win.once('ready-to-show', () => {
      this.win && this.win.show()
    })

    // Save window position
    const saveBounds = () => {
      const bounds = this.win?.getBounds()
      if (bounds) {
        store.set('lyricsWindow', bounds)
      }
    }
    this.win.on('moved', saveBounds)
  }

  registerIPCListeners(pWin: BrowserWindow) {
    // 在窗口关闭时解除 'PinDesktopLyric' 事件的监听
    this.win?.on('closed', () => {
      ipcMain.removeHandler(IpcChannels.PinDesktopLyric)
      ipcMain.removeHandler(IpcChannels.LockDesktopLyric)
      ipcMain.removeHandler(IpcChannels.LyricsWindowClose)
      ipcMain.removeHandler(IpcChannels.LyricsWindowMinimize)
      ipcMain.removeListener(IpcChannels.SetLyricsMousePassThrough, this.handleMousePassThrough)
      this.win && this.win.close()
    })

    this.win?.on('close', () => {
      pWin.webContents.send(IpcChannels.SetDesktopLyric)
      handleLyricsWinClose()
    })

    on(IpcChannels.LyricsWindowMinimize, () => {
      this.win?.minimize()
    })
    on(IpcChannels.LyricsWindowClose, () => {
      pWin.webContents.send(IpcChannels.SetDesktopLyric)
      this.win?.close()
      // If you only close the window without setting this window to null, when you reopen it, you will find it unclosable.
      this.win = null
    })
  }

  handlePinDesktopLyrics(win: BrowserWindow) {
    // PinDesktopLyric
    handle(IpcChannels.PinDesktopLyric, () => {
      if (win && !win.isDestroyed()) {
        win.setMovable(!win.movable)
        // pined and set to the top
        win.setAlwaysOnTop(true)
        if (win.movable) {
          win.setAlwaysOnTop(false)
        }

        return !win.movable
      } else {
        return false
      }
    })

    // ── 锁定（点击穿透）─────────────────────────────────────────────
    // 锁定后窗口忽略鼠标事件（forward: 保留 mousemove 供渲染层检测悬停），
    // 悬停顶部时渲染层经 SetLyricsMousePassThrough 临时恢复交互以显示解锁按钮
    handle(IpcChannels.LockDesktopLyric, (e, { locked: next }) => {
      this.locked = next
      if (win && !win.isDestroyed()) {
        win.setIgnoreMouseEvents(this.locked, { forward: true })
      }
      return { locked: this.locked }
    })
    on(IpcChannels.SetLyricsMousePassThrough, this.handleMousePassThrough)
  }

  private locked = false
  private handleMousePassThrough = (
    _e: Electron.IpcMainEvent,
    { ignore }: { ignore: boolean }
  ) => {
    if (this.locked && this.win && !this.win.isDestroyed()) {
      this.win.setIgnoreMouseEvents(ignore, { forward: true })
    }
  }
}
