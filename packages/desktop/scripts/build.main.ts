import { build, context, BuildOptions } from 'esbuild'
import ora from 'ora'
import { builtinModules } from 'module'
import electron from 'electron'

// electron 包在 Node 上下文 default export 是二进制路径字符串，类型却是 API 命名空间
const electronBinaryPath = electron as unknown as string
import { spawn } from 'child_process'
import path from 'path'
import waitOn from 'wait-on'
import dotenv from 'dotenv'
import pc from 'picocolors'
import minimist from 'minimist'

const isDev = process.env.NODE_ENV === 'development'
const env = dotenv.config({
  path: path.resolve(process.cwd(), '../../.env'),
})
const envForEsbuild: Record<string, string> = {}
Object.entries(env.parsed || {}).forEach(([key, value]) => {
  envForEsbuild[`process.env.${key}`] = `"${value}"`
})
console.log(envForEsbuild)

const argv = minimist(process.argv.slice(2))
const TAG = '[script/build.main.ts]'
const spinner = ora(`${TAG} Main Process Building...`)

const options: BuildOptions = {
  entryPoints: ['./main/index.ts', './main/rendererPreload.ts'],
  outdir: './dist',
  platform: 'node',
  format: 'cjs',
  bundle: true,
  define: envForEsbuild,
  minify: true,
  external: [
    ...builtinModules.filter(x => !/^_|^(internal|v8|node-inspect)\/|\//.test(x)),
    'electron',
    '@neteasecloudmusicapienhanced/api',
    'better-sqlite3',
  ],
}

const runApp = () => {
  return spawn(electronBinaryPath, [path.resolve(process.cwd(), './dist/index.js')], {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'development',
    },
  })
}

if (argv.watch) {
  waitOn(
    {
      resources: [`http://127.0.0.1:${process.env.ELECTRON_WEB_SERVER_PORT}/index.html`],
      // 冷启动的 vite（大 monorepo + Windows）可能远超 30s——超时会让
      // desktop 任务退出并连带 turbo 取消其他并行任务（vite/server 全灭）
      timeout: 120000,
    },
    (err: Error | null) => {
      if (err) {
        console.log(err)
        process.exit(1)
      } else {
        let child: import('child_process').ChildProcess | undefined
        // esbuild 0.17+ replaced build({watch}) with the context() API;
        // rebuild notification goes through an onEnd plugin.
        context({
          ...options,
          sourcemap: true,
          plugins: [
            {
              name: 'rebuild-notify',
              setup(build) {
                let first = true
                build.onEnd(result => {
                  if (first) {
                    first = false
                    return
                  }
                  if (result.errors.length > 0) {
                    console.error(pc.red('Rebuild Failed:'), result.errors)
                  } else {
                    console.log(pc.green('Rebuild Succeeded'))
                    if (child) child.kill()
                    child = runApp()
                  }
                })
              },
            },
          ],
        })
          .then(async ctx => {
            // 先显式构建一次再启动：watch() 的首次构建是异步的，若直接
            // runApp 可能拉起 dist 里的陈旧产物（例如此前手动跑过非 watch
            // 构建留下的 production 包——appServer 会错走 prod 端口分支）
            await ctx.rebuild()
            await ctx.watch()
            console.log(pc.yellow(`⚡ Run App`))
            if (child) child.kill()
            child = runApp()
          })
          .catch(error => {
            console.log(pc.red('Watch context failed'), error)
            process.exit(1)
          })
      }
    }
  )
} else {
  spinner.start()
  build({
    ...options,
    define: {
      ...options.define,
      'process.env.NODE_ENV': '"production"',
    },
  })
    .then(() => {
      console.log(TAG, pc.green('Main Process Build Succeeded.'))
    })
    .catch(error => {
      console.log(`\n${TAG} ${pc.red('Main Process Build Failed')}\n`, error, '\n')
    })
    .finally(() => {
      spinner.stop()
    })
}
