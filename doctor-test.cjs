// doctor-test.cjs — Doctor v2 backend report: workspace checks + DSH session/runtime checks + usage.
// Fixture only: temp workspace and temp .dsh tree; never the real workspace.
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { createMockHost } = require('./test-host.cjs');

const ID_ACTIVE = 'session-aaaa0000-0000-4000-8000-000000000001';
const ID_ARCHIVED = 'session-bbbb0000-0000-4000-8000-000000000002';
const ID_TOMB = 'session-cccc0000-0000-4000-8000-000000000003';
const ID_ORPHAN = 'session-dddd0000-0000-4000-8000-000000000004';
const ID_SUB = 'session-eeee0000-0000-4000-8000-000000000005';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-doctor-'));
const ws = path.join(root, 'ws');
const dsh = path.join(root, 'dsh');
const logDir = path.join(dsh, 'sessions', 'ws-k');
const cacheDir = path.join(dsh, 'storages', 'session_projcache', 'sessions');
fs.mkdirSync(ws, { recursive: true });
fs.mkdirSync(logDir, { recursive: true });
fs.mkdirSync(cacheDir, { recursive: true });

// Workspace content: docs (valid + broken ref), dupes, tmp, backup, and workspace-doctor libs.
fs.mkdirSync(path.join(ws, 'docs'), { recursive: true });
fs.writeFileSync(path.join(ws, 'docs', 'ok.txt'), 'ok\n', 'utf8');
fs.writeFileSync(path.join(ws, 'docs', 'guide.md'), '# Guide\n\n[ok](ok.txt)\n\n[broken](docs/missing.txt)\n', 'utf8');
for (const dir of ['dup-a', 'dup-b']) {
  fs.mkdirSync(path.join(ws, dir), { recursive: true });
  fs.writeFileSync(path.join(ws, dir, 'big.bin'), Buffer.alloc(1024 * 1024 + 64, 5));
}
fs.mkdirSync(path.join(ws, 'tmp'), { recursive: true });
fs.writeFileSync(path.join(ws, 'tmp', 'junk.bin'), Buffer.alloc(256 * 1024, 3));
fs.mkdirSync(path.join(ws, 'backup', 'b1'), { recursive: true });
fs.writeFileSync(path.join(ws, 'backup', 'b1', 'note.txt'), 'backup\n', 'utf8');
fs.mkdirSync(path.join(ws, 'tools', 'workspace-doctor'), { recursive: true });
fs.cpSync(path.join(__dirname, '..', 'workspace-doctor', 'lib'), path.join(ws, 'tools', 'workspace-doctor', 'lib'), { recursive: true });

function mkSession(id, bytes) {
  const dir = path.join(logDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), Buffer.alloc(bytes, 7));
}
function mkCache(id, title, extraRows) {
  fs.writeFileSync(path.join(cacheDir, id + '.json'), JSON.stringify({
    version: 7,
    record: { identity: { formatVersion: 4, createdAt: Date.now() }, rows: Object.assign({ title: { ver: 1, seq: 1, val: title } }, extraRows || {}) },
  }));
}
mkSession(ID_ACTIVE, 100); mkCache(ID_ACTIVE, 'Active A');
mkSession(ID_ARCHIVED, 200); mkCache(ID_ARCHIVED, 'Archived H');
mkCache(ID_TOMB, 'Tombstone T'); // archived in index, no log
mkSession(ID_ORPHAN, 300); mkCache(ID_ORPHAN, 'Orphan O');
mkSession(ID_SUB, 400); mkCache(ID_SUB, null, { subagent: { ver: 2, seq: 1, val: { identity: { mode: 'continuable', label: 'Child S', seq: 0 } } } });

fs.writeFileSync(path.join(dsh, 'storages', 'workspace.json'), JSON.stringify({
  global: { defaultWorkspaceId: 'ws-k', archivedSessionIds: [ID_ARCHIVED, ID_TOMB], pinnedSessionIds: [] },
  tables: { workspaces: { 'ws-k': { path: ws, title: 'ws', sessionIds: [ID_ACTIVE, ID_ARCHIVED] } } },
}, null, 2));

fs.writeFileSync(path.join(dsh, 'storages', 'usage_panel_plus.json'), JSON.stringify({
  unit: { name: 'usage_panel_plus', version: 1 },
  global: { initialized: true },
  tables: {
    days: {
      '2026-12-21|codearts|deepseek-v4.1-flash': { inputTokens: 100, outputTokens: 50, cacheReadTokens: 10, cacheWriteTokens: 5, requests: 2, turns: 1, lastSeen: 1797868800000 },
      '2026-12-20|codearts|deepseek-v4.1-flash': { inputTokens: 20, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, requests: 1, turns: 1, lastSeen: 1797782400000 },
    },
    hours: { '2026-12-21T10|codearts|deepseek-v4.1-flash': { inputTokens: 1, outputTokens: 1, requests: 1, turns: 1, lastSeen: 1797868800000 } },
  },
}, null, 2));

const host = createMockHost(dsh);
const live = new Set([ID_ARCHIVED]);
host.services.sessions = {
  get: (id) => live.has(id) ? { id } : undefined,
  list: () => [...live].map((id) => ({ id })),
};
process.env.DSH_HOME = dsh;

(async () => {
  const mod = await import('./index.js');
  let pass = 0, fail = 0;
  const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };
  const routes = [];
  const ctx = host.attach({
    logger: { info() {}, warn() {} },
    effect(fn) { fn(); return () => {}; },
    webServer: { register(route) { routes.push(route); return () => {}; } },
    emit() {},
  });
  mod.apply(ctx);
  // Register a pending delete after plugin load so the startup runner does not act on it in this test.
  fs.writeFileSync(path.join(dsh, 'storages', 'session-consistency-pending-delete.json'), JSON.stringify({ version: 1, ids: [ID_ARCHIVED] }));

  const server = http.createServer((req, res) => routes[0].handler(req, res));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + server.address().port;
  const before = fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8');
  const r = await fetch(base + '/session-consistency/api/doctor');
  const body = await r.json();
  const report = body && body.value;
  check('GET /doctor 返回 schemaVersion=2 的完整报告', r.status === 200 && body.ok === true && report && report.schemaVersion === 2
    && typeof report.generatedAt === 'string' && typeof report.durationMs === 'number' && typeof report.workspace === 'string');
  check('保留旧字段：score/findings/disk/dupes/docs/backups/tmp 仍在', typeof report.score === 'number'
    && Array.isArray(report.findings) && report.disk && report.dupes && report.docs && report.backups && report.tmp);
  check('工作区 findings 带稳定 id 与修复建议', report.findings.length > 0 && report.findings.every((f) => f.id && f.suggestion && f.level && f.area && f.message));
  check('体检只读：workspace.json 内容未被修改', fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8') === before);

  const sh = report.sessionHealth;
  check('会话专项：识别 5 个会话与各状态', !!sh && sh.summary.total === 5 && sh.summary.active === 1 && sh.summary.archived === 1
    && sh.summary.tombstone === 1 && sh.summary.orphan === 1 && sh.summary.subagent === 1 && sh.summary.missing === 0);
  const byId = Object.fromEntries((sh.checks || []).map((c) => [c.id, c]));
  check('会话专项：索引/残留/孤儿/子代理检查齐全', byId['session-index']?.level === 'ok'
    && byId['session-residue']?.level === 'warn' && /1 个会话残留/.test(byId['session-residue']?.message || '')
    && byId['session-orphans']?.level === 'warn' && /1 个孤儿会话/.test(byId['session-orphans']?.message || '')
    && byId['session-subagents']?.level === 'info' && /1 个子代理/.test(byId['session-subagents']?.message || ''));
  check('会话专项：live 归档与待延迟删除被检出', byId['session-runtime']?.level === 'warn'
    && /1 个已归档会话仍驻留/.test(byId['session-runtime']?.message || '')
    && byId['session-pending']?.level === 'info' && /1 个已归档会话等待/.test(byId['session-pending']?.message || '')
    && sh.summary.liveCount === 1 && sh.summary.liveArchived === 1 && sh.summary.pendingDeletes === 1 && sh.level === 'warn');
  check('会话专项：每项检查带建议，残留含证据 ID', byId['session-residue']?.suggestion && Array.isArray(byId['session-residue']?.details?.ids)
    && byId['session-residue'].details.ids.includes(ID_TOMB) && byId['session-runtime']?.details?.ids?.includes(ID_ARCHIVED));

  check('统一 checks = findings + sessionHealth.checks', Array.isArray(report.checks)
    && report.checks.length === report.findings.length + sh.checks.length
    && report.checks.some((c) => c.id === 'session-runtime') && report.checks.some((c) => String(c.id).startsWith('workspace-')));
  const counts = { ok: 0, info: 0, warn: 0, error: 0 };
  for (const c of report.checks) if (counts[c.level] != null) counts[c.level] += 1;
  check('summary 计数与 checks 一致且 issues=warn+error', report.summary && report.summary.total === report.checks.length
    && ['ok', 'info', 'warn', 'error'].every((k) => report.summary[k] === counts[k])
    && report.summary.issues === counts.warn + counts.error && report.summary.areas && report.summary.areas.sessions);

  check('磁盘/重复/文档/tmp 数据被丰富返回', Array.isArray(report.disk.byExt) && report.disk.byExt.length > 0
    && Array.isArray(report.disk.topDirs) && report.disk.topDirs.length > 0
    && Array.isArray(report.disk.largest) && report.disk.largest.length > 0
    && Array.isArray(report.disk.skip) && report.disk.skip.includes('.git')
    && report.dupes.groupCount >= 1 && Array.isArray(report.dupes.groups) && report.dupes.groups.length >= 1
    && report.docs.brokenCount >= 1 && Array.isArray(report.docs.ignored)
    && report.tmp.bytes >= 256 * 1024 && Array.isArray(report.tmp.byExt) && report.tmp.byExt.length > 0);
  check('用量概览：主表 days、总计与模型 Top', report.usage && report.usage.available === true
    && report.usage.table === 'days' && report.usage.grand.tokens === 190
    && report.usage.grand.requests === 3 && report.usage.activeDays === 2
    && Array.isArray(report.usage.byModel) && report.usage.byModel[0].model === 'deepseek-v4.1-flash'
    && Array.isArray(report.usage.byDay) && report.usage.byDay.length === 2);

  // Old API shape still works when called without ctx: runtime check degrades to info.
  const noCtx = mod.__internals.buildSessionHealth(dsh, null, { ids: null, error: null });
  const rt = noCtx.checks.find((c) => c.id === 'session-runtime');
  check('无宿主 ctx 时会话体检降级为只读磁盘提示', !!rt && rt.level === 'info' && noCtx.summary.liveCount === null);

  // Missing workspace-doctor libs keeps the existing error contract.
  const missingRoot = path.join(root, 'no-libs-ws');
  fs.mkdirSync(missingRoot, { recursive: true });
  fs.writeFileSync(path.join(dsh, 'storages', 'workspace.json'), JSON.stringify({
    global: { defaultWorkspaceId: 'ws-k', archivedSessionIds: [], pinnedSessionIds: [] },
    tables: { workspaces: { 'ws-k': { path: missingRoot, title: 'no-libs', sessionIds: [] } } },
  }));
  const missing = await mod.__internals.runDoctor(dsh, { ctx });
  check('缺少 workspace-doctor/lib 时仍返回原错误提示', typeof missing.error === 'string' && /workspace-doctor libs not found/.test(missing.error));

  // 0.1.7 compatibility: an older workspace-doctor lib without usage.mjs must
  // keep the original doctor working (usage overview simply unavailable).
  const oldRoot = path.join(root, 'ws-old-doctor');
  const oldLibDir = path.join(oldRoot, 'tools', 'workspace-doctor', 'lib');
  fs.mkdirSync(oldLibDir, { recursive: true });
  for (const name of ['disk.mjs', 'dupes.mjs', 'docs.mjs', 'housekeeping.mjs', 'util.mjs']) {
    fs.copyFileSync(path.join(__dirname, '..', 'workspace-doctor', 'lib', name), path.join(oldLibDir, name));
  }
  fs.writeFileSync(path.join(dsh, 'storages', 'workspace.json'), JSON.stringify({
    global: { defaultWorkspaceId: 'ws-k', archivedSessionIds: [], pinnedSessionIds: [] },
    tables: { workspaces: { 'ws-k': { path: oldRoot, title: 'old-lib', sessionIds: [] } } },
  }));
  const oldLibReport = await mod.__internals.runDoctor(dsh, { ctx });
  check('旧版 workspace-doctor 缺 usage.mjs 时 Doctor 仍可用，仅用量概览降级', !oldLibReport.error
    && oldLibReport.schemaVersion === 2 && typeof oldLibReport.score === 'number'
    && Array.isArray(oldLibReport.findings) && oldLibReport.usage && oldLibReport.usage.available === false);

  // F4: a throwing sessions.get fallback must degrade runtime checks to info,
  // not reject the whole /doctor report.
  fs.writeFileSync(path.join(dsh, 'storages', 'workspace.json'), JSON.stringify({
    global: { defaultWorkspaceId: 'ws-k', archivedSessionIds: [], pinnedSessionIds: [] },
    tables: { workspaces: { 'ws-k': { path: ws, title: 'ws', sessionIds: [] } } },
  }));
  const prevSessionsService = host.services.sessions;
  host.services.sessions = {
    list() { throw new Error('list boom') },
    get() { throw new Error('get boom') },
  };
  let throwingReport
  try {
    throwingReport = await mod.__internals.runDoctor(dsh, { ctx });
  } catch (e) {
    throwingReport = { threw: e instanceof Error ? e.message : String(e) }
  } finally {
    host.services.sessions = prevSessionsService;
  }
  const throwingRuntime = throwingReport && throwingReport.sessionHealth && throwingReport.sessionHealth.checks
    ? throwingReport.sessionHealth.checks.find((c) => c.id === 'session-runtime')
    : null;
  check('sessions.list/get 抛错时 Doctor 仍返回完整工作区报告并降级 runtime 为 info', !throwingReport.threw
    && !throwingReport.error && throwingReport.schemaVersion === 2 && typeof throwingReport.score === 'number'
    && !!throwingRuntime && throwingRuntime.level === 'info');

  // F5: prototype-named areas from future findings are counted as plain data.
  const protoSummary = mod.__internals.doctorSummary([
    { level: 'ok', area: '__proto__' },
    { level: 'warn', area: 'constructor' },
    { level: 'info', area: 'toString' },
  ]);
  check('doctorSummary 处理 __proto__/constructor/toString 领域键不污染原型且计数完整', protoSummary.total === 3
    && protoSummary.ok === 1 && protoSummary.warn === 1 && protoSummary.info === 1
    && Object.prototype.hasOwnProperty.call(protoSummary.areas, '__proto__')
    && Object.prototype.hasOwnProperty.call(protoSummary.areas, 'constructor')
    && Object.prototype.hasOwnProperty.call(protoSummary.areas, 'toString')
    && Object.prototype.warn === undefined && Object.prototype.total === undefined);

  server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.env.DSH_HOME = undefined;
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
