import Icon from '../Icon'
import { IpcChannels } from '@/shared/IpcChannels'
import { css, cx } from '@emotion/css'
import { useEffect, useState } from 'react'
import { pinLyricsWindow } from '@/web/utils/ipcRender'
import { toast } from 'react-hot-toast'

const Controls = ({
  locked,
  onToggleLock,
}: {
  locked: boolean
  onToggleLock: () => void
}) => {
  const isMac = window.env?.isMac as boolean
  const [pin, setPin] = useState(false)

  const minimize = () => {
    window.ipcRenderer?.send(IpcChannels.LyricsWindowMinimize)
  }

  const close = () => {
    window.ipcRenderer?.send(IpcChannels.LyricsWindowClose)
  }

  const classNames = cx(
    'flex items-center app-region-no-drag  justify-center dark:text-white text-neutral hover:text-neutral-300 hover:bg-neutral-100/20 dark:hover:text-white dark:hover:bg-white/20 transition duration-400',
    'h-[28px] w-[48px]'
  )

  return (
    <div className='app-region-drag flex h-full w-full items-center justify-end rounded-lg bg-white  dark:bg-black'>
      {!isMac && (
        <button onClick={minimize} className={classNames}>
          <Icon className='h-3 w-3' name='windows-minimize' />
        </button>
      )}
      <button
        className={cx(classNames, pin && 'text-brand-500', !pin && 'text-neutral-300')}
        onClick={async () => {
          const pined = pinLyricsWindow()
          setPin((await pined).pin)
          if (pin) {
            toast.success('unpinned lyrics window')
          } else {
            toast.success('pinned lyrics window')
          }
        }}
      >
        <Icon name='pin' className='h-3 w-3' />
      </button>
      {/* 锁定：点击穿透，鼠标悬停顶部可临时唤出控制条解锁 */}
      <button
        data-testid='lyrics-lock'
        title={locked ? 'unlock' : 'lock'}
        className={cx(classNames, locked ? 'text-brand-500' : 'text-neutral-300')}
        onClick={onToggleLock}
      >
        <Icon name='lock' className='h-3 w-3' />
      </button>
      {!isMac && (
        <button
          onClick={close}
          className={cx(
            classNames,
            css`
              margin-right: 4px;
            `
          )}
        >
          <Icon className='h-3 w-3' name='windows-close' />
        </button>
      )}
    </div>
  )
}

const LyricsWindowTitleBar = () => {
  const [locked, setLocked] = useState(false)
  // 锁定且未悬停时窗口点击穿透；悬停顶部（forward 的 mousemove 检测）
  // 临时恢复鼠标事件并显示控制条，移出后重新穿透
  const [hoverReveal, setHoverReveal] = useState(false)

  const toggleLock = async () => {
    const next = !locked
    const result = await window.ipcRenderer?.invoke(IpcChannels.LockDesktopLyric, {
      locked: next,
    })
    setLocked(result?.locked ?? next)
    setHoverReveal(false)
  }

  useEffect(() => {
    if (!locked || hoverReveal) return
    // 锁定态：主进程 forward 的 mousemove 仍会到达渲染层
    const onMove = (e: MouseEvent) => {
      if (e.clientY <= 40) {
        window.ipcRenderer?.send(IpcChannels.SetLyricsMousePassThrough, { ignore: false })
        setHoverReveal(true)
      }
    }
    document.addEventListener('mousemove', onMove)
    return () => document.removeEventListener('mousemove', onMove)
  }, [locked, hoverReveal])

  const releaseHover = () => {
    if (!locked) return
    window.ipcRenderer?.send(IpcChannels.SetLyricsMousePassThrough, { ignore: true })
    setHoverReveal(false)
  }

  const hidden = locked && !hoverReveal

  return (
    <div
      className={cx(
        'app-region-drag fixed z-30 bg-transparent  dark:text-white/80',
        'transition-opacity duration-300',
        hidden && 'pointer-events-none opacity-0'
      )}
      onMouseLeave={releaseHover}
    >
      <div className='flex h-9 w-screen items-center justify-between'>
        <Controls locked={locked} onToggleLock={toggleLock} />
      </div>
    </div>
  )
}

export default LyricsWindowTitleBar
