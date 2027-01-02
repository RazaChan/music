import { promises as fs } from 'fs'
import { resolve } from 'path'
import { Plugin } from 'vite'

export type Conversion = {
  dictionary: string
  typeFile: string
}

const filenamesToType = (conversions: Conversion[]): Plugin => {
  const generateTypes = async (conversion: Conversion) => {
    const filenames = await fs.readdir(conversion.dictionary).catch(reason => {
      console.error('vite-plugin-filenames-to-type: unable to read directory. ', reason)
      return []
    })
    if (!filenames.length) return

    const iconNames = filenames.map(fileName => `'${fileName.replace(/\.[^.]+$/, '')}'`)
    const nextContent = `export type IconNames = ${iconNames.join(' | ')}`
    const existingContent = await fs.readFile(conversion.typeFile, 'utf8').catch(() => null)
    if (existingContent === nextContent) return

    await fs.writeFile(conversion.typeFile, nextContent)
  }

  const findConversion = (filePath: string) => {
    return conversions.find(conversion => {
      const path = resolve(__dirname, conversion.dictionary)
      return filePath.startsWith(path)
    })
  }

  return {
    name: 'vite-plugin-filenames-to-type',
    buildStart: async () => {
      await Promise.all(conversions.map(generateTypes))
    },
    handleHotUpdate: context => {
      const conversion = findConversion(context.file)
      if (conversion) generateTypes(conversion)
    },
  }
}

export default filenamesToType
