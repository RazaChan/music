import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { getDirectorySize } from '../main/utils/dirSize'

const tempDirs: string[] = []
const makeTempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3-dirsize-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('getDirectorySize', () => {
  it('目录不存在时返回 0', async () => {
    expect(await getDirectorySize(path.join(os.tmpdir(), 'r3-not-exist-' + Date.now()))).toBe(0)
  })

  it('空目录返回 0', async () => {
    expect(await getDirectorySize(makeTempDir())).toBe(0)
  })

  it('统计扁平与嵌套目录内的文件总字节数', async () => {
    const dir = makeTempDir()
    fs.writeFileSync(path.join(dir, '2652594677-320000.mp3'), Buffer.alloc(1024))
    fs.writeFileSync(path.join(dir, '547223724-128000.mp3'), Buffer.alloc(512))
    fs.mkdirSync(path.join(dir, 'nested'))
    fs.writeFileSync(path.join(dir, 'nested', 'cover.jpg'), Buffer.alloc(256))

    expect(await getDirectorySize(dir)).toBe(1792)
  })
})
