/** Stream audio to the configured download directory and report renderer progress. */
import { app, net, BrowserWindow } from 'electron'
import { mkdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { IpcChannels } from '@/shared/IpcChannels'
import log from './log'
import store from './store'
import { resolveDownloadsDir, sanitizeDownloadFilename } from './utils/downloadFilename'
import { reserveDownloadFile } from './utils/downloadDestination'

const PROGRESS_INTERVAL_MS = 200
const activeDownloads = new Map<number, { abort: () => void }>()

export const getDownloadsDir = () =>
  resolveDownloadsDir(store.get('downloadsDir'), path.join(app.getPath('userData'), 'downloads'), path)

export function setDownloadsDir(directory: string | null) {
  store.set('downloadsDir', directory === null ? null : resolveDownloadsDir(directory, getDownloadsDir(), path))
}

export function cancelAudioDownload(id: number) {
  activeDownloads.get(id)?.abort()
}

export async function downloadAudioToDisk(
  win: BrowserWindow | null,
  { id, url, filename }: { id: number; url: string; filename: string }
): Promise<{ path: string }> {
  if (!/^https?:\/\//.test(url)) throw new Error('invalid url')
  const safeName = sanitizeDownloadFilename(filename)
  if (!safeName) throw new Error('invalid filename')

  const downloadsDir = getDownloadsDir()
  cancelAudioDownload(id)
  const controller = new AbortController()
  let request: Electron.ClientRequest | undefined
  let file: Awaited<ReturnType<typeof reserveDownloadFile>> | undefined
  const download = {
    abort: () => {
      controller.abort()
      request?.abort()
    },
  }
  activeDownloads.set(id, download)

  try {
    await mkdir(downloadsDir, { recursive: true })
    controller.signal.throwIfAborted()
    file = await reserveDownloadFile(downloadsDir, safeName)
    controller.signal.throwIfAborted()
    const clientRequest = net.request(url)
    request = clientRequest
    const response = await new Promise<Electron.IncomingMessage>((resolve, reject) => {
      clientRequest.once('response', resolve)
      clientRequest.on('error', reject)
      clientRequest.once('abort', () => reject(new Error('cancelled')))
      clientRequest.end()
    })
    if (response.statusCode < 200 || response.statusCode >= 300) {
      clientRequest.abort()
      throw new Error(`http ${response.statusCode}`)
    }

    const total = Number(response.headers['content-length'] ?? 0)
    let loaded = 0
    let lastPush = 0
    const counter = new PassThrough()
    counter.on('data', (chunk: Buffer) => {
      loaded += chunk.length
      const now = Date.now()
      if (now - lastPush >= PROGRESS_INTERVAL_MS) {
        lastPush = now
        win?.webContents.send(IpcChannels.AudioDownloadProgress, { id, loaded, total })
      }
    })

    // Electron types do not extend Readable, but the response is a Node stream.
    await pipeline(response as unknown as Readable, counter, file.handle.createWriteStream(), {
      signal: controller.signal,
    })
    win?.webContents.send(IpcChannels.AudioDownloadProgress, { id, loaded, total: total || loaded })
    log.info(`[downloader] saved ${file.path} (${loaded} bytes)`)
    return { path: file.path }
  } catch (error) {
    if (file) {
      await file.handle.close().catch(() => {})
      await unlink(file.path).catch(() => {})
    }
    if (controller.signal.aborted) throw new Error('cancelled')
    throw error
  } finally {
    if (activeDownloads.get(id) === download) activeDownloads.delete(id)
  }
}
