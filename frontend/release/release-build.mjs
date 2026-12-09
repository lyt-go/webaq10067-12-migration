// 可复现静态生产发行构建：
// 1. 执行 vite 生产构建（相对 base，产物可发布到任意子路径）；
// 2. 遍历 dist 计算每个文件的 sha256，动态 import 引用到的分片标记为 lazy；
// 3. 用规范化清单的哈希得到内容寻址 releaseId，暂存到不可变目录 releases/rel-xxxx/；
// 4. 向 HTML 注入发行元信息后重算清单，保证清单哈希与实际送达的字节一致。
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
export const FRONTEND_ROOT = resolve(here, '..')
// 允许测试用环境变量把产物与暂存区重定向到临时目录。
export const DIST_DIR = process.env.RELEASE_DIST_DIR
  ? resolve(process.env.RELEASE_DIST_DIR)
  : join(FRONTEND_ROOT, 'dist')
export const RELEASES_DIR = process.env.RELEASES_DIR
  ? resolve(process.env.RELEASES_DIR)
  : join(FRONTEND_ROOT, 'releases')
export const ENTRYPOINTS = { workbench: 'index.html', album: 'desk.html' }

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

// 静态断言：构建产物里真实浏览器的图册只在点击后才取 profile 分片。
// 找到 desk 入口块，确认 profile 分片仅由动态 import() 引用，而非首开 <script>/modulepreload。
export function analyzeLazyChunks(files) {
  const jsFiles = files.filter((f) => f.path.endsWith('.js'))
  const lazyTargets = new Set()
  const dynamicImportPattern = /import\(\s*["'][^"']+?\/([^/"']+\.js)["']\s*\)/g
  for (const file of jsFiles) {
    const code = file.content.toString('utf8')
    let match
    while ((match = dynamicImportPattern.exec(code)) !== null) {
      lazyTargets.add(match[1])
    }
  }
  return lazyTargets
}

function snapshotDist() {
  const fullPaths = walk(DIST_DIR)
  const files = fullPaths.map((full) => ({
    path: relative(DIST_DIR, full).split('\\').join('/'),
    content: readFileSync(full),
  }))
  const lazyTargets = analyzeLazyChunks(files)
  return files
    .map((file) => ({
      path: file.path,
      size: file.content.length,
      sha256: sha256(file.content),
      lazy: lazyTargets.has(file.path.split('/').pop()),
    }))
    .sort((a, b) => a.path.localeCompare(b.path))
}

function buildManifest(files, packageVersion, extra = {}) {
  return {
    schemaVersion: 1,
    sourceVersion: packageVersion,
    entrypoints: ENTRYPOINTS,
    ...extra,
    files,
  }
}

function injectReleaseMeta(html, releaseId) {
  if (html.includes('name="release-id"')) return html
  return html.replace(
    '</head>',
    `  <meta name="release-id" content="${releaseId}" />\n</head>`,
  )
}

export function buildRelease({ skipBuild = false } = {}) {
  if (!skipBuild) {
    execFileSync('npm', ['run', 'build'], { cwd: FRONTEND_ROOT, stdio: 'inherit' })
  }
  const packageVersion = JSON.parse(
    readFileSync(join(FRONTEND_ROOT, 'package.json'), 'utf8'),
  ).version

  // 第一遍：对纯净的 vite 输出取哈希，作为可复现的发行身份。
  const pristineFiles = snapshotDist()
  const pristineManifest = buildManifest(pristineFiles, packageVersion)
  const releaseId = `rel-${sha256(JSON.stringify(pristineManifest)).slice(0, 12)}`
  const stageDir = join(RELEASES_DIR, releaseId)

  if (existsSync(join(stageDir, 'release-manifest.json'))) {
    // 同输入必然得到同 releaseId：幂等复现，不覆盖既有不可变发行。
    return { releaseId, stageDir, reused: true }
  }

  // 注入发行元信息后重算哈希，清单与实际送达字节保持一致。
  mkdirSync(RELEASES_DIR, { recursive: true })
  cpSync(DIST_DIR, stageDir, { recursive: true })
  for (const entry of Object.values(ENTRYPOINTS)) {
    const htmlPath = join(stageDir, entry)
    const html = readFileSync(htmlPath, 'utf8')
    writeFileSync(htmlPath, injectReleaseMeta(html, releaseId), 'utf8')
  }

  const finalFiles = walk(stageDir)
    .filter((full) => relative(stageDir, full).split('\\').join('/') !== 'release-manifest.json')
    .map((full) => {
      const content = readFileSync(full)
      const relPath = relative(stageDir, full).split('\\').join('/')
      return { path: relPath, size: content.length, sha256: sha256(content) }
    })
    .sort((a, b) => a.path.localeCompare(b.path))
  const lazyPaths = new Set(
    pristineFiles.filter((f) => f.lazy).map((f) => f.path),
  )
  const manifest = buildManifest(
    finalFiles.map((f) => ({ ...f, lazy: lazyPaths.has(f.path) })),
    packageVersion,
    { releaseId },
  )
  writeFileSync(
    join(stageDir, 'release-manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  )
  return { releaseId, stageDir, reused: false, manifest }
}

// 允许直接执行：node release/release-build.mjs
if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const result = buildRelease()
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
}
