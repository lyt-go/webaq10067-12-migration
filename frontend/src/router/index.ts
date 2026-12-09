import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import ReleaseReviewView from '@/views/ReleaseReviewView.vue'
import { detectReleaseContext } from '@/release/release-context'

// 路由基路径跟随当前发行目录：公共地址为 /，不可变发行地址为 /releases/<id>/，
// 同一份构建产物在两个地址下的深链都落在自身发行内。
const { base } = detectReleaseContext()

const router = createRouter({
  history: createWebHistory(base),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    { path: '/release-review', name: 'release-review', component: ReleaseReviewView },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
