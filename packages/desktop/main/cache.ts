import { db, Tables } from './db'
import type { FetchTracksResponse } from '@/shared/api/Track'
import { app } from 'electron'
import log from './log'
import fs from 'fs'
import path from 'path'
import { pipeline } from 'stream/promises'
import { randomUUID } from 'crypto'
import * as musicMetadata from 'music-metadata'
import prettyBytes from 'pretty-bytes'
import { CacheAPIs, CacheAPIsParams } from '@/shared/CacheAPIs'
import { TablesStructures } from './db'
import { FastifyReply } from 'fastify'
import store from './store'
import { AUDIO_CACHE_DIRNAME, resolveCacheAudioPath } from './utils/cacheAudioPath'
import { parseRangeHeader } from './utils/audioRange'
import { getDirectorySize } from './utils/dirSize'
import {
  AudioCacheEvictionRow,
  AudioCachePruneDB,
  AudioCachePruneFS,
  AudioCacheLimitMB,
  executeAudioCachePrune,
  normalizeAudioCacheLimitMB,
  parseCacheAudioFileName,
  verifyAudioCacheRootBoundary,
} from './utils/audioCacheEviction'

log.info('[electron] cache.ts')

const isErrno = (error: unknown, code: string): boolean => {
  if (!(error instanceof Error) || !('code' in error)) return false
  return (error as NodeJS.ErrnoException).code === code
}

class Cache {
  /**
   * 单一异步串行协调器：保护 setAudio finalize（rename+upsert+prune）、
   * setAudioCacheLimit（set+prune）、clearAudioCache（删除+清行）三类临界区，
   * 保证三者之间线性化（无脏行、无 Clear 后旧写入回魂）。
   */
  private audioQueue: Promise<unknown> = Promise.resolve()

  /** 单调递增代际号：ClearAudioCache 入队后 +1，早于 Clear 开始的 setAudio
   *  finalize 发现代际过期即放弃落盘并清理自身临时文件 */
  private clearGeneration = 0

  /** 活动流式读取租约：fileName -> 引用计数；LRU 裁剪跳过所有计数 > 0 的文件 */
  private activeAudioReads = new Map<string, number>()

  /** unlink 执行期间的文件：读取入口按未命中处理，禁止新租约进入旧文件 */
  private pendingAudioDeletions = new Set<string>()

  constructor() {
    //
  }

  /** 串行队列入口：task 在前序任务完成后执行；队列本身永不因 task 失败而中断 */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.audioQueue.then(() => task())
    this.audioQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private acquireAudioRead(fileName: string) {
    this.activeAudioReads.set(fileName, (this.activeAudioReads.get(fileName) ?? 0) + 1)
  }

  private releaseAudioRead(fileName: string) {
    const count = this.activeAudioReads.get(fileName)
    if (count === undefined) return
    if (count <= 1) this.activeAudioReads.delete(fileName)
    else this.activeAudioReads.set(fileName, count - 1)
  }

  private activeAudioReadsSnapshot(): Set<string> {
    return new Set(this.activeAudioReads.keys())
  }

  private audioPruneFS(): AudioCachePruneFS {
    return {
      readdir: (dir, options) => fs.promises.readdir(dir, options),
      stat: filePath => fs.promises.stat(filePath),
      unlink: filePath => fs.promises.unlink(filePath),
    }
  }

  private audioPruneDB(): AudioCachePruneDB {
    return {
      findAllAudio: () => db.findAll(Tables.Audio) as AudioCacheEvictionRow[],
      deleteAudio: (id, level) => {
        db.deleteAudio(id, level)
      },
    }
  }

  /** 自动 LRU 裁剪；limitMB 为 null（不限制）时直接早退，跳过目录遍历/stat */
  private async pruneAudioCache(protectedExtra?: ReadonlySet<string>): Promise<void> {
    const limitMB = normalizeAudioCacheLimitMB(store.get('audioCacheLimitMB'))
    if (limitMB === null) return
    const protectedFileNames = this.activeAudioReadsSnapshot()
    if (protectedExtra) {
      for (const name of protectedExtra) protectedFileNames.add(name)
    }
    await executeAudioCachePrune({
      userDataPath: app.getPath('userData'),
      limitMB,
      protectedFileNames,
      // B2：静态快照只覆盖裁剪开始时刻；异步扫描期间 getAudio 新建的租约
      // 由实时回调判定，unlink 前逐候选复核
      isProtected: name => protectedFileNames.has(name) || this.activeAudioReads.has(name),
      deletingFileNames: this.pendingAudioDeletions,
      fs: this.audioPruneFS(),
      db: this.audioPruneDB(),
    })
  }

  async set(api: string, data: any, query: any = {}) {
    switch (api) {
      case CacheAPIs.UserPlaylist:
      case CacheAPIs.UserAccount:
      case CacheAPIs.Personalized:
      case CacheAPIs.RecommendResource:
      case CacheAPIs.UserAlbums:
      case CacheAPIs.UserArtists:
      case CacheAPIs.ListenedRecords:
      case CacheAPIs.Likelist: {
        if (!data) return
        db.upsert(Tables.AccountData, {
          id: api,
          json: JSON.stringify(data),
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.Track: {
        const res = data as FetchTracksResponse
        if (!res.songs) return
        const tracks = res.songs.map(t => ({
          id: t.id,
          json: JSON.stringify(t),
          updatedAt: Date.now(),
        }))
        db.upsertMany(Tables.Track, tracks)
        break
      }
      case CacheAPIs.Unblock: {
        if (!data.id || !data.url) return
        db.upsert(Tables.Unblock, {
          id: data.id,
          json: JSON.stringify(data),
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.Album: {
        if (!data.album) return
        data.album.songs = data.songs
        db.upsert(Tables.Album, {
          id: data.album.id,
          json: JSON.stringify(data.album),
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.Playlist: {
        if (!data.playlist) return
        db.upsert(Tables.Playlist, {
          id: data.playlist.id,
          json: JSON.stringify(data),
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.Artist: {
        if (!data.artist) return
        db.upsert(Tables.Artist, {
          id: data.artist.id,
          json: JSON.stringify(data),
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.ArtistAlbum: {
        if (!data.hotAlbums) return
        db.createMany(
          Tables.Album,
          data.hotAlbums.map((a: Album) => ({
            id: a.id,
            json: JSON.stringify(a),
            updatedAt: Date.now(),
          }))
        )
        const modifiedData = {
          ...data,
          hotAlbums: data.hotAlbums.map((a: Album) => a.id),
        }
        db.upsert(Tables.ArtistAlbum, {
          id: data.artist.id,
          json: JSON.stringify(modifiedData),
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.Lyric: {
        if (!data.lrc) return
        db.upsert(Tables.Lyrics, {
          id: query.id,
          json: JSON.stringify(data),
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.CoverColor: {
        if (!data.id || !data.color) return
        if (/^#([a-fA-F0-9]){3}$|[a-fA-F0-9]{6}$/.test(data.color) === false) {
          return
        }
        db.upsert(Tables.CoverColor, {
          id: data.id,
          color: data.color,
          queriedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.AppleMusicAlbum: {
        if (!data.id) return
        db.upsert(Tables.AppleMusicAlbum, {
          id: data.id,
          json: data.album ? JSON.stringify(data.album) : 'no',
          updatedAt: Date.now(),
        })
        break
      }
      case CacheAPIs.AppleMusicArtist: {
        if (!data) return
        db.upsert(Tables.AppleMusicArtist, {
          id: data.id,
          json: data.artist ? JSON.stringify(data.artist) : 'no',
          updatedAt: Date.now(),
        })
        break
      }
    }
  }

  get<T extends keyof CacheAPIsParams>(api: T, params: any): any {
    switch (api) {
      case CacheAPIs.UserPlaylist:
      case CacheAPIs.UserAccount:
      case CacheAPIs.Personalized:
      case CacheAPIs.RecommendResource:
      case CacheAPIs.UserArtists:
      case CacheAPIs.ListenedRecords:
      case CacheAPIs.Likelist: {
        const data = db.find(Tables.AccountData, api)
        if (data?.json) return JSON.parse(data.json)
        break
      }
      case CacheAPIs.Track: {
        const ids: number[] = params?.ids.split(',').map((id: string) => Number(id))
        if (ids.length === 0) return

        if (ids.includes(NaN)) return

        const tracksRaw = db.findMany(Tables.Track, ids)

        if (tracksRaw.length !== ids.length) {
          return
        }
        const tracks = ids.map(id => {
          const track = tracksRaw.find(t => t.id === Number(id)) as any
          return JSON.parse(track.json)
        })
        return {
          code: 200,
          songs: tracks,
          privileges: {},
        }
      }
      case CacheAPIs.Unblock: {
        if (isNaN(Number(params?.id))) return
        const data = db.find(Tables.Unblock, Number(params.id))
        if (data?.json)
          // 与 /song/url/v1 消费方期望的形状一致：{ code, data: [{ url, ... }] }
          return {
            code: 200,
            data: [JSON.parse(data.json)],
          }
        break
      }
      case CacheAPIs.Album: {
        if (isNaN(Number(params?.id))) return
        const data = db.find(Tables.Album, params.id)
        if (data?.json)
          return {
            resourceState: true,
            songs: [],
            code: 200,
            album: JSON.parse(data.json),
          }
        break
      }
      case CacheAPIs.Playlist: {
        if (isNaN(Number(params?.id))) return
        const data = db.find(Tables.Playlist, params.id)
        if (data?.json) return JSON.parse(data.json)
        break
      }
      case CacheAPIs.Artist: {
        if (isNaN(Number(params?.id))) return
        const data = db.find(Tables.Artist, params.id)
        const fromAppleData = db.find(Tables.AppleMusicArtist, params.id)
        const fromApple = fromAppleData?.json && JSON.parse(fromAppleData.json)
        const fromNetease = data?.json && JSON.parse(data.json)
        if (fromNetease && fromApple && fromApple !== 'no') {
          fromNetease.artist.img1v1Url = fromApple.attributes.artwork.url
          fromNetease.artist.briefDesc = fromApple.attributes.artistBio
        }
        return fromNetease ? fromNetease : undefined
      }
      case CacheAPIs.ArtistAlbum: {
        if (isNaN(Number(params?.id))) return

        const artistAlbumsRaw = db.find(Tables.ArtistAlbum, params.id)
        if (!artistAlbumsRaw?.json) return
        const artistAlbums = JSON.parse(artistAlbumsRaw.json)

        const albumsRaw = db.findMany(Tables.Album, artistAlbums.hotAlbums)
        if (albumsRaw.length !== artistAlbums.hotAlbums.length) return
        const albums = albumsRaw.map(a => JSON.parse(a.json))

        artistAlbums.hotAlbums = artistAlbums.hotAlbums.map((id: number) =>
          albums.find(a => a.id === id)
        )
        return artistAlbums
      }
      case CacheAPIs.Lyric: {
        if (isNaN(Number(params?.id))) return
        const data = db.find(Tables.Lyrics, params.id)
        if (data?.json) return JSON.parse(data.json)
        break
      }
      case CacheAPIs.CoverColor: {
        if (isNaN(Number(params?.id))) return
        return db.find(Tables.CoverColor, params.id)?.color
      }
      case CacheAPIs.Artist: {
        if (!params.ids?.length) return
        const artists = db.findMany(Tables.Artist, params.ids)
        if (artists.length !== params.ids.length) return
        const result = artists.map(a => JSON.parse(a.json))
        result.sort((a, b) => {
          const indexA: number = params.ids.indexOf(a.artist.id)
          const indexB: number = params.ids.indexOf(b.artist.id)
          return indexA - indexB
        })
        return result
      }
      case CacheAPIs.AppleMusicAlbum: {
        if (isNaN(Number(params?.id))) return
        const data = db.find(Tables.AppleMusicAlbum, params.id)
        if (data?.json && data.json !== 'no') return JSON.parse(data.json)
        break
      }
      case CacheAPIs.AppleMusicArtist: {
        if (isNaN(Number(params?.id))) return
        const data = db.find(Tables.AppleMusicArtist, params.id)
        if (data?.json && data.json !== 'no') return JSON.parse(data.json)
        break
      }
    }
  }

  /**
   * 流式返回缓存的音频文件，支持真实 Range 请求（Howler/HTMLAudio 依赖
   * 206 分段做进度拖拽）。路径安全校验先于任何 fs 操作。
   * queriedAt 触碰与丢失清理均按物理文件键 (id, bitRate, format) 精确执行，
   * 同曲目多档位/多物理文件互不污染；活动读取持有租约，LRU 裁剪不删正在读取的文件。
   */
  getAudio(fileName: string, reply: FastifyReply, rangeHeader?: string) {
    const filePath = resolveCacheAudioPath(app.getPath('userData'), fileName)
    const parsed = parseCacheAudioFileName(fileName)
    if (!filePath || !parsed) {
      return reply.status(400).send({ error: 'Invalid filename' })
    }
    if (this.pendingAudioDeletions.has(fileName)) {
      return reply.status(404).send({ error: 'Audio not found' })
    }
    const { id, bitRate, format } = parsed

    let size: number
    try {
      size = fs.statSync(filePath).size
    } catch {
      // 表里有记录但文件已丢失 —— 精准清掉该物理文件的行，按未命中处理
      db.deleteAudioFileRows(id, bitRate, format)
      return reply.status(404).send({ error: 'Audio not found' })
    }
    if (size === 0) {
      db.deleteAudioFileRows(id, bitRate, format)
      try {
        fs.unlinkSync(filePath)
      } catch {
        /* ignore */
      }
      return reply.status(404).send({ error: 'Audio not found' })
    }

    // 命中即触碰 queriedAt（物理文件级，作为 LRU 依据）
    db.touchAudioFile(id, bitRate, format, Date.now())

    const range = parseRangeHeader(rangeHeader, size)
    if (range === 'invalid') {
      return reply
        .status(416)
        .header('Content-Range', `bytes */${size}`)
        .send({ error: 'Requested range not satisfiable' })
    }

    // 活动读取租约：close/error 时释放；error 监听避免未捕获异常
    this.acquireAudioRead(fileName)
    let released = false
    const release = () => {
      if (released) return
      released = true
      this.releaseAudioRead(fileName)
    }
    let stream: fs.ReadStream
    try {
      stream =
        range === null
          ? fs.createReadStream(filePath)
          : fs.createReadStream(filePath, { start: range.start, end: range.end })
    } catch (error) {
      release()
      throw error
    }
    stream.once('close', release)
    stream.once('error', error => {
      release()
      log.error(`[cache] audio stream error for ${fileName}: ${error}`)
    })

    if (range === null) {
      return reply
        .status(200)
        .header('Accept-Ranges', 'bytes')
        .header('Content-Length', size)
        .header('Content-Type', 'application/octet-stream')
        .send(stream)
    }
    return reply
      .status(206)
      .header('Accept-Ranges', 'bytes')
      .header('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
      .header('Content-Length', range.end - range.start + 1)
      .header('Content-Type', 'application/octet-stream')
      .send(stream)
  }

  /**
   * 流式落盘缓存音频：multipart 流 → 唯一临时文件 → 解析元数据 → 入队 finalize。
   * 网络写入可并行（唯一临时文件名消除同 id 并发互相截断）；
   * rename → DB upsert → 自动 LRU 裁剪在串行协调器内执行，
   * 早于 ClearAudioCache 开始的写入在代际过期后放弃落盘并清理自身临时文件。
   * 自动裁剪独立 try/catch：绝不把已成功缓存的上传接口变成 500。
   */
  async setAudio(
    file: NodeJS.ReadableStream,
    {
      id,
      url,
      level,
    }: { id: number; url: string; level: TablesStructures[Tables.Audio]['level'] }
  ) {
    // 必须在任何 await 之前捕获代际：ClearAudioCache 的入队任务可能先于
    // mkdir 续体执行，晚捕获会把"已过期"误判为"未过期"（旧写入回魂）。
    const generationAtStart = this.clearGeneration
    const cacheDir = path.join(app.getPath('userData'), AUDIO_CACHE_DIRNAME)
    await fs.promises.mkdir(cacheDir, { recursive: true })

    const tempFileName = `${id}-${randomUUID()}.download`
    const tempPath = path.join(cacheDir, tempFileName)

    try {
      await pipeline(file, fs.createWriteStream(tempPath))

      let meta: musicMetadata.IAudioMetadata | undefined
      try {
        meta = await musicMetadata.parseFile(tempPath)
      } catch {
        meta = undefined // 解析失败按 unknown 落盘（与服务端容错语义对齐）
      }
      // bitrate 是浮点（VBR），四舍五入取整 —— 文件名必须是 `{id}-{整数}.{ext}`
      // 才能通过 resolveCacheAudioPath 的白名单校验
      const bitRate =
        meta?.format?.codec === 'OPUS' ? 165000 : Math.round(meta?.format?.bitrate ?? 0)
      const type =
        {
          'MPEG 1 Layer 3': 'mp3',
          'Ogg Vorbis': 'ogg',
          AAC: 'm4a',
          FLAC: 'flac',
          OPUS: 'opus',
        }[meta?.format?.codec ?? ''] ?? 'unknown'

      let source: TablesStructures[Tables.Audio]['source'] = 'unknown'
      if (url.includes('googlevideo.com')) source = 'youtube'
      if (url.includes('126.net')) source = 'netease'

      const fileName = `${id}-${bitRate}.${type}`

      await this.enqueue(async () => {
        if (this.clearGeneration !== generationAtStart) {
          // Clear 已发生：旧写入放弃落盘，清理自身临时文件（Clear 返回后不回魂）
          await fs.promises.unlink(tempPath).catch(() => undefined)
          log.info(`[cache] setAudio dropped stale temp file after clear: ${tempFileName}`)
          return
        }
        await fs.promises.rename(tempPath, path.join(cacheDir, fileName))
        db.upsert(Tables.Audio, {
          id,
          level,
          bitRate,
          format: type as TablesStructures[Tables.Audio]['format'],
          source,
          queriedAt: Date.now(),
        })
        log.info(`[cache] audio cached: ${fileName} (level=${level})`)
        // 自动 LRU 裁剪：保护刚落盘文件与活动读取；失败仅记日志
        try {
          await this.pruneAudioCache(new Set([fileName]))
        } catch (error) {
          log.error(`[cache] prune after setAudio failed: ${error}`)
        }
      })
    } catch (error) {
      await fs.promises.unlink(tempPath).catch(() => undefined)
      log.error(`[cache] cacheAudio failed: ${error}`)
      throw error
    }
  }

  /** 读取并 normalize 当前缓存上限（脏配置安全回落 null） */
  getAudioCacheLimit(): AudioCacheLimitMB {
    return normalizeAudioCacheLimitMB(store.get('audioCacheLimitMB'))
  }

  /**
   * 设置缓存上限并立即裁剪（入队串行执行）。
   * 设置保存与裁剪结果解耦：store 写入后即使部分文件被锁定（EBUSY/EPERM）导致
   * 裁剪不完整也不 reject，由返回结构的 pruneComplete/failedCount 表达。
   */
  async setAudioCacheLimit(limitMB: unknown): Promise<{
    limitMB: AudioCacheLimitMB
    cacheSize: string
    pruneComplete: boolean
    failedCount: number
  }> {
    const normalized = normalizeAudioCacheLimitMB(limitMB)
    return this.enqueue(async () => {
      store.set('audioCacheLimitMB', normalized)
      let pruneComplete = true
      let failedCount = 0
      let boundaryUnsafe = false
      try {
        const result = await executeAudioCachePrune({
          userDataPath: app.getPath('userData'),
          limitMB: normalized,
          protectedFileNames: this.activeAudioReadsSnapshot(),
          isProtected: name => this.activeAudioReads.has(name),
          deletingFileNames: this.pendingAudioDeletions,
          fs: this.audioPruneFS(),
          db: this.audioPruneDB(),
        })
        pruneComplete = result.pruneComplete
        failedCount = result.failedCount
        boundaryUnsafe = result.boundaryUnsafe === true
      } catch (error) {
        // 扫描级失败：设置已保存，裁剪视为未完成（不 reject，调用方按部分清理提示）
        log.error(`[cache] setAudioCacheLimit prune failed: ${error}`)
        pruneComplete = false
      }
      let cacheSize = '0 B'
      // B3 闭环：根目录边界 unsafe 时绝不以任何方式再触碰该目录（含目录大小统计）
      if (!boundaryUnsafe) {
        try {
          const bytes = await getDirectorySize(
            path.join(app.getPath('userData'), AUDIO_CACHE_DIRNAME)
          )
          cacheSize = prettyBytes(bytes)
        } catch (error) {
          // 目录不可读等权限错误：设置已保存，大小展示回落 '0 B'（绝不 reject IPC）
          log.error(`[cache] getDirectorySize after setAudioCacheLimit failed: ${error}`)
        }
      }
      return {
        limitMB: normalized,
        cacheSize,
        pruneComplete,
        failedCount,
      }
    })
  }

  /**
   * 清空音频缓存（入队串行执行）：代际 +1 使旧写入 finalize 放弃落盘；
   * 任何 readdir / unlink 前先验证 audio_cache 根目录物理边界（防御 symlink /
   * Windows junction 越界清理）：unsafe 立即记错误日志并整体放弃（不删文件、
   * 不 truncate、不精准清行）；逐文件删除循环内每次 unlink 前复核边界，窗口期
   * 身份变 unsafe 立即中止（计入失败保证不 truncate）；
   * 仅删除 audio_cache 目录的直接普通文件（含 *.download 临时文件），
   * 不递归、不跟随符号链接；仅对成功删除或 ENOENT 的文件精准清理 DB 行，
   * 全部成功时才 truncate + vacuum。
   */
  async clearAudioCache(): Promise<void> {
    await this.enqueue(async () => {
      this.clearGeneration += 1
      const userDataPath = app.getPath('userData')

      // B3：symlink / junction / realpath 越界时绝不执行任何删除或 DB 清空
      const boundary = await verifyAudioCacheRootBoundary(userDataPath)
      if (boundary.status === 'unsafe') {
        log.error(
          `[cache] clearAudioCache aborted: unsafe audio_cache boundary: ${boundary.reason}`
        )
        return
      }

      const cacheDir = path.join(userDataPath, AUDIO_CACHE_DIRNAME)

      let entries: fs.Dirent[]
      try {
        entries = await fs.promises.readdir(cacheDir, { withFileTypes: true })
      } catch (error) {
        if (isErrno(error, 'ENOENT')) {
          entries = []
        } else {
          throw error
        }
      }

      let failedCount = 0
      const removed: Array<{ id: number; bitRate: number; format: string }> = []
      for (const entry of entries) {
        // 安全红线：仅直接普通文件边界
        if (!entry.isFile()) continue
        const fileName = entry.name
        // B3 闭环：readdir 与逐文件删除之间存在窗口期，目录身份可能被替换为
        // junction/symlink；每次 unlink 前复核物理边界，变 unsafe 立即中止剩余
        // 删除（计入失败保证不 truncate），已删文件的 DB 行仍按既有逻辑精准清理。
        const boundaryNow = await verifyAudioCacheRootBoundary(userDataPath)
        if (boundaryNow.status === 'unsafe') {
          log.error(
            `[cache] clearAudioCache aborted mid-loop: unsafe audio_cache boundary: ${boundaryNow.reason}`
          )
          failedCount += 1
          break
        }
        const parsed = parseCacheAudioFileName(fileName)
        try {
          await fs.promises.unlink(path.join(cacheDir, fileName))
        } catch (error) {
          if (isErrno(error, 'ENOENT')) {
            // 已不存在：按成功处理，仍要清对应 DB 行
          } else {
            failedCount += 1
            log.warn(`[cache] clearAudioCache failed to remove ${fileName}: ${error}`)
            continue
          }
        }
        if (parsed) removed.push(parsed)
      }

      if (failedCount === 0) {
        // 全部成功：整表清空 + vacuum（一并覆盖孤儿行）
        db.truncate(Tables.Audio)
        db.vacuum()
      } else {
        // 部分失败：仅清理已成功/ENOENT 文件的 DB 行，被锁定文件行保留
        for (const { id, bitRate, format } of removed) {
          db.deleteAudioFileRows(id, bitRate, format)
        }
      }
    })
  }
}

export default new Cache()
