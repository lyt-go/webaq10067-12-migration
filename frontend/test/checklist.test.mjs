// 复验清单判定与批复回写的纯逻辑测试（不依赖浏览器/DOM）。
import { test } from 'node:test'
import assert from 'node:assert/strict'

const {
  CHECK_ITEMS,
  CHECK_STATUS,
  emptyChecklist,
  evaluateChecklist,
  buildReportWriteback,
  pickTargetReport,
} = await import('../src/release/checklist.ts')

const releaseId = 'rel-test1234abcd'

function manifest(overrides = {}) {
  return {
    releaseId,
    sourceVersion: '1.0.0',
    entrypoints: { workbench: 'index.html', album: 'desk.html' },
    files: [
      { path: 'index.html', size: 1, sha256: 'a'.repeat(64) },
      { path: 'desk.html', size: 1, sha256: 'b'.repeat(64) },
      { path: 'assets/app-AbCdEf12.js', size: 1, sha256: 'c'.repeat(64) },
      { path: 'assets/desk-ZyXwVu34.js', size: 1, sha256: 'd'.repeat(64) },
      { path: 'assets/profile-QqWwEe56.js', size: 1, sha256: 'e'.repeat(64), lazy: true },
    ],
    ...overrides,
  }
}

function statusOf(checklist, code) {
  return checklist.find((item) => item.code === code)
}

test('清单覆盖 10 个复验项，含 8 自动 + 2 人工', () => {
  assert.equal(CHECK_ITEMS.length, 10)
  assert.equal(CHECK_ITEMS.filter((i) => i.auto).length, 8)
  assert.equal(CHECK_ITEMS.filter((i) => !i.auto).length, 2)
  assert.equal(emptyChecklist().every((i) => i.status === CHECK_STATUS.PENDING), true)
})

test('无观察时懒加载与首开资源项依据构建清单通过', () => {
  const checklist = evaluateChecklist({ manifest: manifest(), releaseId })
  assert.equal(statusOf(checklist, 'PROFILE_LAZY_FETCH').status, CHECK_STATUS.PASSED)
  assert.equal(statusOf(checklist, 'ALBUM_FIRST_PAINT_ASSETS').status, CHECK_STATUS.PASSED)
  assert.equal(statusOf(checklist, 'HASHED_SCRIPT_BUNDLES').status, CHECK_STATUS.PASSED)
  assert.equal(statusOf(checklist, 'NO_DEV_CLIENT').status, CHECK_STATUS.PASSED)
  assert.equal(statusOf(checklist, 'MANIFEST_INTEGRITY').status, CHECK_STATUS.PASSED)
})

test('首开观察包含 profile 分片时，首开资源项不通过', () => {
  const checklist = evaluateChecklist({
    manifest: manifest(),
    releaseId,
    observations: [
      {
        kind: 'album-open',
        releaseId,
        at: '2026-12-09T00:00:00Z',
        url: '/desk.html',
        resources: ['/assets/desk-ZyXwVu34.js', '/assets/profile-QqWwEe56.js'],
      },
    ],
  })
  assert.equal(statusOf(checklist, 'ALBUM_FIRST_PAINT_ASSETS').status, CHECK_STATUS.FAILED)
})

test('profile 仅在点击后取片：观察全部 afterClick 则通过，否则不通过', () => {
  const good = evaluateChecklist({
    manifest: manifest(),
    releaseId,
    observations: [
      { kind: 'album-open', releaseId, at: 't1', url: '/desk.html', resources: ['/assets/desk-ZyXwVu34.js'] },
      { kind: 'profile-fetch', releaseId, at: 't2', url: '/assets/profile-QqWwEe56.js', afterClick: true },
    ],
  })
  assert.equal(statusOf(good, 'PROFILE_LAZY_FETCH').status, CHECK_STATUS.PASSED)
  assert.equal(statusOf(good, 'ALBUM_FIRST_PAINT_ASSETS').status, CHECK_STATUS.PASSED)

  const bad = evaluateChecklist({
    manifest: manifest(),
    releaseId,
    observations: [
      { kind: 'album-open', releaseId, at: 't1', url: '/desk.html', resources: [] },
      { kind: 'profile-fetch', releaseId, at: 't2', url: '/assets/profile-QqWwEe56.js', afterClick: false },
    ],
  })
  assert.equal(statusOf(bad, 'PROFILE_LAZY_FETCH').status, CHECK_STATUS.FAILED)
})

test('其他发行的观察不计入当前发行判定', () => {
  const checklist = evaluateChecklist({
    manifest: manifest(),
    releaseId,
    observations: [
      { kind: 'profile-fetch', releaseId: 'rel-other000000', at: 't', url: '/x', afterClick: false },
    ],
  })
  assert.equal(statusOf(checklist, 'PROFILE_LAZY_FETCH').status, CHECK_STATUS.PASSED)
})

test('构建清单未标记懒加载时懒加载项不通过', () => {
  const m = manifest()
  m.files = m.files.map((f) => (f.path.includes('profile') ? { ...f, lazy: false } : f))
  const checklist = evaluateChecklist({ manifest: m, releaseId })
  assert.equal(statusOf(checklist, 'PROFILE_LAZY_FETCH').status, CHECK_STATUS.FAILED)
})

test('存在无散列业务脚本或开发痕迹时对应项不通过', () => {
  const m = manifest()
  m.files.push({ path: 'assets/legacy.js', size: 1, sha256: 'f'.repeat(64) })
  let checklist = evaluateChecklist({ manifest: m, releaseId })
  assert.equal(statusOf(checklist, 'HASHED_SCRIPT_BUNDLES').status, CHECK_STATUS.FAILED)

  const m2 = manifest()
  m2.files.push({ path: 'assets/app-Xy12Ab34.js', size: 1, sha256: 'g'.repeat(64), devMarker: true })
  checklist = evaluateChecklist({ manifest: m2, releaseId })
  assert.equal(statusOf(checklist, 'NO_DEV_CLIENT').status, CHECK_STATUS.FAILED)
})

test('隔离探测失败时 RELEASE_ISOLATION 不通过', () => {
  const failed = evaluateChecklist({
    manifest: manifest(),
    releaseId,
    isolationProbe: { ok: false, url: '/releases/x/release-manifest.json', observedReleaseId: 'rel-other000000' },
  })
  assert.equal(statusOf(failed, 'RELEASE_ISOLATION').status, CHECK_STATUS.FAILED)
  const passed = evaluateChecklist({
    manifest: manifest(),
    releaseId,
    isolationProbe: { ok: true, url: '/releases/x/release-manifest.json', observedReleaseId: releaseId },
  })
  assert.equal(statusOf(passed, 'RELEASE_ISOLATION').status, CHECK_STATUS.PASSED)
})

test('批复汇总通过/失败数量并保留发行标识', () => {
  const checklist = evaluateChecklist({ manifest: manifest(), releaseId })
  const review = {
    releaseId,
    approvedAt: '2026-12-09T08:00:00Z',
    approver: 'lisi',
    checklist,
    observations: [{ kind: 'album-open', releaseId, at: 't', url: '/desk.html', resources: [] }],
  }
  const writeback = buildReportWriteback(review, manifest())
  assert.equal(writeback.releaseId, releaseId)
  assert.equal(writeback.sourceVersion, '1.0.0')
  assert.equal(writeback.passed + writeback.failed, 8, '自动项均已判定')
  assert.ok(writeback.evidence.includes(`release=${releaseId}`))
})

test('报告匹配优先 releaseId，其次覆盖版本，都没有则返回空', () => {
  const rows = [
    { id: 1, 覆盖版本: '1.0.0', 附注: '历史报告' },
    { id: 2, 覆盖版本: '2.0.0', 附注: `发布批复：release=${releaseId}` },
  ]
  assert.equal(pickTargetReport(rows, releaseId, '2.0.0').row.id, 2)
  assert.equal(pickTargetReport(rows, 'rel-absent000000', '1.0.0').row.id, 1)
  assert.equal(pickTargetReport(rows, 'rel-absent000000', '9.9.9').row, null)
})
