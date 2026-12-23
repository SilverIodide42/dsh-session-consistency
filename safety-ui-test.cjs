// safety-ui-test.cjs — behavior-level regression tests for the 0.1.4 UI safety fixes.
// Fake React below actually keeps hook state, runs effects with dependency checks,
// re-renders on setState, and lets tests click the real handlers in the rendered tree.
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
  let renderError = null;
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
    if (!rootFn) return;
    idx = 0; renderEffects = [];
    try { lastTree = rootFn(); } catch (e) { renderError = e; throw e; }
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
    navigator: { language: 'zh-CN' }, console,
    fetch: apiFetch,
    document: { querySelector() { return null; }, getElementById() { return null; }, addEventListener() {}, removeEventListener() {}, createElement(tag) { return { tagName: tag, dataset: {}, textContent: '' }; }, head: { appendChild() {} } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {},
  };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'client.js' });
  const flat = (n, d = 0, out = []) => {
    if (n == null || d > 160) return out;
    if (Array.isArray(n)) { for (const x of n) flat(x, d + 1, out); return out; }
    if (typeof n !== 'object') return out;
    out.push(n);
    if (n.c) flat(n.c, d + 1, out);
    return out;
  };
  const text = (n) => typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join('') : (n && n.c ? n.c.map(text).join('') : '');
  return {
    saved, sandbox, Button, timers,
    get tree() { return lastTree; },
    get error() { return renderError; },
    nodes: () => flat(lastTree),
    text: () => text(lastTree),
    nodeText: (n) => text(n),
    flatOf: (n) => flat(n),
    buttons(label) { return flat(lastTree).filter((n) => n.t === Button && (label === undefined || text(n).includes(label))); },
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
    const out = value && value.__raw ? value.__raw : { ok: true, value };
    return { status: 200, text: async () => JSON.stringify(out) };
  };
  return { calls, fetchMock };
}

const ids = {
  T: 'session-11110000-0000-4000-8000-000000000001',
  O: 'session-22220000-0000-4000-8000-000000000002',
  A: 'session-33330000-0000-4000-8000-000000000003',
  SA: 'session-44440000-0000-4000-8000-000000000004',
  B: 'session-55550000-0000-4000-8000-000000000005',
};

let pass = 0, fail = 0;
const check = (name, cond) => { console.log((cond ? '✔' : '✖') + ' ' + name); cond ? pass++ : fail++; };

(async () => {
  // ===== Scenario 1: subagent display + orphan plan stays in sync after silent refresh =====
  {
    const sessionState = [
      { id: ids.T, status: 'tombstone', hidden: true, title: null, onDisk: false, diskSize: null, inCache: false, residual: true, mtime: 10 },
      { id: ids.O, status: 'orphan', hidden: false, title: '真正的孤儿', onDisk: true, diskSize: 300, inCache: true, residual: false, mtime: 20 },
      { id: ids.A, status: 'active', hidden: false, title: '活跃甲', onDisk: true, diskSize: 500, inCache: true, residual: false, mtime: 30 },
      { id: ids.SA, status: 'subagent', hidden: false, title: null, subagent: { mode: 'continuable', label: 'Research textbook answer key' }, onDisk: true, diskSize: 400, inCache: true, residual: false, mtime: 40 },
    ];
    const summarize = () => {
      const by = (k) => sessionState.filter((s) => s.status === k).length;
      return { total: sessionState.length, active: by('active'), archived: by('archived'), archivedResidual: 0, tombstone: by('tombstone'), orphan: by('orphan'), subagent: by('subagent'), missing: 0 };
    };
    const plan = (orphans) => {
      const targets = sessionState.filter((s) => s.residual || (orphans && s.status === 'orphan')).map((s) => ({
        id: s.id, status: s.status, title: s.title, hasLog: s.onDisk === true, diskSize: s.diskSize, cacheFile: s.status === 'orphan' ? 'cache/' + s.id + '.json' : null,
      }));
      const count = (k) => targets.filter((t) => t.status === k).length;
      return { dshDir: 'X', indexFile: 'Y', targets, totals: { sessions: targets.length, diskBytes: targets.reduce((n, t) => n + (t.diskSize || 0), 0), dirCount: 0, cacheCount: 0, indexEntries: targets.length, breakdown: { archived: count('archived'), tombstone: count('tombstone'), missing: count('missing'), orphan: count('orphan') } } };
    };
    let appliedOrphans = null;
    const api = makeApi({
      status: () => ({ dshDir: 'X', indexFile: 'Y', sessions: sessionState.map((s) => ({ ...s })), summary: summarize() }),
      purge: (body) => {
        if (body.apply === true) {
          appliedOrphans = body.orphans === true;
          const targets = plan(appliedOrphans).targets;
          for (const t of targets) { const i = sessionState.findIndex((s) => s.id === t.id); if (i >= 0) sessionState.splice(i, 1); }
          return { purged: targets.length, diskBytes: targets.reduce((n, t) => n + (t.diskSize || 0), 0), backupDir: 'backup/mock', backupManifest: 'backup/mock/backup.json', syncedWithHost: true };
        }
        return plan(body.orphans === true);
      },
      archive: (body) => {
        if (body.hide === false) return { changed: 0, results: [] };
        const results = (body.ids || []).map((id) => {
          const s = sessionState.find((x) => x.id === id);
          if (!s) return { id, ok: false, error: 'missing' };
          s.hidden = true; s.status = 'archived'; return { id, ok: true };
        });
        return { changed: results.filter((r) => r.ok).length, results };
      },
      delete: () => ({ deleted: 0 }),
      doctor: () => ({ score: 100, findings: [], disk: { totalBytes: 1, totalFiles: 1 }, dupes: { groups: [], groupCount: 0, wastedTotal: 0 }, docs: { broken: [], brokenCount: 0, refCount: 0 }, backups: { exists: false }, tmp: { bytes: 0, files: 0 }, workspace: 'X' }),
    });
    const h = createHarness(api.fetchMock);
    const purgeConfirms = [];
    h.sandbox.window.confirm = (msg) => { purgeConfirms.push(msg); return true; };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    let t = h.text();
    check('子代理作为独立状态徽章 / 统计 / 筛选项显示', t.includes('子代理') && h.nodes().some((n) => n.t === h.Button && n.c.join('') === '子代理 (1)'));
    check('子代理行用其 label 作可读标题', t.includes('Research textbook answer key'));
    check('界面解释子代理不是残留、清理不会触碰', t.includes('另有 1 个子代理会话') && t.includes('任何清理都不会触碰'));
    check('真孤儿仍是孤儿并提示可显式纳入（1 个，不是 2 个）', t.includes('另有 1 个孤儿会话'));
    const saRow = h.nodes().find((n) => n.t === 'div' && n.p && n.p.className === 'dsm-sm_row' && h.nodeText(n).includes('Research textbook answer key'));
    const saNodes = saRow ? h.flatOf(saRow) : [];
    const saCb = saNodes.find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox');
    const saArchive = saNodes.find((n) => n.t === h.Button && Array.isArray(n.c) && n.c.length === 1 && n.c[0] === '归档');
    check('子代理行在列表中只读（不可勾选、不可归档）', !!saCb && saCb.p.disabled === true && !!saArchive && saArchive.p.disabled === true);
    const orRow = h.nodes().find((n) => n.t === 'div' && n.p && n.p.className === 'dsm-sm_row' && h.nodeText(n).includes('真正的孤儿'));
    const orNodes = orRow ? h.flatOf(orRow) : [];
    const orCb = orNodes.find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox');
    check('未入索引的真孤儿也不能用归档/删除列表操作（只走清理开关）', !!orCb && orCb.p.disabled === true);
    const initialPurge = api.calls.filter((c) => c.path === 'purge');
    check('首次计划请求使用当前开关（orphans=false）', initialPurge.length === 1 && initialPurge[0].body.orphans === false);
    check('初始清理计划只有 1 个墓碑', t.includes('待清理对象 1'));

    // Toggle "include orphans": old plan must disappear until the matching plan arrives.
    let sw = h.nodes().find((n) => typeof n.t === 'function' && n.t.name === 'Switch');
    check('孤儿开关存在且可交互', !!sw && sw.p.disabled !== true);
    sw.p.onChange(!sw.p.checked);
    await Promise.resolve();
    const immediate = h.text();
    check('切换孤儿开关立即作废旧计划、不显示可执行按钮', !immediate.includes('执行清理') && !immediate.includes('待清理对象 1'));
    await h.flush();
    t = h.text();
    const afterToggle = api.calls.filter((c) => c.path === 'purge');
    check('切换后 dry-run 按 orphans=true 重新取计划', afterToggle.length === 2 && afterToggle[1].body.orphans === true && afterToggle[1].body.apply !== true);
    check('新计划显示 2 个待清理对象', t.includes('待清理对象 2'));

    // Trigger a SILENT refresh via archiving another active row.
    const activeRow = h.nodes().find((n) => n.t === 'div' && n.p && n.p.className === 'dsm-sm_row' && h.nodeText(n).includes('活跃甲'));
    const archiveBtn = activeRow && h.flatOf(activeRow).find((n) => n.t === h.Button && Array.isArray(n.c) && n.c.length === 1 && n.c[0] === '归档');
    check('找到可用的行内归档按钮', !!archiveBtn);
    archiveBtn.p.onClick();
    await h.flush();
    const afterRefresh = api.calls.filter((c) => c.path === 'purge');
    check('静默刷新仍按当前 orphans=true 取计划（不再被默认计划覆盖）', afterRefresh.length === 3 && afterRefresh[2].body.orphans === true && afterRefresh[2].body.apply !== true);
    t = h.text();
    check('静默刷新后计划仍为 2（开关与预览一致）', t.includes('待清理对象 2') && !t.includes('待清理对象 1'));

    // Execute: the confirm number and the apply request must agree.
    const runBtn = h.buttons('执行清理')[0];
    check('执行按钮存在', !!runBtn && !runBtn.p.disabled);
    runBtn.p.onClick();
    await h.flush(12);
    const applyCalls = api.calls.filter((c) => c.path === 'purge' && c.body && c.body.apply === true);
    const purgeConfirm = purgeConfirms.find((m) => m.startsWith('确认清理'));
    check('确认框数字为 2', /确认清理 2 个残留对象/.test(purgeConfirm || '') && appliedOrphans === true && applyCalls.length === 1 && applyCalls[0].body.orphans === true);
    check('apply 实际按 orphans=true 清掉 2 个（数字与确认一致）', !sessionState.some((s) => s.id === ids.T || s.id === ids.O));
    check('子代理与刚归档的活跃会话都保留', sessionState.some((s) => s.id === ids.SA) && sessionState.some((s) => s.id === ids.A && s.status === 'archived'));
    h.dispose();
  }

  // ===== Scenario 2: delete preview is bound to apply; UI locks while busy =====
  {
    const hidden = { [ids.A]: false, [ids.B]: true };
    const deleted = [];
    let releaseDryRun;
    const dryGate = new Promise((resolve) => { releaseDryRun = resolve; });
    const confirmTexts = [];
    let flippedDuringConfirm = false;
    const summaryState = () => {
      const sessions = [ids.A, ids.B].filter((id) => !deleted.includes(id)).map((id) => ({
        id, status: hidden[id] ? 'archived' : 'active', hidden: hidden[id], title: id === ids.A ? '运行中的甲' : '已归档乙',
        onDisk: true, diskSize: 100, inCache: true, residual: false, mtime: 1,
      }));
      const active = sessions.filter((s) => s.status === 'active').length;
      return { dshDir: 'X', indexFile: 'Y', sessions, summary: { total: sessions.length, active, archived: sessions.length - active, archivedResidual: 0, tombstone: 0, orphan: 0, subagent: 0, missing: 0 } };
    };
    const api = makeApi({
      status: () => summaryState(),
      purge: () => ({ dryRun: true, targets: [], totals: { sessions: 0, diskBytes: 0, breakdown: { archived: 0, tombstone: 0, missing: 0, orphan: 0 } } }),
      archive: (body) => ({ changed: 0, results: [] }),
      delete: async (body) => {
        if (body.apply !== true) {
          await dryGate;
          const requestedIds = body.ids || [];
          const targets = requestedIds.filter((id) => hidden[id]);
          const skipped = requestedIds.filter((id) => !hidden[id]).map((id) => ({ id, reason: 'not-archived' }));
          return { dryRun: true, targets: targets.map((id) => ({ id, status: 'archived', hidden: true, title: id === ids.B ? '已归档乙' : '运行中的甲', hasLog: true, diskSize: 100 })), skipped, totals: { sessions: targets.length, diskBytes: targets.length * 100 } };
        }
        const toDelete = (body.ids || []).filter((id) => hidden[id] && !deleted.includes(id)); // real host recomputes eligibility at apply time
        deleted.push(...toDelete);
        return { deleted: toDelete.length, diskBytes: toDelete.length * 100, backupDir: 'backup/mock', backupManifest: 'backup/mock/backup.json', syncedWithHost: true };
      },
    });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const headerCb = () => h.nodes().find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] === '全选当前筛选结果');
    check('表头全选复选框带可访问名称', !!headerCb());
    headerCb().p.onChange();
    await h.flush();
    let t = h.text();
    check('两个会话均已选中', t.includes('已选 2'));
    const delBtn = h.buttons('删除选中')[0];
    check('批量删除按钮出现且可用', !!delBtn && delBtn.p.disabled === false);
    h.sandbox.window.confirm = (msg) => {
      confirmTexts.push(msg);
      if (!flippedDuringConfirm) { hidden[ids.A] = true; flippedDuringConfirm = true; } // host archive finishes while user reads confirm
      return true;
    };
    delBtn.p.onClick();
    await h.flush(3); // dry-run pending on gate; UI must already be locked
    const busyTree = h.nodes();
    const headerBusy = busyTree.find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] === '全选当前筛选结果');
    const rowCbs = busyTree.filter((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] !== '全选当前筛选结果');
    const rowArchiveBtns = busyTree.filter((n) => n.t === h.Button && Array.isArray(n.c) && n.c.length === 1 && ['归档', '恢复'].includes(n.c[0]));
    check('删除请求在途时全选与行复选框禁用', headerBusy && headerBusy.p.disabled === true && rowCbs.length === 2 && rowCbs.every((n) => n.p.disabled === true));
    check('删除请求在途时行归档/批量操作禁用', rowArchiveBtns.length === 2 && rowArchiveBtns.every((n) => n.p.disabled === true) && h.buttons('预览中…').length === 1 && h.buttons('预览中…').every((n) => n.p.disabled === true));
    releaseDryRun();
    await h.flush(12);
    const applyCall = api.calls.find((c) => c.path === 'delete' && c.body && c.body.apply === true);
    check('确认框：预览可删 1 个，另有 1 个未归档会跳过', confirmTexts.length === 1 && /永久删除 1 个/.test(confirmTexts[0]) && /另有 1 个未归档会话会被跳过/.test(confirmTexts[0]));
    check('确认期间被归档的 A 不会被加入 apply（只发送预览目标 B）', !!applyCall && JSON.stringify(applyCall.body.ids) === JSON.stringify([ids.B]));
    check('后端实际只删 B；A 未被误删', JSON.stringify(deleted) === JSON.stringify([ids.B]) && !deleted.includes(ids.A));
    check('成功提示按实际删除数 1 显示', h.text().includes('已删除 1 个会话'));
    h.dispose();
  }

  // ===== Scenario 3: DoctorTab refresh invalidates stale AI prompt =====
  {
    let doctorCalls = 0;
    const report = (score, message) => ({
      score, workspace: 'D:/mock-ws', findings: [{ level: 'warn', area: 'docs', message }],
      disk: { totalBytes: 2048, totalFiles: 3 }, dupes: { groups: [], groupCount: 0, wastedTotal: 0 },
      docs: { broken: [], brokenCount: 0, refCount: 3 }, backups: { exists: false }, tmp: { bytes: 0, files: 0 },
    });
    const api = makeApi({ doctor: () => { doctorCalls += 1; return doctorCalls === 1 ? report(55, 'OLD-FINDING-AAA') : report(90, 'NEW-FINDING-BBB'); } });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    check('体检首次加载显示旧报告', h.text().includes('OLD-FINDING-AAA') && h.text().includes('55 / 100'));
    const genBtn = () => h.buttons('aiPromptGen')[0];
    genBtn().p.onClick();
    await h.flush();
    let ta = h.nodes().find((n) => n.t === 'textarea');
    check('生成提示词包含旧报告发现', !!ta && String(ta.p.value).includes('OLD-FINDING-AAA'));
    const refreshBtn = h.buttons('refresh').find((n) => n.p && n.p.onClick);
    check('体检刷新按钮存在', !!refreshBtn);
    refreshBtn.p.onClick();
    await h.flush();
    check('刷新后显示新报告', h.text().includes('NEW-FINDING-BBB') && h.text().includes('90 / 100'));
    check('刷新后旧提示词被清空，不再包含旧发现', !h.text().includes('OLD-FINDING-AAA') && !h.nodes().some((n) => n.t === 'textarea'));
    genBtn().p.onClick();
    await h.flush();
    ta = h.nodes().find((n) => n.t === 'textarea');
    check('重新生成的提示词只含新报告（90 / NEW）', !!ta && String(ta.p.value).includes('NEW-FINDING-BBB') && String(ta.p.value).includes('90 / 100') && !String(ta.p.value).includes('OLD-FINDING-AAA'));
    h.dispose();
  }

  // ===== Scenario 4: a live archived delete offers deferral to the next DSH start =====
  {
    const liveId = 'session-66660000-0000-4000-8000-000000000006';
    const makeReport = () => ({
      dshDir: 'X', indexFile: 'Y',
      sessions: [{ id: liveId, status: 'archived', hidden: true, title: '仍被占用的归档', onDisk: true, diskSize: 512, inCache: true, residual: false, mtime: 1 }],
      summary: { total: 1, active: 0, archived: 1, archivedResidual: 0, tombstone: 0, orphan: 0, subagent: 0, missing: 0 },
    });
    const api = makeApi({
      status: () => makeReport(),
      purge: () => ({ dryRun: true, targets: [], totals: { sessions: 0, diskBytes: 0, breakdown: { archived: 0, tombstone: 0, missing: 0, orphan: 0 } } }),
      archive: () => ({ changed: 0, results: [] }),
      delete: async (body) => {
        if (body.apply !== true) {
          return { dryRun: true, targets: [{ id: liveId, status: 'archived', hidden: true, title: '仍被占用的归档', hasLog: true, diskSize: 512 }], skipped: [] };
        }
        if (body.deferLive === true) {
          return { deleted: 0, deferred: 1, pendingIds: [liveId], pendingCount: 1 };
        }
        return { __raw: { ok: false, error: {
          message: 'refusing to remove live session(s): ' + liveId + ' — archiving/stopping a session does not unload its live runtime; restart DSH, then retry the permanent delete',
          code: 'LIVE_SESSIONS', details: { ids: [liveId] },
        } } };
      },
    });
    const h = createHarness(api.fetchMock);
    const confirms = [];
    h.sandbox.window.confirm = (msg) => { confirms.push(msg); return true; };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    const headerCb = h.nodes().find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] === '全选当前筛选结果');
    headerCb.p.onChange();
    await h.flush();
    const delBtn = h.buttons('删除选中')[0];
    delBtn.p.onClick();
    await h.flush(16);
    const applyCalls = api.calls.filter((c) => c.path === 'delete' && c.body && c.body.apply === true);
    check('live 拒绝后二次确认说明仍被 DSH 占用并提议下次启动自动删除',
      confirms.length === 2 && /仍被 DSH 运行时占用/.test(confirms[1] || '') && /下次启动 DSH 时自动删除/.test(confirms[1] || ''));
    check('二次确认后只把 live 归档 ID 以 deferLive=true 登记', applyCalls.length === 2
      && JSON.stringify(applyCalls[0].body.ids) === JSON.stringify([liveId])
      && applyCalls[0].body.deferLive === undefined
      && applyCalls[1].body.deferLive === true && JSON.stringify(applyCalls[1].body.ids) === JSON.stringify([liveId]));
    check('登记成功提示要求完全退出并重开 DSH，且不把拒绝当报错横幅', h.text().includes('已登记 1 个归档会话')
      && h.text().includes('完全退出并重新打开 DSH') && !h.text().includes('refusing to remove live session'));
    h.dispose();
  }

  // ===== Scenario 5: declining the deferral prompt never queues a delete and shows the refusal =====
  {
    const liveId = 'session-77770000-0000-4000-8000-000000000007';
    const api = makeApi({
      status: () => ({
        dshDir: 'X', indexFile: 'Y',
        sessions: [{ id: liveId, status: 'archived', hidden: true, title: '取消登记', onDisk: true, diskSize: 256, inCache: true, residual: false, mtime: 1 }],
        summary: { total: 1, active: 0, archived: 1, archivedResidual: 0, tombstone: 0, orphan: 0, subagent: 0, missing: 0 },
      }),
      purge: () => ({ dryRun: true, targets: [], totals: { sessions: 0, diskBytes: 0, breakdown: { archived: 0, tombstone: 0, missing: 0, orphan: 0 } } }),
      archive: () => ({ changed: 0, results: [] }),
      delete: async (body) => {
        if (body.apply !== true) return { dryRun: true, targets: [{ id: liveId, status: 'archived', hidden: true, title: '取消登记', hasLog: true, diskSize: 256 }], skipped: [] };
        return { __raw: { ok: false, error: { message: 'refusing to remove live session(s): ' + liveId, code: 'LIVE_SESSIONS', details: { ids: [liveId] } } } };
      },
    });
    const h = createHarness(api.fetchMock);
    let confirms = 0;
    h.sandbox.window.confirm = () => { confirms += 1; return confirms === 1; };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    h.nodes().find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] === '全选当前筛选结果').p.onChange();
    await h.flush();
    h.buttons('删除选中')[0].p.onClick();
    await h.flush(12);
    const applyCalls = api.calls.filter((c) => c.path === 'delete' && c.body && c.body.apply === true);
    check('拒绝自动删除登记：不发送 deferLive 请求', confirms === 2 && applyCalls.length === 1 && applyCalls[0].body.deferLive === undefined);
    check('拒绝后仍向用户显示宿主拒绝原因', h.text().includes('refusing to remove live session'));
    h.dispose();
  }

  // ===== Scenario 6: Doctor v2 — session health, overview stats, filters and enriched AI prompt =====
  {
    const now = Date.now();
    const okCheck = { id: 'workspace-disk-1', area: 'disk', level: 'ok', message: 'DISK-OK-MSG', suggestion: 'DISK-SUGGEST' };
    const warnCheck = { id: 'workspace-dupes-1', area: 'dupes', level: 'warn', message: 'DUPES-WARN-MSG', suggestion: 'DUPES-SUGGEST' };
    const sessionChecks = [
      { id: 'session-index', area: 'sessions', level: 'ok', message: 'SESSION-INDEX-OK', suggestion: 'INDEX-SUGGEST' },
      { id: 'session-cache', area: 'sessions', level: 'info', message: 'SESSION-INFO-MSG', suggestion: 'INFO-SUGGEST' },
      { id: 'session-runtime', area: 'sessions', level: 'warn', message: 'SESSION-LIVE-WARN', suggestion: 'SESSION-LIVE-SUGGEST', details: { ids: ['session-x'] } },
      { id: 'session-residue', area: 'sessions', level: 'error', message: 'SESSION-ERROR-MSG', suggestion: 'RESIDUE-SUGGEST' },
    ];
    const checks = [okCheck, warnCheck, ...sessionChecks];
    const report = {
      schemaVersion: 2, score: 84, workspace: 'D:/mock-ws', generatedAt: new Date(now).toISOString(), durationMs: 1234,
      summary: { total: 6, ok: 2, info: 1, warn: 2, error: 1, issues: 3 },
      findings: [okCheck, warnCheck], checks,
      sessionHealth: {
        level: 'error', checks: sessionChecks,
        summary: { total: 5, active: 1, archived: 1, residual: 1, orphan: 1, subagent: 1, liveCount: 2, liveArchived: 1, pendingDeletes: 1, onDiskBytes: 1024, cacheMissing: 0 },
      },
      disk: {
        totalBytes: 4096, totalFiles: 5,
        byExt: [{ ext: '.md', count: 1, bytes: 100 }],
        topDirs: [{ dir: 'docs', files: 2, bytes: 300 }],
        largest: [{ rel: 'docs/a.md', size: 200 }],
      },
      dupes: { groups: [{ size: 1024, count: 2, wasted: 1024, files: ['a.bin', 'b.bin'] }], groupCount: 1, wastedTotal: 1024 },
      docs: { broken: [{ doc: 'docs/x.md', ref: 'docs/missing.md' }], brokenCount: 1, refCount: 2, okCount: 1, checkedDocs: 1, ignoredCount: 2, ignored: [] },
      backups: { exists: true, entries: [{ name: 'b1', bytes: 100 }], totalBytes: 100, stale: [{ name: 'old-backup', bytes: 50, daysOld: 45 }] },
      tmp: { exists: true, bytes: 300, files: 2, byExt: [{ ext: '.bin', count: 2, bytes: 300 }] },
      usage: {
        available: true, table: 'days', activeDays: 2, lastSeen: now,
        grand: { tokens: 190, requests: 3 },
        byModel: [{ provider: 'codearts', model: 'deepseek-v4.1-flash', tokens: 190, requests: 3, turns: 2 }],
        byDay: [], goalPct: 0.00000019,
      },
    };
    const api = makeApi({ doctor: () => report });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    let t = h.text();
    check('Doctor v2 展示健康分、等级与元信息', t.includes('84 / 100') && t.includes('doctorGradeGood') && t.includes('doctorGeneratedAt') && t.includes('doctorDuration'));
    check('Doctor v2 展示会话专项概览与各状态指标', t.includes('doctorSessionTitle') && t.includes('doctorSessionLiveArchived')
      && t.includes('doctorSessionPending') && t.includes('doctorSessionCacheMissing') && t.includes('SESSION-LIVE-WARN'));
    check('Doctor v2 展示磁盘 Top、超龄备份、tmp 构成、文档忽略数', t.includes('doctorTopDirs') && t.includes('docs/a.md')
      && t.includes('old-backup') && t.includes('doctorTmpByExt') && t.includes('doctorIgnoredRefs'));
    check('Doctor v2 展示用量概览与模型 Top', t.includes('doctorUsageTitle') && t.includes('deepseek-v4.1-flash') && t.includes('doctorUsageTokens'));
    const statNodes = h.nodes().filter((n) => n.p && n.p.className === 'dsm-sm_stat');
    check('Doctor v2 渲染概览/会话/用量统计条', statNodes.length >= 20);

    h.buttons('doctorOnlyIssues')[0].p.onClick();
    await h.flush();
    t = h.text();
    check('等级筛选「仅问题」只保留 warn/error', t.includes('DUPES-WARN-MSG') && t.includes('SESSION-ERROR-MSG')
      && !t.includes('DISK-OK-MSG') && !t.includes('SESSION-INFO-MSG'));
    const areaSelect = h.nodes().find((n) => n.t === 'select' && n.p && n.p['aria-label'] === 'ariaDoctorArea');
    check('领域筛选下拉带可访问名称并包含会话领域', !!areaSelect && areaSelect.c.some((o) => o && o.p && o.p.value === 'sessions'));
    areaSelect.p.onChange({ target: { value: 'sessions' } });
    await h.flush();
    t = h.text();
    check('按领域筛选只显示会话专项检查', t.includes('SESSION-LIVE-WARN') && !t.includes('DUPES-WARN-MSG'));
    h.buttons('clearFilters')[0].p.onClick();
    await h.flush();
    const search = h.nodes().find((n) => n.t === 'input' && n.p && n.p['aria-label'] === 'doctorSearch');
    search.p.onChange({ target: { value: 'DUPES-WARN' } });
    await h.flush();
    t = h.text();
    check('关键词搜索命中检查项消息', t.includes('DUPES-WARN-MSG') && !t.includes('SESSION-LIVE-WARN'));
    search.p.onChange({ target: { value: 'NO-SUCH-CHECK-XYZ' } });
    await h.flush();
    check('无匹配时显示空态与清空筛选出口', h.text().includes('doctorNoMatches') && h.buttons('clearFilters').length === 1);
    h.buttons('clearFilters')[0].p.onClick();
    await h.flush();
    check('清空筛选后恢复全部检查项', h.text().includes('SESSION-LIVE-WARN') && h.text().includes('DISK-OK-MSG'));

    h.buttons('aiPromptGen')[0].p.onClick();
    await h.flush();
    const ta = h.nodes().find((n) => n.t === 'textarea');
    const promptText = ta ? String(ta.p.value) : '';
    check('增强 AI 提示词包含分数、优先级、建议与会话健康', promptText.includes('84 / 100') && promptText.includes('【优先处理：警告/错误】')
      && promptText.includes('DUPES-WARN-MSG') && promptText.includes('建议：DUPES-SUGGEST')
      && promptText.includes('【会话健康】ERROR') && promptText.includes('SESSION-LIVE-WARN'));
    check('增强 AI 提示词包含用量概览与只读/备份约束', promptText.includes('【DSH 用量】累计 190 tokens')
      && promptText.includes('先列修复计划') && promptText.includes('不要手工删文件') && promptText.includes('重跑体检验证'));
    h.dispose();
  }

  // ===== Scenario 7: mixed live+cold delete registers live and deletes cold immediately =====
  {
    const liveId = 'session-88880000-0000-4000-8000-000000000008';
    const coldId = 'session-99990000-0000-4000-8000-000000000009';
    const deleted = new Set();
    const previewTargets = () => [
      { id: liveId, status: 'archived', hidden: true, title: '运行中归档甲', hasLog: true, diskSize: 512 },
      { id: coldId, status: 'archived', hidden: true, title: '可删冷乙', hasLog: true, diskSize: 256 },
    ].filter((t) => !deleted.has(t.id));
    const state = () => {
      const sessions = previewTargets().map((t) => ({
        id: t.id, status: 'archived', hidden: true, title: t.title, onDisk: true,
        diskSize: t.diskSize, inCache: true, residual: false, mtime: 1,
      }));
      return {
        dshDir: 'X', indexFile: 'Y', sessions,
        summary: { total: sessions.length, active: 0, archived: sessions.length, archivedResidual: 0, tombstone: 0, orphan: 0, subagent: 0, missing: 0 },
      };
    };
    const api = makeApi({
      status: () => state(),
      purge: () => ({ dryRun: true, targets: [], totals: { sessions: 0, diskBytes: 0, breakdown: { archived: 0, tombstone: 0, missing: 0, orphan: 0 } } }),
      archive: () => ({ changed: 0, results: [] }),
      delete: async (body) => {
        if (body.apply !== true) return { dryRun: true, targets: previewTargets(), skipped: [] };
        if (body.deferLive === true) {
          const ids = Array.isArray(body.ids) ? body.ids : [];
          const cold = ids.filter((id) => id === coldId);
          cold.forEach((id) => deleted.add(id));
          const live = ids.filter((id) => id === liveId);
          return {
            deleted: cold.length, deferred: live.length, pendingIds: live, pendingCount: live.length,
            diskBytes: cold.length * 256, backupDir: 'backup/mock', backupManifest: 'backup/mock/backup.json',
          };
        }
        return { __raw: { ok: false, error: {
          message: 'refusing to remove live session(s): ' + liveId,
          code: 'LIVE_SESSIONS', details: { ids: [liveId] },
        } } };
      },
    });
    const h = createHarness(api.fetchMock);
    const confirms = [];
    h.sandbox.window.confirm = (msg) => { confirms.push(msg); return true; };
    h.mount(h.saved.SessionConsistencyPanel, {});
    await h.flush();
    h.nodes().find((n) => n.t === 'input' && n.p && n.p.type === 'checkbox' && n.p['aria-label'] === '全选当前筛选结果').p.onChange();
    await h.flush();
    h.buttons('删除选中')[0].p.onClick();
    await h.flush(16);
    const applyCalls = api.calls.filter((c) => c.path === 'delete' && c.body && c.body.apply === true);
    check('混合 live+cold：二次确认说明还有 1 个可立即删除', confirms.length === 2
      && /另有 1 个当前可直接删除/.test(confirms[1] || '') && /登记这 1 个/.test(confirms[1] || ''));
    check('混合 live+cold：deferLive 请求携带全部预览目标', applyCalls.length === 2
      && applyCalls[1].body.deferLive === true
      && JSON.stringify(applyCalls[1].body.ids) === JSON.stringify([liveId, coldId]));
    check('混合 live+cold：冷目标立即删除，live 目标登记，不再残留半完成提示', h.text().includes('1 个归档会话已登记到下次启动自动删除')
      && h.text().includes('另有 1 个已立即删除') && !h.text().includes('可删冷乙')
      && h.text().includes('运行中归档甲'));
    check('混合 live+cold：成功后清空选择', !h.text().includes('已选 1') && !h.text().includes('已选 2'));
    h.dispose();
  }

  // ===== Scenario 8: partial old CLI report shape renders safely with clear empty state =====
  {
    const partial = {
      score: 100, workspace: 'D:/mock', findings: [],
      disk: { totalBytes: 10, totalFiles: 1 },
      dupes: { wastedTotal: 5 }, // no groups/groupCount
      docs: { refCount: 9 }, // no broken/brokenCount
      backups: { exists: true, entries: [{ name: 'b', bytes: 2 }] }, // no totalBytes/stale
      tmp: {},
    };
    const api = makeApi({ doctor: () => partial });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    const text = h.text();
    check('旧/字段不全报告不渲染 undefined/NaN，也不因缺数组崩溃', !text.includes('undefined') && !text.includes('NaN')
      && text.includes('9 / 9') && text.includes('doctorDupes') && text.includes('doctorBackups'));
    check('checks 为空的报告显示“全部通过”而非“筛选无结果”', text.includes('doctorAllClean') && !text.includes('doctorNoMatches'));
    h.buttons('aiPromptGen')[0].p.onClick();
    await h.flush();
    const ta = h.nodes().find((n) => n.t === 'textarea');
    check('AI 提示词 textarea 带 aria-label（aiPromptTitle）', !!ta && ta.p['aria-label'] === 'aiPromptTitle');
    h.dispose();
  }

  // ===== Scenario 9: stale area filter is truly cleared when an area disappears after refresh =====
  {
    const reports = [
      { score: 100, checks: [
        { id: 'c1', area: 'sessions', level: 'ok', message: 'SESSION-OK' },
        { id: 'c2', area: 'disk', level: 'ok', message: 'DISK-OK' },
      ] },
      { score: 100, checks: [
        { id: 'c2', area: 'disk', level: 'ok', message: 'DISK-OK' },
      ] },
      { score: 100, checks: [
        { id: 'c1', area: 'sessions', level: 'ok', message: 'SESSION-OK' },
        { id: 'c2', area: 'disk', level: 'ok', message: 'DISK-OK' },
      ] },
    ];
    let calls = 0;
    const api = makeApi({ doctor: () => reports[Math.min(calls++, reports.length - 1)] });
    const h = createHarness(api.fetchMock);
    h.mount(h.saved.DoctorTab, { L: (k) => k });
    await h.flush();
    let select = h.nodes().find((n) => n.t === 'select' && n.p && n.p['aria-label'] === 'ariaDoctorArea');
    select.p.onChange({ target: { value: 'sessions' } });
    await h.flush();
    check('刷新前按会话领域过滤生效', h.text().includes('SESSION-OK') && !h.text().includes('DISK-OK'));
    h.buttons('refresh')[0].p.onClick();
    await h.flush(2);
    select = h.nodes().find((n) => n.t === 'select' && n.p && n.p['aria-label'] === 'ariaDoctorArea');
    check('刷新后领域消失：下拉回到全部并显示磁盘项', select.p.value === 'all'
      && h.text().includes('DISK-OK') && !h.text().includes('SESSION-OK'));
    h.buttons('refresh')[0].p.onClick();
    await h.flush(2);
    check('再次刷新领域回归时旧过滤不静默复活', h.text().includes('DISK-OK') && h.text().includes('SESSION-OK'));
    h.dispose();
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
