// 浏览器运行时复核测试（经 shim 驱动真实模块）：
// 图册观察器取证、按发行隔离的复核存储、批复回写性能报告。
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

import { installBrowserShim } from './browser-shim.mjs'

let shim

beforeEach(() => {
  shim = installBrowserShim({ pathname: '/releases/rel-aaaa1111bbbb/' })
})

test('图册首开记录资源，且首开不含 profile 分片', async () => {
  shim.setResources([
    'http://x/releases/rel-aaaa1111bbbb/assets/desk-HO7Y0tG7.js',
    'http://x/releases/rel-aaaa1111bbbb/assets/review-store-C3hmZyk8.js',
  ])
  const { startAlbumObserver } = await import('../src/release/desk-observer.ts')
  startAlbumObserver()
  await window.dispatch('load')
  await new Promise((r) => setTimeout(r, 5))

  const { loadReview } = await import('../src/release/review-store.ts')
  const review = loadReview('rel-aaaa1111bbbb')
  const opens = review.observations.filter((o) => o.kind === 'album-open')
  assert.equal(opens.length, 1)
  assert.equal(opens[0].resources.some((r) => /profile-/.test(r)), false)
})

test('点击查看剖面后才记录 profile 取片，且标记 afterClick', async () => {
  shim.setResources(['http://x/releases/rel-aaaa1111bbbb/assets/desk-HO7Y0tG7.js'])
  const { startAlbumObserver } = await import('../src/release/desk-observer.ts')
  startAlbumObserver()

  const button = document.querySelector('#open')
  await button.dispatch('click')
  // 点击后才“到达”的 profile 分片
  shim.setResources([
    'http://x/releases/rel-aaaa1111bbbb/assets/desk-HO7Y0tG7.js',
    'http://x/releases/rel-aaaa1111bbbb/assets/profile-Ozp2hvNy.js',
  ])
  await new Promise((r) => setTimeout(r, 120))

  const { loadReview } = await import('../src/release/review-store.ts')
  const review = loadReview('rel-aaaa1111bbbb')
  const fetches = review.observations.filter((o) => o.kind === 'profile-fetch')
  assert.equal(fetches.length, 1)
  assert.equal(fetches[0].afterClick, true)
  assert.match(fetches[0].url, /profile-Ozp2hvNy\.js/)
})

test('两个发行的复核观察按 releaseId 隔离，互不串用', async () => {
  const { addObservation, loadReview, listReviewKeys } = await import('../src/release/review-store.ts')
  addObservation('rel-aaaa1111bbbb', { kind: 'album-open', releaseId: 'rel-aaaa1111bbbb', at: 't1', url: '/a', resources: [] })
  addObservation('rel-bbbb2222cccc', { kind: 'album-open', releaseId: 'rel-bbbb2222cccc', at: 't2', url: '/b', resources: [] })
  addObservation('rel-bbbb2222cccc', { kind: 'album-open', releaseId: 'rel-bbbb2222cccc', at: 't3', url: '/b2', resources: [] })

  assert.equal(loadReview('rel-aaaa1111bbbb').observations.length, 1)
  assert.equal(loadReview('rel-bbbb2222cccc').observations.length, 2)
  assert.deepEqual([...listReviewKeys()].sort(), ['rel-aaaa1111bbbb', 'rel-bbbb2222cccc'])
})

test('不可变地址与公共地址的发行上下文识别正确', async () => {
  const { detectReleaseContext } = await import('../src/release/release-context.ts')
  shim.setLocation('/releases/rel-aaaa1111bbbb/desk.html')
  const immutable = detectReleaseContext()
  assert.equal(immutable.releaseId, 'rel-aaaa1111bbbb')
  assert.equal(immutable.isImmutable, true)
  assert.equal(immutable.base, '/releases/rel-aaaa1111bbbb/')

  shim.setLocation('/desk.html')
  const publicCtx = detectReleaseContext()
  assert.equal(immutable.releaseId, 'rel-aaaa1111bbbb') // 不变量复核
  assert.equal(publicCtx.isImmutable, false)
  assert.equal(publicCtx.base, '/')

  // 公共地址下由构建期注入的 meta 标识当前发行
  shim.setMetaContent('rel-aaaa1111bbbb')
  assert.equal(detectReleaseContext().releaseId, 'rel-aaaa1111bbbb')
  shim.setMetaContent(null)
  assert.equal(detectReleaseContext().releaseId, null)
})

test('发布批复把复验凭证回写到性能报告，按 releaseId 命中既有报告', async () => {
  // 预置一份性能报告
  const { saveRows, listRows } = await import('../src/data/local-store.ts')
  saveRows('report', [
    {
      id: 1, status: '待确认', pending: true, abnormal: false,
      报告标题: '静态发行专项报告', 覆盖版本: '1.0.0', 生成时刻: '2026-12-09',
      登记编号: 'REPO-0001', 负责人: 'wangwu', 生效版本: '1.0.0', 附注: '',
    },
  ])

  const manifest = {
    releaseId: 'rel-aaaa1111bbbb',
    sourceVersion: '1.0.0',
    files: [
      { path: 'index.html', sha256: 'a'.repeat(64) },
      { path: 'desk.html', sha256: 'b'.repeat(64) },
      { path: 'assets/app-AbCdEf12.js', sha256: 'c'.repeat(64) },
      { path: 'assets/profile-QqWwEe56.js', sha256: 'd'.repeat(64), lazy: true },
    ],
  }
  shim.setFetchHandler(async () => ({ ok: true, status: 200, json: async () => manifest }))

  const { loadReviewBundle, setManualCheck, approveReview } = await import('../src/release/release-service.ts')
  const bundle = await loadReviewBundle()
  assert.equal(bundle.context.releaseId, 'rel-aaaa1111bbbb')
  // 8 个自动项应全部有结论
  assert.equal(bundle.review.checklist.filter((c) => c.auto && c.status !== '待复验').length, 8)

  // 领用人完成 2 个人工项
  setManualCheck('PUBLIC_URL_COMPAT', '通过', '公共地址逐项核对一致')
  setManualCheck('ROLLBACK_REACHABILITY', '通过', '回滚后旧深链可达同一资产')

  const result = approveReview('lisi', manifest)
  assert.equal(result.writeback.passed, 10)
  assert.equal(result.writeback.failed, 0)

  const reports = listRows('report')
  assert.equal(reports.length, 1, '应回写既有报告而非新建')
  const report = reports[0]
  assert.ok(String(report['附注']).includes('release=rel-aaaa1111bbbb'))
  assert.ok(String(report['复验凭证']).includes('复验通过10项'))
  assert.equal(report['负责人'], 'wangwu')
})

test('无匹配报告时批复创建新的已确认报告行', async () => {
  const { listRows } = await import('../src/data/local-store.ts')
  const manifest = {
    releaseId: 'rel-cccc3333dddd', sourceVersion: '2.0.0',
    files: [{ path: 'index.html', sha256: 'a'.repeat(64) }, { path: 'desk.html', sha256: 'b'.repeat(64) }],
  }
  shim.setLocation('/releases/rel-cccc3333dddd/')
  const { approveReview } = await import('../src/release/release-service.ts')
  approveReview('zhangsan', manifest)
  const reports = listRows('report')
  const created = reports.find((r) => String(r['报告标题']).includes('rel-cccc3333dddd'))
  assert.ok(created)
  assert.equal(created.status, '已确认')
  assert.equal(created['覆盖版本'], '2.0.0')
})
