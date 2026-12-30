// Minimal in-memory Firestore covering the calls the sync engine makes.
"use strict";

class Timestamp {
  constructor(seconds, nanoseconds) {
    this.seconds = seconds;
    this.nanoseconds = nanoseconds;
  }
  static fromMillis(ms) {
    return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1e6);
  }
  static now() {
    return Timestamp.fromMillis(Date.now());
  }
  toMillis() {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1e6);
  }
}

const SERVER_TS = { __serverTimestamp: true };
const NAME = "__name__";

function createFirestore() {
  const data = new Map(); // collection -> Map(id -> doc)
  const stats = { reads: 0, writes: 0, queries: 0 };
  const rejectWrite = new Set(); // "collection/id" that fail with permission-denied
  const hooks = { afterQuery: null, rejectAll: false };
  let serverClock = Date.parse("2026-12-17T08:00:00Z") * 1e6; // nanoseconds, strictly increasing

  const col = (name) => {
    if (!data.has(name)) data.set(name, new Map());
    return data.get(name);
  };
  const nextServerTs = () => {
    serverClock += 1000; // +1µs
    return new Timestamp(Math.floor(serverClock / 1e9), serverClock % 1e9);
  };
  const resolveSentinels = (value) => {
    if (value === SERVER_TS || (value && value.__serverTimestamp === true)) return nextServerTs();
    if (Array.isArray(value)) return value.map(resolveSentinels);
    if (value && typeof value === "object" && !(value instanceof Timestamp)) {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = resolveSentinels(v);
      return out;
    }
    return value;
  };
  const clone = (v) => (v === undefined ? undefined : structuredCloneKeepTs(v));
  function structuredCloneKeepTs(v) {
    if (v instanceof Timestamp) return new Timestamp(v.seconds, v.nanoseconds);
    if (Array.isArray(v)) return v.map(structuredCloneKeepTs);
    if (v && typeof v === "object") {
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = structuredCloneKeepTs(x);
      return out;
    }
    return v;
  }
  const snap = (ref, doc) => ({
    id: ref.id,
    ref,
    exists: () => doc !== undefined,
    data: () => clone(doc),
  });

  const cmp = (a, b) => {
    if (a instanceof Timestamp && b instanceof Timestamp)
      return a.seconds - b.seconds || a.nanoseconds - b.nanoseconds;
    if (a instanceof Timestamp || b instanceof Timestamp) return a instanceof Timestamp ? 1 : -1;
    return a < b ? -1 : a > b ? 1 : 0;
  };

  const api = {
    Timestamp,
    serverTimestamp: () => SERVER_TS,
    documentId: () => NAME,
    collection: (_db, name) => ({ type: "collection", name }),
    doc: (_db, name, id) => ({ type: "doc", col: name, id: String(id) }),
    where: (field, op, value) => ({ kind: "where", field, op, value }),
    orderBy: (field, dir = "asc") => ({ kind: "orderBy", field, dir }),
    startAfter: (docSnap) => ({ kind: "startAfter", docSnap }),
    limit: (n) => ({ kind: "limit", n }),
    query: (collectionRef, ...constraints) => ({ collection: collectionRef.name, constraints }),
    async getDocs(q) {
      const name = q.collection || q.name;
      const constraints = q.constraints || [];
      stats.queries++;
      const get = (id, doc, field) => (field === NAME ? id : doc[field]);
      let rows = Array.from(col(name).entries());
      for (const c of constraints.filter((c) => c.kind === "where")) {
        rows = rows.filter(([id, doc]) => {
          const v = get(id, doc, c.field);
          if (v === undefined || v === null) return false;
          if ((c.value instanceof Timestamp) !== (v instanceof Timestamp)) return false;
          const d = cmp(v, c.value);
          return c.op === ">" ? d > 0 : c.op === ">=" ? d >= 0 : c.op === "==" ? d === 0 : c.op === "<" ? d < 0 : d <= 0;
        });
      }
      const orders = constraints.filter((c) => c.kind === "orderBy");
      if (!orders.some((o) => o.field === NAME)) orders.push({ field: NAME });
      for (const o of orders) if (o.field !== NAME) rows = rows.filter(([, doc]) => doc[o.field] != null);
      const key = ([id, doc]) => orders.map((o) => get(id, doc, o.field));
      const cmpRows = (a, b) => {
        const ka = key(a), kb = key(b);
        for (let i = 0; i < ka.length; i++) {
          const d = cmp(ka[i], kb[i]);
          if (d) return orders[i].dir === "desc" ? -d : d;
        }
        return 0;
      };
      rows.sort(cmpRows);
      const after = constraints.find((c) => c.kind === "startAfter");
      if (after) {
        const anchor = [after.docSnap.id, after.docSnap.data()];
        rows = rows.filter((r) => cmpRows(r, anchor) > 0);
      }
      const lim = constraints.find((c) => c.kind === "limit");
      if (lim) rows = rows.slice(0, lim.n);
      stats.reads += rows.length;
      const docs = rows.map(([id, doc]) => snap({ col: name, id }, doc));
      if (hooks.afterQuery) await hooks.afterQuery(name, constraints, docs);
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
    async getCountFromServer(q) {
      const { reads } = stats;
      const { size } = await api.getDocs(q);
      stats.reads = reads + Math.max(1, Math.ceil(size / 1000));
      return { data: () => ({ count: size }) };
    },
    async runTransaction(_db, fn) {
      const pending = [];
      const tx = {
        async get(ref) {
          stats.reads++;
          return snap(ref, col(ref.col).get(ref.id));
        },
        set(ref, value) {
          pending.push([ref, value]);
          return tx;
        },
      };
      const result = await fn(tx);
      for (const [ref] of pending) {
        if (hooks.rejectAll || rejectWrite.has(ref.col + "/" + ref.id)) {
          const e = new Error("Missing or insufficient permissions.");
          e.code = "permission-denied";
          throw e;
        }
      }
      for (const [ref, value] of pending) {
        col(ref.col).set(ref.id, resolveSentinels(clone(value)));
        stats.writes++;
      }
      return result;
    },
    writeBatch() {
      const ops = [];
      return {
        set(ref, value) {
          ops.push(["set", ref, value]);
        },
        delete(ref) {
          ops.push(["delete", ref]);
        },
        async commit() {
          for (const [op, ref, value] of ops) {
            if (op === "set") col(ref.col).set(ref.id, resolveSentinels(clone(value)));
            else col(ref.col).delete(ref.id);
            stats.writes++;
          }
        },
      };
    },
    onSnapshot(q, _options, next, error) {
      const entry = { q, next, error };
      listeners.push(entry);
      queueMicrotask(() => next({ metadata: { fromCache: false }, docChanges: () => [] }));
      return () => {
        const i = listeners.indexOf(entry);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    initializeApp: (_cfg, name) => ({ name }),
    getApps: () => [],
    getFirestore: () => ({}),
  };
  const listeners = [];

  return {
    api,
    stats,
    rejectWrite,
    load(collections) {
      for (const [name, records] of Object.entries(collections)) {
        const c = col(name);
        for (const r of records) c.set(r.id, clone(r.data));
      }
    },
    docs: (name) => col(name),
    listeners,
    hooks,
    /** Write a document as another device would, stamped with server time. */
    writeAsOtherDevice(name, id, value) {
      col(name).set(id, resolveSentinels(clone({ ...value, _serverSyncAt: SERVER_TS })));
    },
    /** Deliver a document change to every listener on that collection. */
    async emit(name, id) {
      const doc = col(name).get(id);
      const change = { type: "added", doc: snap({ col: name, id }, doc) };
      for (const l of listeners.filter((l) => l.q.collection === name))
        await l.next({ docChanges: () => [change] });
    },
  };
}

module.exports = { createFirestore, Timestamp };
