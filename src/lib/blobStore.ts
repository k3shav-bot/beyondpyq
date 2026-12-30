const DB_NAME = 'folio-vault-blobs';
const STORE_NAME = 'blobs';
const DB_VERSION = 1;

interface StoredBlobRecord {
  id: string;
  blob: Blob;
  name: string;
  mimeType: string;
  sizeBytes: number;
  storedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openBlobDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function saveLocalBlob(id: string, file: File | Blob, name: string): Promise<void> {
  const db = await openBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const record: StoredBlobRecord = {
      id,
      blob: file,
      name,
      mimeType: file.type || 'application/octet-stream',
      sizeBytes: file.size,
      storedAt: Date.now(),
    };
    store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getLocalBlob(id: string): Promise<Blob | null> {
  if (!id) return null;
  const db = await openBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => {
      const record = req.result as StoredBlobRecord | undefined;
      resolve(record ? record.blob : null);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function hasLocalBlobRecord(id: string): Promise<boolean> {
  if (!id) return false;
  const db = await openBlobDb();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getKey(id);
    req.onsuccess = () => resolve(req.result !== undefined);
    req.onerror = () => resolve(false);
  });
}

export async function deleteLocalBlob(id: string): Promise<void> {
  if (!id) return;
  const db = await openBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getTotalLocalBlobBytes(): Promise<number> {
  try {
    const db = await openBlobDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const records = (req.result || []) as StoredBlobRecord[];
        resolve(records.reduce((acc, r) => acc + (r.sizeBytes || 0), 0));
      };
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export async function getStorageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
  availableBytes: number;
} | null> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      const usageBytes = est.usage || 0;
      const quotaBytes = est.quota || 0;
      return {
        usageBytes,
        quotaBytes,
        availableBytes: Math.max(0, quotaBytes - usageBytes),
      };
    }
  } catch {
    // ignore
  }
  return null;
}

