import Fastify from 'fastify'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { buildAudioFallbackPayload } from '../../shared/audioSourceFallback'

const official = vi.hoisted(() => vi.fn())
vi.mock('@neteasecloudmusicapienhanced/api', () => ({ default: { song_url_v1: official } }))
vi.mock('../src/utils/log', () => ({ default: { info: vi.fn(), error: vi.fn() } }))
vi.mock('../src/utils/db', () => ({ db: { findAudio: vi.fn(), findBestAudio: vi.fn() } }))
vi.mock('../src/utils/cache', () => ({ default: { get: vi.fn() }, AUDIO_CACHE_DIR: '' }))

// The route loads the matcher through CommonJS require, outside Vitest's ESM mocks.
const matcherPath = require.resolve('@unblockneteasemusic/server')
const previous = require.cache[matcherPath]
const match = vi.fn()
require.cache[matcherPath] = { exports: match } as NodeModule
const app = Fastify()
afterAll(async () => {
  if (previous) require.cache[matcherPath] = previous
  else delete require.cache[matcherPath]
  await app.close()
})

beforeAll(async () => {
  const { default: audio } = await import('../src/routes/netease/audio')
  await app.register(audio)
})

it('returns the shared empty-match payload for an empty official URL', async () => {
  const body = { code: 200, data: [{ url: null }] }
  official.mockResolvedValue({ body })
  match.mockResolvedValue(null)
  const response = await app.inject('/netease/song/url/v1?id=7')
  expect({ status: response.statusCode, body: response.json() }).toEqual(
    buildAudioFallbackPayload(body, 'empty')
  )
  expect(response.json().r3playFallback.officialStatus).toBe('empty')
})

it('returns the shared error payload when both requests throw', async () => {
  official.mockRejectedValue(new Error('offline'))
  match.mockRejectedValue(new Error('unavailable'))
  const response = await app.inject('/netease/song/url/v1?id=8')
  expect({ status: response.statusCode, body: response.json() }).toEqual(
    buildAudioFallbackPayload(undefined, 'error', 'Error: unavailable')
  )
})
