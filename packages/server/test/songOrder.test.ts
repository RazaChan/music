import Fastify from 'fastify'
import { expect, it, vi } from 'vitest'
import neteaseRoutes from '../src/routes/netease/netease'

const { songOrderUpdate } = vi.hoisted(() => ({
  songOrderUpdate: vi.fn(async () => ({ body: { code: 200 } })),
}))

vi.mock('@neteasecloudmusicapienhanced/api', () => ({
  default: { song_order_update: songOrderUpdate },
}))
vi.mock('../src/utils/cache', () => ({ default: { set: vi.fn() } }))

it('forwards a long song order from the POST body to NetEase', async () => {
  const app = Fastify()
  app.register(neteaseRoutes)
  const ids = JSON.stringify(Array.from({ length: 800 }, (_, index) => 1_000_000_000 + index))
  try {
    const response = await app.inject({
      method: 'POST',
      url: '/netease/song/order/update',
      payload: { pid: 123, ids },
    })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ code: 200 })
    expect(songOrderUpdate).toHaveBeenCalledWith(expect.objectContaining({ pid: 123, ids }))
  } finally {
    await app.close()
  }
})
