<template>
  <section class="page" data-module="release-review">
    <header class="page-head">
      <div>
        <h2>静态生产发行复核</h2>
        <p class="page-desc">
          同一份复验清单贯穿切换前后两个发行；观察按发行分键保存，批复回写性能报告的复验项目。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn" type="button" data-testid="refresh-review" @click="load">重新取证</button>
        <button class="btn primary" type="button" data-testid="approve-release" :disabled="!canApprove" @click="approve">
          发布批复
        </button>
      </div>
    </header>

    <article class="release-card">
      <h3>当前发行上下文</h3>
      <dl class="release-meta">
        <dt>发行标识</dt><dd data-testid="ctx-release-id">{{ bundle?.context.releaseId ?? 'dev（开发客户端，不产生发布批复）' }}</dd>
        <dt>访问基路径</dt><dd>{{ bundle?.context.base ?? '/' }}</dd>
        <dt>不可变地址</dt><dd>{{ bundle?.context.isImmutable ? '是（/releases/<id>/）' : '否（公共 current 指针）' }}</dd>
        <dt>源版本</dt><dd>{{ sourceVersion }}</dd>
        <dt>隔离探测</dt>
        <dd data-testid="isolation-probe">
          <template v-if="!bundle?.isolationProbe">公共地址无需在线探测，服务端按不可变目录隔离</template>
          <template v-else-if="bundle.isolationProbe.ok">通过：{{ bundle.isolationProbe.url }} 命中 {{ bundle.isolationProbe.observedReleaseId }}</template>
          <template v-else>失败：{{ bundle.isolationProbe.url }}</template>
        </dd>
      </dl>
    </article>

    <article class="release-card">
      <h3>复验项目清单</h3>
      <table class="data-table">
        <thead>
          <tr><th>复验项</th><th>取证方式</th><th>状态</th><th>凭证</th><th>人工复核</th></tr>
        </thead>
        <tbody>
          <tr v-for="item in bundle?.review.checklist ?? []" :key="item.code" :data-testid="`check-${item.code}`">
            <td>{{ item.label }}</td>
            <td>{{ item.auto ? '自动' : '人工' }}</td>
            <td :data-status="item.status">{{ item.status }}</td>
            <td class="evidence-cell">{{ item.evidence || '—' }}</td>
            <td v-if="!item.auto">
              <div class="row-actions">
                <button class="link" type="button" :data-testid="`pass-${item.code}`" @click="manual(item.code, '通过')">通过</button>
                <button class="link" type="button" :data-testid="`fail-${item.code}`" @click="manual(item.code, '不通过')">不通过</button>
              </div>
            </td>
            <td v-else>—</td>
          </tr>
        </tbody>
      </table>
    </article>

    <article class="release-card">
      <h3>真实浏览器观察（按发行隔离存储）</h3>
      <p class="page-desc">图册首开与点击后取片的实际记录；进入 desk.html 点击“查看沿线剖面”后回到本页重新取证。</p>
      <table class="data-table">
        <thead><tr><th>时刻</th><th>类型</th><th>发行</th><th>点击后</th><th>详情</th></tr></thead>
        <tbody>
          <tr v-for="(obs, idx) in observations" :key="idx" :data-testid="`obs-${idx}`">
            <td>{{ obs.at }}</td>
            <td>{{ obs.kind }}</td>
            <td>{{ obs.releaseId }}</td>
            <td>{{ obs.afterClick ? '是' : '—' }}</td>
            <td class="evidence-cell">{{ obs.resources ? obs.resources.join('、') : obs.url }}</td>
          </tr>
          <tr v-if="!observations.length"><td colspan="5" class="empty-state">暂无观察记录</td></tr>
        </tbody>
      </table>
    </article>

    <article v-if="storedReviews.length > 1" class="release-card">
      <h3>本机已存的其他发行复核（独立回查）</h3>
      <ul>
        <li v-for="entry in storedReviews" :key="entry.releaseId" :data-testid="`stored-${entry.releaseId}`">
          {{ entry.releaseId }}：观察 {{ entry.review.observations.length }} 条，批复
          {{ entry.review.approvedAt ? `已批复（${entry.review.approvedAt}）` : '未批复' }}
        </li>
      </ul>
    </article>

    <footer class="page-foot">
      <span data-testid="approve-state">{{ approveMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  allStoredReviews,
  approveReview,
  loadReviewBundle,
  setManualCheck,
  type ReviewBundle,
} from '@/release/release-service'
import { CHECK_STATUS } from '@/release/checklist'
import { addObservation } from '@/release/review-store'
import { detectReleaseContext } from '@/release/release-context'

const bundle = ref<ReviewBundle | null>(null)
const storedReviews = ref<{ releaseId: string; review: ReviewBundle['review'] }[]>([])
const approveMessage = ref('')
const manifestRef = ref<Record<string, unknown> | null>(null)

const observations = computed(() => bundle.value?.review.observations ?? [])
const sourceVersion = computed(() => String((manifestRef.value as { sourceVersion?: string } | null)?.sourceVersion ?? '—'))
const canApprove = computed(() => {
  const items = bundle.value?.review.checklist ?? []
  return Boolean(bundle.value?.context.releaseId) && items.every((item) => item.status !== CHECK_STATUS.PENDING)
})

function recordWorkbenchOpen() {
  const context = detectReleaseContext()
  addObservation(context.releaseId ?? 'dev', {
    kind: 'workbench-open',
    releaseId: context.releaseId ?? 'dev',
    at: new Date().toISOString(),
    url: window.location.href,
  })
}

async function load() {
  recordWorkbenchOpen()
  bundle.value = await loadReviewBundle()
  manifestRef.value = bundle.value.manifest
  storedReviews.value = allStoredReviews()
}

function manual(code: string, status: string) {
  const evidence = window.prompt(`请填写「${code}」的真实观察凭证`, '')
  if (evidence === null) return
  setManualCheck(code, status, evidence || '人工勾选，未附文字凭证')
  void load()
}

function approve() {
  const approver = window.prompt('批复人', '')
  if (approver === null) return
  const result = approveReview(approver, manifestRef.value)
  approveMessage.value = `已回写性能报告：${result.writeback.evidence}（${result.target.reason}）`
  void load()
}

onMounted(load)
</script>

<style scoped>
.release-card {
  background: #fff;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
  margin-bottom: 16px;
}
.release-card h3 { margin: 0 0 10px; font-size: 14px; color: #334155; }
.release-meta { display: grid; grid-template-columns: 120px 1fr; gap: 6px 12px; margin: 0; }
.release-meta dt { color: var(--muted); font-size: 12px; }
.release-meta dd { margin: 0; font-size: 13px; }
.evidence-cell { font-size: 12px; color: #475569; max-width: 420px; word-break: break-all; }
</style>
