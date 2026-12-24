// workspace-v3-deep-test.cjs — deeper DSH workspace v3 boundary/regression tests.
// Fixtures live in os.tmpdir(); the real DSH data directory is never touched.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createMockHost } = require('./test-host.cjs');

let pass = 0; let fail = 0;
const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function wsRecord(title, envId, sessionIds = []) {
  return {
    title,
    ...(envId === undefined ? {} : { defaultEnvironmentId: envId }),
    sessionIds,
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
  };
}

function envRecord(resources) {
  return {
    resources,
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
  };
}

function rawV3({ defaultWorkspaceId, workspaceIds, workspaces, environments, archived = [] }) {
  return {
    unit: { name: 'workspace', version: 3 },
    global: {
      initialized: true,
      defaultWorkspaceId,
      workspaceIds,
      archivedSessionIds: archived,
      pinnedSessionIds: [],
    },
    tables: { workspaces, environments },
  };
}

(async () => {
  const mod = await import('./index.js');
  const I = mod.__internals;
  const previousDshHome = process.env.DSH_HOME;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-wsv3-deep-'));
  try {
    const d1 = path.join(root, 'ws-1');
    const d2 = path.join(root, 'ws-2');
    fs.mkdirSync(d1, { recursive: true });
    fs.mkdirSync(d2, { recursive: true });
    const realD1 = fs.realpathSync.native(d1);
    const realD2 = fs.realpathSync.native(d2);
    const notADir = path.join(root, 'not-a-dir.txt');
    fs.writeFileSync(notADir, 'not a dir\n', 'utf8');
    const realNotADir = fs.realpathSync.native(notADir);
    const missing = path.join(root, 'does-not-exist');

    // ---------- pure record/resource helpers ----------
    const envTable = {
      e1: envRecord([
        { kind: 'dir', path: 'C:\\first' },
        { kind: 'dir', path: 'C:\\second' },
      ]),
    };
    check('workspaceDirectory：v3 取 defaultEnvironmentId 对应环境的首个 dir 资源',
      I.workspaceDirectory({ tables: { environments: envTable } },
        { defaultEnvironmentId: 'e1', path: 'C:\\legacy' }) === 'C:\\first');
    check('workspaceDirectory：环境缺失时回退 v2 path',
      I.workspaceDirectory({ tables: { environments: {} } },
        { defaultEnvironmentId: 'missing-env', path: 'C:\\legacy' }) === 'C:\\legacy');
    const badFirst = {
      tables: {
        environments: {
          e1: envRecord([
            { kind: 'file', path: 'C:\\wrong-kind' },
            { kind: 'dir', path: 'C:\\second' },
          ]),
          e2: envRecord([{ kind: 'dir', path: '   ' }]),
          e3: envRecord([{ kind: 'dir', path: 'C:\\second' }]),
        },
      },
    };
    check('workspaceDirectory：非 dir 资源不被接受且不会取第二资源',
      I.workspaceDirectory(badFirst, { defaultEnvironmentId: 'e1' }) === null
      && I.workspaceDirectory(badFirst, { defaultEnvironmentId: 'e1', path: 'C:\\legacy' }) === 'C:\\legacy');
    check('workspaceDirectory：空/纯空白 path 不接受',
      I.workspaceDirectory(badFirst, { defaultEnvironmentId: 'e2' }) === null
      && I.workspaceDirectory({ tables: { environments: { e1: { resources: null } } } },
        { defaultEnvironmentId: 'e1' }) === null);
    check('workspaceDirectory：v3 有效环境优先于遗留 path',
      I.workspaceDirectory(badFirst, { defaultEnvironmentId: 'e3', path: 'C:\\legacy' }) === 'C:\\second');
    const qualified = process.platform === 'win32'
      ? I.fullyQualifiedWorkspacePath('C:\\foo')
        && !I.fullyQualifiedWorkspacePath('\\foo')
        && !I.fullyQualifiedWorkspacePath('/foo')
      : I.fullyQualifiedWorkspacePath('/foo') && !I.fullyQualifiedWorkspacePath('\\foo');
    check('fullyQualifiedWorkspacePath：Windows 根相对路径被拒绝，盘符绝对路径接受',
      qualified && !I.fullyQualifiedWorkspacePath('foo') && !I.fullyQualifiedWorkspacePath(''));

    const ordered = I.orderedWorkspaceRecords({
      global: { defaultWorkspaceId: 'ws-b', workspaceIds: ['ws-a', 'ws-b', 'ws-a', 'ws-missing'] },
      tables: { workspaces: { 'ws-c': { title: 'C' }, 'ws-b': { title: 'B' }, 'ws-a': { title: 'A' } } },
    }).map((w) => w.title);
    check('orderedWorkspaceRecords：默认 → workspaceIds → 其余表键，去重且跳过悬空 id',
      sameJson(ordered, ['B', 'A', 'C']));
    check('orderedWorkspaceRecords：原型名/非对象表不会被当作工作区',
      I.orderedWorkspaceRecords({
        global: { defaultWorkspaceId: '__proto__', workspaceIds: ['constructor', 'toString'] },
        tables: { workspaces: {} },
      }).length === 0
      && I.orderedWorkspaceRecords({ tables: { workspaces: [] } }).length === 0
      && I.orderedWorkspaceRecords({ tables: { workspaces: null } }).length === 0);

    // ---------- resolveWorkspaceRoot / resolveBackupDir against real filesystem ----------
    function makeDsh(name, raw) {
      const dsh = path.join(root, name);
      fs.mkdirSync(path.join(dsh, 'storages'), { recursive: true });
      const indexFile = path.join(dsh, 'storages', 'workspace.json');
      if (raw !== undefined) {
        fs.writeFileSync(indexFile, typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2) + '\n', 'utf8');
      }
      return { dsh, indexFile };
    }

    const priorityRaw = rawV3({
      defaultWorkspaceId: 'ws-default',
      workspaceIds: ['ws-other', 'ws-default'],
      // Object key order also puts ws-other first: defaultWorkspaceId must win.
      workspaces: {
        'ws-other': wsRecord('Other', 'env-other'),
        'ws-default': wsRecord('Default', 'env-default'),
      },
      environments: { 'env-other': envRecord([{ kind: 'dir', path: realD2 }]), 'env-default': envRecord([{ kind: 'dir', path: realD1 }]) },
    });
    const priority = makeDsh('priority', priorityRaw);
    check('resolveWorkspaceRoot：默认工作区优先于对象键顺序和展示顺序',
      I.resolveWorkspaceRoot(priority.dsh) === realD1);
    const priorityBackup = I.resolveBackupDir(priority.dsh, priority.indexFile);
    check('resolveBackupDir：默认工作区环境目录优先',
      path.dirname(priorityBackup) === path.join(realD1, 'backup')
      && path.basename(priorityBackup).startsWith('archived-sessions-'));

    const relativeFixture = makeDsh('relative', rawV3({
      defaultWorkspaceId: 'ws-default',
      workspaceIds: ['ws-default', 'ws-other'],
      workspaces: {
        'ws-default': wsRecord('Relative', 'env-default'),
        'ws-other': wsRecord('Other', 'env-other'),
      },
      // Relative to the temporary cwd used below; it exists there, yet a
      // workspace main directory must be absolute.
      environments: { 'env-default': envRecord([{ kind: 'dir', path: 'ws-1' }]), 'env-other': envRecord([{ kind: 'dir', path: realD2 }]) },
    }));
    const previousCwd = process.cwd();
    let relativeRoot;
    let relativeBackup;
    try {
      process.chdir(root);
      relativeRoot = I.resolveWorkspaceRoot(relativeFixture.dsh);
      relativeBackup = I.resolveBackupDir(relativeFixture.dsh, relativeFixture.indexFile);
    } finally {
      process.chdir(previousCwd);
    }
    check('resolveWorkspaceRoot：相对路径即使存在也被跳过，回退下一个工作区',
      relativeRoot === realD2);
    check('resolveBackupDir：相对路径工作区被跳过，回退下一个工作区',
      path.dirname(relativeBackup) === path.join(realD2, 'backup'));

    const fileFixture = makeDsh('file-path', rawV3({
      defaultWorkspaceId: 'ws-default',
      workspaceIds: ['ws-default', 'ws-other'],
      workspaces: {
        'ws-default': wsRecord('File', 'env-default'),
        'ws-other': wsRecord('Other', 'env-other'),
      },
      environments: { 'env-default': envRecord([{ kind: 'dir', path: realNotADir }]), 'env-other': envRecord([{ kind: 'dir', path: realD2 }]) },
    }));
    check('resolveWorkspaceRoot：指向普通文件的路径不被当作目录，回退下一个工作区',
      I.resolveWorkspaceRoot(fileFixture.dsh) === realD2);
    check('resolveBackupDir：普通文件路径被跳过，回退下一个工作区',
      path.dirname(I.resolveBackupDir(fileFixture.dsh, fileFixture.indexFile)) === path.join(realD2, 'backup'));

    const secondOnlyFixture = makeDsh('second-resource', rawV3({
      defaultWorkspaceId: 'ws-default',
      workspaceIds: ['ws-default'],
      workspaces: { 'ws-default': wsRecord('Second only', 'env-default') },
      environments: {
        'env-default': envRecord([
          { kind: 'dir', path: missing },
          { kind: 'dir', path: realD1 },
        ]),
      },
    }));
    check('resolveWorkspaceRoot：主目录失效时不误用同环境的第二资源',
      I.resolveWorkspaceRoot(secondOnlyFixture.dsh) === null);
    check('resolveBackupDir：无可用工作区主目录时回退 DSH_HOME/backup',
      path.dirname(I.resolveBackupDir(secondOnlyFixture.dsh, secondOnlyFixture.indexFile)) === path.join(secondOnlyFixture.dsh, 'backup'));

    const legacyFixture = makeDsh('legacy-v2', {
      global: { defaultWorkspaceId: 'ws-legacy', workspaceIds: ['ws-legacy'], archivedSessionIds: [], pinnedSessionIds: [] },
      tables: { workspaces: { 'ws-legacy': { path: realD1, title: 'Legacy', sessionIds: [] } } },
    });
    check('resolveWorkspaceRoot：v2 record.path 回退仍有效', I.resolveWorkspaceRoot(legacyFixture.dsh) === realD1);
    check('resolveBackupDir：v2 record.path 回退仍有效',
      path.dirname(I.resolveBackupDir(legacyFixture.dsh, legacyFixture.indexFile)) === path.join(realD1, 'backup'));

    const corrupt = makeDsh('corrupt', '{ not json');
    check('resolveWorkspaceRoot：损坏索引返回 null 而不是抛错', I.resolveWorkspaceRoot(corrupt.dsh) === null);
    check('resolveBackupDir：损坏索引回退 DSH_HOME/backup',
      path.dirname(I.resolveBackupDir(corrupt.dsh, corrupt.indexFile)) === path.join(corrupt.dsh, 'backup'));
    const missingIndex = makeDsh('missing-index');
    check('resolveWorkspaceRoot：索引缺失返回 null', I.resolveWorkspaceRoot(missingIndex.dsh) === null);
    check('resolveBackupDir：索引缺失回退 DSH_HOME/backup',
      path.dirname(I.resolveBackupDir(missingIndex.dsh, missingIndex.indexFile)) === path.join(missingIndex.dsh, 'backup'));

    // ---------- v3 pending-delete startup path + backup restore round-trip ----------
    const pendingRoot = path.join(root, 'pending-dsh');
    const pendingWs = path.join(root, 'pending-ws');
    fs.mkdirSync(pendingWs, { recursive: true });
    const realPendingWs = fs.realpathSync.native(pendingWs);
    const ID_PENDING = 'session-aaaa5555-0000-4000-8000-000000000021';
    const pendingRaw = rawV3({
      defaultWorkspaceId: 'ws-default',
      workspaceIds: ['ws-other', 'ws-default'],
      workspaces: {
        'ws-other': wsRecord('Other', 'env-other'),
        'ws-default': wsRecord('Default', 'env-default', [ID_PENDING]),
      },
      environments: {
        'env-other': envRecord([{ kind: 'dir', path: realD2 }]),
        'env-default': envRecord([{ kind: 'dir', path: realPendingWs }]),
      },
      archived: [ID_PENDING],
    });
    const pendingIndex = path.join(pendingRoot, 'storages', 'workspace.json');
    fs.mkdirSync(path.dirname(pendingIndex), { recursive: true });
    fs.writeFileSync(pendingIndex, JSON.stringify(pendingRaw, null, 2) + '\n', 'utf8');
    const pendingOriginalBytes = fs.readFileSync(pendingIndex, 'utf8');
    const pendingSessionDir = path.join(pendingRoot, 'sessions', 'ws-key', ID_PENDING);
    fs.mkdirSync(pendingSessionDir, { recursive: true });
    fs.writeFileSync(path.join(pendingSessionDir, 'session.v4.jsonl.zstd'), Buffer.alloc(256, 7));
    const pendingCacheDir = path.join(pendingRoot, 'storages', 'session_projcache', 'sessions');
    fs.mkdirSync(pendingCacheDir, { recursive: true });
    fs.writeFileSync(path.join(pendingCacheDir, ID_PENDING + '.json'), JSON.stringify({
      version: 7,
      record: { identity: { formatVersion: 4, createdAt: Date.now() }, rows: { title: { ver: 1, seq: 1, val: '待删归档' } } },
    }));
    const pendingQueue = path.join(pendingRoot, 'storages', 'session-consistency-pending-delete.json');
    fs.writeFileSync(pendingQueue, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), ids: [ID_PENDING] }), 'utf8');

    const host = createMockHost(pendingRoot);
    process.env.DSH_HOME = pendingRoot;
    const ctx = host.attach({
      logger: { info() {}, warn() {} },
      effect(fn) { fn(); return () => {}; },
      webServer: { register() { return () => {}; } },
      emit() {},
    });
    const pendingResult = await I.processPendingDeletes(ctx);
    check('v3 启动延迟删除：cold 归档目标被删除且队列清空',
      pendingResult.deleted === 1 && pendingResult.remaining === 0 && pendingResult.keptLive === 0
      && !fs.existsSync(pendingQueue));
    const pendingAfter = JSON.parse(fs.readFileSync(pendingIndex, 'utf8'));
    check('v3 启动延迟删除：三处存储与 v3 索引同步清理',
      !fs.existsSync(pendingSessionDir)
      && !fs.existsSync(path.join(pendingCacheDir, ID_PENDING + '.json'))
      && pendingAfter.unit?.version === 3
      && !pendingAfter.global.archivedSessionIds.includes(ID_PENDING)
      && !pendingAfter.tables.workspaces['ws-default'].sessionIds.includes(ID_PENDING)
      && sameJson(pendingAfter.tables.environments, pendingRaw.tables.environments));

    const backupRoot = path.join(realPendingWs, 'backup');
    const backupNames = fs.existsSync(backupRoot)
      ? fs.readdirSync(backupRoot).filter((n) => n.startsWith('archived-sessions-'))
      : [];
    const backupDir = backupNames.length === 1 ? path.join(backupRoot, backupNames[0]) : null;
    check('v3 启动延迟删除：备份落在环境主目录的 backup/ 且保留原始索引',
      !!backupDir
      && fs.readFileSync(path.join(backupDir, 'workspace.json.before'), 'utf8') === pendingOriginalBytes);
    check('v3 启动延迟删除：备份同时含日志与 projcache 副本',
      !!backupDir
      && fs.existsSync(path.join(backupDir, 'sessions', ID_PENDING, 'session.v4.jsonl.zstd'))
      && fs.existsSync(path.join(backupDir, 'projcache', ID_PENDING + '.json')));
    const pendingManifest = backupDir && fs.existsSync(path.join(backupDir, 'backup.json'))
      ? JSON.parse(fs.readFileSync(path.join(backupDir, 'backup.json'), 'utf8'))
      : null;
    check('v3 启动延迟删除：backup.json 清单记录目标、日志与缓存',
      pendingManifest?.kind === 'delete'
      && pendingManifest.targets?.some((t) => t.id === ID_PENDING && t.hasLog === true
        && t.cacheFile === ID_PENDING + '.json'));

    // Rebuild a fresh DSH tree solely from the backup and verify the original
    // archived session is visible again (not merely that files exist).
    const restoreRoot = path.join(root, 'restore-dsh');
    fs.mkdirSync(path.join(restoreRoot, 'storages', 'session_projcache', 'sessions'), { recursive: true });
    fs.mkdirSync(path.join(restoreRoot, 'sessions', 'ws-key'), { recursive: true });
    if (backupDir) {
      fs.copyFileSync(path.join(backupDir, 'workspace.json.before'), path.join(restoreRoot, 'storages', 'workspace.json'));
      fs.cpSync(path.join(backupDir, 'sessions', ID_PENDING), path.join(restoreRoot, 'sessions', 'ws-key', ID_PENDING), { recursive: true });
      fs.copyFileSync(path.join(backupDir, 'projcache', ID_PENDING + '.json'),
        path.join(restoreRoot, 'storages', 'session_projcache', 'sessions', ID_PENDING + '.json'));
    }
    const restoredBytes = fs.existsSync(path.join(restoreRoot, 'storages', 'workspace.json'))
      ? fs.readFileSync(path.join(restoreRoot, 'storages', 'workspace.json'), 'utf8')
      : null;
    const restoredReport = backupDir ? I.buildReport(restoreRoot) : { error: 'no backup' };
    const restoredRow = restoredReport.sessions?.find((s) => s.id === ID_PENDING);
    check('v3 备份可恢复原始 workspace.json 与归档会话',
      restoredBytes === pendingOriginalBytes
      && restoredReport.summary?.archived === 1
      && restoredRow?.status === 'archived' && restoredRow?.hidden === true
      && restoredRow?.onDisk === true && restoredRow?.inCache === true
      && sameJson(restoredRow?.workspaceTitles, ['Default']));

    // Exercise the real apply() startup wiring (pendingDeleteHostReady + the
    // asynchronous drain), not just the exported drain function.
    const startupRoot = path.join(root, 'startup-dsh');
    const startupWs = path.join(root, 'startup-ws');
    fs.mkdirSync(startupWs, { recursive: true });
    const realStartupWs = fs.realpathSync.native(startupWs);
    const ID_STARTUP = 'session-bbbb6666-0000-4000-8000-000000000022';
    const startupRaw = rawV3({
      defaultWorkspaceId: 'ws-default',
      workspaceIds: ['ws-default'],
      workspaces: { 'ws-default': wsRecord('Default', 'env-default', [ID_STARTUP]) },
      environments: { 'env-default': envRecord([{ kind: 'dir', path: realStartupWs }]) },
      archived: [ID_STARTUP],
    });
    const startupIndex = path.join(startupRoot, 'storages', 'workspace.json');
    fs.mkdirSync(path.dirname(startupIndex), { recursive: true });
    fs.writeFileSync(startupIndex, JSON.stringify(startupRaw, null, 2) + '\n', 'utf8');
    const startupOriginalBytes = fs.readFileSync(startupIndex, 'utf8');
    const startupSessionDir = path.join(startupRoot, 'sessions', 'ws-key', ID_STARTUP);
    fs.mkdirSync(startupSessionDir, { recursive: true });
    fs.writeFileSync(path.join(startupSessionDir, 'session.v4.jsonl.zstd'), Buffer.alloc(128, 7));
    const startupCacheDir = path.join(startupRoot, 'storages', 'session_projcache', 'sessions');
    fs.mkdirSync(startupCacheDir, { recursive: true });
    fs.writeFileSync(path.join(startupCacheDir, ID_STARTUP + '.json'), JSON.stringify({
      version: 7,
      record: { identity: { formatVersion: 4, createdAt: Date.now() }, rows: { title: { ver: 1, seq: 1, val: '启动自动删除' } } },
    }));
    const startupQueue = path.join(startupRoot, 'storages', 'session-consistency-pending-delete.json');
    fs.writeFileSync(startupQueue, JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), ids: [ID_STARTUP] }), 'utf8');
    const startupHost = createMockHost(startupRoot);
    process.env.DSH_HOME = startupRoot;
    const startupCtx = startupHost.attach({
      logger: { info() {}, warn() {} },
      effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {}; },
      webServer: { register() { return () => {}; } },
      emit() {},
    });
    mod.apply(startupCtx);
    const deadline = Date.now() + 3000;
    while (fs.existsSync(startupSessionDir) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const startupBackupRoot = path.join(realStartupWs, 'backup');
    const startupBackups = fs.existsSync(startupBackupRoot)
      ? fs.readdirSync(startupBackupRoot).filter((n) => n.startsWith('archived-sessions-'))
      : [];
    check('v3 apply() 冷启动自动执行延迟删除并清空队列',
      !fs.existsSync(startupSessionDir) && !fs.existsSync(startupQueue)
      && !fs.existsSync(path.join(startupCacheDir, ID_STARTUP + '.json')));
    check('v3 apply() 启动删除备份落在环境主目录并保留原始 v3 索引',
      startupBackups.length === 1
      && fs.readFileSync(path.join(startupBackupRoot, startupBackups[0], 'workspace.json.before'), 'utf8') === startupOriginalBytes
      && JSON.parse(fs.readFileSync(startupIndex, 'utf8')).unit?.version === 3);
  } finally {
    if (previousDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousDshHome;
    try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
