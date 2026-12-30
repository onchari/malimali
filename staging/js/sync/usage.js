// Counts what this phone reads and writes in the cloud, and pauses syncing when
// the cloud says the daily limit is used up. Loaded before the rest of the app
// by firebase-sdk.js, so it must not import anything.

// Staging shares browser storage with Production, so each keeps its own count.
const PLACE = ":" + (location.pathname || "/").replace(/[^/]*$/, "");
const KEY_USAGE = "mgs_cloud_usage" + PLACE;
const KEY_LIMIT = "mgs_cloud_limit_until" + PLACE;
const LIMIT_PAUSE = 60 * 60 * 1000;

const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10); // Nairobi
const empty = () => ({ day: today(), reads: 0, writes: 0, sent: 0, received: 0 });

/** Today's counts: { reads, writes, sent, received }. */
export function cloudUsageToday() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY_USAGE) || "null");
    if (saved?.day === today()) return { ...empty(), ...saved };
  } catch (_) {
    // Nothing usable is saved, so the default is used.
  }
  return empty();
}

/** Add to one of today's counts. */
export function noteCloudUse(kind, amount = 1) {
  if (!(amount > 0)) return;
  const usage = cloudUsageToday();
  usage[kind] += amount;
  try {
    localStorage.setItem(KEY_USAGE, JSON.stringify(usage));
  } catch (_) {
    // Only a count: a full phone must not stop a sync.
  }
}

/** When syncing may try again after the daily limit, or 0 when it is not paused. */
export function cloudLimitUntil() {
  const until = Number(localStorage.getItem(KEY_LIMIT) || 0);
  return until > Date.now() && until <= Date.now() + LIMIT_PAUSE ? until : 0;
}

/** Pause for an hour when `error` means the daily limit is used up. */
export function pauseIfOverLimit(error) {
  if (!/resource-exhausted|quota exceeded/i.test(String(error?.code || "") + " " + String(error?.message || ""))) return false;
  localStorage.setItem(KEY_LIMIT, String(Date.now() + LIMIT_PAUSE));
  return true;
}

export function clearCloudLimit() {
  localStorage.removeItem(KEY_LIMIT);
}

/**
 * Wrap the Firestore functions so every read and write is counted the way
 * Firestore charges for it: a query costs at least one read, even when empty.
 */
export function countCloudUse(sdk) {
  const read = (amount) => noteCloudUse("reads", amount);
  const write = (amount) => noteCloudUse("writes", amount);
  return {
    ...sdk,
    async getDocs(...args) {
      const result = await sdk.getDocs(...args);
      read(Math.max(1, result.size));
      return result;
    },
    async getCountFromServer(...args) {
      const result = await sdk.getCountFromServer(...args);
      read(Math.max(1, Math.ceil(result.data().count / 1000)));
      return result;
    },
    onSnapshot(target, options, next, fail) {
      let first = true;
      return sdk.onSnapshot(
        target,
        options,
        (snapshot) => {
          const documents = snapshot.docChanges().filter((change) => change.type !== "removed").length;
          if (!snapshot.metadata?.fromCache) {
            read(first ? Math.max(1, documents) : documents);
            first = false;
          }
          next(snapshot);
        },
        fail,
      );
    },
    runTransaction: (database, work) =>
      sdk.runTransaction(database, (transaction) => {
        const counted = {
          get(ref) {
            read(1);
            return transaction.get(ref);
          },
          set(...args) {
            write(1);
            transaction.set(...args);
            return counted;
          },
        };
        return work(counted);
      }),
    writeBatch(database) {
      const batch = sdk.writeBatch(database);
      let size = 0;
      return {
        set: (...args) => void (size++, batch.set(...args)),
        delete: (...args) => void (size++, batch.delete(...args)),
        commit: () => batch.commit().then(() => write(size)),
      };
    },
    setDoc: (...args) => sdk.setDoc(...args).then(() => write(1)),
    deleteDoc: (...args) => sdk.deleteDoc(...args).then(() => write(1)),
  };
}
