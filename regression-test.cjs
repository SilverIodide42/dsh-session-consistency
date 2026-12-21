// regression-test.cjs — backend regressions for the 0.1.5 audit fixes.
// Fixtures are isolated temp .dsh trees; no real session store is ever touched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { createMockHost } = require('./test-host.cjs');

const API = '/session-consistency/api';
let pass = 0; let fail = 0;
const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };
const id = (n) => `session-${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;

(async () => {
  const mod = await import('./index.js');

  function makeFixture(entries = [], setupHost, rpcHandler, options = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-reg-'));
    const dsh = path.join(root, 'fake-dsh');
    const wsPath = path.join(root, 'ws');
    fs.mkdirSync(wsPath, { recursive: true });
    const cacheDir = path.join(dsh, 'storages', 'session_projcache', 'sessions');
    fs.mkdirSync(cacheDir, { recursive: true });
    const raw = {
      global: { defaultWorkspaceId: 'ws-k', archivedSessionIds: [], pinnedSessionIds: [] },
      tables: { workspaces: { 'ws-k': { path: wsPath, title: 'ws', sessionIds: [] } } },
    };
    for (const e of entries) {
      const dir = path.join(dsh, 'sessions', 'ws-k', e.id);
      if (e.dir !== false) {
        fs.mkdirSync(dir, { recursive: true });
        if (e.log !== false) fs.writeFileSync(path.join(dir, e.log || 'session.v4.jsonl.zstd'), Buffer.alloc(e.size == null ? 500 : e.size, 7));
      }
      if (e.subagentCache || e.title) {
        fs.writeFileSync(path.join(cacheDir, e.id + '.json'), JSON.stringify({
          record: {
            identity: { formatVersion: 4, createdAt: Date.now() },
            rows: {
              title: { ver: 1, seq: 1, val: e.title || null },
              ...(e.subagentCache ? { subagent: { ver: 1, seq: 1, val: { identity: { mode: 'continuable', label: 'child-label', seq: 0 } } } } : {}),
            },
          },
        }));
      }
      if (e.indexed !== false) raw.tables.workspaces['ws-k'].sessionIds.push(e.id);
      if (e.archived) raw.global.archivedSessionIds.push(e.id);
      if (e.pinned) raw.global.pinnedSessionIds.push(e.id);
    }
    fs.mkdirSync(path.join(dsh, 'storages'), { recursive: true });
    if (rpcHandler) {
      // Deliberately no trailing newline/whitespace after the secret: the old
      // /secret:\s*([A-Za-z0-9_-]+)\s/ regex failed on this valid EOF form.
      fs.writeFileSync(path.join(dsh, '.credentials.yaml'), 'version: 1\nrecords:\n  client-connection/browser-session:\n    payload:\n      secret: dGVzdC1zZWNyZXQtZm9yLXRlc3Q');
    }
    const indexFile = path.join(dsh, 'storages', 'workspace.json');
    fs.writeFileSync(indexFile, JSON.stringify(raw, null, 2));
    const host = createMockHost(dsh);
    if (setupHost) setupHost(host, dsh, root);
    process.env.DSH_HOME = dsh;
    const routes = [];
    const emitted = [];
    const warnings = [];
    const ctx = host.attach({
      logger: { warn(msg) { warnings.push(msg instanceof Error ? msg.message : String(msg)); } },
      effect(fn) { return fn(); },
      emit(name, ...args) {
        emitted.push([name, ...args]);
        if (typeof options.emitThrows === 'function' && options.emitThrows(name, ...args)) throw new Error('listener boom');
      },
      webServer: { register(r) { routes.push(r); return () => {}; } },
    });
    mod.apply(ctx);
    const route = routes[0];
    const server = http.createServer((req, res) => {
      if (rpcHandler && String(req.url).startsWith('/api/')) return rpcHandler(req, res);
      return route.handler(req, res);
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
      const base = 'http://127.0.0.1:' + server.address().port;
      if (rpcHandler) ctx.webServer.port = server.address().port;
      const reqJson = async (method, p, body) => {
        const r = await fetch(base + API + p, {
          method,
          headers: body === undefined ? undefined : { 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: r.status, ...(await r.json()) };
      };
      resolve({
        root, dsh, wsPath, cacheDir, indexFile, host, route, server, emitted, warnings,
        get: (p) => reqJson('GET', p),
        post: (p, b) => reqJson('POST', p, b),
        backupRoot: path.join(wsPath, 'backup'),
        close() { server.close(); try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ } },
      });
    }));
  }

  // 1) A subagent whose projection cache is missing must still be recognized by
  //    its host-persisted header (origin=subagent) and protected everywhere.
  {
    const SA = id(101);
    const fx = await makeFixture([{ id: SA, indexed: false, log: 'session.v4.jsonl.zstd', size: 600 }], (host) => {
      host.services.sessionPersistence = { list: async () => [{ header: { id: SA, origin: 'subagent', parentSession: id(1), delegationDepth: 1 } }] };
    });
    const st = await fx.get('/status');
    const row = st.value.sessions.find((s) => s.id === SA);
    check('无 projcache 的子代理仍按宿主日志头识别为 subagent', row && row.status === 'subagent' && st.value.summary.subagent === 1 && st.value.summary.orphan === 0);
    const plan = await fx.post('/purge', { orphans: true });
    check('包含孤儿的清理计划也不纳入子代理', plan.ok && (plan.value.nothingToDo === true || plan.value.targets.every((t) => t.id !== SA)));
    const del = await fx.post('/delete', { ids: [SA], apply: true, includeUnhidden: true });
    check('includeUnhidden 也不能删除子代理（跳过原因 subagent-protected）', del.ok && del.value.deleted === 0 && (del.value.skipped || []).some((s) => s.id === SA && s.reason === 'subagent-protected'));
    const arc = await fx.post('/archive', { ids: [SA] });
    check('子代理归档仍被拒绝', arc.ok && arc.value.changed === 0 && arc.value.results[0].ok === false && /not a workspace member/.test(arc.value.results[0].error));
    check('子代理日志与目录原封不动', fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', SA, 'session.v4.jsonl.zstd')));
    fx.close();
  }

  // 2) Even an indexed/archived subagent header stays protected over a stale index flag.
  {
    const SA = id(102);
    const fx = await makeFixture([{ id: SA, indexed: true, archived: true, log: 'session.v4.jsonl.zstd', size: 400 }], (host) => {
      host.services.sessionPersistence = { list: async () => [{ header: { id: SA, origin: 'subagent', parentSession: id(1), delegationDepth: 1 } }] };
    });
    const st = await fx.get('/status');
    const row = st.value.sessions.find((s) => s.id === SA);
    check('索引残留的 archived 子代理仍按 subagent 展示且非残留', row.status === 'subagent' && row.residual === false);
    const del = await fx.post('/delete', { ids: [SA], apply: true });
    check('索引里被标 archived 的子代理不得默认删除', del.ok && del.value.deleted === 0 && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', SA, 'session.v4.jsonl.zstd')));
    fx.close();
  }

  // 3) A zero-byte placeholder is metadata/residue, not an intact chat log.
  {
    const Z = id(103);
    const fx = await makeFixture([{ id: Z, archived: true, title: 'zero placeholder', log: 'session.v4.jsonl.zstd', size: 0, pinned: true }]);
    const st = await fx.get('/status');
    const row = st.value.sessions.find((s) => s.id === Z);
    check('0 字节日志不被当作有效数据（归档→tombstone/residual/onDisk=false）', row.status === 'tombstone' && row.residual === true && row.onDisk === false);
    const plan = await fx.post('/purge', {});
    check('0 字节日志残留进入清理计划且 diskBytes=0', plan.ok && plan.value.dryRun === true && plan.value.targets.length === 1 && !plan.value.targets[0].hasLog && plan.value.targets[0].logFiles.length === 0);
    const ap = await fx.post('/purge', { apply: true });
    check('备份后清掉 0 字节墓碑并同步宿主', ap.ok && ap.value.purged === 1 && ap.value.syncedWithHost === true && ap.value.removedPinned === 1);
    check('0 字节日志目录/缓存/索引已清', !fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', Z)) && !JSON.parse(fs.readFileSync(fx.indexFile, 'utf8')).global.archivedSessionIds.includes(Z));
    fx.close();
  }

  // 4) Fail closed BEFORE backup/mutation when any live service/shape is unusable.
  {
    const A = id(104);
    const fx = await makeFixture([{ id: A, archived: true, title: 'intact', pinned: true }], (host) => {
      host.services.sessionProjectionCache = undefined; // registry + sessions still usable
    });
    const r = await fx.post('/delete', { ids: [A], apply: true });
    check('缺少 projectionCache 服务时删除在备份前拒绝', r.ok === false && r.status === 500 && /sessionProjectionCache service is unavailable/.test(r.error.message));
    check('拒绝后日志/缓存/索引/备份均未变', fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', A)) && fs.existsSync(path.join(fx.cacheDir, A + '.json')) && fx.host.registry.pinnedSessionIds.includes(A) && !fs.existsSync(fx.backupRoot));
    check('预检拒绝时不派发 api-session/removed（不会先让客户端隐藏仍存在的会话）', fx.emitted.length === 0);
    fx.close();
  }
  {
    const A = id(105);
    const fx = await makeFixture([{ id: A, archived: true, title: 'tombstone', pinned: true, log: false }], (host) => {
      host.registry.headers = {}; // wrong private-index shape; old code deleted cache before noticing
    });
    const r = await fx.post('/purge', { apply: true });
    check('私有 header 索引形状异常时清理在备份前拒绝', r.ok === false && r.status === 500 && /workspaceRegistry\.headers|header index/.test(r.error.message));
    check('形状异常时不提前删投影缓存、不动索引、不建备份', fs.existsSync(path.join(fx.cacheDir, A + '.json')) && fx.host.projectionCache.memory.has(A) && fx.host.registry.pinnedSessionIds.includes(A) && !fs.existsSync(fx.backupRoot));
    check('私有索引形状异常被拒绝时不派发 removed', fx.emitted.length === 0);
    fx.close();
  }
  {
    const A = id(106);
    const fx = await makeFixture([{ id: A, archived: true, title: 'intact' }], (host) => {
      host.services.sessions = undefined; // live-session guard missing
    });
    const r = await fx.post('/delete', { ids: [A], apply: true });
    check('缺少 live sessions 服务时拒绝删除（无法证明非运行中）', r.ok === false && r.status === 500 && /sessions service is unavailable/.test(r.error.message) && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', A)) && !fs.existsSync(fx.backupRoot));
    check('缺少 live sessions 服务时不派发 removed', fx.emitted.length === 0);
    fx.close();
  }
  {
    const A = id(107);
    const fx = await makeFixture([{ id: A, archived: true, title: 'intact' }], (host) => {
      host.services.sessionPersistence = undefined; // no subagent scan / no post-delete verification
    });
    const st = await fx.get('/status');
    check('缺少 persistence 服务时 status 仍返回并带 warnings', st.ok && st.value.warnings && st.value.warnings.some((w) => /sessionPersistence service is unavailable/.test(w)));
    const r = await fx.post('/delete', { ids: [A], apply: true });
    check('缺少 persistence 服务时删除在备份前拒绝（不能跳过子代理识别与复核）', r.ok === false && r.status === 500 && /sessionPersistence service is unavailable/.test(r.error.message) && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', A)) && !fs.existsSync(fx.backupRoot));
    check('缺少 persistence 服务被拒绝时不派发 removed', fx.emitted.length === 0);
    fx.close();
  }
  {
    const A = id(108);
    const fx = await makeFixture([{ id: A, archived: true, title: 'intact' }], (host) => {
      host.services.sessionPersistence = { list: async () => null }; // shape drift
    });
    const st = await fx.get('/status');
    const del = await fx.post('/delete', { ids: [A], apply: true });
    check('persistence.list 返回非数组时 status 告警、删除 503 拒绝', st.ok && st.value.warnings.some((w) => /did not return an array/.test(w)) && del.ok === false && del.status === 503 && /did not return an array/.test(del.error.message) && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', A)));
    check('persistence.list 形状异常被拒绝时不派发 removed', fx.emitted.length === 0);
    fx.close();
  }
  {
    const A = id(109);
    const fx = await makeFixture([{ id: A, archived: true, title: 'tombstone', pinned: true, log: false }], (host) => {
      delete host.registry.headers; // renamed/removed private header index
    });
    const r = await fx.post('/purge', { apply: true });
    check('workspaceRegistry.headers 缺失时清理在备份前拒绝，不再把缺失容器当空索引', r.ok === false && r.status === 500 && /workspaceRegistry\.headers is missing/.test(r.error.message));
    check('缺失 header 索引时文件/缓存/索引/备份均未动', fs.existsSync(path.join(fx.cacheDir, A + '.json')) && fx.host.registry.pinnedSessionIds.includes(A) && !fs.existsSync(fx.backupRoot));
    check('缺失 header 索引被拒绝时不派发 removed', fx.emitted.length === 0);
    fx.close();
  }

  // 5) Persistence listing is read once for the whole batch on verification.
  {
    const ids = [id(111), id(112), id(113), id(114)];
    let listCalls = 0;
    const fx = await makeFixture(ids.map((x) => ({ id: x, archived: true, title: x })), (host) => {
      host.services.sessionPersistence = { list: async () => { listCalls += 1; return []; } };
    });
    const r = await fx.post('/delete', { ids, apply: true });
    check('批量删除 4 个会话仍成功且 hostVerified=true', r.ok && r.value.deleted === 4 && r.value.hostVerified === true);
    check('批量宿主复核只做一次 persistence.list（含预扫描共 2 次，不随 N 线性增长）', listCalls === 2);
    check('删除成功后逐条派发 api-session/removed（供 DSH 转发给已连接客户端）', r.value.removedDispatched === 4 && fx.emitted.filter(([name]) => name === 'api-session/removed').map(([, id]) => id).sort().join(',') === ids.slice().sort().join(','));
    fx.close();
  }
  {
    const A = id(115);
    let listCalls = 0;
    const fx = await makeFixture([{ id: A, archived: true, title: 'intact' }], (host) => {
      host.services.sessionPersistence = { list: async () => { listCalls += 1; if (listCalls === 2) throw new Error('listing boom'); return []; } };
    });
    const r = await fx.post('/delete', { ids: [A], apply: true });
    check('删除后复核 listing 失败时如实返回 hostVerified=false 与错误，不谎称已验证', r.ok && r.value.deleted === 1 && r.value.hostVerified === false && /listing boom/.test(r.value.hostVerificationError || ''));
    fx.close();
  }
  {
    const A = id(116);
    const fx = await makeFixture([{ id: A, archived: true, title: 'intact' }], (host) => {
      host.services.sessionPersistence = { list: async () => [{ header: { id: A } }] };
    });
    const r = await fx.post('/delete', { ids: [A], apply: true });
    check('宿主仍能从持久化层看到已删 ID 时列入 stillKnownByHost', r.ok && r.value.deleted === 1 && r.value.stillKnownByHost.some((x) => x.id === A && x.via === 'stored') && r.value.hostVerified === true);
    fx.close();
  }

  // 6) Purge apply honours the concrete preview ids (dual of delete safety).
  {
    const T1 = id(121), T2 = id(122);
    const fx = await makeFixture([{ id: T1, archived: true, title: 't1', log: false }, { id: T2, archived: true, title: 't2', log: false }]);
    const preview = await fx.post('/purge', {});
    check('清理预览给出两个目标', preview.ok && preview.value.targets.length === 2);
    const r = await fx.post('/purge', { apply: true, ids: [T1], orphans: false });
    check('apply 带预览 ids 时只清 T1，未预览的 T2 保持原样', r.ok && r.value.purged === 1 && !fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', T1)) && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', T2)));
    check('purge 只对本次预览命中的目标派发 api-session/removed（T2 保留不派发）', r.value.removedDispatched === 1 && fx.emitted.some(([name, id]) => name === 'api-session/removed' && id === T1) && !fx.emitted.some(([name, id]) => name === 'api-session/removed' && id === T2));
    const nothing = await fx.post('/purge', { apply: true, ids: [T1], orphans: false });
    check('预览目标在确认期间均已消失时返回 nothingToDo 且不建新备份', nothing.ok && nothing.value.purged === 0 && nothing.value.nothingToDo === true);
    const backups = fs.readdirSync(fx.backupRoot);
    check('只存在第一次实际清理的一份备份目录', backups.length === 1);
    check('重复 apply 已清理的目标不重复派发 removed', fx.emitted.filter(([name]) => name === 'api-session/removed').length === 1);
    fx.close();
  }

  // 6b) Notification boundaries: skipped rows are never announced, and one
  //     throwing listener neither blocks later ids nor fails a completed delete.
  {
    const D = id(123), U = id(124), S = id(125);
    const fx = await makeFixture([
      { id: D, archived: true, title: 'deletable' },
      { id: U, title: 'visible' },
      { id: S, archived: true, title: 'child' },
    ], (host) => {
      host.services.sessionPersistence = { list: async () => [{ header: { id: S, origin: 'subagent', parentSession: id(1), delegationDepth: 1 } }] };
    });
    const r = await fx.post('/delete', { ids: [D, U, S], apply: true });
    check('批量 delete 只删归档可删目标，未归档与子代理原样保留', r.ok && r.value.deleted === 1 && !fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', D)) && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', U)) && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', S)) && fs.existsSync(path.join(fx.cacheDir, S + '.json')));
    check('未归档与子代理即使出现在请求 ids 中也不派发 removed', r.value.removedDispatched === 1 && fx.emitted.length === 1 && fx.emitted[0][0] === 'api-session/removed' && fx.emitted[0][1] === D);
    fx.close();
  }
  {
    const E1 = id(126), E2 = id(127), E3 = id(128);
    const fx = await makeFixture(
      [E1, E2, E3].map((x) => ({ id: x, archived: true, title: x })),
      undefined, undefined,
      { emitThrows: (name, id) => name === 'api-session/removed' && id === E2 },
    );
    const r = await fx.post('/delete', { ids: [E1, E2, E3], apply: true });
    check('单个 removed 监听器抛错不回滚已完成的删除、不阻止后续 ID 派发', r.ok && r.value.deleted === 3 && r.value.removedDispatched === 2 && fx.emitted.filter(([name]) => name === 'api-session/removed').length === 3 && [E1, E2, E3].every((x) => !fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', x))));
    check('监听器抛错被记 warning（removedDispatched 只计成功派发）', fx.warnings.some((w) => w.includes('failed to notify connected clients') && w.includes(E2)));
    fx.close();
  }

  // 7) Archive refuses metadata-only rows; batch caps are explicit and duplicates are deduped.
  {
    const MS = id(131), TB = id(132);
    const fx = await makeFixture([{ id: MS, title: 'stale index only', dir: false }, { id: TB, archived: true, title: 'tombstone', dir: true, log: false }]);
    const a = await fx.post('/archive', { ids: [MS] });
    const b = await fx.post('/archive', { ids: [TB], hide: false });
    check('无日志的 active/missing 与已归档墓碑都不能从归档接口改归档态', a.ok && b.ok && a.value.changed === 0 && b.value.changed === 0 && /no log data; refusing to archive/.test(a.value.results[0].error) && /no log data; refusing to restore/.test(b.value.results[0].error));
    const dry = await fx.post('/delete', { ids: [MS, MS, ...Array.from({ length: 205 }, (_, i) => id(1000 + i))] });
    check('200+（上限内）的批量 delete 预览不再触发旧的 max 200 拒绝', dry.ok && dry.value.dryRun === true);
    const tooMany = await fx.post('/delete', { ids: Array.from({ length: 1001 }, (_, i) => id(3000 + i)) });
    check('超过 1000 的批量删除仍明确 400（too many ids max 1000）', tooMany.ok === false && tooMany.status === 400 && /max 1000/.test(tooMany.error.message));
    fx.close();
  }

  // 8) Host subagent scan failure: status still loads with a warning, but
  //    orphan-inclusive purge / delete fail closed instead of risking a child log.
  {
    const O = id(141);
    const fx = await makeFixture([{ id: O, indexed: false, log: 'session.v4.jsonl.zstd', size: 500 }], (host) => {
      host.services.sessionPersistence = { list: async () => { throw new Error('persistence offline'); } };
    });
    const st = await fx.get('/status');
    check('宿主日志头扫描失败时 status 仍返回并带 warnings', st.ok && st.value.warnings && st.value.warnings.some((w) => /subagent scan failed/.test(w)));
    const purge = await fx.post('/purge', { apply: true, orphans: true });
    const del = await fx.post('/delete', { ids: [O], apply: true, includeUnhidden: true });
    check('扫描失败时含孤儿的清理与删除都拒绝，不能把未知子代理当孤儿', purge.ok === false && purge.status === 503 && del.ok === false && del.status === 503 && fs.existsSync(path.join(fx.dsh, 'sessions', 'ws-k', O)));
    fx.close();
  }

  // 9) archive/restore still go through the host's official RPC with the right
  //    envelope, method, args and a minted auth cookie (fake RPC server).
  {
    const A = id(151);
    const rpcCalls = [];
    const rpcHandler = (req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        rpcCalls.push({ url: req.url, cookie: req.headers.cookie || '', origin: req.headers.origin || '', body: JSON.parse(body || '{}') });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ result: { ok: true, value: { archivedSessionIds: [] } } }));
      });
    };
    const fx = await makeFixture([{ id: A, title: 'rpc-active' }], undefined, rpcHandler);
    const arc = await fx.post('/archive', { ids: [A] });
    const unarc = await fx.post('/archive', { ids: [A], hide: false });
    check('archive 成功转发宿主 RPC 并返回 changed=1', arc.ok && arc.value.changed === 1 && arc.value.results[0].ok === true && unarc.ok && unarc.value.changed === 1);
    const c1 = rpcCalls[0], c2 = rpcCalls[1];
    check('archive RPC 使用 workspace/archiveSession envelope 与 request.sessionId/stopActivity=true', !!c1 && c1.url === '/api/workspace/archiveSession' && c1.body.type === 'client-request' && c1.body.method === 'workspace/archiveSession' && c1.body.payload.args.request.sessionId === A && c1.body.payload.args.request.stopActivity === true);
    check('restore RPC 使用 workspace/unarchiveSession 且只带 sessionId', !!c2 && c2.url === '/api/workspace/unarchiveSession' && c2.body.method === 'workspace/unarchiveSession' && JSON.stringify(Object.keys(c2.body.payload.args.request)) === JSON.stringify(['sessionId']) && c2.body.payload.args.request.sessionId === A);
    check('两条 RPC 均带 mint 的 dsh-auth cookie 与同源 Origin', rpcCalls.length === 2 && rpcCalls.every((c) => /^dsh-auth-[A-Za-z0-9_-]+=v1\./.test(c.cookie) && c.origin.startsWith('http://127.0.0.1:')));
    fx.close();
  }

  // 10) Archived + intact log + NOT in workspace.sessionIds is a real DSH state
  //     (deleting a workspace keeps archivedSessionIds). Restore must work; only
  //     archive (hide=true) requires current workspace membership.
  {
    const A = id(161);
    const rpcCalls = [];
    const rpcHandler = (req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        rpcCalls.push(JSON.parse(body || '{}'));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ result: { ok: true, value: { archivedSessionIds: [] } } }));
      });
    };
    const fx = await makeFixture([{ id: A, indexed: false, archived: true, title: 'archived-no-workspace', size: 500 }], undefined, rpcHandler);
    const st = await fx.get('/status');
    const row = st.value.sessions.find((s) => s.id === A);
    check('归档且日志完好但不在 workspace.sessionIds 的会话显示为 archived', row && row.status === 'archived' && row.hidden === true && row.inIndex === false && row.onDisk === true);
    const restore = await fx.post('/archive', { ids: [A], hide: false });
    check('此类会话允许恢复并调用宿主 unarchiveSession RPC', restore.ok && restore.value.changed === 1 && restore.value.results[0].ok === true && rpcCalls.length === 1 && rpcCalls[0].method === 'workspace/unarchiveSession' && rpcCalls[0].payload.args.request.sessionId === A);
    rpcCalls.length = 0;
    const arc = await fx.post('/archive', { ids: [A], hide: true });
    check('但未入索引的归档会话不能再被当作新成员归档（hide=true 拒绝）', arc.ok && arc.value.changed === 0 && arc.value.results[0].ok === false && /refusing to archive/.test(arc.value.results[0].error) && rpcCalls.length === 0);
    fx.close();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
