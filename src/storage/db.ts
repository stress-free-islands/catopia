/**
 * Local-first persistence in IndexedDB. Each island is an independent record; a light `meta`
 * record lets the home screen list worlds without loading their full state.
 * Usable from both the main thread and the simulation worker.
 */
import type { SaveData, WorldMeta } from '../sim/types';

const DB_NAME = 'catopia';
const DB_VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('worlds')) db.createObjectStore('worlds');
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function get<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const r = store.get(key);
    r.onsuccess = () => resolve(r.result as T | undefined);
    r.onerror = () => reject(r.error);
  });
}

export async function saveWorld(save: SaveData, meta: WorldMeta): Promise<void> {
  const db = await open();
  const tx = db.transaction(['worlds', 'meta'], 'readwrite');
  tx.objectStore('worlds').put(save, save.cfg.id);
  tx.objectStore('meta').put(meta, meta.id);
  await done(tx);
  db.close();
}

export async function loadWorld(id: string): Promise<SaveData | undefined> {
  const db = await open();
  const save = await get<SaveData>(db.transaction('worlds').objectStore('worlds'), id);
  db.close();
  return save;
}

export async function listWorlds(): Promise<WorldMeta[]> {
  const db = await open();
  const metas = await new Promise<WorldMeta[]>((resolve, reject) => {
    const r = db.transaction('meta').objectStore('meta').getAll();
    r.onsuccess = () => resolve(r.result as WorldMeta[]);
    r.onerror = () => reject(r.error);
  });
  db.close();
  return metas.sort((a, b) => b.lastSaved - a.lastSaved);
}

export async function deleteWorld(id: string): Promise<void> {
  const db = await open();
  const tx = db.transaction(['worlds', 'meta'], 'readwrite');
  tx.objectStore('worlds').delete(id);
  tx.objectStore('meta').delete(id);
  await done(tx);
  db.close();
}
