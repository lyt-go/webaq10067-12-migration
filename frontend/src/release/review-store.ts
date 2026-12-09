// 发行复核凭证存储：按 releaseId 分键，切换并发复核时各发行的观察与批复互不串用。
// 工作台业务记录仍用 perf-profile-desk:entries，两套数据独立回查。
import { emptyChecklist, type CHECK_STATUS } from './checklist'

const KEY_PREFIX = 'perf-profile-desk:release-review:'

export type Observation = {
  kind: 'album-open' | 'profile-fetch' | 'workbench-open'
  releaseId: string
  at: string
  url: string
  afterClick?: boolean
  resources?: string[]
}

export type CheckItemState = {
  code: string
  label: string
  auto: boolean
  status: string
  evidence: string
  checkedAt: string | null
}

export type ReviewState = {
  releaseId: string
  createdAt: string
  observations: Observation[]
  checklist: CheckItemState[]
  approvedAt: string | null
  approver: string | null
}

function storageKey(releaseId: string): string {
  return `${KEY_PREFIX}${releaseId || 'dev'}`
}

function freshReview(releaseId: string): ReviewState {
  return {
    releaseId,
    createdAt: new Date().toISOString(),
    observations: [],
    checklist: emptyChecklist(),
    approvedAt: null,
    approver: null,
  }
}

export function loadReview(releaseId: string): ReviewState {
  if (typeof window === 'undefined' || !window.localStorage) return freshReview(releaseId)
  const raw = window.localStorage.getItem(storageKey(releaseId))
  if (!raw) return freshReview(releaseId)
  try {
    const parsed = JSON.parse(raw) as ReviewState
    return { ...freshReview(releaseId), ...parsed, releaseId }
  } catch {
    return freshReview(releaseId)
  }
}

export function saveReview(review: ReviewState): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(storageKey(review.releaseId), JSON.stringify(review))
}

export function addObservation(releaseId: string, observation: Observation): ReviewState {
  const review = loadReview(releaseId)
  review.observations.push(observation)
  saveReview(review)
  return review
}

export function updateCheckItem(
  releaseId: string,
  code: string,
  status: string,
  evidence: string,
): ReviewState {
  const review = loadReview(releaseId)
  const item = review.checklist.find((entry) => entry.code === code)
  if (item) {
    item.status = status
    item.evidence = evidence
    item.checkedAt = new Date().toISOString()
  }
  saveReview(review)
  return review
}

export function replaceChecklist(releaseId: string, checklist: CheckItemState[]): ReviewState {
  const review = loadReview(releaseId)
  review.checklist = checklist
  saveReview(review)
  return review
}

export function markApproved(releaseId: string, approver: string): ReviewState {
  const review = loadReview(releaseId)
  review.approvedAt = new Date().toISOString()
  review.approver = approver.trim() || 'anonymous'
  saveReview(review)
  return review
}

export function listReviewKeys(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  const keys: string[] = []
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i)
    if (key?.startsWith(KEY_PREFIX)) keys.push(key.slice(KEY_PREFIX.length))
  }
  return keys
}

export type { CHECK_STATUS }
