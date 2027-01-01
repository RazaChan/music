import { describe, expect, it, vi } from 'vitest'
import {
  AUDIO_CACHE_LIMIT_PRESETS_MB,
  AudioCacheEvictionRow,
  audioCacheLimitMBToBytes,
  normalizeAudioCacheLimitMB,
  parseCacheAudioFileName,
  planAudioCacheEviction,
} from '../main/utils/audioCacheEviction'

// audioCacheEviction.ts 引入 ../log（electron-log），纯算法测试须屏蔽其副作用
vi.mock('../main/log', () => ({
  default: {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    verbose: () => undefined,
  },
}))

describe('normalizeAudioCacheLimitMB', () => {
  it('accepts null (unlimited) and the five preset integers', () => {
    expect(normalizeAudioCacheLimitMB(null)).toBeNull()
    for (const preset of AUDIO_CACHE_LIMIT_PRESETS_MB) {
      expect(normalizeAudioCacheLimitMB(preset)).toBe(preset)
    }
  })

  it('falls back to null for number strings and non-preset values', () => {
    expect(normalizeAudioCacheLimitMB('512')).toBeNull()
    expect(normalizeAudioCacheLimitMB('1024')).toBeNull()
    expect(normalizeAudioCacheLimitMB(0)).toBeNull()
    expect(normalizeAudioCacheLimitMB(-1)).toBeNull()
    expect(normalizeAudioCacheLimitMB(1)).toBeNull()
    expect(normalizeAudioCacheLimitMB(513)).toBeNull()
    expect(normalizeAudioCacheLimitMB(1023)).toBeNull()
    expect(normalizeAudioCacheLimitMB(1025)).toBeNull()
    expect(normalizeAudioCacheLimitMB(4097)).toBeNull()
    expect(normalizeAudioCacheLimitMB(8193)).toBeNull()
  })

  it('falls back to null for NaN / Infinity / non-integers / corrupt values', () => {
    expect(normalizeAudioCacheLimitMB(NaN)).toBeNull()
    expect(normalizeAudioCacheLimitMB(Infinity)).toBeNull()
    expect(normalizeAudioCacheLimitMB(-Infinity)).toBeNull()
    expect(normalizeAudioCacheLimitMB(1024.5)).toBeNull()
    expect(normalizeAudioCacheLimitMB(undefined)).toBeNull()
    expect(normalizeAudioCacheLimitMB('garbage')).toBeNull()
    expect(normalizeAudioCacheLimitMB({ limit: 512 })).toBeNull()
    expect(normalizeAudioCacheLimitMB(true)).toBeNull()
  })
})

describe('audioCacheLimitMBToBytes', () => {
  it('converts presets with 1024 * 1024 and keeps null as null', () => {
    expect(audioCacheLimitMBToBytes(null)).toBeNull()
    expect(audioCacheLimitMBToBytes(512)).toBe(512 * 1024 * 1024)
    expect(audioCacheLimitMBToBytes(1024)).toBe(1024 * 1024 * 1024)
    expect(audioCacheLimitMBToBytes(8192)).toBe(8192 * 1024 * 1024)
  })
})

describe('parseCacheAudioFileName', () => {
  it('parses whitelist cache filenames', () => {
    expect(parseCacheAudioFileName('123-320000.mp3')).toEqual({
      id: 123,
      bitRate: 320000,
      format: 'mp3',
    })
    expect(parseCacheAudioFileName('999-165000.opus')).toEqual({
      id: 999,
      bitRate: 165000,
      format: 'opus',
    })
    expect(parseCacheAudioFileName('42-980001.flac')).toEqual({
      id: 42,
      bitRate: 980001,
      format: 'flac',
    })
    expect(parseCacheAudioFileName('7-0.unknown')).toEqual({ id: 7, bitRate: 0, format: 'unknown' })
  })

  it('rejects non-whitelist names including temp .download files and wav/aac', () => {
    for (const bad of [
      '',
      '123.mp3',
      'abc-320000.mp3',
      '123--320000.mp3',
      '123-320000.exe',
      '123-320000.mp3.txt',
      '123-320000.wav', // wav 不在缓存文件名白名单
      '123-320000.aac',
      '123-165000-aaaa.download', // setAudio 唯一临时文件名
      '123-320000.mp3.download',
      'sub/123-320000.mp3',
      '../../etc/passwd',
    ]) {
      expect(parseCacheAudioFileName(bad)).toBeNull()
    }
    expect(parseCacheAudioFileName(undefined as unknown as string)).toBeNull()
  })
})

const row = (
  id: number,
  level: string,
  bitRate: number,
  format: string,
  queriedAt: number
): AudioCacheEvictionRow => ({ id, level, bitRate, format, queriedAt })

describe('planAudioCacheEviction', () => {
  it('returns an empty deletion set when limitBytes is null (unlimited)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: null,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: 100 },
        { fileName: '2-128000.mp3', sizeBytes: 200 },
      ],
      rows: [row(1, 'exhigh', 320000, 'mp3', 1000)],
    })
    expect(plan.candidates).toEqual([])
    expect(plan.plannedRemainingBytes).toBe(300)
  })

  it('returns an empty deletion set when total eligible bytes are within the limit', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 300,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: 100 },
        { fileName: '2-128000.mp3', sizeBytes: 200 },
      ],
      rows: [row(1, 'exhigh', 320000, 'mp3', 1000)],
    })
    expect(plan.candidates).toEqual([])
    expect(plan.plannedRemainingBytes).toBe(300)
  })

  it('ignores non-whitelist files, *.download temp files and invalid sizes', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 0,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: Number.NaN },
        { fileName: '2-128000.mp3', sizeBytes: -5 },
        { fileName: '3-128000.mp3.download', sizeBytes: 100 },
        { fileName: 'not-a-cache-file.bin', sizeBytes: 100 },
        { fileName: '4-128000.wav', sizeBytes: 100 },
      ],
      rows: [],
    })
    // 没有任何合法 eligible 文件：总字节 0 <= limit 0，空删除集
    expect(plan.candidates).toEqual([])
    expect(plan.plannedRemainingBytes).toBe(0)
  })

  it('evicts least recently used files first (queriedAt ASC, fileName ASC on ties)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 250,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: 100 },
        { fileName: '2-128000.mp3', sizeBytes: 100 },
        { fileName: '3-64000.mp3', sizeBytes: 100 },
      ],
      rows: [
        row(1, 'exhigh', 320000, 'mp3', 300),
        row(2, 'exhigh', 128000, 'mp3', 100),
        row(3, 'exhigh', 64000, 'mp3', 200),
      ],
    })
    expect(plan.candidates.map(c => c.fileName)).toEqual(['2-128000.mp3'])
    expect(plan.plannedRemainingBytes).toBe(200)
  })

  it('breaks queriedAt ties by fileName ASC (stable, deterministic)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 150,
      files: [
        { fileName: '9-100.mp3', sizeBytes: 100 },
        { fileName: '10-100.mp3', sizeBytes: 100 },
        { fileName: '11-100.mp3', sizeBytes: 100 },
      ],
      rows: [
        row(9, 'exhigh', 100, 'mp3', 500),
        row(10, 'exhigh', 100, 'mp3', 500),
        row(11, 'exhigh', 100, 'mp3', 500),
      ],
    })
    // 100+100+100=300 > 150：按 fileName 字典序淘汰 10-、11-（'1' < '9'）
    expect(plan.candidates.map(c => c.fileName)).toEqual(['10-100.mp3', '11-100.mp3'])
    expect(plan.plannedRemainingBytes).toBe(100)
  })

  it('treats illegal / NaN queriedAt as 0 (evicted before any valid timestamp)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 150,
      files: [
        { fileName: '1-100.mp3', sizeBytes: 100 },
        { fileName: '2-100.mp3', sizeBytes: 100 },
        { fileName: '3-100.mp3', sizeBytes: 100 },
      ],
      rows: [
        row(1, 'exhigh', 100, 'mp3', Number.NaN),
        row(2, 'exhigh', 100, 'mp3', 0),
        row(3, 'exhigh', 100, 'mp3', 9999),
      ],
    })
    // NaN→0 与真实 0 并列，按 fileName ASC：先 1- 再 2-，删到 100 <= 150 为止
    expect(plan.candidates.map(c => c.fileName)).toEqual(['1-100.mp3', '2-100.mp3'])
  })

  it('evicts orphan files (no DB row mapping) before any file with rows', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 150,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: 100 },
        { fileName: '2-320000.mp3', sizeBytes: 100 }, // 孤儿：无 DB 行
      ],
      // 1- 的 queriedAt 远比"不存在行"旧？不 —— 孤儿优先于任何有行文件
      rows: [row(1, 'exhigh', 320000, 'mp3', 1)],
    })
    expect(plan.candidates.map(c => c.fileName)).toEqual(['2-320000.mp3'])
    expect(plan.candidates[0].rows).toEqual([])
    expect(plan.plannedRemainingBytes).toBe(100)
  })

  it('sorts multiple orphans by fileName ASC', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 100,
      files: [
        { fileName: '9-1.mp3', sizeBytes: 100 },
        { fileName: '2-1.mp3', sizeBytes: 100 },
        { fileName: '5-1.mp3', sizeBytes: 100 },
      ],
      rows: [],
    })
    expect(plan.candidates.map(c => c.fileName)).toEqual(['2-1.mp3', '5-1.mp3'])
    expect(plan.plannedRemainingBytes).toBe(100)
  })

  it('handles zero-byte files deterministically (counted, evictable, no byte progress)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 50,
      files: [
        { fileName: '1-0.mp3', sizeBytes: 0 }, // 孤儿零字节
        { fileName: '2-100.mp3', sizeBytes: 100 },
      ],
      rows: [row(2, 'exhigh', 100, 'mp3', 10)],
    })
    // 零字节孤儿先入选（剩余仍 100），再删 2- 才能降到 50 以下
    expect(plan.candidates.map(c => c.fileName)).toEqual(['1-0.mp3', '2-100.mp3'])
    expect(plan.plannedRemainingBytes).toBe(0)
  })

  it('never selects protected files (just-landed or actively read)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 50,
      files: [
        { fileName: '1-100.mp3', sizeBytes: 100 },
        { fileName: '2-100.mp3', sizeBytes: 100 },
        { fileName: '3-100.mp3', sizeBytes: 100 },
      ],
      rows: [
        row(1, 'exhigh', 100, 'mp3', 10),
        row(2, 'exhigh', 100, 'mp3', 20),
        row(3, 'exhigh', 100, 'mp3', 30),
      ],
      protectedFileNames: new Set(['1-100.mp3', '3-100.mp3']),
    })
    // 只剩 2- 可删；删完仍 200 > 50 也只能到此为止
    expect(plan.candidates.map(c => c.fileName)).toEqual(['2-100.mp3'])
    expect(plan.plannedRemainingBytes).toBe(200)
  })

  it('counts a physical file with multiple (id, level) rows once, using max(queriedAt)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 150,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: 100 },
        { fileName: '2-320000.mp3', sizeBytes: 100 },
      ],
      rows: [
        row(1, 'exhigh', 320000, 'mp3', 900), // 同一物理文件的另一档位，取 max → 900
        row(1, 'lossless', 320000, 'mp3', 100),
        row(2, 'exhigh', 320000, 'mp3', 300),
      ],
    })
    // 总 200 > 150：1- 的 maxQueriedAt=900 比 2- 的 300 新，只淘汰最旧的 2- 即达标
    expect(plan.candidates.map(c => c.fileName)).toEqual(['2-320000.mp3'])
    expect(plan.plannedRemainingBytes).toBe(100)
  })

  it('plans to delete all rows attached to an evicted physical file', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 50,
      files: [{ fileName: '1-320000.mp3', sizeBytes: 100 }],
      rows: [
        row(1, 'exhigh', 320000, 'mp3', 100),
        row(1, 'lossless', 320000, 'mp3', 200),
        row(1, 'hires', 320000, 'mp3', 300),
      ],
    })
    expect(plan.candidates).toHaveLength(1)
    expect(plan.candidates[0].rows).toEqual([
      { id: 1, level: 'exhigh' },
      { id: 1, level: 'lossless' },
      { id: 1, level: 'hires' },
    ])
  })

  it('keeps same-id files at other bitRates independent (no cross-level pollution)', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 0,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: 100 },
        { fileName: '1-128000.mp3', sizeBytes: 100 },
      ],
      rows: [
        row(1, 'exhigh', 320000, 'mp3', 100),
        row(1, 'standard', 128000, 'mp3', 900),
      ],
    })
    // limit 0：全部删，但每个物理文件仍是独立候选
    expect(plan.candidates).toHaveLength(2)
    expect(plan.candidates.map(c => c.rows)).toEqual([
      [{ id: 1, level: 'exhigh' }],
      [{ id: 1, level: 'standard' }],
    ])
  })

  it('ignores DB rows whose generated filename is not whitelist-valid', () => {
    const plan = planAudioCacheEviction({
      limitBytes: 150,
      files: [
        { fileName: '1-320000.mp3', sizeBytes: 100 },
        { fileName: '1-128000.mp3', sizeBytes: 100 }, // 无行 → 孤儿
      ],
      rows: [
        row(1, 'exhigh', 320000, 'mp3', 10),
        row(1, 'exhigh', 96000, 'wav', 9999), // wav 生成的文件名不合法，不参与映射
      ],
    })
    // 孤儿 1-128000.mp3 优先被淘汰；删一个即达标（100 <= 150）
    expect(plan.candidates.map(c => c.fileName)).toEqual(['1-128000.mp3'])
    expect(plan.plannedRemainingBytes).toBe(100)
  })
})
