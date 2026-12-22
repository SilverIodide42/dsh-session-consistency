// pending-delete-test.cjs — safe deferred permanent deletion for live archived sessions.
// Fixture only: temp .dsh trees, never the real one.
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { createMockHost } = require('./test-host.cjs');

const ID_LIVE = 'session-11111111-1111-4111-8111-111111111111';
const ID_COLD = 'session-22222222-2222-4222-8222-222222222222';
const ID_ACTIVE = 'session-33333333-3333-4333-8333-333333333333';
const ID_RESTORED = 'session-44444444-4444-4444-8444-444444444444';

const tempRoots = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createFixture(archived, active) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-pending-'));
  tempRoots.push(root);
  const dsh = path.join(root, 'fake-dsh');
  const sessionRoot = path.join(dsh, 'sessions', 'ws-k');
  const cacheDir = path.join(dsh, 'storages', 'session_projcache', 'sessions');
  fs.mkdirSync(sessionRoot, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  const mk = (id, logName, size, title) => {
    const dir = path.join(sessionRoot, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, logName), Buffer.alloc(size, 9));
    fs.writeFileSync(path.join(cacheDir, id + '.json'), JSON.stringify({
      record: { identity: { createdAt: Date.now() }, rows: { title: { val: title || id } } },
    }));
  };
  mk(ID_LIVE, 'session.v4.jsonl.zstd', 512, 'live archived');
  mk(ID_COLD, 'session.v4.jsonl.zstd', 700, 'cold archived');
  mk(ID_ACTIVE, 'session.v4.jsonl.zstd', 256, 'active live');
  if (archived.includes(ID_RESTORED)) mk(ID_RESTORED, 'session.v4.jsonl', 128, 'restored later');
  const indexFile = path.join(dsh, 'storages', 'workspace.json');
  fs.writeFileSync(indexFile, JSON.stringify({
    global: { defaultWorkspaceId: 'ws-k', archivedSessionIds: archived.slice(), pinnedSessionIds: [] },
    tables: { workspaces: { 'ws-k': { path: root, title: 'w', sessionIds: [...archived, ...active] } } },
  }, null, 2));
  const host = createMockHost(dsh);
  const live = new Set([ID_LIVE, ID_ACTIVE]);
  host.services.sessions = { get: (id) => live.has(id) ? { id } : undefined };
  return { root, dsh, cacheDir, sessionRoot, indexFile, host, live };
}

function makeCtx(host) {
  const routes = [];
  const emitted = [];
  const warnings = [];
  const disposers = [];
  const ctx = host.attach({
    logger: {
      info() {},
      warn(err) { warnings.push(err instanceof Error ? err.message : String(err)); },
    },
    effect(fn) {
      const disposed = fn();
      if (typeof disposed === 'function') disposers.push(disposed);
      return typeof disposed === 'function' ? disposed : () => {};
    },
    webServer: { register(route) { routes.push(route); return () => {}; } },
    emit(name, ...args) { emitted.push([name, ...args]); },
  });
  return {
    ctx, routes, emitted, warnings,
    dispose() { for (const dispose of disposers.splice(0)) { try { dispose(); } catch { /* ignore */ } } },
  };
}

async function serve(route) {
  const server = http.createServer((req, res) => route.handler(req, res));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = async (p, body) => {
    const r = await fetch(base + '/session-consistency/api' + p, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };
  return { server, post };
}

function backupDirs(root) {
  const backupRoot = path.join(root, 'backup');
  if (!fs.existsSync(backupRoot)) return [];
  return fs.readdirSync(backupRoot).filter((name) => name.startsWith('archived-sessions-'));
}

(async () => {
  const mod = await import('./index.js');
  let pass = 0, fail = 0;
  const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };

  // 1) Default refusal is structured (409 LIVE_SESSIONS); explicit deferLive only queues
  //    live archived targets and deletes cold ones immediately with backup first.
  {
    const fx = createFixture([ID_LIVE, ID_COLD], [ID_ACTIVE]);
    process.env.DSH_HOME = fx.dsh;
    const { ctx, routes, dispose } = makeCtx(fx.host);
    mod.apply(ctx);
    const { server, post } = await serve(routes[0]);

    const refused = await post('/delete', { ids: [ID_LIVE], apply: true });
    check('默认 apply 对 live 归档会话返回 409 + LIVE_SESSIONS + ids', refused.ok === false && refused.status === 409
      && refused.error?.code === 'LIVE_SESSIONS' && JSON.stringify(refused.error?.details?.ids) === JSON.stringify([ID_LIVE])
      && /refusing to remove live session/.test(refused.error?.message || ''));
    check('默认拒绝发生在备份/删除之前', fs.existsSync(path.join(fx.sessionRoot, ID_LIVE, 'session.v4.jsonl.zstd'))
      && fs.existsSync(path.join(fx.cacheDir, ID_LIVE + '.json')) && backupDirs(fx.root).length === 0
      && !fs.existsSync(path.join(fx.dsh, 'storages', 'session-consistency-pending-delete.json')));

    const badMix = await post('/delete', { ids: [ID_ACTIVE], apply: true, includeUnhidden: true, deferLive: true });
    check('deferLive 不能与 includeUnhidden 同用（400，不排队）', badMix.ok === false && badMix.status === 400
      && /deferLive cannot be combined with includeUnhidden/.test(badMix.error?.message || '')
      && !fs.existsSync(path.join(fx.dsh, 'storages', 'session-consistency-pending-delete.json')));

    const activeOnly = await post('/delete', { ids: [ID_ACTIVE], apply: true, deferLive: true });
    check('未归档 live 会话不能通过 deferLive 入库（跳过且不删除）', activeOnly.ok === true && activeOnly.value?.deleted === 0
      && (activeOnly.value?.skipped || []).some((x) => x.id === ID_ACTIVE && x.reason === 'not-archived')
      && fs.existsSync(path.join(fx.sessionRoot, ID_ACTIVE, 'session.v4.jsonl.zstd'))
      && !fs.existsSync(path.join(fx.dsh, 'storages', 'session-consistency-pending-delete.json')));

    const mixed = await post('/delete', { ids: [ID_LIVE, ID_COLD], apply: true, deferLive: true });
    const pendingFile = path.join(fx.dsh, 'storages', 'session-consistency-pending-delete.json');
    check('deferLive 混合批：cold 立即备份删除，live 入队', mixed.ok === true && mixed.value?.deleted === 1
      && mixed.value?.deferred === 1 && mixed.value?.pendingCount === 1
      && JSON.stringify(mixed.value?.pendingIds) === JSON.stringify([ID_LIVE]));
    check('cold 目标三处已清，live 目标原封不动', !fs.existsSync(path.join(fx.sessionRoot, ID_COLD))
      && !fs.existsSync(path.join(fx.cacheDir, ID_COLD + '.json'))
      && fs.existsSync(path.join(fx.sessionRoot, ID_LIVE, 'session.v4.jsonl.zstd'))
      && fs.existsSync(path.join(fx.cacheDir, ID_LIVE + '.json')));
    check('备份目录只包含已删 cold 目标', backupDirs(fx.root).length === 1
      && fs.existsSync(path.join(fx.root, 'backup', backupDirs(fx.root)[0], 'sessions', ID_COLD))
      && !fs.existsSync(path.join(fx.root, 'backup', backupDirs(fx.root)[0], 'sessions', ID_LIVE)));
    const queued = mod.__internals.readPendingDeletes(fx.dsh);
    check('待删队列写入磁盘且仅含 live 归档 ID', fs.existsSync(pendingFile) && queued.error === null
      && JSON.stringify(queued.ids) === JSON.stringify([ID_LIVE]));
    const hostState = (await post('/delete', { ids: [ID_LIVE] }));
    check('dry-run 仍只读并识别 live 归档目标', hostState.ok === true && hostState.value?.targets?.[0]?.id === ID_LIVE);

    server.close();
    dispose();
  }

  // 2) Next plugin load with the target still live keeps the queue and touches nothing.
  {
    const fx = createFixture([ID_LIVE, ID_COLD], [ID_ACTIVE]);
    process.env.DSH_HOME = fx.dsh;
    let plugin = makeCtx(fx.host);
    mod.apply(plugin.ctx);
    let served = await serve(plugin.routes[0]);
    const queued = await served.post('/delete', { ids: [ID_LIVE], apply: true, deferLive: true });
    check('前置：目标仍 live 时登记成功', queued.ok === true && queued.value?.deferred === 1);
    served.server.close();
    plugin.dispose();

    // Fresh plugin load (as after a host restart) while the runtime is still live.
    plugin = makeCtx(fx.host);
    mod.apply(plugin.ctx);
    await sleep(120);
    // The first load may still be running. Give it a bounded moment to settle.
    const pendingStill = mod.__internals.readPendingDeletes(fx.dsh);
    check('启动时目标仍 live：保留队列、不删文件、不建备份', JSON.stringify(pendingStill.ids) === JSON.stringify([ID_LIVE])
      && fs.existsSync(path.join(fx.sessionRoot, ID_LIVE, 'session.v4.jsonl.zstd'))
      && fs.existsSync(path.join(fx.cacheDir, ID_LIVE + '.json')) && backupDirs(fx.root).length === 0);
    plugin.dispose();

    // Simulate actual restart: the new host process has no live agent for the target.
    fx.live.delete(ID_LIVE);
    plugin = makeCtx(fx.host);
    mod.apply(plugin.ctx);
    let deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const pending = mod.__internals.readPendingDeletes(fx.dsh);
      if (pending.ids.length === 0 && !pending.error) break;
      await sleep(25);
    }
    const after = mod.__internals.readPendingDeletes(fx.dsh);
    const dirs = backupDirs(fx.root);
    check('冷启动自动执行：队列清空，三处删除并经宿主同步', after.error === null && after.ids.length === 0
      && !fs.existsSync(path.join(fx.sessionRoot, ID_LIVE))
      && !fs.existsSync(path.join(fx.cacheDir, ID_LIVE + '.json'))
      && !fx.host.registry.archivedSessionIds.includes(ID_LIVE)
      && JSON.stringify(fx.host.registry.list().find((w) => w.id === 'ws-k').sessionIds) === JSON.stringify([ID_COLD, ID_ACTIVE]));
    check('冷启动自动执行：先备份并含目标日志', dirs.length === 1
      && fs.readFileSync(path.join(fx.root, 'backup', dirs[0], 'sessions', ID_LIVE, 'session.v4.jsonl.zstd')).length === 512
      && fs.existsSync(path.join(fx.root, 'backup', dirs[0], 'backup.json')));
    check('冷启动自动执行：派发 api-session/removed', plugin.emitted.some(([name, id]) => name === 'api-session/removed' && id === ID_LIVE));
    check('冷启动自动执行：未触碰其他归档/活跃会话', fs.existsSync(path.join(fx.sessionRoot, ID_COLD, 'session.v4.jsonl.zstd'))
      && fs.existsSync(path.join(fx.cacheDir, ID_COLD + '.json'))
      && fs.existsSync(path.join(fx.sessionRoot, ID_ACTIVE, 'session.v4.jsonl.zstd')));
    plugin.dispose();
  }

  // 3) A pending id that was restored (unarchived) before the next start is dropped,
  //    never deleted; corrupt queue files are left untouched and do not crash startup.
  {
    const fx = createFixture([ID_LIVE, ID_RESTORED], [ID_ACTIVE]);
    fx.live.add(ID_RESTORED);
    process.env.DSH_HOME = fx.dsh;
    let plugin = makeCtx(fx.host);
    mod.apply(plugin.ctx);
    let served = await serve(plugin.routes[0]);
    const q = await served.post('/delete', { ids: [ID_RESTORED], apply: true, deferLive: true });
    check('前置：登记待恢复会话', q.ok === true && q.value?.deferred === 1);
    served.server.close();
    plugin.dispose();

    await fx.host.registry.unarchiveSession(ID_RESTORED);
    fx.live.delete(ID_RESTORED);
    plugin = makeCtx(fx.host);
    const direct = await mod.__internals.processPendingDeletes(plugin.ctx);
    const pending = mod.__internals.readPendingDeletes(fx.dsh);
    check('启动队列遇到已恢复会话：只丢弃请求，不删文件/不建备份', direct.deleted === 0 && direct.remaining === 0
      && pending.ids.length === 0 && fs.existsSync(path.join(fx.sessionRoot, ID_RESTORED, 'session.v4.jsonl'))
      && fs.existsSync(path.join(fx.cacheDir, ID_RESTORED + '.json')) && backupDirs(fx.root).length === 0);
    plugin.dispose();

    // Corrupt pending file: read reports error, apply() logs a warning and never deletes.
    const pendingFile = path.join(fx.dsh, 'storages', 'session-consistency-pending-delete.json');
    fs.writeFileSync(pendingFile, '{not-json', 'utf8');
    plugin = makeCtx(fx.host);
    mod.apply(plugin.ctx);
    await sleep(30);
    const broken = mod.__internals.readPendingDeletes(fx.dsh);
    check('损坏的待删队列：报错、原样保留、不崩溃', broken.error !== null && /corrupt/.test(broken.error)
      && fs.readFileSync(pendingFile, 'utf8') === '{not-json'
      && fs.existsSync(path.join(fx.sessionRoot, ID_LIVE, 'session.v4.jsonl.zstd'))
      && backupDirs(fx.root).length === 0 && plugin.warnings.some((m) => /corrupt/.test(m)));
    plugin.dispose();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.env.DSH_HOME = undefined;
  for (const root of tempRoots) { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ } }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
