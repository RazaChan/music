import { SupportedLanguage } from '@/web/i18n/i18n'
import persistedUiStates from '@/web/states/persistedUiStates'
import settings from '@/web/states/settings'
import { useTranslation } from 'react-i18next'
import { useSnapshot } from 'valtio'
import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { IpcChannels } from '@/shared/IpcChannels'
import { BlockTitle, Button, OptionText, Select, Option, Switch } from './Controls'
import DownloadDirectorySetting from './DownloadDirectorySetting'

function General() {
  return (
    <div>
      <Language />
      <AppleMusic />
      <NeteaseMusic />
      <Download />
      <CloseWindow />
      <Cache />
    </div>
  )
}

function Language() {
  const { t } = useTranslation()
  const supportedLanguages: { name: string; value: SupportedLanguage }[] = [
    { name: 'English', value: 'en-US' },
    { name: '简体中文', value: 'zh-CN' },
  ]
  const { language } = useSnapshot(settings)
  const setLanguage = (language: SupportedLanguage) => {
    settings.language = language
  }

  return (
    <div className='mb-12'>
      <BlockTitle>{t`settings.title-language`}</BlockTitle>
      <Option>
        <OptionText>{t`settings.general-choose-language`}</OptionText>
        <Select options={supportedLanguages} value={language} onChange={setLanguage} />
      </Option>
    </div>
  )
}

function AppleMusic() {
  const { t } = useTranslation()

  const { playAnimatedArtworkFromApple, priorityDisplayOfAlbumArtistDescriptionFromAppleMusic } =
    useSnapshot(settings)

  return (
    <div className='mt-7 mb-12'>
      <BlockTitle>Apple Music</BlockTitle>
      <Option>
        <OptionText>{t`settings.play-animated-artwork-from-apple-music`}</OptionText>
        <Switch
          enabled={playAnimatedArtworkFromApple}
          onChange={v => (settings.playAnimatedArtworkFromApple = v)}
        />
      </Option>
      <Option>
        <OptionText>{t`settings.priority-display-description-from-apple-music`}</OptionText>
        <Switch
          enabled={priorityDisplayOfAlbumArtistDescriptionFromAppleMusic}
          onChange={v => (settings.priorityDisplayOfAlbumArtistDescriptionFromAppleMusic = v)}
        />
      </Option>
    </div>
  )
}

function NeteaseMusic() {
  const { t } = useTranslation()

  const { displayPlaylistsFromNeteaseMusic } = useSnapshot(settings)
  return (
    <div className='mt-7 mb-12'>
      <BlockTitle>{t`settings.title-netease-music`}</BlockTitle>
      <Option>
        <OptionText>{t`settings.display-playlists-from-netease-music`}</OptionText>
        <Switch
          enabled={displayPlaylistsFromNeteaseMusic}
          onChange={v => {
            settings.displayPlaylistsFromNeteaseMusic = v
            if (persistedUiStates.librarySelectedTab === 'playlists') {
              persistedUiStates.librarySelectedTab = 'albums'
            }
          }}
        />
      </Option>
    </div>
  )
}

function Download() {
  const { t } = useTranslation()

  const { showDownloadActions } = useSnapshot(settings)
  return (
    <div className='mt-7 mb-12'>
      <BlockTitle>{t`settings.title-download`}</BlockTitle>
      <Option>
        <OptionText>{t`settings.show-download-actions`}</OptionText>
        <Switch
          enabled={showDownloadActions}
          onChange={v => (settings.showDownloadActions = v)}
        />
      </Option>
      {window.ipcRenderer && <DownloadDirectorySetting />}
    </div>
  )
}

function CloseWindow() {
  const { t } = useTranslation()

  const { closeWindowInMinimize } = useSnapshot(settings)
  return (
    <div className='mt-7 mb-12'>
      <BlockTitle>{t`settings.minimize-window`}</BlockTitle>
      <Option>
        <OptionText>{t`settings.minimize-window-to-tray-when-close`}</OptionText>
        <Switch
          enabled={closeWindowInMinimize}
          onChange={v => (settings.closeWindowInMinimize = v)}
        />
      </Option>
    </div>
  )
}

const AUDIO_CACHE_LIMIT_PRESETS_MB = [512, 1024, 2048, 4096, 8192] as const
const AUDIO_CACHE_LIMIT_UNLIMITED = 'unlimited'

function limitMBToValue(limitMB: unknown): string {
  if (
    typeof limitMB === 'number' &&
    Number.isInteger(limitMB) &&
    (AUDIO_CACHE_LIMIT_PRESETS_MB as readonly number[]).includes(limitMB)
  ) {
    return String(limitMB)
  }
  return AUDIO_CACHE_LIMIT_UNLIMITED
}

function limitValueToMB(value: string): number | null {
  if (value === AUDIO_CACHE_LIMIT_UNLIMITED) return null
  const parsed = Number(value)
  if (
    Number.isInteger(parsed) &&
    (AUDIO_CACHE_LIMIT_PRESETS_MB as readonly number[]).includes(parsed)
  ) {
    return parsed
  }
  return null
}

/**
 * 缓存管理（仅桌面端：音频缓存只存在于 Electron 的本地服务里）。
 */
function Cache() {
  const { t } = useTranslation()
  const isElectron = !!window.ipcRenderer
  const [audioCacheSize, setAudioCacheSize] = useState('')
  const [audioCacheLimit, setAudioCacheLimit] = useState<string>(AUDIO_CACHE_LIMIT_UNLIMITED)
  const mountedRef = useRef(true)
  const requestSeqRef = useRef(0)
  const cacheSizeSeqRef = useRef(0)

  const limitOptions: { name: string; value: string }[] = [
    { name: t('settings.audio-cache-limit-unlimited'), value: AUDIO_CACHE_LIMIT_UNLIMITED },
    ...AUDIO_CACHE_LIMIT_PRESETS_MB.map(mb => ({ name: `${mb} MB`, value: String(mb) })),
  ]

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refreshAudioCacheSize = useCallback(async () => {
    const sizeSeq = ++cacheSizeSeqRef.current
    try {
      const size = await window.ipcRenderer?.invoke(IpcChannels.GetAudioCacheSize)
      if (mountedRef.current && sizeSeq === cacheSizeSeqRef.current && typeof size === 'string') {
        setAudioCacheSize(size)
      }
    } catch {
      // 刷新失败时保留当前显示值
    }
  }, [])

  const syncAudioCacheState = useCallback(
    async (
      expectedLimitSeq: number,
      expectedSizeSeq: number,
      isActive: () => boolean = () => true
    ) => {
      const ipcRenderer = window.ipcRenderer
      if (!ipcRenderer) return
      const [sizeResult, limitResult] = await Promise.allSettled([
        ipcRenderer.invoke(IpcChannels.GetAudioCacheSize),
        ipcRenderer.invoke(IpcChannels.GetAudioCacheLimit),
      ])
      if (!mountedRef.current || !isActive()) return
      if (
        sizeResult.status === 'fulfilled' &&
        cacheSizeSeqRef.current === expectedSizeSeq &&
        typeof sizeResult.value === 'string'
      ) {
        setAudioCacheSize(sizeResult.value)
      }
      if (limitResult.status === 'fulfilled' && requestSeqRef.current === expectedLimitSeq) {
        setAudioCacheLimit(limitMBToValue(limitResult.value))
      }
    },
    []
  )

  useEffect(() => {
    if (!isElectron || !window.ipcRenderer) return
    let cancelled = false
    const initLimitSeq = requestSeqRef.current
    const initSizeSeq = cacheSizeSeqRef.current

    void syncAudioCacheState(initLimitSeq, initSizeSeq, () => !cancelled)

    return () => {
      cancelled = true
    }
  }, [isElectron, syncAudioCacheState])

  const handleAudioCacheLimitChange = useCallback(
    async (value: string) => {
      const ipcRenderer = window.ipcRenderer
      if (!ipcRenderer) return
      const seq = ++requestSeqRef.current
      const sizeSeq = ++cacheSizeSeqRef.current
      const limitMB = limitValueToMB(value)

      try {
        const result = await ipcRenderer.invoke(IpcChannels.SetAudioCacheLimit, { limitMB })
        if (!mountedRef.current || seq !== requestSeqRef.current) return

        setAudioCacheLimit(limitMBToValue(result.limitMB))
        if (sizeSeq === cacheSizeSeqRef.current && typeof result.cacheSize === 'string') {
          setAudioCacheSize(result.cacheSize)
        }

        if (result.pruneComplete) {
          toast.success(t('settings.audio-cache-limit-updated'))
        } else {
          toast(t('settings.audio-cache-limit-partial'))
        }
      } catch {
        if (!mountedRef.current || seq !== requestSeqRef.current) return
        toast.error(t('settings.audio-cache-limit-update-failed'))
        await syncAudioCacheState(seq, sizeSeq)
      }
    },
    [syncAudioCacheState, t]
  )

  if (!isElectron) return null

  return (
    <div className='mt-7 mb-12' data-testid='settings-cache'>
      <BlockTitle>{t`settings.title-cache`}</BlockTitle>
      <Option>
        <OptionText>
          {t`settings.audio-cache`}
          {audioCacheSize ? ` · ${audioCacheSize}` : ''}
        </OptionText>
        <Button
          onClick={async () => {
            await window.ipcRenderer?.invoke(IpcChannels.ClearAudioCache)
            toast.success(t`settings.cache-cleared`)
            refreshAudioCacheSize()
          }}
        >
          {t`settings.clear-cache`}
        </Button>
      </Option>
      <Option>
        <OptionText>{t('settings.audio-cache-limit')}</OptionText>
        <div data-testid='settings-audio-cache-limit'>
          <Select
            options={limitOptions}
            value={audioCacheLimit}
            onChange={value => {
              void handleAudioCacheLimitChange(value)
            }}
          />
        </div>
      </Option>
      <Option>
        <OptionText>{t`settings.api-cache`}</OptionText>
        <Button
          onClick={() => {
            window.ipcRenderer?.send(IpcChannels.ClearAPICache)
            toast.success(t`settings.cache-cleared`)
          }}
        >
          {t`settings.clear-cache`}
        </Button>
      </Option>
    </div>
  )
}

export default General
