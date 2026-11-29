import { describe, expect, it } from 'vitest'
import { buildTrackSourceMap } from '@/web/utils/discoverSource'

describe('buildTrackSourceMap', () => {
  it('合并曲目并记录来源歌单名', () => {
    const { ids, trackSource } = buildTrackSourceMap([
      { name: '歌单A', trackIds: [{ id: 1 }, { id: 2 }] },
      { name: '歌单B', trackIds: [{ id: 3 }] },
    ])
    expect(ids).toEqual([1, 2, 3])
    expect(trackSource.get(1)).toBe('歌单A')
    expect(trackSource.get(3)).toBe('歌单B')
  })

  it('同一曲目归属首个出现的歌单', () => {
    const { trackSource } = buildTrackSourceMap([
      { name: '先', trackIds: [{ id: 1 }] },
      { name: '后', trackIds: [{ id: 1 }] },
    ])
    expect(trackSource.get(1)).toBe('先')
  })

  it('缺名歌单不产生映射但曲目仍入列；空输入安全', () => {
    const { ids, trackSource } = buildTrackSourceMap([
      { trackIds: [{ id: 1 }] },
      {},
    ])
    expect(ids).toEqual([1])
    expect(trackSource.size).toBe(0)
    expect(buildTrackSourceMap([]).ids).toEqual([])
  })
})
