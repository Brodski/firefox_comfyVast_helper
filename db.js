const DB_NAME = "image-tray";
const DB_VERSION = 2;
const META = "images";
const BLOBS = "blobs";
const THUMBS = "thumbnails";

let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "id" });
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS);
      if (!db.objectStoreNames.contains(THUMBS)) db.createObjectStore(THUMBS);
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

function compareImages(a, b) {
  const ao = Number.isFinite(a.order) ? a.order : null;
  const bo = Number.isFinite(b.order) ? b.order : null;
  if (ao != null && bo != null && ao !== bo) return ao - bo;
  return a.addedAt - b.addedAt || String(a.id).localeCompare(String(b.id));
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = (event) => {
      event.preventDefault();
      reject(transaction.error);
    };
    transaction.onabort = (event) => {
      event.preventDefault();
      reject(transaction.error || new Error("Transaction aborted"));
    };
  });
}

const imageTrayDb = {
  async listImages() {
    const db = await openDb();
    const rows = await new Promise((resolve, reject) => {
      const transaction = db.transaction(META, "readonly");
      const request = transaction.objectStore(META).getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = (event) => {
        event.preventDefault();
        reject(request.error);
      };
    });
    return rows.sort(compareImages);
  },

  async saveOrder(ordered) {
    const db = await openDb();
    const transaction = db.transaction(META, "readwrite");
    const done = transactionDone(transaction);
    const store = transaction.objectStore(META);
    for (const entry of ordered) store.put(entry);
    await done;
  },

  async addImage(meta, blob) {
    const db = await openDb();
    const transaction = db.transaction([META, BLOBS], "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(META).put(meta);
    transaction.objectStore(BLOBS).put(blob, meta.id);
    await done;
  },

  async removeImage(id) {
    const db = await openDb();
    const transaction = db.transaction([META, BLOBS, THUMBS], "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(META).delete(id);
    transaction.objectStore(BLOBS).delete(id);
    transaction.objectStore(THUMBS).delete(id);
    await done;
  },

  async getThumbnail(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(THUMBS, "readonly");
      const request = transaction.objectStore(THUMBS).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = (event) => {
        event.preventDefault();
        reject(request.error);
      };
    });
  },

  async putThumbnail(id, blob) {
    const db = await openDb();
    const transaction = db.transaction(THUMBS, "readwrite");
    const done = transactionDone(transaction);
    transaction.objectStore(THUMBS).put(blob, id);
    await done;
  },

  async getBlob(id) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(BLOBS, "readonly");
      const request = transaction.objectStore(BLOBS).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = (event) => {
        event.preventDefault();
        reject(request.error);
      };
    });
  },
};
