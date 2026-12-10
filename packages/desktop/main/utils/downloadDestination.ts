import { open } from 'node:fs/promises'
import path from 'node:path'
import { resolveDownloadPath } from './downloadFilename'

// Exclusive creation preserves existing files, including under concurrent downloads.
export async function reserveDownloadFile(directory: string, filename: string) {
  const { name, ext } = path.parse(filename)
  for (let number = 1; ; number++) {
    const candidate = number === 1 ? filename : `${name} (${number})${ext}`
    const destination = resolveDownloadPath(directory, candidate, path)
    if (!destination) throw new Error('Invalid filename')

    try {
      return { path: destination, handle: await open(destination, 'wx') }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}
