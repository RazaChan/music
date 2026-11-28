/**
 * macOS Touch Bar（播放控制条）。
 *
 * 历史问题（2026-11-28 修复）：createTouchBar 的返回值从未被
 * win.setTouchBar() 使用，且按钮发送的是小写字符串频道（'play'/'next'…），
 * 渲染层监听的是 IpcChannels 枚举 —— 整条链是死的。现在：
 *  - 只保留有真实渲染层监听者的播放控制（上一首/播放暂停/下一首/喜欢）
 *  - 频道一律用 IpcChannels 枚举
 *  - 导航类按钮（routerGo/search）无渲染层监听者，移除
 *
 * 注意：仅 macOS 可见，Windows 开发机无法验证 —— 改动需 mac 人工确认。
 */
import { BrowserWindow, TouchBar, nativeImage } from 'electron'
import { IpcChannels } from '@/shared/IpcChannels'
import path from 'path'

const { TouchBarButton, TouchBarSpacer } = TouchBar

const iconDirRoot =
  process.env.NODE_ENV === 'development'
    ? path.join(process.cwd(), './assets/icons/tray')
    : path.join(__dirname, './assets/icons/tray')

function createNativeImage(filename: string) {
  return nativeImage.createFromPath(path.join(iconDirRoot, filename))
}

export function createTouchBar(window: BrowserWindow): Electron.TouchBar {
  const renderer = window.webContents

  // Icon follow touchbar design guideline.
  // See: https://developer.apple.com/design/human-interface-guidelines/macos/touch-bar/touch-bar-icons-and-images/
  const previousTrackButton = new TouchBarButton({
    click: () => renderer.send(IpcChannels.Previous),
    icon: createNativeImage('backward.png'),
  })

  const playPauseButton = new TouchBarButton({
    click: () => renderer.send(IpcChannels.PlayOrPause),
    icon: createNativeImage('play.png'),
  })

  const nextTrackButton = new TouchBarButton({
    click: () => renderer.send(IpcChannels.Next),
    icon: createNativeImage('forward.png'),
  })

  const likeButton = new TouchBarButton({
    click: () => renderer.send(IpcChannels.Like),
    icon: createNativeImage('like.png'),
  })

  return new TouchBar({
    items: [
      new TouchBarSpacer({ size: 'flexible' }),
      previousTrackButton,
      playPauseButton,
      nextTrackButton,
      likeButton,
      new TouchBarSpacer({ size: 'flexible' }),
    ],
  })
}
