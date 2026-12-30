import fs from 'fs'
import os from 'os'
import path from 'path'
import { Readable, PassThrough } from 'stream'
import { FastifyReply } from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AudioCacheEvictionRow,
  AudioCachePruneFS,
  executeAudioCachePrune,
  verifyAudioCacheRootBoundary,
} from '../main/utils/audioCacheEviction'
import { AUDIO_CACHE_DIRNAME } from '../main/utils/cacheAudioPath'

/**
 * executeAudioCachePrune 集成测试：真实临时目录 + fake DB + 可注入 fs。
 * 同文件后半部分通过 vi.mock 引入真实 cache.ts，验证
 * setAudio / setAudioCacheLimit / clearAudioCache 并发交错线性化。
 *
 * 注意：vi.mock 工厂被提升到文件顶部执行，禁止引用任何顶层 const
 * （TDZ）；共享 harness 通过提升的 getHarness() 函数惰性创建。
 */

interface FakeDbCalls {
  upsert: Array<Record<string, unknown>>
  touch: unknown[][]
  deleteFileRows: unknown[][]
  deleteAudio: Array<{ id: number; level: string }>
  truncate: number
  vacuum: number
  findAll: number
}

interface FakeDbHarness {
  rows: Array<Record<string, unknown>>
  calls: FakeDbCalls
  findAll(table: string): Array<Record<string, unknown>>
  upsert(table: string, data: Record<string, unknown>): void
  touchAudioFile(...args: unknown[]): void
  deleteAudioFileRows(...args: unknown[]): void
  deleteAudio(id: number, level: string): void
  truncate(table: string): void
  vacuum(): void
}

interface TestHarness {
  userData: string
  fakeDb: FakeDbHarness
  fakeStore: Map<string, unknown>
  dirSizeCalls?: number
}

// 函数声明会被完全提升，vi.mock 工厂执行时一定可用
function getHarness(): TestHarness {
  const g = globalThis as unknown as { __r3xHarness?: TestHarness }
  if (!g.__r3xHarness) {
    g.__r3xHarness = {
      userData: fs.mkdtempSync(path.join(os.tmpdir(), 'r3playx-audio-cache-')),
    } as TestHarness
  }
  return g.__r3xHarness
}

vi.mock('electron', async () => {
  const harness = getHarness()
  return {
    app: {
      getPath: (name: string) => (name === 'userData' ? harness.userData : harness.userData),
    },
  }
})

vi.mock('../main/db', async () => {
  const harness = getHarness()
  const tables: Record<string, string> = {
    Track: 'Track',
    Album: 'Album',
    Artist: 'Artist',
    Playlist: 'Playlist',
    ArtistAlbum: 'ArtistAlbum',
    Lyrics: 'Lyrics',
    Audio: 'Audio',
    AccountData: 'AccountData',
    CoverColor: 'CoverColor',
    AppData: 'AppData',
    AppleMusicAlbum: 'AppleMusicAlbum',
    AppleMusicArtist: 'AppleMusicArtist',
    Unblock: 'unblock',
  }
  const calls: FakeDbCalls = {
    upsert: [],
    touch: [],
    deleteFileRows: [],
    deleteAudio: [],
    truncate: 0,
    vacuum: 0,
    findAll: 0,
  }
  const fakeDb: FakeDbHarness = {
    rows: [],
    calls,
    findAll(table: string) {
      calls.findAll += 1
      void table
      return this.rows.map(r => ({ ...r }))
    },
    upsert(_table: string, data: Record<string, unknown>) {
      void _table
      calls.upsert.push({ ...data })
      const index = this.rows.findIndex(r => r.id === data.id && r.level === data.level)
      if (index >= 0) this.rows[index] = { ...data }
      else this.rows.push({ ...data })
    },
    touchAudioFile(...args: unknown[]) {
      calls.touch.push(args)
    },
    deleteAudioFileRows(...args: unknown[]) {
      calls.deleteFileRows.push(args)
      const [id, bitRate, format] = args as [number, number, string]
      this.rows = this.rows.filter(
        r => !(r.id === id && r.bitRate === bitRate && r.format === format)
      )
    },
    deleteAudio(id: number, level: string) {
      calls.deleteAudio.push({ id, level })
      this.rows = this.rows.filter(r => !(r.id === id && r.level === level))
    },
    truncate(_table: string) {
      void _table
      calls.truncate += 1
      this.rows = []
    },
    vacuum() {
      calls.vacuum += 1
    },
  }
  harness.fakeDb = fakeDb
  return { db: fakeDb, Tables: tables }
})

vi.mock('../main/store', async () => {
  const harness = getHarness()
  const data = new Map<string, unknown>()
  harness.fakeStore = data
  return {
    default: {
      get: (key: string) => data.get(key),
      set: (key: string, value: unknown) => {
        data.set(key, value)
      },
    },
  }
})

vi.mock('../main/log', () => ({
  default: {
    info: () => undefined,
    error: () => undefined,
    warn: () => undefined,
    debug: () => undefined,
    verbose: () => undefined,
  },
}))

// 统计 getDirectorySize 调用次数：B3 闭环要求根目录 unsafe 后零后续访问
vi.mock('../main/utils/dirSize', async () => {
  const harness = getHarness()
  return {
    getDirectorySize: async () => {
      harness.dirSizeCalls = (harness.dirSizeCalls ?? 0) + 1
      return 42
    },
  }
})

const harness = getHarness()

const cacheDir = () => path.join(harness.userData, AUDIO_CACHE_DIRNAME)

// ---------- executeAudioCachePrune 集成 ----------

const errno = (code: string) =>
  Object.assign(new Error(code), { code }) as NodeJS.ErrnoException

interface FSOverrides {
  statSizes?: Record<string, number>
  unlinkErrors?: Record<string, NodeJS.ErrnoException>
}

const makeFS = (overrides: FSOverrides = {}): AudioCachePruneFS => ({
  readdir: (dir, options) => fs.promises.readdir(dir, options),
  stat: async filePath => {
    const fakeSize = overrides.statSizes?.[path.basename(filePath)]
    if (fakeSize !== undefined) return { size: fakeSize }
    return fs.promises.stat(filePath)
  },
  unlink: async filePath => {
    const error = overrides.unlinkErrors?.[filePath]
    if (error) throw error
    return fs.promises.unlink(filePath)
  },
})

const makeFakeDB = (rows: AudioCacheEvictionRow[]) => {
  const state = {
    rows: rows.map(r => ({ ...r })),
    deleteCalls: [] as Array<{ id: number; level: string }>,
  }
  return {
    state,
    findAllAudio: () => state.rows.map(r => ({ ...r })),
    deleteAudio(id: number, level: string) {
      state.deleteCalls.push({ id, level })
      state.rows = state.rows.filter(r => !(r.id === id && r.level === level))
    },
  }
}

const writeCacheFile = async (fileName: string, content = 'audio') => {
  await fs.promises.mkdir(cacheDir(), { recursive: true })
  await fs.promises.writeFile(path.join(cacheDir(), fileName), content)
}

describe('executeAudioCachePrune（真实临时目录 + fake DB + 注入 fs）', () => {
  beforeEach(async () => {
    await fs.promises.rm(cacheDir(), { recursive: true, force: true })
  })
  afterEach(async () => {
    await fs.promises.rm(cacheDir(), { recursive: true, force: true })
  })

  it('只删除白名单直接普通文件：孤儿优先、.download 与子目录不受影响、DB 行精准删除', async () => {
    await writeCacheFile('1-320000.mp3')
    await writeCacheFile('1-128000.mp3')
    await writeCacheFile('2-320000.flac') // 孤儿
    await writeCacheFile('3-aaaa-1111-2222.download') // setAudio 唯一临时文件
    await fs.promises.mkdir(path.join(cacheDir(), 'nested'), { recursive: true })
    await fs.promises.writeFile(path.join(cacheDir(), 'nested', '9-9.mp3'), 'nested')

    const fakeDB = makeFakeDB([
      { id: 1, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 100 },
      { id: 1, level: 'standard', bitRate: 128000, format: 'mp3', queriedAt: 900 },
    ])
    // 真实磁盘小文件：注入 stat 大小使总量 1.8GB > 512MB 上限
    const fsDep = makeFS({
      statSizes: {
        '1-320000.mp3': 600_000_000,
        '1-128000.mp3': 600_000_000,
        '2-320000.flac': 600_000_000,
      },
    })

    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      fs: fsDep,
      db: fakeDB,
    })

    expect(result.pruneComplete).toBe(true)
    expect(result.failedCount).toBe(0)
    expect(result.deletedFiles).toHaveLength(3)
    expect(result.deletedFiles).toEqual(
      expect.arrayContaining(['1-320000.mp3', '1-128000.mp3', '2-320000.flac'])
    )
    expect(result.eligibleRemainingBytes).toBe(0)

    const remaining = await fs.promises.readdir(cacheDir())
    expect(remaining).not.toContain('1-320000.mp3')
    expect(remaining).not.toContain('1-128000.mp3')
    expect(remaining).not.toContain('2-320000.flac')
    // 非白名单临时文件与子目录内容不受影响
    expect(remaining).toContain('3-aaaa-1111-2222.download')
    expect(await fs.promises.readdir(path.join(cacheDir(), 'nested'))).toEqual(['9-9.mp3'])
    // 全部 DB 行被精准删除（孤儿文件无行可清）
    expect(fakeDB.state.rows).toEqual([])
    expect(fakeDB.state.deleteCalls).toEqual(
      expect.arrayContaining([
        { id: 1, level: 'exhigh' },
        { id: 1, level: 'standard' },
      ])
    )
  })

  it('ENOENT 视为已清理：删除对应 DB 行且 pruneComplete 保持 true', async () => {
    await writeCacheFile('4-320000.mp3')
    const filePath = path.join(cacheDir(), '4-320000.mp3')
    const fakeDB = makeFakeDB([
      { id: 4, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 50 },
    ])
    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      fs: makeFS({
        statSizes: { '4-320000.mp3': 600_000_000 },
        unlinkErrors: { [filePath]: errno('ENOENT') },
      }),
      db: fakeDB,
    })
    expect(result.deletedFiles).toEqual(['4-320000.mp3'])
    expect(result.failedFiles).toEqual([])
    expect(result.failedCount).toBe(0)
    expect(result.pruneComplete).toBe(true)
    expect(fakeDB.state.rows).toEqual([])
  })

  it('Windows 风格 EBUSY：保留 DB 行、failedCount=1、pruneComplete=false、剩余字节计入', async () => {
    await writeCacheFile('5-320000.mp3')
    await writeCacheFile('6-320000.mp3')
    const busyPath = path.join(cacheDir(), '5-320000.mp3')
    const fakeDB = makeFakeDB([
      { id: 5, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 100 },
      { id: 6, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 200 },
    ])
    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      fs: makeFS({
        statSizes: { '5-320000.mp3': 600_000_000, '6-320000.mp3': 600_000_000 },
        unlinkErrors: { [busyPath]: errno('EBUSY') },
      }),
      db: fakeDB,
    })
    expect(result.deletedFiles).toEqual(['6-320000.mp3'])
    expect(result.failedFiles).toEqual(['5-320000.mp3'])
    expect(result.failedCount).toBe(1)
    expect(result.pruneComplete).toBe(false)
    // 被锁定文件的行保留，另一文件行已删
    expect(fakeDB.state.rows).toEqual([
      { id: 5, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 100 },
    ])
    // eligibleRemainingBytes = 计划剩余 0 + 失败文件字节
    expect(result.eligibleRemainingBytes).toBe(600_000_000)
  })

  it('同 id 两个物理文件：只删除/触碰目标文件，不波及另一档位', async () => {
    await writeCacheFile('1-320000.mp3')
    await writeCacheFile('1-128000.mp3')
    const fakeDB = makeFakeDB([
      { id: 1, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 100 },
      { id: 1, level: 'standard', bitRate: 128000, format: 'mp3', queriedAt: 900 },
    ])
    // 总量 600MB+10B > 512MB：只淘汰最旧的 1-320000.mp3 即达标
    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      fs: makeFS({
        statSizes: { '1-320000.mp3': 600_000_000, '1-128000.mp3': 10 },
      }),
      db: fakeDB,
    })
    expect(result.deletedFiles).toEqual(['1-320000.mp3'])
    expect(result.pruneComplete).toBe(true)
    const remaining = await fs.promises.readdir(cacheDir())
    expect(remaining).toEqual(['1-128000.mp3'])
    expect(fakeDB.state.deleteCalls).toEqual([{ id: 1, level: 'exhigh' }])
    expect(fakeDB.state.rows).toEqual([
      { id: 1, level: 'standard', bitRate: 128000, format: 'mp3', queriedAt: 900 },
    ])
  })

  it('limitMB 为 null（不限制）时不删任何文件，eligibleRemainingBytes 为当前 eligible 总量', async () => {
    await writeCacheFile('7-320000.mp3')
    const fakeDB = makeFakeDB([
      { id: 7, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 10 },
    ])
    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: null,
      fs: makeFS({ statSizes: { '7-320000.mp3': 600_000_000 } }),
      db: fakeDB,
    })
    expect(result.deletedFiles).toEqual([])
    expect(result.failedCount).toBe(0)
    expect(result.pruneComplete).toBe(true)
    expect(await fs.promises.readdir(cacheDir())).toEqual(['7-320000.mp3'])
    expect(result.eligibleRemainingBytes).toBe(600_000_000)
  })

  it('缓存目录不存在时视为空缓存：零删除且 pruneComplete=true', async () => {
    const fakeDB = makeFakeDB([])
    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      fs: makeFS(),
      db: fakeDB,
    })
    expect(result.deletedFiles).toEqual([])
    expect(result.failedCount).toBe(0)
    expect(result.pruneComplete).toBe(true)
    expect(result.eligibleRemainingBytes).toBe(0)
  })

  it('B2：扫描快照后、unlink 前新建的实时读取租约跳过该候选（不计失败、字节入剩余），且继续淘汰其余未保护候选', async () => {
    await writeCacheFile('1-320000.mp3')
    await writeCacheFile('2-320000.mp3')
    await writeCacheFile('3-320000.mp3')
    const fakeDB = makeFakeDB([
      { id: 1, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 100 },
      { id: 2, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 200 },
      { id: 3, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 300 },
    ])
    // 裁剪开始时刻无任何租约（静态快照为空）；候选 1 的 unlink 执行期间，
    // 候选 2 被一次新的 getAudio 播放请求建立活动读取租约 —— 模拟异步扫描期间
    // 真实发生的并发开播。
    const liveLeases = new Set<string>()
    let unlinkCalls = 0
    const baseFS = makeFS({
      statSizes: {
        '1-320000.mp3': 600_000_000,
        '2-320000.mp3': 600_000_000,
        '3-320000.mp3': 600_000_000,
      },
    })
    const fsDep: AudioCachePruneFS = {
      ...baseFS,
      unlink: async filePath => {
        unlinkCalls += 1
        if (unlinkCalls === 1) liveLeases.add('2-320000.mp3')
        return baseFS.unlink(filePath)
      },
    }

    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      protectedFileNames: [],
      isProtected: name => liveLeases.has(name),
      fs: fsDep,
      db: fakeDB,
    })

    // 候选 1 正常淘汰；候选 2 因实时租约被跳过；候选 3 不受影响继续淘汰
    expect(result.deletedFiles).toEqual(['1-320000.mp3', '3-320000.mp3'])
    expect(result.failedFiles).toEqual([])
    expect(result.failedCount).toBe(0)
    expect(result.pruneComplete).toBe(true)
    // 被实时保护文件的字节如实计入剩余（600MB > 512MB 上限属预期：受保护文件保留）
    expect(result.eligibleRemainingBytes).toBe(600_000_000)

    const remaining = await fs.promises.readdir(cacheDir())
    expect(remaining).toEqual(['2-320000.mp3'])
    // 候选 2 的物理文件与 DB 行 100% 保留，其余行精准删除
    expect(fakeDB.state.rows).toEqual([
      { id: 2, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 200 },
    ])
    expect(fakeDB.state.deleteCalls).toEqual(
      expect.arrayContaining([
        { id: 1, level: 'exhigh' },
        { id: 3, level: 'exhigh' },
      ])
    )
  })

  it('B2 闭环：跳过新增租约的候选后继续淘汰直至真正达标（全量有序候选，非截断前缀）', async () => {
    await writeCacheFile('1-128000.mp3') // A 最旧
    await writeCacheFile('2-128000.mp3') // B 次旧
    await writeCacheFile('3-128000.mp3') // C 最新
    const fakeDB = makeFakeDB([
      { id: 1, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 100 },
      { id: 2, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 200 },
      { id: 3, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 300 },
    ])
    const MiB = 300 * 1024 * 1024
    // 删除 A 的 unlink 执行期间，B 被新的播放请求建立活动读取租约。
    // 旧截断前缀只含 [A]（900-300=600>512，再减 B 即达标）——会在跳过 B 后
    // 提前收工导致 C 不被淘汰；闭环要求基于全量有序候选继续淘汰 C 直至 <= 512MiB。
    const liveLeases = new Set<string>()
    let unlinkCalls = 0
    const baseFS = makeFS({
      statSizes: {
        '1-128000.mp3': MiB,
        '2-128000.mp3': MiB,
        '3-128000.mp3': MiB,
      },
    })
    const fsDep: AudioCachePruneFS = {
      ...baseFS,
      unlink: async filePath => {
        unlinkCalls += 1
        if (unlinkCalls === 1) liveLeases.add('2-128000.mp3')
        return baseFS.unlink(filePath)
      },
    }

    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      isProtected: name => liveLeases.has(name),
      fs: fsDep,
      db: fakeDB,
    })

    // A、C 被删除；B 因实时租约保留；剩余 300MiB <= 512MiB 真正达标
    expect(result.deletedFiles).toEqual(['1-128000.mp3', '3-128000.mp3'])
    expect(result.failedFiles).toEqual([])
    expect(result.failedCount).toBe(0)
    expect(result.eligibleRemainingBytes).toBe(MiB)
    expect(result.pruneComplete).toBe(true)

    const remaining = await fs.promises.readdir(cacheDir())
    expect(remaining).toEqual(['2-128000.mp3'])
    expect(fakeDB.state.rows).toEqual([
      { id: 2, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 200 },
    ])
  })

  it('B2 加固：在逐删前边界复核 await 期间新增读取租约，unlink 前同步复检并跳过该文件', async () => {
    await writeCacheFile('1-128000.mp3')
    await writeCacheFile('2-128000.mp3')
    const fakeDB = makeFakeDB([
      { id: 1, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 100 },
      { id: 2, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 200 },
    ])
    const MiB = 400 * 1024 * 1024
    const liveLeases = new Set<string>()
    let lstatCalls = 0
    const fsDep = makeFS({
      statSizes: {
        '1-128000.mp3': MiB,
        '2-128000.mp3': MiB,
      },
    })

    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      isProtected: name => liveLeases.has(name),
      fs: fsDep,
      boundaryFS: {
        lstat: async target => {
          lstatCalls += 1
          // 第 1 次 lstat 为扫描入口边界检查，第 2 次为首个候选（1-128000.mp3）删除前复核；
          // 模拟此时播放器并发建立 1-128000.mp3 的读取租约。
          if (lstatCalls === 2) liveLeases.add('1-128000.mp3')
          return fs.promises.lstat(target)
        },
      },
      db: fakeDB,
    })

    // 1-128000.mp3 在边界复核后被同步复检跳过；继续淘汰 2-128000.mp3 达标
    expect(result.deletedFiles).toEqual(['2-128000.mp3'])
    expect(result.failedFiles).toEqual([])
    expect(result.pruneComplete).toBe(true)
    expect(result.eligibleRemainingBytes).toBe(MiB)
    expect(await fs.promises.readdir(cacheDir())).toEqual(['1-128000.mp3'])
    expect(fakeDB.state.rows).toEqual([
      { id: 1, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 100 },
    ])
  })

  it('B3：audio_cache 为 junction/symlink 指向外部目录时执行器拒绝任何删除（边界外文件与 DB 行 100% 保留）', async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3playx-outside-'))
    try {
      fs.writeFileSync(path.join(outsideDir, '99-320000.mp3'), 'sentinel-audio')
      const fakeDB = makeFakeDB([
        { id: 99, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 10 },
      ])
      // Windows junction 免管理员权限；POSIX 用目录符号链接 —— 二者均须被边界校验拦截
      fs.symlinkSync(outsideDir, cacheDir(), process.platform === 'win32' ? 'junction' : 'dir')

      const result = await executeAudioCachePrune({
        userDataPath: harness.userData,
        limitMB: 512,
        // 注入 stat 使 eligible 总量 600MB > 512MB：若无边界防护，哨兵文件必被 unlink
        fs: makeFS({ statSizes: { '99-320000.mp3': 600_000_000 } }),
        db: fakeDB,
      })

      expect(result.deletedFiles).toEqual([])
      expect(result.failedFiles).toEqual([])
      expect(result.failedCount).toBe(1)
      expect(result.pruneComplete).toBe(false)
      // 边界外哨兵文件与 DB 行 100% 完整保留
      expect(fs.readFileSync(path.join(outsideDir, '99-320000.mp3'), 'utf8')).toBe(
        'sentinel-audio'
      )
      expect(fakeDB.state.rows).toEqual([
        { id: 99, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 10 },
      ])
      expect(fakeDB.state.deleteCalls).toEqual([])
    } finally {
      await fs.promises.rm(cacheDir(), { recursive: true, force: true })
      await fs.promises.rm(outsideDir, { recursive: true, force: true })
    }
  })

  it('B3 闭环：扫描与删除窗口期目录身份变为 unsafe → unlink 零调用、文件与 DB 行全部保留、pruneComplete=false', async () => {
    await writeCacheFile('10-320000.mp3')
    const fakeDB = makeFakeDB([
      { id: 10, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 10 },
    ])
    let unlinkCalls = 0
    const baseFS = makeFS({ statSizes: { '10-320000.mp3': 600_000_000 } })
    const fsDep: AudioCachePruneFS = {
      ...baseFS,
      unlink: async filePath => {
        unlinkCalls += 1
        return baseFS.unlink(filePath)
      },
    }
    // 首次扫描边界安全，第一次 unlink 前复核变 unsafe（模拟目录被替换为 junction）
    let lstatCalls = 0
    const result = await executeAudioCachePrune({
      userDataPath: harness.userData,
      limitMB: 512,
      fs: fsDep,
      boundaryFS: {
        lstat: async () => {
          lstatCalls += 1
          return (
            lstatCalls === 1
              ? { isSymbolicLink: () => false, isDirectory: () => true }
              : { isSymbolicLink: () => true, isDirectory: () => false }
          ) as fs.Stats
        },
        realpath: async p => p,
      },
      db: fakeDB,
    })

    expect(unlinkCalls).toBe(0)
    expect(result.deletedFiles).toEqual([])
    expect(result.failedCount).toBe(1)
    expect(result.pruneComplete).toBe(false)
    expect(result.boundaryUnsafe).toBe(true)
    expect(await fs.promises.readdir(cacheDir())).toEqual(['10-320000.mp3'])
    expect(fakeDB.state.rows).toEqual([
      { id: 10, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 10 },
    ])
  })
})

// ---------- verifyAudioCacheRootBoundary 契约 ----------

describe('verifyAudioCacheRootBoundary（真实临时目录）', () => {
  it('真实目录 → ok；目录不存在 → missing', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'r3playx-boundary-'))
    try {
      expect(await verifyAudioCacheRootBoundary(userData)).toEqual({ status: 'missing' })
      await fs.promises.mkdir(path.join(userData, AUDIO_CACHE_DIRNAME), { recursive: true })
      expect(await verifyAudioCacheRootBoundary(userData)).toEqual({ status: 'ok' })
    } finally {
      await fs.promises.rm(userData, { recursive: true, force: true })
    }
  })

  it('lstat 类型判断被绕过时，realpath 越界仍判 unsafe', async () => {
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'r3playx-boundary-'))
    try {
      const escaped = path.resolve(userData, '..', 'elsewhere', AUDIO_CACHE_DIRNAME)
      const result = await verifyAudioCacheRootBoundary(userData, {
        lstat: async () =>
          ({ isSymbolicLink: () => false, isDirectory: () => true }) as fs.Stats,
        realpath: async p => (p.endsWith(AUDIO_CACHE_DIRNAME) ? escaped : p),
      })
      expect(result.status).toBe('unsafe')
    } finally {
      await fs.promises.rm(userData, { recursive: true, force: true })
    }
  })
})

// ---------- cache.ts 串行协调器：并发交错线性化 ----------

const streamOf = (content: string) => Readable.from([Buffer.from(content)])

interface FakeReply {
  statusCode: number
  headers: Record<string, string>
  payload: unknown
  status(code: number): FakeReply
  header(key: string, value: string): FakeReply
  send(value: unknown): FakeReply
}

const makeReply = (): FakeReply => {
  const reply: FakeReply = {
    statusCode: 0,
    headers: {},
    payload: undefined,
    status(code: number) {
      this.statusCode = code
      return this
    },
    header(key: string, value: string) {
      this.headers[key] = value
      return this
    },
    send(value: unknown) {
      this.payload = value
      return this
    },
  }
  return reply
}

describe('cache.ts 一致性协调器（mock electron/db/store/log 引入真实模块）', () => {
  // vitest 0.26：在同一文件静态导入被 mock 的模块图可能绕过 mock，
  // 标准做法是在钩子内动态导入（vi.mock 已先行注册）。
  let cache: typeof import('../main/cache').default

  beforeEach(async () => {
    cache = (await import('../main/cache')).default
    await fs.promises.rm(cacheDir(), { recursive: true, force: true })
    harness.fakeDb.rows = []
    const calls = harness.fakeDb.calls
    calls.upsert = []
    calls.touch = []
    calls.deleteFileRows = []
    calls.deleteAudio = []
    calls.truncate = 0
    calls.vacuum = 0
    calls.findAll = 0
    harness.fakeStore.clear()
  })

  it('ClearAudioCache 之后，早于 Clear 开始的 setAudio 写入在 finalize 时放弃落盘（无回魂）', async () => {
    const stream = new PassThrough()
    const setPromise = cache.setAudio(stream, {
      id: 1,
      url: 'https://music.126.net/fake',
      level: 'exhigh',
    })
    stream.write(Buffer.from('partial-audio'))
    // 下载仍在进行（pipeline 未结束）时触发清空
    await cache.clearAudioCache()
    stream.end(Buffer.from('-rest'))
    await setPromise

    const files = await fs.promises.readdir(cacheDir())
    expect(files.filter(f => f.startsWith('1-'))).toHaveLength(0)
    expect(harness.fakeDb.calls.upsert.filter(u => u.id === 1)).toHaveLength(0)
    expect(harness.fakeDb.calls.truncate).toBeGreaterThan(0)
  })

  it('Clear 之后的新 setAudio 正常落盘并写库（临时名为 {id}-{uuid}.download）', async () => {
    await cache.clearAudioCache()
    await cache.setAudio(streamOf('fake-audio'), {
      id: 2,
      url: 'https://music.126.net/fake',
      level: 'exhigh',
    })
    const files = await fs.promises.readdir(cacheDir())
    expect(files).toContain('2-0.unknown') // 假内容元数据解析失败 → bitRate 0 + unknown
    expect(files.some(f => f.endsWith('.download'))).toBe(false)
    expect(harness.fakeDb.calls.upsert.some(u => u.id === 2 && u.level === 'exhigh')).toBe(true)
  })

  it('setAudio 与 setAudioCacheLimit 并发交错：两者都完成，文件落盘、设置持久化、互不损坏', async () => {
    const [result] = await Promise.all([
      cache.setAudioCacheLimit(512),
      cache.setAudio(streamOf('fake-audio'), {
        id: 3,
        url: 'https://music.126.net/fake',
        level: 'standard',
      }),
    ])
    expect(result.limitMB).toBe(512)
    expect(typeof result.cacheSize).toBe('string')
    expect(result.pruneComplete).toBe(true)
    expect(harness.fakeStore.get('audioCacheLimitMB')).toBe(512)
    const files = await fs.promises.readdir(cacheDir())
    expect(files).toContain('3-0.unknown')
  })

  it('setAudioCacheLimit 对非法值回落 null 并持久化（安全默认，不 reject）', async () => {
    const result = await cache.setAudioCacheLimit(513)
    expect(result.limitMB).toBeNull()
    expect(harness.fakeStore.get('audioCacheLimitMB')).toBeNull()
    expect(result.pruneComplete).toBe(true)
    expect(result.failedCount).toBe(0)
    expect(typeof result.cacheSize).toBe('string')
  })

  it('getAudioCacheLimit 读取路径强制 normalize：脏配置安全回落 null', async () => {
    harness.fakeStore.set('audioCacheLimitMB', 2048)
    expect(cache.getAudioCacheLimit()).toBe(2048)
    harness.fakeStore.set('audioCacheLimitMB', 513)
    expect(cache.getAudioCacheLimit()).toBeNull()
    harness.fakeStore.set('audioCacheLimitMB', '1024')
    expect(cache.getAudioCacheLimit()).toBeNull()
    harness.fakeStore.set('audioCacheLimitMB', Number.NaN)
    expect(cache.getAudioCacheLimit()).toBeNull()
  })

  it('clearAudioCache 仅删直接普通文件（含 .download），子目录不递归，全成功时 truncate + vacuum', async () => {
    harness.fakeDb.rows = [
      { id: 5, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 1 },
      { id: 6, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 1 }, // 孤儿行
    ]
    await writeCacheFile('5-320000.mp3', 'audio')
    await writeCacheFile('5-9f3d2c1e-7777-8888-9999-aaaaaaaaaaaa.download', 'temp')
    await fs.promises.mkdir(path.join(cacheDir(), 'nested'), { recursive: true })
    await fs.promises.writeFile(path.join(cacheDir(), 'nested', '7-1.mp3'), 'nested')

    await cache.clearAudioCache()

    const entries = await fs.promises.readdir(cacheDir(), { withFileTypes: true })
    const names = entries.map(e => e.name)
    expect(names).toContain('nested')
    expect(names).not.toContain('5-320000.mp3')
    expect(names.some(n => n.endsWith('.download'))).toBe(false)
    expect(await fs.promises.readdir(path.join(cacheDir(), 'nested'))).toEqual(['7-1.mp3'])
    expect(harness.fakeDb.calls.truncate).toBeGreaterThan(0)
    expect(harness.fakeDb.calls.vacuum).toBeGreaterThan(0)
  })

  it('B3：clearAudioCache 拒绝越过 junction/symlink 边界：外部文件、DB 行、truncate 全部不动', async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3playx-outside-'))
    try {
      fs.writeFileSync(path.join(outsideDir, '98-320000.mp3'), 'sentinel-audio')
      harness.fakeDb.rows = [
        { id: 98, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 1 },
      ]
      fs.symlinkSync(outsideDir, cacheDir(), process.platform === 'win32' ? 'junction' : 'dir')

      await cache.clearAudioCache()

      // 边界外哨兵文件与 DB 行 100% 完整保留；不 truncate、不 vacuum、不精准清行
      expect(fs.existsSync(path.join(outsideDir, '98-320000.mp3'))).toBe(true)
      expect(fs.readFileSync(path.join(outsideDir, '98-320000.mp3'), 'utf8')).toBe(
        'sentinel-audio'
      )
      expect(harness.fakeDb.rows).toHaveLength(1)
      expect(harness.fakeDb.calls.truncate).toBe(0)
      expect(harness.fakeDb.calls.vacuum).toBe(0)
      expect(harness.fakeDb.calls.deleteFileRows).toHaveLength(0)
    } finally {
      await fs.promises.rm(cacheDir(), { recursive: true, force: true })
      await fs.promises.rm(outsideDir, { recursive: true, force: true })
      harness.fakeDb.rows = []
    }
  })

  it('B3 闭环：setAudioCacheLimit 遇 junction 根目录 → 拒绝裁剪、cacheSize 回落 0 B 且零 getDirectorySize 访问', async () => {
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3playx-outside-'))
    try {
      fs.writeFileSync(path.join(outsideDir, '97-320000.mp3'), 'sentinel-audio')
      fs.symlinkSync(outsideDir, cacheDir(), process.platform === 'win32' ? 'junction' : 'dir')
      const dirSizeCallsBefore = harness.dirSizeCalls ?? 0

      const result = await cache.setAudioCacheLimit(512)

      expect(result.limitMB).toBe(512)
      expect(result.pruneComplete).toBe(false)
      expect(result.failedCount).toBe(1)
      expect(result.cacheSize).toBe('0 B')
      // 拒绝 unsafe 根目录后绝不以任何方式再触碰该目录
      expect(harness.dirSizeCalls ?? 0).toBe(dirSizeCallsBefore)
      // 边界外文件完好
      expect(fs.existsSync(path.join(outsideDir, '97-320000.mp3'))).toBe(true)
    } finally {
      await fs.promises.rm(cacheDir(), { recursive: true, force: true })
      await fs.promises.rm(outsideDir, { recursive: true, force: true })
      harness.fakeDb.rows = []
    }
  })

  it('unlink 执行期间的新 getAudio 按未命中返回，不读取旧文件或触碰元数据', async () => {
    const fileName = '10-128000.mp3'
    await writeCacheFile(fileName, 'audio')
    fs.truncateSync(path.join(cacheDir(), fileName), 600 * 1024 * 1024)

    const actualUnlink = fs.promises.unlink.bind(fs.promises)
    let notifyStarted!: () => void
    const started = new Promise<void>(resolve => {
      notifyStarted = resolve
    })
    let releaseUnlink = () => {}
    const unlinkSpy = vi.spyOn(fs.promises, 'unlink').mockImplementation(async file => {
      if (path.basename(file.toString()) === fileName) {
        notifyStarted()
        await new Promise<void>(resolve => {
          releaseUnlink = resolve
        })
      }
      return actualUnlink(file)
    })
    let pruning: Promise<unknown> | undefined
    try {
      pruning = cache.setAudioCacheLimit(512)
      await started

      const reply = makeReply()
      cache.getAudio(fileName, reply as unknown as FastifyReply)

      expect(reply.statusCode).toBe(404)
      expect(reply.payload).toEqual({ error: 'Audio not found' })
      expect(harness.fakeDb.calls.touch).toHaveLength(0)

      releaseUnlink()
      await pruning
      expect(fs.existsSync(path.join(cacheDir(), fileName))).toBe(false)
    } finally {
      releaseUnlink()
      if (pruning) await pruning
      unlinkSpy.mockRestore()
    }
  })

  it('getAudio 命中时按物理文件键触碰 queriedAt，不波及其他档位', async () => {
    harness.fakeDb.rows = [
      { id: 7, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 1 },
      { id: 7, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 1 },
    ]
    await writeCacheFile('7-320000.mp3', 'hello')
    const reply = makeReply()
    cache.getAudio('7-320000.mp3', reply as unknown as FastifyReply)
    expect(reply.statusCode).toBe(200)
    const stream = reply.payload as fs.ReadStream
    const content = await new Promise<string>((resolve, reject) => {
      let data = ''
      stream.on('data', chunk => (data += chunk.toString()))
      stream.on('end', () => resolve(data))
      stream.on('error', reject)
    })
    expect(content).toBe('hello')
    expect(harness.fakeDb.calls.touch).toHaveLength(1)
    expect(harness.fakeDb.calls.touch[0]).toEqual([7, 320000, 'mp3', expect.any(Number)])
    expect(harness.fakeDb.calls.deleteFileRows).toHaveLength(0)
  })

  it('getAudio 文件丢失时仅清理该物理文件的行，同 id 其他档位行保留', async () => {
    harness.fakeDb.rows = [
      { id: 8, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 1 },
      { id: 8, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 1 },
    ]
    const reply = makeReply()
    cache.getAudio('8-320000.mp3', reply as unknown as FastifyReply)
    expect(reply.statusCode).toBe(404)
    expect(harness.fakeDb.calls.deleteFileRows).toEqual([[8, 320000, 'mp3']])
    expect(harness.fakeDb.rows).toEqual([
      { id: 8, level: 'exhigh', bitRate: 128000, format: 'mp3', queriedAt: 1 },
    ])
  })

  it('getAudio 对非法 Range 返回 416，仍先触碰 queriedAt，不持有读取租约', async () => {
    harness.fakeDb.rows = [
      { id: 9, level: 'exhigh', bitRate: 320000, format: 'mp3', queriedAt: 1 },
    ]
    await writeCacheFile('9-320000.mp3', 'hello')
    const reply = makeReply()
    cache.getAudio('9-320000.mp3', reply as unknown as FastifyReply, 'bytes=99-100')
    expect(reply.statusCode).toBe(416)
    expect(reply.headers['Content-Range']).toBe('bytes */5')
    expect(harness.fakeDb.calls.touch).toHaveLength(1)
    expect(reply.payload).toEqual({ error: 'Requested range not satisfiable' })
  })
})
