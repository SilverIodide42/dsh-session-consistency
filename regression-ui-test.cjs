// regression-ui-test.cjs — behavior-level regressions for the client audit fixes.
// Fake React below keeps hook state, runs effects, re-renders on setState, and
// lets tests click the real rendered handlers. No browser or real DSH data.
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const code = fs.readFileSync(path.join(__dirname, 'client.js'), 'utf8');

function createHarness(apiFetch) {
  const hooks = [];
  let idx = 0;
  let renderEffects = [];
  let scheduled = false;
  let rootFn = null;
  let lastTree = null;
  let disposed = false;
  const timers = [];
  function schedule() {
    if (scheduled || disposed) return;
    scheduled = true;
    Promise.resolve().then(() => { scheduled = false; if (!disposed) rerender(); });
  }
  const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Object.is(v, b[i]));
  const react = {
    createElement(t, p, ...c) { return { t, p: p || {}, c: c.flat(Infinity) }; },
    useState(init) {
      const i = idx++;
      if (hooks[i] === undefined) hooks[i] = { kind: 'state', v: typeof init === 'function' ? init() : init };
      const slot = hooks[i];
      return [slot.v, (nv) => {
        const val = typeof nv === 'function' ? nv(slot.v) : nv;
        if (Object.is(val, slot.v)) return;
        slot.v = val; schedule();
      }];
    },
    useCallback(fn, deps) {
      const i = idx++;
      const slot = hooks[i];
      if (slot === undefined || slot.kind !== 'callback' || !sameDeps(slot.deps, deps)) hooks[i] = { kind: 'callback', fn, deps };
      return hooks[i].fn;
    },
    useEffect(fn, deps) {
      const i = idx++;
      renderEffects.push({ i, fn, deps });
    },
  };
  function rerender() {
    if (!rootFn || disposed) return;
    idx = 0; renderEffects = [];
    lastTree = rootFn();
    for (const ef of renderEffects) {
      const slot = hooks[ef.i];
      if (slot && slot.kind === 'effect' && ef.deps && slot.deps && sameDeps(slot.deps, ef.deps)) continue;
      if (slot && typeof slot.cleanup === 'function') { try { slot.cleanup(); } catch { /* ignore */ } }
      const cleanup = ef.fn();
      hooks[ef.i] = { kind: 'effect', deps: ef.deps, cleanup };
    }
  }
  function Button(props) { return { t: 'Button', p: props, c: [] }; }
  const saved = {};
  const sandbox = {
    window: { confirm: () => true, __ModuleLoader__: { load(def) {
      const req = (id) => {
        if (id === 'react') return react;
        if (id === '@deepseek-ai/dsh-client-ui-primitives') return { Button };
        throw new Error('unknown ' + id);
      };
      Object.assign(saved, def.factory(req));
    } } },
    navigator: { language: 'zh-CN' },
    console,
    fetch: apiFetch,
    document: {
      querySelector() { return null; }, getElementById() { return null; },
      addEventListener() {}, removeEventListener() {},
      createElement(tag) { return { tagName: tag, dataset: {}, textContent: '' }; }, head: { appendChild() {} },
    },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'client.js' });
  const flat = (n, d = 0, out = []) => {
    if (n == null || d > 200) return out;
    if (Array.isArray(n)) { for (const x of n) flat(x, d + 1, out); return out; }
    if (typeof n !== 'object') return out;
    out.push(n);
    if (n.c) flat(n.c, d + 1, out);
    return out;
  };
  const text = (n) => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : (n && n.c ? n.c.map(text).join('') : '');
  return {
    saved, sandbox, timers, Button,
    get tree() { return lastTree; },
    nodes: () => flat(lastTree),
    text: () => text(lastTree),
    nodeText: (n) => text(n),
    flatOf: (n) => flat(n),
    buttons(label) {
      return flat(lastTree).filter((n) => n.t === Button && (label === undefined || text(n).includes(label)));
    },
    mount(component, props) { rootFn = () => component(props); rerender(); },
    async flush(rounds = 8) {
      for (let i = 0; i < rounds; i++) { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); }
    },
    dispose() { disposed = true; },
  };
}

function makeApi(routes) {
  const calls = [];
  const fetchMock = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const p = url.split('?')[0].replace('/session-consistency/api/', '');
    let body = null;
    if (init.body) { try { body = JSON.parse(init.body); } catch { body = init.body; } }
    calls.push({ method, path: p, body });
    const fn = routes[p];
    if (!fn) return { status: 404, text: async () => JSON.stringify({ ok: false, error: { message: 'no mock route ' + p } }) };
    const value = await fn(body || {}, method);
    return { status: 200, text: async () => JSON.stringify({ ok: true, value }) };
  };
  return { calls, fetchMock };
}

const emptyPlan = () => ({ targets: [], totals: { sessions: 0, diskBytes: 0, dirCount: 0, cacheCount: 0, indexEntries: 0, breakdown: { archived: 0, tombstone: 0, missing: 0, orphan: 0 } } });
const planOf = (targets) => ({
  targets,
  totals: {
    sessions: targets.length, diskBytes: targets.reduce((n, t) => n + (t.diskSize || 0), 0),
    dirCount: 0, cacheCount: 0, indexEntries: targets.length,
    breakdown: targets.reduce((b, t) => { b[t.status] = (b[t.status] || 0) + 1; return b; }, { archived: 0, tombstone: 0, missing: 0, orphan: 0 }),
  },
});
const mkId = (n) => `session-${String(n).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const mkSession = (n, overrides = {}) => ({
  id: mkId(n), status: 'active', hidden: false, inIndex: true, residual: false, onDisk: true,
  diskSize: 100 + n, inCache: true, mtime: 1000 + n, title: 'T' + String(n).padStart(3, '0'), subagent: null, ...overrides,
});
function summaryOf(sessions) {
  const by = (k) => sessions.filter((s) => s.status === k).length;
  return { total: sessions.length, active: by('active'), archived: by('archived'), archivedResidual: 0, tombstone: by('tombstone'), orphan: by('orphan'), missing: by('missing'), subagent: by('subagent') };
}
const reportOf = (sessions) => ({ dshDir: 'X', indexFile: 'Y', sessions, summary: summaryOf(sessions) });

let pass = 0; let fail = 0;
const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };
const byClass = (h, cls) => h.nodes().filter((n) => n.p && typeof n.p.className === 'string' && n.p.className.split(/\s+/).includes(cls));

(async () => {
  // ===== 1) >200 rows are rendered and select-all selects every shown row =====
  {
    const sessions = Array.from({ length: 250 }, (_, i) => mkSession(i + 1));
    const archiveCalls = [];
    const api = makeApi({
      status: () => reportOf(sessions),
      purge: () => emptyPlan(),
      archive: (body) => { archiveCalls.push(body); return { changed: body.ids.length, results: body.ids.map((id) => ({ id, ok: true })) }; },
      delete: () => ({ deleted: 0 }),
    });
    const h = createHarness(api.fetchMock);
    const confirms = [];
    h.sandbox.window.confirm = (m) => { confirms.push(m); return true; };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const rowCbs = () => h.nodes().filter((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] !== '全选当前筛选结果');
    check('250 行全部渲染（不再截断到 200 行）', rowCbs().length === 250);
    const header = h.nodes().find((n) => n.t === 'input' && n.p && n.p['aria-label'] === '全选当前筛选结果');
    header.p.onChange();
    await h.flush(2);
    check('全选选中全部 250 行且计数一致', rowCbs().filter((n) => n.p.checked).length === 250 && h.text().includes('已选 250'));
    const batchArchive = h.buttons('归档选中')[0];
    check('全选 250 后批量归档可用', !!batchArchive && batchArchive.p.disabled === false);
    batchArchive.p.onClick();
    await h.flush();
    check('250 个会话的批量归档一次提交并成功（不再撞 200 上限）', archiveCalls.length === 1 && archiveCalls[0].ids.length === 250 && confirms.some((m) => /确认归档 250 个会话/.test(m)) && h.text().includes('已归档 250 个会话') && !h.text().includes('too many ids'));
    h.dispose();
  }

  // ===== 2) cross-filter mixed selection: only action-eligible ids are sent =====
  {
    const A = mkSession(301, { title: '活跃甲' });
    const H = mkSession(302, { status: 'archived', hidden: true, title: '归档乙' });
    const T = mkSession(303, { status: 'tombstone', hidden: true, onDisk: false, inCache: false, title: null });
    const SA = mkSession(304, { status: 'subagent', hidden: false, inIndex: false, title: null, subagent: { mode: 'continuable', label: '子代理丙' } });
    const O = mkSession(305, { status: 'orphan', hidden: false, inIndex: false, title: '孤儿丁' });
    const sessions = [A, H, T, SA, O];
    const archiveCalls = [];
    const api = makeApi({
      status: () => reportOf(sessions),
      purge: () => emptyPlan(),
      archive: (body) => { archiveCalls.push(body); return { changed: body.ids.length, results: body.ids.map((id) => ({ id, ok: true })) }; },
      delete: () => ({ deleted: 0 }),
    });
    const h = createHarness(api.fetchMock);
    h.sandbox.window.confirm = () => true;
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const header = () => h.nodes().find((n) => n.t === 'input' && n.p && n.p['aria-label'] === '全选当前筛选结果');
    header().p.onChange();
    await h.flush(2);
    const selText = h.text();
    check('混合状态全选只勾选可选行（活跃/归档/墓碑），子代理与孤儿不可选', /已选 3/.test(selText) && !h.nodes().some((n) => n.t === 'input' && n.p && n.p.checked && ['子代理丙', '孤儿丁'].includes(n.p['aria-label'])));
    const restoreBtn = h.buttons('恢复选中')[0];
    check('含数据完好的归档会话时恢复可用', !!restoreBtn && restoreBtn.p.disabled === false);
    restoreBtn.p.onClick();
    await h.flush();
    check('批量恢复只发送真正的归档会话 H（不含活跃 A/墓碑 T/子代理/孤儿）', archiveCalls.length === 1 && archiveCalls[0].hide === false && JSON.stringify(archiveCalls[0].ids) === JSON.stringify([H.id]));
    const archiveBtn = h.buttons('归档选中')[0];
    check('含活跃会话时归档可用', !!archiveBtn && archiveBtn.p.disabled === false);
    archiveBtn.p.onClick();
    await h.flush();
    check('批量归档只发送有数据的未归档会话 A（不含墓碑/子代理/孤儿/已归档 H）', archiveCalls.length === 2 && archiveCalls[1].hide !== false && JSON.stringify(archiveCalls[1].ids) === JSON.stringify([A.id]));
    h.dispose();
  }

  // ===== 3) selected row turning orphan/unindexed after refresh is pruned =====
  {
    const A = mkSession(311, { title: '会变孤儿' });
    let current = [A];
    const api = makeApi({ status: () => reportOf(current), purge: () => emptyPlan(), archive: () => ({ changed: 0, results: [] }), delete: () => ({ deleted: 0 }) });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const rowCb = () => h.nodes().find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] === '会变孤儿');
    rowCb().p.onChange();
    await h.flush(2);
    check('先选中活跃会话', h.text().includes('已选 1'));
    current = [mkSession(311, { title: '会变孤儿', status: 'orphan', inIndex: false })];
    const refreshBtn = h.buttons('刷新').find((b) => b.c.join('') === '刷新');
    refreshBtn.p.onClick();
    await h.flush();
    check('刷新后变为孤儿/未入索引的已选项被自动移除', !h.text().includes('已选 1') && !rowCb().p.checked && rowCb().p.disabled === true);
    h.dispose();
  }

  // ===== 4) purge apply is bound to preview ids + nothingToDo has no fake backup =====
  {
    const T = mkSession(321, { status: 'tombstone', hidden: true, onDisk: false, inCache: false, title: null });
    let applyResult = 'ok';
    const purgeCalls = [];
    const api = makeApi({
      status: () => reportOf([T]),
      purge: (body) => {
        purgeCalls.push(body);
        if (body.apply === true) {
          if (applyResult === 'nothing') return { purged: 0, nothingToDo: true, skippedPreview: 1 };
          return { purged: 1, diskBytes: 0, backupDir: 'D:/mock/backup/x', backupManifest: 'D:/mock/backup/x/backup.json', syncedWithHost: true };
        }
        return planOf([T]).targets.length ? { dryRun: true, ...planOf([T]) } : emptyPlan();
      },
    });
    const h = createHarness(api.fetchMock);
    const confirms = [];
    h.sandbox.window.confirm = (m) => { confirms.push(m); return true; };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    h.buttons('执行清理')[0].p.onClick();
    await h.flush();
    const applyCall = purgeCalls.find((b) => b.apply === true);
    check('清理 apply 携带预览目标 ids，确认数字来自目标列表', !!applyCall && JSON.stringify(applyCall.ids) === JSON.stringify([T.id]) && confirms.some((m) => /确认清理 1 个/.test(m)));
    check('清理成功提示带真实备份路径', h.text().includes('已清理 1 个残留') && h.text().includes('D:/mock/backup/x'));

    // Second run: target vanished between preview and apply -> nothingToDo, no backup path claim.
    applyResult = 'nothing';
    await h.flush();
    const runAgain = h.buttons('执行清理')[0];
    check('刷新后仍有可执行目标（模拟新残留）', !!runAgain);
    runAgain.p.onClick();
    await h.flush();
    check('nothingToDo 时提示未创建新备份，不显示 backup/ 假路径', h.text().includes('未创建新备份') && !h.text().includes('备份在 backup/'));
    h.dispose();
  }

  // ===== 5) orphan switch: shell stays on plan failure, retry works, opt-in resets after success =====
  {
    const T = mkSession(331, { status: 'tombstone', hidden: true, onDisk: false, inCache: false, title: null });
    const O = mkSession(332, { status: 'orphan', inIndex: false, title: '孤儿' });
    let failPlan = false;
    let rejectPlan = null;
    let gate = null;
    const purgeCalls = [];
    const api = makeApi({
      status: () => reportOf([T, O]),
      purge: async (body) => {
        purgeCalls.push(body);
        if (body.apply === true) return { purged: body.ids.length, diskBytes: 0, backupDir: 'D:/mock/backup/y', backupManifest: 'D:/mock/backup/y/backup.json' };
        if (gate) await gate;
        if (failPlan) throw new Error('plan exploded');
        return { dryRun: true, ...planOf(body.orphans ? [T, O] : [T]) };
      },
    });
    const h = createHarness(api.fetchMock);
    h.sandbox.window.confirm = () => true;
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const sw = () => h.nodes().find((n) => typeof n.t === 'function' && n.t.name === 'Switch');
    check('初始清理卡只含墓碑 T，孤儿开关有可访问名称', h.text().includes('待清理对象 1') && sw() && sw().p['aria-label'] === '连同孤儿一起清理（有数据但不在索引中的会话）');

    // Plan request fails during toggle: card, switch, error and retry must remain.
    failPlan = true;
    gate = new Promise((resolve, reject) => { rejectPlan = reject; });
    sw().p.onChange(true);
    await h.flush(2);
    check('切换后请求在途时清理卡/开关仍在且禁用，执行按钮消失', !!sw() && sw().p.disabled === true && h.text().includes('连同孤儿一起清理') && !h.buttons('执行清理').length);
    rejectPlan(new Error('plan exploded'));
    gate = null;
    await h.flush();
    check('计划加载失败后显示错误与重试，开关恢复可用', h.text().includes('清理计划加载失败：plan exploded') && !!h.buttons('重试获取计划')[0] && sw() && sw().p.disabled === false && sw().p.checked === true);

    failPlan = false;
    h.buttons('重试获取计划')[0].p.onClick();
    await h.flush();
    check('重试成功后显示含孤儿的 2 个目标并含孤儿分类明细', h.text().includes('待清理对象 2') && h.text().includes('孤儿 1') && h.buttons('执行清理').length === 1);
    h.buttons('执行清理')[0].p.onClick();
    await h.flush(12);
    const lastPreview = [...purgeCalls].reverse().find((b) => b.apply !== true);
    check('清理成功后孤儿开关按次复位（后续计划 orphans=false）', sw().p.checked === false && !!lastPreview && lastPreview.orphans === false);
    h.dispose();
  }

  // ===== 6) status succeeds while plan fails: fresh list lands, selection pruned, stale plan dropped =====
  {
    const A = mkSession(341, { title: 'Alpha' });
    const B = mkSession(342, { title: 'Beta' });
    let current = [A, B];
    let failPlan = false;
    let planTargets = [];
    const api = makeApi({
      status: () => reportOf(current),
      purge: () => { if (failPlan) throw new Error('plan down'); return planOf(planTargets); },
      archive: () => ({ changed: 0, results: [] }),
      delete: () => ({ deleted: 0 }),
    });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    planTargets = [mkSession(343, { status: 'tombstone', hidden: true, onDisk: false, inCache: false, title: null })];
    h.buttons('刷新').find((b) => b.c.join('') === '刷新').p.onClick();
    await h.flush();
    check('计划刷新前存在可执行旧计划（夹具建立）', h.buttons('执行清理').length === 1);
    const alphaCb = () => h.nodes().find((n) => n.t === 'input' && n.p && n.p['aria-label'] === 'Alpha');
    alphaCb().p.onChange();
    await h.flush(2);
    failPlan = true;
    current = [B]; // Alpha disappeared externally; plan request will fail
    h.buttons('刷新').find((b) => b.c.join('') === '刷新').p.onClick();
    await h.flush();
    check('status 成功而 plan 失败时，新列表仍生效（Alpha 消失、Beta 在）', h.text().includes('Beta') && !h.text().includes('Alpha'));
    check('已消失会话从选择集裁剪且旧计划不再可执行', !h.text().includes('已选 1') && h.buttons('执行清理').length === 0 && h.text().includes('清理计划加载失败：plan down'));
    h.dispose();
  }

  // ===== 7) initial status failure shows a real error+retry instead of "no sessions" =====
  {
    let failStatus = true;
    const api = makeApi({
      status: () => { if (failStatus) throw new Error('status down'); return reportOf([mkSession(351)]); },
      purge: () => emptyPlan(),
    });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    check('首次加载失败不误显示「无会话」空态，显示错误与重试', h.text().includes('status down') && h.buttons('重试').length === 1 && !h.text().includes('（无会话）'));
    failStatus = false;
    h.buttons('重试')[0].p.onClick();
    await h.flush();
    check('重试后恢复显示会话列表', h.text().includes('T351') && !h.text().includes('status down'));
    h.dispose();
  }

  // ===== 8) delete preview label / nothingToDo message =====
  {
    const H = mkSession(361, { status: 'archived', hidden: true, title: '可删归档' });
    let gate = null;
    let applyMode = 'nothing';
    const api = makeApi({
      status: () => reportOf([H]),
      purge: () => emptyPlan(),
      delete: async (body) => {
        if (body.apply !== true) {
          if (gate) await gate;
          return { dryRun: true, ...planOf([{ id: H.id, status: 'archived', title: H.title, hidden: true, hasLog: true, diskSize: 100 }]) };
        }
        return applyMode === 'nothing' ? { deleted: 0, nothingToDo: true, skipped: [] } : { deleted: 1, diskBytes: 100, backupDir: 'D:/mock/backup/z' };
      },
    });
    const h = createHarness(api.fetchMock);
    h.sandbox.window.confirm = () => true;
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    h.nodes().find((n) => n.t === 'input' && n.p && n.p['aria-label'] === '可删归档').p.onChange();
    await h.flush(2);
    let release;
    gate = new Promise((resolve) => { release = resolve; });
    const delBtn = () => h.buttons('删除选中')[0];
    delBtn().p.onClick();
    await h.flush(2);
    const busyBtn = h.buttons('预览中…')[0];
    check('删除 dry-run 阶段按钮显示「预览中…」而非「删除中…」', !!busyBtn && busyBtn.p.disabled === true && !h.buttons('删除中…').length);
    release(); gate = null;
    await h.flush(12);
    check('删除 nothingToDo 时提示未创建新备份且不显示假 backup/ 路径', h.text().includes('未创建新备份') && !h.text().includes('备份在 backup/'));
    h.dispose();
  }

  // ===== 9) host locale overrides navigator.language =====
  {
    const enT = (k) => ({
      tabSessions: 'Sessions', tabDoctor: 'Doctor', total: 'total', refresh: 'Refresh', purgeTitle: 'Purge residue',
      sessionsTitle: 'Sessions', filterAll: 'all', filterVisible: 'visible', hidden: 'hidden', searchHint: 'Search title or ID (Ctrl+F)',
      sortTime: 'Recent', sortTitle: 'Title', sortSize: 'Size', activeHint: 'Active sessions are never touched', deleteHint: 'Permanent delete backs up first.',
      ariaTab: 'Tabs', ariaSort: 'Sort order', ariaVisibility: 'Visibility filter', ariaStatus: 'Status filter', search: 'Search title or ID…',
      checking: 'Checking…', purgePlanHint: 'Only residue.', status_active: 'active', status_archived: 'archived', status_tombstone: 'tombstone', status_missing: 'stale index', status_orphan: 'orphan', status_subagent: 'subagent',
      purgePreviewShow: 'Show targets', purgePreviewHide: 'Hide targets', runPurge: 'Purge now', purgeTargets: 'purge targets', reclaimed: 'reclaimable',
    })[k] || k;
    const api = makeApi({ status: () => reportOf([mkSession(371, { title: 'Locale Row' })]), purge: () => emptyPlan(), archive: () => ({ changed: 0, results: [] }), delete: () => ({ deleted: 1 }) });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.SessionConsistencyPanel, { t: enT });
    await h.flush();
    check('宿主英文 locale 覆盖 navigator(zh)：界面显示英文标签', h.text().includes('Sessions') && h.text().includes('Purge residue') && h.text().includes('Refresh') && !h.text().includes('待清理对象'));
    check('英文译名恰好等于 key（total/hidden）时也不回退成中文混排', h.text().includes('total') && h.text().includes('hidden') && !h.text().includes('总计') && !h.text().includes('隐藏中'));
    h.dispose();
  }

  // ===== 10) accessibility: switch/search/row labels, mixed header, live banners, localized groups =====
  {
    const A = mkSession(381, { title: 'Alpha A11y' });
    const B = mkSession(382, { title: 'Beta A11y' });
    const O = mkSession(383, { status: 'orphan', inIndex: false, title: '孤儿 A11y' });
    const api = makeApi({ status: () => reportOf([A, B, O]), purge: () => emptyPlan(), archive: () => ({ changed: 0, results: [] }), delete: () => ({ deleted: 0 }) });
    const h = createHarness(api.fetchMock);
    h.sandbox.navigator.clipboard = { writeText: () => Promise.resolve() };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const groups = h.nodes().filter((n) => n.p && n.p.role === 'group').map((n) => n.p['aria-label']);
    check('分组标签本地化（可见性/状态/排序/标签页）', ['可见性筛选', '状态筛选', '排序方式', '标签页'].every((x) => groups.includes(x)));
    const search = h.nodes().find((n) => n.p && n.p.type === 'search');
    check('搜索框带 aria-label', search && search.p['aria-label'] === '搜索标题或 ID…');
    const sw = h.nodes().find((n) => typeof n.t === 'function' && n.t.name === 'Switch');
    check('孤儿开关带 aria-label', sw && sw.p['aria-label'] === '连同孤儿一起清理（有数据但不在索引中的会话）');
    const copyBtn = h.nodes().find((n) => n.t === h.Button && n.p && n.p['aria-label'] === '复制 ID Alpha A11y');
    check('行操作按钮带会话标题的可访问名称', !!copyBtn && h.nodes().some((n) => n.t === h.Button && n.p && n.p['aria-label'] === '归档 Alpha A11y'));
    const alphaCb = h.nodes().find((n) => n.t === 'input' && n.p && n.p['aria-label'] === 'Beta A11y');
    alphaCb.p.onChange();
    await h.flush(2);
    const header = h.nodes().find((n) => n.t === 'input' && n.p && n.p['aria-label'] === '全选当前筛选结果');
    check('部分选择时表头复选框为 mixed/indeterminate', header.p['aria-checked'] === 'mixed' && header.p.checked === false);
    copyBtn.p.onClick();
    await h.flush();
    const okBanner = byClass(h, 'dsm-sm_okBanner')[0];
    check('成功横幅带 role=status', !!okBanner && okBanner.p && okBanner.p.role === 'status');
    h.dispose();
  }

  // ===== 11) sort by title uses displayed subagent label, not hidden id =====
  {
    const S1 = mkSession(391, { status: 'subagent', inIndex: false, onDisk: true, title: null, subagent: { mode: 'continuable', label: 'Zebra' }, mtime: 5000 });
    const S2 = mkSession(392, { status: 'subagent', inIndex: false, onDisk: true, title: null, subagent: { mode: 'continuable', label: 'Alpha' }, mtime: 4000 });
    const api = makeApi({ status: () => reportOf([S1, S2]), purge: () => emptyPlan() });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const sortTitle = h.buttons('标题').find((b) => b.c.join('') === '标题');
    sortTitle.p.onClick();
    await h.flush(2);
    const t = h.text();
    check('子代理按标题排序按可见 label（Alpha 在 Zebra 前）', t.indexOf('Alpha') > 0 && t.indexOf('Alpha') < t.indexOf('Zebra'));
    h.dispose();
  }

  // ===== 12) DoctorTab: neutral empty prompt, accurate error hint, copy failure styling =====
  {
    const report = {
      score: 55, workspace: 'D:/mock', findings: [{ level: 'warn', area: 'docs', message: 'BROKEN-X' }],
      disk: { totalBytes: 2048, totalFiles: 3 }, dupes: { groups: [], groupCount: 0, wastedTotal: 0 },
      docs: { broken: [], brokenCount: 0, refCount: 3 }, backups: { exists: false }, tmp: { bytes: 0, files: 0 },
    };
    const api = makeApi({ doctor: () => report });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    check('有 warn/error finding 且尚未生成时，不误报「全部 healthy」空态', h.text().includes('aiPromptNotGenerated') && !h.text().includes('aiPromptEmpty'));
    h.buttons('aiPromptGen')[0].p.onClick();
    await h.flush(2);
    h.sandbox.navigator.clipboard = { writeText: () => Promise.reject(new Error('denied')) };
    h.buttons('aiPromptCopy')[0].p.onClick();
    await h.flush();
    const errBanner = byClass(h, 'dsm-sm_errorBanner').find((n) => h.nodeText(n).includes('aiPromptCopyFail'));
    const okBanner = byClass(h, 'dsm-sm_okBanner').find((n) => h.nodeText(n).includes('aiPromptCopyFail'));
    check('剪贴板拒绝时复制失败使用错误横幅样式（非成功样式）', !!errBanner && !okBanner);
    h.dispose();
  }
  {
    const clean = { score: 100, workspace: 'D:/mock', findings: [], disk: { totalBytes: 1, totalFiles: 1 }, dupes: { groups: [], groupCount: 0, wastedTotal: 0 }, docs: { broken: [], brokenCount: 0, refCount: 0 }, backups: { exists: false }, tmp: { bytes: 0, files: 0 } };
    const api = makeApi({ doctor: () => clean });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    check('确实没有 finding 的报告仍显示 aiPromptEmpty', h.text().includes('aiPromptEmpty'));
    h.dispose();
  }
  {
    const api = makeApi({ doctor: () => { throw new Error('network down'); } });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    check('网络错误不误附「需要 workspace-doctor/lib」诊断', h.text().includes('network down') && !h.text().includes('doctorUnavailable'));
    h.dispose();
  }
  {
    const api = makeApi({ doctor: () => { throw new Error('workspace-doctor libs not found under D:/ws\\tools\\workspace-doctor\\lib'); } });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    check('真正缺 workspace-doctor lib 时仍显示对应安装提示', h.text().includes('doctorUnavailable'));
    h.dispose();
  }

  // ===== 13) repeated identical success message restarts the 4.5s timer =====
  {
    const A = mkSession(401, { title: '倒计时行' });
    const api = makeApi({ status: () => reportOf([A]), purge: () => emptyPlan(), archive: () => ({ changed: 0, results: [] }) });
    const h = createHarness(api.fetchMock);
    h.sandbox.navigator.clipboard = { writeText: () => Promise.resolve() };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const copyBtn = () => h.nodes().find((n) => n.t === h.Button && n.p && n.p['aria-label'] === '复制 ID 倒计时行');
    copyBtn().p.onClick();
    await h.flush(2);
    const afterFirst = h.timers.filter((x) => x.ms === 4500).length;
    copyBtn().p.onClick();
    await h.flush(2);
    const afterSecond = h.timers.filter((x) => x.ms === 4500).length;
    check('连续两次相同成功提示都会重置 4.5s 自动消失定时器', afterFirst === 1 && afterSecond === 2);
    h.dispose();
  }

  // ===== 14) narrow layout CSS regression =====
  // ===== 13c) a later purge batch failing reports the already-purged count and backup =====
  {
    const targets = Array.from({ length: 1200 }, (_, i) => mkSession(8000 + i, { status: 'tombstone', hidden: true, onDisk: false, inCache: false, title: null }));
    let applies = 0;
    const api = makeApi({
      status: () => reportOf([]),
      purge: (body) => {
        if (body.apply === true) {
          applies += 1;
          if (applies === 2) throw new Error('second batch down');
          return { purged: body.ids.length, diskBytes: 1000, backupDir: 'D:/mock/backup/partial-1', backupManifest: 'D:/mock/backup/partial-1/backup.json' };
        }
        return { dryRun: true, ...planOf(targets) };
      },
    });
    const h = createHarness(api.fetchMock);
    h.sandbox.window.confirm = () => true;
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    h.buttons('执行清理')[0].p.onClick();
    await h.flush(20);
    check('后续批次失败时如实报告已清理 1000 个并给出已完成批次的备份', applies === 2 && h.text().includes('已清理 1000 个残留，但后续批次失败：second batch down') && h.text().includes('partial-1') && h.buttons('执行清理').length === 1);
    h.dispose();
  }

  // ===== 14) narrow layout CSS regression =====
  // ===== 13b) huge purge plan is split into body-safe batches without losing preview binding =====
  {
    const targets = Array.from({ length: 2300 }, (_, i) => mkSession(5000 + i, { status: 'tombstone', hidden: true, onDisk: false, inCache: false, title: null }));
    const applyCalls = [];
    const api = makeApi({
      status: () => reportOf([]),
      purge: (body) => {
        if (body.apply === true) {
          applyCalls.push(body);
          return { purged: body.ids.length, diskBytes: body.ids.length, backupDir: 'D:/mock/backup/batch-' + applyCalls.length, backupManifest: 'D:/mock/backup/batch-' + applyCalls.length + '/backup.json' };
        }
        return { dryRun: true, ...planOf(targets) };
      },
    });
    const h = createHarness(api.fetchMock);
    const confirms = [];
    h.sandbox.window.confirm = (m) => { confirms.push(m); return true; };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const runBtn = h.buttons('执行清理')[0];
    check('2300 个清理目标可预览/执行', !!runBtn && runBtn.p.disabled === false);
    runBtn.p.onClick();
    await h.flush(20);
    check('清理按 1000/1000/300 分 3 批提交，单批不超过 1000 个 ID', applyCalls.length === 3 && applyCalls.map((b) => b.ids.length).join(',') === '1000,1000,300' && applyCalls.every((b) => b.ids.every((x) => targets.some((t) => t.id === x))));
    check('确认框仍只确认一次总目标数 2300', confirms.filter((m) => /确认清理 2300 个残留对象/.test(m)).length === 1);
    check('多批清理汇总提示 2300 个、分 3 批备份并显示首份路径', h.text().includes('已清理 2300 个残留') && h.text().includes('分 3 批备份') && h.text().includes('D:/mock/backup/batch-1') && !h.text().includes('request body too large'));
    h.dispose();
  }

  // ===== 14) narrow layout CSS regression =====
  check('窄屏行可换行、标题有最小伸缩基准、列表不产生横向滚动', /\.dsm-sm_row\{[^}]*flex-wrap:wrap/.test(code) && /\.dsm-sm_rowMain\{[^}]*flex:1 1 180px/.test(code) && /\.dsm-sm_listTight\{[^}]*overflow-x:hidden/.test(code));

  // ===== 15) timeout errors speak the active UI language =====
  {
    const abort = () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; };
    const api = makeApi({ status: abort, purge: () => emptyPlan() });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    check('读请求超时显示中文超时说明（不再裸露英文）', h.text().includes('请求超时（30 秒）') && !h.text().includes('request timed out after'));
    h.dispose();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
