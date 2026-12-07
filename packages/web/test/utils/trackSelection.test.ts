import { beforeEach, describe, expect, it } from 'vitest'
import {
  enterSelection,
  exitSelection,
  isSelected,
  selectAll,
  toggleSelect,
  trackSelection,
} from '@/web/states/trackSelection'

beforeEach(() => exitSelection())

describe('曲目多选状态', () => {
  it('进入多选记录首个曲目与上下文', () => {
    enterSelection(11, 60198)
    expect(trackSelection.active).toBe(true)
    expect(trackSelection.contextPlaylistId).toBe(60198)
    expect(trackSelection.selectedIds).toEqual([11])
  })

  it('toggle 增删；删空自动退出', () => {
    enterSelection(11)
    toggleSelect(22)
    expect(trackSelection.selectedIds).toEqual([11, 22])
    toggleSelect(11)
    expect(isSelected(11)).toBe(false)
    toggleSelect(22) // 最后一个被取消 → 自动退出
    expect(trackSelection.active).toBe(false)
    expect(trackSelection.selectedIds).toEqual([])
  })

  it('重复 toggle 同一曲目不会重复入列', () => {
    enterSelection(11)
    toggleSelect(11)
    expect(trackSelection.selectedIds).toEqual([])
    expect(trackSelection.active).toBe(false)
  })

  it('selectAll 去重并截断上限', () => {
    enterSelection(1)
    selectAll([1, 2, 2, 3], 3)
    expect(trackSelection.selectedIds).toEqual([1, 2, 3])
    selectAll(Array.from({ length: 500 }, (_, i) => i), 300)
    expect(trackSelection.selectedIds).toHaveLength(300)
  })

  it('exitSelection 清空上下文', () => {
    enterSelection(11, 60198)
    exitSelection()
    expect(trackSelection.contextPlaylistId).toBeNull()
    expect(trackSelection.active).toBe(false)
  })
})
