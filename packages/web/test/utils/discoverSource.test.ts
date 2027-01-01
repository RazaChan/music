import { describe, expect, it } from 'vitest'
import { buildTrackSourceMap, isValidSourcePlaylistId } from '@/web/utils/discoverSource'

describe('isValidSourcePlaylistId', () => {
  it('仅接受正的安全整数', () => {
    expect(isValidSourcePlaylistId(1)).toBe(true)
    expect(isValidSourcePlaylistId(123456)).toBe(true)
    expect(isValidSourcePlaylistId(Number.MAX_SAFE_INTEGER)).toBe(true)
  })

  it.each([
    0,
    -0,
    -1,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    '123',
    null,
    undefined,
    true,
    {},
    [],
  ])('拒绝非法来源 id: %s', value => {
    expect(isValidSourcePlaylistId(value)).toBe(false)
  })
})

describe('buildTrackSourceMap', () => {
  it('合并曲目并记录来源歌单 id 与名称', () => {
    const { ids, trackSource } = buildTrackSourceMap([
      { id: 101, name: '歌单A', trackIds: [{ id: 1 }, { id: 2 }] },
      { id: 202, name: '歌单B', trackIds: [{ id: 3 }] },
    ])
    expect(ids).toEqual([1, 2, 3])
    expect(trackSource.get(1)).toEqual({ id: 101, name: '歌单A' })
    expect(trackSource.get(2)).toEqual({ id: 101, name: '歌单A' })
    expect(trackSource.get(3)).toEqual({ id: 202, name: '歌单B' })
  })

  it('同一曲目归属首个有效来源歌单且 id 与名称一致', () => {
    const { ids, trackSource } = buildTrackSourceMap([
      { id: 10, name: '   ', trackIds: [{ id: 1 }] },
      { name: '缺ID', trackIds: [{ id: 1 }] },
      { id: -5, name: '负ID', trackIds: [{ id: 1 }] },
      { id: 100, name: '先', trackIds: [{ id: 1 }] },
      { id: 200, name: '后', trackIds: [{ id: 1 }] },
    ])
    expect(ids).toEqual([1, 1, 1, 1, 1])
    expect(trackSource.get(1)).toEqual({ id: 100, name: '先' })
  })

  it('缺名或非法 id 歌单不产生映射但曲目仍入列；空输入安全', () => {
    const { ids, trackSource } = buildTrackSourceMap([
      { id: 1, trackIds: [{ id: 10 }] },
      { id: 0, name: '零ID', trackIds: [{ id: 20 }] },
      { id: 1.5, name: '小数ID', trackIds: [{ id: 30 }] },
      { id: NaN, name: 'NaN', trackIds: [{ id: 40 }] },
      { id: Infinity, name: 'Infinity', trackIds: [{ id: 50 }] },
      { id: Number.MAX_SAFE_INTEGER + 1, name: '超安全整数', trackIds: [{ id: 60 }] },
      { id: '70' as unknown as number, name: '字符串ID', trackIds: [{ id: 70 }] },
      { id: 2, name: '', trackIds: [{ id: 80 }] },
      {},
    ])
    expect(ids).toEqual([10, 20, 30, 40, 50, 60, 70, 80])
    expect(trackSource.size).toBe(0)
    expect(buildTrackSourceMap([]).ids).toEqual([])
  })
})
