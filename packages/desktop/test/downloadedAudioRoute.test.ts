import fastify from 'fastify'
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import downloadedAudio from '../main/appServer/routes/downloadedAudio'
import registry from '../main/utils/downloadedAudioRegistry'

describe('downloaded audio route', () => {
  let directory: string
  let server: ReturnType<typeof fastify>
  const id = 9_000_001

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'r3playx-downloaded-route-'))
    server = fastify()
    await server.register(downloadedAudio)
    await server.ready()
  })

  afterEach(async () => {
    await server.close()
    await rm(directory, { recursive: true, force: true })
  })

  it('streams a registered file with Range support', async () => {
    const file = path.join(directory, 'song.mp3')
    await writeFile(file, 'abcdef')
    await registry.prepare(id, file)

    const full = await server.inject({ method: 'GET', url: `/r3playx/downloaded/${id}.mp3` })
    expect(full.statusCode).toBe(200)
    expect(full.body).toBe('abcdef')
    expect(full.headers['content-type']).toContain('audio/mpeg')
    expect(full.headers['accept-ranges']).toBe('bytes')
    expect(full.headers['content-length']).toBe('6')

    const partial = await server.inject({
      method: 'GET',
      url: `/r3playx/downloaded/${id}.mp3`,
      headers: { range: 'bytes=1-3' },
    })
    expect(partial.statusCode).toBe(206)
    expect(partial.body).toBe('bcd')
    expect(partial.headers['content-range']).toBe('bytes 1-3/6')
    expect(partial.headers['content-length']).toBe('3')

    const invalid = await server.inject({
      method: 'GET',
      url: `/r3playx/downloaded/${id}.mp3`,
      headers: { range: 'bytes=99-100' },
    })
    expect(invalid.statusCode).toBe(416)
    expect(invalid.headers['content-range']).toBe('bytes */6')
  })

  it('rejects malformed names, unregistered ids and mismatched extensions', async () => {
    const file = path.join(directory, 'song.mp3')
    await writeFile(file, 'abcdef')
    await registry.prepare(id, file)

    expect((await server.inject({ method: 'GET', url: '/r3playx/downloaded/abc.mp3' })).statusCode).toBe(400)
    expect((await server.inject({ method: 'GET', url: `/r3playx/downloaded/${id + 1}.mp3` })).statusCode).toBe(404)
    expect((await server.inject({ method: 'GET', url: `/r3playx/downloaded/${id}.flac` })).statusCode).toBe(404)
  })

  it('returns 404 after the registered file disappears', async () => {
    const file = path.join(directory, 'song.mp3')
    await writeFile(file, 'abcdef')
    await registry.prepare(id, file)
    await unlink(file)
    const res = await server.inject({ method: 'GET', url: `/r3playx/downloaded/${id}.mp3` })
    expect(res.statusCode).toBe(404)
  })
})
