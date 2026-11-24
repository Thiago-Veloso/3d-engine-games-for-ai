// Persistent caches (IndexedDB) shared by the page and the asset workers: one object store per database plus a
// 'meta' store (last use and size per key) so each database stays under a size cap (least recently used entries are
// dropped); a hash of a module's source together with everything it imports, so editing any helper a recipe or job
// imports regenerates what depends on it; and a switch that bypasses every persistent cache (`?cache=0` on the page).
const VERSION = 2; // 2: meta store (v1 entries are cleared on upgrade: they had no size or age)

/** False when the page (or the worker, whose URL carries the page's flag) was opened with cache=0. */
export const cacheEnabled = (() => { try { return new URLSearchParams(globalThis.location?.search || '').get('cache') !== '0'; } catch { return true; } })();

/** Opens (or creates) database `name` with object store `store`. Resolves to null when IndexedDB is unavailable. */
export function openCache(name, store) {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(name, VERSION);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
        else if (e.oldVersion < 2) req.transaction.objectStore(store).clear();
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}

/** The value stored under key, or null; marks it as used now. */
export async function cacheGet(dbp, store, key) {
  if (!cacheEnabled) return null;
  const db = await dbp; if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([store, 'meta'], 'readwrite'), r = tx.objectStore(store).get(key);
      r.onsuccess = () => {
        resolve(r.result || null);
        if (r.result) { const meta = tx.objectStore('meta'), m = meta.get(key); m.onsuccess = () => meta.put({ t: Date.now(), bytes: m.result?.bytes ?? sizeOf(r.result) }, key); }
      };
      r.onerror = () => resolve(null);
    } catch { resolve(null); }
  });
}

/** Stores value under key (typed arrays are copied by IndexedDB). Never throws: the cache is optional. */
export async function cachePut(dbp, store, key, value) {
  if (!cacheEnabled) return;
  const db = await dbp; if (!db) return;
  try {
    const tx = db.transaction([store, 'meta'], 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.objectStore('meta').put({ t: Date.now(), bytes: sizeOf(value) }, key);
  } catch { /* storage full or blocked */ }
}

/** Drops the least recently used entries until the database holds at most capBytes. Resolves to the bytes removed. */
export async function trimCache(name, store, capBytes) {
  const db = await openCache(name, store); if (!db) return 0;
  try {
    const metas = await new Promise((resolve) => {
      const tx = db.transaction('meta'), keys = tx.objectStore('meta').getAllKeys(), vals = tx.objectStore('meta').getAll();
      tx.oncomplete = () => resolve(keys.result.map((k, i) => ({ k, ...vals.result[i] })));
      tx.onerror = () => resolve([]);
    });
    let total = metas.reduce((s, m) => s + (m.bytes || 0), 0), removed = 0;
    if (total <= capBytes) return 0;
    metas.sort((a, b) => a.t - b.t);
    const tx = db.transaction([store, 'meta'], 'readwrite');
    for (const m of metas) {
      if (total <= capBytes) break;
      tx.objectStore(store).delete(m.k); tx.objectStore('meta').delete(m.k);
      total -= m.bytes || 0; removed += m.bytes || 0;
    }
    await new Promise((resolve) => { tx.oncomplete = tx.onerror = tx.onabort = resolve; });
    return removed;
  } catch { return 0; } finally { db.close(); }
}

/** Empties database `name` (works while other pages or workers hold it open). */
export async function clearCache(name, store) {
  const db = await openCache(name, store); if (!db) return;
  try {
    const tx = db.transaction([store, 'meta'], 'readwrite');
    tx.objectStore(store).clear(); tx.objectStore('meta').clear();
    await new Promise((resolve) => { tx.oncomplete = tx.onerror = tx.onabort = resolve; });
  } finally { db.close(); }
}

const graphs = new Map(); // url -> Promise<text of the module and of every same-origin module it imports, in a stable order>
/** Hash of the source of these modules and of every module they import (static imports, re-exports and literal dynamic
 * imports with relative or absolute paths), so an edit to any helper changes the hash. */
export async function moduleGraphHash(urls) {
  return fnv((await Promise.all(urls.map((u) => moduleGraph(new URL(u, globalThis.location?.href).href)))).join('\n'));
}
function moduleGraph(root) {
  if (!graphs.has(root)) graphs.set(root, (async () => {
    const seen = new Set(), texts = [];
    const walk = async (url) => {
      if (seen.has(url)) return; seen.add(url);
      const text = await fetch(url).then((r) => (r.ok ? r.text() : '')).catch(() => '');
      texts.push(url + '\n' + text);
      for (const m of text.matchAll(IMPORT_RE)) {
        const spec = m[1] || m[2];
        if (/^(\.{1,2}\/|\/)/.test(spec)) await walk(new URL(spec, url).href); // bare names and other origins are not followed
      }
    };
    await walk(root);
    return texts.join('\n');
  })());
  return graphs.get(root);
}
const IMPORT_RE = /(?:^|[;\s])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[;\s(=])import\s*\(?\s*['"]([^'"]+)['"]/gm;

export function fnv(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }

function sizeOf(v, seen = new Set()) {
  if (v === null || typeof v !== 'object') return typeof v === 'string' ? v.length * 2 : 8;
  if (ArrayBuffer.isView(v)) return v.byteLength;
  if (v instanceof ArrayBuffer) return v.byteLength;
  if (seen.has(v)) return 0; seen.add(v);
  let n = 0;
  for (const k in v) n += sizeOf(v[k], seen);
  return n;
}
