// 仅用于 node:test 的 ESM 解析钩子：
// 1. 把源码里的 @/ 别名映射到 src/；
// 2. 给无扩展名的相对 TS 导入补上 .ts（Node ESM 默认不做 TS 扩展解析）。
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, resolve as pathResolve } from 'node:path'

const srcRoot = pathResolve(fileURLToPath(import.meta.url), '../../src')

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const candidate = pathResolve(srcRoot, specifier.slice(2))
      return nextResolve(pathToFileURL(`${candidate}.ts`).href, context)
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-zA-Z0-9]+$/.test(specifier)) {
      const parentDir = dirname(context.parentURL ? fileURLToPath(context.parentURL) : process.cwd())
      const candidate = pathResolve(parentDir, specifier)
      return nextResolve(pathToFileURL(`${candidate}.ts`).href, context)
    }
    return nextResolve(specifier, context)
  },
})
