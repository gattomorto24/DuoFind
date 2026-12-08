const EVA_ARCHIVE_DB = "ebay-vinted-archive";
const EVA_ARCHIVE_STORE = "images";

function evaOpenArchiveDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(EVA_ARCHIVE_DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(EVA_ARCHIVE_STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function evaStoreArchiveImages(entries, prefix) {
  const prepared = [];
  for (const [path, entry] of entries) {
    if (!/\.(?:jpe?g|png|webp|gif)$/i.test(path)) continue;
    prepared.push([path, await evaArchiveEntryBlob(entry)]);
  }
  const db = await evaOpenArchiveDB();
  const mapping = new Map();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(EVA_ARCHIVE_STORE, "readwrite");
    const store = tx.objectStore(EVA_ARCHIVE_STORE);
    for (const [path, blob] of prepared) {
      const key = `${prefix}:${path}`;
      store.put(blob, key); mapping.set(path, key);
    }
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  db.close();
  return mapping;
}

async function evaArchiveEntryBlob(entry) {
  if (entry instanceof Blob) return entry;
  if (entry?.blob) return entry.blob();
  if (entry?.arrayBuffer) return new Blob([await entry.arrayBuffer()], { type: entry.type || "" });
  return entry;
}

async function evaClearArchiveImages() {
  const db = await evaOpenArchiveDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(EVA_ARCHIVE_STORE, "readwrite");
    tx.objectStore(EVA_ARCHIVE_STORE).clear();
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
  });
  db.close();
}
