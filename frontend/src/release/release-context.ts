// 运行时发行上下文：从构建期注入的 meta 与页面路径判断当前命中的发行和基路径。
// 生产地址形如 /releases/rel-xxxx/ 或公共地址 /（current 指针）。
export type ReleaseContext = {
  releaseId: string | null
  base: string
  isImmutable: boolean
}

function metaReleaseId(): string | null {
  if (typeof document === 'undefined') return null
  const meta = document.querySelector('meta[name="release-id"]')
  if (!meta || typeof meta.getAttribute !== 'function') return null
  return meta.getAttribute('content')?.trim() || null
}

export function detectReleaseContext(pathname = typeof window !== 'undefined' ? window.location.pathname : '/'): ReleaseContext {
  const match = pathname.match(/^(\/releases\/(rel-[a-z0-9-]+))\//)
  if (match) {
    return { releaseId: match[2], base: `${match[1]}/`, isImmutable: true }
  }
  return { releaseId: metaReleaseId(), base: '/', isImmutable: false }
}

export async function loadReleaseManifest(context: ReleaseContext): Promise<Record<string, unknown> | null> {
  if (typeof fetch !== 'function') return null
  try {
    const response = await fetch(`${context.base}release-manifest.json`, { headers: { accept: 'application/json' } })
    if (!response.ok) return null
    return (await response.json()) as Record<string, unknown>
  } catch {
    return null
  }
}
