// 零依赖静态生产发行服务器。
// - 每个发行位于不可变目录 releases/<releaseId>/，按 /releases/<releaseId>/... 原样送达；
// - 公共地址 / 与 /desk.html 由 releases/current 符号链接实时解析，
//   切换/回滚只需换链接、无需重启，已打开的旧图册深链仍命中原来的不可变目录；
// - 工作台 history 路由深链回退到 index.html；带散列的不可变资产长缓存，HTML 不缓存。
import { createServer } from 'node:http'
import {
  existsSync,
  readFileSync,
  realpathSync,
  readlinkSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DEFAULT_RELEASES_DIR = resolve(here, '..', 'releases')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
}

export function parseArgs(argv) {
  const args = {
    releasesDir: DEFAULT_RELEASES_DIR,
    host: '0.0.0.0',
    port: 8080,
    pointer: 'current',
  }
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--host') args.host = argv[++i]
    else if (token === '--port') args.port = Number(argv[++i])
    else if (token === '--releases-dir') args.releasesDir = resolve(argv[++i])
    else if (token === '--pointer') args.pointer = argv[++i]
  }
  return args
}

function mimeFor(pathname) {
  const dot = pathname.lastIndexOf('.')
  return MIME[dot >= 0 ? pathname.slice(dot) : ''] ?? 'application/octet-stream'
}

function safeJoin(root, urlPath) {
  const target = normalize(join(root, urlPath))
  if (target !== root && !target.startsWith(`${root}/`)) return null
  return target
}

// 点段一律拒绝：既防穿越，也避免回退页掩盖非法路径。
// 必须检查原始 req.url：WHATWG URL 解析会把 %2e%2e 先折叠成 ..，再检查就晚了。
function rawPathHasTraversal(rawUrl) {
  const rawPath = String(rawUrl).split('?')[0].split('#')[0]
  if (/%2e/i.test(rawPath)) return true
  return rawPath.split('/').some((segment) => segment === '..' || segment === '.')
}

function currentReleaseDir(releasesDir, pointer) {
  const link = join(releasesDir, pointer)
  if (!existsSync(link)) return null
  try {
    return realpathSync(link)
  } catch {
    return null
  }
}

export function createReleaseServer(options) {
  const { releasesDir, pointer } = options

  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(body)
  }

  function sendFile(res, fullPath, { immutable }) {
    let content
    try {
      content = readFileSync(fullPath)
    } catch {
      return false
    }
    const cacheControl = immutable
      ? 'public, max-age=31536000, immutable'
      : 'no-cache'
    res.writeHead(200, {
      'content-type': mimeFor(fullPath),
      'cache-control': cacheControl,
      'x-release-asset': immutable ? 'immutable' : 'entry',
    })
    res.end(content)
    return true
  }

  function serveFromRelease(res, releaseDir, relPath, { immutable }) {
    const target = safeJoin(releaseDir, relPath)
    if (!target) {
      sendJson(res, 400, { error: '非法路径' })
      return
    }
    if (existsSync(target) && statSync(target).isFile()) {
      sendFile(res, target, { immutable })
      return
    }
    // 工作台 history 深链（如 /profile）回退到入口 HTML；图册入口是真实文件。
    const fallback = join(releaseDir, 'index.html')
    if (existsSync(fallback)) sendFile(res, fallback, { immutable: false })
    else sendJson(res, 404, { error: '发行缺少 index.html' })
  }

  return createServer((req, res) => {
    if (rawPathHasTraversal(req.url ?? '/')) {
      return sendJson(res, 400, { error: '路径包含非法点段' })
    }
    const url = new URL(req.url ?? '/', 'http://localhost')
    const pathname = decodeURIComponent(url.pathname)

    if (pathname === '/release-state') {
      const link = join(releasesDir, pointer)
      const current = currentReleaseDir(releasesDir, pointer)
      return sendJson(res, 200, {
        pointer,
        pointerTarget: existsSync(link) ? readlinkSync(link) : null,
        currentReleaseId: current ? current.split('/').pop() : null,
      })
    }

    // 不可变发行地址：目录不存在必须 404，绝不能回退到 current，防止并发复核串发行。
    const immutableMatch = pathname.match(/^\/releases\/([^/]+)(\/.*)?$/)
    if (immutableMatch) {
      const [, releaseId, rest = '/'] = immutableMatch
      if (!/^rel-[a-z0-9-]+$/.test(releaseId)) {
        return sendJson(res, 400, { error: '发行标识格式非法' })
      }
      const releaseDir = join(releasesDir, releaseId)
      if (!existsSync(releaseDir) || !statSync(releaseDir).isDirectory()) {
        return sendJson(res, 404, { error: `发行 ${releaseId} 不存在` })
      }
      const relPath = rest === '/' ? 'index.html' : rest.replace(/^\/+/, '')
      return serveFromRelease(res, releaseDir, relPath, { immutable: true })
    }

    const current = currentReleaseDir(releasesDir, pointer)
    if (!current) {
      return sendJson(res, 503, {
        error: '当前没有已发布的静态发行，先用 release-cli publish',
      })
    }
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
    return serveFromRelease(res, current, relPath, { immutable: false })
  })
}

export function atomicallyLink(releasesDir, pointer, releaseId) {
  const link = join(releasesDir, pointer)
  const next = join(releasesDir, `${pointer}.next`)
  if (existsSync(next)) unlinkSync(next)
  symlinkSync(releaseId, next)
  if (existsSync(link)) unlinkSync(link)
  symlinkSync(releaseId, link)
  unlinkSync(next)
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv)
  const server = createReleaseServer(args)
  server.listen(args.port, args.host, () => {
    process.stdout.write(
      `静态发行服务器已启动：http://${args.host}:${args.port}（指针 ${args.pointer}）\n`,
    )
  })
}
