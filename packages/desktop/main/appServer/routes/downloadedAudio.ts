import { FastifyInstance, FastifyRequest } from 'fastify'
import fs from 'node:fs'
import path from 'node:path'
import { appName } from '../../env'
import { parseRangeHeader } from '../../utils/audioRange'
import downloadedAudioRegistry from '../../utils/downloadedAudioRegistry'

const CONTENT_TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  wav: 'audio/wav',
  webm: 'audio/webm',
}

/**
 * Stream explicitly downloaded audio files registered by the renderer.
 * Mirrors the cache audio route's Range semantics without exposing cache files.
 */
export default async function downloadedAudio(fastify: FastifyInstance) {
  fastify.get(
    `/${appName.toLowerCase()}/downloaded/:file`,
    (req: FastifyRequest<{ Params: { file: string } }>, reply) => {
      const match = /^(\d+)\.([a-z0-9]+)$/i.exec(req.params.file)
      if (!match) {
        return reply.status(400).send({ error: 'Invalid filename' })
      }

      const id = Number(match[1])
      const extension = match[2].toLowerCase()
      if (!Number.isSafeInteger(id) || id <= 0) {
        return reply.status(400).send({ error: 'Invalid filename' })
      }

      const resolved = downloadedAudioRegistry.resolve(id)
      if (!resolved || path.extname(resolved.path).slice(1).toLowerCase() !== extension) {
        return reply.status(404).send({ error: 'Audio not found' })
      }

      const { size } = resolved
      const contentType = CONTENT_TYPES[extension] ?? 'application/octet-stream'
      const range = parseRangeHeader(req.headers.range, size)
      if (range === 'invalid') {
        return reply
          .status(416)
          .header('Content-Range', `bytes */${size}`)
          .send({ error: 'Requested range not satisfiable' })
      }
      if (range === null) {
        return reply
          .status(200)
          .header('Accept-Ranges', 'bytes')
          .header('Content-Length', size)
          .header('Content-Type', contentType)
          .send(fs.createReadStream(resolved.path))
      }
      return reply
        .status(206)
        .header('Accept-Ranges', 'bytes')
        .header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
        .header('Content-Length', range.end - range.start + 1)
        .header('Content-Type', contentType)
        .send(fs.createReadStream(resolved.path, { start: range.start, end: range.end }))
    }
  )
}
