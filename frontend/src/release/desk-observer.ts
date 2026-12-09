// 图册真实浏览器观察：
// - 首开时记录实际发起的资源，用于证明 profile 散列分片不在首开资源里；
// - 监听“查看沿线剖面”点击，随后出现的 profile 分片请求标记 afterClick=true。
// 观察结果按发行分键写入 localStorage，供工作台复验页回查。
import { detectReleaseContext } from './release-context'
import { addObservation } from './review-store'

function resourceUrls(): string[] {
  if (typeof performance === 'undefined' || !performance.getEntriesByType) return []
  return performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((url) => /\.(js|css|woff2?|png|jpe?g|webp|svg|ico)(\?|$)/.test(url))
}

export function startAlbumObserver(): void {
  if (typeof window === 'undefined') return
  const { releaseId } = detectReleaseContext()
  const currentRelease = releaseId ?? 'dev'

  window.addEventListener('load', () => {
    // load 之后再取一帧资源列表，profile 若被提前拉取会在这里暴露。
    setTimeout(() => {
      addObservation(currentRelease, {
        kind: 'album-open',
        releaseId: currentRelease,
        at: new Date().toISOString(),
        url: window.location.href,
        resources: resourceUrls(),
      })
    }, 0)
  })

  const button = document.querySelector('#open')
  button?.addEventListener('click', () => {
    const before = new Set(resourceUrls())
    const deadline = Date.now() + 5000
    const watch = () => {
      for (const url of resourceUrls()) {
        if (!before.has(url) && /\/profile-[^/]*\.js/.test(url)) {
          addObservation(currentRelease, {
            kind: 'profile-fetch',
            releaseId: currentRelease,
            at: new Date().toISOString(),
            url,
            afterClick: true,
          })
          return
        }
      }
      if (Date.now() < deadline) setTimeout(watch, 50)
    }
    watch()
  })
}
