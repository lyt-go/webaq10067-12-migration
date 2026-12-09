// 发行生命周期 CLI：publish / switch / rollback / list / current / verify。
// 所有切换都走符号链接原子替换，并写入只追加的审计日志，回滚沿原发布记录找回复行。
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { buildRelease, sha256, RELEASES_DIR } from './release-build.mjs'
import { atomicallyLink } from './release-serve.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const POINTER = 'current'
const AUDIT_LOG = join(RELEASES_DIR, 'audit-log.jsonl')

function fail(message) {
  process.stderr.write(`错误：${message}\n`)
  process.exitCode = 1
}

function readAudit() {
  if (!existsSync(AUDIT_LOG)) return []
  return readFileSync(AUDIT_LOG, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function audit(action, from, to, extra = {}) {
  const entry = {
    ts: new Date().toISOString(),
    action,
    from,
    to,
    operator: process.env.USER || process.env.USERNAME || 'unknown',
    ...extra,
  }
  appendFileSync(AUDIT_LOG, `${JSON.stringify(entry)}\n`, 'utf8')
  return entry
}

function manifestPath(releaseId) {
  return join(RELEASES_DIR, releaseId, 'release-manifest.json')
}

function loadManifest(releaseId) {
  const path = manifestPath(releaseId)
  if (!existsSync(path)) {
    fail(`发行 ${releaseId} 不存在`)
    return null
  }
  return JSON.parse(readFileSync(path, 'utf8'))
}

// 复验发行目录里的实际字节是否仍与发布时清单一致（回滚后可达的同一份生产资产）。
export function verifyRelease(releaseId) {
  const manifest = loadManifest(releaseId)
  if (!manifest) return { ok: false, errors: ['发行不存在'] }
  const errors = []
  for (const file of manifest.files) {
    const full = join(RELEASES_DIR, releaseId, file.path)
    if (!existsSync(full)) {
      errors.push(`缺少文件 ${file.path}`)
      continue
    }
    const actual = sha256(readFileSync(full))
    if (actual !== file.sha256) {
      errors.push(`校验失败 ${file.path}：清单 ${file.sha256.slice(0, 8)} 实际 ${actual.slice(0, 8)}`)
    }
  }
  for (const entry of Object.values(manifest.entrypoints)) {
    const html = readFileSync(join(RELEASES_DIR, releaseId, entry), 'utf8')
    if (!html.includes(`content="${releaseId}"`)) {
      errors.push(`${entry} 缺少发行标识 ${releaseId}`)
    }
  }
  return { ok: errors.length === 0, errors, manifest }
}

function currentId() {
  const link = join(RELEASES_DIR, POINTER)
  if (!existsSync(link)) return null
  return readlinkSync(link)
}

function listReleases() {
  if (!existsSync(RELEASES_DIR)) return []
  return readdirSync(RELEASES_DIR)
    .filter((name) => {
      const full = join(RELEASES_DIR, name)
      return lstatSync(full).isDirectory() && name.startsWith('rel-')
    })
    .map((id) => {
      const manifest = JSON.parse(readFileSync(manifestPath(id), 'utf8'))
      return {
        releaseId: id,
        sourceVersion: manifest.sourceVersion,
        files: manifest.files.length,
        lazyChunks: manifest.files.filter((f) => f.lazy).map((f) => f.path),
      }
    })
}

function switchTo(releaseId, action, extra = {}) {
  const verify = verifyRelease(releaseId)
  if (!verify.ok) {
    fail(`发行校验未通过，拒绝切换：${verify.errors.join('；')}`)
    return
  }
  const from = currentId()
  if (from === releaseId) {
    process.stdout.write(`当前指针已经指向 ${releaseId}，无需切换\n`)
    return
  }
  atomicallyLink(RELEASES_DIR, POINTER, releaseId)
  const entry = audit(action, from, releaseId, extra)
  process.stdout.write(
    `已${action === 'rollback' ? '回滚' : '切换'}：${from ?? '(无)'} -> ${releaseId}\n审计记录：${JSON.stringify(entry)}\n`,
  )
}

const [command, ...rest] = process.argv.slice(2)

async function main() {
if (command === 'publish') {
  const skipBuild = rest.includes('--skip-build')
  const result = buildRelease({ skipBuild })
  const verify = verifyRelease(result.releaseId)
  if (!verify.ok) {
    fail(`发行校验未通过：${verify.errors.join('；')}`)
  } else {
    audit('publish', currentId(), result.releaseId, { reused: result.reused })
    process.stdout.write(
      `发行已暂存并校验通过：${result.releaseId}（${result.reused ? '复用既有不可变目录' : '新建'}）\n`,
    )
    if (!currentId()) {
      atomicallyLink(RELEASES_DIR, POINTER, result.releaseId)
      audit('switch', null, result.releaseId, { reason: '首个发行自动发布' })
      process.stdout.write(`首个发行已置为当前：${result.releaseId}\n`)
    } else {
      process.stdout.write(`当前发行未变动，需要切换请执行：node release/release-cli.mjs switch ${result.releaseId}\n`)
    }
  }
} else if (command === 'switch') {
  const releaseId = rest[0]
  if (!releaseId) fail('用法：switch <releaseId>')
  else switchTo(releaseId, 'switch', { reason: rest.slice(1).join(' ') || undefined })
} else if (command === 'rollback') {
  const log = readAudit()
  const from = currentId()
  // 沿原发布记录找最近一次把当前发行切上来的事件，再取它之前的发行。
  const swaps = log.filter((e) => e.to === from && (e.action === 'switch' || e.action === 'rollback'))
  const lastSwap = swaps[swaps.length - 1]
  const target = rest[0] || lastSwap?.from
  if (!target) fail('审计日志中没有可回滚的上一发行，也可用 rollback <releaseId> 显式指定')
  else switchTo(target, 'rollback', { followedAuditEntry: lastSwap?.ts ?? null })
} else if (command === 'list') {
  const current = currentId()
  for (const item of listReleases()) {
    process.stdout.write(
      `${item.releaseId === current ? '* ' : '  '}${item.releaseId}  源版本 ${item.sourceVersion}  文件 ${item.files}  懒加载 ${item.lazyChunks.join(',') || '无'}\n`,
    )
  }
  process.stdout.write(`当前指针：${current ?? '(未发布)'}\n`)
} else if (command === 'current') {
  process.stdout.write(`${currentId() ?? '(未发布)'}\n`)
} else if (command === 'verify') {
  const releaseId = rest[0] || currentId()
  if (!releaseId) fail('没有可复验的发行')
  else {
    const result = verifyRelease(releaseId)
    process.stdout.write(
      result.ok
        ? `${releaseId} 复验通过：${result.manifest.files.length} 个文件字节与发布清单一致\n`
        : `${releaseId} 复验失败：${result.errors.join('；')}\n`,
    )
    if (!result.ok) process.exitCode = 1
  }
} else {
  fail(
    '可用命令：publish [--skip-build] | switch <releaseId> | rollback [releaseId] | list | current | verify [releaseId]',
  )
}
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main()
}
