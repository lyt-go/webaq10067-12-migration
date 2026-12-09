// 可复现发行构建测试：内容寻址、幂等复现、懒加载标记、篡改检测与元信息注入。
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const workRoot = mkdtempSync(join(tmpdir(), 'release-build-'))
const distDir = join(workRoot, 'dist')
const releasesDir = join(workRoot, 'releases')

process.env.RELEASE_DIST_DIR = distDir
process.env.RELEASES_DIR = releasesDir

const { buildRelease, RELEASES_DIR } = await import('../release/release-build.mjs')
const { verifyRelease } = await import('../release/release-cli.mjs')

function writeFixture(profileMeter) {
  rmSync(distDir, { recursive: true, force: true })
  mkdirSync(join(distDir, 'assets'), { recursive: true })
  writeFileSync(join(distDir, 'index.html'), '<!doctype html><head></head><body><div id="app"></div></body>')
  writeFileSync(join(distDir, 'desk.html'), '<!doctype html><head></head><body><button id="open"></button></body>')
  writeFileSync(join(distDir, 'assets/app-abc12345.js'), 'const app=1')
  writeFileSync(
    join(distDir, 'assets/desk-def67890.js'),
    'document.querySelector("#open").addEventListener("click",async()=>{await import("./profile-HASH0001.js")})',
  )
  writeFileSync(
    join(distDir, 'assets/profile-HASH0001.js'),
    `const segments=[['东谷',351,${profileMeter}]];export function renderProfile(){}`,
  )
}

before(() => writeFixture(127))
after(() => rmSync(workRoot, { recursive: true, force: true }))

test('相同输入产生相同 releaseId，重复发布复用不可变目录', () => {
  const first = buildRelease({ skipBuild: true })
  const second = buildRelease({ skipBuild: true })
  assert.equal(first.releaseId, second.releaseId)
  assert.equal(second.reused, true)
  assert.match(first.releaseId, /^rel-[0-9a-f]{12}$/)
})

test('产物字节变化产生不同发行，两个不可变目录共存', () => {
  const a = buildRelease({ skipBuild: true })
  writeFixture(128)
  const b = buildRelease({ skipBuild: true })
  assert.notEqual(a.releaseId, b.releaseId)
  assert.equal(b.reused, false)
  const manifestA = JSON.parse(readFileSync(join(RELEASES_DIR, a.releaseId, 'release-manifest.json'), 'utf8'))
  const manifestB = JSON.parse(readFileSync(join(RELEASES_DIR, b.releaseId, 'release-manifest.json'), 'utf8'))
  assert.notDeepEqual(manifestA.files, manifestB.files)
})

test('profile 分片标记为懒加载，入口块不标记', () => {
  writeFixture(127)
  const { releaseId } = buildRelease({ skipBuild: true })
  const manifest = JSON.parse(readFileSync(join(RELEASES_DIR, releaseId, 'release-manifest.json'), 'utf8'))
  const lazy = manifest.files.filter((f) => f.lazy).map((f) => f.path)
  assert.deepEqual(lazy, ['assets/profile-HASH0001.js'])
  for (const file of manifest.files) {
    assert.match(file.sha256, /^[0-9a-f]{64}$/)
  }
})

test('两个 HTML 入口都注入发行标识', () => {
  writeFixture(127)
  const { releaseId } = buildRelease({ skipBuild: true })
  for (const entry of ['index.html', 'desk.html']) {
    const html = readFileSync(join(RELEASES_DIR, releaseId, entry), 'utf8')
    assert.ok(html.includes(`content="${releaseId}"`), `${entry} 应注入 release-id`)
  }
})

test('发布后复验通过，篡改发行字节后复验失败且不可被切换', async () => {
  writeFixture(127)
  const { releaseId } = buildRelease({ skipBuild: true })
  assert.equal(verifyRelease(releaseId).ok, true)
  appendFileSync(join(RELEASES_DIR, releaseId, 'assets/app-abc12345.js'), '\n// tampered')
  const result = verifyRelease(releaseId)
  assert.equal(result.ok, false)
  assert.ok(result.errors.some((e) => e.includes('app-abc12345.js')))
})
