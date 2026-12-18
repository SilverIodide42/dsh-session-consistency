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
    check('删除请求在途时行归档/批量操作禁用', rowArchiveBtns.length === 2 && rowArchiveBtns.every((n) => n.p.disabled === true) && h.buttons('删除中…').length === 1 && h.buttons('删除中…').every((n) => n.p.disabled === true));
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

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
