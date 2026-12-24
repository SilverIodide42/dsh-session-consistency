// test-host.cjs — tiny in-process mock of the DSH services the plugin must use
// for ONLINE mutations. It deliberately keeps authoritative state in memory and
// writes the whole workspace.json back from memory, like the real
// WorkspaceRegistry (dsh-workspace/src/index.ts) and SessionProjectionCache.
// This lets tests prove a plugin mutation is not resurrected by a later host write.
const fs = require('fs');
const path = require('path');

function createMockHost(dshDir) {
  const indexFile = path.join(dshDir, 'storages', 'workspace.json');
  const raw = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  const registry = {
    raw,
    writes: 0,
    // Private in-memory indexes of the real WorkspaceRegistry (TypeScript
    // `private`, plain properties at runtime). They are seeded once at startup
    // from stored headers only: a session file written later is deliberately
    // absent here, like the stale/never-loaded cache record in the guard test.
    headers: new Map(),
    sessionPaths: new Map(),
    invalidSessionPaths: new Map(),
    missingSessionPaths: new Set(),
    persist() {
      this.writes += 1;
      const tmp = indexFile + '.mockhost-' + process.pid;
      fs.writeFileSync(tmp, JSON.stringify(this.raw, null, 2) + '\n', 'utf8');
      fs.renameSync(tmp, indexFile);
    },
    get archivedSessionIds() { return [...(this.raw.global.archivedSessionIds || [])]; },
    get pinnedSessionIds() { return [...(this.raw.global.pinnedSessionIds || [])]; },
    list() {
      return Object.keys(this.raw.tables.workspaces || {}).map((id) => ({
        id,
        get record() { return registry.raw.tables.workspaces[id]; },
        get defaultEnvironmentId() { return registry.raw.tables.workspaces[id].defaultEnvironmentId; },
        get title() { return registry.raw.tables.workspaces[id].title; },
        get sessionIds() {
          // Like the real WorkspaceEntity, the public getter hides ids absent
          // from the host header index; record.sessionIds keeps the raw list.
          return (registry.raw.tables.workspaces[id].sessionIds || []).filter((sid) => registry.headers.has(sid));
        },
        async detachSession(sid) {
          const rec = registry.raw.tables.workspaces[id];
          if (!rec.sessionIds.includes(sid)) return;
          rec.sessionIds = rec.sessionIds.filter((x) => x !== sid);
          rec.updatedAt = new Date().toISOString();
          registry.persist();
        },
      }));
    },
    async unarchiveSession(id) {
      const list = this.raw.global.archivedSessionIds || [];
      if (!list.includes(id)) return;
      this.raw.global.archivedSessionIds = list.filter((x) => x !== id);
      this.persist();
    },
    async unpinSession(id) {
      const list = this.raw.global.pinnedSessionIds || [];
      if (!list.includes(id)) return;
      this.raw.global.pinnedSessionIds = list.filter((x) => x !== id);
      this.persist();
    },
    // Host-initiated writes used by resurrection tests (not called by the plugin).
    async archiveSession(id) {
      const list = this.raw.global.archivedSessionIds || [];
      if (list.includes(id)) return;
      // Mirrors WorkspaceRegistry.sessionKnown(): live store or the private
      // header index. Persistence is already empty for deleted sessions in
      // these fixtures, so a forgotten id must be rejected as unknown.
      if (services.sessions.get(id) === undefined && !this.headers.has(id)) {
        throw new Error(`WorkspaceUnknownSessionError(${id}, 'archive')`);
      }
      if (!list.includes(id)) { this.raw.global.archivedSessionIds = [...list, id]; this.persist(); }
    },
    async pinSession(id) {
      const list = this.raw.global.pinnedSessionIds || [];
      if (!list.includes(id)) { this.raw.global.pinnedSessionIds = [id, ...list]; this.persist(); }
    },
  };

  const cacheDir = path.join(dshDir, 'storages', 'session_projcache', 'sessions');
  const cacheMemory = new Map();
  if (fs.existsSync(cacheDir)) {
    for (const name of fs.readdirSync(cacheDir)) {
      if (name.endsWith('.json')) cacheMemory.set(name.slice(0, -5), JSON.parse(fs.readFileSync(path.join(cacheDir, name), 'utf8')));
    }
  }
  const projectionCache = {
    memory: cacheMemory,
    table: {
      get(id) { return cacheMemory.get(id); },
      async delete(id) {
        const existed = cacheMemory.delete(id);
        const file = path.join(cacheDir, id + '.json');
        // Like the real KvTable: unknown keys are a no-op and never touch the medium.
        if (existed && fs.existsSync(file)) fs.rmSync(file, { force: true });
        return existed;
      },
    },
    /** Simulate a later host write of everything still known in memory. */
    flushMemory() {
      fs.mkdirSync(cacheDir, { recursive: true });
      for (const [id, value] of cacheMemory) fs.writeFileSync(path.join(cacheDir, id + '.json'), JSON.stringify(value));
    },
  };

  const services = {
    workspaceRegistry: registry,
    sessionProjectionCache: projectionCache,
    sessions: { get() { return undefined; } },
    // Minimal stand-in for DSH's SessionPersistence: the persisted listing
    // reflects the live registry's durable state (indexed + archived ids), so
    // removing a session through registry methods also removes it from list().
    sessionPersistence: {
      async list() {
        const ids = new Set([
          ...Object.values(registry.raw.tables?.workspaces || {}).flatMap((ws) => ws.sessionIds || []),
          ...(registry.raw.global?.archivedSessionIds || []),
        ]);
        return [...ids].map((id) => ({ header: { id } }));
      },
    },
  };
  const initiallyKnown = new Set([
    ...Object.values(raw.tables && raw.tables.workspaces || {}).flatMap((ws) => ws.sessionIds || []),
    ...(raw.global && raw.global.archivedSessionIds || []),
  ]);
  for (const id of initiallyKnown) {
    registry.headers.set(id, { id });
    registry.sessionPaths.set(id, path.join(dshDir, 'sessions', 'ws-key-1', id));
  }
  return {
    registry,
    projectionCache,
    services,
    /** Wire ctx.get(name) like Cordis does for live services. */
    attach(ctx) { ctx.get = (name) => services[name]; return ctx; },
  };
}

module.exports = { createMockHost };
