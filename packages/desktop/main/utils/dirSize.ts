import fs from 'fs'
import path from 'path'

/**
 * 递归统计目录内文件的总字节数（目录不存在返回 0，忽略符号链接）。
 * 替代 fast-folder-size：后者打包后会把 du.exe 解析到 app.asar 内导致 exec 失败，
 * 本地音频缓存目录用 fs 统计即可，无需 spawn 外部进程。
 */
export const getDirectorySize = async (dir: string): Promise<number> => {
  let entries: fs.Dirent[]
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true })
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return 0
    throw error
  }

  const sizes = await Promise.all(
    entries.map(async entry => {
      const fullPath = path.join(dir, entry.name)
      try {
        if (entry.isDirectory()) return await getDirectorySize(fullPath)
        if (entry.isFile()) return (await fs.promises.stat(fullPath)).size
      } catch {
        // 统计期间文件被并发清理或占用：跳过该条目
      }
      return 0
    })
  )
  return sizes.reduce((sum, n) => sum + n, 0)
}
