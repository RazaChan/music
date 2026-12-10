import {
  getDownloadsDirectory,
  openDownloadsFolder,
  resetDownloadsDirectory,
  selectDownloadsDirectory,
} from '@/web/utils/download'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { useTranslation } from 'react-i18next'
import { Button, OptionText } from './Controls'

export default function DownloadDirectorySetting() {
  const { t } = useTranslation()
  const [directory, setDirectory] = useState('')
  const [pending, setPending] = useState(true)

  useEffect(() => {
    void getDownloadsDirectory()
      .then(setDirectory)
      .catch(() => setDirectory(''))
      .finally(() => setPending(false))
  }, [])

  const update = async (select: () => Promise<string | null>) => {
    setPending(true)
    try {
      const next = await select()
      if (next) {
        setDirectory(next)
        toast.success(t('settings.download-directory-updated'))
      }
    } catch {
      toast.error(t('downloads.change-folder-failed'))
    } finally {
      setPending(false)
    }
  }

  const reset = async () => {
    await resetDownloadsDirectory()
    return getDownloadsDirectory()
  }

  return (
    <div className='my-3 flex flex-wrap items-center justify-between gap-3'>
      <div className='min-w-0 basis-72 grow'>
        <OptionText>{t('settings.download-directory')}</OptionText>
        <p className='mt-1 text-14 text-neutral-500 dark:text-neutral-400 [overflow-wrap:anywhere]'>
          {directory || (!pending && t('downloads.folder-unavailable'))}
        </p>
      </div>
      <div className='flex flex-wrap gap-2'>
        <Button disabled={pending || !directory} onClick={openDownloadsFolder}>
          {t('downloads.open-folder')}
        </Button>
        <Button disabled={pending} onClick={() => void update(selectDownloadsDirectory)}>
          {t('settings.download-directory-change')}
        </Button>
        <Button disabled={pending} onClick={() => void update(reset)}>
          {t('settings.download-directory-reset')}
        </Button>
      </div>
    </div>
  )
}
