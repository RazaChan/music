// @vitest-environment node
import { promises as fs } from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import filenamesToType from '../../vitePluginFilenamesToType'

const runBuildStart = async (plugin: ReturnType<typeof filenamesToType>) => {
  const hook = plugin.buildStart
  const fn = typeof hook === 'function' ? hook : hook?.handler
  if (!fn) {
    throw new Error('buildStart hook is not defined')
  }
  await fn.call({} as never, {} as never)
}

describe('vitePluginFilenamesToType', () => {
  const tempDirs: string[] = []

  const createTempDir = async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'icon-types-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(
      tempDirs.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true }))
    )
  })

  it('skips writing when target file already matches generated content', async () => {
    const rootDir = await createTempDir()
    const iconsDir = path.join(rootDir, 'icons')
    const typeFile = path.join(rootDir, 'iconNamesType.ts')

    await fs.mkdir(iconsDir)
    await fs.writeFile(path.join(iconsDir, 'album.svg'), '<svg />')
    await fs.writeFile(path.join(iconsDir, 'play.svg'), '<svg />')

    const filenames = await fs.readdir(iconsDir)
    const expected = `export type IconNames = ${filenames
      .map(name => `'${name.replace(/\.[^.]+$/, '')}'`)
      .join(' | ')}`

    await fs.writeFile(typeFile, expected)
    const pastTime = new Date(Date.now() - 10_000)
    await fs.utimes(typeFile, pastTime, pastTime)
    const mtimeBefore = (await fs.stat(typeFile)).mtimeMs

    const writeSpy = vi.spyOn(fs, 'writeFile')
    const plugin = filenamesToType([{ dictionary: iconsDir, typeFile }])

    await runBuildStart(plugin)

    expect(writeSpy).not.toHaveBeenCalled()
    expect((await fs.stat(typeFile)).mtimeMs).toBe(mtimeBefore)
    expect(await fs.readFile(typeFile, 'utf8')).toBe(expected)
  })

  it('writes generated IconNames when target file is missing', async () => {
    const rootDir = await createTempDir()
    const iconsDir = path.join(rootDir, 'icons')
    const typeFile = path.join(rootDir, 'iconNamesType.ts')

    await fs.mkdir(iconsDir)
    await fs.writeFile(path.join(iconsDir, 'heart.svg'), '<svg />')
    await fs.writeFile(path.join(iconsDir, 'pause.svg'), '<svg />')

    const filenames = await fs.readdir(iconsDir)
    const expected = `export type IconNames = ${filenames
      .map(name => `'${name.replace(/\.[^.]+$/, '')}'`)
      .join(' | ')}`

    const plugin = filenamesToType([{ dictionary: iconsDir, typeFile }])
    await runBuildStart(plugin)

    expect(await fs.readFile(typeFile, 'utf8')).toBe(expected)
  })

  it('updates target file when existing content is stale', async () => {
    const rootDir = await createTempDir()
    const iconsDir = path.join(rootDir, 'icons')
    const typeFile = path.join(rootDir, 'iconNamesType.ts')

    await fs.mkdir(iconsDir)
    await fs.writeFile(path.join(iconsDir, 'search.svg'), '<svg />')
    await fs.writeFile(typeFile, "export type IconNames = 'outdated'")

    const plugin = filenamesToType([{ dictionary: iconsDir, typeFile }])
    await runBuildStart(plugin)

    expect(await fs.readFile(typeFile, 'utf8')).toBe("export type IconNames = 'search'")
  })

  it('does not write or throw when directory is empty', async () => {
    const rootDir = await createTempDir()
    const iconsDir = path.join(rootDir, 'empty-icons')
    const typeFile = path.join(rootDir, 'iconNamesType.ts')

    await fs.mkdir(iconsDir)

    const writeSpy = vi.spyOn(fs, 'writeFile')
    const plugin = filenamesToType([{ dictionary: iconsDir, typeFile }])

    await expect(runBuildStart(plugin)).resolves.toBeUndefined()
    expect(writeSpy).not.toHaveBeenCalled()
    await expect(fs.access(typeFile)).rejects.toThrow()
  })

  it('does not write or throw when directory does not exist', async () => {
    const rootDir = await createTempDir()
    const iconsDir = path.join(rootDir, 'missing-icons')
    const typeFile = path.join(rootDir, 'iconNamesType.ts')

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const writeSpy = vi.spyOn(fs, 'writeFile')
    const plugin = filenamesToType([{ dictionary: iconsDir, typeFile }])

    await expect(runBuildStart(plugin)).resolves.toBeUndefined()
    expect(errorSpy).toHaveBeenCalledTimes(1)
    expect(writeSpy).not.toHaveBeenCalled()
    await expect(fs.access(typeFile)).rejects.toThrow()
  })
})
