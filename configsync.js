/* ==========================================================================
   Sincronización de la configuración con un JSON en una carpeta elegida
   (p. ej. una carpeta sincronizada con Dropbox, Drive o MEGA). Compartido por newtab y options.

   - Exporta solo (2 s después del último cambio) setups, alarmas y preferencias;
     las claves de API solo si se marca «Incluir claves». Nunca cuentas ni tokens.
   - Importa al abrir el dashboard (y al volver a la pestaña) si el archivo lo
     guardó otro PC y su contenido es distinto; guarda copia para deshacer.
   - El handle de la carpeta va en IndexedDB; Chrome puede pedir de nuevo el
     permiso tras reiniciar: entonces hace falta un clic («Reconectar»).
   ========================================================================== */
const ConfigSync = (() => {
  const FILE = "dashboard-config.json";
  const META_KEY = "syncMeta";     // { deviceId, deviceName, auto, includeSecrets, lastHash, lastExportAt, lastImportAt, lastError }
  const BACKUP_KEY = "syncBackup"; // copia previa a la última importación (para deshacer)
  const CONFIG_KEYS = ["setups", "layout", "clockAlarms", "wide", "alertPrefs", "timeFormat", "taskTimes"];
  const SECRET_KEYS = ["jira", "jenkins", "newrelic", "sentry", "github", "garmin", "spotify"];
  const SYNC_KEYS = ["theme"]; // chrome.storage.sync

  /* ---------- IndexedDB: handle de la carpeta ---------- */
  const idb = () => new Promise((res, rej) => {
    const r = indexedDB.open("dash-sync", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  async function idbGet(k) {
    const db = await idb();
    return new Promise((res) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); });
  }
  async function idbSet(k, v) {
    const db = await idb();
    return new Promise((res, rej) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }

  /* ---------- Meta ---------- */
  const local = {
    get: (k) => new Promise((r) => chrome.storage.local.get(k, r)),
    set: (o) => new Promise((r) => chrome.storage.local.set(o, r))
  };
  async function meta() {
    const m = (await local.get(META_KEY))[META_KEY] || {};
    if (!m.deviceId) {
      m.deviceId = Math.random().toString(36).slice(2, 10);
      m.deviceName = m.deviceName || `PC-${m.deviceId.slice(0, 4)}`;
      m.auto = true;
      await local.set({ [META_KEY]: m });
    }
    return m;
  }
  async function setMeta(patch) {
    const m = { ...(await meta()), ...patch };
    await local.set({ [META_KEY]: m });
    return m;
  }

  /* ---------- Carpeta y permisos ---------- */
  async function dir() { return idbGet("dir"); }
  async function permission(h, ask = false) {
    h ||= await dir();
    if (!h) return "none";
    const opts = { mode: "readwrite" };
    let p = await h.queryPermission(opts);
    if (p !== "granted" && ask) p = await h.requestPermission(opts);
    return p; // "granted" | "prompt" | "denied"
  }
  /** Selector de carpeta (necesita un clic del usuario). */
  async function chooseDir() {
    const h = await showDirectoryPicker({ id: "dash-sync", mode: "readwrite", startIn: "documents" });
    await idbSet("dir", h);
    return h;
  }
  async function status() {
    const h = await dir();
    const m = await meta();
    return { folder: h?.name || "", permission: await permission(h), ...m };
  }

  /* ---------- Contenido ---------- */
  async function hash(obj) {
    const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(JSON.stringify(obj)));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  async function snapshot(includeSecrets) {
    const data = await local.get(CONFIG_KEYS);
    const sync = await new Promise((r) => chrome.storage.sync.get(SYNC_KEYS, r));
    const out = { data: { ...data, ...sync } };
    if (includeSecrets) out.secrets = await local.get(SECRET_KEYS);
    return out;
  }
  const contentHash = (s) => hash({ data: s.data, secrets: s.secrets || null });

  async function buildFile() {
    const m = await meta();
    const snap = await snapshot(m.includeSecrets);
    return { app: "chrome-dashboard", v: 1, savedAt: Date.now(), device: { id: m.deviceId, name: m.deviceName }, ...snap, hash: await contentHash(snap) };
  }

  /* ---------- Exportar ---------- */
  async function exportNow({ force = false } = {}) {
    const h = await dir();
    if (!h) return { ok: false, reason: "no_folder" };
    if ((await permission(h)) !== "granted") return { ok: false, reason: "permission" };
    const file = await buildFile();
    const m = await meta();
    if (!force && file.hash === m.lastHash) return { ok: true, skipped: true };
    try {
      const fh = await h.getFileHandle(FILE, { create: true });
      const w = await fh.createWritable();
      await w.write(JSON.stringify(file, null, 2));
      await w.close();
      await setMeta({ lastHash: file.hash, lastExportAt: file.savedAt, lastError: "" });
      return { ok: true, file };
    } catch (e) {
      await setMeta({ lastError: e.message });
      return { ok: false, reason: "write", error: e.message };
    }
  }

  /* ---------- Importar ---------- */
  async function readFile() {
    const h = await dir();
    if (!h) return { reason: "no_folder" };
    if ((await permission(h)) !== "granted") return { reason: "permission" };
    try {
      const f = await (await h.getFileHandle(FILE)).getFile();
      return { file: JSON.parse(await f.text()) };
    } catch (e) {
      return { reason: e.name === "NotFoundError" ? "no_file" : "read", error: e.message };
    }
  }

  function validate(file) {
    if (!file || file.app !== "chrome-dashboard" || !file.data || typeof file.data !== "object") throw new Error("No es un archivo de configuración del dashboard.");
  }

  /** Aplica un archivo (guarda antes una copia para deshacer). */
  async function apply(file) {
    validate(file);
    const backup = await snapshot(true);
    await local.set({ [BACKUP_KEY]: { at: Date.now(), ...backup } });
    const { theme, ...data } = file.data;
    const set = {};
    for (const k of CONFIG_KEYS) if (k in data) set[k] = data[k];
    if (file.secrets) for (const k of SECRET_KEYS) if (file.secrets[k]) set[k] = file.secrets[k];
    // Hash antes de escribir: los onChanged que provoca la importación no deben re-exportar
    const snapHash = file.hash || (await contentHash({ data: file.data, secrets: file.secrets }));
    await setMeta({ lastHash: snapHash, lastImportAt: Date.now(), lastImportFrom: file.device?.name || "", lastError: "" });
    await local.set(set);
    if (theme) await new Promise((r) => chrome.storage.sync.set({ theme }, r));
    return set;
  }

  async function undo() {
    const b = (await local.get(BACKUP_KEY))[BACKUP_KEY];
    if (!b) return false;
    const set = { ...b.data };
    delete set.theme;
    if (b.secrets) Object.assign(set, b.secrets);
    await local.set(set);
    if (b.data.theme) await new Promise((r) => chrome.storage.sync.set({ theme: b.data.theme }, r));
    await setMeta({ lastHash: "" }); // que el siguiente cambio se exporte
    return true;
  }

  /** ¿Hay en la carpeta una configuración de otro PC distinta de la que tengo? */
  async function pending() {
    const m = await meta();
    if (!m.auto) return null;
    const { file } = await readFile();
    if (!file?.data || file.device?.id === m.deviceId || file.hash === m.lastHash) return null;
    // Si yo tengo cambios sin exportar más recientes que el archivo, ganan los míos
    if ((m.lastExportAt || 0) > file.savedAt) return null;
    return file;
  }

  /* ---------- Auto-exportar al cambiar la configuración ---------- */
  let timer = null;
  function watch(onResult) {
    chrome.storage.onChanged.addListener(async (ch, area) => {
      const keys = Object.keys(ch);
      const m = await meta();
      const relevant = area === "sync" ? keys.some((k) => SYNC_KEYS.includes(k))
        : keys.some((k) => CONFIG_KEYS.includes(k) || (m.includeSecrets && SECRET_KEYS.includes(k)));
      if (!relevant || !m.auto) return;
      clearTimeout(timer);
      timer = setTimeout(async () => onResult?.(await exportNow()), 2000);
    });
  }

  /** Descarga manual (sin carpeta). */
  async function download() {
    const file = await buildFile();
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: FILE });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return { FILE, META_KEY, meta, setMeta, dir, chooseDir, permission, status, exportNow, readFile, apply, undo, pending, watch, download, validate };
})();

self.ConfigSync = ConfigSync;
