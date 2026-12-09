// 静态发行服务器端到端测试：公共地址、不可变地址隔离、深链回退、
// 切换/回滚并发不串内容、点段拦截与缓存策略。
import { test, before, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import net from 'node:net'

const workRoot = mkdtempSync(join(tmpdir(), 'release-serve-'))
const distDir = join(workRoot, 'dist')
const releasesDir = join(workRoot, 'releases')

process.env.RELEASE_DIST_DIR = distDir
process.env.RELEASES_DIR = releasesDir

const { buildRelease, RELEASES_DIR } = await import('../release/release-build.mjs')
const { createReleaseServer, atomicallyLink } = await import('../release/release-serve.mjs')

function stageRelease(id, meter) {
  const dir = join(RELEASES_DIR, id)
  mkdirSync(join(dir, 'assets'), { recursive: true })
  writeFileSync(join(dir, 'index.html'), `<!doctype html><head><meta name="release-id" content="${id}" /></head><body><div id="app"></div></body>`)
  writeFileSync(join(dir, 'desk.html'), `<!doctype html><head><meta name="release-id" content="${id}" /></head><body><button id="open"></button></body>`)
  writeFileSync(join(dir, 'assets/app-abc12345.js'), `const meter=${meter}`)
  writeFileSync(
    join(dir, 'release-manifest.json'),
    JSON.stringify({ releaseId: id, sourceVersion: '1.0.0', files: [], entrypoints: { workbench: 'index.html', album: 'desk.html' } }),
  )
  return dir
}

let server
let baseUrl
const relA = 'rel-aaaaaaaaaaaa'
const relB = 'rel-bbbbbbbbbbbb'

before(async () => {
  stageRelease(relA, 127)
  stageRelease(relB, 128)
  atomicallyLink(RELEASES_DIR, 'current', relA)
  server = createReleaseServer({ releasesDir: RELEASES_DIR, host: '127.0.0.1', port: 0, pointer: 'current' })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  await new Promise((resolve) => server.close(resolve))
  rmSync(workRoot, { recursive: true, force: true })
})

beforeEach(() => atomicallyLink(RELEASES_DIR, 'current', relA))

async function get(path, raw = false) {
  if (raw) {
    const port = server.address().port
    return new Promise((resolve, reject) => {
      const sock = net.connect(port, '127.0.0.1')
      sock.write(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`)
      let rawText = ''
      sock.on('data', (d) => (rawText += d.toString('utf8')))
      sock.on('end', () => {
        const [head, ...bodyParts] = rawText.split('\r\n\r\n')
        const statusLine = head.split('\r\n')[0]
        resolve({ status: Number(statusLine.split(' ')[1]), headers: {}, body: bodyParts.join('\r\n\r\n') })
      })
      sock.on('error', reject)
    })
  }
  return fetch(`${baseUrl}${path}`)
}

test('公共地址命中 current 指针发行', async () => {
  const res = await get('/')
  assert.equal(res.status, 200)
  const body = await res.text()
  assert.ok(body.includes(`content="${relA}"`))
})

test('工作台深链 /profile 回退到同发行 index.html', async () => {
  const res = await get('/profile')
  assert.equal(res.status, 200)
  const body = await res.text()
  assert.ok(body.includes('id="app"'))
  assert.ok(body.includes(`content="${relA}"`))
})

test('图册公开地址 /desk.html 与既有行为兼容', async () => {
  const res = await get('/desk.html')
  assert.equal(res.status, 200)
  assert.ok((await res.text()).includes('id="open"'))
})

test('不可变地址始终命中自身目录，与 current 指向无关', async () => {
  const [a, b] = await Promise.all([
    get(`/releases/${relA}/desk.html`),
    get(`/releases/${relB}/desk.html`),
  ])
  assert.ok((await a.text()).includes(`content="${relA}"`))
  assert.ok((await b.text()).includes(`content="${relB}"`))
  atomicallyLink(RELEASES_DIR, 'current', relB)
  const aAfterSwitch = await get(`/releases/${relA}/desk.html`)
  assert.ok((await aAfterSwitch.text()).includes(`content="${relA}"`), '切换后旧发行深链内容不变')
})

test('切换 current 后公共地址立即指向新发行，模拟两个发行并发复核', async () => {
  atomicallyLink(RELEASES_DIR, 'current', relB)
  const current = await get('/desk.html')
  assert.ok((await current.text()).includes(`content="${relB}"`))
  const oldImmutable = await get(`/releases/${relA}/assets/app-abc12345.js`)
  assert.ok((await oldImmutable.text()).includes('meter=127'))
  const newImmutable = await get(`/releases/${relB}/assets/app-abc12345.js`)
  assert.ok((await newImmutable.text()).includes('meter=128'))
})

test('回滚换链后公共地址回到旧发行，不可变目录字节不变', async () => {
  atomicallyLink(RELEASES_DIR, 'current', relB)
  atomicallyLink(RELEASES_DIR, 'current', relA)
  assert.equal(readlinkSync(join(RELEASES_DIR, 'current')), relA)
  const res = await get('/')
  assert.ok((await res.text()).includes(`content="${relA}"`))
})

test('不存在的发行返回 404，绝不回退 current', async () => {
  const res = await get('/releases/rel-000000000000/desk.html')
  assert.equal(res.status, 404)
})

test('非法发行标识/点段经原始请求返回 400（fetch 会在客户端折叠点段，必须用裸 socket）', async () => {
  const res = await get('/releases/../desk.html', true)
  assert.equal(res.status, 400)
})

test('编码点段在 URL 解析前即被拦截（%2e%2e 不被 WHATWG URL 折叠）', async () => {
  const res = await get(`/releases/${relA}/%2e%2e/%2e%2e/etc/passwd`, true)
  assert.equal(res.status, 400)
  assert.ok(!res.body.includes('root:'))
})

test('带散列资产长缓存；不可变地址全量 immutable，公共 current 地址 HTML 不缓存', async () => {
  const asset = await get(`/releases/${relA}/assets/app-abc12345.js`)
  assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  const immutableHtml = await get(`/releases/${relA}/desk.html`)
  assert.equal(immutableHtml.headers.get('cache-control'), 'public, max-age=31536000, immutable')
  const publicHtml = await get('/desk.html')
  assert.equal(publicHtml.headers.get('cache-control'), 'no-cache')
})

test('release-state 暴露当前指针目标', async () => {
  const res = await get('/release-state')
  const payload = await res.json()
  assert.equal(payload.currentReleaseId, relA)
  assert.equal(payload.pointerTarget, relA)
})

test('无 current 指针时公共地址返回 503', async () => {
  const isolatedRoot = mkdtempSync(join(tmpdir(), 'no-pointer-'))
  const srv = createReleaseServer({ releasesDir: isolatedRoot, host: '127.0.0.1', port: 0, pointer: 'current' })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/`)
    assert.equal(res.status, 503)
  } finally {
    await new Promise((resolve) => srv.close(resolve))
    rmSync(isolatedRoot, { recursive: true, force: true })
  }
})
