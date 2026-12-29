import fs from 'fs'
import path from 'path'
import log from '../log'
import { AUDIO_CACHE_DIRNAME, resolveCacheAudioPath } from './cacheAudioPath'

/**
 * 桌面端音频缓存容量上限的预设档位（MB）。
 * 严格白名单：除 null（不限制）外仅接受这五个整数。
 */
export const AUDIO_CACHE_LIMIT_PRESETS_MB = [512, 1024, 2048, 4096, 8192] as const

export type AudioCacheLimitMB = (typeof AUDIO_CACHE_LIMIT_PRESETS_MB)[number] | null

/**
 * 严格白名单校验：仅接受 null 或五个预设整数。
 * 数字字符串、0、负数、非预设值、NaN/Infinity、损坏值一律回落 null
 * （安全默认：宁可不自动删，绝不因脏配置误清缓存）。
 */
export function normalizeAudioCacheLimitMB(value: unknown): AudioCacheLimitMB {
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  return (AUDIO_CACHE_LIMIT_PRESETS_MB as readonly number[]).includes(value)
    ? (value as AudioCacheLimitMB)
    : null
}

/** limitMB → limitBytes；null（不限制）→ null */
export function audioCacheLimitMBToBytes(limitMB: AudioCacheLimitMB): number | null {
  return limitMB === null ? null : limitMB * 1024 * 1024
}

// 必须与 utils/cacheAudioPath.ts 的 CACHE_AUDIO_FILENAME_PATTERN 保持同步：
// {数字id}-{数字码率}.{枚举扩展名}。白名单外文件名（含 *.download 临时文件）
// 一律返回 null，调用方必须拒绝任何文件系统操作。
const CACHE_AUDIO_FILE_PATTERN = /^(\d+)-(\d+)\.(mp3|ogg|m4a|flac|opus|unknown)$/

export interface ParsedCacheAudioFileName {
  id: number
  bitRate: number
  format: string
}

/** 按白名单格式解析缓存音频文件名；不合法返回 null */
export function parseCacheAudioFileName(
  fileName: string
): ParsedCacheAudioFileName | null {
  if (typeof fileName !== 'string' || fileName.length === 0) return null
  const match = CACHE_AUDIO_FILE_PATTERN.exec(fileName)
  if (!match) return null
  const id = Number(match[1])
  const bitRate = Number(match[2])
  if (!Number.isSafeInteger(id) || !Number.isSafeInteger(bitRate)) return null
  return { id, bitRate, format: match[3] }
}

export interface AudioCacheEvictionFile {
  fileName: string
  sizeBytes: number
}

export interface AudioCacheEvictionRow {
  id: number
  level: string
  bitRate: number
  format: string
  queriedAt: number
}

export interface AudioCacheEvictionCandidate {
  fileName: string
  sizeBytes: number
  /** 该物理文件关联的全部 (id, level) 行；孤儿文件为空数组 */
  rows: Array<{ id: number; level: string }>
}

export interface AudioCacheEvictionPlan {
  candidates: AudioCacheEvictionCandidate[]
  /** 计划全部删除成功后的剩余 eligible 字节数（执行器按实际 unlink 结果再校正） */
  plannedRemainingBytes: number
}

const compareFileName = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0

/**
 * 纯函数 LRU 裁剪计划（不含任何 IO）：
 *  1. limitBytes === null（不限制）→ 空删除集；
 *  2. 过滤非白名单文件、忽略非法 sizeBytes（非有限/负数）；
 *  3. 合法物理文件总字节数 <= limitBytes → 空删除集；
 *  4. protectedFileNames（刚落盘文件 + 活动流式读取文件）永不入选；
 *  5. 先淘汰孤儿文件（无合法 DB 行映射），按 fileName ASC 稳定排序；
 *  6. 再按 max(queriedAt) ASC（非法/NaN 时间戳按 0 兜底）、fileName ASC 依次淘汰，
 *     直至剩余 eligible 字节数 <= limitBytes 或无可删非保护文件。
 * 同一物理文件对应多 (id, level) 行只计一次字节，淘汰时同删全部关联行。
 */
export function planAudioCacheEviction(input: {
  limitBytes: number | null
  files: AudioCacheEvictionFile[]
  rows: AudioCacheEvictionRow[]
  protectedFileNames?: Iterable<string>
}): AudioCacheEvictionPlan {
  const { limitBytes, files, rows, protectedFileNames } = input

  const protectedSet = new Set<string>(protectedFileNames ?? [])

  // 2) 仅保留白名单文件名 + 有效 sizeBytes 的 eligible 文件
  const eligibleFiles: AudioCacheEvictionFile[] = []
  for (const file of files) {
    if (!parseCacheAudioFileName(file.fileName)) continue
    const size = file.sizeBytes
    if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) continue
    eligibleFiles.push({ fileName: file.fileName, sizeBytes: size })
  }
  const totalBytes = eligibleFiles.reduce((sum, file) => sum + file.sizeBytes, 0)

  // 1) / 3) 不限制或未超限：空删除集
  if (limitBytes === null || !Number.isFinite(limitBytes) || limitBytes < 0) {
    return { candidates: [], plannedRemainingBytes: totalBytes }
  }
  if (totalBytes <= limitBytes) {
    return { candidates: [], plannedRemainingBytes: totalBytes }
  }

  // fileName -> 关联行（仅白名单合法 fileName 参与映射）
  const rowsByFileName = new Map<string, AudioCacheEvictionRow[]>()
  for (const row of rows) {
    const fileName = `${row.id}-${row.bitRate}.${row.format}`
    if (!parseCacheAudioFileName(fileName)) continue
    const list = rowsByFileName.get(fileName)
    if (list) list.push(row)
    else rowsByFileName.set(fileName, [row])
  }

  // 5) / 6) 分区并稳定排序
  const orphans: AudioCacheEvictionFile[] = []
  const withRows: Array<{
    fileName: string
    sizeBytes: number
    maxQueriedAt: number
    rows: Array<{ id: number; level: string }>
  }> = []
  for (const file of eligibleFiles) {
    if (protectedSet.has(file.fileName)) continue
    const mapped = rowsByFileName.get(file.fileName)
    if (!mapped || mapped.length === 0) {
      orphans.push(file)
      continue
    }
    let maxQueriedAt = 0
    for (const row of mapped) {
      const queriedAt =
        typeof row.queriedAt === 'number' && Number.isFinite(row.queriedAt)
          ? row.queriedAt
          : 0
      if (queriedAt > maxQueriedAt) maxQueriedAt = queriedAt
    }
    withRows.push({
      fileName: file.fileName,
      sizeBytes: file.sizeBytes,
      maxQueriedAt,
      rows: mapped.map(({ id, level }) => ({ id, level })),
    })
  }
  orphans.sort((a, b) => compareFileName(a.fileName, b.fileName))
  withRows.sort((a, b) => {
    if (a.maxQueriedAt !== b.maxQueriedAt) return a.maxQueriedAt - b.maxQueriedAt
    return compareFileName(a.fileName, b.fileName)
  })

  const candidates: AudioCacheEvictionCandidate[] = []
  let remainingBytes = totalBytes
  for (const orphan of orphans) {
    if (remainingBytes <= limitBytes) break
    candidates.push({ fileName: orphan.fileName, sizeBytes: orphan.sizeBytes, rows: [] })
    remainingBytes -= orphan.sizeBytes
  }
  for (const item of withRows) {
    if (remainingBytes <= limitBytes) break
    candidates.push({ fileName: item.fileName, sizeBytes: item.sizeBytes, rows: item.rows })
    remainingBytes -= item.sizeBytes
  }

  return { candidates, plannedRemainingBytes: remainingBytes }
}

/** 执行器注入的文件系统子集（测试可注入假 stat/unlink 复现 Windows EBUSY/EPERM） */
export interface AudioCachePruneFS {
  readdir(dir: string, options: { withFileTypes: true }): Promise<fs.Dirent[]>
  stat(filePath: string): Promise<{ size: number }>
  unlink(filePath: string): Promise<void>
}

/** 执行器注入的 DB 子集（测试用 fake DB） */
export interface AudioCachePruneDB {
  findAllAudio(): AudioCacheEvictionRow[]
  deleteAudio(id: number, level: string): void
}

export interface AudioCachePruneDeps {
  userDataPath: string
  limitMB: AudioCacheLimitMB
  /** 裁剪开始时的静态保护快照（刚落盘文件 + 当时的活动读取租约） */
  protectedFileNames?: Iterable<string>
  /** 实时保护判定：与 protectedFileNames 叠加，在每次 unlink 前调用 */
  isProtected?: (fileName: string) => boolean
  fs?: AudioCachePruneFS
  db: AudioCachePruneDB
  resolvePath?: (userDataPath: string, fileName: string) => string | null
}

export interface AudioCachePruneResult {
  limitMB: AudioCacheLimitMB
  /** 成功 unlink（或 ENOENT，视为已清理）的文件名 */
  deletedFiles: string[]
  /** 因 EBUSY/EPERM/EACCES 等锁定错误保留的文件名 */
  failedFiles: string[]
  failedCount: number
  /** 无任何文件因锁定/错误保留时为 true */
  pruneComplete: boolean
  /** 按实际 unlink 结果校正后的剩余 eligible 字节数 */
  eligibleRemainingBytes: number
}

const defaultFS: AudioCachePruneFS = {
  readdir: (dir, options) => fs.promises.readdir(dir, options),
  stat: filePath => fs.promises.stat(filePath),
  unlink: filePath => fs.promises.unlink(filePath),
}

const hasErrnoCode = (error: unknown, codes: string[]): boolean => {
  if (!(error instanceof Error) || !('code' in error)) return false
  const code = (error as NodeJS.ErrnoException).code
  return typeof code === 'string' && codes.includes(code)
}

/** 边界校验可注入的 fs 子集（默认走 fs.promises；测试可注入假实现） */
export interface AudioCacheBoundaryFS {
  lstat(filePath: string): Promise<fs.Stats>
  realpath(filePath: string): Promise<string>
}

export type AudioCacheRootBoundaryResult =
  | { status: 'ok' }
  | { status: 'missing' }
  | { status: 'unsafe'; reason: string }

const defaultBoundaryFS: AudioCacheBoundaryFS = {
  lstat: filePath => fs.promises.lstat(filePath),
  realpath: async filePath => fs.promises.realpath(filePath),
}

/**
 * audio_cache 根目录物理边界校验（在任何 readdir / unlink 之前调用）：
 *  1. lstat(cacheDir)：ENOENT → missing（视为空缓存）；isSymbolicLink() 或
 *     !isDirectory() → unsafe（防御 symlink / Windows junction 把清理引到
 *     userData 之外的外部目录，如 downloads）；
 *  2. realpath(userDataPath) 与 realpath(cacheDir) 必须保持
 *     path.relative 非空、不以 '..' 开头且非绝对路径（真实路径必须落在
 *     userData 之内），否则 unsafe —— lstat 类型判断被绕过时的第二道防线。
 */
export async function verifyAudioCacheRootBoundary(
  userDataPath: string,
  fsOps: Partial<AudioCacheBoundaryFS> = {}
): Promise<AudioCacheRootBoundaryResult> {
  const lstat = fsOps.lstat ?? defaultBoundaryFS.lstat
  const realpath = fsOps.realpath ?? defaultBoundaryFS.realpath
  const cacheDir = path.resolve(userDataPath, AUDIO_CACHE_DIRNAME)

  let stats: fs.Stats
  try {
    stats = await lstat(cacheDir)
  } catch (error) {
    if (hasErrnoCode(error, ['ENOENT'])) return { status: 'missing' }
    throw error
  }
  if (stats.isSymbolicLink() || !stats.isDirectory()) {
    return {
      status: 'unsafe',
      reason: `audio_cache root is not a real directory (symbolicLink=${stats.isSymbolicLink()}, directory=${stats.isDirectory()})`,
    }
  }

  const realUserDataPath = await realpath(userDataPath)
  const realCacheDir = await realpath(cacheDir)
  const relative = path.relative(realUserDataPath, realCacheDir)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return {
      status: 'unsafe',
      reason: `audio_cache resolves outside userData: ${realCacheDir}`,
    }
  }
  return { status: 'ok' }
}

/**
 * 真实磁盘/DB 裁剪执行器（依赖全部可注入）：
 *  - 任何 readdir / unlink 前先 verifyAudioCacheRootBoundary：unsafe 立即记
 *    错误日志并拒绝一切文件删除与 DB 删除（failedCount=1, pruneComplete=false）；
 *  - 扫描 audio_cache 根目录，仅处理直接普通文件（dirent.isFile()，
 *    不递归、不跟随符号链接）；
 *  - 每次 unlink 前依次执行 isProtected 实时判定（与 protectedFileNames
 *    快照叠加：裁剪期间 getAudio 新建的活动读取租约必须跳过该候选）与
 *    resolveCacheAudioPath 白名单校验（resolvePath 可注入）；
 *  - 被实时判定保护的候选：不 unlink、不删 DB 行、不计 failedCount，
 *    字节计入 eligibleRemainingBytes，并继续评估后续未受保护的候选；
 *  - ENOENT → 视为已清理并同步删除对应 DB 行；EBUSY/EPERM/EACCES → 保留 DB 行并计数；
 *  - 单文件失败不影响其余文件，pruneComplete 仅在零失败时为 true。
 */
export async function executeAudioCachePrune(
  deps: AudioCachePruneDeps
): Promise<AudioCachePruneResult> {
  const {
    userDataPath,
    limitMB: rawLimitMB,
    protectedFileNames,
    isProtected,
    fs: fsDep = defaultFS,
    db,
    resolvePath = resolveCacheAudioPath,
  } = deps

  // 纵深防御：即使注入方直接传入未校验值（如 store 直读结果），也统一 normalize
  const limitMB = normalizeAudioCacheLimitMB(rawLimitMB)

  // 物理边界先行：symlink / Windows junction / realpath 越界时拒绝一切删除
  const boundary = await verifyAudioCacheRootBoundary(userDataPath)
  if (boundary.status === 'unsafe') {
    log.error(`[cache] audio prune aborted: unsafe audio_cache boundary: ${boundary.reason}`)
    return {
      limitMB,
      deletedFiles: [],
      failedFiles: [],
      failedCount: 1,
      pruneComplete: false,
      eligibleRemainingBytes: 0,
    }
  }

  const cacheDir = path.resolve(userDataPath, AUDIO_CACHE_DIRNAME)

  let entries: fs.Dirent[]
  try {
    entries = await fsDep.readdir(cacheDir, { withFileTypes: true })
  } catch (error) {
    if (hasErrnoCode(error, ['ENOENT'])) {
      // 目录不存在：视为空缓存，无需裁剪
      return {
        limitMB,
        deletedFiles: [],
        failedFiles: [],
        failedCount: 0,
        pruneComplete: true,
        eligibleRemainingBytes: 0,
      }
    }
    throw error
  }

  const files: AudioCacheEvictionFile[] = []
  for (const entry of entries) {
    // 安全红线：仅直接普通文件，不递归、不跟随符号链接
    if (!entry.isFile()) continue
    let size: number
    try {
      size = (await fsDep.stat(path.join(cacheDir, entry.name))).size
    } catch {
      // 统计期间被并发清理或锁定：跳过该条目
      continue
    }
    files.push({ fileName: entry.name, sizeBytes: size })
  }

  const plan = planAudioCacheEviction({
    limitBytes: audioCacheLimitMBToBytes(limitMB),
    files,
    rows: db.findAllAudio(),
    protectedFileNames,
  })

  const deletedFiles: string[] = []
  const failedFiles: string[] = []
  let failedBytes = 0
  let protectedBytes = 0

  for (const candidate of plan.candidates) {
    // B2：扫描快照后、unlink 前实时判定 —— 裁剪期间 getAudio 新建的活动
    // 读取租约必须跳过该候选：不 unlink、不删 DB 行、不计 failedCount，
    // 字节计入剩余，并继续评估后续未受保护的候选文件。
    if (isProtected?.(candidate.fileName)) {
      protectedBytes += candidate.sizeBytes
      continue
    }
    // 红线：unlink 前再次走白名单校验，绝不删白名单外文件
    const target = resolvePath(userDataPath, candidate.fileName)
    if (!target) {
      failedFiles.push(candidate.fileName)
      failedBytes += candidate.sizeBytes
      continue
    }
    try {
      await fsDep.unlink(target)
    } catch (error) {
      if (!hasErrnoCode(error, ['ENOENT'])) {
        // Windows EBUSY/EPERM/EACCES 等：保留 DB 行并计数
        failedFiles.push(candidate.fileName)
        failedBytes += candidate.sizeBytes
        continue
      }
      // ENOENT：文件已不存在，视为清理成功，同样要清对应 DB 行
    }
    deletedFiles.push(candidate.fileName)
    for (const row of candidate.rows) {
      db.deleteAudio(row.id, row.level)
    }
  }

  const failedCount = failedFiles.length
  return {
    limitMB,
    deletedFiles,
    failedFiles,
    failedCount,
    pruneComplete: failedCount === 0,
    eligibleRemainingBytes: plan.plannedRemainingBytes + failedBytes + protectedBytes,
  }
}
