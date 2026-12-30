// Penyimpanan lokal di browser (IndexedDB). Tidak ada data yang dikirim ke server.

const DB_NAME = "harvest-moon-web";
const DB_VERSION = 2;
const STORES = ["game", "bios", "mods"];

function openDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("Browser ini tidak mendukung IndexedDB."));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Gagal membuka IndexedDB."));
  });
}

async function withStore(store, mode, action) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = action(tx.objectStore(store));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error || new Error("Gagal mengakses penyimpanan browser."));
      tx.onabort = () => reject(tx.error || new Error("Penyimpanan browser dibatalkan."));
    });
  } finally {
    db.close();
  }
}

export const getGame = () => withStore("game", "readonly", (store) => store.get("current"));
export const saveGame = (record) => withStore("game", "readwrite", (store) => store.put(record, "current"));
export const deleteGame = () => withStore("game", "readwrite", (store) => store.delete("current"));

export const getBios = () => withStore("bios", "readonly", (store) => store.get("current"));
export const saveBios = (record) => withStore("bios", "readwrite", (store) => store.put(record, "current"));
export const deleteBios = () => withStore("bios", "readwrite", (store) => store.delete("current"));

// Mod pengguna: setiap mod disimpan dengan id sendiri di store "mods".
export const listMods = async () => {
  const all = await withStore("mods", "readonly", (store) => store.getAll());
  return Array.isArray(all) ? all.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0)) : [];
};
export const putMod = (record) => withStore("mods", "readwrite", (store) => store.put(record, record.id));
export const deleteModById = (id) => withStore("mods", "readwrite", (store) => store.delete(id));
