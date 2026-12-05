import { genId } from "../../utils/id";

const STORE = "covers";

async function openStorage(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("stcm-character-covers", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveImportedCover(png: Uint8Array): Promise<string> {
  const digest = await crypto.subtle?.digest("SHA-256", png as BufferSource);
  const id = digest ? Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("") : genId();
  const db = await openStorage();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).put(new Blob([png as BlobPart], { type: "image/png" }), id);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    return id;
  } finally {
    db.close();
  }
}

export async function loadImportedCover(id: string): Promise<Blob | undefined> {
  const db = await openStorage();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(id);
      request.onsuccess = () => resolve(request.result instanceof Blob ? request.result : undefined);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
