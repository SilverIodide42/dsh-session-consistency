// host-guard-test.cjs — online safety guards + non-default log formats for delete.
// Fixture only: temp .dsh tree, never the real one.
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
const { createMockHost } = require('./test-host.cjs');

const ID_A = 'session-aaaa0000-0000-4000-8000-000000000001'; // archived, plaintext session.v4.jsonl
const ID_B = 'session-bbbb0000-0000-4000-8000-000000000002'; // archived, old generation session.v3.jsonl.zstd
const ID_LIVE = 'session-cccc0000-0000-4000-8000-000000000003'; // active + live in host memory
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-hostguard-'));
const dsh = path.join(root, 'fake-dsh');
const sessionDir = (id) => path.join(dsh, 'sessions', 'ws-k', id);
const cacheDir = path.join(dsh, 'storages', 'session_projcache', 'sessions');
fs.mkdirSync(cacheDir, { recursive: true });
function mk(id, logName, size) {
  const dir = sessionDir(id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, logName), Buffer.alloc(size, 9));
  fs.writeFileSync(path.join(cacheDir, id + '.json'), JSON.stringify({ record: { identity: { createdAt: Date.now() }, rows: { title: { val: 'T-' + id.slice(8, 12) } } } }));
}
mk(ID_A, 'session.v4.jsonl', 512);
mk(ID_B, 'session.v3.jsonl.zstd', 600);
mk(ID_LIVE, 'session.v4.jsonl.zstd', 128);
const indexFile = path.join(dsh, 'storages', 'workspace.json');
fs.writeFileSync(indexFile, JSON.stringify({
  global: { defaultWorkspaceId: 'ws-k', archivedSessionIds: [ID_A, ID_B], pinnedSessionIds: [] },
  tables: { workspaces: { 'ws-k': { path: root, title: 'w', sessionIds: [ID_A, ID_B, ID_LIVE] } } },
}, null, 2));
process.env.DSH_HOME = dsh;

(async () => {
  const mod = await import('./index.js');
  let pass = 0, fail = 0;
  const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };
  function routeFor(extra) {
    const routes = [];
    const ctx = { logger: { warn() {} }, effect: (fn) => { fn(); return () => {}; }, webServer: { register: (r) => { routes.push(r); return () => {}; } }, ...extra };
    mod.apply(ctx);
    return routes[0];
  }
  async function serve(route) {
    const server = http.createServer((req, res) => route.handler(req, res));
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const base = 'http://127.0.0.1:' + server.address().port;
    const post = async (p, b) => {
      const r = await fetch(base + '/session-consistency/api' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
      return { status: r.status, ...(await r.json()) };
    };
    return { server, post };
  }

  // 1) No live registry, not a designated offline fixture: refuse BEFORE backup/mutation.
  {
    const { server, post } = await serve(routeFor({}));
    const r = await post('/delete', { ids: [ID_A], apply: true });
    check('缺少 workspaceRegistry 时在线删除被拒绝（500）', r.ok === false && r.status === 500);
    check('拒绝原因说明不会绕过宿主改索引', /workspaceRegistry service is unavailable: refusing to edit workspace\.json behind the host/.test(r.error?.message || ''));
    check('拒绝发生在任何改动之前', fs.existsSync(path.join(sessionDir(ID_A), 'session.v4.jsonl')) && fs.existsSync(path.join(cacheDir, ID_A + '.json')));
    check('拒绝时不创建备份目录/不标称已同步', !fs.existsSync(path.join(root, 'backup')));
    server.close();
  }

  // 2) Host registry present but target session is live in memory: refuse to delete files.
  {
    const host = createMockHost(dsh);
    host.services.sessions = { get: (id) => id === ID_LIVE ? { id } : undefined };
    const { server, post } = await serve(routeFor(host.attach({})));
    const r = await post('/delete', { ids: [ID_LIVE], apply: true, includeUnhidden: true });
    check('运行中的会话拒绝永久删除', r.ok === false && /refusing to remove live session/.test(r.error?.message || ''));
    check('活会话文件原封不动', fs.existsSync(path.join(sessionDir(ID_LIVE), 'session.v4.jsonl.zstd')));
    server.close();
  }

  // 3) Host-synced delete of archived plaintext (v4, compression none), old generation (v3 zstd),
  //    and a physically present cache file the host memory never loaded (stale record).
  {
    const ID_S = 'session-dddd0000-0000-4000-8000-000000000004';
    const host = createMockHost(dsh);
    host.services.sessions = { get: () => undefined };
    mk(ID_S, 'session.jsonl', 700); // v0 canonical plaintext; written AFTER host started -> unknown to its cache table
    host.registry.raw.tables.workspaces['ws-k'].sessionIds.push(ID_S);
    host.registry.raw.global.archivedSessionIds.push(ID_S);
    host.registry.persist();
    check('夹具：未装载的陈旧缓存文件在盘上但不在宿主内存', fs.existsSync(path.join(cacheDir, ID_S + '.json')) && host.projectionCache.memory.has(ID_S) === false);
    const { server, post } = await serve(routeFor(host.attach({})));
    const dry = await post('/delete', { ids: [ID_A, ID_B, ID_S] });
    check('dry-run 识别明文/历史代/v0 日志均为真实数据', dry.ok && dry.value.targets.length === 3
      && dry.value.targets.every((t) => t.hasLog === true && t.diskSize > 0 && t.logFiles.length === 1));
    const r = await post('/delete', { ids: [ID_A, ID_B, ID_S], apply: true });
    check('apply 删除三个归档会话并经宿主同步', r.ok && r.value.deleted === 3 && r.value.syncedWithHost === true);
    check('宿主私有 header 索引同步遗忘已删会话', r.value.forgottenByHost === 2
      && !host.registry.headers.has(ID_A) && !host.registry.headers.has(ID_B)
      && !host.registry.sessionPaths.has(ID_A) && !host.registry.sessionPaths.has(ID_B)
      && r.value.stillKnownByHost.length === 0);
    check('释放字节数按日志实际大小汇总', r.value.diskBytes === 1812);
    check('明文日志目录与缓存已删', !fs.existsSync(sessionDir(ID_A)) && !fs.existsSync(path.join(cacheDir, ID_A + '.json')));
    check('历史代日志目录与缓存已删', !fs.existsSync(sessionDir(ID_B)) && !fs.existsSync(path.join(cacheDir, ID_B + '.json')));
    check('宿主表未知的陈旧缓存文件也物理清除（不再变 orphan）', !fs.existsSync(sessionDir(ID_S)) && !fs.existsSync(path.join(cacheDir, ID_S + '.json')) && r.value.removedCache === 3);
    const backupDir = r.value.backupDir;
    check('备份含明文字节与历史代字节', fs.existsSync(path.join(backupDir, 'sessions', ID_A, 'session.v4.jsonl'))
      && fs.statSync(path.join(backupDir, 'sessions', ID_A, 'session.v4.jsonl')).size === 512
      && fs.existsSync(path.join(backupDir, 'sessions', ID_B, 'session.v3.jsonl.zstd'))
      && fs.statSync(path.join(backupDir, 'sessions', ID_B, 'session.v3.jsonl.zstd')).size === 600);
    const man = JSON.parse(fs.readFileSync(r.value.backupManifest, 'utf8'));
    check('清单记录非默认日志文件名', man.targets.some((t) => t.id === ID_A && t.logFiles.includes('session.v4.jsonl'))
      && man.targets.some((t) => t.id === ID_B && t.logFiles.includes('session.v3.jsonl.zstd')));
    await host.registry.pinSession(ID_LIVE);
    await host.registry.unpinSession(ID_LIVE);
    host.projectionCache.flushMemory();
    check('宿主后续写入不复活明文/历史代/v0 会话', host.registry.pinnedSessionIds.length === 0
      && host.registry.archivedSessionIds.length === 0
      && JSON.stringify(host.registry.list().find((w) => w.id === 'ws-k').sessionIds) === JSON.stringify([ID_LIVE])
      && !fs.existsSync(path.join(cacheDir, ID_A + '.json')) && !fs.existsSync(path.join(cacheDir, ID_B + '.json')) && !fs.existsSync(path.join(cacheDir, ID_S + '.json')));
    let unknownRejected = false;
    try { await host.registry.archiveSession(ID_A); } catch (e) { unknownRejected = /WorkspaceUnknownSessionError/.test(String(e.message)); }
    check('已遗忘会话再归档被宿主以 unknown 拒绝', unknownRejected
      && host.registry.archivedSessionIds.length === 0
      && !JSON.parse(fs.readFileSync(indexFile, 'utf8')).global.archivedSessionIds.includes(ID_A));
    server.close();
  }

  // 4) UTF-8 code point split across request chunks survives readJsonBody intact.
  {
    const text = '中文标题-子代理-测试';
    const bytes = Buffer.from(JSON.stringify({ text }), 'utf8');
    const chineseAt = bytes.indexOf(Buffer.from('中', 'utf8'));
    const chunks = [bytes.subarray(0, chineseAt + 2), bytes.subarray(chineseAt + 2)]; // split inside the 3-byte code point
    async function* body() { for (const c of chunks) yield c; }
    const parsed = await mod.__internals.readJsonBody(body());
    check('分块截断的多字节 UTF-8 不产生替换字符', parsed.text === text && !parsed.text.includes('\uFFFD'));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
