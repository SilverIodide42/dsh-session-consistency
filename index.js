/**
 * dsh-session-consistency — host half.
 *
 * Mounts one prefixed HTTP route (/session-consistency/api) on the host
 * webServer and serves the three-location consistency model, the
 * workspace doctor check:
 *
 *   GET  /session-consistency/api/status   → summary + session list
 *   GET  /session-consistency/api/plan     → purge plan (dry-run, no writes)
 *   POST /session-consistency/api/purge    { apply?: boolean, orphans?: boolean }
 *                                      → backup + purge (apply=true) or plan
 *   GET  /session-consistency/api/doctor   → workspace health check (integrated
 *                                        from tools/workspace-doctor; read-only,
 *                                        needs the workspace-doctor libs on disk)
 *   POST /session-consistency/api/archive  { ids: string[], hide?: boolean }
 *                                      → archive (hide=true, default) / unarchive via
 *                                        the host's own workspace RPC (consistency
 *                                        guaranteed by the host, not by us)
 *   POST /session-consistency/api/delete   { ids: string[], apply?: boolean, includeUnhidden?: boolean }
 *                                      → PERMANENT delete: session dirs + projcache + index
 *                                        (archived sessions only unless includeUnhidden;
 *                                        always backs up first; dry-run by default)
 *                                      apply:true + deferLive:true → delete cold targets now and
 *                                        enqueue live archived targets for the next host start
 *                                        (still refuses unarchived and subagent targets)
 *
 * The route handler follows the dsh-usage-statistics-panel conventions:
 * loopback/trusted-origin fence, JSON envelope { ok, value | error }.
 * Purge ALWAYS backs up first (workspace backup dir), exactly like the CLI.
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

export const name = 'dsh-session-consistency'

export const inject = ['webServer']

// DSH 0.3's session-persistence-jsonl writes one canonical log per format
// generation: `session.jsonl` (v0), `session.v<generation>.jsonl` for later
// generations, each optionally zstd-compressed (`.zstd`). Compression is a
// supported config (`zstd` | `none`) and older generations remain on disk
// until migrated, so testing only for `session.v4.jsonl.zstd` would classify
// perfectly valid sessions as residue and let purge delete them.
// Sources: dsh-session-format/src/filename.ts + dsh-session-persistence-jsonl/src/format.ts.
const LOG_FILE_RE = /^session(?:\.v([1-9][0-9]*))?\.jsonl(?:\.zstd)?$/u
const SESSION_FILE = 'session.v4.jsonl.zstd' // legacy fallback for older backup manifests only
const PROJCACHE_DIR = path.join('storages', 'session_projcache', 'sessions')
const WORKSPACE_JSON = path.join('storages', 'workspace.json')
// Durable requests created when a user asks to delete an archived session that
// the running host still holds as a live runtime. Processed before the client
// can re-activate the session on the next host start.
const PENDING_DELETE_FILE = path.join('storages', 'session-consistency-pending-delete.json')
const PLUGIN_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version }
  catch { return null }
})()
// Reported by GET /host so a reload/restart can be checked without deleting data.
const PLUGIN_BUILD = '0.1.9'
// 会话 ID 两种形态：老版 session-<uuid> 与新版裸 <uuid>（2026-10-25 实测 DSH 新建会话无前缀）
const UUID_STR = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const SESSION_ID_RE = new RegExp('^(?:session-)?' + UUID_STR + '$', 'i')
// Archive/delete still cap ids at 1000; the larger body budget leaves room for
// a preview-bound purge carrying several thousand concrete target ids.
const MAX_BODY_BYTES = 262144
// 1000 UUIDs fit comfortably inside MAX_BODY_BYTES. The old 200-id limit
// silently contradicted the panel's "select all shown" action once a user
// accumulated selections across filters.
const MAX_BATCH_IDS = 1000

/** Same semantics as @deepseek-ai/dsh-home-paths (DSH_HOME or ~/.dsh). */
function resolveDshHome() {
  const env = process.env.DSH_HOME
  const selected = env !== undefined && env.trim() !== '' ? env : path.join(os.homedir(), '.dsh')
  const expanded = selected === '~' ? os.homedir()
    : selected.startsWith('~/') || selected.startsWith('~\\') ? path.join(os.homedir(), selected.slice(2))
    : selected
  return path.resolve(expanded)
}

// ---------- scanning (ported from the CLI, identical semantics) ----------

function scanSessionDirs(dshDir) {
  const sessionsRoot = path.join(dshDir, 'sessions')
  const out = new Map()
  if (!fs.existsSync(sessionsRoot)) return out
  for (const wsKey of fs.readdirSync(sessionsRoot)) {
    const wsDir = path.join(sessionsRoot, wsKey)
    let st
    try { st = fs.statSync(wsDir) } catch { continue }
    if (!st.isDirectory()) continue
    for (const sid of fs.readdirSync(wsDir)) {
      if (!SESSION_ID_RE.test(sid)) continue
      const sDir = path.join(wsDir, sid)
      let sst
      try { sst = fs.statSync(sDir) } catch { continue }
      if (!sst.isDirectory()) continue
      let logFiles = []; let size = null; let mtimeMs = null
      try {
        for (const name of fs.readdirSync(sDir)) {
          if (!LOG_FILE_RE.test(name)) continue
          try {
            const fst = fs.statSync(path.join(sDir, name))
            // A zero-byte file is not a committed DSH log: materialization
            // writes the header atomically, and sessionPersistence.list()
            // ignores empty/unreadable generations. Counting an empty
            // placeholder as "the chat is still here" would hide residue.
            if (!fst.isFile() || fst.size <= 0) continue
            logFiles.push({ name, size: fst.size })
            size = (size ?? 0) + fst.size
            mtimeMs = Math.max(mtimeMs ?? 0, fst.mtimeMs)
          } catch { /* file vanished mid-scan */ }
        }
      } catch { /* unreadable dir is handled as no log */ }
      logFiles.sort((a, b) => a.name.localeCompare(b.name))
      if (logFiles.length === 0) { size = null; mtimeMs = null }
      // hasLog is the authoritative "the chat log is still here" flag: a session
      // directory can exist without any canonical generation log (interrupted
      // writes, manual cleanup) and must not be treated as intact data.
      out.set(sid, { dir: sDir, workspaceKey: wsKey, hasLog: logFiles.length > 0, mtimeMs, size, logFiles })
    }
  }
  return out
}

function scanProjcache(dshDir) {
  const dir = path.join(dshDir, PROJCACHE_DIR)
  const out = new Map()
  if (!fs.existsSync(dir)) return out
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith('.json')) continue
    const id = entry.slice(0, -5)
    if (!SESSION_ID_RE.test(id)) continue
    const file = path.join(dir, entry)
    let meta = {}
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'))
      meta.createdAt = j?.record?.identity?.createdAt ?? null
      meta.title = j?.record?.rows?.title?.val ?? null
      // DSH gives every subagent its own persistable Session, but deliberately
      // keeps it out of workspace.json (it is a child transcript, not a sidebar
      // session). Its projection cache carries rows.subagent.identity.
      const subVal = j?.record?.rows?.subagent?.val
      const subId = subVal && typeof subVal === 'object' ? (subVal.identity ?? subVal) : null
      if (subId && typeof subId === 'object' && (subId.mode != null || subId.label != null)) {
        meta.subagent = {
          mode: subId.mode != null ? String(subId.mode) : null,
          label: subId.label != null ? String(subId.label) : null,
        }
      }
    } catch { meta.parseError = true }
    let mtimeMs = null
    try { mtimeMs = fs.statSync(file).mtimeMs } catch { /* ignore */ }
    out.set(id, { file, mtimeMs, meta })
  }
  return out
}

function readIndex(dshDir) {
  const file = path.join(dshDir, WORKSPACE_JSON)
  if (!fs.existsSync(file)) return null
  let raw
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) }
  catch (e) { throw new Error(`workspace.json parse failed: ${e.message}`) }
  const archived = new Set(raw?.global?.archivedSessionIds ?? [])
  const activeMap = new Map()
  for (const ws of Object.values(raw?.tables?.workspaces ?? {})) {
    for (const sid of ws?.sessionIds ?? []) {
      if (!activeMap.has(sid)) activeMap.set(sid, [])
      activeMap.get(sid).push(ws?.title ?? '')
    }
  }
  return { file, raw, archived, activeMap }
}

/** Ordered workspace records for directory lookup. v3 keeps display order in
 *  global.workspaceIds; the default workspace is tried first because backup and
 *  doctor historically prefer it even when it is not the first display entry. */
function orderedWorkspaceRecords(raw) {
  const table = raw?.tables?.workspaces
  if (!table || typeof table !== 'object' || Array.isArray(table)) return []
  const out = []
  const seen = new Set()
  const add = (id) => {
    if (typeof id !== 'string' || seen.has(id) || !Object.prototype.hasOwnProperty.call(table, id)) return
    const ws = table[id]
    if (!ws || typeof ws !== 'object' || Array.isArray(ws)) return
    seen.add(id)
    out.push(ws)
  }
  add(raw?.global?.defaultWorkspaceId)
  if (Array.isArray(raw?.global?.workspaceIds)) {
    for (const id of raw.global.workspaceIds) add(id)
  }
  for (const id of Object.keys(table)) add(id)
  return out
}

/** Main directory of a stored workspace. DSH workspace v3 replaced the v2
 *  record.path with defaultEnvironmentId -> environments[id].resources[0].path.
 *  Keep the legacy path as a fallback so older fixtures and on-disk v2 units
 *  remain readable (the host itself rewrites v2 records on startup). */
function workspaceDirectory(raw, ws) {
  if (!ws || typeof ws !== 'object') return null
  const envId = ws.defaultEnvironmentId
  const environments = raw?.tables?.environments
  const env = typeof envId === 'string' && environments && typeof environments === 'object'
    && Object.prototype.hasOwnProperty.call(environments, envId) ? environments[envId] : null
  const main = Array.isArray(env?.resources) ? env.resources[0] : null
  if (main && main.kind === 'dir' && typeof main.path === 'string' && main.path.trim() !== '') {
    return main.path
  }
  if (typeof ws.path === 'string' && ws.path.trim() !== '') return ws.path
  return null
}

/** Same path qualification as the host's fullyQualifiedWorkspacePath: on
 *  Windows a drive-qualified path is required, so root-relative `\foo` and
 *  `/foo` are not accepted even though path.isAbsolute() returns true. */
function fullyQualifiedWorkspacePath(p) {
  if (typeof p !== 'string') return false
  if (process.platform !== 'win32') return path.posix.isAbsolute(p)
  const root = path.win32.parse(p).root
  return path.win32.isAbsolute(p) && root !== '\\' && root !== '/'
}

/** First existing workspace directory, in default/display order. */
function firstExistingWorkspaceDirectory(raw) {
  for (const ws of orderedWorkspaceRecords(raw)) {
    const dir = workspaceDirectory(raw, ws)
    if (!dir || !fullyQualifiedWorkspacePath(dir)) continue
    try {
      if (fs.statSync(dir).isDirectory()) return dir
    } catch { /* missing or unreadable: try the next workspace */ }
  }
  return null
}

// ---------- deferred permanent deletion (next host start) ----------

/** Persisted queue of archived session ids the user asked to delete, but which
 *  were still owned by a live runtime in the requesting process. It is only
 *  drained while the target is cold and still archived. */
function pendingDeleteFile(dshDir) {
  return path.join(dshDir, PENDING_DELETE_FILE)
}

function readPendingDeletes(dshDir) {
  const file = pendingDeleteFile(dshDir)
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (e) {
    if (e && e.code === 'ENOENT') return { file, exists: false, ids: [], error: null }
    return { file, exists: true, ids: [], error: `pending-delete file unreadable: ${e.message}` }
  }
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.ids)) {
      throw new Error('expected { version: 1, ids: string[] }')
    }
    if (parsed.ids.some(id => typeof id !== 'string' || !SESSION_ID_RE.test(id))) {
      throw new Error('ids must contain only session ids')
    }
    return { file, exists: true, ids: [...new Set(parsed.ids)], error: null }
  } catch (e) {
    return { file, exists: true, ids: [], error: `pending-delete file is corrupt (${e.message}); leaving it untouched` }
  }
}

function writePendingDeletes(dshDir, ids) {
  const file = pendingDeleteFile(dshDir)
  const clean = [...new Set(ids)]
  if (clean.length === 0) {
    if (fs.existsSync(file)) fs.rmSync(file, { force: true })
    return { file, ids: [] }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true })
  writeIndexAtomic(file, { version: 1, updatedAt: new Date().toISOString(), ids: clean })
  return { file, ids: clean }
}

function addPendingDeletes(dshDir, ids) {
  const pending = readPendingDeletes(dshDir)
  if (pending.error) throw new Error(pending.error)
  const clean = [...new Set(ids.map(String))]
  // Never write a queue value the reader would reject as corrupt.
  if (clean.some(id => !SESSION_ID_RE.test(id))) {
    throw new ApiError(400, 'pending delete ids must be valid session ids')
  }
  const merged = [...new Set([...pending.ids, ...clean])]
  if (merged.length > MAX_BATCH_IDS) {
    throw new ApiError(400, `too many pending deletes (max ${MAX_BATCH_IDS})`)
  }
  writePendingDeletes(dshDir, merged)
  return merged
}

/** Withdraw queued delete intent after a successful restore or re-archive.
 *  Returns the ids actually removed from the queue; a missing queue is a no-op. */
function removePendingDeletes(dshDir, ids) {
  const pending = readPendingDeletes(dshDir)
  if (pending.error) throw new Error(pending.error)
  if (!pending.exists || pending.ids.length === 0) return []
  const drop = new Set(ids.map(String))
  const cancelled = pending.ids.filter(id => drop.has(id))
  if (cancelled.length === 0) return []
  writePendingDeletes(dshDir, pending.ids.filter(id => !drop.has(id)))
  return cancelled
}

function buildReport(dshDir, { subagentIds = null, subagentScanError = null } = {}) {
  const dirs = scanSessionDirs(dshDir)
  const cache = scanProjcache(dshDir)
  let index
  try { index = readIndex(dshDir) }
  catch (e) { return { error: e.message } }
  if (!index) return { error: 'workspace.json not found under ' + dshDir }
  const allIds = new Set([...dirs.keys(), ...cache.keys(), ...index.activeMap.keys(), ...index.archived])
  const sessions = []
  for (const id of allIds) {
    const d = dirs.get(id) ?? null
    const c = cache.get(id) ?? null
    const inIndex = index.activeMap.has(id)
    const hidden = index.archived.has(id)
    // The session log is the data. A projcache entry or an empty session dir is
    // metadata only, so it must not upgrade a broken session to active/archived.
    const hasLog = !!(d && d.hasLog)
    const onDisk = hasLog
    const inCache = !!c
    // 子代理优先于索引/归档状态：DSH 子代理的日志头带 origin:"subagent"，
    // 它永远不是可清理/可归档的工作区会话。只依赖 projcache 会在一份缺失
    // 或损坏的缓存上把子代理误判成孤儿，因此这里同时接受宿主持久化头。
    const isSubagent = !!(c?.meta?.subagent || (subagentIds && subagentIds.has(id)))
    // 归档优先于 active：真实 DSH 数据里 archivedSessionIds 是 sessionIds 的子集，
    // 先判 active 会把所有归档会话误报成 active（归档数恒为 0）。
    let status
    if (isSubagent) status = 'subagent'
    else if (hidden) status = hasLog ? 'archived' : 'tombstone'
    else if (inIndex) status = hasLog ? 'active' : 'missing'
    else status = 'orphan'
    // 残留 = 墓碑、陈旧索引、以及没有日志的归档；日志还在的归档会话不参与批量清理。
    const residual = status === 'tombstone' || status === 'missing'
    sessions.push({
      id,
      status,
      hidden,
      inIndex,
      residual,
      // 归档语义（2026-10-25 实测）：archivedSessionIds = GUI 隐藏集；
      // sessionIds 含全部注册会话（含被隐藏的）。hidden = GUI 侧栏不显示。
      onDisk,
      diskSize: d?.size ?? null,
      mtime: d?.mtimeMs ?? c?.mtimeMs ?? null,
      inCache,
      title: c?.meta?.title ?? null,
      subagent: isSubagent ? (c?.meta?.subagent ?? { mode: null, label: null }) : null,
      createdAt: c?.meta?.createdAt ?? null,
      workspaceKey: d?.workspaceKey ?? null,
      workspaceTitles: index.activeMap.get(id) ?? [],
    })
  }
  sessions.sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0))
  const by = k => sessions.filter(s => s.status === k).length
  const report = {
    dshDir,
    indexFile: index.file,
    sessions,
    summary: {
      total: sessions.length,
      active: by('active'),
      archived: by('archived'),
      archivedResidual: sessions.filter(s => s.status === 'archived' && s.residual).length,
      tombstone: by('tombstone'),
      orphan: by('orphan'),
      subagent: by('subagent'),
      missing: by('missing'),
    },
  }
  if (subagentScanError) report.warnings = ['host subagent scan failed: ' + subagentScanError]
  return report
}

function collectPurgeTargets(report, { includeOrphans = false } = {}) {
  return report.sessions.filter(s => s.residual || (includeOrphans && s.status === 'orphan'))
}

function purgePlanTotals(targets) {
  return {
    sessions: targets.length,
    diskBytes: targets.reduce((n, t) => n + (t.diskSize ?? 0), 0),
    dirCount: targets.filter(t => t.diskDir).length,
    cacheCount: targets.filter(t => t.cacheFile).length,
    indexEntries: targets.length,
    breakdown: {
      archived: targets.filter(t => t.status === 'archived').length,
      tombstone: targets.filter(t => t.status === 'tombstone').length,
      missing: targets.filter(t => t.status === 'missing').length,
      orphan: targets.filter(t => t.status === 'orphan').length,
    },
  }
}

function buildPurgePlan(dshDir, { includeOrphans = false, subagentIds = null, subagentScanError = null } = {}) {
  const report = buildReport(dshDir, { subagentIds, subagentScanError })
  if (report.error) return report
  const dirs = scanSessionDirs(dshDir)
  const cache = scanProjcache(dshDir)
  const targets = collectPurgeTargets(report, { includeOrphans }).map(s => {
    const d = dirs.get(s.id)
    const c = cache.get(s.id)
    return {
      id: s.id,
      status: s.status,
      title: s.title ?? null,
      diskDir: d?.dir ?? null,
      diskSize: d?.size ?? null,
      hasLog: d?.hasLog === true,
      logFiles: d?.logFiles ?? [],
      cacheFile: c?.file ?? null,
    }
  })
  return {
    dshDir,
    indexFile: report.indexFile,
    targets,
    totals: purgePlanTotals(targets),
    ...(report.warnings ? { warnings: report.warnings } : {}),
  }
}

function timeStamp() {
  const d = new Date()
  const p = x => String(x).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Backup stamps must be unique per operation: two purges inside the same
 *  second used to resolve to the same directory and merge their backups. */
function backupStamp() {
  return `${timeStamp()}-${String(new Date().getMilliseconds()).padStart(3, '0')}-${Math.random().toString(36).slice(2, 6)}`
}

/** Backup root: <workspace>\backup\archived-sessions-<stamp>\ when the index
 *  names a workspace directory (v3 environment resource or legacy path), else
 *  <dsh>\backup\... (same default as the CLI). */
function resolveBackupDir(dshDir, indexFile) {
  try {
    const raw = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
    const dir = firstExistingWorkspaceDirectory(raw)
    if (dir) return path.join(dir, 'backup', `archived-sessions-${backupStamp()}`)
  } catch { /* fall through */ }
  return path.join(dshDir, 'backup', `archived-sessions-${backupStamp()}`)
}

function fileSize(file) {
  try { return fs.statSync(file).size } catch { return null }
}

function backupTarget(t, backupDir) {
  if (t.diskDir) {
    const dest = path.join(backupDir, 'sessions', path.basename(t.diskDir))
    fs.cpSync(t.diskDir, dest, { recursive: true })
    if (!fs.existsSync(dest)) throw new Error(`backup verification failed: missing ${dest}`)
    // A session dir without a log is valid residue to purge, but when logs
    // exist every canonical generation/compression file must survive the copy
    // with its size intact — a silently truncated backup would make the
    // "always back up first" promise false.
    const logs = Array.isArray(t.logFiles) && t.logFiles.length > 0
      ? t.logFiles
      : (t.hasLog && t.diskSize != null ? [{ name: SESSION_FILE, size: t.diskSize }] : [])
    for (const lf of logs) {
      const copiedSize = fileSize(path.join(dest, lf.name))
      if (copiedSize !== lf.size) {
        throw new Error(`backup verification failed for ${t.id}: ${lf.name} size ${copiedSize} != ${lf.size}`)
      }
    }
  }
  if (t.cacheFile) {
    const dest = path.join(backupDir, 'projcache', path.basename(t.cacheFile))
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(t.cacheFile, dest)
    if (fileSize(dest) !== fileSize(t.cacheFile)) {
      throw new Error(`backup verification failed for ${t.id}: projcache copy mismatch`)
    }
  }
}

/** Auditable record of what a purge/delete actually backed up. */
function writeBackupManifest(backupDir, kind, plan) {
  const manifest = {
    tool: 'dsh-session-consistency',
    version: PLUGIN_VERSION,
    kind,
    createdAt: new Date().toISOString(),
    indexFile: plan.indexFile,
    indexBackup: 'workspace.json.before',
    targets: plan.targets.map(t => ({
      id: t.id,
      status: t.status,
      title: t.title ?? null,
      sessionDir: t.diskDir ? path.basename(t.diskDir) : null,
      cacheFile: t.cacheFile ? path.basename(t.cacheFile) : null,
      diskSize: t.diskSize ?? null,
      hasLog: t.hasLog === true,
      logFiles: Array.isArray(t.logFiles) ? t.logFiles.map(f => f.name) : [],
    })),
  }
  const file = path.join(backupDir, 'backup.json')
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
  return file
}

/** Rewrite workspace.json atomically: a crash must not leave a half-written
 *  index behind. The rollback copy lives in the backup dir, not in storages/. */
function writeIndexAtomic(file, raw) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + '\n', 'utf8')
  try {
    fs.renameSync(tmp, file)
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }) } catch { /* ignore */ }
    throw e
  }
}

/** Remove ids from every index list that can keep a dead session alive. */
function removeIdsFromIndex(raw, ids) {
  let removedArchived = 0
  let removedSessionIds = 0
  let removedPinned = 0
  const drop = (list) => {
    if (!Array.isArray(list)) return list
    return list.filter(x => !ids.has(x))
  }
  if (Array.isArray(raw.global?.archivedSessionIds)) {
    const before = raw.global.archivedSessionIds.length
    raw.global.archivedSessionIds = drop(raw.global.archivedSessionIds)
    removedArchived = before - raw.global.archivedSessionIds.length
  }
  if (Array.isArray(raw.global?.pinnedSessionIds)) {
    const before = raw.global.pinnedSessionIds.length
    raw.global.pinnedSessionIds = drop(raw.global.pinnedSessionIds)
    removedPinned = before - raw.global.pinnedSessionIds.length
  }
  for (const ws of Object.values(raw.tables?.workspaces ?? {})) {
    if (Array.isArray(ws.sessionIds)) {
      const before = ws.sessionIds.length
      ws.sessionIds = drop(ws.sessionIds)
      removedSessionIds += before - ws.sessionIds.length
    }
  }
  return { removedArchived, removedSessionIds, removedPinned }
}

// ---------- live host bridge（在线一致性；绝不绕过宿主内存态直接改索引） ----------
//
// DSH 0.3 的 workspace.json 与 projcache 的权威副本都在运行中宿主的内存里：
// WorkspaceRegistry.state / table 与 SessionProjectionCache.table 打开后驻留，
// 每次业务写入都会把整份内存状态原子写回磁盘。0.1.3 直接改盘 → 宿主下一次
// 归档/恢复/置顶就把已删 ID 全部写回（12-17 的真实备份清单 16/16 已复活）。
// 因此在线路径改为调用宿主服务自己的公开/实例方法：
//   WorkspaceRegistry.unpinSession / unarchiveSession / workspace.detachSession
//   SessionProjectionCache.table.delete
// 让内存与磁盘一起前进。只有明确标记的离线夹具（单测 ctx.__sessionConsistencyFixture）
// 才允许旧的直接改盘路径；真实宿主拿不到服务时宁可拒绝，不制造"删了又回来"。

function hostService(ctx, name) {
  if (!ctx) return null
  try {
    const viaGet = typeof ctx.get === 'function' ? ctx.get(name) : undefined
    return viaGet ?? ctx[name] ?? null
  } catch { return null }
}

function isSessionLive(ctx, id) {
  const sessions = hostService(ctx, 'sessions')
  return !!(sessions && typeof sessions.get === 'function' && sessions.get(String(id)) !== undefined)
}

function isOfflineFixture(ctx) {
  return !!(ctx && ctx.__sessionConsistencyFixture === true)
}

/** Read-only diagnostics for the live services destructive routes rely on. */
function hostCapabilities(ctx) {
  const out = {
    build: PLUGIN_BUILD,
    registry: { available: false },
    projectionCache: { available: false, table: false },
    liveGuard: false,
    persistence: { available: false },
    registryInternals: { accessible: false },
  }
  const sessions = hostService(ctx, 'sessions')
  out.liveGuard = !!(sessions && typeof sessions.get === 'function')
  const persistence = hostService(ctx, 'sessionPersistence')
  out.persistence.available = !!(persistence && typeof persistence.list === 'function')
  const reg = hostService(ctx, 'workspaceRegistry')
  if (reg) {
    out.registry.available = true
    try {
      const state = assertHostRegistry(reg)
      out.registry.shape = 'ok'
      out.registry.archived = state.archived.length
      out.registry.pinned = state.pinned.length
      out.registry.workspaces = state.workspaces.length
      out.registry.indexedSessions = state.workspaces.reduce((n, ws) => n + rawWorkspaceSessionIds(ws).length, 0)
      // The registry's in-memory header index keeps a deleted session "known"
      // until the host restarts, which is what lets it be re-archived. Private
      // in TypeScript, but a plain property at runtime; reported read-only.
      if (reg.headers && typeof reg.headers.has === 'function') {
        out.registryInternals.accessible = true
        out.registryInternals.headerCount = reg.headers.size
        out.registryInternals.sessionPathCount = reg.sessionPaths?.size ?? null
        out.registryInternals.missingPathCount = reg.missingSessionPaths?.size ?? null
      }
    } catch (e) { out.registry.shape = 'unexpected'; out.registry.error = e.message }
  }
  const cache = hostService(ctx, 'sessionProjectionCache')
  if (cache) {
    out.projectionCache.available = true
    out.projectionCache.table = !!(cache.table && typeof cache.table.delete === 'function' && typeof cache.table.get === 'function')
  }
  return out
}

/** Read the host's persistence listing once. Callers must not turn a failed
 *  listing into "nothing is stored": that is the difference between a
 *  verified cleanup and an unverified one. */
async function listStoredSessions(ctx) {
  const persistence = hostService(ctx, 'sessionPersistence')
  if (!persistence || typeof persistence.list !== 'function') {
    return { available: false, sessions: null, error: null }
  }
  try {
    const list = await persistence.list()
    if (!Array.isArray(list)) {
      return { available: true, sessions: null, error: 'sessionPersistence.list() did not return an array' }
    }
    return { available: true, sessions: list, error: null }
  } catch (e) {
    return { available: true, sessions: null, error: e instanceof Error ? e.message : String(e) }
  }
}

function storedSessionId(s) {
  return String(s?.header?.id ?? s?.id)
}

/** DSH marks delegated child sessions with header.origin === "subagent" (and
 *  a parent/depth). The projcache is only a cache, so a missing/corrupt cache
 *  must never turn a subagent into an "orphan" eligible for cleanup. */
async function scanHostSubagents(ctx) {
  const stored = await listStoredSessions(ctx)
  if (!stored.available) {
    return isOfflineFixture(ctx)
      ? { ids: null, error: null }
      : { ids: null, error: 'sessionPersistence service is unavailable' }
  }
  if (!stored.sessions) return { ids: null, error: stored.error }
  const ids = new Set()
  for (const snap of stored.sessions) {
    const h = snap?.header ?? snap
    if (!h || typeof h !== 'object') continue
    const delegated = h.origin === 'subagent'
      || (h.origin === undefined && h.parentSession !== undefined && Number(h.delegationDepth) > 0)
    if (delegated) ids.add(storedSessionId(snap))
  }
  return { ids, error: null }
}

/** Read-only: where does the running host still know a session id? Explains why a
 *  cleaned id can be re-archived (the in-memory header index outlives the files). */
async function hostKnowledge(ctx, ids) {
  const sessions = hostService(ctx, 'sessions')
  const reg = hostService(ctx, 'workspaceRegistry')
  const listing = await listStoredSessions(ctx)
  const stored = listing.sessions ? new Set(listing.sessions.map(storedSessionId)) : null
  return [...new Set(ids.map(String))].slice(0, 200).map(id => ({
    id,
    live: !!(sessions && typeof sessions.get === 'function' && sessions.get(id) !== undefined),
    headerIndexed: !!(reg && reg.headers && typeof reg.headers.has === 'function' && reg.headers.has(id)),
    sessionPathKnown: !!(reg && reg.sessionPaths && reg.sessionPaths.has && reg.sessionPaths.has(id)),
    archived: !!(reg && Array.isArray(reg.archivedSessionIds) && reg.archivedSessionIds.includes(id)),
    stored: stored instanceof Set ? stored.has(id) : (listing.error ? { error: listing.error } : listing.available ? [] : null),
  }))
}

/** A live session has authoritative state in memory; removing its files is not safe. */
function assertNoLiveSessions(ctx, ids) {
  const sessions = hostService(ctx, 'sessions')
  if (!sessions || typeof sessions.get !== 'function') return
  const live = []
  for (const id of ids) { if (sessions.get(String(id)) !== undefined) live.push(String(id)) }
  if (live.length > 0) {
    throw new ApiError(
      409,
      `refusing to remove live session(s): ${live.join(', ')} — archiving/stopping a session does not unload its live runtime; restart DSH, then retry the permanent delete`,
      'LIVE_SESSIONS',
      { ids: live },
    )
  }
}

function registryState(reg) {
  return {
    archived: reg.archivedSessionIds,
    pinned: reg.pinnedSessionIds,
    workspaces: typeof reg.list === 'function' ? reg.list() : null,
  }
}

function assertHostRegistry(reg) {
  const state = registryState(reg)
  if (!Array.isArray(state.archived) || !Array.isArray(state.pinned) || !Array.isArray(state.workspaces)
    || typeof reg.unpinSession !== 'function' || typeof reg.unarchiveSession !== 'function') {
    throw new Error('workspaceRegistry service has an unexpected shape; refusing to modify the index behind the running host')
  }
  for (const ws of state.workspaces) {
    if (!ws || !Array.isArray(ws.sessionIds) || typeof ws.detachSession !== 'function') {
      throw new Error('workspaceRegistry workspace entity has an unexpected shape; refusing to modify the index behind the running host')
    }
  }
  return state
}

/** Raw record ids of a live workspace entity. The public sessionIds getter
 *  hides candidates whose header is missing (the very stale entries we need to
 *  detach), so use the entity's backing record when present. */
function rawWorkspaceSessionIds(ws) {
  const rec = ws && ws.record
  return rec && Array.isArray(rec.sessionIds) ? rec.sessionIds : (ws && Array.isArray(ws.sessionIds) ? ws.sessionIds : [])
}

/** The registry's private in-memory header index. A session whose files are gone
 *  stays "known" here until the host restarts, so any later archiveSession request
 *  succeeds and writes the id straight back into archivedSessionIds — the cleanup
 *  appears to work, then the session returns. There is no public API to forget one
 *  session, so remove the entries directly, but only on a shape we recognise. */
function headerIndexShapes(reg) {
  // The private header index is the exact reason deleted sessions used to
  // resurrect. If a host version removes/renames it we cannot prove the host
  // forgot an id, so refuse to treat the index as "empty" behind the scenes.
  if (reg.headers === undefined) {
    throw new Error('workspaceRegistry.headers is missing; refusing to assume the host header index is empty')
  }
  const maps = ['headers', 'sessionPaths', 'invalidSessionPaths']
  const sets = ['missingSessionPaths']
  for (const k of maps) {
    const v = reg[k]
    if (v !== undefined && !(v instanceof Map || (v && typeof v.delete === 'function' && typeof v.has === 'function' && typeof v.size === 'number'))) {
      throw new Error(`workspaceRegistry.${k} has an unexpected shape; refusing to edit the host header index`)
    }
  }
  for (const k of sets) {
    const v = reg[k]
    if (v !== undefined && !(v instanceof Set || (v && typeof v.delete === 'function' && typeof v.has === 'function' && typeof v.size === 'number'))) {
      throw new Error(`workspaceRegistry.${k} has an unexpected shape; refusing to edit the host header index`)
    }
  }
  return { maps: maps.filter(k => reg[k] !== undefined), sets: sets.filter(k => reg[k] !== undefined) }
}

/** Drop one id from the registry's in-memory header index. Returns what was removed. */
function forgetHeaderIndex(reg, id, shapes) {
  const removed = {}
  for (const k of shapes.maps) { if (reg[k].has(id)) { reg[k].delete(id); removed[k] = true } }
  for (const k of shapes.sets) { if (reg[k].has(id)) { reg[k].delete(id); removed[k] = true } }
  return removed
}

/** Remove ids from the live WorkspaceRegistry (memory + durable write chain). */
async function removeFromHostRegistry(ctx, ids, indexFile) {
  const reg = hostService(ctx, 'workspaceRegistry')
  if (!reg) {
    if (isOfflineFixture(ctx)) return { mode: 'offline', removedArchived: 0, removedSessionIds: 0, removedPinned: 0 }
    throw new Error('running DSH workspaceRegistry service is unavailable: refusing to edit workspace.json behind the host (it would overwrite the change); restart DSH and retry')
  }
  // Fail closed before touching anything if the private index has an unknown shape.
  const shapes = headerIndexShapes(reg)
  assertHostRegistry(reg)
  let removedArchived = 0; let removedSessionIds = 0; let removedPinned = 0
  for (const rawId of ids) {
    const id = String(rawId)
    if (reg.pinnedSessionIds.includes(id)) {
      await reg.unpinSession(id)
      if (reg.pinnedSessionIds.includes(id)) throw new Error(`workspaceRegistry still pins ${id} after unpinSession`)
      removedPinned += 1
    }
    if (reg.archivedSessionIds.includes(id)) {
      await reg.unarchiveSession(id)
      if (reg.archivedSessionIds.includes(id)) throw new Error(`workspaceRegistry still archives ${id} after unarchiveSession`)
      removedArchived += 1
    }
    for (const ws of reg.list()) {
      if (!rawWorkspaceSessionIds(ws).includes(id)) continue
      await ws.detachSession(id)
      if (rawWorkspaceSessionIds(ws).includes(id)) throw new Error(`workspaceRegistry workspace ${ws.id ?? ''} still contains ${id} after detachSession`)
      removedSessionIds += 1
    }
  }
  // Verify the in-memory state the next host write will serialize is clean.
  const after = assertHostRegistry(reg)
  const lingering = []
  for (const rawId of ids) {
    const id = String(rawId)
    if (after.archived.includes(id) || after.pinned.includes(id) || after.workspaces.some(ws => rawWorkspaceSessionIds(ws).includes(id))) lingering.push(id)
  }
  if (lingering.length > 0) throw new Error(`workspaceRegistry still references ${lingering.join(', ')} after sync`)
  if (indexFile) {
    // The host's durable write chain must have persisted the same clean state.
    const raw = JSON.parse(fs.readFileSync(indexFile, 'utf8'))
    const rawLists = [
      ...(raw.global?.archivedSessionIds ?? []),
      ...(raw.global?.pinnedSessionIds ?? []),
      ...Object.values(raw.tables?.workspaces ?? {}).flatMap(ws => ws?.sessionIds ?? []),
    ]
    const notPersisted = [...ids].map(String).filter(id => rawLists.includes(id))
    if (notPersisted.length > 0) throw new Error(`workspace.json still lists ${notPersisted.join(', ')} after host sync`)
  }
  return { mode: 'host', removedArchived, removedSessionIds, removedPinned }
}

/** After the files are gone, make the running host forget the removed sessions and
 *  prove it. Must run AFTER the logs are unlinked: the persistence listing is one of
 *  the knowledge sources, so checking it earlier would always report "stored".
 *  The listing is read ONCE for the whole batch (the old per-id loop re-listed the
 *  entire session corpus for every removed id). A failing listing is reported as
 *  unverified instead of being mistaken for proof that the host forgot everything.
 *  Never throws on a host without the private index — the result says what happened. */
async function forgetRemovedSessions(ctx, ids) {
  const reg = hostService(ctx, 'workspaceRegistry')
  const idList = [...new Set([...ids].map(String))]
  const out = { forgotten: 0, headerIndex: false, stillKnown: [], verified: false }
  if (!reg) return out
  let shapes
  try { shapes = headerIndexShapes(reg) }
  catch (e) {
    out.headerIndex = 'unexpected-shape: ' + e.message
    out.verificationError = e.message
    return out
  }
  out.headerIndex = shapes.maps.length + shapes.sets.length > 0
  if (out.headerIndex) {
    for (const id of idList) {
      const removed = forgetHeaderIndex(reg, id, shapes)
      if (Object.keys(removed).length > 0) out.forgotten += 1
    }
  }
  const sessions = hostService(ctx, 'sessions')
  const listing = await listStoredSessions(ctx)
  const stored = listing.sessions ? new Set(listing.sessions.map(storedSessionId)) : null
  for (const id of idList) {
    let via = null
    if (sessions && typeof sessions.get === 'function' && sessions.get(id) !== undefined) via = 'live'
    else if (reg.headers && typeof reg.headers.has === 'function' && reg.headers.has(id)) via = 'header-index'
    else if (stored && stored.has(id)) via = 'stored'
    if (via) out.stillKnown.push({ id, via })
  }
  out.verified = listing.available && stored !== null
  if (listing.error) out.verificationError = listing.error
  else if (!listing.available) out.verificationError = 'sessionPersistence service is unavailable; host verification incomplete'
  return out
}

/** Unlink the backed-up files of every target (logs, leftover cache). */
function unlinkTargets(plan) {
  let removedDirs = 0; let removedCache = 0
  for (const t of plan.targets) {
    if (t.diskDir && fs.existsSync(t.diskDir)) { fs.rmSync(t.diskDir, { recursive: true, force: true }); removedDirs += 1 }
    // The live table only knows records it loaded. A physically present cache
    // file that the host dropped (stale/bad record) is a no-op for table.delete,
    // so remove any leftover file ourselves after the host sync.
    if (t.cacheFile && fs.existsSync(t.cacheFile)) { fs.rmSync(t.cacheFile, { force: true }); removedCache += 1 }
  }
  return { removedDirs, removedCache }
}

/** Drop projection-cache records through the live cache service (memory + disk). */
async function removeFromHostProjectionCache(ctx, ids) {
  const svc = hostService(ctx, 'sessionProjectionCache')
  if (!svc) {
    if (isOfflineFixture(ctx)) return { mode: 'filesystem', removed: 0 }
    throw new Error('running DSH sessionProjectionCache service is unavailable: refusing to edit projcache files behind the host')
  }
  const table = svc.table
  if (!table || typeof table.delete !== 'function' || typeof table.get !== 'function') {
    throw new Error('sessionProjectionCache service has no usable table; refusing to edit projcache files behind the running host')
  }
  let removed = 0
  for (const rawId of ids) {
    const id = String(rawId)
    const existed = typeof table.get === 'function' ? table.get(id) !== undefined : true
    await table.delete(id)
    if (typeof table.get === 'function' && table.get(id) !== undefined) {
      throw new Error(`sessionProjectionCache still holds ${id} after table.delete`)
    }
    if (existed) removed += 1
  }
  return { mode: 'host', removed }
}

/** Fail-closed preflight BEFORE any backup or mutation. The old order deleted
 *  projection-cache records first and only then discovered that the registry's
 *  private header index had an unexpected shape, leaving a partial mutation
 *  behind. Every service and shape the mutation relies on is checked here. */
function assertMutationPreconditions(ctx) {
  if (isOfflineFixture(ctx)) return
  const reg = hostService(ctx, 'workspaceRegistry')
  if (!reg) {
    throw new Error('running DSH workspaceRegistry service is unavailable: refusing to edit workspace.json behind the host (it would overwrite the change); restart DSH and retry')
  }
  headerIndexShapes(reg)
  assertHostRegistry(reg)
  const cache = hostService(ctx, 'sessionProjectionCache')
  if (!cache) {
    throw new Error('running DSH sessionProjectionCache service is unavailable: refusing to edit projcache files behind the host')
  }
  if (!cache.table || typeof cache.table.delete !== 'function' || typeof cache.table.get !== 'function') {
    throw new Error('sessionProjectionCache service has no usable table; refusing to edit projcache files behind the running host')
  }
  const sessions = hostService(ctx, 'sessions')
  if (!sessions || typeof sessions.get !== 'function') {
    throw new Error('running DSH sessions service is unavailable: refusing to delete sessions without the live-session guard')
  }
  const persistence = hostService(ctx, 'sessionPersistence')
  if (!persistence || typeof persistence.list !== 'function') {
    throw new Error('running DSH sessionPersistence service is unavailable: refusing to mutate sessions without subagent detection and deletion verification')
  }
}

/** Backup files + index manifest; must finish before any deletion or host mutation. */
function backupAll(plan, backupDir, kind) {
  // Create the leaf non-recursively: if a stamp ever collides, abort rather
  // than silently merging two operations' backups into one directory.
  fs.mkdirSync(path.dirname(backupDir), { recursive: true })
  fs.mkdirSync(backupDir)
  for (const t of plan.targets) backupTarget(t, backupDir)
  const indexCopy = path.join(backupDir, 'workspace.json.before')
  fs.copyFileSync(plan.indexFile, indexCopy)
  if (fileSize(indexCopy) !== fileSize(plan.indexFile)) {
    throw new Error(`backup verification failed: workspace.json.before size mismatch`)
  }
  return writeBackupManifest(backupDir, kind, plan)
}

/** Annotate unexpected mid-delete failures so the operator can find the backup. */
function withBackupLocation(error, backupDir) {
  const base = error instanceof Error ? error.message : String(error)
  const wrapped = new Error(`${base} (backup available at ${backupDir}; no automatic rollback was attempted)`)
  wrapped.cause = error
  if (error && typeof error === 'object' && error.stack) wrapped.stack = `${wrapped.name}: ${wrapped.message}\nCaused by: ${error.stack}`
  return wrapped
}

/** Dispatch `api-session/removed` for sessions this successful apply deleted.
 *  DSH forwards this event to connected clients, which drop their stale
 *  summaries. Without it the official sidebar keeps showing the deleted ids
 *  under "未分组" until a full page reload (we removed them from
 *  workspace.sessionIds, so they no longer belong to any group).
 *  This reports successful Cordis dispatches only; it is not an end-to-end
 *  delivery receipt for every connected client. Listener failures are logged
 *  and never turn a completed delete into an error. */
function emitSessionRemovals(ctx, ids) {
  if (isOfflineFixture(ctx) || !ctx || typeof ctx.emit !== 'function') return 0
  let dispatched = 0
  for (const rawId of ids) {
    const id = String(rawId)
    try {
      ctx.emit('api-session/removed', id)
      dispatched += 1
    } catch (e) {
      ctx.logger?.warn?.(new Error(`failed to notify connected clients that session ${id} was removed: ${e instanceof Error ? e.message : String(e)}`))
    }
  }
  return dispatched
}

async function applyPurge(plan, backupDir, ctx) {
  const ids = new Set(plan.targets.map(t => t.id))
  assertNoLiveSessions(ctx, ids)
  // Fail closed before backing up/mutating anything when any live service or
  // private-index shape is unusable.
  assertMutationPreconditions(ctx)
  const manifestFile = backupAll(plan, backupDir, 'purge')
  let removed = { removedArchived: 0, removedSessionIds: 0, removedPinned: 0 }
  let liveSync = false
  let forget = { forgotten: 0, headerIndex: false, stillKnown: [], verified: false }
  try {
    // Mutate live services first (they persist memory+disk together), then unlink logs.
    await removeFromHostProjectionCache(ctx, ids)
    const regRes = await removeFromHostRegistry(ctx, ids, plan.indexFile)
    liveSync = regRes.mode === 'host'
    if (liveSync) removed = regRes
    unlinkTargets(plan)
    if (!liveSync) {
      const raw = JSON.parse(fs.readFileSync(plan.indexFile, 'utf8'))
      removed = removeIdsFromIndex(raw, ids)
      writeIndexAtomic(plan.indexFile, raw)
    } else {
      forget = await forgetRemovedSessions(ctx, ids)
    }
  } catch (error) {
    throw withBackupLocation(error, backupDir)
  }
  const dispatched = emitSessionRemovals(ctx, plan.targets.map(t => t.id))
  return {
    purged: plan.targets.length,
    diskBytes: plan.targets.reduce((n, t) => n + (t.diskSize ?? 0), 0),
    removedArchived: removed.removedArchived,
    removedSessionIds: removed.removedSessionIds,
    removedPinned: removed.removedPinned,
    syncedWithHost: liveSync,
    forgottenByHost: forget.forgotten,
    // Non-empty means the running host still knows a removed id (e.g. it is live
    // elsewhere); a later archive request could then bring it back.
    stillKnownByHost: forget.stillKnown,
    hostVerified: liveSync ? forget.verified === true : null,
    hostVerificationError: forget.verificationError ?? null,
    removedDispatched: dispatched,
    backupDir,
    backupManifest: manifestFile,
  }
}

// ---------- 永久删除（归档会话清理；三处 + 恒先备份） ----------
// 宿主无「持久化删除会话」的公开 RPC（session/delete 只动运行时态，实测三处数据不变），
// 因此由本插件按旧 CLI purge 同款语义执行：会话目录 + projcache + 索引三处，先备份再删。
// 安全护栏：只允许删除「已归档」的会话；孤儿/活跃会话必须显式 force。

/** 删除计划：{ targets: [{id, status, hidden, diskDir, cacheFile, title, diskSize}], totals } */
function buildDeletePlan(dshDir, ids, { includeUnhidden = false, subagentIds = null, subagentScanError = null } = {}) {
  const report = buildReport(dshDir, { subagentIds, subagentScanError })
  if (report.error) return report
  const dirs = scanSessionDirs(dshDir)
  const cache = scanProjcache(dshDir)
  const want = new Set(ids)
  const targets = []
  const skipped = []
  for (const s of report.sessions) {
    if (!want.has(s.id)) continue
    // Subagents are protected regardless of includeUnhidden or a stale
    // archive flag. The force bypass is for unarchived user sessions only.
    if (s.status === 'subagent' || s.subagent) {
      skipped.push({ id: s.id, reason: 'subagent-protected' })
      continue
    }
    if (!s.hidden && !includeUnhidden) { skipped.push({ id: s.id, reason: 'not-archived' }); continue }
    const d = dirs.get(s.id)
    const c = cache.get(s.id)
    targets.push({
      id: s.id,
      status: s.status,
      hidden: s.hidden,
      title: s.title ?? null,
      diskDir: d?.dir ?? null,
      diskSize: d?.size ?? null,
      hasLog: d?.hasLog === true,
      logFiles: d?.logFiles ?? [],
      cacheFile: c?.file ?? null,
    })
  }
  return {
    dshDir,
    indexFile: path.join(dshDir, WORKSPACE_JSON),
    targets,
    skipped,
    totals: {
      sessions: targets.length,
      diskBytes: targets.reduce((n, t) => n + (t.diskSize ?? 0), 0),
      dirCount: targets.filter(t => t.diskDir).length,
      cacheCount: targets.filter(t => t.cacheFile).length,
      // 无磁盘/无缓存的纯索引残留（missing/tombstone）——删除它们只清索引条目，释放 0 字节
      indexOnly: targets.filter(t => !t.diskDir && !t.cacheFile).length,
    },
    ...(report.warnings ? { warnings: report.warnings } : {}),
  }
}

async function applyDelete(plan, backupDir, ctx) {
  const ids = new Set(plan.targets.map(t => t.id))
  assertNoLiveSessions(ctx, ids)
  assertMutationPreconditions(ctx)
  const manifestFile = backupAll(plan, backupDir, 'delete')
  let removed = { removedArchived: 0, removedSessionIds: 0, removedPinned: 0 }
  let removedDirs = 0
  let removedCache = 0
  let liveSync = false
  let forget = { forgotten: 0, headerIndex: false, stillKnown: [], verified: false }
  try {
    const cacheRes = await removeFromHostProjectionCache(ctx, ids)
    const regRes = await removeFromHostRegistry(ctx, ids, plan.indexFile)
    liveSync = regRes.mode === 'host'
    if (liveSync) removed = regRes
    // removedCache keeps its established meaning: every cache record removed,
    // whether by the host table or as a leftover file the host table did not hold.
    const unlinked = unlinkTargets(plan)
    removedDirs = unlinked.removedDirs
    removedCache = (cacheRes.mode === 'host' ? cacheRes.removed : 0) + unlinked.removedCache
    if (!liveSync) {
      const raw = JSON.parse(fs.readFileSync(plan.indexFile, 'utf8'))
      removed = removeIdsFromIndex(raw, ids)
      writeIndexAtomic(plan.indexFile, raw)
    } else {
      forget = await forgetRemovedSessions(ctx, ids)
    }
  } catch (error) {
    throw withBackupLocation(error, backupDir)
  }
  const dispatched = emitSessionRemovals(ctx, plan.targets.map(t => t.id))
  return {
    deleted: plan.targets.length,
    removedDirs,
    removedCache,
    diskBytes: plan.targets.reduce((n, t) => n + (t.diskSize ?? 0), 0),
    removedArchived: removed.removedArchived,
    removedSessionIds: removed.removedSessionIds,
    removedPinned: removed.removedPinned,
    syncedWithHost: liveSync,
    forgottenByHost: forget.forgotten,
    stillKnownByHost: forget.stillKnown,
    hostVerified: liveSync ? forget.verified === true : null,
    hostVerificationError: forget.verificationError ?? null,
    removedDispatched: dispatched,
    backupDir,
    backupManifest: manifestFile,
  }
}

/** Apply a delete plan, optionally deferring targets that still have a live
 *  runtime. Only callers that explicitly opt in reach the deferring branch;
 *  the default remains a fail-closed 409 LIVE_SESSIONS. Cold targets are
 *  deleted immediately with the usual backup-first flow; live ones are
 *  recorded for the next host start, before any client can re-open them. */
async function applyDeleteWithOptions(plan, dshDir, ctx, { deferLive = false } = {}) {
  if (!deferLive) {
    const backupDir = resolveBackupDir(dshDir, plan.indexFile)
    return { ...(await applyDelete(plan, backupDir, ctx)), deferred: 0, pendingIds: [], pendingCount: 0 }
  }
  const liveTargets = []
  const coldTargets = []
  for (const target of plan.targets) {
    if (isSessionLive(ctx, target.id)) liveTargets.push(target)
    else coldTargets.push(target)
  }
  const liveIds = liveTargets.map(t => t.id)
  const pendingIds = liveIds.length > 0 ? addPendingDeletes(dshDir, liveIds) : []
  let applied = null
  if (coldTargets.length > 0) {
    const backupDir = resolveBackupDir(dshDir, plan.indexFile)
    applied = await applyDelete({ ...plan, targets: coldTargets }, backupDir, ctx)
  }
  return {
    ...(applied ?? {
      deleted: 0, removedDirs: 0, removedCache: 0, diskBytes: 0,
      removedArchived: 0, removedSessionIds: 0, removedPinned: 0,
      syncedWithHost: false, forgottenByHost: 0, stillKnownByHost: [],
      hostVerified: null, removedDispatched: 0, backupDir: null, backupManifest: null,
    }),
    deferred: liveIds.length,
    pendingIds: liveIds,
    pendingCount: pendingIds.length,
    ...(deferLive ? { skipped: Array.isArray(plan.skipped) ? plan.skipped : [] } : {}),
  }
}

/** True once the host services pending deletion relies on look usable. The
 *  full shape checks still run inside applyDelete before any mutation. */
function pendingDeleteHostReady(ctx) {
  if (isOfflineFixture(ctx)) return false
  const caps = hostCapabilities(ctx)
  return caps.liveGuard
    && caps.registry.available && caps.registry.shape === 'ok'
    && caps.projectionCache.available && caps.projectionCache.table === true
    && caps.persistence.available
}

/** Drain durable delete requests that a previous process could not complete
 *  because the session was live. Runs once when this plugin loads, while the
 *  archived session is normally still cold; targets that became live again
 *  stay queued rather than being removed underneath a runtime. Targets that
 *  are no longer eligible (unarchived, protected, already gone) are dropped. */
async function processPendingDeletes(ctx) {
  const dshDir = resolveDshHome()
  const first = readPendingDeletes(dshDir)
  if (first.error) {
    ctx.logger?.warn?.(new Error(`session-consistency: ${first.error}`))
    return { skipped: 'corrupt' }
  }
  if (first.ids.length === 0) return { processed: 0 }
  return runExclusive(async () => {
    const pending = readPendingDeletes(dshDir)
    if (pending.error) {
      ctx.logger?.warn?.(new Error(`session-consistency: ${pending.error}`))
      return { skipped: 'corrupt' }
    }
    if (pending.ids.length === 0) return { processed: 0 }
    const scan = await scanHostSubagents(ctx)
    if (scan.error) {
      ctx.logger?.warn?.(new Error(`session-consistency: pending delete kept because host session metadata is unavailable (${scan.error})`))
      return { error: scan.error }
    }
    const plan = buildDeletePlan(dshDir, pending.ids, { subagentIds: scan.ids, subagentScanError: scan.error })
    if (plan.error) {
      ctx.logger?.warn?.(new Error(`session-consistency: pending delete kept because the delete plan failed (${plan.error})`))
      return { error: plan.error }
    }
    const targetsById = new Map(plan.targets.map(t => [t.id, t]))
    const coldTargets = []
    const remaining = []
    for (const id of pending.ids) {
      const target = targetsById.get(id)
      // Gone, unarchived, or protected (subagent/orphan): the request no longer applies.
      if (!target) continue
      if (isSessionLive(ctx, id)) remaining.push(id)
      else coldTargets.push(target)
    }
    let applied = null
    if (coldTargets.length > 0) {
      try {
        assertMutationPreconditions(ctx)
        const backupDir = resolveBackupDir(dshDir, plan.indexFile)
        applied = await applyDelete({ ...plan, targets: coldTargets }, backupDir, ctx)
        ctx.logger?.info?.(`session-consistency: pending delete removed ${applied.deleted} archived session(s); backup at ${applied.backupDir}`)
      } catch (e) {
        // Keep these requests: deletion may have failed before backup or mid-way.
        // A later start recomputes eligibility, so already-removed ids drop out.
        remaining.push(...coldTargets.map(t => t.id))
        ctx.logger?.warn?.(new Error(`session-consistency: pending delete failed and stays queued: ${e instanceof Error ? e.message : String(e)}`))
      }
    }
    try {
      writePendingDeletes(dshDir, remaining)
    } catch (e) {
      ctx.logger?.warn?.(new Error(`session-consistency: pending delete queue could not be updated: ${e instanceof Error ? e.message : String(e)}`))
    }
    return {
      deleted: applied?.deleted ?? 0,
      remaining: remaining.length,
      keptLive: remaining.filter(id => isSessionLive(ctx, id)).length,
    }
  })
}

/** Run pending deletes immediately when host services are already composed,
 *  otherwise retry briefly while startup settles. Returns a disposer that
 *  cancels pending retries if the plugin unloads. */
function startPendingDeleteRun(ctx) {
  if (isOfflineFixture(ctx)) return () => {}
  let cancelled = false
  let timer = null
  let attempts = 0
  const attempt = () => {
    timer = null
    if (cancelled) return
    const pending = readPendingDeletes(resolveDshHome())
    if (pending.error) {
      ctx.logger?.warn?.(new Error(`session-consistency: ${pending.error}`))
      return
    }
    if (pending.ids.length === 0) return
    if (!pendingDeleteHostReady(ctx)) {
      if (attempts < 60) {
        attempts += 1
        timer = setTimeout(attempt, 50)
      } else {
        ctx.logger?.warn?.(new Error('session-consistency: pending deletes left for the next start because host services did not become ready'))
      }
      return
    }
    void processPendingDeletes(ctx).catch((e) => {
      ctx.logger?.warn?.(new Error(`session-consistency: pending delete run failed: ${e instanceof Error ? e.message : String(e)}`))
    })
  }
  attempt()
  return () => {
    cancelled = true
    if (timer !== null) { clearTimeout(timer); timer = null }
  }
}

/** Serialize this process's archive/purge/delete operations so two plugin
 *  requests cannot interleave preview, backup, host sync and unlink steps. */
let mutationTail = Promise.resolve()
function runExclusive(task) {
  const result = mutationTail.then(task, task)
  mutationTail = result.then(() => undefined, () => undefined)
  return result
}

// ---------- doctor (integrated from tools/workspace-doctor) ----------

/** 默认工作区根（v3 取 defaultEnvironmentId 对应环境的首个目录，兼容 v2 path；
 *  默认工作区目录失效时按展示顺序取下一个存在的） */
function resolveWorkspaceRoot(dshDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dshDir, WORKSPACE_JSON), 'utf8'))
    return firstExistingWorkspaceDirectory(raw)
  } catch { /* fall through */ }
  return null
}

/** 动态加载 tools/workspace-doctor 的 lib（工作区里存在时）；缓存 import 结果。
 *  找不到时也缓存，但只缓存 30s——用户补装 workspace-doctor 后无需重启宿主。 */
const doctorLibCache = new Map()
async function loadDoctorLib(root) {
  const cached = doctorLibCache.get(root)
  if (cached && (cached.lib !== null || Date.now() - cached.at < 30_000)) return cached.lib
  let lib = null
  try {
    const base = path.join(root, 'tools', 'workspace-doctor', 'lib')
    const asUrl = (p) => pathToFileURL(p).href
    const [disk, dupes, docs, house, usage] = await Promise.all([
      import(asUrl(path.join(base, 'disk.mjs'))),
      import(asUrl(path.join(base, 'dupes.mjs'))),
      import(asUrl(path.join(base, 'docs.mjs'))),
      import(asUrl(path.join(base, 'housekeeping.mjs'))),
      // usage.mjs is optional: older workspace-doctor libs (and partial installs)
      // must keep the existing disk/dupes/docs/backups/tmp doctor working;
      // failing to import it only drops the usage overview.
      import(asUrl(path.join(base, 'usage.mjs'))).catch(() => null),
    ])
    lib = {
      scanDisk: disk.scanDisk,
      DEFAULT_SKIP: disk.DEFAULT_SKIP,
      findDupes: dupes.findDupes,
      checkDocs: docs.checkDocs,
      scanBackups: house.scanBackups,
      scanTmp: house.scanTmp,
      buildFindings: house.buildFindings,
      healthScore: house.healthScore,
      ...(usage && typeof usage.loadUsage === 'function' ? { loadUsage: usage.loadUsage } : {}),
    }
  } catch { lib = null }
  doctorLibCache.set(root, { lib, at: Date.now() })
  return lib
}

/** 给 workspace-doctor 的既有 finding 补充稳定的 id 与可执行的修复建议。
 *  原有 level/area/message 保持原样，旧客户端和健康分口径都不受影响。 */
function doctorSuggestionForFinding(f) {
  switch (f?.area) {
    case 'disk': return '检查遍历失败路径的权限/占用；无需体检的目录可显式跳过，不要为了分数隐藏真实问题。'
    case 'dupes': return '确认重复文件不是有意保留的多份交付物后，保留一份、先备份再清理其余，并更新引用。'
    case 'docs': return '逐条修复活文档的失效引用；确属历史快照的，在 docs.mjs 的结构性忽略规则中登记原因，不掩盖真实断链。'
    case 'backups': return '核对超龄备份是否仍被脚本/文档引用；确认无用且已有回滚方案后再清理。'
    case 'tmp': return '按约定 tmp/ 可清空；清理前确认没有活跃任务仍依赖其中的文件。'
    default: return '核对证据后按优先级处理；涉及删除/移动前先备份到 backup/，完成后重新体检。'
  }
}

function doctorSummary(checks) {
  const counts = { ok: 0, info: 0, warn: 0, error: 0 }
  // Null-prototype map: an area named "__proto__"/"constructor" from a future
  // workspace-doctor finding must be counted as data, never collide with
  // Object.prototype and corrupt the summary.
  const areas = Object.create(null)
  for (const check of checks) {
    const level = Object.prototype.hasOwnProperty.call(counts, check.level) ? check.level : 'info'
    counts[level] += 1
    const area = String(check.area || 'other')
    if (!Object.prototype.hasOwnProperty.call(areas, area)) areas[area] = { total: 0, ok: 0, info: 0, warn: 0, error: 0 }
    areas[area].total += 1
    areas[area][level] += 1
  }
  return { total: checks.length, ...counts, issues: counts.warn + counts.error, areas }
}

function doctorWorstLevel(checks) {
  let worst = 'ok'
  const rank = { ok: 0, info: 1, warn: 2, error: 3 }
  for (const check of checks) {
    if ((rank[check.level] ?? 0) > (rank[worst] ?? 0)) worst = check.level
  }
  return worst
}

/** DSH 专项只读体检：会话三处存储、归档/残留/子代理、宿主内存运行时、
 *  延迟删除队列。全部基于已有只读服务与磁盘报告，不触发清理、归档或删除。 */
function buildSessionHealth(dshDir, ctx, scan) {
  const checks = []
  const push = (id, level, message, suggestion, details) => {
    checks.push({ id: `session-${id}`, area: 'sessions', level, message, suggestion, ...(details !== undefined ? { details } : {}) })
  }
  let report
  try {
    report = buildReport(dshDir, {
      subagentIds: scan?.ids ?? null,
      subagentScanError: scan?.error ?? null,
    })
  } catch (e) {
    report = { error: e instanceof Error ? e.message : String(e) }
  }
  if (report.error) {
    push('index', 'error', `无法读取会话索引：${report.error}`, '先备份 workspace.json，再检查 JSON 是否损坏；不要绕过宿主内存态手工改写索引。')
    return { level: 'error', checks, summary: null, error: report.error }
  }
  const s = report.summary
  const sessions = report.sessions
  const residual = sessions.filter((x) => x.residual)
  const orphans = sessions.filter((x) => x.status === 'orphan')
  const cacheMissing = sessions.filter((x) => x.onDisk && !x.inCache)
  const onDiskBytes = sessions.reduce((n, x) => n + (x.onDisk && typeof x.diskSize === 'number' ? x.diskSize : 0), 0)
  const residualBytes = residual.reduce((n, x) => n + (typeof x.diskSize === 'number' ? x.diskSize : 0), 0)
  const orphanBytes = orphans.reduce((n, x) => n + (typeof x.diskSize === 'number' ? x.diskSize : 0), 0)
  const mib = (n) => `${(n / 1024 ** 2).toFixed(1)} MiB`

  push('index', 'ok', `workspace.json 可解析：共 ${s.total} 个会话（活跃 ${s.active} / 归档 ${s.archived} / 子代理 ${s.subagent}）`, '索引可读；继续结合下方残留、运行时与备份结果判断。')

  if (scan?.error) {
    push('host-scan', 'warn', `宿主子代理日志头扫描失败：${scan.error}`, '确认 sessionPersistence 服务可用后重试；此状态下不要把未识别会话当作孤儿清理。')
  }

  if (residual.length > 0) {
    push('residue', 'warn', `发现 ${residual.length} 个会话残留（纯墓碑 ${s.tombstone} / 陈旧索引 ${s.missing}，日志约 ${mib(residualBytes)}）`, '到「会话」页的「清理残留」先预览再备份清理；不要手工删除 workspace.json 中的条目。', { ids: residual.map((x) => x.id).slice(0, 20), tombstone: s.tombstone, missing: s.missing })
  } else {
    push('residue', 'ok', '无会话残留：没有纯墓碑或陈旧索引', '无需处理。')
  }

  if (orphans.length > 0) {
    push('orphans', 'warn', `发现 ${orphans.length} 个孤儿会话（有日志/缓存但不在索引中，约 ${mib(orphanBytes)}）`, '先确认不是迁移中的会话或子代理，再到「会话」页勾选「连同孤儿一起清理」；子代理永不参与清理。', { ids: orphans.map((x) => x.id).slice(0, 20) })
  } else {
    push('orphans', 'ok', '无孤儿会话（磁盘/缓存与索引一致）', '无需处理。')
  }

  if (cacheMissing.length > 0) {
    push('cache', 'info', `${cacheMissing.length} 个磁盘会话缺少元数据缓存（日志完好，DSH 可按需重建）`, '通常无需处理；若该会话已无日志，可在「清理残留」处理对应孤儿缓存。', { ids: cacheMissing.map((x) => x.id).slice(0, 20) })
  } else {
    push('cache', 'ok', '磁盘会话均有元数据缓存', '无需处理。')
  }

  const sessionsSvc = hostService(ctx, 'sessions')
  const liveIds = new Set()
  let liveReadable = false
  if (sessionsSvc && typeof sessionsSvc.list === 'function') {
    try {
      for (const live of sessionsSvc.list()) liveIds.add(String(live?.id ?? live?.session?.id ?? live))
      liveReadable = true
    } catch { /* fall through to get() probing */ }
  }
  if (!liveReadable && sessionsSvc && typeof sessionsSvc.get === 'function') {
    try {
      for (const x of sessions) if (sessionsSvc.get(x.id) !== undefined) liveIds.add(x.id)
      liveReadable = true
    } catch {
      // A drifting/throwing host lookup degrades the runtime sub-check to
      // "unavailable"; it must not discard the workspace doctor report.
      liveIds.clear()
      liveReadable = false
    }
  }
  const liveArchived = sessions.filter((x) => x.status === 'archived' && liveIds.has(x.id))
  if (!liveReadable) {
    push('runtime', 'info', '未读取到宿主运行时列表（仅完成磁盘一致性检查）', '在运行中的 DSH 宿主里打开本页可获取内存运行时诊断。')
  } else if (liveArchived.length > 0) {
    push('runtime', 'warn', `${liveArchived.length} 个已归档会话仍驻留 DSH 内存运行时`, '直接永久删除会被拒绝；在「会话」页删除时登记为下次启动自动删除，或完全退出并重开 DSH 后再删除。', { ids: liveArchived.map((x) => x.id).slice(0, 20), liveCount: liveIds.size })
  } else {
    push('runtime', 'ok', `宿主内存中有 ${liveIds.size} 个会话运行时，没有已归档会话驻留`, '无需处理。')
  }

  const pending = readPendingDeletes(dshDir)
  if (pending.error) {
    push('pending', 'warn', `延迟删除队列不可用：${pending.error}`, '先备份并检查 storages/session-consistency-pending-delete.json；损坏时插件不会自动删除任何会话。')
  } else if (pending.ids.length > 0) {
    push('pending', 'info', `${pending.ids.length} 个已归档会话等待下次启动自动删除`, '完全退出并重新打开 DSH；插件会在启动时先备份再删除，期间不要恢复这些会话。', { ids: pending.ids.slice(0, 20) })
  } else {
    push('pending', 'ok', '没有待执行的延迟删除请求', '无需处理。')
  }

  if (s.subagent > 0) {
    push('subagents', 'info', `${s.subagent} 个子代理会话（受保护，不参与清理/归档/永久删除）`, '无需处理；子代理属于父会话的派生记录，不应出现在侧栏索引中。')
  } else {
    push('subagents', 'ok', '未发现子代理会话', '无需处理。')
  }

  return {
    level: doctorWorstLevel(checks),
    checks,
    summary: {
      ...s,
      residual: s.tombstone + s.missing,
      onDiskBytes,
      residualBytes,
      orphanBytes,
      cacheMissing: cacheMissing.length,
      liveCount: liveReadable ? liveIds.size : null,
      liveArchived: liveArchived.length,
      pendingDeletes: pending.error ? null : pending.ids.length,
    },
    ...(report.warnings?.length ? { warnings: report.warnings } : {}),
  }
}

async function runDoctor(dshDir, { skip = [], ctx = null } = {}) {
  const startedAt = Date.now()
  const root = resolveWorkspaceRoot(dshDir)
  if (!root) return { error: 'workspace root not found in workspace.json' }
  const lib = await loadDoctorLib(root)
  if (!lib) {
    return { error: `workspace-doctor libs not found under ${root}\\tools\\workspace-doctor\\lib (install tools/workspace-doctor in the workspace, or use the CLI doctor command)` }
  }
  const skipAll = [...lib.DEFAULT_SKIP, ...skip]
  const scanPromise = ctx ? scanHostSubagents(ctx) : Promise.resolve({ ids: null, error: null })
  const disk = await lib.scanDisk(root, { skip: skipAll })
  const usageFile = fs.existsSync(path.join(dshDir, 'storages', 'usage_panel_plus.json'))
    ? path.join(dshDir, 'storages', 'usage_panel_plus.json')
    : path.join(dshDir, 'storages', 'usage_history.json')
  const [scan, dupes, docs, backups, tmp, rawUsage] = await Promise.all([
    scanPromise,
    lib.findDupes(disk.files, {}),
    lib.checkDocs(disk.files, root),
    lib.scanBackups(path.join(root, 'backup')),
    lib.scanTmp(path.join(root, 'tmp')),
    lib.loadUsage ? lib.loadUsage(usageFile).catch(() => ({ available: false, source: usageFile })) : Promise.resolve({ available: false }),
  ])
  const rawFindings = lib.buildFindings({ disk: { ...disk, skip: skipAll }, dupes, docs, backups, tmp })
  const score = lib.healthScore(rawFindings)
  const findings = rawFindings.map((f, i) => ({
    ...f,
    id: `workspace-${f.area || 'other'}-${i + 1}`,
    suggestion: doctorSuggestionForFinding(f),
  }))
  let sessionHealth
  try {
    sessionHealth = buildSessionHealth(dshDir, ctx, scan)
  } catch (e) {
    // The session/runtime sub-check is advisory; an unexpected host shape must
    // degrade to a visible warning instead of discarding the workspace report.
    sessionHealth = {
      level: 'warn',
      checks: [{
        id: 'session-unavailable',
        area: 'sessions',
        level: 'warn',
        message: `会话专项检查失败：${e instanceof Error ? e.message : String(e)}`,
        suggestion: '检查宿主 sessions / workspaceRegistry 服务后可重试；工作区体检结果仍可用。',
      }],
      summary: null,
    }
  }
  const checks = [...findings, ...sessionHealth.checks]
  const summary = doctorSummary(checks)
  const usage = rawUsage && rawUsage.available
    ? {
        available: true,
        source: rawUsage.source,
        unit: rawUsage.unit,
        table: rawUsage.table,
        others: rawUsage.others,
        grand: rawUsage.grand,
        activeDays: rawUsage.activeDays,
        firstDay: rawUsage.firstDay,
        lastSeen: rawUsage.lastSeen,
        tokenGoal: rawUsage.tokenGoal,
        goalPct: rawUsage.goalPct,
        byModel: (rawUsage.byModel || []).slice(0, 5),
        byDay: (rawUsage.byDay || []).slice(0, 7),
      }
    : { available: false, source: rawUsage?.source || usageFile }
  const { files: _files, ...diskNoFiles } = disk
  void _files
  return {
    schemaVersion: 2,
    tool: 'dsh-session-consistency',
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    workspace: root,
    workspaceName: path.basename(root),
    score,
    summary,
    findings,
    checks,
    sessionHealth,
    usage,
    disk: {
      ...diskNoFiles,
      skip: skipAll,
      byExt: (disk.byExt || []).slice(0, 15),
      topDirs: (disk.topDirs || []).slice(0, 20),
      largest: (disk.largest || []).slice(0, 15),
      errors: (disk.errors || []).slice(0, 20),
    },
    dupes: {
      groups: dupes.groups.slice(0, 20),
      wastedTotal: dupes.wastedTotal,
      groupCount: dupes.groups.length,
      scanned: dupes.scanned,
      candidates: dupes.candidates,
    },
    docs: {
      checkedDocs: docs.checkedDocs,
      refCount: docs.refs.length,
      okCount: docs.okCount,
      broken: docs.broken.slice(0, 30),
      brokenCount: docs.broken.length,
      ignored: (docs.ignored || []).slice(0, 20),
      ignoredCount: (docs.ignored || []).length,
    },
    backups,
    tmp,
  }
}

// ---------- archive / unarchive（GUI 归档管理；走宿主官方 RPC，由宿主保证索引一致性） ----------

/** DSH_HOME 语义与 resolveDshHome 一致；http 端口从运行中宿主的环境里取不到，
 *  因此复用宿主 webServer 的实际监听端口：插件与宿主同进程，直接从 ctx 拿不到，
 *  退而求其次：宿主 RPC 也可用进程内 service 调用——但插件拿不到 workspaceController
 *  句柄，所以走 loopback HTTP。端口由首次请求时自动探测（默认端口写死会随启动漂移）。 */
function detectHostBase(ctx) {
  // DSH web GUI 端口每次启动不同；从 webServer 插件上下文里找监听端口
  const candidates = []
  if (ctx?.webServer?.port) candidates.push(ctx.webServer.port)
  if (ctx?.webServer?.address) { try { const a = ctx.webServer.address(); if (a?.port) candidates.push(a.port) } catch { /* ignore */ } }
  if (process.env.DSH_PORT) candidates.push(Number(process.env.DSH_PORT))
  if (process.env.DSH_WEB_URL) { try { candidates.push(new URL(process.env.DSH_WEB_URL).port) } catch { /* ignore */ } }
  return candidates.length ? `http://127.0.0.1:${candidates[0]}` : null
}

/** 手铸 dsh-auth cookie（与宿主同款 HMAC，凭 .credentials.yaml 的 browser-session secret） */
function mintCookie(base) {
  const { createHash, createHmac } = createRequire(import.meta.url)('node:crypto')
  const credPath = path.join(resolveDshHome(), '.credentials.yaml')
  const raw = fs.readFileSync(credPath, 'utf8')
  const keyIdx = raw.indexOf('client-connection/browser-session')
  const m = keyIdx >= 0 ? raw.slice(keyIdx).match(/secret:\s*["']?([A-Za-z0-9_+/=-]+)["']?/) : null
  if (!m) throw new Error('browser-session secret not found in .credentials.yaml')
  const secret = Buffer.from(m[1].replaceAll('-', '+').replaceAll('_', '/'), 'base64')
  const b64u = (b) => Buffer.from(b).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '')
  const authority = new URL(base).host
  const cookieName = 'dsh-auth-' + b64u(createHash('sha256').update(authority).digest())
  const now = Date.now()
  const body = b64u(JSON.stringify({ version: 1, authority, issuedAt: now, expiresAt: now + 3600_000 }))
  const sig = b64u(createHmac('sha256', secret).update(body).digest())
  return `${cookieName}=v1.${body}.${sig}`
}

/** The plugin route is served by the host's own web server, so the request's
 *  Host header is the authoritative origin. Guessing from env/ctx failed when
 *  the port was absent from both. */
function hostBaseFromReq(req) {
  const host = req?.headers?.host
  if (!host) return null
  try { return 'http://' + new URL(`http://${host}`).host } catch { return null }
}

let rpcSeq = 0
async function hostRpc(ctx, base, method, request) {
  // Prefer an explicitly known host origin (ctx/DSH_WEB_URL) when available;
  // otherwise fall back to the Host header of the request being served.
  const target = detectHostBase(ctx) || base
  if (!target) throw new Error('host web server port unknown')
  const cookie = mintCookie(target)
  const r = await fetch(`${target}/api/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: target },
    body: JSON.stringify({ type: 'client-request', rpcId: 'sm-' + Date.now() + '-' + (++rpcSeq), method, payload: { args: { request } } }),
    // A hung host must not leave the panel's per-row busy state stuck forever.
    signal: AbortSignal.timeout(15_000),
  })
  const j = await r.json().catch(() => null)
  const result = j?.result
  if (!result?.ok) {
    const msg = result?.error?.message ?? `host rpc ${method} failed (${r.status})`
    throw new Error(msg)
  }
  return result.value
}

/** 归档/恢复一批会话（走宿主官方 workspace/archiveSession|unarchiveSession，一致性由宿主保证）
 *  hide=true 时可选 stopActivity：宿主会先请求停止该会话的运行工作（turn/子代理/后台任务/定时）
 *  而不是以 workspace/session-active 拒绝归档。 */
async function setArchived(ctx, base, ids, hide, stopActivity = false) {
  const method = hide ? 'workspace/archiveSession' : 'workspace/unarchiveSession'
  const results = []
  for (const id of ids) {
    try {
      await hostRpc(ctx, base, method, hide ? { sessionId: id, stopActivity } : { sessionId: id })
      results.push({ id, ok: true })
    } catch (e) {
      results.push({ id, ok: false, error: e.message })
    }
  }
  return { changed: results.filter(r => r.ok).length, results }
}

// ---------- HTTP layer ----------

class ApiError extends Error {
  constructor(status, message, code, details) {
    super(message)
    this.status = status
    if (code !== undefined) this.code = code
    if (details !== undefined) this.details = details
  }
}

function writeJson(res, value, status = 200) {
  res.statusCode = status
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

function writeError(res, err) {
  const status = err instanceof ApiError ? err.status : 500
  // Local-only route: surface the real reason instead of a useless
  // "internal error" banner. Stack traces are never sent.
  const message = err instanceof ApiError ? err.message : (err instanceof Error ? err.message : String(err))
  const error = { message }
  if (err instanceof ApiError) {
    if (err.code !== undefined) error.code = err.code
    if (err.details !== undefined) error.details = err.details
  }
  writeJson(res, { ok: false, error }, status)
}

async function readJsonBody(req) {
  // Collect raw bytes first: decoding each chunk separately corrupts a UTF-8
  // code point split across chunks (replacement characters in the parsed body).
  const chunks = []
  let bytes = 0
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk)
    bytes += buf.length
    if (bytes > MAX_BODY_BYTES) throw new ApiError(413, 'request body too large')
    chunks.push(buf)
  }
  if (bytes === 0) return {}
  const body = Buffer.concat(chunks, bytes).toString('utf8')
  try { return JSON.parse(body) }
  catch { throw new ApiError(400, 'invalid json body') }
}

/** Loopback host fence (same shape as the official one, simplified for the
 *  panel's own prefix route): loopback host, no cross-site fetch, same-origin
 *  when Origin is present. */
function isLoopback(hostname) {
  if (hostname === 'localhost' || hostname === '[::1]') return true
  const parts = hostname.split('.')
  return parts.length === 4 && parts[0] === '127'
    && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255)
}

function isTrusted(req) {
  const host = req.headers.host
  if (!host) return false
  try {
    const url = new URL(`http://${host}`)
    if (!isLoopback(url.hostname)) return false
  } catch { return false }
  const site = req.headers['sec-fetch-site']
  if (typeof site === 'string' && site === 'cross-site') return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try { return new URL(origin).host === host } catch { return false }
}

function buildRoute(ctx) {
  const reportWithHostSubagents = async (dshDir) => {
    const scan = await scanHostSubagents(ctx)
    return buildReport(dshDir, { subagentIds: scan.ids, subagentScanError: scan.error })
  }
  const requireSubagentScan = (scan, action) => {
    if (scan && scan.error) {
      throw new ApiError(503, `host session metadata unavailable (${scan.error}); refusing ${action} because a child transcript could be mistaken for an orphan`)
    }
  }
  const handler = async (req, res) => {
    if (!isTrusted(req)) return writeJson(res, { ok: false, error: { message: 'untrusted host' } }, 403)
    const routePath = (req.url ?? '').split(/[?#]/, 1)[0]
    const method = req.method ?? 'GET'
    const dshHome = resolveDshHome()
    try {
      // The handler receives the FULL url (host prefix semantics: req.url
      // keeps /session-consistency/api), same as the usage panel's route.
      if (method === 'GET' && routePath === '/session-consistency/api/status') {
        const report = await reportWithHostSubagents(dshHome)
        if (report.error) throw new ApiError(500, report.error)
        return writeJson(res, { ok: true, value: report })
      }
      if (method === 'GET' && routePath === '/session-consistency/api/plan') {
        const scan = await scanHostSubagents(ctx)
        const plan = buildPurgePlan(dshHome, { includeOrphans: false, subagentIds: scan.ids, subagentScanError: scan.error })
        if (plan.error) throw new ApiError(500, plan.error)
        return writeJson(res, { ok: true, value: plan })
      }
      if (method === 'POST' && routePath === '/session-consistency/api/purge') {
        const body = await readJsonBody(req)
        if (body?.ids !== undefined && !Array.isArray(body.ids)) {
          throw new ApiError(400, 'ids must be an array when provided')
        }
        const includeOrphans = body?.orphans === true
        if (body?.apply !== true) {
          const scan = await scanHostSubagents(ctx)
          if (includeOrphans) requireSubagentScan(scan, 'orphan-inclusive cleanup')
          const plan = buildPurgePlan(dshHome, { includeOrphans, subagentIds: scan.ids, subagentScanError: scan.error })
          if (plan.error) throw new ApiError(500, plan.error)
          if (plan.targets.length === 0) {
            return writeJson(res, { ok: true, value: { purged: 0, nothingToDo: true } })
          }
          return writeJson(res, { ok: true, value: { dryRun: true, ...plan } })
        }
        const result = await runExclusive(async () => {
          // Recompute under the mutation lock. If the caller previewed concrete
          // target ids, intersect with them: residue that appeared after the
          // preview must never be purged by a confirmation the user gave for a
          // different set of targets.
          assertMutationPreconditions(ctx)
          const scan = await scanHostSubagents(ctx)
          if (includeOrphans) requireSubagentScan(scan, 'orphan-inclusive cleanup')
          let plan = buildPurgePlan(dshHome, { includeOrphans, subagentIds: scan.ids, subagentScanError: scan.error })
          if (plan.error) throw new ApiError(500, plan.error)
          let skippedPreview = 0
          if (Array.isArray(body?.ids)) {
            const want = new Set(body.ids.filter(x => typeof x === 'string'))
            const previewed = plan.targets.filter(t => want.has(t.id))
            skippedPreview = [...want].filter(id => !previewed.some(t => t.id === id)).length
            plan = { ...plan, targets: previewed, totals: purgePlanTotals(previewed) }
          }
          if (plan.targets.length === 0) {
            return { purged: 0, nothingToDo: true, skippedPreview }
          }
          const backupDir = resolveBackupDir(dshHome, plan.indexFile ?? path.join(dshHome, WORKSPACE_JSON))
          const applied = await applyPurge(plan, backupDir, ctx)
          return skippedPreview ? { ...applied, skippedPreview } : applied
        })
        return writeJson(res, { ok: true, value: result })
      }
      if (method === 'GET' && routePath === '/session-consistency/api/doctor') {
        const report = await runDoctor(dshHome, { ctx })
        if (report.error) throw new ApiError(500, report.error)
        return writeJson(res, { ok: true, value: report })
      }
      if (method === 'GET' && routePath === '/session-consistency/api/host') {
        const query = new URL(req.url ?? '', 'http://x')
        const ids = (query.searchParams.get('ids') ?? '').split(',').map(s => s.trim()).filter(s => SESSION_ID_RE.test(s))
        const value = hostCapabilities(ctx)
        if (ids.length > 0) value.knowledge = await hostKnowledge(ctx, ids)
        return writeJson(res, { ok: true, value })
      }
      if (method === 'POST' && routePath === '/session-consistency/api/archive') {
        const body = await readJsonBody(req)
        const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((x) => typeof x === 'string'))] : []
        if (ids.length === 0) throw new ApiError(400, 'ids[] required')
        if (ids.length > MAX_BATCH_IDS) throw new ApiError(400, `too many ids (max ${MAX_BATCH_IDS})`)
        const hide = body?.hide !== false
        // Subagent/orphan transcripts are intentionally outside the workspace index:
        // never turn them into archive entries (or let a batch silently include them).
        let allowed = ids
        const blocked = []
        const scan = await scanHostSubagents(ctx)
        requireSubagentScan(scan, hide ? 'archive' : 'restore')
        const report = buildReport(dshHome, { subagentIds: scan.ids, subagentScanError: scan.error })
        if (report.error) throw new ApiError(500, report.error)
        const byId = new Map(report.sessions.map(s => [s.id, s]))
        allowed = []
        for (const id of ids) {
          const s = byId.get(id)
          if (s && (s.status === 'subagent' || s.subagent)) {
            blocked.push({ id, ok: false, error: `${s.status === 'subagent' ? 'subagent' : 'orphan'} session is not a workspace member; refusing to ${hide ? 'archive' : 'restore'}` })
          } else if (s && !s.onDisk) {
            blocked.push({ id, ok: false, error: `session has no log data; refusing to ${hide ? 'archive' : 'restore'}` })
          } else if (hide && s && !s.inIndex) {
            // Archiving a new session requires workspace membership; restoring
            // an already-archived one does not: DSH deliberately keeps
            // archivedSessionIds when a workspace registration is deleted, so
            // a hidden, log-intact session may be absent from workspace.sessionIds.
            blocked.push({ id, ok: false, error: `${s.status === 'orphan' ? 'orphan' : s.status} session is not a workspace member; refusing to archive` })
          } else {
            allowed.push(id)
          }
        }
        let value
        if (allowed.length > 0) {
          value = await runExclusive(async () => {
            const result = await setArchived(ctx, hostBaseFromReq(req), allowed, hide, body?.stopActivity !== false)
            // A successful restore — or a later re-archive after a restore done
            // outside this panel — withdraws any queued "delete on next start"
            // intent. A stale pending delete must not surprise the user later.
            const archivedChangedIds = (result.results || []).filter(x => x && x.ok).map(x => x.id)
            if (archivedChangedIds.length > 0) {
              try {
                const cancelled = removePendingDeletes(dshHome, archivedChangedIds)
                if (cancelled.length > 0) result.pendingCancelled = cancelled
              } catch (e) {
                result.pendingCancelError = e instanceof Error ? e.message : String(e)
                ctx.logger?.warn?.(new Error(`session-consistency: archive state changed for ${archivedChangedIds.join(', ')} but could not withdraw pending delete: ${result.pendingCancelError}`))
              }
            }
            return result
          })
        } else {
          value = { changed: 0, results: [] }
        }
        if (blocked.length > 0) value.results = [...blocked, ...value.results]
        return writeJson(res, { ok: true, value })
      }
      // 永久删除（仅归档会话；dry-run 默认，apply 才真删，恒先备份）
      if (method === 'POST' && routePath === '/session-consistency/api/delete') {
        const body = await readJsonBody(req)
        const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.filter((x) => typeof x === 'string'))] : []
        if (ids.length === 0) throw new ApiError(400, 'ids[] required')
        if (ids.length > MAX_BATCH_IDS) throw new ApiError(400, `too many ids (max ${MAX_BATCH_IDS})`)
        const includeUnhidden = body?.includeUnhidden === true
        const deferLive = body?.deferLive === true
        if (deferLive && includeUnhidden) {
          throw new ApiError(400, 'deferLive cannot be combined with includeUnhidden; only archived sessions may be deferred')
        }
        if (body?.apply !== true) {
          const scan = await scanHostSubagents(ctx)
          requireSubagentScan(scan, 'permanent deletion')
          const plan = buildDeletePlan(dshHome, ids, { includeUnhidden, subagentIds: scan.ids, subagentScanError: scan.error })
          if (plan.error) throw new ApiError(500, plan.error)
          return writeJson(res, { ok: true, value: { dryRun: true, ...plan } })
        }
        const value = await runExclusive(async () => {
          // Re-evaluate eligibility at apply time (an unarchive during the
          // preview must not let the session be deleted).
          assertMutationPreconditions(ctx)
          const scan = await scanHostSubagents(ctx)
          requireSubagentScan(scan, 'permanent deletion')
          const plan = buildDeletePlan(dshHome, ids, { includeUnhidden, subagentIds: scan.ids, subagentScanError: scan.error })
          if (plan.error) throw new ApiError(500, plan.error)
          if (plan.targets.length === 0) {
            return { deleted: 0, nothingToDo: true, skipped: plan.skipped }
          }
          return await applyDeleteWithOptions(plan, dshHome, ctx, { deferLive })
        })
        return writeJson(res, { ok: true, value })
      }
      return writeJson(res, { ok: false, error: { message: `unknown endpoint ${method} ${routePath}` } }, 404)
    } catch (err) {
      ctx.logger?.warn?.(err instanceof Error ? err : new Error(String(err)))
      return writeError(res, err)
    }
  }
  return { kind: 'prefix', path: '/session-consistency/api', auth: 'required', handler }
}

export function apply(ctx) {
  ctx.effect(() => {
    const route = buildRoute(ctx)
    return ctx.webServer.register(route)
  }, 'dsh-session-consistency: routes')
  // Runs before (or as early as possible during) the next client connection so
  // an archived session that the client would otherwise restore as the current
  // conversation is still cold when a deferred permanent delete is applied.
  ctx.effect(() => startPendingDeleteRun(ctx), 'dsh-session-consistency: pending deletes')
}

/** White-box helpers for unit tests only; not part of the plugin API. */
export const __internals = {
  readJsonBody, scanSessionDirs, scanProjcache, buildReport,
  readPendingDeletes, processPendingDeletes, removePendingDeletes,
  runDoctor, buildSessionHealth, doctorSummary,
  orderedWorkspaceRecords, workspaceDirectory, firstExistingWorkspaceDirectory,
  fullyQualifiedWorkspacePath, resolveWorkspaceRoot, resolveBackupDir,
}
