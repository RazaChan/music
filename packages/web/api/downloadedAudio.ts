import { IpcChannels } from '@/shared/IpcChannels'
import { appName } from '@/web/utils/const'
import type { DownloadedItem } from '@/web/states/downloads'

export type DownloadedAudioError = 'missing' | 'invalid' | 'unsupported'

export type ResolveDownloadedAudioResult =
  | { url: string }
  | { error: DownloadedAudioError }

/**
 * Register an explicitly downloaded file with the desktop main process and
 * return its local streaming URL. Never resolves browser/Web downloads.
 */
export async function resolveDownloadedAudioUrl(
  item: Pick<DownloadedItem, 'id' | 'savedPath'>
): Promise<ResolveDownloadedAudioResult> {
  const ipc = window.ipcRenderer
  if (!ipc) return { error: 'unsupported' }
  try {
    const result = await ipc.invoke(IpcChannels.PrepareDownloadedAudio, {
      id: item.id,
      savedPath: item.savedPath,
    })
    if (!result?.ok) {
      return { error: result?.reason === 'missing' ? 'missing' : 'invalid' }
    }
    return {
      url: `${window.location.origin}/${appName.toLowerCase()}/downloaded/${item.id}.${result.extension}`,
    }
  } catch {
    return { error: 'invalid' }
  }
}
