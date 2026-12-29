import { AppleMusicAlbum, AppleMusicArtist } from './AppleMusic'
import { CacheAPIs } from './CacheAPIs'
import { RepeatMode } from './playerDataTypes'

export interface LyricOffsetSync {
  trackID: number
  offsetMs: number
}

export const enum IpcChannels {
  ClearAPICache = 'ClearAPICache',
  Minimize = 'Minimize',
  LyricsWindowMinimize = 'LyricsWindowMinimize',
  MaximizeOrUnmaximize = 'MaximizeOrUnmaximize',
  MinimizeOrUnminimize = 'MinimizeOrUnminimize',
  Close = 'Close',
  Hide = 'Hide',
  LyricsWindowClose = 'LyricsWindowClose',
  IsMaximized = 'IsMaximized',
  FullscreenStateChange = 'FullscreenStateChange',
  GetApiCache = 'GetApiCache',
  DevDbExportJson = 'DevDbExportJson',
  CacheCoverColor = 'CacheCoverColor',
  SetTrayTooltip = 'SetTrayTooltip',
  SetDesktopLyric = 'SetDesktopLyric',
  CheckUpdate = 'CheckUpdate',
  PinDesktopLyric = 'PinDesktopLyric',
  LockDesktopLyric = 'LockDesktopLyric',
  SetLyricsMousePassThrough = 'SetLyricsMousePassThrough',
  // 准备三个播放相关channel, 为 mpris 预留接口
  Play = 'Play',
  Pause = 'Pause',
  PlayOrPause = 'PlayOrPause',
  SyncProgress = 'SyncProgress',
  SyncLyricOffset = 'SyncLyricOffset',
  Next = 'Next',
  Previous = 'Previous',
  Like = 'Like',
  Repeat = 'Repeat',
  VolumeUp = 'VolumeUp',
  VolumeDown = 'VolumeDown',
  SyncSettings = 'SyncSettings',
  SyncTheme = 'SyncTheme',
  SyncAccentColor = 'SyncAccentColor',
  GetAudioCacheSize = 'GetAudioCacheSize',
  ClearAudioCache = 'ClearAudioCache',
  GetAudioCacheLimit = 'GetAudioCacheLimit',
  SetAudioCacheLimit = 'SetAudioCacheLimit',
  DownloadAudioToDisk = 'DownloadAudioToDisk',
  PrepareDownloadedAudio = 'PrepareDownloadedAudio',
  CancelAudioDownload = 'CancelAudioDownload',
  AudioDownloadProgress = 'AudioDownloadProgress',
  ShowItemInFolder = 'ShowItemInFolder',
  OpenDownloadsFolder = 'OpenDownloadsFolder',
  GetDownloadsDirectory = 'GetDownloadsDirectory',
  SelectDownloadsDirectory = 'SelectDownloadsDirectory',
  ResetDownloadsDirectory = 'ResetDownloadsDirectory',
  ResetWindowSize = 'ResetWindowSize',
  GetAlbumFromAppleMusic = 'GetAlbumFromAppleMusic',
  GetArtistFromAppleMusic = 'GetArtistFromAppleMusic',
  Logout = 'Logout',
  GetPlatform = 'GetPlatform',
  BindKeyboardShortcuts = 'BindKeyboardShortcuts',
  setInAppShortcutsEnabled = 'setInAppShortcutsEnabled',
}

// ipcMain.on params
export interface IpcChannelsParams {
  [IpcChannels.ClearAPICache]: void
  [IpcChannels.Minimize]: void
  [IpcChannels.LyricsWindowMinimize]: void
  [IpcChannels.MaximizeOrUnmaximize]: void
  [IpcChannels.MinimizeOrUnminimize]: void
  [IpcChannels.Close]: void
  [IpcChannels.Hide]: void
  [IpcChannels.LyricsWindowClose]: void
  [IpcChannels.IsMaximized]: void
  [IpcChannels.FullscreenStateChange]: void
  [IpcChannels.CheckUpdate]: void
  [IpcChannels.PinDesktopLyric]: void
  [IpcChannels.LockDesktopLyric]: {
    locked: boolean
  }
  [IpcChannels.SetLyricsMousePassThrough]: {
    ignore: boolean
  }
  [IpcChannels.SyncProgress]: {
    progress: number
  }
  [IpcChannels.SyncLyricOffset]: LyricOffsetSync
  [IpcChannels.SetDesktopLyric]: {
    componentString: string
  }
  [IpcChannels.GetApiCache]: {
    api: CacheAPIs
    query?: any
  }
  [IpcChannels.DevDbExportJson]: void
  [IpcChannels.CacheCoverColor]: {
    id: number
    color: string
  }
  [IpcChannels.SetTrayTooltip]: {
    text: string
    coverImg: string
  }
  [IpcChannels.Play]: {
    trackID?: number
  }
  [IpcChannels.Pause]: void
  [IpcChannels.PlayOrPause]: void
  [IpcChannels.Next]: void
  [IpcChannels.Previous]: void
  [IpcChannels.Like]: {
    isLiked: boolean
  }
  [IpcChannels.Repeat]: {
    mode: RepeatMode
  }
  [IpcChannels.VolumeUp]: void
  [IpcChannels.VolumeDown]: void
  [IpcChannels.SyncSettings]: any
  [IpcChannels.SyncAccentColor]: {
    color: string
  }
  [IpcChannels.SyncTheme]: {
    theme: string
  }
  [IpcChannels.GetAudioCacheSize]: void
  [IpcChannels.ClearAudioCache]: void
  [IpcChannels.GetAudioCacheLimit]: void
  [IpcChannels.SetAudioCacheLimit]: {
    limitMB: number | null
  }
  [IpcChannels.DownloadAudioToDisk]: {
    id: number
    url: string
    filename: string
  }
  [IpcChannels.PrepareDownloadedAudio]: {
    id: number
    savedPath: string
  }
  [IpcChannels.CancelAudioDownload]: {
    id: number
  }
  [IpcChannels.AudioDownloadProgress]: {
    id: number
    loaded: number
    total: number
  }
  [IpcChannels.ShowItemInFolder]: {
    path: string
  }
  [IpcChannels.OpenDownloadsFolder]: void
  [IpcChannels.GetDownloadsDirectory]: void
  [IpcChannels.SelectDownloadsDirectory]: void
  [IpcChannels.ResetDownloadsDirectory]: void
  [IpcChannels.ResetWindowSize]: void
  [IpcChannels.GetAlbumFromAppleMusic]: {
    id: number
    name: string
    artist: string
  }
  [IpcChannels.GetArtistFromAppleMusic]: { id: number; name: string }
  [IpcChannels.Logout]: void
  [IpcChannels.GetPlatform]: void
  [IpcChannels.BindKeyboardShortcuts]: { shortcuts: KeyboardShortcutSettings }
  [IpcChannels.setInAppShortcutsEnabled]: { enabled: boolean }
}

// ipcRenderer.on params
export interface IpcChannelsReturns {
  [IpcChannels.ClearAPICache]: void
  [IpcChannels.Minimize]: void
  [IpcChannels.LyricsWindowMinimize]: void
  [IpcChannels.MaximizeOrUnmaximize]: void
  [IpcChannels.SetDesktopLyric]: boolean
  [IpcChannels.PinDesktopLyric]: boolean
  [IpcChannels.LockDesktopLyric]: {
    locked: boolean
  }
  [IpcChannels.SetLyricsMousePassThrough]: void
  [IpcChannels.MinimizeOrUnminimize]: void
  [IpcChannels.Close]: void
  [IpcChannels.Hide]: void
  [IpcChannels.IsMaximized]: boolean
  [IpcChannels.FullscreenStateChange]: boolean
  [IpcChannels.SyncProgress]: {
    progress: number
  }
  [IpcChannels.SyncLyricOffset]: LyricOffsetSync
  [IpcChannels.GetApiCache]: any
  [IpcChannels.DevDbExportJson]: void
  [IpcChannels.CacheCoverColor]: void
  [IpcChannels.SetTrayTooltip]: {
    text: string
    coverImg: string
  }
  [IpcChannels.Play]: {
    trackID: number
  }
  [IpcChannels.Pause]: void
  [IpcChannels.PlayOrPause]: void
  [IpcChannels.Next]: void
  [IpcChannels.Previous]: void

  [IpcChannels.Like]: void
  [IpcChannels.Repeat]: RepeatMode
  [IpcChannels.CheckUpdate]: void
  [IpcChannels.VolumeUp]: void
  [IpcChannels.VolumeDown]: void
  [IpcChannels.SyncSettings]: any
  [IpcChannels.SyncAccentColor]: {
    color: string
  }
  [IpcChannels.SyncTheme]: {
    theme: string
  }
  [IpcChannels.GetAudioCacheSize]: string
  [IpcChannels.ClearAudioCache]: void
  [IpcChannels.GetAudioCacheLimit]: number | null
  [IpcChannels.SetAudioCacheLimit]: {
    limitMB: number | null
    cacheSize: string
    pruneComplete: boolean
    failedCount: number
  }
  [IpcChannels.DownloadAudioToDisk]: {
    path: string
  }
  [IpcChannels.PrepareDownloadedAudio]:
    | { ok: true; extension: string }
    | { ok: false; reason: 'missing' | 'invalid' }
  [IpcChannels.CancelAudioDownload]: void
  [IpcChannels.AudioDownloadProgress]: {
    id: number
    loaded: number
    total: number
  }
  [IpcChannels.ShowItemInFolder]: void
  [IpcChannels.OpenDownloadsFolder]: void
  [IpcChannels.GetDownloadsDirectory]: string
  [IpcChannels.SelectDownloadsDirectory]: string | null
  [IpcChannels.ResetDownloadsDirectory]: void
  [IpcChannels.ResetWindowSize]: void
  [IpcChannels.GetAlbumFromAppleMusic]: AppleMusicAlbum | undefined
  [IpcChannels.GetArtistFromAppleMusic]: AppleMusicArtist | undefined
  [IpcChannels.Logout]: void
  [IpcChannels.GetPlatform]: 'win32' | 'darwin' | 'linux'
  [IpcChannels.BindKeyboardShortcuts]: void
  [IpcChannels.setInAppShortcutsEnabled]: void
}
