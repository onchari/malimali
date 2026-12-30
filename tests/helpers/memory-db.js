// A small in-memory IndexedDB: enough for db/commit.js, with real rollback.
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

function createMemoryDb(seed, keys = {}) {
  const stores = new Map();
  const next = new Map();
  for (const [name, rows] of Object.entries(seed)) {
    const key = keys[name] || "id";
    stores.set(name, new Map(rows.map((row) => [row[key], copy(row)])));
    next.set(name, 1 + Math.max(0, ...rows.map((row) => Number(row[key]) || 0)));
  }
  const db = {
    fail: null, // (store, record) => true makes that write fail
    objectStoreNames: { contains: (name) => stores.has(name) },
    rows: (name) => [...stores.get(name).values()].map(copy),
    transaction(names) {
      const staged = new Map([names].flat().map((name) => [name, new Map(stores.get(name))]));
      let pending = 0;
      let over = false;
      const tx = { error: null };
      const settle = () =>
        setImmediate(() => {
          if (over || pending) return;
          over = true;
          for (const [name, rows] of staged) stores.set(name, rows);
          tx.oncomplete?.();
        });
      const request = (run) => {
        if (over) throw new Error("The transaction has finished");
        const req = {};
        pending += 1;
        queueMicrotask(() => {
          if (over) return;
          try {
            req.result = run();
            req.onsuccess?.({ target: req });
          } catch (error) {
            req.error = error;
            req.onerror?.({ target: req });
          }
          pending -= 1;
          settle();
        });
        return req;
      };
      tx.abort = () => {
        if (over) return;
        over = true;
        setImmediate(() => tx.onabort?.());
      };
      tx.objectStore = (name) => {
        const rows = staged.get(name);
        const key = keys[name] || "id";
        const write = (record) => {
          if (db.fail?.(name, record)) throw new Error("Write failed in " + name);
          if (record[key] == null) {
            record = { ...record, [key]: next.get(name) };
            next.set(name, record[key] + 1);
          }
          rows.set(record[key], copy(record));
          return record[key];
        };
        return {
          get: (id) => request(() => copy(rows.get(id))),
          getAll: () => request(() => [...rows.values()].map(copy)),
          add: (record) => request(() => write(record)),
          put: (record) => request(() => write(record)),
          delete: (id) => request(() => void rows.delete(id)),
          index: () => ({
            getAll: (value) =>
              request(() => [...rows.values()].filter((row) => row.itemId === value).map(copy)),
          }),
        };
      };
      settle();
      return tx;
    },
  };
  return db;
}

module.exports = { createMemoryDb };
