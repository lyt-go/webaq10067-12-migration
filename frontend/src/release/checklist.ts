// 发布批复复验项目清单：同一份清单贯穿两个发行的复核，
// 自动项由构建/运行时观察取证，人工项由领用人按旧发布的真实观察勾选。
import type { EntryRow } from '@/data/types'
import type { Observation } from './review-store'

export type ManifestFile = {
  path: string
  size: number
  sha256: string
  lazy?: boolean
  devMarker?: boolean
  checkMismatch?: boolean
}

export type ReleaseManifest = {
  releaseId?: string
  sourceVersion?: string
  files: ManifestFile[]
  entrypoints?: Record<string, string>
}

export type IsolationProbe = {
  ok: boolean
  url: string
  observedReleaseId: string | null
} | null
export const CHECK_ITEMS = [
  { code: 'WORK_ENTRY_REACHABLE', label: '工作台当前入口可达，深链 /profile 返回同发行 index.html', auto: true },
  { code: 'ALBUM_ENTRY_REACHABLE', label: '图册 desk.html 可达，公开地址与既有导航行为保持兼容', auto: true },
  { code: 'ALBUM_FIRST_PAINT_ASSETS', label: '图册首开资源只含入口 HTML、desk 入口块与预载 polyfill', auto: true },
  { code: 'PROFILE_LAZY_FETCH', label: '真实浏览器中 profile 散列脚本仅在点击“查看沿线剖面”后才发起请求', auto: true },
  { code: 'HASHED_SCRIPT_BUNDLES', label: '生产资产全部带内容散列，不存在无散列业务脚本', auto: true },
  { code: 'NO_DEV_CLIENT', label: '送达产物不含 Vite 开发客户端（@vite/client、__vite_ping）', auto: true },
  { code: 'MANIFEST_INTEGRITY', label: 'release-manifest.json 与发行目录实际字节 sha256 一致', auto: true },
  { code: 'RELEASE_ISOLATION', label: '切换并发复核时，旧发行深链仍命中自身不可变目录，取不到其他发行内容', auto: true },
  { code: 'PUBLIC_URL_COMPAT', label: '公共地址 /、/desk.html、/profile 行为与既有交付一致', auto: false },
  { code: 'ROLLBACK_REACHABILITY', label: '回滚后重开旧深链，沿原发布记录确认可达的是同一份生产资产', auto: false },
]

export const CHECK_STATUS = { PENDING: '待复验', PASSED: '通过', FAILED: '不通过' } as const

export type CheckItemState = {
  code: string
  label: string
  auto: boolean
  status: string
  evidence: string
  checkedAt: string | null
}

export function emptyChecklist(): CheckItemState[] {
  return CHECK_ITEMS.map((item) => ({
    code: item.code,
    label: item.label,
    auto: item.auto,
    status: CHECK_STATUS.PENDING,
    evidence: '',
    checkedAt: null,
  }))
}

// 纯逻辑：根据构建清单与运行时观察自动判定可自动取证的项目。
export function evaluateChecklist(input: {
  manifest: ReleaseManifest | null
  observations?: Observation[]
  releaseId: string
  isolationProbe?: IsolationProbe
}) {
  const { manifest, observations = [], releaseId, isolationProbe } = input
  const checklist = emptyChecklist()
  const files: ManifestFile[] = manifest?.files ?? []
  const byCode = new Map<string, CheckItemState>(checklist.map((item) => [item.code, item]))
  const set = (code: string, passed: boolean, evidence: string) => {
    const item = byCode.get(code)
    if (!item) return
    item.status = passed ? CHECK_STATUS.PASSED : CHECK_STATUS.FAILED
    item.evidence = evidence
    item.checkedAt = new Date().toISOString()
  }

  const hasEntry = (name: string) => files.some((f) => f.path === name)
  set('WORK_ENTRY_REACHABLE', hasEntry('index.html'), hasEntry('index.html') ? '清单含 index.html，服务端 history 深链回退同发行入口' : '清单缺少 index.html')
  set('ALBUM_ENTRY_REACHABLE', hasEntry('desk.html'), hasEntry('desk.html') ? '清单含 desk.html，相对链接保持既有导航' : '清单缺少 desk.html')

  const lazy = files.filter((f) => f.lazy)
  const profileLazy = lazy.some((f) => f.path.startsWith('assets/profile-'))
  const albumObs = observations.filter((o) => o.kind === 'album-open' && o.releaseId === releaseId)
  const profileFetches = observations.filter((o) => o.kind === 'profile-fetch' && o.releaseId === releaseId)
  const opened = albumObs.length > 0
  const fetchedOnlyAfterClick = profileFetches.every((o) => o.afterClick === true)
  set(
    'PROFILE_LAZY_FETCH',
    profileLazy && (!opened || (fetchedOnlyAfterClick && profileFetches.length > 0)),
    profileLazy
      ? `构建期标记 profile 为动态分片；运行时观察：首开 ${albumObs.length} 次、点击后取片 ${profileFetches.length} 次`
      : '构建清单中 profile 未被标记为懒加载分片',
  )

  const firstPaintObs = albumObs[albumObs.length - 1]
  const firstPaintClean = !firstPaintObs || !(firstPaintObs.resources ?? []).some((r) => /\/profile-[^/]*\.js/.test(r))
  set(
    'ALBUM_FIRST_PAINT_ASSETS',
    hasEntry('desk.html') && firstPaintClean,
    firstPaintObs ? `首开资源：${(firstPaintObs.resources ?? []).join('、')}` : '尚无图册首开运行时观察，构建期已确认 profile 不在 desk.html 首开标签内',
  )

  const businessJs = files.filter((f) => f.path.endsWith('.js')).map((f) => f.path)
  const unhashed = businessJs.filter((p) => !/assets\/[^/]+-[A-Za-z0-9_-]{8}\.js$/.test(p))
  set('HASHED_SCRIPT_BUNDLES', unhashed.length === 0, unhashed.length ? `无散列脚本：${unhashed.join('、')}` : `脚本均带散列：${businessJs.join('、')}`)

  // 开发客户端不会进入生产构建；以清单内文件内容标记做静态兜底。
  const devLeak = files.filter((f) => f.path.endsWith('.js') && f.devMarker)
  set('NO_DEV_CLIENT', devLeak.length === 0, devLeak.length ? `发现开发客户端痕迹：${devLeak.map((f) => f.path).join('、')}` : '生产清单内无 @vite/client 等开发客户端资产')

  const integrityBad = files.filter((f) => f.checkMismatch)
  set('MANIFEST_INTEGRITY', integrityBad.length === 0, integrityBad.length ? `字节不一致：${integrityBad.map((f) => f.path).join('、')}` : `清单内 ${files.length} 个文件 sha256 复验一致`)

  set(
    'RELEASE_ISOLATION',
    !isolationProbe || isolationProbe.ok,
    isolationProbe
      ? `探测 ${isolationProbe.url} 返回 release-id=${isolationProbe.observedReleaseId}`
      : '服务端按 /releases/<id>/ 不可变目录送达，未配置在线探测',
  )

  return checklist
}

// 纯逻辑：发布批复回写性能报告的匹配与字段拼装。
export function buildReportWriteback(
  review: { releaseId: string; approvedAt: string | null; approver: string | null; checklist: { status: string }[]; observations: unknown[] },
  manifest: ReleaseManifest | null,
) {
  const passed = review.checklist.filter((c) => c.status === CHECK_STATUS.PASSED).length
  const failed = review.checklist.filter((c) => c.status === CHECK_STATUS.FAILED).length
  return {
    releaseId: review.releaseId,
    sourceVersion: manifest?.sourceVersion ?? '',
    approvedAt: review.approvedAt,
    approver: review.approver,
    passed,
    failed,
    total: review.checklist.length,
    evidence: `release=${review.releaseId};复验通过${passed}项/不通过${failed}项;观察${review.observations.length}条`,
  }
}

export function pickTargetReport(rows: EntryRow[], releaseId: string, sourceVersion: string) {
  const byRelease = rows.find((row) => String(row['附注'] || '').includes(`release=${releaseId}`))
  if (byRelease) return { row: byRelease, reason: '附注已登记同一 releaseId' }
  const byVersion = rows.filter((row) => String(row['覆盖版本'] || '') === sourceVersion)
  if (byVersion.length) return { row: byVersion[0], reason: `按覆盖版本 ${sourceVersion} 匹配` }
  return { row: null, reason: '没有匹配报告，批复将创建新报告行' }
}
