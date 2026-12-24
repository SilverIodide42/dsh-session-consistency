// workspace-v3-test.cjs — DSH workspace.json v3 regressions.
// Fixture only: temp workspace + temp .dsh tree, never the real session store.
// v3 moved workspace directories from record.path to
// defaultEnvironmentId -> tables.environments[id].resources[0].path.
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { createMockHost } = require('./test-host.cjs');

let pass = 0; let fail = 0;
const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const closeServer = (server) => new Promise((resolve) => server.close(() => resolve()));

function copyDoctorLibs(ws) {
  const dest = path.join(ws, 'tools', 'workspace-doctor', 'lib');
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(path.join(__dirname, '..', 'workspace-doctor', 'lib'), dest, { recursive: true });
}

function mkSession(dsh, id, bytes = 100) {
  const dir = path.join(dsh, 'sessions', 'ws-key', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), Buffer.alloc(bytes, 7));
}

function mkCache(dsh, id, title, extraRows) {
  const dir = path.join(dsh, 'storages', 'session_projcache', 'sessions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify({
    version: 7,
    record: {
      identity: { formatVersion: 4, createdAt: Date.now() },
      rows: Object.assign({ title: { ver: 1, seq: 1, val: title } }, extraRows || {}),
    },
  }));
}

function writeIndex(dsh, raw) {
  fs.mkdirSync(path.join(dsh, 'storages'), { recursive: true });
  const file = path.join(dsh, 'storages', 'workspace.json');
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + '\n', 'utf8');
  return file;
}

function makeEnv(dir) {
  return {
    resources: [{ kind: 'dir', path: dir }],
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
  };
}

async function startPlugin(mod, dsh) {
  const host = createMockHost(dsh);
  process.env.DSH_HOME = dsh;
  const routes = [];
  const ctx = host.attach({
    logger: { info() {}, warn() {} },
    effect(fn) { fn(); return () => {}; },
    webServer: { register(route) { routes.push(route); return () => {}; } },
    emit() {},
  });
  mod.apply(ctx);
  const server = http.createServer((req, res) => {
    const route = routes.find((r) => String(req.url).startsWith(r.path));
    if (route) return route.handler(req, res);
    res.statusCode = 404;
    res.end();
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + server.address().port;
  // node:http instead of fetch: undici rejects some ephemeral ports as
  // "bad port", which made this fixture intermittently fail on Windows.
  const api = (method, p, body) => new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(base + '/session-consistency/api' + p, {
      method,
      headers: data === null ? undefined : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
    }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, ...JSON.parse(text) }); }
        catch (e) { reject(new Error(`invalid JSON response (${res.statusCode}): ${e.message}: ${text.slice(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    if (data !== null) req.write(data);
    req.end();
  });
  return { host, ctx, server, api };
}

(async () => {
  const mod = await import('./index.js');
  const previousDshHome = process.env.DSH_HOME;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-wsv3-'));
  const dsh = path.join(root, 'fake-dsh');
  const wsDefault = path.join(root, 'ws-default');
  const wsOther = path.join(root, 'ws-other');
  for (const dir of [wsDefault, wsOther]) {
    fs.mkdirSync(dir, { recursive: true });
    copyDoctorLibs(dir);
  }
  const realDefault = fs.realpathSync.native(wsDefault);
  const realOther = fs.realpathSync.native(wsOther);

  const ID_ACTIVE = 'session-aaaa0000-0000-4000-8000-000000000011';
  const ID_ARCHIVED = 'session-bbbb0000-0000-4000-8000-000000000012';
  const ID_TOMB = 'session-cccc0000-0000-4000-8000-000000000013';
  const ID_ORPHAN = 'session-dddd0000-0000-4000-8000-000000000014';
  const ID_MISSING = 'session-eeee0000-0000-4000-8000-000000000015';
  const ID_SUB = 'session-ffff0000-0000-4000-8000-000000000016';

  mkSession(dsh, ID_ACTIVE, 120); mkCache(dsh, ID_ACTIVE, '活跃');
  mkSession(dsh, ID_ARCHIVED, 220); mkCache(dsh, ID_ARCHIVED, '归档完整');
  mkSession(dsh, ID_ORPHAN, 320); mkCache(dsh, ID_ORPHAN, '孤儿');
  mkSession(dsh, ID_SUB, 420);
  mkCache(dsh, ID_SUB, null, { subagent: { ver: 2, seq: 1, val: { identity: { mode: 'continuable', label: 'Child S', seq: 0 } } } });

  const raw = {
    unit: { name: 'workspace', version: 3 },
    global: {
      initialized: true,
      defaultWorkspaceId: 'ws-default',
      // The real v3 registry may keep the default workspace after another one
      // in display order; directory lookup must still prefer the default.
      workspaceIds: ['ws-other', 'ws-default'],
      archivedSessionIds: [ID_ARCHIVED, ID_TOMB],
      pinnedSessionIds: [],
    },
    tables: {
      workspaces: {
        // Put the non-default workspace first in object key order too, so a
        // lookup that ignores defaultWorkspaceId cannot pass by accident.
        'ws-other': {
          title: '其它工作区',
          defaultEnvironmentId: 'env-other',
          sessionIds: [],
          createdAt: '2026-12-06T12:27:53.474Z',
          updatedAt: '2026-12-19T07:59:09.638Z',
        },
        'ws-default': {
          title: '默认工作区',
          defaultEnvironmentId: 'env-default',
          sessionIds: [ID_ACTIVE, ID_ARCHIVED, ID_MISSING],
          createdAt: '2026-10-01T15:24:14.661Z',
          updatedAt: '2026-12-24T13:37:21.342Z',
        },
      },
      environments: {
        'env-default': makeEnv(realDefault),
        'env-other': makeEnv(realOther),
      },
    },
  };
  const indexFile = writeIndex(dsh, raw);
  const originalBytes = fs.readFileSync(indexFile, 'utf8');
  const originalEnvironments = JSON.parse(originalBytes).tables.environments;

  let fx = await startPlugin(mod, dsh);
  try {
    const st = await fx.api('GET', '/status');
    const byId = Object.fromEntries((st.value?.sessions || []).map((s) => [s.id, s]));
    check('v3 /status 可读且六状态计数正确', st.ok && st.value.summary.total === 6
      && st.value.summary.active === 1 && st.value.summary.archived === 1
      && st.value.summary.tombstone === 1 && st.value.summary.orphan === 1
      && st.value.summary.missing === 1 && st.value.summary.subagent === 1);
    check('v3 工作区标题/归属从默认工作区 sessionIds 解析', byId[ID_ACTIVE]?.status === 'active'
      && sameJson(byId[ID_ACTIVE]?.workspaceTitles, ['默认工作区'])
      && byId[ID_ARCHIVED]?.status === 'archived' && byId[ID_ARCHIVED]?.inIndex === true
      && byId[ID_MISSING]?.status === 'missing' && byId[ID_MISSING]?.inIndex === true);
    check('v3 归档集与子代理仍按原语义识别', byId[ID_TOMB]?.status === 'tombstone' && byId[ID_TOMB]?.hidden === true
      && byId[ID_ORPHAN]?.status === 'orphan' && byId[ID_SUB]?.status === 'subagent');

    const hostInfo = await fx.api('GET', '/host');
    check('v3 宿主 WorkspaceRegistry 形状检查通过', hostInfo.ok && hostInfo.value.registry.available === true
      && hostInfo.value.registry.shape === 'ok' && hostInfo.value.registry.workspaces === 2
      && hostInfo.value.registry.indexedSessions === 3 && hostInfo.value.registry.archived === 2);

    const doctor = await fx.api('GET', '/doctor');
    check('v3 /doctor 从 defaultEnvironmentId 解析默认工作区根', doctor.ok
      && doctor.value.workspace === realDefault && doctor.value.workspaceName === 'ws-default'
      && typeof doctor.value.score === 'number');
    check('v3 /doctor 会话专项仍可用且只读', doctor.value?.sessionHealth?.summary?.total === 6
      && doctor.value.sessionHealth.summary.active === 1 && doctor.value.sessionHealth.summary.archived === 1
      && fs.readFileSync(indexFile, 'utf8') === originalBytes);

    const dry = await fx.api('POST', '/delete', { ids: [ID_ARCHIVED] });
    check('v3 删除 dry-run 只读', dry.ok && dry.value.dryRun === true && dry.value.targets.length === 1
      && fs.readFileSync(indexFile, 'utf8') === originalBytes);

    const del = await fx.api('POST', '/delete', { ids: [ID_ARCHIVED], apply: true });
    check('v3 在线删除经宿主服务同步成功', del.ok && del.value.deleted === 1
      && del.value.syncedWithHost === true && del.value.removedArchived === 1
      && del.value.removedSessionIds === 1);
    check('v3 删除备份落在默认环境目录的 backup/ 下', typeof del.value.backupDir === 'string'
      && path.dirname(del.value.backupDir) === path.join(realDefault, 'backup')
      && path.basename(del.value.backupDir).startsWith('archived-sessions-'));
    check('v3 删除备份保留原始 workspace.json（含 unit/environments）',
      fs.readFileSync(path.join(del.value.backupDir, 'workspace.json.before'), 'utf8') === originalBytes);
    check('v3 删除备份含会话日志副本', fs.existsSync(path.join(del.value.backupDir, 'sessions', ID_ARCHIVED, 'session.v4.jsonl.zstd')));
    const afterDelete = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    check('v3 删除后 unit 与 environments 原样保留', afterDelete.unit?.version === 3
      && sameJson(afterDelete.tables.environments, originalEnvironments));
    check('v3 删除后三处索引清单均移除目标且保留其它会话',
      !afterDelete.global.archivedSessionIds.includes(ID_ARCHIVED)
      && !afterDelete.global.pinnedSessionIds.includes(ID_ARCHIVED)
      && !afterDelete.tables.workspaces['ws-default'].sessionIds.includes(ID_ARCHIVED)
      && afterDelete.tables.workspaces['ws-default'].sessionIds.includes(ID_ACTIVE)
      && afterDelete.tables.workspaces['ws-default'].sessionIds.includes(ID_MISSING));
    check('v3 删除后会话目录与投影缓存已移除',
      !fs.existsSync(path.join(dsh, 'sessions', 'ws-key', ID_ARCHIVED))
      && !fs.existsSync(path.join(dsh, 'storages', 'session_projcache', 'sessions', ID_ARCHIVED + '.json')));

    const writesBefore = fx.host.registry.writes;
    await fx.host.registry.pinSession(ID_ACTIVE);
    await fx.host.registry.unpinSession(ID_ACTIVE);
    const afterHostWrite = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    check('v3 宿主后续写入保持 v3 且不复活已删会话', fx.host.registry.writes > writesBefore
      && afterHostWrite.unit?.version === 3
      && !afterHostWrite.global.archivedSessionIds.includes(ID_ARCHIVED)
      && !afterHostWrite.tables.workspaces['ws-default'].sessionIds.includes(ID_ARCHIVED)
      && sameJson(afterHostWrite.tables.environments, originalEnvironments));

    const beforePurgeBytes = fs.readFileSync(indexFile, 'utf8');
    const purge = await fx.api('POST', '/purge', { apply: true, ids: [ID_TOMB] });
    check('v3 /purge 清理索引墓碑并走宿主同步', purge.ok && purge.value.purged === 1
      && purge.value.syncedWithHost === true);
    check('v3 /purge 备份仍落在默认环境目录的 backup/ 下', typeof purge.value.backupDir === 'string'
      && path.dirname(purge.value.backupDir) === path.join(realDefault, 'backup')
      && fs.readFileSync(path.join(purge.value.backupDir, 'workspace.json.before'), 'utf8') === beforePurgeBytes);
    const afterPurge = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    check('v3 /purge 后 unit/environments 保留且墓碑已清', afterPurge.unit?.version === 3
      && sameJson(afterPurge.tables.environments, originalEnvironments)
      && !afterPurge.global.archivedSessionIds.includes(ID_TOMB)
      && afterPurge.tables.workspaces['ws-default'].sessionIds.includes(ID_ACTIVE));
  } finally {
    await closeServer(fx.server);
  }

  // Fallback: the default workspace's main environment directory is gone.
  // The second resource of that environment is NOT its main directory; lookup
  // must fall through to the next workspace's default environment instead.
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-wsv3-fallback-'));
  const dsh2 = path.join(root2, 'fake-dsh');
  const wsFallback = path.join(root2, 'ws-fallback');
  const wsSecondResource = path.join(root2, 'ws-second-resource');
  for (const dir of [wsFallback, wsSecondResource]) {
    fs.mkdirSync(dir, { recursive: true });
    copyDoctorLibs(dir);
  }
  const realFallback = fs.realpathSync.native(wsFallback);
  const realSecondResource = fs.realpathSync.native(wsSecondResource);
  const ID_FALLBACK_TOMB = 'session-12340000-0000-4000-8000-000000000017';
  const missingDefault = path.join(root2, 'missing-default');
  const raw2 = {
    unit: { name: 'workspace', version: 3 },
    global: {
      initialized: true,
      defaultWorkspaceId: 'ws-default',
      workspaceIds: ['ws-default', 'ws-fallback'],
      archivedSessionIds: [ID_FALLBACK_TOMB],
      pinnedSessionIds: [],
    },
    tables: {
      workspaces: {
        'ws-default': {
          title: '失联默认工作区',
          defaultEnvironmentId: 'env-missing',
          sessionIds: [],
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
        'ws-fallback': {
          title: '可用后备工作区',
          defaultEnvironmentId: 'env-fallback',
          sessionIds: [],
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
      },
      environments: {
        'env-missing': {
          resources: [
            { kind: 'dir', path: missingDefault },
            { kind: 'dir', path: realSecondResource },
          ],
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
        'env-fallback': makeEnv(realFallback),
      },
    },
  };
  const indexFile2 = writeIndex(dsh2, raw2);
  const before2 = fs.readFileSync(indexFile2, 'utf8');
  const fx2 = await startPlugin(mod, dsh2);
  try {
    const doctor2 = await fx2.api('GET', '/doctor');
    check('v3 默认环境主目录失效时 Doctor 回退到下一个工作区主目录（不误用第二资源）',
      doctor2.ok && doctor2.value.workspace === realFallback && doctor2.value.workspaceName === 'ws-fallback'
      && fs.readFileSync(indexFile2, 'utf8') === before2);
    const purge2 = await fx2.api('POST', '/purge', { apply: true, ids: [ID_FALLBACK_TOMB] });
    check('v3 备份目录随可用后备工作区主目录解析', purge2.ok && purge2.value.purged === 1
      && path.dirname(purge2.value.backupDir) === path.join(realFallback, 'backup')
      && fs.readFileSync(path.join(purge2.value.backupDir, 'workspace.json.before'), 'utf8') === before2);

    // No existing main directory anywhere: doctor keeps its explicit error.
    const noRoot = {
      ...raw2,
      global: { ...raw2.global, workspaceIds: ['ws-default'] },
      tables: { ...raw2.tables, workspaces: { 'ws-default': raw2.tables.workspaces['ws-default'] } },
    };
    writeIndex(dsh2, noRoot);
    const doctorNoRoot = await mod.__internals.runDoctor(dsh2, { ctx: null });
    check('v3 无任何可用工作区主目录时 Doctor 返回原错误', doctorNoRoot.error === 'workspace root not found in workspace.json');
  } finally {
    await closeServer(fx2.server);
  }

  // Broken v3 records: a dangling defaultEnvironmentId, a non-dir resource
  // kind, and a dir resource that points at a regular file. None is a usable
  // workspace main directory, so Doctor errors and backups fall back to DSH_HOME.
  const root3 = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-wsv3-broken-'));
  const dsh3 = path.join(root3, 'fake-dsh');
  const notADir = path.join(root3, 'not-a-dir.txt');
  fs.writeFileSync(notADir, 'not a directory\n', 'utf8');
  const realNotADir = fs.realpathSync.native(notADir);
  const ID_BROKEN_TOMB = 'session-56780000-0000-4000-8000-000000000018';
  const raw3 = {
    unit: { name: 'workspace', version: 3 },
    global: {
      initialized: true,
      defaultWorkspaceId: 'ws-dangling',
      workspaceIds: ['ws-dangling', 'ws-wrong-kind', 'ws-file-path'],
      archivedSessionIds: [ID_BROKEN_TOMB],
      pinnedSessionIds: [],
    },
    tables: {
      workspaces: {
        'ws-dangling': {
          title: '悬空环境',
          defaultEnvironmentId: 'env-does-not-exist',
          sessionIds: [],
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
        'ws-wrong-kind': {
          title: '资源类型错误',
          defaultEnvironmentId: 'env-wrong-kind',
          sessionIds: [],
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
        'ws-file-path': {
          title: '路径不是目录',
          defaultEnvironmentId: 'env-file-path',
          sessionIds: [],
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
      },
      environments: {
        'env-wrong-kind': {
          resources: [{ kind: 'file', path: root3 }],
          createdAt: '2026-12-24T00:00:00.000Z',
          updatedAt: '2026-12-24T00:00:00.000Z',
        },
        'env-file-path': makeEnv(realNotADir),
      },
    },
  };
  const indexFile3 = writeIndex(dsh3, raw3);
  const before3 = fs.readFileSync(indexFile3, 'utf8');
  const fx3 = await startPlugin(mod, dsh3);
  try {
    const doctor3 = await fx3.api('GET', '/doctor');
    check('v3 悬空/非法环境目录不会崩溃，Doctor 返回原错误',
      doctor3.status === 500 && doctor3.ok === false
      && /workspace root not found in workspace\.json/.test(doctor3.error?.message || '')
      && fs.readFileSync(indexFile3, 'utf8') === before3);
    const purge3 = await fx3.api('POST', '/purge', { apply: true, ids: [ID_BROKEN_TOMB] });
    check('v3 无可用主目录时备份回退到 DSH_HOME/backup',
      purge3.ok && purge3.value.purged === 1
      && path.dirname(purge3.value.backupDir) === path.join(dsh3, 'backup')
      && path.basename(purge3.value.backupDir).startsWith('archived-sessions-'));
    check('v3 回退备份保留原始损坏索引且清理后仍为 v3', fs.readFileSync(path.join(purge3.value.backupDir, 'workspace.json.before'), 'utf8') === before3
      && JSON.parse(fs.readFileSync(indexFile3, 'utf8')).unit?.version === 3
      && !JSON.parse(fs.readFileSync(indexFile3, 'utf8')).global.archivedSessionIds.includes(ID_BROKEN_TOMB));
  } finally {
    await closeServer(fx3.server);
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  if (previousDshHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = previousDshHome;
  for (const dir of [root, root2, root3]) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
