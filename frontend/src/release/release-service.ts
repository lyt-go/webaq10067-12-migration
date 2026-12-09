// 发行复核服务：汇总清单与观察、执行隔离探测，并把发布批复回写到性能报告模块。
import { listRows, saveRows } from '@/data/local-store'
import {
  buildReportWriteback,
  evaluateChecklist,
  pickTargetReport,
  CHECK_STATUS,
  type ReleaseManifest,
} from './checklist'
import {
  listReviewKeys,
  loadReview,
  markApproved,
  replaceChecklist,
  updateCheckItem,
  type ReviewState,
} from './review-store'
import { detectReleaseContext, loadReleaseManifest } from './release-context'

async function probeIsolation(releaseId: string, base: string) {
  if (typeof fetch !== 'function') return null
  try {
    const url = `${base}release-manifest.json`
    const response = await fetch(url, { cache: 'no-store' })
    if (!response.ok) return { ok: false, url, observedReleaseId: null }
    const manifest = await response.json()
    const observed = String(manifest.releaseId ?? '')
    return { ok: observed === releaseId, url, observedReleaseId: observed || null }
  } catch (error) {
    return { ok: false, url: `${base}release-manifest.json`, observedReleaseId: null, error: String(error) }
  }
}

export type ReviewBundle = {
  context: ReturnType<typeof detectReleaseContext>
  manifest: Record<string, unknown> | null
  review: ReviewState
  isolationProbe: Awaited<ReturnType<typeof probeIsolation>>
}

export async function loadReviewBundle(): Promise<ReviewBundle> {
  const context = detectReleaseContext()
  const releaseId = context.releaseId ?? 'dev'
  const manifest = await loadReleaseManifest(context)
  const review = loadReview(releaseId)
  const isolationProbe = context.isImmutable
    ? await probeIsolation(releaseId, context.base)
    : null
  const checklist = evaluateChecklist({
    manifest: manifest as ReleaseManifest | null,
    observations: review.observations,
    releaseId,
    isolationProbe,
  })
  // 自动项有新证据时刷新；人工项保留领用人的勾选与证据。
  const manual = new Map(review.checklist.filter((c) => !c.auto).map((c) => [c.code, c]))
  const merged = checklist.map((item) => manual.get(item.code) ?? item)
  replaceChecklist(releaseId, merged)
  return { context, manifest, review: loadReview(releaseId), isolationProbe }
}

export function setManualCheck(code: string, status: string, evidence: string): ReviewState {
  const releaseId = detectReleaseContext().releaseId ?? 'dev'
  return updateCheckItem(releaseId, code, status, evidence)
}

// 发布批复：复验项目清单与观察随批复写入性能报告（已确认状态的报告行可继续回查）。
export function approveReview(
  approver: string,
  manifest: Record<string, unknown> | null,
): { review: ReviewState; writeback: ReturnType<typeof buildReportWriteback>; target: { row: unknown; reason: string } } {
  const context = detectReleaseContext()
  const releaseId = context.releaseId ?? 'dev'
  const review = markApproved(releaseId, approver)
  const writeback = buildReportWriteback(review, manifest as ReleaseManifest | null)

  const rows = listRows('report')
  const target = pickTargetReport(rows, releaseId, writeback.sourceVersion)
  const stamp = `发布批复：${writeback.evidence}；批复人=${review.approver}；批复时刻=${review.approvedAt}`
  if (target.row) {
    const next = rows.map((row) =>
      row.id === target.row.id
        ? {
            ...row,
            附注: `${String(row['附注'] ?? '')} ${stamp}`.trim(),
            复验凭证: writeback.evidence,
            状态备注: `复验通过${writeback.passed}项/不通过${writeback.failed}项`,
          }
        : row,
    )
    saveRows('report', next)
  } else {
    const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
    const entry = {
      id,
      报告标题: `静态生产发行 ${releaseId} 发布批复`,
      覆盖版本: writeback.sourceVersion || '0.0.0',
      生成时刻: review.approvedAt?.slice(0, 10) ?? new Date().toISOString().slice(0, 10),
      登记编号: `REPO-${String(id).padStart(4, '0')}`,
      负责人: review.approver ?? 'unknown',
      生效版本: writeback.sourceVersion || '0.0.0',
      附注: stamp,
      复验凭证: writeback.evidence,
      状态备注: `复验通过${writeback.passed}项/不通过${writeback.failed}项`,
      status: '已确认',
      pending: false,
      abnormal: false,
    }
    saveRows('report', [...rows, entry])
  }
  return { review, writeback, target }
}

export function allStoredReviews(): { releaseId: string; review: ReviewState }[] {
  return listReviewKeys().map((releaseId) => ({ releaseId, review: loadReview(releaseId) }))
}

export { CHECK_STATUS }
