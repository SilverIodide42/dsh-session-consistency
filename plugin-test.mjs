// plugin-test.mjs — 插件宿主半身的功能级测试（假 webServer 上下文 + 真 HTTP + 假 .dsh 树）
//
// 覆盖：
//  1. apply() 在假 ctx 上注册 prefix 路由，effect 返回清理函数
//  2. GET /status 返回六状态摘要（夹具树：3 active + 2 archived + 2 tombstone + 1 orphan + 1 missing + 1 subagent）
//  3. GET /plan 只读
//  4. POST /purge {} → dry-run 计划（不改文件）
//  5. POST /purge {apply:true} → 备份 + 清理，三方一致
//  6. POST /purge {apply:true, orphans:true} → 真孤儿也清；subagent 永不清；宿主内存回写不复活已删 ID
//  7. 403 围栏：非本机 Host 头被拒
//  8. 404 未知端点
//
// 运行：node plugin-test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import testHost from './test-host.cjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN = path.join(__dirname, 'index.js');
const { createMockHost } = testHost;

let root, dsh, server, baseUrl, route, host;

const ID = {
  a1: 'session-11111111-1111-4111-8111-111111111111',
  a2: 'session-22222222-2222-4222-8222-222222222222',
  ar: 'session-33333333-3333-4333-8333-333333333333',
  ar2: 'session-77777777-7777-4777-8777-777777777777',
  tb: 'session-44444444-4444-4444-8444-444444444444',
  or: 'session-55555555-5555-4555-8555-555555555555',
  ms: 'session-66666666-6666-4666-8666-666666666666',
  sa: 'session-88888888-8888-4888-8888-888888888888',
  pl: 'session-99999999-9999-4999-8999-999999999991',
  old: 'session-99999999-9999-4999-8999-999999999992',
};

function mkSessionDir(id, size = 100, logName = 'session.v4.jsonl.zstd') {
  const dir = path.join(dsh, 'sessions', 'ws-key-1', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, logName), Buffer.alloc(size, 7));
}
/** Directory exists but the log file is gone: metadata-only residue. */
function mkEmptySessionDir(id) {
  fs.mkdirSync(path.join(dsh, 'sessions', 'ws-key-1', id), { recursive: true });
}
function mkProjcache(id, title = 't-' + id.slice(8, 14)) {
  const dir = path.join(dsh, 'storages', 'session_projcache', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({
    version: 7,
    record: { identity: { formatVersion: 4, createdAt: Date.now() }, rows: { title: { ver: 1, seq: 1, val: title } } },
  }));
}
function mkSubagentProjcache(id, label, mode = 'continuable') {
  const dir = path.join(dsh, 'storages', 'session_projcache', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({
    version: 7,
    record: { identity: { formatVersion: 4, createdAt: Date.now() }, rows: {
      title: { ver: 1, seq: 1, val: null },
      subagent: { ver: 2, seq: 1, val: { identity: { mode, label, seq: 0 } } },
    } },
  }));
}
function mkIndex() {
  const file = path.join(dsh, 'storages', 'workspace.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, defaultWorkspaceId: 'ws-1', workspaceIds: ['ws-1'], archivedSessionIds: [ID.ar, ID.ar2, ID.tb, ID.old], pinnedSessionIds: [ID.tb] },
    // 真实 DSH 的 archivedSessionIds 是 sessionIds 的子集（归档会话仍注册）：
    // ar / ar2 同时出现在两份清单里，用于防止把它们误判成 active。
    tables: { workspaces: { 'ws-1': { path: path.join(root, 'fake-workspace'), title: 'fake-ws', sessionIds: [ID.a1, ID.a2, ID.ar, ID.ar2, ID.ms, ID.old, ID.pl], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z' } } },
  }, null, 2));
}

const API = '/session-consistency/api';
function get(p, headers = {}) {
  return new Promise((resolve, reject) => {
    http.get(baseUrl + API + p, { headers }, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}
function post(p, payload, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request(baseUrl + API + p, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), ...headers } }, res => {
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
    req.end(data);
  });
}
const j = r => JSON.parse(r.body);

async function startServer() {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    // 真实 host 的 prefix 语义：handler 收到完整 URL，不做剥离
    if (p.startsWith(route.path)) {
      route.handler(req, res);
      return;
    }
    res.statusCode = 404; res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  baseUrl = 'http://127.0.0.1:' + server.address().port;
}

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsm-plugin-'));
  dsh = path.join(root, 'fake-dsh');
  // 夹具：同 CLI 测试的状态矩阵
  mkSessionDir(ID.a1, 1000); mkProjcache(ID.a1, '活跃A');
  mkSessionDir(ID.a2, 500);  mkProjcache(ID.a2, '活跃B');
  mkSessionDir(ID.ar, 2000); mkProjcache(ID.ar, '归档完整');
  mkEmptySessionDir(ID.ar2); mkProjcache(ID.ar2, '目录在但日志缺失'); // 只剩空目录+缓存 → 墓碑
  mkSessionDir(ID.or, 300);  mkProjcache(ID.or, '孤儿');
  // Intentionally unindexed continuable subagent (must never be cleanup residue).
  mkSessionDir(ID.sa, 400);  mkSubagentProjcache(ID.sa, 'Research textbook answer key');
  // Supported non-default log formats must still count as real data.
  mkSessionDir(ID.pl, 640, 'session.v4.jsonl'); mkProjcache(ID.pl, '明文日志');
  mkSessionDir(ID.old, 700, 'session.v3.jsonl.zstd'); mkProjcache(ID.old, '历史代日志');
  mkIndex();
  host = createMockHost(dsh); // dsh-workspace / projection-cache stand-in with authoritative memory
  process.env.DSH_HOME = dsh; // 宿主半身经 resolveDshHome() 读它
  const mod = await import('file://' + PLUGIN.replace(/\\/g, '/'));
  assert.equal(mod.name, 'dsh-session-consistency');
  assert.deepEqual(mod.inject, ['webServer']);
  const registered = [];
  const ctx = host.attach({
    logger: console,
    effect(fn) { return fn(); }, // 立即执行，忽略清理（测试进程退出即释放）
    webServer: { register(r) { registered.push(r); return () => {}; } },
  });
  mod.apply(ctx);
  assert.equal(registered.length, 1, '应注册恰好 1 条路由');
  route = registered[0];
  assert.equal(route.kind, 'prefix');
  assert.equal(route.path, '/session-consistency/api');
  await startServer();
});

after(() => {
  process.env.DSH_HOME = undefined;
  try { server?.close(); } catch { /* ignore */ }
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* Windows 句柄延迟 */ }
});

test('GET /status 返回六状态摘要（归档优先于 active；子代理不再误报孤儿）', async () => {
  const r = j(await get('/status'));
  assert.equal(r.ok, true);
  assert.equal(r.value.summary.total, 10);
  assert.equal(r.value.summary.active, 3);
  assert.equal(r.value.summary.archived, 2);
  assert.equal(r.value.summary.archivedResidual, 0);
  assert.equal(r.value.summary.tombstone, 2);
  assert.equal(r.value.summary.orphan, 1);
  assert.equal(r.value.summary.missing, 1);
  assert.equal(r.value.summary.subagent, 1);
  const byId = Object.fromEntries(r.value.sessions.map((s) => [s.id, s]));
  assert.equal(byId[ID.ar].status, 'archived', '同时在 sessionIds 里的归档会话仍是 archived');
  assert.equal(byId[ID.ar].hidden, true);
  assert.equal(byId[ID.ar].residual, false, '日志还在的归档会话不是残留');
  assert.equal(byId[ID.ar2].status, 'tombstone', '目录存在但日志缺失的归档会话是墓碑');
  assert.equal(byId[ID.ar2].residual, true, '缺日志的归档会话算残留');
  assert.equal(byId[ID.ar2].onDisk, false, 'onDisk 表示会话日志存在，不只是目录存在');
  assert.equal(byId[ID.ar2].inCache, true, '缓存仍在');
  assert.equal(byId[ID.tb].status, 'tombstone');
  assert.equal(byId[ID.ms].status, 'missing');
  assert.equal(byId[ID.or].status, 'orphan');
  assert.equal(byId[ID.or].subagent, null);
  assert.equal(byId[ID.sa].status, 'subagent', '未入索引的 continuable 子代理是独立状态');
  assert.equal(byId[ID.sa].subagent.label, 'Research textbook answer key');
  assert.equal(byId[ID.sa].residual, false, '子代理不得进入清理范围');
  assert.equal(byId[ID.pl].status, 'active', 'compression=none 的明文日志是真实数据');
  assert.equal(byId[ID.old].status, 'archived', '历史 generation 日志是真实数据');
  assert.equal(byId[ID.old].residual, false);
});

test('GET /plan 只读，只含残留（不含数据完好的归档）', async () => {
  const before = fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8');
  const r = j(await get('/plan'));
  assert.equal(r.ok, true);
  assert.equal(r.value.targets.length, 3); // ar2 + tb + ms，不含 ar / orphan
  assert.equal(r.value.totals.sessions, 3);
  assert.equal(r.value.totals.dirCount, 1); // ar2 的空目录也要备份
  assert.equal(r.value.totals.cacheCount, 1); // ar2 的缓存文件
  assert.deepEqual(r.value.totals.breakdown, { archived: 0, tombstone: 2, missing: 1, orphan: 0 });
  assert.equal(fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8'), before, 'plan 不得改动文件');
  const ids = r.value.targets.map((t) => t.id);
  for (const kept of [ID.ar, ID.or, ID.sa, ID.pl, ID.old]) assert.ok(!ids.includes(kept), `plan 不得包含 ${kept}`);

  const withOrphans = j(await post('/purge', { orphans: true }));
  assert.equal(withOrphans.ok, true);
  assert.equal(withOrphans.value.dryRun, true);
  const orphanIds = withOrphans.value.targets.map((t) => t.id);
  assert.ok(orphanIds.includes(ID.or), '显式开启孤儿时才纳入真孤儿');
  assert.ok(!orphanIds.includes(ID.sa), '即使开启孤儿开关也绝不把子代理当孤儿');
  assert.equal(withOrphans.value.totals.breakdown.orphan, 1);
});

test('POST /archive 拒绝把未入索引的子代理/孤儿变成归档条目', async () => {
  const before = host.registry.archivedSessionIds.join(',');
  const r = j(await post('/archive', { ids: [ID.sa, ID.or] }));
  assert.equal(r.ok, true);
  assert.equal(r.value.changed, 0);
  assert.equal(r.value.results.length, 2);
  assert.ok(r.value.results.every((x) => x.ok === false && /not a workspace member; refusing to archive/.test(x.error)));
  assert.equal(host.registry.archivedSessionIds.join(','), before, '宿主归档集合不得被子代理/孤儿污染');
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.sa)));
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.or)));
});

test('GET /host 只读报告在线同步所需宿主服务可用', async () => {
  const r = j(await get('/host'));
  assert.equal(r.ok, true);
  assert.equal(r.value.registry.available, true);
  assert.equal(r.value.registry.shape, 'ok');
  assert.equal(r.value.registry.archived, 4);
  assert.equal(r.value.registry.pinned, 1);
  assert.equal(r.value.registry.workspaces, 1);
  assert.equal(r.value.registry.indexedSessions, 7);
  assert.equal(r.value.projectionCache.available, true);
  assert.equal(r.value.projectionCache.table, true);
  assert.equal(r.value.liveGuard, true);
});

test('POST /purge {} 默认 dry-run，不改文件', async () => {
  const idxBefore = fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8');
  const r = j(await post('/purge', {}));
  assert.equal(r.ok, true);
  assert.equal(r.value.dryRun, true);
  assert.equal(r.value.targets.length, 3);
  assert.equal(fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8'), idxBefore);
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.ar)), 'dry-run 不得删除目录');
});

test('POST /purge {apply:true} 备份 + 清理残留，保留完整归档', async () => {
  const r = j(await post('/purge', { apply: true }));
  assert.equal(r.ok, true);
  assert.equal(r.value.purged, 3);
  assert.equal(r.value.removedPinned, 1, 'pinnedSessionIds 也要清');
  assert.equal(r.value.diskBytes, 0);
  assert.equal(r.value.syncedWithHost, true, '在线删除必须经过宿主服务同步内存态');
  // 三处验证
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.ar)), '数据完好的归档会话不得被清');
  assert.ok(fs.existsSync(path.join(dsh, 'storages', 'session_projcache', 'sessions', ID.ar + '.json')));
  assert.ok(!fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.ar2)), '日志缺失的归档目录应被清掉');
  assert.ok(!fs.existsSync(path.join(dsh, 'storages', 'session_projcache', 'sessions', ID.ar2 + '.json')));
  const idx = JSON.parse(fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8'));
  assert.deepEqual(idx.global.archivedSessionIds, [ID.ar, ID.old]);
  assert.deepEqual(idx.global.pinnedSessionIds, []);
  assert.ok(idx.tables.workspaces['ws-1'].sessionIds.includes(ID.ar));
  assert.ok(!idx.tables.workspaces['ws-1'].sessionIds.includes(ID.ms));
  assert.ok(idx.tables.workspaces['ws-1'].sessionIds.includes(ID.a1), '活跃会话不得被清');
  assert.ok(idx.tables.workspaces['ws-1'].sessionIds.includes(ID.old), '历史代归档会话不得被清');
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.pl, 'session.v4.jsonl')), '明文日志不得被清');
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.old, 'session.v3.jsonl.zstd')), 'v3 日志不得被清');
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.sa)), '子代理目录不得被清');
  assert.ok(fs.existsSync(path.join(dsh, 'storages', 'session_projcache', 'sessions', ID.sa + '.json')), '子代理缓存不得被清');
  // 索引原子写入：不得在 storages/ 留下 .before / .tmp
  assert.ok(!fs.existsSync(path.join(dsh, 'storages', 'workspace.json.before')));
  assert.ok(!fs.readdirSync(path.join(dsh, 'storages')).some((n) => n.startsWith('workspace.json.tmp-')), '不得留下临时索引');
  // 备份验证
  const backupDir = r.value.backupDir;
  assert.ok(fs.existsSync(path.join(backupDir, 'sessions', ID.ar2)), '空目录也要备份');
  assert.ok(fs.existsSync(path.join(backupDir, 'projcache', ID.ar2 + '.json')));
  assert.ok(fs.existsSync(path.join(backupDir, 'workspace.json.before')));
  assert.equal(r.value.backupManifest, path.join(backupDir, 'backup.json'));
  const manifest = JSON.parse(fs.readFileSync(r.value.backupManifest, 'utf8'));
  assert.equal(manifest.kind, 'purge');
  assert.equal(manifest.targets.length, 3);
  assert.equal(manifest.targets.find((t) => t.id === ID.ar2).hasLog, false);

  // Regression for the real 12-17 resurrection: any later host write (archive/unarchive/pin)
  // serializes its in-memory state. It must no longer contain the ids we removed.
  await host.registry.archiveSession(ID.a1);
  await host.registry.unarchiveSession(ID.a1);
  host.projectionCache.flushMemory();
  const afterHostWrite = JSON.parse(fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8'));
  assert.ok(!afterHostWrite.global.archivedSessionIds.includes(ID.tb), '宿主后续写入不得复活已清墓碑');
  assert.ok(!afterHostWrite.global.archivedSessionIds.includes(ID.ar2));
  assert.ok(!afterHostWrite.global.pinnedSessionIds.includes(ID.tb));
  assert.ok(!afterHostWrite.tables.workspaces['ws-1'].sessionIds.includes(ID.ms), '宿主后续写入不得复活陈旧索引');
  assert.ok(!host.registry.pinnedSessionIds.includes(ID.tb));
  assert.ok(!host.projectionCache.memory.has(ID.ar2), '投影缓存内存中也不得残留已清对象');
  assert.ok(!fs.existsSync(path.join(dsh, 'storages', 'session_projcache', 'sessions', ID.ar2 + '.json')), '宿主回写不得重建已删投影缓存');
});

test('POST /purge {apply:true, orphans:true} 清真孤儿，但保留 subagent 与完整归档，宿主回写后仍一致', async () => {
  const r = j(await post('/purge', { apply: true, orphans: true }));
  assert.equal(r.value.purged, 1);
  assert.ok(!fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.or)));
  assert.ok(fs.existsSync(path.join(dsh, 'sessions', 'ws-key-1', ID.sa)), '子代理即使开启孤儿开关也必须保留');
  await host.registry.archiveSession(ID.a2);
  await host.registry.unarchiveSession(ID.a2);
  host.projectionCache.flushMemory();
  assert.ok(!JSON.parse(fs.readFileSync(path.join(dsh, 'storages', 'workspace.json'), 'utf8')).tables.workspaces['ws-1'].sessionIds.includes(ID.or));
  assert.ok(!fs.existsSync(path.join(dsh, 'storages', 'session_projcache', 'sessions', ID.or + '.json')));
  const r2 = j(await get('/status'));
  assert.equal(r2.value.summary.total, 6); // a1 a2 pl + ar old + sa
  assert.equal(r2.value.summary.active, 3);
  assert.equal(r2.value.summary.archived, 2);
  assert.equal(r2.value.summary.tombstone, 0);
  assert.equal(r2.value.summary.orphan, 0);
  assert.equal(r2.value.summary.missing, 0);
  assert.equal(r2.value.summary.subagent, 1);
});

test('非本机 Host → 403', async () => {
  const r = await get('/status', { host: 'evil.example.com' });
  assert.equal(r.status, 403);
  assert.equal(j(r).ok, false);
});

test('cross-site sec-fetch-site → 403', async () => {
  const r = await get('/status', { 'sec-fetch-site': 'cross-site' });
  assert.equal(r.status, 403);
});

test('未知端点 → 404', async () => {
  const r = await get('/nope');
  assert.equal(r.status, 404);
  assert.equal(j(r).ok, false);
});

test('POST /archive|/delete 空 ids → 400', async () => {
  for (const path of ['/archive', '/delete']) {
    const r = await post(path, { ids: [] });
    assert.equal(r.status, 400);
    assert.equal(j(r).ok, false);
    assert.match(j(r).error.message, /ids\[\] required/);
  }
});

test('workspace.json 损坏 → 500 并回传真实原因', async () => {
  const f = path.join(dsh, 'storages', 'workspace.json');
  const before = fs.readFileSync(f);
  fs.writeFileSync(f, '{not json', 'utf8');
  try {
    const r = await get('/status');
    assert.equal(r.status, 500);
    assert.equal(j(r).ok, false);
    assert.match(j(r).error.message, /workspace\.json parse failed/);
  } finally {
    fs.writeFileSync(f, before);
  }
});
