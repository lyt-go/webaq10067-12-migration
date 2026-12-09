// 最小浏览器全局 shim：只实现观察器与复核服务在 node:test 中实际用到的能力，
// 不引入 jsdom 等第三方依赖。支持按测试需要切换 location 与资源观察列表。
export function installBrowserShim(initial = {}) {
  const store = new Map()
  const listeners = new Map()
  const elements = new Map()
  const state = {
    href: initial.href ?? 'http://127.0.0.1:8080/',
    pathname: initial.pathname ?? '/',
    resources: initial.resources ?? [],
    fetchHandler: initial.fetchHandler ?? null,
  }

  function makeElement(id) {
    return {
      id,
      listeners: {},
      addEventListener(event, fn) {
        ;(this.listeners[event] ??= []).push(fn)
      },
      async dispatch(event) {
        for (const fn of this.listeners[event] ?? []) await fn({ type: event })
      },
    }
  }

  globalThis.window = {
    location: state,
    addEventListener(event, fn) {
      ;(listeners[event] ??= []).push(fn)
    },
    async dispatch(event) {
      for (const fn of listeners[event] ?? []) await fn({ type: event })
    },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => void store.set(k, String(v)),
      removeItem: (k) => void store.delete(k),
      key: (i) => [...store.keys()][i] ?? null,
      get length() {
        return store.size
      },
      clear: () => store.clear(),
    },
  }
  globalThis.localStorage = globalThis.window.localStorage
  globalThis.document = {
    querySelector(selector) {
      if (selector.startsWith('#')) {
        const id = selector.slice(1)
        if (!elements.has(id)) elements.set(id, makeElement(id))
        return elements.get(id)
      }
      if (selector.includes('meta[name="release-id"]')) {
        return state.metaContent
          ? { getAttribute: (name) => (name === 'content' ? state.metaContent : null) }
          : null
      }
      return null
    },
  }
  globalThis.performance = {
    getEntriesByType(type) {
      if (type !== 'resource') return []
      return state.resources.map((name) => ({ name }))
    },
  }
  globalThis.fetch = async (url, options) =>
    state.fetchHandler ? state.fetchHandler(url, options) : { ok: false, status: 404, json: async () => null }
  globalThis.prompt = () => null

  return {
    store,
    state,
    element(id) {
      return this && elements.get(id)
    },
    elements,
    setLocation(pathname, href) {
      state.pathname = pathname
      state.href = href ?? `http://127.0.0.1:8080${pathname}`
    },
    setResources(resources) {
      state.resources = resources
    },
    setMetaContent(content) {
      state.metaContent = content
    },
    setFetchHandler(fn) {
      state.fetchHandler = fn
    },
  }
}
