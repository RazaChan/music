import path from 'path'
import { defineConfig } from 'vitest/config'

// 仅测试基建：desktop 主进程源码用 `@/shared/*` 路径别名（见 tsconfig paths），
// vitest 默认不读 tsconfig paths，这里补最小 alias 使 test/ 能 import main/ 模块。
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '..'),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
})
