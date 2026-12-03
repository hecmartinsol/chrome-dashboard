/* ==========================================================================
   Dashboard — nueva pestaña (MV3)
   Grid de tarjetas (Gridstack) arrastrables / redimensionables, varias
   instancias por tipo: Clima · Agenda · Correo · Tareas. Multi-cuenta.
   ========================================================================== */

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CAL = "https://www.googleapis.com/calendar/v3";
const TASKS = "https://tasks.googleapis.com/tasks/v1";

// Enlaces a Gmail/Calendar de una cuenta concreta. Ojo: /mail/u/<email>/ da "Temporary Error (404)";
// ?authuser=<email> sí funciona y Google lo redirige al índice /u/N/ correcto.
const authUser = (acc) => (acc ? `?authuser=${encodeURIComponent(acc.email)}` : "");
const gmailUrl = (acc, hash = "inbox") => `https://mail.google.com/mail/${authUser(acc)}#${hash}`;
const calendarUrl = (acc) => `https://calendar.google.com/calendar/r/day${authUser(acc)}`;
/** Añade authuser a un enlace de Google (Meet, evento de Calendar…) para abrirlo con la cuenta correcta. */
function withAuthUser(url, acc) {
  if (!url || !acc) return url;
  try {
    const u = new URL(url);
    if (!/(^|\.)google\.com$/.test(u.hostname)) return url; // Zoom/Teams: tal cual
    u.searchParams.set("authuser", acc.email);
    return u.toString();
  } catch (_) { return url; }
}

const POLL_MS = 60 * 1000;
const HOUR_PX = 52;
const LOCALE = "es-ES";
const GRID_FINE = 2;       // rejilla fina: 24 columnas y medias filas (los tamaños de WIDGET_TYPES van en la escala clásica de 12)
const GRID_COLS = 12 * GRID_FINE;
const GRID_ROWS = 13 * GRID_FINE;      // filas que ocupan el alto de la ventana en el diseño por defecto
const GRID_GAP = 8;        // margen de Gridstack (gap visual = 2x)

const $ = (id) => document.getElementById(id);
const icon = (name, cls = "icon") => `<svg class="${cls}"><use href="#i-${name}"/></svg>`;

const state = {
  accounts: [],
  theme: "light",
  layout: [],              // [{ id, type, x, y, w, h, config }]
  widgets: new Map(),      // id -> Widget
  grid: null,
  lastSync: 0,
  tick: 0
};

const bus = new EventTarget();
const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

/* ==========================================================================
   Utils
   ========================================================================== */
const storage = {
  get: (area, keys) => new Promise((r) => chrome.storage[area].get(keys, r)),
  set: (area, obj) => new Promise((r) => chrome.storage[area].set(obj, r))
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function decodeEntities(s) {
  const t = document.createElement("textarea");
  t.innerHTML = s || "";
  return t.value;
}

function hueFor(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

function initials(name) {
  const clean = String(name || "?").replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

const avatar = (name, hueKey, extra = "") =>
  `<span class="avatar ${extra}" style="--h:${hueFor(hueKey || name)}">${esc(initials(name))}</span>`;

function startOfDay(offset = 0) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
const pad = (n) => String(n).padStart(2, "0");
/* Formato de hora global (Opciones → General o ⚙ del reloj): "24" (por defecto) o "12" */
let TIME12 = false;
const ampm = (h) => (h < 12 ? "am" : "pm");
const fmtHM = (h, m) => (TIME12 ? `${h % 12 || 12}:${pad(m)} ${ampm(h)}` : `${pad(h)}:${pad(m)}`);
const fmtHour = (h) => (TIME12 ? `${h % 12 || 12} ${ampm(h)}` : `${pad(h)}:00`);
const fmtTime = (d) => fmtHM(d.getHours(), d.getMinutes());
/** "HH:MM" guardado → texto en el formato elegido. */
const fmtHMs = (s) => { const [h, m] = String(s || "").split(":").map(Number); return Number.isFinite(h) ? fmtHM(h, m || 0) : s || ""; };

/**
 * Selector de hora propio (el <input type="time"> sigue el idioma del navegador
 * y no respeta el ajuste 12/24 h). Un <input type="hidden" class="cls"> guarda
 * "HH:MM" y recibe eventos input/change, así que se lee con .value como antes.
 */
function timeFieldHtml(cls, value, attrs = "") {
  const [h, m] = String(value || "00:00").split(":").map(Number);
  const mins = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), m || 0])].sort((a, b) => a - b);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  return `<span class="tfield">
    <input type="hidden" class="${cls}" value="${pad(h || 0)}:${pad(m || 0)}" ${attrs} />
    <select data-tf="h" aria-label="Hora">${hours.map((x) => `<option value="${x}"${x === h ? " selected" : ""}>${TIME12 ? `${x % 12 || 12} ${ampm(x)}` : pad(x)}</option>`).join("")}</select>
    <span class="tfield-sep">:</span>
    <select data-tf="m" aria-label="Minutos">${mins.map((x) => `<option value="${x}"${x === m ? " selected" : ""}>${pad(x)}</option>`).join("")}</select>
  </span>`;
}
document.addEventListener("change", (e) => {
  const f = e.target.closest?.(".tfield");
  if (!f || !e.target.matches("select[data-tf]")) return;
  const hid = f.querySelector("input[type=hidden]");
  hid.value = `${pad(f.querySelector('[data-tf="h"]').value)}:${pad(f.querySelector('[data-tf="m"]').value)}`;
  hid.dispatchEvent(new Event("input", { bubbles: true }));
  hid.dispatchEvent(new Event("change", { bubbles: true }));
});
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Mini calendario de un mes, empezando en lunes. Días con data-mcal-day="YYYY-MM-DD"; flechas con data-mcal-nav="-1|1". */
function miniCalHtml(month, selected = "") {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const today = ymd(new Date());
  const days = Array.from({ length: 42 }, (_, i) => {
    const d = addDays(start, i), k = ymd(d);
    const cls = ["mcal-d", d.getMonth() !== month.getMonth() && "is-out", k === today && "is-today", k === selected && "is-sel", [0, 6].includes(d.getDay()) && "is-we"].filter(Boolean).join(" ");
    return `<button type="button" class="${cls}" data-mcal-day="${k}">${d.getDate()}</button>`;
  }).join("");
  return `
    <div class="mcal-head">
      <button type="button" class="btn btn-ghost icon-only sm" data-mcal-nav="-1" aria-label="Mes anterior">${icon("chevron-left")}</button>
      <span class="mcal-title">${capitalize(first.toLocaleDateString(LOCALE, { month: "long", year: "numeric" }))}</span>
      <button type="button" class="btn btn-ghost icon-only sm" data-mcal-nav="1" aria-label="Mes siguiente">${icon("chevron-right")}</button>
    </div>
    <div class="mcal-grid">${"LMXJVSD".split("").map((l) => `<span class="mcal-wd">${l}</span>`).join("")}${days}</div>`;
}
const uid = (type) => `${type}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const accountById = (id) => state.accounts.find((a) => a.id === id);
const multiAccount = () => state.accounts.length > 1;

function skeletonRows(n, withAvatar = true) {
  return Array.from({ length: n }, (_, i) => `
    <div class="skeleton-row">
      ${withAvatar ? '<div class="skeleton skeleton-avatar"></div>' : '<div class="skeleton" style="width:18px;height:18px;border-radius:50%"></div>'}
      <div class="skeleton-stack">
        <div class="skeleton skeleton-line" style="width:${45 + ((i * 17) % 30)}%"></div>
        <div class="skeleton skeleton-line" style="width:${70 + ((i * 11) % 25)}%"></div>
      </div>
    </div>`).join("");
}

function emptyState(iconName, title, sub = "", action = "") {
  return `
    <div class="empty">
      <span class="empty-icon">${icon(iconName)}</span>
      <div><div class="empty-title">${esc(title)}</div>${sub ? `<div>${esc(sub)}</div>` : ""}</div>
      ${action}
    </div>`;
}

const needsAccountState = (iconName, what) =>
  emptyState(iconName, "Sin cuenta conectada", `Conecta Google para ver ${what}.`,
    '<button class="btn btn-primary sm" data-action="connect">Conectar Google</button>');

function accountAlerts(failed) {
  return failed.map((acc) => `
    <div class="inline-alert">
      ${icon("alert")}
      <span>${esc(acc.email)}: ${acc.needsAuth ? "sesión caducada" : "no se pudo cargar"}</span>
      ${acc.needsAuth ? `<button class="link-btn" data-action="reconnect" data-account="${esc(acc.id)}">Reconectar</button>` : ""}
    </div>`).join("");
}

/* ==========================================================================
   Feedback: errores, toast, sync
   ========================================================================== */
function showError(msg) {
  $("errorText").textContent = msg;
  $("error").hidden = false;
}
function hideError() { $("error").hidden = true; }
$("btnErrorClose").addEventListener("click", hideError);

let toastTimer = null;
function toast(msg, actionLabel, onAction) {
  const el = $("toast");
  $("toastText").textContent = msg;
  const btn = $("toastAction");
  btn.hidden = !actionLabel;
  btn.textContent = actionLabel || "";
  btn.onclick = () => { el.hidden = true; onAction?.(); };
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 6000);
}

let busy = 0;
function setSync(kind) {
  const el = $("sync");
  const label = $("syncLabel");
  if (kind === "busy") busy++;
  if (kind === "done") busy = Math.max(0, busy - 1);

  if (!state.accounts.length) { el.dataset.state = "idle"; label.textContent = "Sin conectar"; return; }
  if (busy > 0) { el.dataset.state = "busy"; label.textContent = "Sincronizando…"; $("btnRefresh").classList.add("spinning"); return; }
  $("btnRefresh").classList.remove("spinning");
  if (state.accounts.some((a) => a.needsAuth)) { el.dataset.state = "error"; label.textContent = "Revisa tus cuentas"; return; }
  if (kind === "done") state.lastSync = Date.now();
  el.dataset.state = "ok";
  label.textContent = state.lastSync ? `Actualizado ${fmtTime(new Date(state.lastSync))}` : "Conectado";
}

async function tracked(fn) {
  setSync("busy");
  try { return await fn(); } finally { setSync("done"); }
}

/* ==========================================================================
   Tema + saludo
   ========================================================================== */
function applyTheme() {
  document.documentElement.setAttribute("data-theme", state.theme);
  chrome.storage.sync.set({ theme: state.theme });
}
/* Modo privacidad: difumina el contenido de las tarjetas (para compartir pantalla) */
function applyPrivacy(on) {
  document.documentElement.classList.toggle("is-private", on);
  $("btnPrivacy").setAttribute("aria-pressed", String(on));
  $("btnPrivacy").title = on ? "Salir del modo privacidad (Alt+P)" : "Modo privacidad (Alt+P)";
}
function togglePrivacy() {
  const on = !document.documentElement.classList.contains("is-private");
  applyPrivacy(on);
  chrome.storage.local.set({ privacy: on });
  if (on) closePopovers();
}
$("btnPrivacy").addEventListener("click", togglePrivacy);
document.addEventListener("keydown", (e) => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyP") { e.preventDefault(); togglePrivacy(); }
});
// Se aplica cuanto antes para que no se vea nada al abrir la pestaña
chrome.storage.local.get("privacy", ({ privacy }) => applyPrivacy(!!privacy));

/* Ancho completo: sin el máximo de 1680 px y con margen mínimo (Alt+W) */
function applyWide(on) {
  document.documentElement.classList.toggle("is-wide", on);
  $("btnWide").setAttribute("aria-pressed", String(on));
  $("btnWide").title = on ? "Ancho normal (Alt+W)" : "Ancho completo (Alt+W)";
  // Gridstack recalcula columnas al cambiar el ancho del contenedor
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
}
function toggleWide() {
  const on = !document.documentElement.classList.contains("is-wide");
  applyWide(on);
  chrome.storage.local.set({ wide: on });
}
$("btnWide").addEventListener("click", toggleWide);
document.addEventListener("keydown", (e) => {
  if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === "KeyW") { e.preventDefault(); toggleWide(); }
});
chrome.storage.local.get("wide", ({ wide }) => applyWide(!!wide));

/* Contador de pestañas nuevas abiertas hoy (lo usa la tarjeta «You should be working») */
chrome.storage.local.get("tabOpens", ({ tabOpens }) => {
  const today = ymd(new Date());
  chrome.storage.local.set({ tabOpens: { date: today, n: tabOpens?.date === today ? tabOpens.n + 1 : 1 } });
});

/* ==========================================================================
   Sincronización de la configuración (configsync.js): botón de estado,
   importar al abrir / al volver a la pestaña y exportar en cada cambio.
   ========================================================================== */
const SyncUI = (() => {
  const btn = $("btnSync");
  async function refresh(extra) {
    const s = await ConfigSync.status();
    btn.hidden = !s.folder;
    if (!s.folder) return;
    const st = s.permission !== "granted" ? "perm" : s.lastError ? "error" : s.auto ? "ok" : "paused";
    btn.dataset.state = st;
    const when = (t) => (t ? relTime(t) : "nunca");
    btn.title = st === "perm" ? `Chrome pide permiso de nuevo para la carpeta «${s.folder}». Clic para reconectar.`
      : st === "error" ? `Error al sincronizar: ${s.lastError}. Clic para reintentar.`
      : `Sincronizado con «${s.folder}/${ConfigSync.FILE}» como ${s.deviceName}${s.auto ? "" : " (automático en pausa)"}\nExportado: ${when(s.lastExportAt)} · Importado: ${when(s.lastImportAt)}${s.lastImportFrom ? ` de ${s.lastImportFrom}` : ""}\nClic: exportar ahora`;
    if (extra) toast(extra);
  }

  async function checkImport() {
    try {
      const file = await ConfigSync.pending();
      if (!file) return;
      importing = true;
      await ConfigSync.apply(file);
      sessionStorage.setItem("syncImported", JSON.stringify({ from: file.device?.name || "otro PC", at: file.savedAt }));
      location.reload();
    } catch (e) { console.warn("sync import", e); }
  }

  btn.addEventListener("click", async () => {
    const s = await ConfigSync.status();
    if (s.permission !== "granted") {
      const p = await ConfigSync.permission(null, true);
      if (p !== "granted") return toast("Sin permiso para la carpeta: elígela de nuevo en Configuración → Sincronización.");
      await checkImport();
      const r = await ConfigSync.exportNow();
      return refresh(r.ok ? "Carpeta reconectada y configuración sincronizada." : "");
    }
    const r = await ConfigSync.exportNow({ force: true });
    refresh(r.ok ? "Configuración exportada." : `No se pudo exportar (${r.error || r.reason}).`);
  });

  // Aviso de lo importado antes de recargar, con deshacer
  const imp = sessionStorage.getItem("syncImported");
  if (imp) {
    sessionStorage.removeItem("syncImported");
    const { from } = JSON.parse(imp);
    setTimeout(() => toast(`Configuración importada de ${from}`, "Deshacer", async () => { await ConfigSync.undo(); location.reload(); }), 600);
  }

  ConfigSync.watch(() => refresh());
  let importing = false;
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area !== "local" || !ch[ConfigSync.META_KEY]) return;
    const { oldValue: o, newValue: n } = ch[ConfigSync.META_KEY];
    // Otra pestaña importó: recargar para no pisar lo importado con el diseño que hay en memoria
    if (!importing && n?.lastImportAt && n.lastImportAt !== o?.lastImportAt) return setTimeout(() => location.reload(), 300);
    refresh();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkImport(); });
  refresh();
  checkImport();
  return { refresh };
})();

/* ==========================================================================
   Avisos a pantalla completa: lo que sale como notificación de Chrome (Jenkins,
   New Relic, Sentry, Agenda, alarmas y temporizador) se muestra también aquí.
   Cola compartida en storage.local (dashAlerts); cerrar aquí lo quita en todas las pestañas.
   ========================================================================== */
const DashAlert = (() => {
  const KIND = { jk: "Jenkins", nr: "New Relic", se: "Sentry", ev: "Agenda", ck: "Hora" };
  const seen = new Set();
  let dlg = null;

  function beep() {
    try {
      const ac = new AudioContext();
      [0, 0.28, 0.56].forEach((t) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = "sine";
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, ac.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.25, ac.currentTime + t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t + 0.22);
        o.connect(g).connect(ac.destination);
        o.start(ac.currentTime + t);
        o.stop(ac.currentTime + t + 0.24);
      });
      setTimeout(() => ac.close(), 1200);
    } catch (_) { /* sin audio */ }
  }

  function ensureDialog() {
    if (dlg) return dlg;
    dlg = document.createElement("dialog");
    dlg.className = "dash-alert";
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); dismiss(null); });
    dlg.addEventListener("click", (e) => {
      const b = e.target.closest("[data-da]");
      if (!b) return;
      const id = b.dataset.id;
      const a = current.find((x) => x.id === id);
      if (b.dataset.da === "open" && a?.url) chrome.tabs.create({ url: a.url });
      if (b.dataset.da === "snooze" && a) {
        const label = a.title.replace(/^\S+\s+/, "");
        chrome.storage.local.set({ clockTimer: { mode: "timer", label: `${label} (pospuesta)`, start: Date.now(), dur: 5 * 60e3, end: Date.now() + 5 * 60e3 } });
        toast("Te vuelvo a avisar en 5 minutos");
      }
      dismiss(b.dataset.da === "all" ? null : [id]);
    });
    document.body.append(dlg);
    return dlg;
  }

  let current = [];
  let toasts = [];
  function dismiss(ids) {
    (ids || current.map((a) => a.id)).forEach((id) => chrome.notifications.clear(id));
    dismissDashAlerts(ids);
  }

  const acts = (a, primaryClose) => `
    ${a.url ? `<button class="btn btn-primary" data-da="open" data-id="${esc(a.id)}">${icon("arrow-up-right")}Abrir</button>` : ""}
    ${a.kind === "ck" && /^⏰/.test(a.title) ? `<button class="btn" data-da="snooze" data-id="${esc(a.id)}">${icon("alarm")}Posponer 5 min</button>` : ""}
    <button class="btn${a.url || !primaryClose ? "" : " btn-primary"}" data-da="close" data-id="${esc(a.id)}">Cerrar</button>`;

  /* Toasts: avisos discretos abajo a la derecha que se cierran solos */
  let box = null;
  const TOAST_MS = 20e3;
  function ensureBox() {
    if (box) return box;
    box = document.createElement("div");
    box.className = "da-toasts";
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-da]");
      if (!b) return;
      const a = toasts.find((x) => x.id === b.dataset.id);
      if (b.dataset.da === "open" && a?.url) chrome.tabs.create({ url: a.url });
      if (b.dataset.da === "snooze" && a) {
        const label = a.title.replace(/^\S+\s+/, "");
        chrome.storage.local.set({ clockTimer: { mode: "timer", label: `${label} (pospuesta)`, start: Date.now(), dur: 5 * 60e3, end: Date.now() + 5 * 60e3 } });
      }
      dismiss([b.dataset.id]);
    });
    document.body.append(box);
    return box;
  }
  function renderToasts(list) {
    toasts = list;
    if (!list.length) { box?.replaceChildren(); return; }
    ensureBox().innerHTML = list.map((a) => `
      <section class="da-toast da-${esc(a.kind)}" style="--life:${Math.max(0, TOAST_MS - (Date.now() - a.ts))}ms">
        <div class="da-kind">${esc(ALERT_KINDS[a.pref] || KIND[a.kind] || "Aviso")} · ${esc(relTime(a.ts))}</div>
        <div class="da-title">${esc(a.title)}</div>
        ${a.message ? `<div class="da-msg">${esc(a.message)}</div>` : ""}
        <div class="da-acts">${acts(a, false)}</div>
      </section>`).join("");
    list.forEach((a) => {
      const left = TOAST_MS - (Date.now() - a.ts);
      if (left <= 0) dismissDashAlerts([a.id]);
      else setTimeout(() => { if (toasts.some((x) => x.id === a.id)) dismissDashAlerts([a.id]); }, left);
    });
  }

  function render(list) {
    const now = Date.now();
    const all = (list || []).filter((a) => now - a.ts < 3 * 3600e3).sort((a, b) => b.ts - a.ts);
    const fresh = all.filter((a) => !seen.has(a.id));
    all.forEach((a) => seen.add(a.id));
    if (fresh.some((a) => a.sound !== false) && !document.hidden) beep();
    renderToasts(all.filter((a) => a.screen === "toast"));
    current = all.filter((a) => a.screen !== "toast");
    if (!current.length) { if (dlg?.open) dlg.close(); return; }
    const d = ensureDialog();
    d.innerHTML = `
      <div class="da-stack">
        ${current.map((a, i) => `
          <section class="da-card da-${esc(a.kind)}${i ? " is-older" : ""}">
            <div class="da-kind">${esc(ALERT_KINDS[a.pref] || KIND[a.kind] || "Aviso")} · ${esc(relTime(a.ts))}</div>
            <h2 class="da-title">${esc(a.title)}</h2>
            <p class="da-msg">${esc(a.message || "")}</p>
            ${a.context ? `<p class="da-ctx">${esc(a.context)}</p>` : ""}
            <div class="da-acts">${acts(a, true)}</div>
          </section>`).join("")}
        ${current.length > 1 ? `<button class="btn btn-ghost da-all" data-da="all">Cerrar todos (${current.length})</button>` : ""}
      </div>`;
    if (!d.open) d.showModal();
    d.querySelector(".da-acts .btn")?.focus();
  }

  chrome.storage.local.get(DASH_ALERTS_KEY, (o) => render(o[DASH_ALERTS_KEY]));
  chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch[DASH_ALERTS_KEY]) render(ch[DASH_ALERTS_KEY].newValue); });
  // Al volver a la pestaña: sonar si llegó algo mientras estaba oculta
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && [...current, ...toasts].some((a) => a.sound !== false && Date.now() - a.ts < 60e3)) beep();
  });
  return { render };
})();
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.privacy) applyPrivacy(!!ch.privacy.newValue); });

/* Captura del setup a PNG: página completa (scroll + unión de tramos), respetando el modo privacidad */
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const loadImg = (src) => new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = src; });

/** Devuelve un "grabber" que hace una foto de lo visible. */
async function makeGrabber() {
  const tabShot = () => new Promise((resolve, reject) => chrome.tabs.captureVisibleTab({ format: "png" }, (url) => {
    const err = chrome.runtime.lastError;
    err || !url ? reject(new Error(err?.message || "sin imagen")) : resolve(url);
  }));
  // 1) Una extensión puede capturar sus propias páginas (máx. ~2 capturas/s)
  try {
    const first = await loadImg(await tabShot());
    let used = false;
    return { delay: 600, grab: async () => (used ? loadImg(await tabShot()) : ((used = true), first)), stop() {} };
  } catch (e) {
    console.warn("captureVisibleTab", e.message);
  }
  // 2) Alternativa: compartir esta pestaña (Chrome pide confirmación) y leer fotogramas
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "browser" }, audio: false, preferCurrentTab: true, selfBrowserSurface: "include" });
  const video = Object.assign(document.createElement("video"), { srcObject: stream, muted: true });
  await video.play();
  return {
    delay: 250,
    grab: async () => {
      await nextFrame();
      const c = Object.assign(document.createElement("canvas"), { width: video.videoWidth, height: video.videoHeight });
      c.getContext("2d").drawImage(video, 0, 0);
      return c;
    },
    stop: () => stream.getTracks().forEach((t) => t.stop())
  };
}

async function captureFullPage() {
  const root = document.scrollingElement || document.documentElement;
  const prevY = root.scrollTop;
  const vh = innerHeight;
  const total = Math.max(root.scrollHeight, vh);
  root.scrollTop = 0;
  await nextFrame();
  const grabber = await makeGrabber();
  try {
    let canvas, ctx, scale;
    for (let y = 0; ; y += vh) {
      root.scrollTop = Math.min(y, total - vh);
      await nextFrame();
      if (y > 0) await wait(grabber.delay);
      const img = await grabber.grab();
      if (!canvas) {
        scale = img.height / vh; // px de imagen por px CSS (zoom / pantalla HiDPI)
        canvas = Object.assign(document.createElement("canvas"), { width: img.width, height: Math.round(total * scale) });
        ctx = canvas.getContext("2d");
      }
      ctx.drawImage(img, 0, Math.round(root.scrollTop * scale));
      if (root.scrollTop + vh >= total - 1) break;
    }
    return canvas.toDataURL("image/png");
  } finally {
    grabber.stop();
    root.scrollTop = prevY;
  }
}

$("btnShot").addEventListener("click", async () => {
  closePopovers();
  $("toast").hidden = true;
  document.documentElement.classList.add("is-capturing");
  await nextFrame();
  try {
    const url = await captureFullPage();
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const name = `dashboard-${(activeSetup()?.name || "setup").toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}` +
      `${document.documentElement.classList.contains("is-private") ? "-privado" : ""}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.png`;
    Object.assign(document.createElement("a"), { href: url, download: name }).click();
    document.documentElement.classList.remove("is-capturing");
    document.body.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 220 });
    toast(`Captura guardada: ${name}`);
  } catch (e) {
    document.documentElement.classList.remove("is-capturing");
    if (e?.name !== "NotAllowedError") showError(`No se pudo hacer la captura (${e?.message || e}).`);
  }
});

$("btnTheme").addEventListener("click", () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  applyTheme();
});

function renderGreeting() {
  const now = new Date();
  const h = now.getHours();
  $("greeting").textContent = h < 6 ? "Buenas noches" : h < 13 ? "Buenos días" : h < 21 ? "Buenas tardes" : "Buenas noches";
  const date = now.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" });
  $("today").textContent = `${capitalize(date)} · ${fmtTime(now)}`;
}

/* ==========================================================================
   Popovers (position: fixed, escapan del overflow de las tarjetas)
   ========================================================================== */
function closePopovers(except) {
  document.querySelectorAll(".popover").forEach((p) => {
    if (p === except || p.hidden) return;
    p.hidden = true;
    document.querySelector(`[data-popover="${p.id}"]`)?.setAttribute("aria-expanded", "false");
  });
}

function placePopover(pop, trigger) {
  const r = trigger.getBoundingClientRect();
  const vw = document.documentElement.clientWidth;
  pop.style.top = `${r.bottom + 6}px`;
  if (pop.classList.contains("popover-end")) {
    pop.style.left = "auto";
    pop.style.right = `${Math.max(8, vw - r.right)}px`;
    // Alineado a la derecha del botón no cabe (tarjeta pegada al borde izquierdo): se pega a la izquierda
    if (r.right - pop.offsetWidth < 8) {
      pop.style.right = "auto";
      pop.style.left = "8px";
    }
  } else {
    pop.style.right = "auto";
    pop.style.left = `${Math.min(r.left, vw - pop.offsetWidth - 8)}px`;
  }
  const overflow = r.bottom + 6 + pop.offsetHeight - (innerHeight - 8);
  if (overflow > 0) pop.style.top = `${Math.max(8, r.top - pop.offsetHeight - 6)}px`;
}

document.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-popover]");
  if (trigger) {
    const pop = $(trigger.dataset.popover);
    const open = pop.hidden;
    closePopovers(open ? pop : null);
    pop.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      placePopover(pop, trigger);
      pop.querySelector("input[type=text]")?.focus();
    }
    return;
  }
  if (!e.target.closest(".popover")) closePopovers();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePopovers(); });
addEventListener("resize", () => closePopovers());

/* ==========================================================================
   Cuentas
   ========================================================================== */
async function refreshAccounts() {
  state.accounts = await Auth.list();
  renderAccounts();
}

function renderAccounts() {
  const has = state.accounts.length > 0;
  $("btnLogin").hidden = has;
  $("accountsWrap").hidden = !has;
  $("authBanner").hidden = has;

  $("avatarStack").innerHTML = state.accounts.slice(0, 3)
    .map((a) => avatar(a.email, a.email, a.needsAuth ? "warn" : "")).join("");

  $("accountsList").innerHTML = state.accounts.map((a) => `
    <div class="account-row">
      ${avatar(a.email, a.email, a.needsAuth ? "warn" : "")}
      <div class="account-info">
        <div class="account-email" title="${esc(a.email)}">${esc(a.email)}</div>
        ${a.needsAuth
          ? `<div class="account-sub warn">Sesión caducada · <button class="link-btn" data-action="reconnect" data-account="${esc(a.id)}">Reconectar</button></div>`
          : `<div class="account-sub">${a.kind === "chrome" ? "Perfil de Chrome" : "Cuenta adicional"}</div>`}
      </div>
      <button class="btn btn-ghost icon-only sm row-action" data-action="remove-account" data-account="${esc(a.id)}" title="Desconectar">
        ${icon("log-out")}
      </button>
    </div>`).join("");
  setSync();
}

async function accountsChanged() {
  cache.clear();
  await refreshAccounts();
  reloadAll();
}

async function connectAccount() {
  closePopovers();
  try {
    await Auth.connect();
    hideError();
    await accountsChanged();
  } catch (e) {
    console.error("connect", e);
    if (e.code === "no_web_client" || (e.code === "chrome_denied" && state.accounts.length)) {
      showError("Para añadir cuentas que no sean la del perfil de Chrome, configura un Client ID web en Configuración.");
    } else if (e.code === "flow_failed" && state.accounts.length) {
      // Google no devuelve el error a la extensión: si fue redirect_uri_mismatch, solo lo vio el usuario
      showError(`No se completó el login. Si Google mostró "redirect_uri_mismatch", añade ${Auth.redirectUrl()} como URI de redirección autorizado del client web en Google Cloud.`);
    } else if (e.code !== "flow_failed") {
      showError("No se pudo conectar con Google. Revisa el client_id en manifest.json.");
    }
  }
}

async function reconnectAccount(id) {
  const acc = accountById(id);
  if (!acc) return;
  try {
    await Auth.reconnect(acc);
    await accountsChanged();
  } catch (_) {
    showError(`No se pudo reconectar ${acc.email}.`);
  }
}

async function removeAccount(id) {
  await Auth.remove(id);
  await accountsChanged();
}

$("btnLogin").addEventListener("click", connectAccount);
$("btnLoginBanner").addEventListener("click", connectAccount);
$("btnAddAccount").addEventListener("click", connectAccount);

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action]");
  if (!el) return;
  const { action, account } = el.dataset;
  if (action === "connect") connectAccount();
  if (action === "reconnect") reconnectAccount(account);
  if (action === "remove-account") removeAccount(account);
});

/* ==========================================================================
   Capa de datos compartida (varias tarjetas del mismo tipo comparten fetch)
   ========================================================================== */
const cache = new Map();
function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.p;
  const p = fn().catch((e) => { cache.delete(key); throw e; });
  cache.set(key, { t: Date.now(), p });
  return p;
}
const invalidate = (prefix) => { for (const k of [...cache.keys()]) if (k.startsWith(prefix)) cache.delete(k); };

function parseFrom(raw) {
  const m = String(raw).match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2], email: m[2] };
  return { name: raw.trim(), email: raw.trim() };
}

function parseEventDate(v) {
  if (v.dateTime) return new Date(v.dateTime);
  const [y, m, d] = v.date.split("-").map(Number);
  return new Date(y, m - 1, d);
}

const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** "17:30 Café", "10-11 Reunión", "mañana 9h Dentista 45min", "Vacaciones todo el día" -> evento rápido */
function parseQuickEvent(text, baseDay, now = new Date()) {
  let s = ` ${String(text || "").trim()} `;
  const take = (re) => { const m = s.match(re); if (m) s = s.replace(m[0], " "); return m; };
  let day = new Date(baseDay);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  if (take(/\spasado\s+mañana\s/i)) { day = new Date(today); day.setDate(day.getDate() + 2); }
  else if (take(/\smañana\s/i)) { day = new Date(today); day.setDate(day.getDate() + 1); }
  else if (take(/\shoy\s/i)) day = new Date(today);
  const allDay = !!take(/\s(?:todo\s+el\s+d[ií]a)\s/i);
  const hm = (h, m) => (h != null && Number(h) < 24 && Number(m || 0) < 60 ? Number(h) * 60 + Number(m || 0) : null);
  let start = null, end = null;
  const range = take(/\s(?:de\s+)?(\d{1,2})(?:[:.](\d{2}))?h?\s*(?:-|–|a)\s*(\d{1,2})(?:[:.](\d{2}))?h?\s/i);
  if (range && hm(range[1], range[2]) != null && hm(range[3], range[4]) != null) {
    start = hm(range[1], range[2]); end = hm(range[3], range[4]);
    if (end <= start) end += 24 * 60;
  } else {
    if (range) s = ` ${range[0]} ${s}`;
    const one = take(/\s(?:a\s+las\s+)?(\d{1,2})[:.](\d{2})h?\s/i) || take(/\s(?:a\s+las\s+)?(\d{1,2})h\s/i);
    if (one) start = hm(one[1], one[2]);
  }
  const dur = take(/\s(\d{1,3})\s*min(?:utos?)?\s/i);
  const title = s.replace(/\s+/g, " ").trim();
  if (allDay) {
    const e = new Date(day); e.setDate(e.getDate() + 1);
    return { title, allDay: true, start: day, end: e };
  }
  if (start == null) {
    // Sin hora: siguiente media hora si es hoy, si no las 9:00
    if (+day === +today) { const n = now.getHours() * 60 + now.getMinutes(); start = Math.ceil((n + 1) / 30) * 30; }
    else start = 9 * 60;
    start = Math.min(start, 23 * 60 + 30);
  }
  if (end == null) end = start + (dur ? Number(dur[1]) : 30);
  const at = (min) => { const d = new Date(day); d.setMinutes(min); return d; };
  return { title, allDay: false, start: at(start), end: at(end) };
}

/* ---------- Correo: cuerpo a texto plano con enlaces ---------- */
function b64urlDecode(data) {
  const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder("utf-8").decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
function textToSegments(text) {
  // Recorta el hilo citado ("> ..." y "El ... escribió:")
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const cut = lines.findIndex((l, i) => /^(El|On) .{5,200}(escribió|wrote):\s*$/.test(l) || (l.startsWith(">") && lines.slice(i).every((x) => !x.trim() || x.startsWith(">"))));
  const body = (cut > 0 ? lines.slice(0, cut) : lines).join("\n");
  const out = [];
  let last = 0;
  for (const m of body.matchAll(URL_RE)) {
    if (m.index > last) out.push({ t: body.slice(last, m.index) });
    out.push({ t: m[0], href: m[0] });
    last = m.index + m[0].length;
  }
  out.push({ t: body.slice(last) });
  return out;
}

function htmlToSegments(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("style,script,head,title,meta,img,svg,.gmail_quote,blockquote,[style*='display:none'],[style*='display: none']").forEach((n) => n.remove());
  const BLOCK = /^(P|DIV|BR|TR|LI|H[1-6]|TABLE|UL|OL|SECTION|ARTICLE|HEADER|FOOTER|HR)$/;
  const out = [];
  const push = (t, href) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (!href && prev && !prev.href) prev.t += t; else out.push(href ? { t, href } : { t });
  };
  const walk = (n) => {
    if (n.nodeType === 3) { push(n.nodeValue.replace(/\s+/g, " ")); return; }
    if (n.nodeType !== 1) return;
    if (n.tagName === "A" && /^https?:/i.test(n.getAttribute("href") || "")) {
      const label = n.textContent.replace(/\s+/g, " ").trim();
      if (label) push(label, n.getAttribute("href"));
      return;
    }
    if (n.tagName === "TD") push(" ");
    if (BLOCK.test(n.tagName)) push("\n");
    n.childNodes.forEach(walk);
    if (BLOCK.test(n.tagName) && n.tagName !== "BR") push(/^(P|H[1-6]|TABLE|UL|OL)$/.test(n.tagName) ? "\n\n" : "\n");
  };
  walk(doc.body || doc.documentElement);
  // Normaliza espacios y saltos: máx. una línea en blanco seguida
  let txt = "";
  for (const seg of out) if (!seg.href) seg.t = seg.t.replace(/[ \t\u00a0]+/g, " ");
  const joined = out.map((x) => x.t).join("\u0000");
  // 1-2 saltos seguidos = cambio de línea (div); 3+ = línea en blanco (<div><br></div>, <p>)
  const norm = joined.replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\u0001").replace(/\n+/g, "\n").replace(/\u0001/g, "\n\n").replace(/^[\s\u0000]+|[\s\u0000]+$/g, (m) => m.replace(/[^\u0000]/g, ""));
  const pieces = norm.split("\u0000");
  return out.map((x, i) => ({ ...x, t: pieces[i] ?? x.t })).filter((x) => x.t);
}

/**
 * Traduce textos al español con el traductor integrado de Chrome (Translator + LanguageDetector).
 * Devuelve { source, out } (out vacío si ya está en español). Trocea textos largos por párrafos.
 */
async function translateToEs(texts, { auto = false } = {}) {
  if (!("Translator" in self)) throw new Error("Este Chrome no trae traductor integrado.");
  let source = "en";
  if ("LanguageDetector" in self) {
    try {
      const det = await LanguageDetector.create();
      source = (await det.detect(texts.join("\n").slice(0, 2000)))[0]?.detectedLanguage || "en";
    } catch (_) { /* inglés por defecto */ }
  }
  if (source === "es") return { source, out: [] };
  const avail = await Translator.availability({ sourceLanguage: source, targetLanguage: "es" });
  if (avail === "unavailable") throw new Error(`No hay traducción ${source}→es en este Chrome.`);
  if (avail !== "available" && !auto) toast("Descargando el modelo de traducción (solo la primera vez)…");
  let t;
  try { t = await Translator.create({ sourceLanguage: source, targetLanguage: "es" }); }
  catch (e) { throw new Error(/gesture/i.test(e?.message || "") ? "Hay que descargar el modelo de traducción: pulsa «Traducir» otra vez." : e?.message || "No se pudo traducir."); }
  const one = async (text) => {
    if (!text?.trim()) return text || "";
    const chunks = [];
    let cur = "";
    for (const para of text.split(/(\n{2,})/)) {
      if ((cur + para).length > 3000 && cur) { chunks.push(cur); cur = ""; }
      cur += para;
    }
    if (cur) chunks.push(cur);
    const res = [];
    for (const c of chunks) res.push(/^\s*$/.test(c) ? c : await t.translate(c));
    return res.join("");
  };
  const out = [];
  for (const x of texts) out.push(await one(x));
  return { source, out };
}

function segmentsHtml(segs) {
  return segs.map((x) => x.href
    ? `<a href="${esc(x.href)}" target="_blank" rel="noopener noreferrer" title="${esc(x.href)}">${esc(x.t.length > 80 ? x.t.slice(0, 77) + "…" : x.t)}</a>`
    : esc(x.t)).join("");
}

const Data = {
  mail(acc, unreadOnly) {
    return cached(`mail|${acc.id}|${unreadOnly}`, 50e3, async () => {
      const q = unreadOnly ? "in:inbox is:unread" : "in:inbox";
      const [label, list, withAtt] = await Promise.all([
        Auth.fetch(acc, `${GMAIL}/labels/INBOX`),
        Auth.fetch(acc, `${GMAIL}/messages?maxResults=20&q=${encodeURIComponent(q)}`),
        Auth.fetch(acc, `${GMAIL}/messages?maxResults=20&q=${encodeURIComponent(`${q} has:attachment`)}`).catch(() => ({}))
      ]);
      const attIds = new Set((withAtt.messages || []).map((m) => m.id));
      const msgs = await Promise.all((list.messages || []).map((m) =>
        Auth.fetch(acc, `${GMAIL}/messages/${m.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`).catch(() => null)));
      return {
        unread: label.messagesUnread ?? 0,
        items: msgs.filter(Boolean).map((m) => {
          const h = (n) => (m.payload?.headers || []).find((x) => x.name === n)?.value || "";
          return {
            id: m.id,
            threadId: m.threadId || m.id,
            accId: acc.id,
            from: parseFrom(h("From")),
            subject: h("Subject") || "(Sin asunto)",
            snippet: decodeEntities(m.snippet),
            date: Number(m.internalDate),
            unread: (m.labelIds || []).includes("UNREAD"),
            labelIds: m.labelIds || [],
            hasAtt: attIds.has(m.id),
            link: gmailUrl(acc, `inbox/${m.threadId || m.id}`)
          };
        })
      };
    });
  },

  /** Etiquetas de usuario de la cuenta (las de sistema no se muestran ni se asignan). */
  labels(acc) {
    return cached(`labels|${acc.id}`, 10 * 60e3, async () => {
      const data = await Auth.fetch(acc, `${GMAIL}/labels`);
      return (data.labels || [])
        .filter((l) => l.type === "user")
        .map((l) => ({ id: l.id, name: l.name, color: l.color || null }))
        .sort((a, b) => a.name.localeCompare(b.name, LOCALE));
    });
  },

  mailModify(acc, id, { add = [], remove = [] }) {
    return Auth.fetch(acc, `${GMAIL}/messages/${id}/modify`, { method: "POST", body: { addLabelIds: add, removeLabelIds: remove } });
  },
  mailTrash(acc, id) { return Auth.fetch(acc, `${GMAIL}/messages/${id}/trash`, { method: "POST" }); },
  /** Cambia etiquetas de varios correos de una vez (hasta 1000 ids). */
  mailBatchModify(acc, ids, { add = [], remove = [] }) {
    return Auth.fetch(acc, `${GMAIL}/messages/batchModify`, { method: "POST", body: { ids, addLabelIds: add, removeLabelIds: remove } });
  },
  /** Cuerpo del correo como texto "crudo" legible: [{t}|{t,href}] */
  mailBody(acc, id) {
    return cached(`mailbody|${acc.id}|${id}`, 30 * 60e3, async () => {
      const m = await Auth.fetch(acc, `${GMAIL}/messages/${id}?format=full`);
      const parts = [];
      const walk = (p) => { if (!p) return; if (p.body?.data) parts.push(p); (p.parts || []).forEach(walk); };
      walk(m.payload);
      const html = parts.find((p) => p.mimeType === "text/html");
      const plain = parts.find((p) => p.mimeType === "text/plain");
      if (html) return htmlToSegments(b64urlDecode(html.body.data));
      if (plain) return textToSegments(b64urlDecode(plain.body.data));
      return [{ t: decodeEntities(m.snippet || "") }];
    });
  },
  /** Adjuntos del correo: [{ name, mime, size, attId, data }] (data si viene inline) */
  mailAttachments(acc, id) {
    return cached(`mailatt|${acc.id}|${id}`, 30 * 60e3, async () => {
      const m = await Auth.fetch(acc, `${GMAIL}/messages/${id}?format=full`);
      const out = [];
      const walk = (p) => {
        if (!p) return;
        if (p.filename && (p.body?.attachmentId || p.body?.data)) {
          out.push({ name: p.filename, mime: p.mimeType || "application/octet-stream", size: p.body.size || 0, attId: p.body.attachmentId || null, data: p.body.data || null });
        }
        (p.parts || []).forEach(walk);
      };
      walk(m.payload);
      return out;
    });
  },
  async mailAttachmentBlob(acc, id, att) {
    const data = att.data || (await Auth.fetch(acc, `${GMAIL}/messages/${id}/attachments/${att.attId}`)).data;
    const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
    return new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))], { type: att.mime });
  },
  mailUntrash(acc, id) { return Auth.fetch(acc, `${GMAIL}/messages/${id}/untrash`, { method: "POST" }); },

  calendars(acc) {
    return cached(`cals|${acc.id}`, 10 * 60e3, async () => {
      const data = await Auth.fetch(acc, `${CAL}/users/me/calendarList?maxResults=250`);
      return (data.items || []).map((c) => ({
        key: `${acc.id}|${c.id}`,
        accId: acc.id,
        id: c.id,
        name: c.summaryOverride || c.summary || c.id,
        color: c.backgroundColor || "#3e63dd",
        primary: !!c.primary,
        writable: c.accessRole === "owner" || c.accessRole === "writer"
      }));
    });
  },

  async allCalendars() {
    const res = await Promise.allSettled(state.accounts.map((a) => Data.calendars(a)));
    return res.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  },

  events(cal, day) { return Data.eventsRange(cal, day, addDays(day, 1)); },

  /** Eventos de un calendario entre dos instantes (vista de día, semana o mes). */
  eventsRange(cal, from, to) {
    return cached(`ev|${cal.key}|${+from}|${+to}`, 50e3, async () => {
      const acc = accountById(cal.accId);
      const data = await Auth.fetch(acc,
        `${CAL}/calendars/${encodeURIComponent(cal.id)}/events?timeMin=${from.toISOString()}&timeMax=${to.toISOString()}` +
        "&singleEvents=true&orderBy=startTime&maxResults=250");
      return (data.items || [])
        .filter((e) => e.status !== "cancelled")
        .filter((e) => (e.attendees || []).find((a) => a.self)?.responseStatus !== "declined")
        .map((e) => ({
          id: e.id,
          calKey: cal.key,
          // Editar (título/hora): calendario con escritura y organizador yo (o invitados pueden modificar)
          editable: cal.writable && (!e.organizer || !!e.organizer.self || !!e.guestsCanModify),
          organizer: !e.organizer || !!e.organizer.self,
          guests: (e.attendees || []).filter((a) => !a.self && !a.resource).length,
          guestEmails: (e.attendees || []).filter((a) => !a.self && !a.resource && a.email).map((a) => a.email.toLowerCase()),
          recurring: !!e.recurringEventId,
          rawStart: e.start,
          summary: e.summary || "",
          title: e.summary || "(Sin título)",
          start: parseEventDate(e.start),
          end: parseEventDate(e.end),
          allDay: !!e.start.date,
          location: e.location || "",
          link: withAuthUser(e.htmlLink, acc),
          // Meet (hangoutLink) u otra videollamada añadida como conferencia (Zoom, Teams…)
          meet: withAuthUser(e.hangoutLink || e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri || "", acc),
          meetName: e.hangoutLink ? "Meet" : e.conferenceData?.conferenceSolution?.name || "videollamada",
          color: cal.color,
          tentative: (e.attendees || []).find((a) => a.self)?.responseStatus === "needsAction" || e.status === "tentative"
        }));
    });
  },

  /** Crea / modifica / borra un evento. sendUpdates "all" si hay invitados y soy el organizador. */
  calEvent(cal, method, eventId, body, notify) {
    const acc = accountById(cal.accId);
    const qs = new URLSearchParams({ sendUpdates: notify ? "all" : "none" });
    const url = `${CAL}/calendars/${encodeURIComponent(cal.id)}/events${eventId ? `/${encodeURIComponent(eventId)}` : ""}?${qs}`;
    return Auth.fetch(acc, url, { method, body });
  },

  taskLists(acc) {
    return cached(`tlists|${acc.id}`, 5 * 60e3, async () => {
      const data = await Auth.fetch(acc, `${TASKS}/users/@me/lists?maxResults=100`);
      return (data.items || []).map((l) => ({ key: `${acc.id}|${l.id}`, accId: acc.id, id: l.id, title: l.title }));
    });
  },

  async allTaskLists() {
    const res = await Promise.allSettled(state.accounts.map((a) => Data.taskLists(a)));
    return res.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  },

  // Tareas: almacén compartido por lista, para que dos tarjetas de la misma lista se sincronicen
  taskStore: new Map(),
  tasks(list) {
    return cached(`tasks|${list.key}`, 50e3, async () => {
      const acc = accountById(list.accId);
      const data = await Auth.fetch(acc,
        `${TASKS}/lists/${encodeURIComponent(list.id)}/tasks?showCompleted=true&showHidden=true&maxResults=100`);
      const items = (data.items || []).filter((t) => !t.deleted && t.title !== undefined);
      Data.taskStore.set(list.key, items);
      return items;
    });
  },
  taskApi(list, task, method, body) {
    const acc = accountById(list.accId);
    const base = `${TASKS}/lists/${encodeURIComponent(list.id)}/tasks`;
    return Auth.fetch(acc, task ? `${base}/${encodeURIComponent(task.id)}` : base, { method, body });
  },

  weather(loc) {
    return cached(`wx2|${loc.lat.toFixed(2)}|${loc.lon.toFixed(2)}`, 10 * 60e3, async () => {
      const url = new URL("https://api.open-meteo.com/v1/forecast");
      url.search = new URLSearchParams({
        latitude: loc.lat,
        longitude: loc.lon,
        current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day",
        hourly: "temperature_2m,weather_code,is_day,precipitation,precipitation_probability,wind_speed_10m,wind_direction_10m,wind_gusts_10m",
        daily: "temperature_2m_max,temperature_2m_min",
        timezone: "auto",
        forecast_days: "3"
      });
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.json();
    });
  },

  autoLocation() {
    return cached("autoloc", 6 * 3600e3, async () => {
      const { autoLocation } = await storage.get("local", "autoLocation");
      if (autoLocation && Date.now() - autoLocation.ts < 6 * 3600e3) return autoLocation;

      let coords = null;
      try {
        coords = (await new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: false, timeout: 4000, maximumAge: 30 * 60e3 }))).coords;
      } catch (_) { /* fallback a IP */ }

      const url = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
      url.searchParams.set("localityLanguage", "es");
      if (coords) {
        url.searchParams.set("latitude", coords.latitude);
        url.searchParams.set("longitude", coords.longitude);
      }
      let loc;
      try {
        const d = await (await fetch(url)).json();
        loc = {
          lat: coords ? coords.latitude : d.latitude,
          lon: coords ? coords.longitude : d.longitude,
          name: d.city || d.locality || d.principalSubdivision || "Mi ubicación"
        };
      } catch (e) {
        if (!coords) throw e;
        loc = { lat: coords.latitude, lon: coords.longitude, name: "Mi ubicación" };
      }
      loc.ts = Date.now();
      await storage.set("local", { autoLocation: loc });
      return loc;
    });
  }
};

/* ==========================================================================
   Widget base
   ========================================================================== */
class Widget {
  constructor(inst, root) {
    this.inst = inst;
    this.cfg = inst.config || (inst.config = {});
    this.id = inst.id;
    this.root = root;
    this.listeners = [];
  }
  q(sel) { return this.root.querySelector(sel); }
  qa(sel) { return this.root.querySelectorAll(sel); }
  on(el, ev, fn) { el.addEventListener(ev, fn); this.listeners.push(() => el.removeEventListener(ev, fn)); }
  onBus(ev, fn) { this.on(bus, ev, fn); }
  save() { persistLayout(); }
  setCount(n, title) {
    const c = this.q(".count");
    if (!c) return;
    c.hidden = !n;
    c.textContent = n > 999 ? "999+" : n;
    if (title) c.title = title;
  }
  head({ title, iconName, extra = "" }) {
    return `
      <header class="card-head drag-handle">
        <span class="card-icon">${icon(iconName)}</span>
        <h2 class="card-title">${esc(title)}</h2>
        <span class="count" hidden></span>
        <span class="spacer"></span>
        ${extra}
        ${this.menu()}
      </header>`;
  }
  menu() {
    return `
      <button class="btn btn-ghost icon-only sm card-menu-btn" data-popover="${this.id}-menu" aria-haspopup="true" aria-expanded="false" title="Opciones">
        ${icon("more")}
      </button>
      <div class="popover popover-end" id="${this.id}-menu" hidden>
        <button class="pop-item" data-duplicate-widget="${this.id}">${icon("copy")}<span class="pop-item-text">Duplicar tarjeta</span></button>
        <button class="pop-item danger" data-remove-widget="${this.id}">${icon("trash")}<span class="pop-item-text">Quitar tarjeta</span></button>
      </div>`;
  }
  mount() {}
  async load() {}
  tick() {}
  destroy() { this.listeners.forEach((off) => off()); this.ro?.disconnect(); }
}

/* ==========================================================================
   Widget: Clima
   ========================================================================== */
const WEATHER = {
  0: ["Despejado", "sun"], 1: ["Mayormente despejado", "cloud-sun"], 2: ["Parcialmente nublado", "cloud-sun"], 3: ["Nublado", "cloud"],
  45: ["Niebla", "cloud-fog"], 48: ["Niebla helada", "cloud-fog"],
  51: ["Llovizna ligera", "cloud-drizzle"], 53: ["Llovizna", "cloud-drizzle"], 55: ["Llovizna intensa", "cloud-drizzle"],
  56: ["Llovizna helada", "cloud-drizzle"], 57: ["Llovizna helada", "cloud-drizzle"],
  61: ["Lluvia ligera", "cloud-rain"], 63: ["Lluvia", "cloud-rain"], 65: ["Lluvia intensa", "cloud-rain"],
  66: ["Lluvia helada", "cloud-rain"], 67: ["Lluvia helada", "cloud-rain"],
  71: ["Nieve ligera", "cloud-snow"], 73: ["Nieve", "cloud-snow"], 75: ["Nieve intensa", "cloud-snow"], 77: ["Granizo fino", "cloud-snow"],
  80: ["Chubascos ligeros", "cloud-rain"], 81: ["Chubascos", "cloud-rain"], 82: ["Chubascos fuertes", "cloud-rain"],
  85: ["Chubascos de nieve", "cloud-snow"], 86: ["Chubascos de nieve", "cloud-snow"],
  95: ["Tormenta", "cloud-storm"], 96: ["Tormenta con granizo", "cloud-storm"], 99: ["Tormenta con granizo", "cloud-storm"]
};

function wx(code, isDay = 1) {
  const [desc, ic] = WEATHER[code] || ["—", "cloud"];
  if (!isDay && ic === "sun") return [desc, "moon"];
  if (!isDay && ic === "cloud-sun") return [desc, "cloud-moon"];
  return [desc, ic];
}

/** Rumbo de donde viene el viento (grados) -> punto cardinal en español. */
const WX_DIRS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const wxDir = (deg) => (Number.isFinite(deg) ? WX_DIRS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16] : "");
/** Flecha que apunta hacia donde sopla (el rumbo meteorológico es de dónde viene). */
const wxArrow = (deg, size = 12, cls = "") =>
  `<svg class="wx-arrow ${cls}" width="${size}" height="${size}" viewBox="-6 -6 12 12" aria-hidden="true"><path d="M0,-5 L3.6,3.6 L0,1.8 L-3.6,3.6 Z" transform="rotate(${((deg || 0) + 180) % 360})"/></svg>`;

function smoothPath(pts) {
  if (pts.length < 2) return "";
  let p = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    p += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return p;
}

class WeatherWidget extends Widget {
  template() {
    const id = this.id;
    return `
      <section class="card weather-card">
        <div class="weather-head drag-handle">
          <button class="loc-btn" data-popover="${id}-loc" aria-haspopup="true" aria-expanded="false">
            ${icon("pin")}<span class="loc-name">Ubicación</span>${icon("chevron-down", "icon chevron")}
          </button>
          <div class="popover popover-start loc-pop" id="${id}-loc" hidden>
            <div class="pop-search">${icon("search")}<input class="loc-search" type="text" placeholder="Buscar ciudad…" autocomplete="off" spellcheck="false" /></div>
            <button class="pop-item loc-auto">${icon("locate")}<span class="pop-item-text">Ubicación aproximada</span>${icon("check", "icon pop-check")}</button>
            <div class="pop-sep loc-sep" hidden></div>
            <div class="loc-results"></div>
          </div>
          <span class="spacer"></span>
          <div class="toggle-mini wx-hours" role="group" aria-label="Horas de previsión">
            <button data-hours="12">12h</button><button data-hours="24">24h</button><button data-hours="48">48h</button>
          </div>
          ${this.menu()}
        </div>
        <div class="popover popover-start wx-info-pop" id="${id}-info" hidden>
          <div class="pop-label">Cómo leer la gráfica</div>
          <dl class="wx-help">
            <dt><i class="lg-line"></i></dt><dd><b>Temperatura</b> (escala de la izquierda, °C). Marcadas la máxima y la mínima.</dd>
            <dt><i class="lg-bar"></i></dt><dd><b>Probabilidad de lluvia</b>: cuanto más alta la barra, más probable. Más oscura si se esperan ≥ 0,2 mm.</dd>
            <dt><i class="lg-wind"></i></dt><dd><b>Viento medio</b> (escala de la derecha, km/h).</dd>
            <dt><i class="lg-gust"></i></dt><dd><b>Rachas</b>: la franja sombreada llega hasta la racha máxima de cada hora.</dd>
            <dt>${wxArrow(225, 13)}</dt><dd><b>Dirección</b>: la flecha apunta <i>hacia donde sopla</i>. Ésta es viento del SO (sopla hacia el NE). Más grande = más fuerte; rojiza desde 30 km/h.</dd>
            <dt><i class="lg-now"></i></dt><dd>Las líneas verticales marcan horas o el cambio de día. Pasa el ratón por la gráfica para ver cada hora.</dd>
          </dl>
          <div class="pop-hint">Referencia: 20 km/h se nota en la cara y mueve hojas; 40 km/h mueve ramas y cuesta correr de cara; ≥ 60 km/h, temporal.</div>
        </div>
        <div class="weather-body"></div>
        <div class="wx-chart" hidden>
          <svg class="wx-svg" aria-label="Temperatura y probabilidad de lluvia"></svg>
          <div class="wx-tip" hidden></div>
        </div>
        <div class="wx-legend" hidden>
          <span><i class="lg-line"></i>Temperatura</span>
          <span title="Probabilidad de lluvia"><i class="lg-bar"></i>Lluvia</span>
          <span><i class="lg-wind"></i>Viento</span>
          <button class="wx-info" data-popover="${id}-info" aria-haspopup="true" aria-expanded="false" title="Cómo leer la gráfica">i</button>
          <span class="weather-meta"></span>
        </div>
      </section>`;
  }

  mount() {
    this.locPop = $(`${this.id}-loc`);
    this.renderHoursToggle();

    this.on(this.q(".wx-hours"), "click", (e) => {
      const b = e.target.closest("[data-hours]");
      if (!b) return;
      this.cfg.hours = Number(b.dataset.hours);
      this.save();
      this.renderHoursToggle();
      this.renderChart();
    });

    // Buscador de ubicación
    let timer = null;
    const search = this.locPop.querySelector(".loc-search");
    this.on(search, "input", () => {
      clearTimeout(timer);
      const q = search.value.trim();
      if (q.length < 2) { this.locPop.querySelector(".loc-results").innerHTML = ""; this.locPop.querySelector(".loc-sep").hidden = true; return; }
      timer = setTimeout(() => this.searchLocations(q), 250);
    });
    this.on(search, "keydown", (e) => {
      if (e.key === "Enter" && this.results?.[0]) { e.preventDefault(); this.chooseLocation(this.results[0]); }
    });
    this.on(this.locPop, "click", (e) => {
      const b = e.target.closest("[data-loc]");
      if (b) this.chooseLocation(this.results[Number(b.dataset.loc)]);
      if (e.target.closest(".loc-auto")) this.chooseLocation(null);
    });

    // Gráfico
    const chart = this.q(".wx-chart");
    this.on(chart, "mousemove", (e) => this.hover(e));
    this.on(chart, "mouseleave", () => {
      this.q(".wx-tip").hidden = true;
      this.q(".wx-hover")?.setAttribute("visibility", "hidden");
    });
    this.ro = new ResizeObserver(() => this.data && this.renderChart());
    this.ro.observe(chart);
  }

  renderHoursToggle() {
    const n = this.cfg.hours || 24;
    this.qa(".wx-hours [data-hours]").forEach((b) => b.classList.toggle("is-active", Number(b.dataset.hours) === n));
  }

  async load() {
    if (!this.data) {
      this.q(".weather-body").innerHTML = `
        <div class="wx-now">
          <div class="skeleton" style="width:44px;height:44px;border-radius:12px"></div>
          <div class="skeleton-stack"><div class="skeleton skeleton-line" style="width:60%"></div><div class="skeleton skeleton-line" style="width:80%"></div></div>
        </div>`;
    }
    try {
      const loc = this.cfg.location || (await Data.autoLocation());
      this.q(".loc-name").textContent = loc.name;
      this.locPop.querySelector(".loc-auto").classList.toggle("is-selected", !this.cfg.location);
      this.data = await Data.weather(loc);
      this.render();
    } catch (e) {
      console.error("weather", e);
      if (!this.data) this.q(".weather-body").innerHTML = '<div class="weather-empty">Clima no disponible. Elige una ubicación.</div>';
    }
  }

  tick(n) { if (n % 10 === 0) this.load(); }

  render() {
    const d = this.data;
    const cur = d.current;
    const [desc, ic] = wx(cur.weather_code, cur.is_day);
    this.q(".weather-body").innerHTML = `
      <div class="wx-now">
        ${icon(ic, "icon wx-icon")}
        <div class="wx-temp">${Math.round(cur.temperature_2m)}<sup>°C</sup></div>
        <div class="wx-desc">
          <div class="wx-cond">${esc(desc)}</div>
          <div class="wx-sub">↑ ${Math.round(d.daily.temperature_2m_max[0])}° · ↓ ${Math.round(d.daily.temperature_2m_min[0])}°</div>
          <div class="wx-sub">Sensación ${Math.round(cur.apparent_temperature)}°</div>
          <div class="wx-sub wx-wind-now" title="Viento del ${esc(wxDir(cur.wind_direction_10m))}${cur.wind_gusts_10m ? ` · rachas de ${Math.round(cur.wind_gusts_10m)} km/h` : ""}">${wxArrow(cur.wind_direction_10m, 12)}${Math.round(cur.wind_speed_10m)} km/h ${esc(wxDir(cur.wind_direction_10m))}${cur.wind_gusts_10m >= cur.wind_speed_10m + 8 ? ` · rachas ${Math.round(cur.wind_gusts_10m)}` : ""}</div>
        </div>
      </div>`;
    // Leyenda a la derecha de las condiciones actuales (debajo de la gráfica le quitaba alto)
    this.legendEl ||= this.q(".wx-legend");
    this.q(".wx-now").append(this.legendEl);
    this.q(".weather-meta").textContent = `Actualizado ${fmtTime(new Date())}`;
    this.renderChart();
  }

  renderChart() {
    const d = this.data;
    const box = this.q(".wx-chart");
    const legend = this.legendEl || this.q(".wx-legend");
    if (!d?.hourly) { box.hidden = true; legend.hidden = true; return; }

    const n = this.cfg.hours || 24;
    const curHour = d.current.time.slice(0, 13);
    let start = d.hourly.time.findIndex((t) => t.slice(0, 13) === curHour);
    if (start < 0) start = 0;
    const idx = Array.from({ length: n + 1 }, (_, i) => start + i).filter((k) => k < d.hourly.time.length);
    if (idx.length < 2) { box.hidden = true; return; }
    box.hidden = false;
    legend.hidden = false;

    const W = box.clientWidth || 320;
    const H = Math.max(96, box.clientHeight - 10 || 128);
    const hasWind = Array.isArray(d.hourly.wind_speed_10m);
    const padL = 26, padR = hasWind ? 24 : 6, padT = hasWind ? 30 : 16, padB = 20;
    const plotW = W - padL - padR, plotH = H - padT - padB;

    const temps = idx.map((k) => d.hourly.temperature_2m[k]);
    const probs = idx.map((k) => d.hourly.precipitation_probability?.[k] ?? 0);
    const mm = idx.map((k) => d.hourly.precipitation?.[k] ?? 0);
    const wind = hasWind ? idx.map((k) => d.hourly.wind_speed_10m[k] ?? 0) : [];
    const gust = hasWind ? idx.map((k, i) => Math.max(wind[i], d.hourly.wind_gusts_10m?.[k] ?? wind[i])) : [];
    const wdir = hasWind ? idx.map((k) => d.hourly.wind_direction_10m?.[k]) : [];

    let tMin = Math.floor(Math.min(...temps)), tMax = Math.ceil(Math.max(...temps));
    if (tMax - tMin < 4) { const p = (4 - (tMax - tMin)) / 2; tMin = Math.floor(tMin - p); tMax = Math.ceil(tMax + p); }

    const x = (i) => padL + (i / (idx.length - 1)) * plotW;
    const yT = (t) => padT + (1 - (t - tMin) / (tMax - tMin)) * plotH * 0.72;
    const barH = (p) => (p / 100) * plotH * 0.45;
    // Viento: escala propia (derecha), de 0 a la racha máxima redondeada (mínimo 20 km/h)
    const wMax = hasWind ? Math.max(20, Math.ceil(Math.max(...gust) / 10) * 10) : 1;
    const yW = (w) => padT + (1 - w / wMax) * plotH;

    const step = plotW / (idx.length - 1);
    const bw = Math.max(2, Math.min(10, step * 0.62));
    const bars = probs.map((p, i) => {
      if (!p) return "";
      const h = barH(p);
      return `<rect class="wx-bar${mm[i] >= 0.2 ? " strong" : ""}" x="${(x(i) - bw / 2).toFixed(1)}" y="${(padT + plotH - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5"/>`;
    }).join("");

    const ticks = [tMin, Math.round((tMin + tMax) / 2), tMax];
    const grid = ticks.map((t) => `
      <line class="wx-grid" x1="${padL}" x2="${W - padR}" y1="${yT(t).toFixed(1)}" y2="${yT(t).toFixed(1)}"/>
      <text class="wx-axis" x="${padL - 6}" y="${(yT(t) + 3.5).toFixed(1)}" text-anchor="end">${t}°</text>`).join("");

    const every = n <= 12 ? 3 : n <= 24 ? 6 : 12;
    const xLabels = idx.map((k, i) => {
      const t = d.hourly.time[k];
      const hh = Number(t.slice(11, 13));
      if (i === 0 || hh % every !== 0) return "";
      const label = hh === 0 ? capitalize(new Date(t).toLocaleDateString(LOCALE, { weekday: "short" }).replace(".", "")) : (TIME12 ? `${hh % 12 || 12}${ampm(hh)}` : `${pad(hh)}h`);
      return `
        <line class="wx-tick${hh === 0 ? " day" : ""}" x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${padT}" y2="${padT + plotH}"/>
        <text class="wx-axis${hh === 0 ? " strong" : ""}" x="${x(i).toFixed(1)}" y="${H - 5}" text-anchor="middle">${label}</text>`;
    }).join("");

    const pts = temps.map((t, i) => [x(i), yT(t)]);
    const line = smoothPath(pts);
    const area = `${line} L${x(idx.length - 1).toFixed(1)},${padT + plotH} L${padL},${padT + plotH} Z`;
    const iMax = temps.indexOf(Math.max(...temps));
    const iMin = temps.indexOf(Math.min(...temps));
    const mark = (i, above) => {
      const anchor = i < 2 ? "start" : i > idx.length - 3 ? "end" : "middle";
      return `
        <circle class="wx-pt" cx="${pts[i][0].toFixed(1)}" cy="${pts[i][1].toFixed(1)}" r="2.5"/>
        <text class="wx-val" x="${pts[i][0].toFixed(1)}" y="${(pts[i][1] + (above ? -7 : 13)).toFixed(1)}" text-anchor="${anchor}">${Math.round(temps[i])}°</text>`;
    };

    let windSvg = "";
    if (hasWind) {
      const wPts = wind.map((w, i) => [x(i), yW(w)]);
      const gPts = gust.map((g, i) => [x(i), yW(g)]);
      const wLine = smoothPath(wPts);
      // Franja de rachas: de la línea de rachas a la de viento medio
      const gLine = smoothPath(gPts);
      const back = smoothPath([...wPts].reverse()).replace(/^M/, "L");
      // Flechas de dirección: ~10 a lo ancho, en la franja superior
      const every = Math.max(1, Math.round((idx.length - 1) / 10));
      const arrows = idx.map((k, i) => {
        if (i % every !== 0 || !Number.isFinite(wdir[i])) return "";
        const s = wind[i];
        const size = 7 + Math.min(1, s / 40) * 7;
        const op = (0.45 + Math.min(1, s / 30) * 0.55).toFixed(2);
        return `<g transform="translate(${x(i).toFixed(1)},${(padT - 13).toFixed(1)}) rotate(${((wdir[i] + 180) % 360).toFixed(0)})" opacity="${op}"><path class="wx-wind-arrow${s >= 30 ? " strong" : ""}" d="M0,${(-size / 2).toFixed(1)} L${(size * 0.36).toFixed(1)},${(size * 0.36).toFixed(1)} L0,${(size * 0.18).toFixed(1)} L${(-size * 0.36).toFixed(1)},${(size * 0.36).toFixed(1)} Z"/></g>`;
      }).join("");
      windSvg = `
        <path class="wx-gust" d="${gLine} ${back} Z"/>
        <path class="wx-wind" d="${wLine}"/>
        <text class="wx-axis wx-axis-w" x="${W - padR + 4}" y="${(yW(wMax) + 3.5).toFixed(1)}" text-anchor="start">${wMax}</text>
        <text class="wx-axis wx-axis-w" x="${W - padR + 4}" y="${(yW(wMax / 2) + 3.5).toFixed(1)}" text-anchor="start">${wMax / 2}</text>
        <text class="wx-axis wx-axis-w" x="${W - padR + 4}" y="${(padT + plotH + 3.5).toFixed(1)}" text-anchor="start">km/h</text>
        ${arrows}`;
    }

    const svg = this.q(".wx-svg");
    const gid = `${this.id}-area`;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("width", W);
    svg.setAttribute("height", H);
    svg.innerHTML = `
      <defs>
        <linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stop-color="currentColor" stop-opacity=".14"/>
          <stop offset="1" stop-color="currentColor" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${grid}${xLabels}
      <line class="wx-base" x1="${padL}" x2="${W - padR}" y1="${padT + plotH}" y2="${padT + plotH}"/>
      ${bars}
      ${windSvg}
      <path class="wx-area" d="${area}" fill="url(#${gid})"/>
      <path class="wx-line" d="${line}"/>
      ${mark(iMax, true)}${iMin !== iMax ? mark(iMin, false) : ""}
      <g class="wx-hover" visibility="hidden">
        <line class="wx-cross" y1="${padT}" y2="${padT + plotH}"/>
        <circle class="wx-pt hover" r="3.5"/>
        ${hasWind ? '<circle class="wx-pt wx-pt-w" r="3"/>' : ""}
      </g>
      <rect class="wx-hit" x="${padL}" y="0" width="${plotW}" height="${H}"/>`;

    this.series = { idx, temps, probs, mm, wind, gust, wdir, x, yT, yW, step, padL, W };
  }

  hover(e) {
    const s = this.series;
    if (!s) return;
    const rect = this.q(".wx-svg").getBoundingClientRect();
    const i = Math.max(0, Math.min(s.idx.length - 1, Math.round((e.clientX - rect.left - s.padL) / s.step)));
    const k = s.idx[i];
    const d = this.data;
    const cx = s.x(i), cy = s.yT(s.temps[i]);

    const g = this.q(".wx-hover");
    g.setAttribute("visibility", "visible");
    g.querySelector("line").setAttribute("x1", cx);
    g.querySelector("line").setAttribute("x2", cx);
    g.querySelector("circle").setAttribute("cx", cx);
    g.querySelector("circle").setAttribute("cy", cy);
    const pw = g.querySelector(".wx-pt-w");
    if (pw) { pw.setAttribute("cx", cx); pw.setAttribute("cy", s.yW(s.wind[i])); }

    const t = d.hourly.time[k];
    const [desc] = wx(d.hourly.weather_code[k], d.hourly.is_day[k]);
    const day = t.slice(0, 10) === d.current.time.slice(0, 10) ? "" : capitalize(new Date(t).toLocaleDateString(LOCALE, { weekday: "short" }).replace(".", "")) + " ";
    const tip = this.q(".wx-tip");
    tip.innerHTML = `
      <div class="tip-h">${day}${t.slice(11, 16)}</div>
      <div class="tip-t">${Math.round(s.temps[i])}° <span>${esc(desc)}</span></div>
      <div class="tip-r">${s.probs[i]}% lluvia${s.mm[i] ? ` · ${s.mm[i].toFixed(1)} mm` : ""}</div>
      ${s.wind?.length ? `<div class="tip-r tip-w">${wxArrow(s.wdir[i], 11)}${Math.round(s.wind[i])} km/h ${esc(wxDir(s.wdir[i]))}${s.gust[i] >= s.wind[i] + 5 ? ` · rachas ${Math.round(s.gust[i])}` : ""}</div>` : ""}`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(s.W - tw, cx - tw / 2))}px`;
  }

  async searchLocations(q) {
    const results = this.locPop.querySelector(".loc-results");
    try {
      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=es&format=json`;
      const data = await (await fetch(url)).json();
      if (this.locPop.querySelector(".loc-search").value.trim() !== q) return;
      this.results = (data.results || []).map((r) => ({
        lat: r.latitude, lon: r.longitude, name: r.name, sub: [r.admin1, r.country].filter(Boolean).join(", ")
      }));
      this.locPop.querySelector(".loc-sep").hidden = false;
      results.innerHTML = this.results.length
        ? this.results.map((r, i) => `
            <button class="pop-item" data-loc="${i}">
              ${icon("pin")}<span class="pop-item-text">${esc(r.name)}<span class="pop-item-sub">${esc(r.sub)}</span></span>
            </button>`).join("")
        : '<div class="pop-empty">Sin resultados</div>';
    } catch (_) {
      results.innerHTML = '<div class="pop-empty">Error al buscar</div>';
    }
  }

  chooseLocation(loc) {
    this.cfg.location = loc ? { lat: loc.lat, lon: loc.lon, name: loc.name } : null;
    this.save();
    closePopovers();
    this.locPop.querySelector(".loc-search").value = "";
    this.locPop.querySelector(".loc-results").innerHTML = "";
    this.locPop.querySelector(".loc-sep").hidden = true;
    this.data = null;
    this.load();
  }
}

/* ==========================================================================
   Widget: Agenda (timeline del día)
   ========================================================================== */
function layoutLanes(events) {
  const sorted = [...events].sort((a, b) => a.sm - b.sm || b.em - a.em);
  let cluster = [];
  let clusterEnd = -1;
  const flush = () => {
    const lanes = [];
    cluster.forEach((ev) => {
      let lane = lanes.findIndex((end) => end <= ev.sm);
      if (lane < 0) { lane = lanes.length; lanes.push(0); }
      lanes[lane] = ev.em;
      ev.lane = lane;
    });
    cluster.forEach((ev) => (ev.lanes = lanes.length));
    cluster = [];
  };
  sorted.forEach((ev) => {
    if (cluster.length && ev.sm >= clusterEnd) flush();
    cluster.push(ev);
    clusterEnd = Math.max(clusterEnd, ev.em);
  });
  if (cluster.length) flush();
  return sorted;
}

const CALM_H = 44; // px por hora en la vista de semana

/* Chat de grupo con los convocados (Google Chat API, permiso pedido solo al usarlo) */
const GroupChat = (() => {
  const SCOPE = ["https://www.googleapis.com/auth/chat.spaces.create"];
  const KEY = "eventChats"; // { "<accId>|<eventId>|<emails>": { uri, at } }
  async function open(acc, ev) {
    const emails = [...new Set(ev.guestEmails)].filter((m) => m !== acc.email.toLowerCase()).sort();
    if (!emails.length) throw Object.assign(new Error("El evento no tiene más convocados."), { status: 0 });
    const k = `${acc.id}|${ev.id}|${emails.join(",")}`;
    const saved = (await chrome.storage.local.get(KEY))[KEY] || {};
    if (saved[k]?.uri) return withAuthUser(saved[k].uri, acc);
    const space = await Auth.scopedFetch(acc, "https://chat.googleapis.com/v1/spaces:setup", SCOPE, {
      method: "POST",
      body: { space: { spaceType: "GROUP_CHAT" }, memberships: emails.map((m) => ({ member: { name: `users/${m}`, type: "HUMAN" } })) }
    });
    const id = (space?.name || "").split("/")[1];
    const uri = space?.spaceUri || (id ? `https://chat.google.com/dm/${id}` : "");
    if (!uri) throw new Error("Google Chat no devolvió el chat creado.");
    const fresh = Object.fromEntries(Object.entries(saved).filter(([, v]) => Date.now() - v.at < 90 * 864e5));
    fresh[k] = { uri, at: Date.now() };
    await chrome.storage.local.set({ [KEY]: fresh });
    return withAuthUser(uri, acc);
  }
  function errorText(e) {
    const m = e.apiMessage || e.message || "";
    if (e.code === "scope_denied") return "No se dio permiso para Google Chat.";
    if (e.status === 403 && /has not been used|disabled/i.test(m)) return "Falta activar Google Chat API en tu proyecto de Google Cloud.";
    if (e.status === 404 && /Chat app not found|configur/i.test(m)) return "Falta configurar la app en Google Chat API → Configuración (Cloud Console).";
    if (e.status === 403) return `Google Chat no lo permite: ${m || "acceso denegado"}`;
    if (e.status === 400) return `Google Chat rechazó el grupo: ${m}`;
    return `No se pudo abrir el chat: ${m}`;
  }
  return { open, errorText };
})();

class AgendaWidget extends Widget {
  template() {
    const id = this.id;
    return `
      <section class="card agenda-card" style="--tone: var(--cal)">
        ${this.head({ title: "Agenda", iconName: "calendar", extra: `
          <button class="btn btn-ghost icon-only sm" data-popover="${id}-cal" aria-haspopup="true" aria-expanded="false" title="Calendarios">${icon("layers")}</button>
          <div class="popover popover-end cal-pop" id="${id}-cal" hidden><div class="cal-list"></div></div>
          <button class="btn btn-ghost icon-only sm cal-bell" data-popover="${id}-bell" aria-haspopup="true" aria-expanded="false"></button>
          <div class="popover popover-end cal-bell-pop" id="${id}-bell" hidden></div>
          <button class="btn btn-ghost icon-only sm cal-big-btn" title="Ver semana o mes">${icon("calendar-range")}</button>
          <a class="btn btn-ghost icon-only sm cal-open" href="https://calendar.google.com/calendar/r/day" target="_blank" rel="noopener" title="Abrir Google Calendar">${icon("arrow-up-right")}</a>` })}
        <div class="day-nav">
          <button class="btn btn-ghost icon-only sm day-prev" aria-label="Día anterior">${icon("chevron-left")}</button>
          <span class="day-label"></span>
          <button class="btn btn-ghost icon-only sm day-next" aria-label="Día siguiente">${icon("chevron-right")}</button>
          <span class="spacer"></span>
          <button class="btn sm day-today" hidden>Hoy</button>
          <button class="btn btn-ghost icon-only sm day-fit" aria-pressed="false"></button>
        </div>
        <form class="task-add cal-add" autocomplete="off">
          <span class="task-add-icon cal-add-icon">${icon("plus")}</span>
          <input type="text" class="cal-add-input" placeholder="Nuevo evento: «17:30 Café», «10-11 Reunión», «mañana 9h Dentista»" maxlength="300" />
          <button type="button" class="cal-target" data-popover="${id}-target" aria-haspopup="true" aria-expanded="false" title="Calendario donde se crea"><span class="cal-target-dot"></span></button>
        </form>
        <div class="cal-add-hint" hidden></div>
        <div class="popover popover-end cal-target-pop" id="${id}-target" hidden></div>
        <div class="popover popover-end cal-ev-pop" id="${id}-ev" hidden></div>
        <div class="agenda-body"></div>
      </section>`;
  }

  mount() {
    this.dayOffset = 0;
    this.scrollToNow = true;
    this.events = [];
    this.calPop = $(`${this.id}-cal`);
    this.on(this.q(".cal-big-btn"), "click", () => this.openBig());
    this.renderBell();
    this.on(this.q(".cal-bell-pop"), "click", (e) => {
      const b = e.target.closest("[data-remind]");
      if (!b) return;
      e.stopPropagation();
      const v = Number(b.dataset.remind);
      const set = new Set(this.cfg.remind || []);
      if (v < 0) set.clear(); else set.has(v) ? set.delete(v) : set.add(v);
      this.cfg.remind = [...set].sort((a, b) => b - a);
      this.save();
      this.renderBell();
    });
    this.listeners.push(() => this.big?.dlg.close());
    this.on(this.q(".day-prev"), "click", () => this.changeDay(this.dayOffset - 1));
    this.on(this.q(".day-next"), "click", () => this.changeDay(this.dayOffset + 1));
    this.on(this.q(".day-today"), "click", () => this.changeDay(0));
    this.renderFitBtn();
    this.on(this.q(".day-fit"), "click", () => {
      this.cfg.fit = !this.cfg.fit;
      this.save();
      this.renderFitBtn();
      this.scrollToNow = true;
      this.renderTimeline();
    });
    // En «día entero» la escala depende del alto de la tarjeta
    let fitRaf = 0;
    this.ro = new ResizeObserver(() => {
      if (!this.cfg.fit || this.drag) return;
      cancelAnimationFrame(fitRaf);
      fitRaf = requestAnimationFrame(() => this.renderTimeline());
    });
    this.ro.observe(this.q(".agenda-body"));
    this.on(this.calPop, "change", (e) => {
      const key = e.target.dataset.cal;
      if (!key) return;
      const set = new Set(this.cfg.calendars || []);
      e.target.checked ? set.add(key) : set.delete(key);
      this.cfg.calendars = [...set];
      this.save();
      this.renderTarget();
      this.loadEvents();
    });
    this.renderDayNav();

    // Crear rápido
    const addInput = this.q(".cal-add-input");
    this.on(addInput, "input", () => this.renderHint());
    this.on(addInput, "keydown", (e) => { if (e.key === "Escape") { addInput.value = ""; this.renderHint(); } });
    this.on(this.q(".cal-add"), "submit", (e) => { e.preventDefault(); this.quickCreate(); });
    this.on(this.q(".cal-target-pop"), "click", (e) => {
      const b = e.target.closest("[data-target]");
      if (!b) return;
      this.cfg.createCal = b.dataset.target;
      this.save();
      closePopovers();
      this.renderTarget();
      this.renderHint();
    });

    // Acciones sobre eventos
    this.on(this.q(".agenda-body"), "click", (e) => {
      const chat = e.target.closest("[data-ev-chat]");
      if (chat) {
        e.preventDefault();
        e.stopPropagation();
        const ev = this.events.find((x) => this.evKey(x) === chat.closest("[data-ev]")?.dataset.ev);
        if (ev) this.openGroupChat(ev, chat);
        return;
      }
      const act = e.target.closest("[data-ev-act]");
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      const ev = this.events.find((x) => this.evKey(x) === act.closest("[data-ev]")?.dataset.ev);
      if (!ev) return;
      const a = act.dataset.evAct;
      if (a === "rename") this.startRename(ev, act.closest("[data-ev]"));
      else this.openEvPop(ev, a, act);
    });
    this.on(this.q(".cal-ev-pop"), "click", (e) => this.onEvPop(e));
    const body = this.q(".agenda-body");
    this.on(body, "pointerdown", (e) => this.dragStart(e));
    this.on(window, "pointermove", (e) => this.dragMove(e));
    this.on(window, "pointerup", (e) => this.dragEnd(e));
    this.on(window, "pointercancel", (e) => this.dragEnd(e, true));
    this.on(window, "keydown", (e) => { if (e.key === "Escape" && this.drag) this.dragEnd(null, true); });
    this.on(body, "dragstart", (e) => { if (e.target.closest?.(".tl-event")) e.preventDefault(); });
  }

  evKey(e) { return `${e.calKey}|${e.id}`; }

  /** Abre (o crea) un chat de grupo de Google Chat con los convocados del evento. */
  async openGroupChat(ev, btn) {
    const acc = accountById(ev.calKey.split("|")[0]);
    if (!acc) return;
    // Se abre la pestaña ya (el navegador bloquea ventanas abiertas tras un await)
    const tab = window.open("about:blank", "_blank");
    btn.classList.add("is-busy");
    try {
      const url = await GroupChat.open(acc, ev);
      if (tab) tab.location.href = url; else window.open(url, "_blank");
    } catch (e) {
      tab?.close();
      toast(GroupChat.errorText(e), e.status === 403 && /has not been used|disabled/i.test(e.apiMessage || "") ? "Activar API" : null,
        () => window.open("https://console.cloud.google.com/apis/library/chat.googleapis.com", "_blank"));
    } finally { btn.classList.remove("is-busy"); }
  }

  /* ---------- Campana: aviso antes de cada evento (lo dispara el service worker) ---------- */
  renderBell() {
    const r = this.cfg.remind || [];
    const b = this.q(".cal-bell");
    const on = r.length > 0;
    b.innerHTML = icon(on ? "bell" : "bell-off");
    b.classList.toggle("is-on", on);
    const txt = (m) => (m === 0 ? "al empezar" : m >= 60 ? `${m / 60} h antes` : `${m} min antes`);
    b.title = on ? `Avisos: ${r.map(txt).join(", ")}` : "Avisarme antes de los eventos";
    this.q(".cal-bell-pop").innerHTML = `<div class="pop-label">Avisar antes de cada evento</div>` +
      [0, 1, 5, 10, 15, 30, 60].map((m) => `<button class="pop-item${r.includes(m) ? " is-selected" : ""}" data-remind="${m}">${icon(r.includes(m) ? "check" : "bell")}<span class="pop-item-text">${capitalize(txt(m))}</span></button>`).join("") +
      `<div class="pop-sep"></div><button class="pop-item" data-remind="-1">${icon("bell-off")}<span class="pop-item-text">Sin avisos</span></button>
       <div class="pop-hint">Notificación de Chrome aunque cierres el dashboard, para los calendarios marcados en esta tarjeta. No avisa de eventos de todo el día ni rechazados. Clic: abre la videollamada o el evento.</div>`;
  }

  /* ---------- Vista grande: semana / mes (modal) ---------- */
  openBig() {
    if (this.big) return;
    const dlg = document.createElement("dialog");
    dlg.className = "cal-modal";
    dlg.innerHTML = `
      <div class="calm-head">
        <div class="segmented calm-mode" role="tablist"><button data-calm-mode="week">Semana</button><button data-calm-mode="month">Mes</button></div>
        <button class="btn btn-ghost icon-only sm" data-calm-nav="-1" aria-label="Anterior">${icon("chevron-left")}</button>
        <button class="btn btn-ghost icon-only sm" data-calm-nav="1" aria-label="Siguiente">${icon("chevron-right")}</button>
        <button class="btn sm" data-calm-nav="0">Hoy</button>
        <h2 class="calm-title"></h2>
        <span class="spacer"></span>
        <a class="btn btn-ghost icon-only sm calm-gcal" target="_blank" rel="noopener" title="Abrir en Google Calendar">${icon("arrow-up-right")}</a>
        <button class="btn btn-ghost icon-only sm" data-calm-close aria-label="Cerrar">${icon("x")}</button>
      </div>
      <div class="calm-body"></div>`;
    document.body.append(dlg);
    this.big = { dlg, mode: this.cfg.bigMode || "week", anchor: startOfDay(this.dayOffset) };
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg || e.target.closest("[data-calm-close]")) return dlg.close();
      const m = e.target.closest("[data-calm-mode]");
      if (m) { this.big.mode = this.cfg.bigMode = m.dataset.calmMode; this.save(); return this.loadBig(); }
      const n = e.target.closest("[data-calm-nav]");
      if (n) {
        const k = Number(n.dataset.calmNav), a = this.big.anchor;
        this.big.anchor = k === 0 ? startOfDay(0) : this.big.mode === "week" ? addDays(a, 7 * k) : new Date(a.getFullYear(), a.getMonth() + k, 1);
        return this.loadBig();
      }
      const day = e.target.closest("[data-calm-day]");
      if (day && !e.target.closest("a")) {
        // Ir a ese día en la agenda de la tarjeta
        const d = new Date(Number(day.dataset.calmDay));
        dlg.close();
        this.changeDay(Math.round((d - startOfDay(0)) / 864e5));
      }
    });
    dlg.addEventListener("close", () => { dlg.remove(); this.big = null; });
    dlg.showModal();
    document.activeElement?.blur();
    this.loadBig();
  }

  bigRange() {
    const a = this.big.anchor;
    const monday = (d) => addDays(d, -((d.getDay() + 6) % 7));
    if (this.big.mode === "week") { const from = monday(a); return { from, to: addDays(from, 7), days: 7 }; }
    const first = new Date(a.getFullYear(), a.getMonth(), 1);
    const from = monday(first);
    return { from, to: addDays(from, 42), days: 42, month: a.getMonth() };
  }

  async loadBig() {
    const B = this.big;
    if (!B) return;
    const { dlg, mode } = B;
    dlg.querySelectorAll("[data-calm-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.calmMode === mode));
    const r = this.bigRange();
    const a = B.anchor;
    const title = mode === "week"
      ? (() => { const l = addDays(r.from, 6); const f = (d, o) => d.toLocaleDateString(LOCALE, o).replace(/\./g, "");
          return r.from.getMonth() === l.getMonth() ? `${r.from.getDate()}–${f(l, { day: "numeric", month: "long", year: "numeric" })}` : `${f(r.from, { day: "numeric", month: "short" })} – ${f(l, { day: "numeric", month: "short", year: "numeric" })}`; })()
      : capitalize(a.toLocaleDateString(LOCALE, { month: "long", year: "numeric" }));
    dlg.querySelector(".calm-title").textContent = title;
    dlg.querySelector(".calm-gcal").href = `https://calendar.google.com/calendar/r/${mode}/${a.getFullYear()}/${a.getMonth() + 1}/${a.getDate()}`;
    const body = dlg.querySelector(".calm-body");
    const key = `${mode}|${+r.from}`;
    B.key = key;
    if (!body.childElementCount) body.innerHTML = '<div class="calm-loading">Cargando…</div>';
    const selected = (this.calendars || []).filter((c) => (this.cfg.calendars || []).includes(c.key));
    const res = await Promise.all(selected.map((c) => Data.eventsRange(c, r.from, r.to).catch(() => [])));
    if (this.big !== B || B.key !== key) return;
    const seen = new Set();
    const evs = res.flat().filter((e) => { const k = `${e.title}|${+e.start}|${+e.end}`; return !seen.has(k) && seen.add(k); })
      .sort((x, y) => x.start - y.start || (y.end - y.start) - (x.end - x.start));
    body.innerHTML = mode === "week" ? this.weekHtml(r, evs) : this.monthHtml(r, evs);
    if (mode === "week") {
      const grid = body.querySelector(".calm-scroll");
      const now = new Date();
      // Mañana visible desde las 7:30; si ya es tarde, que se vea la hora actual
      grid.scrollTop = Math.max(7.5, r.from <= now && now < r.to ? now.getHours() - 9 : 0) * CALM_H;
    }
  }

  weekHtml(r, evs) {
    const today = +startOfDay(0);
    const days = Array.from({ length: 7 }, (_, i) => addDays(r.from, i));
    const evLink = (e, cls, style = "", inner) => `<a class="${cls}${e.tentative ? " is-tentative" : ""}" href="${esc(e.link || "#")}" target="_blank" rel="noopener" style="--c:${esc(e.color)};${style}" title="${esc(`${e.title}\n${e.allDay ? "Todo el día" : `${fmtTime(e.start)}–${fmtTime(e.end)}`}${e.location ? `\n${e.location}` : ""}`)}">${inner}</a>`;
    const head = days.map((d) => `<button class="calm-dh${+d === today ? " is-today" : ""}" data-calm-day="${+d}"><span>${esc(d.toLocaleDateString(LOCALE, { weekday: "short" }).replace(".", ""))}</span><b>${d.getDate()}</b></button>`).join("");
    const allDay = days.map((d) => {
      const n = addDays(d, 1);
      const list = evs.filter((e) => e.allDay && e.start < n && e.end > d);
      return `<div class="calm-ad">${list.map((e) => evLink(e, "calm-chip", "", esc(e.title))).join("")}</div>`;
    }).join("");
    const cols = days.map((d) => {
      const n = addDays(d, 1);
      const list = evs.filter((e) => !e.allDay && e.start < n && e.end > d);
      // Columnas para solapes: grupos de eventos que se pisan, cada uno en su carril
      const lanes = [];
      let group = [], groupEnd = 0;
      const flush = () => { const w = Math.max(...group.map((g) => g.lane)) + 1; group.forEach((g) => (g.of = w)); group = []; };
      const placed = list.map((e) => {
        const s = Math.max(+e.start, +d), en = Math.min(+e.end, +n);
        if (group.length && s >= groupEnd) { flush(); lanes.length = 0; }
        let lane = lanes.findIndex((end) => end <= s);
        if (lane < 0) lane = lanes.length;
        lanes[lane] = en;
        groupEnd = Math.max(groupEnd, en);
        const p = { e, s, en, lane };
        group.push(p);
        return p;
      });
      if (group.length) flush();
      const nowLine = +d === today ? `<i class="calm-now" style="top:${((Date.now() - today) / 3600e3) * CALM_H}px"></i>` : "";
      return `<div class="calm-col${+d === today ? " is-today" : ""}">${placed.map(({ e, s, en, lane, of }) => {
        const top = ((s - d) / 3600e3) * CALM_H, h = Math.max(18, ((en - s) / 3600e3) * CALM_H - 2);
        return evLink(e, `calm-ev${h < 34 ? " is-short" : ""}`, `top:${top}px;height:${h}px;left:calc(${(lane / of) * 100}% + 1px);width:calc(${100 / of}% - 3px)`,
          `<b>${esc(e.title)}</b><span>${fmtTime(e.start)}${h >= 34 ? `–${fmtTime(e.end)}` : ""}</span>`);
      }).join("")}${nowLine}</div>`;
    }).join("");
    const hours = Array.from({ length: 24 }, (_, h) => `<span style="top:${h * CALM_H}px">${h ? fmtHour(h) : ""}</span>`).join("");
    return `
      <div class="calm-week">
        <div class="calm-wh"><span></span>${head}</div>
        <div class="calm-wad"><span class="calm-ad-l">todo el día</span>${allDay}</div>
        <div class="calm-scroll"><div class="calm-grid" style="height:${24 * CALM_H}px"><div class="calm-hours">${hours}</div>${cols}</div></div>
      </div>`;
  }

  monthHtml(r, evs) {
    const today = +startOfDay(0);
    const names = Array.from({ length: 7 }, (_, i) => addDays(r.from, i).toLocaleDateString(LOCALE, { weekday: "short" }).replace(".", ""));
    const cells = Array.from({ length: 42 }, (_, i) => {
      const d = addDays(r.from, i), n = addDays(d, 1);
      const list = evs.filter((e) => e.start < n && e.end > d);
      const MAX = 4;
      return `<div class="calm-cell${d.getMonth() !== r.month ? " is-out" : ""}${+d === today ? " is-today" : ""}${[0, 6].includes(d.getDay()) ? " is-we" : ""}">
          <button class="calm-dn" data-calm-day="${+d}" title="Ver el día en la agenda">${d.getDate()}</button>
          ${list.slice(0, list.length > MAX ? MAX - 1 : MAX).map((e) => `<a class="calm-mev${e.allDay ? " is-allday" : ""}${e.tentative ? " is-tentative" : ""}" href="${esc(e.link || "#")}" target="_blank" rel="noopener" style="--c:${esc(e.color)}" title="${esc(`${e.title}\n${e.allDay ? "Todo el día" : `${fmtTime(e.start)}–${fmtTime(e.end)}`}`)}">${e.allDay ? "" : `<span>${fmtTime(e.start)}</span>`}${esc(e.title)}</a>`).join("")}
          ${list.length > MAX ? `<button class="calm-more" data-calm-day="${+d}">+${list.length - MAX + 1} más</button>` : ""}
        </div>`;
    }).join("");
    return `<div class="calm-month"><div class="calm-mh">${names.map((n) => `<span>${esc(n)}</span>`).join("")}</div><div class="calm-mgrid">${cells}</div></div>`;
  }

  /** Botones hover: renombrar y mover si se puede editar; borrar siempre (si no eres organizador, te quita) */
  evActs(e) {
    if (!e.id || !this.calOf(e)?.writable) return "";
    return `<span class="tl-acts">${e.editable ? `
      <button class="tl-act" data-ev-act="rename" title="Cambiar título">${icon("pencil")}</button>` : ""}
      <button class="tl-act is-danger" data-ev-act="delete" title="Borrar">${icon("trash")}</button></span>`;
  }
  calOf(e) { return this.calendars?.find((c) => c.key === e.calKey); }

  /* ---------- Crear rápido ---------- */
  targetCal() {
    const w = (this.calendars || []).filter((c) => c.writable);
    const sel = new Set(this.cfg.calendars || []);
    return w.find((c) => c.key === this.cfg.createCal)
      || w.find((c) => c.primary && sel.has(c.key)) || w.find((c) => sel.has(c.key)) || w.find((c) => c.primary) || w[0] || null;
  }

  renderTarget() {
    const cal = this.targetCal();
    const btn = this.q(".cal-target");
    btn.hidden = !cal;
    if (!cal) return;
    btn.style.setProperty("--c", cal.color);
    btn.title = `Se crea en: ${cal.name} (${accountById(cal.accId)?.email || ""})`;
    const sel = new Set(this.cfg.calendars || []);
    const w = this.calendars.filter((c) => c.writable).sort((a, b) => (sel.has(b.key) - sel.has(a.key)) || (b.primary - a.primary) || a.name.localeCompare(b.name));
    this.q(".cal-target-pop").innerHTML = `<div class="pop-label">Crear en</div>` + w.map((c) => `
      <button class="pop-item${c.key === cal.key ? " is-selected" : ""}" data-target="${esc(c.key)}">
        <span class="cal-target-dot" style="--c:${esc(c.color)}"></span>
        <span class="pop-item-text">${esc(c.name)}</span>
        <span class="pop-item-sub">${esc(accountById(c.accId)?.email || "")}</span>
      </button>`).join("");
  }

  renderHint() {
    const hint = this.q(".cal-add-hint");
    const text = this.q(".cal-add-input").value.trim();
    const q = text && parseQuickEvent(text, startOfDay(this.dayOffset));
    hint.hidden = !q;
    if (!q) return;
    const cal = this.targetCal();
    const d = q.start.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");
    hint.innerHTML = `${icon("calendar")}<span><b>${esc(q.title || "(Sin título)")}</b> · ${esc(d)} · ${q.allDay ? "todo el día" : `${fmtTime(q.start)}–${fmtTime(q.end)}`}${cal ? ` · ${esc(cal.name)}` : ""}</span><kbd>Enter</kbd>`;
  }

  async quickCreate() {
    const input = this.q(".cal-add-input");
    const text = input.value.trim();
    const cal = this.targetCal();
    if (!text) return;
    if (!cal) return showError("No hay ningún calendario con permiso de escritura.");
    const q = parseQuickEvent(text, startOfDay(this.dayOffset));
    if (!q.title) return toast("Falta el título del evento");
    const body = { summary: q.title, ...(q.allDay
      ? { start: { date: ymd(q.start) }, end: { date: ymd(q.end) } }
      : { start: { dateTime: q.start.toISOString() }, end: { dateTime: q.end.toISOString() } }) };
    input.value = "";
    this.renderHint();
    try {
      const created = await Data.calEvent(cal, "POST", null, body, false);
      this.afterChange();
      const sd = new Date(q.start); sd.setHours(0, 0, 0, 0);
      const off = Math.round((sd - startOfDay(0)) / 86400000);
      toast(`Creado «${q.title}» ${q.allDay ? "" : fmtTime(q.start)}${off !== this.dayOffset ? ` (${q.start.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric" })})` : ""}`, "Deshacer", async () => {
        try { await Data.calEvent(cal, "DELETE", created.id, undefined, false); this.afterChange(); } catch (e) { this.calError(cal, e, "deshacer"); }
      });
    } catch (e) {
      input.value = text;
      this.renderHint();
      this.calError(cal, e, "crear el evento");
    }
  }

  afterChange() {
    invalidate("ev|");
    this.loadEvents();
  }

  calError(cal, e, what) {
    const acc = accountById(cal?.accId);
    if (e?.status === 403 && acc) toast(`Falta permiso para editar el calendario de ${acc.email}.`, "Reconectar", () => reconnectAccount(acc.id));
    else showError(`No se pudo ${what}${acc ? ` (${acc.email})` : ""}.`);
  }

  /* ---------- Renombrar ---------- */
  startRename(ev, el) {
    const title = el.querySelector(".tl-title, .allday-text");
    if (!title || el.querySelector(".tl-rename")) return;
    const input = document.createElement("input");
    input.className = "tl-rename";
    input.value = ev.summary;
    input.maxLength = 300;
    title.replaceWith(input);
    el.classList.add("is-editing");
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const val = input.value.trim();
      if (!save || !val || val === ev.summary) return this.renderTimeline();
      const prev = ev.summary;
      ev.summary = ev.title = val;
      this.renderTimeline();
      const cal = this.calOf(ev);
      try { await Data.calEvent(cal, "PATCH", ev.id, { summary: val }, ev.organizer && ev.guests > 0); invalidate("ev|"); }
      catch (e) { ev.summary = ev.title = prev; this.renderTimeline(); this.calError(cal, e, "renombrar el evento"); }
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); });
  }

  /* ---------- Mover / borrar (popover) ---------- */
  openEvPop(ev, kind, btn) {
    const pop = this.q(".cal-ev-pop");
    closePopovers(pop);
    this.popEv = this.evKey(ev);
    const who = ev.guests ? (ev.organizer ? `Se avisará a ${ev.guests} invitado${ev.guests > 1 ? "s" : ""}.` : "Eres invitado: se quitará de tu calendario.") : "";
    const rec = ev.recurring ? "Evento periódico: solo esta vez." : "";
    const note = [rec, who].filter(Boolean).join(" ");
    if (kind === "delete") {
      pop.innerHTML = `
        <div class="cal-confirm">
          <div class="cal-confirm-q">¿Borrar <b>${esc(ev.title)}</b>?</div>
          ${note ? `<div class="cal-confirm-note">${esc(note)}</div>` : ""}
          <div class="cal-confirm-acts">
            <button class="btn sm" data-ev-cancel>Cancelar</button>
            <button class="btn btn-danger sm" data-ev-delete>${icon("trash")}Borrar</button>
          </div>
        </div>`;
    }
    pop.hidden = false;
    placePopover(pop, btn);
  }

  async onEvPop(e) {
    const ev = this.events.find((x) => this.evKey(x) === this.popEv);
    if (!ev || !e.target) return;
    if (e.target.closest("[data-ev-cancel]")) return closePopovers();
    const cal = this.calOf(ev);
    const notify = ev.organizer && ev.guests > 0;
    if (e.target.closest("[data-ev-delete]")) {
      closePopovers();
      this.events = this.events.filter((x) => x !== ev);
      this.renderTimeline();
      try { await Data.calEvent(cal, "DELETE", ev.id, undefined, notify); toast(`Borrado «${ev.title}»`); this.afterChange(); }
      catch (err) { this.calError(cal, err, "borrar el evento"); this.afterChange(); }
      return;
    }
  }

  /** Cambia inicio/fin (arrastrar o redimensionar) con deshacer. */
  async moveEvent(ev, start, end) {
    if (+start === +ev.start && +end === +ev.end) return this.renderTimeline();
    const cal = this.calOf(ev);
    const notify = ev.organizer && ev.guests > 0;
    const tz = ev.rawStart?.timeZone;
    const span = (a, b) => ({ start: { dateTime: a.toISOString(), ...(tz ? { timeZone: tz } : {}) }, end: { dateTime: b.toISOString(), ...(tz ? { timeZone: tz } : {}) } });
    const prev = { start: ev.start, end: ev.end };
    Object.assign(ev, { start, end });
    this.renderTimeline();
    try {
      await Data.calEvent(cal, "PATCH", ev.id, span(start, end), notify);
      invalidate("ev|");
      toast(`«${ev.title}» ${fmtTime(start)}–${fmtTime(end)}${notify ? " · invitados avisados" : ""}`, "Deshacer", async () => {
        try { await Data.calEvent(cal, "PATCH", ev.id, span(prev.start, prev.end), notify); this.afterChange(); } catch (err) { this.calError(cal, err, "deshacer"); }
      });
    } catch (err) {
      Object.assign(ev, prev);
      this.renderTimeline();
      this.calError(cal, err, "mover el evento");
    }
  }

  /* ---------- Arrastrar (mover) y estirar el borde inferior (duración), pasos de 15 min ---------- */
  dragStart(e) {
    if (e.button !== 0 || this.drag) return;
    const el = e.target.closest(".tl-event[data-ev]");
    if (!el || e.target.closest(".tl-acts, .tl-join, .tl-rename")) return;
    const ev = this.events.find((x) => this.evKey(x) === el.dataset.ev);
    if (!ev || ev.allDay || !ev.editable || !this.calOf(ev)?.writable) return;
    const tl = el.closest(".tl");
    const r = el.getBoundingClientRect();
    this.drag = {
      ev, el, tl, scroller: el.closest(".agenda-scroll"),
      mode: e.target.closest(".tl-resize") ? "resize" : "move",
      y0: e.clientY - tl.getBoundingClientRect().top,
      top: parseFloat(el.style.top), height: r.height, moved: false, delta: 0, pointerId: e.pointerId
    };
    e.preventDefault();
  }

  dragMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    // Auto-scroll cerca de los bordes del timeline visible
    const sr = d.scroller.getBoundingClientRect();
    if (e.clientY < sr.top + 24) d.scroller.scrollTop -= 10;
    else if (e.clientY > sr.bottom - 24) d.scroller.scrollTop += 10;
    const dy = e.clientY - d.tl.getBoundingClientRect().top - d.y0;
    if (!d.moved && Math.abs(dy) < 4) return;
    if (!d.moved) { d.moved = true; d.el.classList.add("is-dragging"); document.documentElement.classList.add(d.mode === "move" ? "is-grabbing" : "is-resizing"); }
    const hp = this.hourPx || HOUR_PX;
    const step = (15 / 60) * hp;
    let delta = Math.round(dy / step) * 15;
    const dur = (d.ev.end - d.ev.start) / 60e3;
    if (d.mode === "resize") delta = Math.max(delta, 15 - dur);
    d.delta = delta;
    const px = (delta / 60) * hp;
    if (d.mode === "move") d.el.style.top = `${d.top + px}px`;
    else d.el.style.height = `${Math.max(d.height + px, 16)}px`;
    const s = new Date(+d.ev.start + (d.mode === "move" ? delta * 60e3 : 0));
    const en = new Date(+d.ev.end + delta * 60e3);
    const t = d.el.querySelector(".tl-time");
    if (t) t.textContent = `${fmtTime(s)} – ${fmtTime(en)}`;
  }

  dragEnd(e, cancel) {
    const d = this.drag;
    if (!d || (e && e.pointerId !== d.pointerId)) return;
    this.drag = null;
    document.documentElement.classList.remove("is-grabbing", "is-resizing");
    if (!d.moved) return;
    // Que el clic final no abra el evento
    const swallow = (c) => { c.preventDefault(); c.stopPropagation(); };
    addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", swallow, { capture: true }), 0);
    setTimeout(() => d.el.classList.remove("is-dragging"), 0);
    if (cancel || !d.delta) return this.renderTimeline();
    const ms = d.delta * 60e3;
    this.moveEvent(d.ev, d.mode === "move" ? new Date(+d.ev.start + ms) : d.ev.start, new Date(+d.ev.end + ms));
  }

  changeDay(offset) {
    this.dayOffset = offset;
    this.scrollToNow = true;
    this.q(".agenda-body").innerHTML = skeletonRows(3, false);
    this.loadEvents();
  }

  async load() {
    const body = this.q(".agenda-body");
    this.renderDayNav();
    if (!state.accounts.length) { body.innerHTML = needsAccountState("calendar", "tu agenda"); this.setCount(0); return; }
    if (!this.calendars) body.innerHTML = skeletonRows(3, false);

    this.calendars = await Data.allCalendars();
    if (!this.cfg.calendars) {
      this.cfg.calendars = this.calendars.filter((c) => c.primary).map((c) => c.key);
      this.save();
    }
    this.renderPicker();
    this.renderTarget();
    await this.loadEvents();
  }

  tick(n) {
    if (this.drag) return;
    if (n % 5 === 0) this.loadEvents();
    else if (this.dayOffset === 0) this.renderTimeline();
  }

  renderPicker() {
    const sel = new Set(this.cfg.calendars || []);
    const html = state.accounts.map((acc) => {
      const cals = this.calendars.filter((c) => c.accId === acc.id)
        .sort((a, b) => (b.primary - a.primary) || a.name.localeCompare(b.name));
      if (!cals.length) return "";
      return `
        <div class="pop-label">${esc(acc.email)}</div>
        ${cals.map((c) => `
          <label class="check-row">
            <input type="checkbox" data-cal="${esc(c.key)}" ${sel.has(c.key) ? "checked" : ""} />
            <span class="check-box" style="--c:${esc(c.color)}">${icon("check")}</span>
            <span class="check-label" title="${esc(c.name)}">${esc(c.name)}</span>
          </label>`).join("")}`;
    }).join("");
    this.calPop.querySelector(".cal-list").innerHTML = html || '<div class="pop-empty">Sin calendarios</div>';

    const first = this.calendars.find((c) => sel.has(c.key));
    const acc = first && accountById(first.accId);
    this.q(".cal-open").href = calendarUrl(acc);
  }

  async loadEvents() {
    if (!state.accounts.length || !this.calendars) return;
    this.renderDayNav();
    const day = startOfDay(this.dayOffset);
    const selected = this.calendars.filter((c) => (this.cfg.calendars || []).includes(c.key));
    const failed = new Set();
    const results = await Promise.all(selected.map(async (cal) => {
      try { return await Data.events(cal, day); } catch (e) {
        console.error("calendar", cal.name, e);
        const acc = accountById(cal.accId);
        if (acc) failed.add(acc);
        return [];
      }
    }));
    const seen = new Set();
    this.events = results.flat().filter((e) => {
      const k = `${e.title}|${+e.start}|${+e.end}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    this.alerts = [...failed];
    this.renderTimeline();
  }

  renderFitBtn() {
    const b = this.q(".day-fit");
    const on = !!this.cfg.fit;
    b.innerHTML = icon(on ? "unfold-vertical" : "fold-vertical");
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Día entero (0–24 h) sin scroll · clic para la vista con scroll" : "Ver el día entero (0–24 h) sin scroll";
  }

  renderDayNav() {
    const d = startOfDay(this.dayOffset);
    const rel = this.dayOffset === 0 ? "Hoy" : this.dayOffset === 1 ? "Mañana" : this.dayOffset === -1 ? "Ayer" : "";
    const date = d.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");
    this.q(".day-label").textContent = rel ? `${rel} · ${date}` : date;
    this.q(".day-today").hidden = this.dayOffset === 0;
  }

  renderTimeline() {
    if (!this.calendars || this.drag) return;
    const body = this.q(".agenda-body");
    const prevScroll = body.querySelector(".agenda-scroll")?.scrollTop;
    const dayStart = startOfDay(this.dayOffset);
    const dayEnd = addDays(dayStart, 1);
    const isToday = this.dayOffset === 0;
    const nowMin = (new Date() - dayStart) / 60000;

    const allDay = this.events.filter((e) => e.allDay);
    const timed = this.events.filter((e) => !e.allDay).map((e) => {
      const s = Math.max(+e.start, +dayStart);
      const en = Math.min(+e.end, +dayEnd);
      return { ...e, sm: (s - dayStart) / 60000, em: Math.max((en - dayStart) / 60000, (s - dayStart) / 60000 + 15) };
    });
    this.setCount(this.events.length, "Eventos");

    const fit = !!this.cfg.fit;
    let startH = 7, endH = 21;
    timed.forEach((e) => { startH = Math.min(startH, Math.floor(e.sm / 60)); endH = Math.max(endH, Math.ceil(e.em / 60)); });
    if (isToday) { startH = Math.min(startH, Math.floor(nowMin / 60)); endH = Math.max(endH, Math.ceil(nowMin / 60)); }
    startH = fit ? 0 : Math.max(0, startH);
    endH = fit ? 24 : Math.min(24, endH);

    const allDayHtml = allDay.length
      ? `<div class="allday">${allDay.map((e) => `<a class="allday-chip" data-ev="${esc(this.evKey(e))}" style="--c:${esc(e.color)}" href="${esc(e.link || "#")}" target="_blank" rel="noopener" title="${esc(e.title)}"><span class="allday-text">${esc(e.title)}</span>${this.evActs(e)}</a>`).join("")}</div>`
      : "";
    const free = !(this.cfg.calendars || []).length
      ? '<div class="agenda-free">Ningún calendario seleccionado</div>'
      : !this.events.length ? `<div class="agenda-free">${isToday ? "Día libre. Sin eventos hoy." : "Sin eventos"}</div>` : "";

    // Día entero: primero se pinta el marco para medir el alto disponible y repartirlo entre las 24 h
    let hourPx = HOUR_PX;
    if (fit) {
      body.innerHTML = `${accountAlerts(this.alerts || [])}${allDayHtml}<div class="agenda-scroll is-fit">${free}</div>`;
      const sc = body.querySelector(".agenda-scroll");
      const freeH = sc.querySelector(".agenda-free")?.offsetHeight || 0;
      hourPx = Math.max(5, (sc.clientHeight - freeH - 22 - 8 - 6) / 24); // márgenes de .tl (10 + 12), su +8 y media etiqueta
    }
    this.hourPx = hourPx;
    const y = (min) => ((min - startH * 60) / 60) * hourPx;
    const labelEvery = hourPx < 13 ? 3 : hourPx < 20 ? 2 : 1;

    const rows = [];
    for (let h = startH; h <= endH; h++) {
      rows.push(`<div class="tl-hour${h % labelEvery ? " no-label" : ""}" style="top:${y(h * 60)}px"><span>${h % labelEvery ? "" : fmtHour(h % 24)}</span></div>`);
      if (h < endH && hourPx >= 26) rows.push(`<div class="tl-hour half" style="top:${y(h * 60 + 30)}px"></div>`);
    }

    const evHtml = layoutLanes(timed).map((e) => {
      const top = y(e.sm);
      const height = Math.max(y(e.em) - top - 2, fit ? 10 : 18);
      const compact = height < 38;
      const tiny = height < 22;
      const past = isToday ? e.em <= nowMin : this.dayOffset < 0;
      const current = isToday && e.sm <= nowMin && e.em > nowMin;
      const w = `(100% - var(--gutter)) / ${e.lanes}`;
      const time = `${fmtTime(e.start)} – ${fmtTime(e.end)}`;
      // Botón de unirse destacado si está en curso o empieza en <= 10 min
      const soon = isToday && e.sm - nowMin <= 10 && e.em > nowMin;
      const joinA = e.meet && !past
        ? `<a class="tl-join${soon ? " is-soon" : ""}" href="${esc(e.meet)}" target="_blank" rel="noopener" title="Unirse (${esc(e.meetName)})">${icon("video")}${compact && e.lanes > 1 ? "" : "<span>Unirse</span>"}</a>`
        : "";
      const chatB = e.guestEmails?.length && !past
        ? `<button class="tl-join tl-chat" data-ev-chat title="Chat de grupo con los ${e.guestEmails.length} convocados">${icon("message")}</button>` : "";
      const join = joinA || chatB ? `<span class="tl-pills">${chatB}${joinA}</span>` : "";
      const acts = this.evActs(e);
      const draggable = e.editable && !!this.calOf(e)?.writable && !e.allDay;
      return `
        <div data-ev="${esc(this.evKey(e))}" class="tl-event${draggable ? " is-draggable" : ""}${compact ? " compact" : ""}${tiny ? " tiny" : ""}${past ? " is-past" : ""}${current ? " is-now" : ""}${e.tentative ? " is-tentative" : ""}${join ? " has-join" : ""}"
           style="--c:${esc(e.color)};top:${top}px;height:${height}px;left:calc(var(--gutter) + ${w} * ${e.lane});width:calc(${w} - 3px)"
           title="${esc(`${e.title}\n${time}${e.location ? "\n" + e.location : ""}`)}">
          <a class="tl-open" href="${esc(e.link || "#")}" target="_blank" rel="noopener" aria-label="${esc(e.title)}"></a>
          <span class="tl-title">${esc(e.title)}</span>
          <span class="tl-time">${compact ? fmtTime(e.start) : time}</span>
          ${!compact && height > 58 && e.location ? `<span class="tl-loc">${esc(e.location)}</span>` : ""}
          ${join}
          ${acts}
          ${draggable && !compact ? '<span class="tl-resize" title="Arrastra para cambiar la duración"></span>' : ""}
        </div>`;
    }).join("");

    const nowLine = isToday && nowMin >= startH * 60 && nowMin <= endH * 60 ? `<div class="tl-now" style="top:${y(nowMin)}px"></div>` : "";
    body.innerHTML = `
      ${accountAlerts(this.alerts || [])}
      ${allDayHtml}
      <div class="agenda-scroll${fit ? " is-fit" : ""}">
        ${free}
        <div class="tl" style="height:${(endH - startH) * hourPx + 8}px">${rows.join("")}${evHtml}${nowLine}</div>
      </div>`;

    const scroller = body.querySelector(".agenda-scroll");
    if (fit) { scroller.scrollTop = 0; this.scrollToNow = false; return; }
    if (this.scrollToNow) {
      const target = isToday ? nowMin - 90 : timed.length ? Math.min(...timed.map((e) => e.sm)) - 30 : 8 * 60;
      scroller.scrollTop = Math.max(0, y(target));
      this.scrollToNow = false;
    } else if (prevScroll != null) {
      scroller.scrollTop = prevScroll;
    }
  }
}

/* ==========================================================================
   Widget: Correo
   ========================================================================== */
function mailTime(ms) {
  const d = new Date(ms);
  const today = startOfDay(0);
  if (d >= today) return fmtTime(d);
  if (d >= addDays(today, -1)) return "Ayer";
  if (d >= addDays(today, -6)) return d.toLocaleDateString(LOCALE, { weekday: "short" }).replace(".", "");
  return d.toLocaleDateString(LOCALE, { day: "numeric", month: "short" }).replace(".", "");
}

const attViewable = (mime) => /^(image\/|application\/pdf|text\/plain|video\/|audio\/)/.test(mime || "");
const attIcon = (mime) => (/^image\//.test(mime) ? "image" : /pdf/.test(mime) ? "file-text" : "paperclip");

class MailWidget extends Widget {
  template() {
    return `
      <section class="card mail-card" style="--tone: var(--mail)">
        ${this.head({ title: "Correo", iconName: "mail", extra: `
          <div class="toggle-mini mail-mode" role="group" aria-label="Mostrar">
            <button data-mode="all">Todos</button><button data-mode="unread">No leídos</button>
          </div>
          <button class="btn btn-ghost icon-only sm mail-density"></button>
          <a class="btn btn-ghost icon-only sm mail-open" href="https://mail.google.com/mail/u/0/#inbox" target="_blank" rel="noopener" title="Abrir Gmail">${icon("arrow-up-right")}</a>` })}
        <div class="segmented mail-filter" hidden></div>
        <div class="mail-bulk" hidden></div>
        <div class="card-body mail-body"></div>
        <div class="popover popover-end label-pop" id="${this.id}-labels" hidden>
          <div class="pop-search">${icon("search")}<input class="label-search" type="text" placeholder="Etiquetar como…" autocomplete="off" spellcheck="false" /></div>
          <div class="label-list"></div>
        </div>
        <div class="popover popover-end att-pop" id="${this.id}-att" hidden></div>
      </section>`;
  }

  mount() {
    this.byAccount = {};
    this.labelsByAccount = {};
    this.renderMode();
    this.on(this.q(".mail-density"), "click", () => {
      this.cfg.compact = !this.cfg.compact;
      this.save();
      this.renderMode();
      if (this.loaded) this.render();
    });
    this.expanded = new Set();
    this.threadsOpen = new Set();
    this.sel = new Set(); // "accId|msgId"
    this.on(this.q(".mail-bulk"), "click", (e) => {
      const b = e.target.closest("[data-bulk]");
      if (!b) return;
      const act = b.dataset.bulk;
      if (act === "clear") { this.sel.clear(); return this.render(); }
      if (act === "all") {
        const all = this.visibleIds();
        const every = all.every((k) => this.sel.has(k));
        all.forEach((k) => (every ? this.sel.delete(k) : this.sel.add(k)));
        return this.render();
      }
      const refs = [...this.sel].map((k) => { const [a, id] = k.split("|"); return this.findMail(a, id); }).filter(Boolean);
      this.sel.clear();
      this.bulk(refs, act);
    });
    this.on(this.q(".mail-body"), "click", (e) => {
      const sel = e.target.closest("[data-mail-sel]");
      if (sel) {
        e.preventDefault();
        e.stopPropagation();
        const keys = sel.dataset.mailSel.split(",");
        const on = !keys.every((k) => this.sel.has(k));
        keys.forEach((k) => (on ? this.sel.add(k) : this.sel.delete(k)));
        return this.render();
      }
      const th = e.target.closest("[data-mail-thread]");
      if (th) {
        e.preventDefault();
        e.stopPropagation();
        const k = th.dataset.mailThread;
        this.threadsOpen.has(k) ? this.threadsOpen.delete(k) : this.threadsOpen.add(k);
        return this.render();
      }
      // Clic en el correo: expande/pliega la vista previa (Ctrl/Cmd/Shift + clic abre Gmail como siempre)
      const link = e.target.closest(".mail-link");
      if (link && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
        e.preventDefault();
        const k = `${link.dataset.acc}|${link.dataset.id}`;
        this.expanded.has(k) ? this.expanded.delete(k) : this.expanded.add(k);
        this.render();
        if (this.expanded.has(k)) {
          this.loadPreview(link.dataset.acc, link.dataset.id);
          const ref = this.findMail(link.dataset.acc, link.dataset.id);
          if (ref?.m.hasAtt) this.loadAttachments(ref).then(() => this.render());
        }
        return;
      }
      const trb = e.target.closest("[data-mail-tr]");
      if (trb) { e.preventDefault(); this.translateMail(trb.dataset.mailTr); return; }
      const b = e.target.closest("[data-mail-act]");
      if (!b) return;
      e.preventDefault();
      const ref = this.findMail(b.dataset.acc, b.dataset.id);
      if (!ref) return;
      const act = b.dataset.mailAct;
      // Fila de hilo plegado con varios correos: la acción va a todo el hilo
      const thread = b.dataset.thread ? b.dataset.thread.split(",").map((id) => this.findMail(b.dataset.acc, id)).filter(Boolean) : null;
      if (thread?.length > 1 && (act === "archive" || act === "trash" || act === "read")) {
        return this.bulk(thread, act === "read" ? (thread.some((r) => r.m.unread) ? "read" : "unread") : act);
      }
      if (act === "archive" || act === "trash") this.removeMail(ref, act);
      if (act === "read") this.toggleRead(ref);
      if (act === "att") this.openAttachments(ref, b);
      // "label": el handler global de [data-popover] abre el popover después de esto
      if (act === "label") {
        const pop = this.q(".label-pop");
        const same = this.labelRef?.accId === ref.acc.id && this.labelRef?.id === ref.m.id;
        if (!pop.hidden && !same) pop.hidden = true; // otro correo: que el handler global lo reabra aquí
        this.openLabels(ref);
      }
    });
    const onAtt = (e) => {
      const row = e.target.closest(".att-row");
      if (!row) return;
      e.preventDefault();
      e.stopPropagation();
      this.attAction(row, !!e.target.closest(".att-dl"));
    };
    this.on(this.q(".att-pop"), "click", onAtt);
    this.on(this.q(".mail-body"), "click", (e) => { if (e.target.closest(".att-inline")) onAtt(e); });
    this.on(this.q(".label-search"), "input", () => this.renderLabels());
    this.on(this.q(".label-list"), "click", (e) => {
      const b = e.target.closest("[data-label]");
      if (b) this.toggleLabel(b.dataset.label);
    });
    // Otra tarjeta de correo ha archivado/borrado/etiquetado algo
    this.onBus("mail", (e) => { if (e.detail.from !== this) { this.loaded = false; this.load(); } });
    this.on(this.q(".mail-mode"), "click", (e) => {
      const b = e.target.closest("[data-mode]");
      if (!b) return;
      const unreadOnly = b.dataset.mode === "unread";
      if (unreadOnly === !!this.cfg.unreadOnly) return;
      this.cfg.unreadOnly = unreadOnly;
      this.save();
      this.renderMode();
      this.loaded = false;
      tracked(() => this.load());
    });
    this.on(this.q(".mail-filter"), "click", (e) => {
      const b = e.target.closest("[data-filter]");
      if (!b) return;
      this.cfg.filter = b.dataset.filter;
      this.save();
      this.render();
    });
  }

  renderMode() {
    const mode = this.cfg.unreadOnly ? "unread" : "all";
    this.qa(".mail-mode [data-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.mode === mode));
    const compact = !!this.cfg.compact;
    this.q(".mail-card").classList.toggle("is-compact", compact);
    const d = this.q(".mail-density");
    d.innerHTML = icon(compact ? "rows" : "list");
    d.title = compact ? "Vista normal" : "Vista compacta";
    d.setAttribute("aria-pressed", String(compact));
  }

  async load() {
    const body = this.q(".mail-body");
    if (!state.accounts.length) {
      body.innerHTML = needsAccountState("mail", "tu correo");
      this.setCount(0);
      this.q(".mail-filter").hidden = true;
      return;
    }
    if (!this.loaded) body.innerHTML = skeletonRows(5);
    const [results, labels] = await Promise.all([
      Promise.allSettled(state.accounts.map((a) => Data.mail(a, !!this.cfg.unreadOnly))),
      Promise.allSettled(state.accounts.map((a) => Data.labels(a)))
    ]);
    this.labelsByAccount = {};
    labels.forEach((r, i) => { this.labelsByAccount[state.accounts[i].id] = r.status === "fulfilled" ? r.value : []; });
    this.byAccount = {};
    results.forEach((r, i) => {
      const acc = state.accounts[i];
      this.byAccount[acc.id] = r.status === "fulfilled" ? r.value : { unread: 0, items: [], error: true };
    });
    this.loaded = true;
    this.render();
  }

  tick() { this.load(); }

  render() {
    let f = this.cfg.filter || "all";
    if (f !== "all" && !accountById(f)) f = "all";
    const accs = state.accounts.filter((a) => f === "all" || a.id === f);

    const filter = this.q(".mail-filter");
    filter.hidden = !multiAccount();
    if (multiAccount()) {
      const total = state.accounts.reduce((n, a) => n + (this.byAccount[a.id]?.unread || 0), 0);
      filter.innerHTML =
        `<button data-filter="all" class="${f === "all" ? "is-active" : ""}">Todas <span class="seg-count">${total}</span></button>` +
        state.accounts.map((a) => `
          <button data-filter="${esc(a.id)}" class="${f === a.id ? "is-active" : ""}" title="${esc(a.email)}">
            <span class="seg-dot" style="--h:${hueFor(a.email)}"></span>${esc(a.email.split("@")[0])}
            <span class="seg-count">${this.byAccount[a.id]?.unread ?? "–"}</span>
          </button>`).join("");
    }

    this.setCount(accs.reduce((n, a) => n + (this.byAccount[a.id]?.unread || 0), 0), "No leídos");
    const target = accs.length === 1 ? accs[0] : state.accounts[0];
    this.q(".mail-open").href = gmailUrl(target);

    const items = accs.flatMap((a) => this.byAccount[a.id]?.items || []).sort((a, b) => b.date - a.date);
    const failed = accs.filter((a) => this.byAccount[a.id]?.error);
    const showAcct = multiAccount() && f === "all";

    // Hilos: el correo más reciente representa al hilo; el resto, plegados debajo
    const threads = new Map();
    for (const m of items) {
      const k = `${m.accId}|${m.threadId || m.id}`;
      if (!threads.has(k)) threads.set(k, []);
      threads.get(k).push(m);
    }
    const present = new Set(items.map((m) => `${m.accId}|${m.id}`));
    for (const k of [...this.sel]) if (!present.has(k)) this.sel.delete(k);
    this.renderBulk(items);
    const rows = [];
    for (const [k, list] of threads) {
      const open = this.threadsOpen.has(k);
      rows.push(this.mailRowHtml(list[0], { showAcct, thread: list, threadKey: k, open }));
      if (open) list.slice(1).forEach((m) => rows.push(this.mailRowHtml(m, { showAcct, child: true })));
    }
    this.q(".mail-body").innerHTML = accountAlerts(failed) + (items.length
      ? rows.join("")
      : failed.length ? "" : this.cfg.unreadOnly
        ? emptyState("inbox", "Bandeja al día", "No tienes correos sin leer.")
        : emptyState("inbox", "Bandeja vacía", "No hay correos en la bandeja de entrada."));
  }

  /** Una fila de correo. thread = correos del hilo (el primero es este); child = correo antiguo de un hilo desplegado. */
  mailRowHtml(m, { showAcct, thread = [m], threadKey = "", open = false, child = false }) {
    const acc = accountById(m.accId);
    const many = !child && thread.length > 1;
    const unread = many ? thread.some((x) => x.unread) : m.unread;
    const hasAtt = many ? thread.some((x) => x.hasAtt) : m.hasAtt;
    const ids = `data-acc="${esc(m.accId)}" data-id="${esc(m.id)}"${many ? ` data-thread="${esc(thread.map((x) => x.id).join(","))}"` : ""}`;
    const selKeys = (many && !open ? thread : [m]).map((x) => `${x.accId}|${x.id}`);
    const checked = selKeys.every((k) => this.sel.has(k));
    const part = !checked && selKeys.some((k) => this.sel.has(k));
    const selBox = `<span class="mail-sel${checked ? " is-on" : part ? " is-part" : ""}" role="checkbox" aria-checked="${checked ? "true" : part ? "mixed" : "false"}" data-mail-sel="${esc(selKeys.join(","))}" title="Seleccionar${many && !open ? " el hilo" : ""}">${icon(part ? "minus" : "check")}</span>`;
    const thBtn = many ? `<span class="mail-thread-btn${open ? " is-open" : ""}" role="button" data-mail-thread="${esc(threadKey)}" title="${open ? "Plegar" : "Desplegar"} el hilo (${thread.length} correos)">${icon("chevron-down")}${thread.length}</span>` : "";
    const acctDot = showAcct ? `<span class="mail-acct" style="--h:${hueFor(acc?.email)}" title="${esc(acc?.email)}"></span>` : "";
    const time = `<span class="mail-time">${mailTime(m.date)}</span>`;
    const cls = `mail-item${unread ? " is-unread" : ""}${this.expanded.has(`${m.accId}|${m.id}`) ? " is-expanded" : ""}${child ? " is-thread-child" : ""}${many ? " is-thread" : ""}${checked ? " is-selected" : ""}`;
    const actions = `
              <div class="mail-actions">
                ${hasAtt && !many ? `<button class="btn btn-ghost icon-only sm" data-mail-act="att" data-popover="${this.id}-att" aria-haspopup="true" ${ids} title="Ver adjuntos">${icon("paperclip")}</button>` : ""}
                <button class="btn btn-ghost icon-only sm" data-mail-act="read" ${ids} title="${unread ? "Marcar como leído" : "Marcar como no leído"}${many ? " (todo el hilo)" : ""}">${icon(unread ? "mail-open" : "mail")}</button>
                <button class="btn btn-ghost icon-only sm" data-mail-act="label" data-popover="${this.id}-labels" aria-haspopup="true" ${ids} title="Etiquetar">${icon("tag")}</button>
                <button class="btn btn-ghost icon-only sm" data-mail-act="archive" ${ids} title="Archivar${many ? " el hilo" : ""}">${icon("archive")}</button>
                <button class="btn btn-ghost icon-only sm" data-mail-act="trash" ${ids} title="Eliminar${many ? " el hilo" : ""}">${icon("trash")}</button>
                <a class="btn btn-ghost icon-only sm" href="${esc(m.link)}" target="_blank" rel="noopener" title="Abrir en Gmail">${icon("arrow-up-right")}</a>
              </div>`;
    const badges = this.badges(many ? { ...m, hasAtt } : m);
    if (this.cfg.compact) return `
            <div class="${cls}">
              ${selBox}
              <a class="mail-link" href="${esc(m.link)}" target="_blank" rel="noopener" ${ids} title="${esc(`${m.from.name} · ${m.subject}`)}">
                <span class="mail-from">${esc(m.from.name)}</span>
                ${thBtn}${acctDot}
                <span class="mail-line"><span class="mail-subject">${esc(m.subject)}</span>${m.snippet ? `<span class="mail-snippet"> — ${esc(m.snippet)}</span>` : ""}</span>
                ${badges}
                ${time}
              </a>${actions}
              ${this.previewHtml(m)}
            </div>`;
    return `
            <div class="${cls}">
              ${selBox}
              <a class="mail-link" href="${esc(m.link)}" target="_blank" rel="noopener" ${ids}>
                ${avatar(m.from.name, m.from.email)}
                <div class="mail-main">
                  <div class="mail-top">
                    <span class="mail-from">${esc(m.from.name)}</span>
                    ${thBtn}${acctDot}
                    ${time}
                  </div>
                  <div class="mail-sub-row">
                    <div class="mail-subject">${esc(m.subject)}</div>
                    ${badges}
                  </div>
                  ${m.snippet ? `<div class="mail-snippet">${esc(m.snippet)}</div>` : ""}
                </div>
              </a>${actions}
              ${this.previewHtml(m)}
            </div>`;
  }

  visibleIds() {
    return [...this.qa(".mail-item:not(.is-thread-child) [data-mail-sel]")].flatMap((e) => e.dataset.mailSel.split(","));
  }

  /** Barra de acciones en lote (aparece al seleccionar). */
  renderBulk() {
    const bar = this.q(".mail-bulk");
    const n = this.sel.size;
    this.q(".mail-card").classList.toggle("has-selection", n > 0);
    bar.hidden = !n;
    if (!n) return;
    const refs = [...this.sel].map((k) => { const [a, id] = k.split("|"); return this.findMail(a, id); }).filter(Boolean);
    const anyUnread = refs.some((r) => r.m.unread);
    bar.innerHTML = `
      <button class="mail-sel is-on" data-bulk="all" title="Seleccionar / quitar todos">${icon("check")}</button>
      <span class="mail-bulk-n">${n} ${n === 1 ? "seleccionado" : "seleccionados"}</span>
      <span class="mail-bulk-acts">
        ${anyUnread ? `<button class="btn btn-ghost sm" data-bulk="read" title="Marcar como leídos">${icon("mail-open")}Leído</button>`
          : `<button class="btn btn-ghost sm" data-bulk="unread" title="Marcar como no leídos">${icon("mail")}No leído</button>`}
        <button class="btn btn-ghost sm" data-bulk="archive" title="Archivar">${icon("archive")}Archivar</button>
        <button class="btn btn-ghost sm danger" data-bulk="trash" title="Mover a la papelera">${icon("trash")}Eliminar</button>
        <button class="btn btn-ghost icon-only sm" data-bulk="clear" title="Quitar selección">${icon("x")}</button>
      </span>`;
  }

  /** Acción sobre varios correos: read | unread | archive | trash (con deshacer para archivar/eliminar). */
  async bulk(refs, act) {
    if (!refs.length) return;
    const byAcc = new Map();
    for (const r of refs) { if (!byAcc.has(r.acc.id)) byAcc.set(r.acc.id, { acc: r.acc, data: r.data, list: [] }); byAcc.get(r.acc.id).list.push(r.m); }
    const n = refs.length;
    if (act === "read" || act === "unread") {
      const unread = act === "unread";
      const prev = refs.map((r) => [r, r.m.unread]);
      for (const r of refs) {
        if (r.m.unread === unread) continue;
        r.m.unread = unread;
        r.m.labelIds = unread ? [...new Set([...r.m.labelIds, "UNREAD"])] : r.m.labelIds.filter((x) => x !== "UNREAD");
        r.data.unread = Math.max(0, r.data.unread + (unread ? 1 : -1));
      }
      this.render();
      for (const { acc, list } of byAcc.values()) {
        try {
          await tracked(() => Data.mailBatchModify(acc, list.map((m) => m.id), unread ? { add: ["UNREAD"] } : { remove: ["UNREAD"] }));
          this.mailChanged(acc);
        } catch (e) {
          prev.filter(([r]) => r.acc.id === acc.id).forEach(([r, u]) => { r.m.unread = u; });
          this.render();
          this.mailError(acc, e, unread ? "marcar como no leídos" : "marcar como leídos");
        }
      }
      return;
    }
    // Archivar / eliminar: se quitan ya de la lista
    const removed = [];
    for (const { data, list } of byAcc.values()) {
      for (const m of list) {
        const idx = data.items.indexOf(m);
        if (idx < 0) continue;
        data.items.splice(idx, 1);
        if (m.unread) data.unread = Math.max(0, data.unread - 1);
        removed.push({ data, m, idx });
      }
    }
    this.render();
    const restore = () => {
      for (const { data, m, idx } of [...removed].reverse()) {
        data.items.splice(Math.min(idx, data.items.length), 0, m);
        if (m.unread) data.unread += 1;
      }
      this.render();
    };
    const run = async (undo) => {
      for (const { acc, list } of byAcc.values()) {
        const ids = list.map((m) => m.id);
        if (act === "archive") await tracked(() => Data.mailBatchModify(acc, ids, undo ? { add: ["INBOX"] } : { remove: ["INBOX"] }));
        else for (const id of ids) await tracked(() => (undo ? Data.mailUntrash(acc, id) : Data.mailTrash(acc, id)));
        this.mailChanged(acc);
      }
    };
    try {
      await run(false);
      toast(`${n} ${n === 1 ? "correo" : "correos"} ${act === "archive" ? "archivado" : "movido"}${n === 1 ? "" : "s"}${act === "trash" ? " a la papelera" : ""}`, "Deshacer", async () => {
        restore();
        try { await run(true); } catch (e) { showError("No se pudo deshacer."); this.loaded = false; this.load(); }
      });
    } catch (e) {
      restore();
      this.mailError([...byAcc.values()][0].acc, e, act === "archive" ? "archivar" : "eliminar");
      this.loaded = false;
      this.load();
    }
  }

  /* ---------- Vista previa ---------- */
  previewHtml(m) {
    const k = `${m.accId}|${m.id}`;
    if (!this.expanded.has(k)) return "";
    const p = (this.previews ||= new Map()).get(k);
    const tr = (this.mtr ||= new Map()).get(k);
    const ready = p && !p.loading && !p.error && p.segs?.length;
    const bar = ready ? `<div class="mail-tr-bar">
        <button class="btn btn-ghost sm" data-mail-tr="${esc(k)}"${tr?.busy ? " disabled" : ""}>${icon("languages")}${tr?.busy ? "Traduciendo…" : tr?.on ? "Ver original" : "Traducir"}</button>
        ${tr?.on && tr.source ? `<span class="mail-tr-note">Traducido del ${esc(tr.source)} al español</span>` : ""}
        ${tr?.error ? `<span class="mail-tr-note is-err">${esc(tr.error)}</span>` : ""}
      </div>` : "";
    return `<div class="mail-preview">${bar}${
      !p || p.loading ? '<div class="mail-preview-loading">Cargando…</div>'
      : p.error ? '<div class="mail-preview-loading">No se pudo cargar el correo.</div>'
      : tr?.on && tr.text != null ? `<b class="mail-tr-subject">${esc(tr.subject)}</b>\n${esc(tr.text)}`
      : segmentsHtml(p.segs) || '<div class="mail-preview-loading">(Sin contenido de texto)</div>'}${
      m.hasAtt ? `<div class="att-inline" data-att-inline="${esc(k)}">${this.attListHtml(m.accId, m.id, true)}</div>` : ""}</div>`;
  }

  async translateMail(k) {
    const tr = (this.mtr ||= new Map()).get(k);
    if (tr?.busy) return;
    if (tr?.text != null) { tr.on = !tr.on; return this.render(); }
    const p = this.previews?.get(k);
    if (!p?.segs) return;
    const [accId, id] = k.split("|");
    const subject = this.findMail(accId, id)?.m.subject || "";
    this.mtr.set(k, { busy: true });
    this.render();
    try {
      const { source, out } = await translateToEs([subject, p.segs.map((x) => x.t).join("")]);
      this.mtr.set(k, source === "es" ? { error: "Ya está en español." } : { on: true, source, subject: out[0], text: out[1] });
    } catch (e) {
      this.mtr.set(k, { error: e.message });
    }
    this.render();
  }

  /* ---------- Adjuntos ---------- */
  attListHtml(accId, id, inline = false) {
    const k = `${accId}|${id}`;
    const a = (this.atts ||= new Map()).get(k);
    if (!a || a.loading) return '<div class="pop-empty">Cargando adjuntos…</div>';
    if (a.error) return '<div class="pop-empty">No se pudieron leer los adjuntos.</div>';
    if (!a.list.length) return '<div class="pop-empty">Sin adjuntos descargables.</div>';
    const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n > 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
    return (inline ? "" : '<div class="pop-label">Adjuntos</div>') + a.list.map((f, i) => `
      <div class="att-row" data-att-k="${esc(k)}" data-att-i="${i}">
        <button class="pop-item att-view" title="${esc(attViewable(f.mime) ? "Ver en una pestaña nueva" : "Descargar")}">
          ${icon(attIcon(f.mime))}<span class="pop-item-text">${esc(f.name)}</span><span class="pop-item-sub">${size(f.size)}</span>
        </button>
        <button class="btn btn-ghost icon-only sm att-dl" title="Descargar">${icon("download")}</button>
      </div>`).join("");
  }

  async loadAttachments(ref) {
    const k = `${ref.acc.id}|${ref.m.id}`;
    this.atts ||= new Map();
    if (this.atts.get(k)?.list) return;
    this.atts.set(k, { loading: true });
    try { this.atts.set(k, { list: await Data.mailAttachments(ref.acc, ref.m.id) }); }
    catch (e) { console.error("mail att", e); this.atts.set(k, { error: true }); }
  }

  async openAttachments(ref, btn) {
    const pop = this.q(".att-pop");
    const k = `${ref.acc.id}|${ref.m.id}`;
    if (!pop.hidden && pop.dataset.k !== k) pop.hidden = true; // otro correo: que el handler global lo reabra
    pop.dataset.k = k;
    pop.innerHTML = this.attListHtml(ref.acc.id, ref.m.id);
    await this.loadAttachments(ref);
    if (pop.dataset.k !== k) return;
    pop.innerHTML = this.attListHtml(ref.acc.id, ref.m.id);
    if (!pop.hidden) placePopover(pop, btn);
  }

  async attAction(row, download) {
    const k = row.dataset.attK;
    const f = this.atts?.get(k)?.list?.[Number(row.dataset.attI)];
    if (!f) return;
    const [accId, id] = [k.slice(0, k.lastIndexOf("|")), k.slice(k.lastIndexOf("|") + 1)];
    const acc = accountById(accId);
    row.classList.add("is-loading");
    try {
      const url = URL.createObjectURL(await Data.mailAttachmentBlob(acc, id, f));
      if (!download && attViewable(f.mime)) open(url, "_blank");
      else Object.assign(document.createElement("a"), { href: url, download: f.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60e3);
    } catch (e) {
      console.error("mail att", e);
      showError(`No se pudo abrir «${f.name}».`);
    } finally { row.classList.remove("is-loading"); }
  }

  async loadPreview(accId, id) {
    const k = `${accId}|${id}`;
    const acc = accountById(accId);
    if (!acc) return;
    this.previews ||= new Map();
    if (this.previews.get(k)?.segs) return;
    this.previews.set(k, { loading: true });
    try {
      this.previews.set(k, { segs: await Data.mailBody(acc, id) });
    } catch (e) {
      console.error("mail preview", e);
      this.previews.set(k, { error: true });
    }
    if (this.expanded.has(k)) this.render();
  }

  /* ---------- Etiquetas ---------- */
  badges(m) {
    const labels = this.labelsByAccount[m.accId] || [];
    const own = labels.filter((l) => m.labelIds.includes(l.id));
    const clip = m.hasAtt ? `<span class="mail-clip" title="Tiene adjuntos">${icon("paperclip")}</span>` : "";
    if (!own.length) return clip;
    return clip + `<span class="mail-labels">${own.map((l) => {
      const short = l.name.split("/").pop();
      const style = l.color ? ` style="--lb-bg:${esc(l.color.backgroundColor)};--lb-fg:${esc(l.color.textColor)}"` : "";
      return `<span class="mail-label${l.color ? " has-color" : ""}"${style} title="${esc(l.name)}">${esc(short)}</span>`;
    }).join("")}</span>`;
  }

  findMail(accId, id) {
    const data = this.byAccount[accId];
    const m = data?.items.find((x) => x.id === id);
    const acc = accountById(accId);
    return m && acc ? { acc, data, m } : null;
  }

  openLabels(ref) {
    this.labelRef = { accId: ref.acc.id, id: ref.m.id };
    this.q(".label-search").value = "";
    this.renderLabels();
  }

  renderLabels() {
    const ref = this.labelRef && this.findMail(this.labelRef.accId, this.labelRef.id);
    const list = this.q(".label-list");
    if (!ref) { list.innerHTML = ""; return; }
    const term = this.q(".label-search").value.trim().toLowerCase();
    const labels = (this.labelsByAccount[ref.acc.id] || []).filter((l) => !term || l.name.toLowerCase().includes(term));
    list.innerHTML = labels.length
      ? labels.map((l) => `
          <button class="pop-item${ref.m.labelIds.includes(l.id) ? " is-selected" : ""}" data-label="${esc(l.id)}">
            <span class="label-dot"${l.color ? ` style="background:${esc(l.color.backgroundColor)}"` : ""}></span>
            <span class="pop-item-text">${esc(l.name)}</span>${icon("check", "icon pop-check")}
          </button>`).join("")
      : `<div class="pop-empty">${term ? "Ninguna etiqueta coincide." : "Esta cuenta no tiene etiquetas."}</div>`;
  }

  async toggleLabel(labelId) {
    const ref = this.labelRef && this.findMail(this.labelRef.accId, this.labelRef.id);
    if (!ref) return;
    const { acc, m } = ref;
    const had = m.labelIds.includes(labelId);
    m.labelIds = had ? m.labelIds.filter((x) => x !== labelId) : [...m.labelIds, labelId];
    this.render();
    this.renderLabels();
    try {
      await tracked(() => Data.mailModify(acc, m.id, had ? { remove: [labelId] } : { add: [labelId] }));
      this.mailChanged(acc);
    } catch (e) {
      m.labelIds = had ? [...m.labelIds, labelId] : m.labelIds.filter((x) => x !== labelId);
      this.render();
      this.renderLabels();
      this.mailError(acc, e, "etiquetar el correo");
    }
  }

  /* ---------- Leído / no leído ---------- */
  async toggleRead({ acc, data, m }) {
    const wasUnread = m.unread;
    const apply = (unread) => {
      m.unread = unread;
      m.labelIds = unread ? [...new Set([...m.labelIds, "UNREAD"])] : m.labelIds.filter((x) => x !== "UNREAD");
      data.unread = Math.max(0, data.unread + (unread ? 1 : -1));
      this.render();
    };
    apply(!wasUnread);
    try {
      await tracked(() => Data.mailModify(acc, m.id, wasUnread ? { remove: ["UNREAD"] } : { add: ["UNREAD"] }));
      this.mailChanged(acc);
    } catch (e) {
      apply(wasUnread);
      this.mailError(acc, e, wasUnread ? "marcar como leído" : "marcar como no leído");
    }
  }

  /* ---------- Archivar / eliminar ---------- */
  async removeMail({ acc, data, m }, act) {
    const idx = data.items.indexOf(m);
    data.items.splice(idx, 1);
    if (m.unread) data.unread = Math.max(0, data.unread - 1);
    this.render();
    const restore = () => {
      data.items.splice(Math.min(idx, data.items.length), 0, m);
      if (m.unread) data.unread += 1;
      this.render();
    };
    try {
      if (act === "archive") await tracked(() => Data.mailModify(acc, m.id, { remove: ["INBOX"] }));
      else await tracked(() => Data.mailTrash(acc, m.id));
      this.mailChanged(acc);
      toast(act === "archive" ? "Correo archivado" : "Correo movido a la papelera", "Deshacer", async () => {
        restore();
        try {
          if (act === "archive") await tracked(() => Data.mailModify(acc, m.id, { add: ["INBOX"] }));
          else await tracked(() => Data.mailUntrash(acc, m.id));
          this.mailChanged(acc);
        } catch (e) {
          this.mailError(acc, e, "deshacer");
          this.loaded = false;
          this.load();
        }
      });
    } catch (e) {
      restore();
      this.mailError(acc, e, act === "archive" ? "archivar el correo" : "eliminar el correo");
    }
  }

  mailChanged(acc) {
    invalidate(`mail|${acc.id}|`);
    emit("mail", { accId: acc.id, from: this });
  }

  mailError(acc, e, what) {
    // 403 = el token no tiene gmail.modify (concedido antes del cambio de scope)
    if (e?.status === 403) {
      toast(`Falta permiso para modificar el correo de ${acc.email}.`, "Reconectar", () => reconnectAccount(acc.id));
    } else {
      showError(`No se pudo ${what} (${acc.email}).`);
    }
  }
}

/* ==========================================================================
   Widget: Tareas (accionables)
   ========================================================================== */
/** Días que faltan hasta el domingo de esta semana (semana de lunes a domingo). */
const daysToSunday = () => (7 - new Date().getDay()) % 7;

function dueInfo(due) {
  if (!due) return null;
  const [y, m, d] = due.slice(0, 10).split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const diff = Math.round((date - startOfDay(0)) / 86400000);
  const wk = daysToSunday();
  const label = diff === 0 ? "Hoy" : diff === 1 ? "Mañana" : diff === -1 ? "Ayer"
    : diff > 1 && diff <= wk ? capitalize(date.toLocaleDateString(LOCALE, { weekday: "long" }))
    : diff > wk && diff <= wk + 7 ? `${capitalize(date.toLocaleDateString(LOCALE, { weekday: "short" }).replace(".", ""))} ${d}`
    : date.toLocaleDateString(LOCALE, { day: "numeric", month: "short", ...(y !== new Date().getFullYear() ? { year: "numeric" } : {}) }).replace(".", "");
  return { label, cls: diff < 0 ? "is-overdue" : diff === 0 ? "is-today" : "" };
}

/* Hora de las tareas: la API de Google Tasks descarta la hora del vencimiento,
   así que se guarda aparte ("taskTimes" = { taskId: "HH:MM" }) y solo se ve aquí. */
let taskTimes = {};
chrome.storage.local.get("taskTimes", (o) => { taskTimes = o.taskTimes || {}; });
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.taskTimes) taskTimes = ch.taskTimes.newValue || {}; });
function setTaskTime(id, hm) {
  if (hm) taskTimes[id] = hm; else delete taskTimes[id];
  chrome.storage.local.set({ taskTimes: { ...taskTimes } });
}

/* Origen de la tarea (creada desde Chat, Gmail o Docs): la API lo da en
   assignmentInfo.linkToTask (Chat/Docs) o en links[] (Gmail, solo lectura). */
function taskSource(t) {
  const ai = t.assignmentInfo || {};
  const l = (t.links || []).find((x) => x?.link);
  const url = ai.linkToTask || l?.link;
  if (!url || !/^https:\/\//i.test(url)) return null;
  const chat = ai.surfaceType === "SPACE" || /chat\.google\.com/i.test(url);
  const mail = !chat && (l?.type === "email" || /mail\.google\.com/i.test(url));
  return {
    url,
    iconName: chat ? "message" : mail ? "mail" : "arrow-up-right",
    label: chat ? "Abrir en Chat" : mail ? "Abrir correo" : l?.description || "Abrir origen",
  };
}

function taskHtml(t, isSub, draggable = false) {
  const done = t.status === "completed";
  const src = taskSource(t);
  const due0 = !done && dueInfo(t.due);
  const due = due0 && taskTimes[t.id] ? { ...due0, label: `${due0.label} · ${fmtHMs(taskTimes[t.id])}` } : due0;
  return `
    <li class="task${isSub ? " is-sub" : ""}${done ? " is-done" : ""}${t._pending ? " is-pending" : ""}" data-task="${esc(t.id)}"${draggable && !done && !t._pending ? ' draggable="true"' : ""}>
      ${draggable && !done ? `<span class="task-grip" title="Arrastra para reordenar">${icon("grip")}</span>` : ""}
      <button class="task-check" data-task-action="toggle" aria-label="${done ? "Marcar como pendiente" : "Completar"}" title="${done ? "Marcar como pendiente" : "Completar"}">
        ${icon("check")}
      </button>
      <div class="task-main" title="${esc(t.notes && !done ? `${t.title}\n\n${t.notes}` : t.title || "")}">
        <span class="task-title" data-task-action="edit" tabindex="0">${esc(t.title || "")}</span>${t.notes && !done ? `<span class="task-notes"> — ${esc(t.notes)}</span>` : ""}
      </div>
      ${src ? `<a class="task-src" href="${esc(src.url)}" target="_blank" rel="noopener" draggable="false" aria-label="${esc(src.label)}" title="${esc(src.label)}">${icon(src.iconName)}</a>` : ""}
      ${due ? `<span class="task-due ${due.cls}">${icon("calendar")}${esc(due.label)}</span>` : ""}
      <button class="task-act" data-task-action="view" aria-label="Ver en modo foco" title="Ver / modo foco">${icon("maximize")}</button>
      ${done ? "" : `<button class="task-act" data-task-action="due" aria-label="Cambiar fecha" title="Cambiar fecha">${icon("calendar")}</button>
      <button class="task-act" data-task-action="notes" aria-label="Editar descripción" title="Editar descripción">${icon("pencil")}</button>`}
      <button class="task-del" data-task-action="delete" aria-label="Eliminar" title="Eliminar">${icon("trash")}</button>
    </li>`;
}

class TasksWidget extends Widget {
  template() {
    return `
      <section class="card tasks-card" style="--tone: var(--tasks)">
        ${this.head({ title: "Tareas", iconName: "check-circle", extra: `
          <div class="toggle-mini task-sort" role="group" aria-label="Orden">
            <button data-task-sort="manual" title="Tu orden (arrastra para reordenar)">Mi orden</button><button data-task-sort="date" title="Agrupar por fecha de vencimiento">Fecha</button>
          </div>
          <label class="select-wrap" hidden>
            <select class="task-list-select" aria-label="Lista de tareas"></select>
            ${icon("chevron-down")}
          </label>` })}
        <form class="task-add" autocomplete="off" hidden>
          <span class="task-add-icon">${icon("plus")}</span>
          <input type="text" placeholder="Añadir una tarea" maxlength="1024" />
        </form>
        <div class="card-body tasks-body"></div>
        <div class="popover popover-end task-due-pop" id="${this.id}-due" hidden>
          <div class="pop-label">Fecha de vencimiento</div>
          <button class="pop-item" data-due="0">${icon("calendar")}<span class="pop-item-text">Hoy</span></button>
          <button class="pop-item" data-due="1">${icon("calendar")}<span class="pop-item-text">Mañana</span></button>
          <button class="pop-item" data-due="monday">${icon("calendar")}<span class="pop-item-text">Próximo lunes</span></button>
          <button class="pop-item" data-due="7">${icon("calendar")}<span class="pop-item-text">En una semana</span></button>
          <div class="pop-sep"></div>
          <div class="mcal task-due-cal"></div>
          <div class="pop-sep"></div>
          <button class="pop-item danger" data-due="none">${icon("x")}<span class="pop-item-text">Quitar fecha</span></button>
        </div>
      </section>`;
  }

  sortMode() { return this.cfg.sort === "date" ? "date" : "manual"; }

  renderSort() {
    this.qa("[data-task-sort]").forEach((b) => b.classList.toggle("is-active", b.dataset.taskSort === this.sortMode()));
  }

  mount() {
    this.lists = [];
    this.showCompleted = false;
    this.ops = 0;
    const body = this.q(".tasks-body");
    this.renderSort();
    this.on(this.q(".task-sort"), "click", (e) => {
      const b = e.target.closest("[data-task-sort]");
      if (!b) return;
      this.cfg.sort = b.dataset.taskSort;
      this.save();
      this.renderSort();
      this.render();
    });
    this.on(body, "click", (e) => {
      const head = e.target.closest("[data-task-group]");
      if (!head) return;
      const set = new Set(this.cfg.collapsedGroups || []);
      const k = head.dataset.taskGroup;
      set.has(k) ? set.delete(k) : set.add(k);
      this.cfg.collapsedGroups = [...set];
      this.save();
      this.render();
    });

    // Reordenar arrastrando (solo en "Mi orden"): entre hermanos del mismo nivel
    const sibling = (li) => li && !li.classList.contains("is-done") && li.dataset.task;
    const clearMarks = () => this.qa(".drop-before,.drop-after,.is-dragging").forEach((x) => x.classList.remove("drop-before", "drop-after", "is-dragging"));
    this.on(body, "dragstart", (e) => {
      const li = e.target.closest("li.task[draggable]");
      if (!li) return;
      this.dragId = li.dataset.task;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", this.dragId);
      requestAnimationFrame(() => li.classList.add("is-dragging"));
    });
    this.on(body, "dragover", (e) => {
      const li = e.target.closest("li.task");
      if (!this.dragId || !sibling(li) || li.dataset.task === this.dragId) return;
      const all = this.tasks();
      const a = all.find((t) => t.id === this.dragId), b = all.find((t) => t.id === li.dataset.task);
      if (!a || !b || (a.parent || null) !== (b.parent || null)) return;
      e.preventDefault();
      const after = e.clientY > li.getBoundingClientRect().top + li.offsetHeight / 2;
      this.qa(".drop-before,.drop-after").forEach((x) => x !== li && x.classList.remove("drop-before", "drop-after"));
      li.classList.toggle("drop-after", after);
      li.classList.toggle("drop-before", !after);
    });
    this.on(body, "drop", (e) => {
      const li = e.target.closest("li.task");
      if (!li || !this.dragId) return;
      e.preventDefault();
      const after = li.classList.contains("drop-after");
      const target = li.dataset.task, moving = this.dragId;
      clearMarks();
      this.dragId = null;
      this.move(moving, target, after);
    });
    this.on(body, "dragend", () => { clearMarks(); this.dragId = null; });

    this.on(this.q(".task-list-select"), "change", (e) => {
      this.cfg.list = e.target.value;
      this.showCompleted = false;
      this.save();
      body.innerHTML = skeletonRows(4, false);
      this.loadTasks();
    });

    this.on(body, "click", (e) => {
      if (e.target.closest(".completed-toggle")) { this.showCompleted = !this.showCompleted; return this.render(); }
      const actionEl = e.target.closest("[data-task-action]");
      if (!actionEl) return;
      const li = actionEl.closest("[data-task]");
      const t = this.tasks().find((x) => x.id === li.dataset.task);
      if (!t || t._pending) return;
      const action = actionEl.dataset.taskAction;
      if (action === "due") { e.stopPropagation(); return this.openDue(t, actionEl); }
      if (action === "notes") return this.editNotes(t, li);
      if (action === "view") return this.openView(t);
      if (action === "toggle") this.toggle(t, li);
      if (action === "delete") this.remove(t, li);
      if (action === "edit" && t.status !== "completed") this.edit(t, actionEl);
    });
    this.on(body, "keydown", (e) => { if (e.key === "Enter" && e.target.matches(".task-title")) e.target.click(); });
    this.on(body, "dblclick", (e) => {
      const li = e.target.closest("[data-task]");
      if (!li || e.target.closest("button,input,textarea,.task-title")) return;
      const t = this.tasks().find((x) => x.id === li.dataset.task);
      if (t && !t._pending) this.openView(t);
    });

    // Popover de fecha
    const duePop = this.q(".task-due-pop");
    this.on(duePop, "click", (e) => {
      const b = e.target.closest("[data-due]");
      if (!b) return;
      const v = b.dataset.due;
      let date = null;
      if (v !== "none") {
        const d = startOfDay(0);
        if (v === "monday") d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
        else d.setDate(d.getDate() + Number(v));
        date = d;
      }
      this.setDue(date);
    });
    this.on(this.q(".task-due-cal"), "click", (e) => {
      const nav = e.target.closest("[data-mcal-nav]");
      if (nav) {
        e.stopPropagation(); // se repinta: que el clic no cierre el popover
        this.dueMonth = new Date(this.dueMonth.getFullYear(), this.dueMonth.getMonth() + Number(nav.dataset.mcalNav), 1);
        return this.renderDueCal();
      }
      const day = e.target.closest("[data-mcal-day]");
      if (day) { const [y, m, d] = day.dataset.mcalDay.split("-").map(Number); this.setDue(new Date(y, m - 1, d)); }
    });

    this.on(this.q(".task-add"), "submit", async (e) => {
      e.preventDefault();
      const input = this.q(".task-add input");
      const title = input.value.trim();
      const list = this.list();
      if (!title || !list) return;
      input.value = "";
      const temp = { id: "tmp-" + Date.now(), title, status: "needsAction", position: "", _pending: true };
      this.tasks().unshift(temp);
      this.changed();
      await this.op(async () => {
        const created = await Data.taskApi(list, null, "POST", { title });
        const arr = this.tasks();
        const i = arr.indexOf(temp);
        if (i >= 0) arr[i] = created;
        this.changed();
      });
    });

    // Otra tarjeta con la misma lista ha cambiado algo
    this.onBus("tasks", (e) => { if (e.detail.key === this.cfg.list && e.detail.from !== this) this.render(); });
  }

  list() { return this.lists.find((l) => l.key === this.cfg.list); }
  tasks() {
    const key = this.cfg.list;
    if (!Data.taskStore.has(key)) Data.taskStore.set(key, []);
    return Data.taskStore.get(key);
  }
  changed() {
    invalidate(`tasks|${this.cfg.list}`);
    // reinyecta la promesa con el estado local para que otras tarjetas no hagan fetch
    cache.set(`tasks|${this.cfg.list}`, { t: Date.now(), p: Promise.resolve(this.tasks()) });
    this.render();
    emit("tasks", { key: this.cfg.list, from: this });
  }

  async load() {
    const body = this.q(".tasks-body");
    if (!state.accounts.length) { body.innerHTML = needsAccountState("check-circle", "tus tareas"); this.setCount(0); this.q(".task-add").hidden = true; return; }
    if (!this.list()) body.innerHTML = skeletonRows(4, false);

    this.lists = await Data.allTaskLists();
    if (!this.list()) { this.cfg.list = this.lists[0]?.key || null; this.save(); }

    const opt = (l) => `<option value="${esc(l.key)}" ${l.key === this.cfg.list ? "selected" : ""}>${esc(l.title)}</option>`;
    this.q(".task-list-select").innerHTML = multiAccount()
      ? state.accounts.map((a) => {
          const ls = this.lists.filter((l) => l.accId === a.id);
          return ls.length ? `<optgroup label="${esc(a.email)}">${ls.map(opt).join("")}</optgroup>` : "";
        }).join("")
      : this.lists.map(opt).join("");
    this.q(".select-wrap").hidden = this.lists.length < 2;
    await this.loadTasks();
  }

  tick(n) {
    if (n % 5 === 0 && !this.ops && !this.root.contains(document.activeElement)) this.loadTasks();
  }

  async loadTasks() {
    const list = this.list();
    this.q(".task-add").hidden = !list;
    if (!list) { this.q(".tasks-body").innerHTML = emptyState("check-circle", "Sin listas de tareas"); return; }
    try {
      const items = await Data.tasks(list);
      Data.taskStore.set(list.key, items);
      this.error = null;
    } catch (e) {
      console.error("tasks", e);
      this.error = accountById(list.accId);
    }
    this.render();
  }

  render() {
    const body = this.q(".tasks-body");
    const all = this.tasks();
    const active = all.filter((t) => t.status !== "completed");
    const done = all.filter((t) => t.status === "completed").sort((a, b) => (b.completed || "").localeCompare(a.completed || ""));

    const byPos = (a, b) => (a.position || "").localeCompare(b.position || "");
    const ids = new Set(active.map((t) => t.id));
    const roots = active.filter((t) => !t.parent || !ids.has(t.parent)).sort(byPos);
    // Subtareas en árbol (mismas guías que Jira); en "Mi orden" se pueden arrastrar
    const manual = this.sortMode() === "manual";
    const branch = (r) => {
      const subs = active.filter((t) => t.parent === r.id).sort(byPos);
      return taskHtml(r, false, manual) + (subs.length
        ? `<li class="task-children-wrap"><ul class="task-list task-children">${subs.map((t) => taskHtml(t, true, manual)).join("")}</ul></li>` : "");
    };
    let ordered;
    if (manual) {
      ordered = roots.map(branch);
    } else {
      // Agrupado por fecha de vencimiento de la tarea principal
      const today = startOfDay(0);
      const bucket = (t) => {
        if (!t.due) return [6, "Sin fecha"];
        const [y, m, d] = t.due.slice(0, 10).split("-").map(Number);
        const diff = Math.round((new Date(y, m - 1, d) - today) / 86400000);
        const wk = daysToSunday();
        return diff < 0 ? [0, "Vencidas"] : diff === 0 ? [1, "Hoy"] : diff === 1 ? [2, "Mañana"]
          : diff <= wk ? [3, "Esta semana"] : diff <= wk + 7 ? [4, "La semana que viene"] : [5, "Más adelante"];
      };
      const groups = new Map();
      for (const r of roots) {
        const [k, label] = bucket(r);
        if (!groups.has(k)) groups.set(k, { label, list: [] });
        groups.get(k).list.push(r);
      }
      const collapsed = new Set(this.cfg.collapsedGroups || []);
      ordered = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, g]) => {
        g.list.sort((a, b) => (a.due || "").localeCompare(b.due || "") || byPos(a, b));
        const closed = collapsed.has(g.label);
        return `<li class="task-group${closed ? " is-collapsed" : ""}${g.label === "Vencidas" ? " is-overdue" : ""}">
            <button class="jira-group-head is-toggle task-group-head" data-task-group="${esc(g.label)}">
              ${icon("chevron-down", "icon jira-chevron")}<span class="jira-group-name">${esc(g.label)}</span><span class="jira-group-count">${g.list.length}</span>
            </button>
            ${closed ? "" : `<ul class="task-list">${g.list.map(branch).join("")}</ul>`}
          </li>`;
      });
    }

    this.setCount(active.length, "Pendientes");
    body.innerHTML = `
      ${this.error ? accountAlerts([this.error]) : ""}
      ${active.length ? `<ul class="task-list">${ordered.join("")}</ul>`
        : this.error ? "" : emptyState("check-circle", "Todo hecho", "No tienes tareas pendientes en esta lista.")}
      ${done.length ? `
        <button class="jira-group-head is-toggle completed-toggle${this.showCompleted ? "" : " is-closed"}" aria-expanded="${this.showCompleted}">
          ${icon("chevron-down", "icon jira-chevron")}<span class="jira-group-name">Completadas</span><span class="jira-group-count">${done.length}</span>
        </button>
        ${this.showCompleted ? `<ul class="task-list">${done.slice(0, 30).map((t) => taskHtml(t, false)).join("")}</ul>` : ""}` : ""}`;

    const list = this.list();
    const acc = list && accountById(list.accId);
    if (acc) this.q(".task-add").title = `Lista: ${list.title} · ${acc.email}`;
  }

  async op(fn) {
    this.ops++;
    try { await fn(); } catch (e) {
      console.error("task op", e);
      showError("No se pudo guardar el cambio en Tareas. Recargando la lista…");
      invalidate(`tasks|${this.cfg.list}`);
      await this.loadTasks();
      emit("tasks", { key: this.cfg.list, from: this });
    } finally { this.ops--; }
  }

  /* ---------- Fecha ---------- */
  renderDueCal() {
    this.q(".task-due-cal").innerHTML = miniCalHtml(this.dueMonth, this.dueSel);
  }

  openDue(t, btn) {
    const pop = this.q(".task-due-pop");
    closePopovers(pop);
    this.dueTaskId = t.id;
    this.dueSel = t.due ? t.due.slice(0, 10) : "";
    const base = this.dueSel ? new Date(`${this.dueSel}T00:00:00`) : new Date();
    this.dueMonth = new Date(base.getFullYear(), base.getMonth(), 1);
    this.renderDueCal();
    pop.querySelector('[data-due="none"]').hidden = !t.due;
    pop.hidden = false;
    placePopover(pop, btn);
  }

  async setDue(date) {
    closePopovers();
    const t = this.tasks().find((x) => x.id === this.dueTaskId);
    if (!t) return;
    const pad = (n) => String(n).padStart(2, "0");
    // Google Tasks solo guarda la fecha: medianoche UTC del día elegido
    const due = date ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T00:00:00.000Z` : null;
    if ((t.due || null) === due) return;
    t.due = due;
    this.changed();
    const list = this.list();
    await this.op(async () => Object.assign(t, await Data.taskApi(list, t, "PATCH", { due })));
  }

  /* ---------- Ver / modo foco (modal) ---------- */
  openView(t) {
    document.querySelector(".tk-modal")?.close();
    const list = this.list();
    const dlg = document.createElement("dialog");
    dlg.className = "tk-modal";
    dlg.innerHTML = `
      <header class="tk-head">
        <span class="tk-list">${icon("check-circle")}<span>${esc(list?.title || "Tareas")}</span></span>
        <span class="tk-saved" aria-live="polite"></span>
        <button class="btn sm tk-pomo" title="Empieza un pomodoro con esta tarea">🍅 Foco</button>
        <button class="btn btn-ghost icon-only sm tk-close" title="Cerrar (Esc)" aria-label="Cerrar">${icon("x")}</button>
      </header>
      <div class="tk-body">
        <div class="tk-main">
          <div class="tk-title-row">
            <button class="task-check tk-check" aria-label="Completar">${icon("check")}</button>
            <textarea class="tk-title" rows="1" maxlength="1024" placeholder="Título" spellcheck="true"></textarea>
          </div>
          <textarea class="tk-notes" placeholder="Descripción, notas, pasos…" spellcheck="true"></textarea>
          <div class="tk-subs"></div>
        </div>
        <aside class="tk-side">
          <div class="tk-label">Fecha</div>
          <div class="tk-chips">
            <button class="tk-chip" data-tk-due="0">Hoy</button><button class="tk-chip" data-tk-due="1">Mañana</button>
            <button class="tk-chip" data-tk-due="monday">Lunes</button><button class="tk-chip" data-tk-due="none">Sin fecha</button>
          </div>
          <div class="mcal tk-cal"></div>
          <div class="tk-label">Hora <small>solo en el dashboard</small></div>
          <div class="tk-time"></div>
        </aside>
      </div>`;
    document.body.append(dlg);
    const $q = (s) => dlg.querySelector(s);
    const titleEl = $q(".tk-title"), notesEl = $q(".tk-notes");
    titleEl.value = t.title || "";
    notesEl.value = t.notes || "";
    const autosize = (el, min) => { el.style.height = "auto"; el.style.height = `${Math.max(min, el.scrollHeight)}px`; };
    let month = null;
    const dueDay = () => (t.due ? t.due.slice(0, 10) : "");

    const savedMsg = (txt) => { const s = $q(".tk-saved"); s.textContent = txt; clearTimeout(s._t); s._t = setTimeout(() => (s.textContent = ""), 1800); };
    const patch = async (body) => {
      this.changed();
      await this.op(async () => Object.assign(t, await Data.taskApi(list, t, "PATCH", body)));
      savedMsg("Guardado");
    };
    const renderState = () => {
      const done = t.status === "completed";
      dlg.classList.toggle("is-done", done);
      $q(".tk-check").title = done ? "Marcar como pendiente" : "Completar";
      const sel = dueDay();
      month ||= sel ? new Date(`${sel}T00:00:00`) : new Date();
      $q(".tk-cal").innerHTML = miniCalHtml(new Date(month.getFullYear(), month.getMonth(), 1), sel);
      const hm = taskTimes[t.id] || "";
      $q(".tk-time").innerHTML = `${timeFieldHtml("tk-time-v", hm || "09:00")}
        <button class="tk-chip${hm ? "" : " is-on"}" data-tk-notime>${hm ? "Quitar hora" : "Sin hora"}</button>`;
      $q(".tk-time .tfield").classList.toggle("is-empty", !hm);
      const subs = this.tasks().filter((x) => x.parent === t.id).sort((a, b) => (a.position || "").localeCompare(b.position || ""));
      $q(".tk-subs").innerHTML = subs.length ? `<div class="tk-label">Subtareas</div>${subs.map((s) => `
        <label class="tk-sub${s.status === "completed" ? " is-done" : ""}"><input type="checkbox" data-tk-sub="${esc(s.id)}"${s.status === "completed" ? " checked" : ""} /><span>${esc(s.title || "")}</span></label>`).join("")}` : "";
    };
    const setDueDate = async (d) => {
      const due = d ? `${ymd(d)}T00:00:00.000Z` : null;
      if (!d) setTaskTime(t.id, null);
      if ((t.due || null) === due) return renderState();
      t.due = due;
      if (d) month = d;
      renderState();
      await patch({ due });
    };
    const saveText = async () => {
      const title = titleEl.value.replace(/\s*\n\s*/g, " ").trim(), notes = notesEl.value.trim();
      const body = {};
      if (title && title !== (t.title || "")) body.title = t.title = title;
      if (notes !== (t.notes || "")) body.notes = t.notes = notes;
      if (Object.keys(body).length) await patch(body);
    };
    let tmr = null;
    const queueSave = () => { clearTimeout(tmr); tmr = setTimeout(saveText, 900); };

    titleEl.addEventListener("input", () => { autosize(titleEl, 0); queueSave(); });
    titleEl.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); notesEl.focus(); } });
    notesEl.addEventListener("input", () => { autosize(notesEl, 160); queueSave(); });
    notesEl.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); dlg.close(); } });
    dlg.addEventListener("click", async (e) => {
      if (e.target === dlg || e.target.closest(".tk-close")) return dlg.close(); // clic fuera o ✕
      if (e.target.closest(".tk-check")) {
        const completing = t.status !== "completed";
        Object.assign(t, completing ? { status: "completed", completed: new Date().toISOString() } : { status: "needsAction", completed: null });
        renderState();
        savedMsg(completing ? "Completada ✓" : "Pendiente");
        return patch(completing ? { status: "completed" } : { status: "needsAction", completed: null });
      }
      const chip = e.target.closest("[data-tk-due]");
      if (chip) {
        const v = chip.dataset.tkDue;
        if (v === "none") return setDueDate(null);
        const d = startOfDay(0);
        if (v === "monday") d.setDate(d.getDate() + (((8 - d.getDay()) % 7) || 7));
        else d.setDate(d.getDate() + Number(v));
        return setDueDate(d);
      }
      const nav = e.target.closest("[data-mcal-nav]");
      if (nav) { month = new Date(month.getFullYear(), month.getMonth() + Number(nav.dataset.mcalNav), 1); return renderState(); }
      const day = e.target.closest("[data-mcal-day]");
      if (day) { const [y, m, d] = day.dataset.mcalDay.split("-").map(Number); return setDueDate(new Date(y, m - 1, d)); }
      if (e.target.closest("[data-tk-notime]")) {
        if (taskTimes[t.id]) { setTaskTime(t.id, null); renderState(); this.render(); savedMsg("Hora quitada"); }
        else $q(".tk-time select")?.focus();
        return;
      }
      if (e.target.closest(".tk-pomo")) {
        const pomo = { ...CK_POMO };
        chrome.storage.local.set({ [CK_TIMER_KEY]: { mode: "pomodoro", pomo, phase: "work", round: 1, label: t.title, start: Date.now(), dur: pomo.work * 60e3, end: Date.now() + pomo.work * 60e3 } });
        toast(`Pomodoro de ${pomo.work} min con «${t.title}»`);
      }
    });
    dlg.addEventListener("change", async (e) => {
      const sub = e.target.closest("[data-tk-sub]");
      if (sub) {
        const s = this.tasks().find((x) => x.id === sub.dataset.tkSub);
        if (!s) return;
        const completing = sub.checked;
        Object.assign(s, completing ? { status: "completed", completed: new Date().toISOString() } : { status: "needsAction", completed: null });
        renderState();
        this.changed();
        return this.op(async () => Object.assign(s, await Data.taskApi(list, s, "PATCH", completing ? { status: "completed" } : { status: "needsAction", completed: null })));
      }
      if (e.target.matches(".tk-time-v")) {
        setTaskTime(t.id, e.target.value);
        if (!t.due) return setDueDate(startOfDay(0)); // hora sin fecha: hoy
        renderState();
        this.render();
        savedMsg("Hora guardada");
      }
    });
    this.ops++; // que el refresco periódico no pise lo que escribes
    dlg.addEventListener("close", () => { clearTimeout(tmr); saveText(); this.ops--; dlg.remove(); });
    renderState();
    dlg.showModal();
    autosize(titleEl, 0);
    autosize(notesEl, 160);
    titleEl.focus();
    titleEl.setSelectionRange(titleEl.value.length, titleEl.value.length);
  }

  /* ---------- Descripción ---------- */
  editNotes(t, li) {
    if (this.root.querySelector(".task-notes-editor")) return;
    const ed = document.createElement("li");
    ed.className = "task-notes-editor";
    ed.innerHTML = `
      <textarea class="task-notes-input" rows="3" placeholder="Descripción…" spellcheck="true"></textarea>
      <div class="task-notes-actions">
        <span class="task-notes-hint">Ctrl+Enter guarda · Esc cancela</span>
        <button class="btn sm" data-notes="cancel">Cancelar</button>
        <button class="btn btn-primary sm" data-notes="save">Guardar</button>
      </div>`;
    li.after(ed);
    const ta = ed.querySelector("textarea");
    ta.value = t.notes || "";
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    this.ops++; // que el refresco periódico no lo borre mientras escribes
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      this.ops--;
      const notes = ta.value.trim();
      ed.remove();
      if (!save || notes === (t.notes || "")) return this.render();
      t.notes = notes;
      this.changed();
      const list = this.list();
      await this.op(async () => Object.assign(t, await Data.taskApi(list, t, "PATCH", { notes })));
    };
    ed.addEventListener("click", (e) => {
      const b = e.target.closest("[data-notes]");
      if (b) { e.stopPropagation(); finish(b.dataset.notes === "save"); }
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
  }

  /** Mueve `id` antes/después de `targetId` (mismo padre) y lo guarda en Google Tasks. */
  async move(id, targetId, after) {
    const all = this.tasks();
    const t = all.find((x) => x.id === id), target = all.find((x) => x.id === targetId);
    if (!t || !target || id === targetId) return;
    const parent = t.parent || null;
    const byPos = (a, b) => (a.position || "").localeCompare(b.position || "");
    const sibs = all.filter((x) => (x.parent || null) === parent && x.status !== "completed" && x.id !== id).sort(byPos);
    const at = sibs.findIndex((x) => x.id === targetId) + (after ? 1 : 0);
    sibs.splice(at, 0, t);
    // Orden local inmediato; Google devuelve las posiciones reales al recargar
    sibs.forEach((x, i) => (x.position = String(i).padStart(20, "0")));
    this.changed();
    const prev = sibs[at - 1];
    const list = this.list();
    const acc = accountById(list.accId);
    const qs = new URLSearchParams();
    if (parent) qs.set("parent", parent);
    if (prev) qs.set("previous", prev.id);
    await this.op(async () => {
      await Auth.fetch(acc, `${TASKS}/lists/${encodeURIComponent(list.id)}/tasks/${encodeURIComponent(id)}/move?${qs}`, { method: "POST" });
      invalidate(`tasks|${this.cfg.list}`);
      await this.loadTasks();
      emit("tasks", { key: this.cfg.list, from: this });
    });
  }

  async toggle(t, li) {
    const completing = t.status !== "completed";
    if (completing) {
      li.classList.add("is-checking");
      await sleep(280);
      li.classList.add("is-leaving");
      await sleep(200);
    }
    Object.assign(t, completing ? { status: "completed", completed: new Date().toISOString() } : { status: "needsAction", completed: null });
    this.changed();
    const list = this.list();
    await this.op(async () => {
      Object.assign(t, await Data.taskApi(list, t, "PATCH", completing ? { status: "completed" } : { status: "needsAction", completed: null }));
    });
  }

  async remove(t, li) {
    li.classList.add("is-leaving");
    await sleep(180);
    const arr = this.tasks();
    arr.splice(arr.indexOf(t), 1);
    this.changed();
    const list = this.list();
    await this.op(() => Data.taskApi(list, t, "DELETE"));
  }

  edit(t, titleEl) {
    const input = document.createElement("input");
    input.className = "task-edit";
    input.value = t.title || "";
    titleEl.replaceWith(input);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    this.ops++;

    let finished = false;
    const finish = async (save) => {
      if (finished) return;
      finished = true;
      this.ops--;
      const title = input.value.trim();
      if (!save || !title || title === t.title) return this.render();
      t.title = title;
      this.changed();
      const list = this.list();
      await this.op(async () => Object.assign(t, await Data.taskApi(list, t, "PATCH", { title })));
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    input.addEventListener("blur", () => finish(true));
  }
}

/* ==========================================================================
   Widget: Jira (tickets asignados, API token)
   ========================================================================== */
/** JQL de asignados; who = accountId de otra persona o null (yo). */
const jiraWho = (who) => (who ? `"${String(who).replace(/"/g, "")}"` : "currentUser()");
const jiraAssignedJql = (who) => `assignee = ${jiraWho(who)} AND statusCategory != Done ORDER BY priority DESC, updated DESC`;
const JIRA_FIELDS = ["summary", "status", "priority", "issuetype", "duedate", "updated", "project", "parent", "reporter"];

// Colores por nombre (ES/EN). Lo que no encaja queda neutro.
function jiraTypeTone(name) {
  const n = String(name).toLowerCase();
  if (/bug|error|incidencia|fallo/.test(n)) return "bug";
  if (/hist|story/.test(n)) return "story";
  if (/[ée]pic/.test(n)) return "epic";
  if (/sub/.test(n)) return "subtask";
  if (/tarea|task/.test(n)) return "task";
  return "other";
}
function jiraPriorityTone(name) {
  const n = String(name).toLowerCase();
  if (/highest|muy alta|blocker|bloque|cr[ií]tic|urgent/.test(n)) return "p1";
  if (/high|alta|major/.test(n)) return "p2";
  if (/medium|media|normal/.test(n)) return "p3";
  if (/lowest|muy baja|trivial/.test(n)) return "p5";
  if (/low|baja|minor/.test(n)) return "p4";
  return null; // "N/A" y similares: no se muestra
}
function jiraDue(due) {
  if (!due) return null;
  const [y, m, d] = due.split("-").map(Number);
  const diff = Math.round((new Date(y, m - 1, d) - startOfDay(0)) / 86400000);
  const label = diff === 0 ? "Hoy" : diff === 1 ? "Mañana" : diff === -1 ? "Ayer"
    : new Date(y, m - 1, d).toLocaleDateString(LOCALE, { day: "numeric", month: "short" }).replace(".", "");
  return { label, cls: diff < 0 ? "is-overdue" : diff <= 1 ? "is-soon" : "" };
}

/** Avatar del informador (iniciales debajo por si la imagen no carga). */
function jiraReporterHtml(r) {
  if (!r) return "";
  const ini = r.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";
  return `<span class="jira-reporter" style="--h:${hueFor(r.name)}" title="Informador: ${esc(r.name)}">${esc(ini)}${r.avatar ? `<img src="${esc(r.avatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}</span>`;
}
// Si un avatar no carga, quedan las iniciales
document.addEventListener("error", (e) => { if (e.target.matches?.(".jira-reporter img")) e.target.remove(); }, true);

function jiraItem(i, site) {
  const f = i.fields || {};
  const p = f.parent;
  return {
    id: i.id,
    key: i.key,
    summary: f.summary || "(Sin título)",
    type: f.issuetype?.name || "",
    status: f.status?.name || "",
    statusCat: f.status?.statusCategory?.key || "new", // new | indeterminate | done
    priority: f.priority?.name || "",
    due: f.duedate || null,
    project: f.project?.name || "",
    projectKey: f.project?.key || "",
    assignee: f.assignee?.displayName || "",
    reporter: f.reporter ? { name: f.reporter.displayName || "", avatar: f.reporter.avatarUrls?.["24x24"] || "" } : null,
    parent: p ? {
      key: p.key,
      summary: p.fields?.summary || "",
      type: p.fields?.issuetype?.name || "",
      status: p.fields?.status?.name || "",
      statusCat: p.fields?.status?.statusCategory?.key || "new",
      priority: p.fields?.priority?.name || ""
    } : null,
    link: Jira.browseUrl(site, i.key)
  };
}

Data.jira = function (who = null) {
  return cached(`jira|assigned|${who || "me"}`, 50e3, async () => {
    const cfg = await Jira.config();
    const dev = await Data.jiraDevField().catch(() => null);
    const issues = await Jira.search(jiraAssignedJql(who), { fields: dev ? [...JIRA_FIELDS, dev] : JIRA_FIELDS, cfg });
    return { site: cfg.site, items: issues.map((i) => ({ ...jiraItem(i, cfg.site), ...(dev ? jiraDevInfo(i.fields?.[dev]) : { prCount: null }) })) };
  });
};

/** Id del campo «Development» (resumen de ramas/PRs) o null. */
Data.jiraDevField = function () {
  return cached("jira|devfield", 24 * 3600e3, async () => {
    const f = (await Jira.fields()).find((x) => x.schema?.custom?.endsWith(":devsummarycf") || /^(development|desarrollo)$/i.test(x.name));
    return f?.id || null;
  });
};
/**
 * Del campo Development ("{pullrequest={…stateCount=2}, json={"cachedValue":{…"byInstanceType":{"oAuth-com.github…":{…}}}}}"):
 * nº de PRs y tipos de instancia (los necesita la API dev-status).
 */
function jiraDevInfo(v) {
  if (!v) return { prCount: 0, prTypes: [] };
  const s = typeof v === "string" ? v : JSON.stringify(v);
  const m = s.match(/"pullrequest":\{"overall":\{"count":(\d+)/) || s.match(/pullrequest=\{[^}]*stateCount=(\d+)/);
  const prCount = m ? Number(m[1]) : 0;
  let prTypes = [];
  try {
    const j = JSON.parse(s.slice(s.indexOf("json=") + 5, -1));
    prTypes = Object.keys(j.cachedValue?.summary?.pullrequest?.byInstanceType || {});
  } catch (_) {}
  const prOpen = /"pullrequest":\{"overall":\{[^}]*"open":true/.test(s) || /pullrequest=\{[^}]*state=OPEN/.test(s);
  return { prCount, prTypes, prOpen };
}

/** Como mucho 6 peticiones dev-status a la vez. */
const jiraPrLimit = (() => {
  let active = 0;
  const q = [];
  const next = () => { if (active >= 6 || !q.length) return; active++; const { fn, res, rej } = q.shift(); fn().then(res, rej).finally(() => { active--; next(); }); };
  return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); });
})();

Data.jiraPRs = function (issueId, types) {
  return cached(`jira|prs|${issueId}`, 5 * 60e3, () => Jira.pullRequests(issueId, null, types));
};

/** Buscador de personas de Jira (solo cuentas humanas activas). */
Data.jiraUsers = function (query) {
  return cached(`jira|users|${query}`, 5 * 60e3, async () => {
    const cfg = await Jira.config();
    const res = await fetch(`https://${cfg.site}/rest/api/3/user/search?${new URLSearchParams({ query, maxResults: "12" })}`, {
      headers: { Authorization: "Basic " + btoa(`${cfg.email}:${cfg.token}`), Accept: "application/json" }, credentials: "omit"
    });
    if (!res.ok) throw new JiraError("http", res.status);
    return (await res.json()).filter((u) => u.accountType === "atlassian" && u.active)
      .map((u) => ({ accountId: u.accountId, name: u.displayName }));
  });
};

/**
 * Búsqueda en todo Jira:
 *  - "ABC-1234" / "abc 1234" -> esa clave exacta
 *  - "1234"                   -> esa numeración en mis proyectos (+ los extra de Opciones → Jira) y además texto libre
 *  - resto                          -> texto libre
 * Las coincidencias por clave salen primero.
 */
Data.jiraSearch = function (term, projects = []) {
  return cached(`jira|q|${term}`, 30e3, async () => {
    const cfg = await Jira.config();
    const quote = (v) => `"${String(v).replace(/[\\"]/g, "\\$&")}"`;
    const keyMatch = term.match(/^([a-z][a-z0-9]+)[\s-]?(\d+)$/i);
    let keys = [];
    let jql;
    if (keyMatch) {
      keys = [`${keyMatch[1]}-${keyMatch[2]}`.toUpperCase()];
      jql = `key = ${quote(keys[0])} OR text ~ ${quote(term)} ORDER BY updated DESC`;
    } else if (/^\d+$/.test(term)) {
      keys = [...new Set([...projects, ...(cfg.extraProjects || [])])].map((p) => `${p}-${term}`);
      jql = `key in (${keys.map(quote).join(",")}) OR text ~ ${quote(term)} ORDER BY updated DESC`;
    } else {
      jql = `text ~ ${quote(term)} ORDER BY updated DESC`;
    }
    const issues = await Jira.search(jql, { fields: [...JIRA_FIELDS, "assignee"], max: 20, cfg });
    const items = issues.map((i) => jiraItem(i, cfg.site));
    return [...items.filter((t) => keys.includes(t.key)), ...items.filter((t) => !keys.includes(t.key))];
  });
};

const jiraNorm = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * Actividad: lo que YO he movido en los últimos N días (changelog de los tickets
 * cuyo estado he cambiado). Movimientos seguidos del mismo ticket (< 2 min) se encadenan.
 */
Data.jiraActivity = function (days, who = null) {
  return cached(`jira|act|${days}|${who || "me"}`, 60e3, async () => {
    const cfg = await Jira.config();
    const [me, statuses, issues] = await Promise.all([
      cached("jira|me", 60 * 60e3, () => Jira.myself(cfg)),
      cached("jira|statuses", 24 * 60 * 60e3, async () => {
        const map = {};
        for (const s of await Jira.statuses(cfg)) map[s.name.toLowerCase()] ??= s.statusCategory?.key || "new";
        return map;
      }),
      Jira.search(`status CHANGED BY ${jiraWho(who)} AFTER -${days}d ORDER BY updated DESC`,
        { fields: ["summary", "issuetype", "status", "project"], max: 100, cfg, expand: "changelog" })
    ]);
    const since = Date.now() - days * 86400e3;
    const cat = (name) => statuses[String(name || "").toLowerCase()] || "new";
    const events = [];
    for (const i of issues) {
      const base = { key: i.key, summary: i.fields?.summary || "", type: i.fields?.issuetype?.name || "", link: Jira.browseUrl(cfg.site, i.key) };
      const mine = (i.changelog?.histories || [])
        .filter((h) => h.author?.accountId === (who || me.accountId) && Date.parse(h.created) >= since)
        .sort((a, b) => Date.parse(a.created) - Date.parse(b.created));
      for (const h of mine) {
        const at = Date.parse(h.created);
        for (const it of h.items || []) {
          if (it.field === "status") {
            const prev = events.findLast((e) => e.key === i.key && e.kind === "status");
            if (prev && at - prev.at < 2 * 60e3) { Object.assign(prev, { at, to: it.toString, toCat: cat(it.toString), steps: prev.steps + 1 }); continue; }
            events.push({ ...base, at, kind: "status", from: it.fromString, to: it.toString, fromCat: cat(it.fromString), toCat: cat(it.toString), steps: 1 });
          } else if (it.field === "assignee") {
            events.push({ ...base, at, kind: "assignee", to: it.toString || "Sin asignar" });
          } else if (it.field === "priority" || it.field === "Sprint") {
            events.push({ ...base, at, kind: it.field === "Sprint" ? "sprint" : "priority", to: it.toString || "—" });
          }
        }
      }
    }
    return events.sort((a, b) => b.at - a.at);
  });
};

/** ADF (comentarios de Jira) -> texto plano corto; marca si me mencionan. */
function adfText(node, me, out = { t: "", mention: false }) {
  if (!node || typeof node !== "object") return out;
  if (node.type === "text") out.t += node.text || "";
  else if (node.type === "mention") { out.t += node.attrs?.text || "@alguien"; if (node.attrs?.id === me) out.mention = true; }
  else if (node.type === "hardBreak" || node.type === "paragraph") out.t += " ";
  (node.content || []).forEach((c) => adfText(c, me, out));
  return out;
}

/**
 * Notificaciones "reconstruidas": lo que OTROS han hecho en tickets donde soy
 * asignado, informador o watcher (estado, asignación, prioridad, comentarios y menciones).
 * La campana real de Jira no tiene API pública con token.
 */
Data.jiraNotifications = function (days) {
  return cached(`jira|notif|${days}`, 2 * 60e3, async () => {
    const cfg = await Jira.config();
    const [me, statuses, issues] = await Promise.all([
      cached("jira|me", 60 * 60e3, () => Jira.myself(cfg)),
      cached("jira|statuses", 24 * 60 * 60e3, async () => {
        const map = {};
        for (const s of await Jira.statuses(cfg)) map[s.name.toLowerCase()] ??= s.statusCategory?.key || "new";
        return map;
      }),
      Jira.search(`(assignee = currentUser() OR reporter = currentUser() OR watcher = currentUser()) AND updated >= -${days}d ORDER BY updated DESC`,
        { fields: ["summary", "issuetype", "comment"], max: 100, cfg, expand: "changelog" })
    ]);
    const since = Date.now() - days * 86400e3;
    const cat = (name) => statuses[String(name || "").toLowerCase()] || "new";
    const human = (a) => a && a.accountId !== me.accountId && a.accountType !== "app";
    const out = [];
    for (const i of issues) {
      const base = { key: i.key, summary: i.fields?.summary || "", type: i.fields?.issuetype?.name || "", link: Jira.browseUrl(cfg.site, i.key) };
      const hist = [...(i.changelog?.histories || [])].sort((x, y) => Date.parse(x.created) - Date.parse(y.created));
      for (const h of hist) {
        const at = Date.parse(h.created);
        if (at < since || !human(h.author)) continue;
        const who = h.author.displayName;
        for (const it of h.items || []) {
          if (it.field === "status") {
            // Varios movimientos seguidos de la misma persona (< 10 min): una sola línea origen -> destino final
            const prev = out.findLast((e) => e.key === i.key && e.kind === "status" && e.who === who);
            if (prev && at - prev.at < 10 * 60e3) { Object.assign(prev, { at, to: it.toString, toCat: cat(it.toString) }); continue; }
            out.push({ ...base, at, who, kind: "status", from: it.fromString, to: it.toString, fromCat: cat(it.fromString), toCat: cat(it.toString) });
          }
          else if (it.field === "assignee") out.push({ ...base, at, who, kind: "assignee", to: it.toString || "Sin asignar", toMe: it.to === me.accountId });
          else if (it.field === "priority") out.push({ ...base, at, who, kind: "priority", to: it.toString });
        }
      }
      for (const c of i.fields?.comment?.comments || []) {
        const at = Date.parse(c.created);
        if (at < since || !human(c.author)) continue;
        const { t, mention } = adfText(c.body, me.accountId);
        out.push({ ...base, at, who: c.author.displayName, kind: mention ? "mention" : "comment", text: t.replace(/\s+/g, " ").trim(),
          link: `${base.link}?focusedCommentId=${c.id}` });
      }
    }
    return out.sort((a, b) => b.at - a.at);
  });
};

class JiraWidget extends Widget {
  template() {
    return `
      <section class="card jira-card" style="--tone: var(--jira)">
        ${this.head({ title: "Jira", iconName: "ticket", extra: `
          <button class="jira-person" data-popover="${this.id}-person" aria-haspopup="true" aria-expanded="false" title="Ver los tickets de…"></button>
          <div class="popover popover-end jira-person-pop" id="${this.id}-person" hidden>
            <div class="pop-label">Ver a</div>
            <div class="jira-people"></div>
            <div class="pop-search">${icon("search")}<input class="jira-person-q" type="text" placeholder="Buscar persona…" autocomplete="off" spellcheck="false" /></div>
            <div class="jira-people-results"></div>
          </div>
          <div class="toggle-mini jira-mode" role="group" aria-label="Modo">
            <button data-jira-mode="assigned">Asignados</button><button data-jira-mode="activity" title="Lo que has movido tú">Actividad</button><button data-jira-mode="notif" title="Lo que otros han hecho en tus tickets">Avisos</button>
          </div>
          <button class="btn btn-ghost icon-only sm jira-fold" hidden></button>
          <button class="btn btn-ghost icon-only sm jira-prs-btn" title="Mostrar las PRs de cada ticket">${icon("git-pr")}</button>
          <a class="btn btn-ghost icon-only sm jira-open" href="#" target="_blank" rel="noopener" title="Abrir Jira">${icon("arrow-up-right")}</a>` })}
        <div class="jira-search">
          ${icon("search")}
          <input class="jira-q" type="search" placeholder="Filtrar o buscar en Jira (clave o texto)…" autocomplete="off" spellcheck="false" />
          <button class="jira-rep-btn" data-popover="${this.id}-rep" aria-haspopup="true" aria-expanded="false" title="Filtrar por informador"></button>
          <div class="popover popover-end jira-rep-pop" id="${this.id}-rep" hidden>
            <div class="pop-label">Informador</div>
            <div class="jira-rep-list"></div>
          </div>
        </div>
        <div class="jira-period" hidden>
          <button class="link-btn jira-seen" hidden>Marcar todo como leído</button>
          <div class="toggle-mini" role="group" aria-label="Periodo">
            <button data-jira-days="1">Hoy</button><button data-jira-days="7">7 días</button><button data-jira-days="30">30 días</button>
          </div>
        </div>
        <div class="card-body jira-body"></div>
      </section>`;
  }

  person() { return this.cfg.person?.accountId ? this.cfg.person : null; }

  mode() {
    const m = ["activity", "notif"].includes(this.cfg.mode) ? this.cfg.mode : "assigned";
    return m === "notif" && this.person() ? "assigned" : m; // los avisos son solo míos
  }

  renderPerson() {
    const p = this.person();
    const b = this.q(".jira-person");
    b.innerHTML = p ? `${avatar(p.name, p.accountId)}<span>${esc(p.name.split(" ")[0])}</span>${icon("chevron-down")}` : `<span>Yo</span>${icon("chevron-down")}`;
    b.classList.toggle("is-other", !!p);
    b.title = p ? `Viendo los tickets de ${p.name}` : "Viendo mis tickets · clic para ver a otra persona";
    this.q('[data-jira-mode="notif"]').hidden = !!p;
    this.q(".card-title").textContent = p ? `Jira · ${p.name.split(" ")[0]}` : "Jira";
  }

  renderPeople() {
    const cur = this.person()?.accountId || null;
    const pinned = this.cfg.people || [];
    const row = (p) => `
      <div class="pop-item jira-person-item${(p?.accountId || null) === cur ? " is-selected" : ""}" role="button" tabindex="0" data-person="${esc(p?.accountId || "")}">
        ${icon("check", "icon pop-check")}
        ${p ? avatar(p.name, p.accountId) : '<span class="jira-me-dot"></span>'}
        <span class="pop-item-text">${esc(p ? p.name : "Yo")}</span>
        ${p ? `<button class="setup-act" data-unpin="${esc(p.accountId)}" title="Quitar de la lista">${icon("x")}</button>` : ""}
      </div>`;
    this.q(".jira-people").innerHTML = row(null) + pinned.map(row).join("");
  }

  async searchPeople() {
    const q = this.q(".jira-person-q").value.trim();
    const box = this.q(".jira-people-results");
    if (q.length < 2) { box.innerHTML = ""; return; }
    try {
      const pinned = new Set((this.cfg.people || []).map((p) => p.accountId));
      const users = (await Data.jiraUsers(q)).filter((u) => !pinned.has(u.accountId));
      if (this.q(".jira-person-q").value.trim() !== q) return;
      box.innerHTML = users.length
        ? users.map((u) => `<button class="pop-item" data-add-person="${esc(u.accountId)}" data-name="${esc(u.name)}">${avatar(u.name, u.accountId)}<span class="pop-item-text">${esc(u.name)}</span>${icon("plus")}</button>`).join("")
        : '<div class="pop-empty">Nadie con ese nombre.</div>';
    } catch (_) {
      box.innerHTML = '<div class="pop-empty">No se pudo buscar.</div>';
    }
  }

  selectPerson(p) {
    this.cfg.person = p;
    this.save();
    closePopovers();
    this.renderPerson();
    this.renderMode();
    this.items = null;
    this.loaded = false;
    tracked(() => this.load());
  }

  renderMode() {
    const act = this.mode() !== "assigned";
    this.q(".jira-seen").hidden = this.mode() !== "notif";
    this.qa("[data-jira-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.jiraMode === this.mode()));
    this.qa("[data-jira-days]").forEach((b) => b.classList.toggle("is-active", Number(b.dataset.jiraDays) === (this.cfg.days || 7)));
    this.q(".jira-period").hidden = !act;
    this.q(".jira-rep-btn").hidden = act;
    this.q(".jira-q").placeholder = this.mode() === "notif" ? "Filtrar avisos…" : act ? "Filtrar actividad…" : "Filtrar o buscar en Jira (clave o texto)…";
  }

  mount() {
    this.renderPerson();
    this.renderMode();
    this.on(this.q(".jira-person"), "click", () => this.renderPeople());
    let pq;
    this.on(this.q(".jira-person-q"), "input", () => { clearTimeout(pq); pq = setTimeout(() => this.searchPeople(), 250); });
    this.on(this.q(".jira-person-pop"), "click", (e) => {
      const un = e.target.closest("[data-unpin]");
      const add = e.target.closest("[data-add-person]");
      const pick = e.target.closest("[data-person]");
      if (un) {
        e.stopPropagation();
        this.cfg.people = (this.cfg.people || []).filter((p) => p.accountId !== un.dataset.unpin);
        if (this.person()?.accountId === un.dataset.unpin) return this.selectPerson(null);
        this.save();
        return this.renderPeople();
      }
      if (add) {
        const p = { accountId: add.dataset.addPerson, name: add.dataset.name };
        this.cfg.people = [...(this.cfg.people || []), p];
        this.q(".jira-person-q").value = "";
        this.q(".jira-people-results").innerHTML = "";
        return this.selectPerson(p);
      }
      if (pick) {
        const id = pick.dataset.person;
        this.selectPerson(id ? (this.cfg.people || []).find((p) => p.accountId === id) || null : null);
      }
    });
    this.on(this.q(".jira-mode"), "click", (e) => {
      const b = e.target.closest("[data-jira-mode]");
      if (!b || b.dataset.jiraMode === this.mode()) return;
      this.cfg.mode = b.dataset.jiraMode;
      this.save();
      this.renderMode();
      this.loaded = false;
      tracked(() => this.load());
    });
    this.on(this.q(".jira-seen"), "click", () => {
      this.cfg.notifSeen = Date.now();
      this.save();
      this.render();
    });
    this.on(this.q(".jira-period"), "click", (e) => {
      const b = e.target.closest("[data-jira-days]");
      if (!b) return;
      this.cfg.days = Number(b.dataset.jiraDays);
      this.save();
      this.renderMode();
      this.loaded = false;
      tracked(() => this.load());
    });
    const onStore = (changes, area) => {
      if (area !== "local" || !changes[Jira.KEY]) return;
      invalidate("jira|");
      this.loaded = false;
      this.load();
    };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));

    // Plegar todo (proyectos) / desplegar todo (proyectos y épicas)
    this.on(this.q(".jira-prs-btn"), "click", () => {
      // Ciclo: todas → solo abiertas → nada
      this.cfg.prsMode = { all: "open", open: "off", off: "all" }[this.prsMode()];
      delete this.cfg.showPRs;
      this.save();
      this.render();
    });
    this.on(this.q(".jira-fold"), "click", () => {
      if (this.anyCollapsed()) {
        this.cfg.collapsed = [];
        this.cfg.collapsedNodes = [];
      } else {
        this.cfg.collapsed = [...(this.groupKeys || [])];
      }
      this.save();
      this.render();
    });

    this.term = "";
    this.remote = { term: "", items: null, loading: false, error: null, forced: false };
    const input = this.q(".jira-q");
    this.on(input, "input", () => {
      this.term = input.value.trim();
      this.remote.forced = false;
      if (this.loaded) this.render();
    });
    this.on(input, "keydown", (e) => {
      if (e.key === "Escape") { input.value = ""; this.term = ""; this.render(); }
      if (e.key === "Enter" && this.term.length >= 2) { this.remote.forced = true; this.render(); }
    });
    this.on(this.q(".jira-rep-btn"), "click", (e) => {
      if (!e.target.closest(".jira-rep-x")) return; // el resto abre la lista
      e.stopPropagation();
      this.cfg.reporter = null;
      this.save();
      this.render();
    });
    this.on(this.q(".jira-rep-list"), "click", (e) => {
      const b = e.target.closest("[data-jira-rep]");
      if (!b) return;
      this.cfg.reporter = b.dataset.jiraRep || null;
      this.save();
      closePopovers();
      this.render();
    });
    this.on(this.q(".jira-body"), "click", (e) => {
      const nodeBtn = e.target.closest("[data-jira-node]");
      if (nodeBtn) {
        // Plegar/desplegar los hijos de una épica/tarea (va dentro del <a>: que no abra el ticket)
        e.preventDefault();
        e.stopPropagation();
        const k = nodeBtn.dataset.jiraNode;
        const set = new Set(this.cfg.collapsedNodes || []);
        set.has(k) ? set.delete(k) : set.add(k);
        this.cfg.collapsedNodes = [...set];
        this.save();
        this.render();
        return;
      }
      const head = e.target.closest("[data-jira-group]");
      if (head) {
        // Plegar/desplegar proyecto (se recuerda por tarjeta)
        const k = head.dataset.jiraGroup;
        const set = new Set(this.cfg.collapsed || []);
        set.has(k) ? set.delete(k) : set.add(k);
        this.cfg.collapsed = [...set];
        this.save();
        this.render();
        return;
      }
      if (!e.target.closest("[data-jira-remote]")) return;
      this.remote.forced = true;
      this.render();
    });
  }

  anyCollapsed() {
    return (this.cfg.collapsed || []).some((k) => this.groupKeys?.includes(k)) || (this.cfg.collapsedNodes || []).length > 0;
  }

  renderFold() {
    const b = this.q(".jira-fold");
    const any = this.anyCollapsed();
    b.hidden = !(this.groupKeys || []).length || !!this.term;
    b.innerHTML = icon(any ? "unfold" : "fold");
    b.title = any ? "Desplegar todo" : "Plegar todo";
    const p = this.q(".jira-prs-btn");
    p.hidden = this.mode() !== "assigned";
    const pm = this.prsMode();
    p.classList.toggle("is-active", pm !== "off");
    p.classList.toggle("is-open-only", pm === "open");
    p.innerHTML = `${icon("git-pr")}${pm === "open" ? '<span class="jira-prs-dot"></span>' : ""}`;
    p.title = { all: "PRs: todas (clic → solo abiertas)", open: "PRs: solo abiertas (clic → ocultar)", off: "PRs: ocultas (clic → todas)" }[pm];
  }

  /** PRs bajo cada ticket: "all" | "open" | "off" (migra el antiguo showPRs). */
  prsMode() { return ["all", "open", "off"].includes(this.cfg.prsMode) ? this.cfg.prsMode : this.cfg.showPRs ? "all" : "off"; }

  /** Rellena los huecos de PRs (bajo cada ticket) con la API dev-status; 6 a la vez. */
  async fillPRs() {
    if (this.prsMode() === "off") return;
    const onlyOpen = this.prsMode() === "open";
    const slots = [...this.qa("[data-jira-prs]")];
    this.prs ||= new Map();
    const paint = (el, list) => {
      const prs = (list || []).filter((p) => !onlyOpen || p.status === "OPEN").sort((a, b) => (a.status === "OPEN" ? 0 : 1) - (b.status === "OPEN" ? 0 : 1) || String(b.lastUpdate).localeCompare(String(a.lastUpdate)));
      el.innerHTML = prs.map((p) => {
        const st = { OPEN: ["open", "Abierta"], MERGED: ["merged", "Mergeada"], DECLINED: ["declined", "Cerrada"] }[p.status] || ["open", p.status];
        return `<a class="jira-pr is-${st[0]}" href="${esc(p.url)}" target="_blank" rel="noopener" title="${esc(`${p.name} · ${p.repositoryName || ""} ${p.id || ""} · ${st[1]}${p.author?.name ? ` · ${p.author.name}` : ""}`)}">
          ${icon("git-pr")}<span class="jira-pr-name">${esc(p.name)}</span>
          <span class="jira-pr-repo">${esc((p.repositoryName || "").split("/").pop())} ${esc(p.id || "")}</span>
          <span class="jira-pr-st">${st[1]}</span>
          ${p.lastUpdate ? `<span class="pr-time">${relTime(new Date(p.lastUpdate).getTime())}</span>` : ""}
        </a>`;
      }).join("");
      el.hidden = !prs.length;
    };
    this.prsLoading ||= new Map();
    for (const el of slots) {
      const id = el.dataset.jiraPrs;
      if (this.prs.has(id)) { paint(el, this.prs.get(id)); continue; }
      el.innerHTML = `<span class="jira-pr-loading">Cargando PRs…</span>`;
      if (this.prsLoading.has(id)) continue; // ya se está pidiendo: pintará los huecos actuales al llegar
      const types = (el.dataset.jiraPrt || "").split(",").filter(Boolean);
      this.prsLoading.set(id, jiraPrLimit(() => Data.jiraPRs(id, types)).catch(() => []).then((list) => {
        this.prsLoading.delete(id);
        this.prs.set(id, list);
        for (const s of this.qa(`[data-jira-prs="${CSS.escape(id)}"]`)) paint(s, list);
      }));
    }
  }

  /** Lanza (con debounce) la búsqueda remota del término actual. */
  searchRemote(term) {
    if (this.remote.term === term && (this.remote.items || this.remote.loading || this.remote.error)) return;
    clearTimeout(this.remoteTimer);
    Object.assign(this.remote, { term, items: null, loading: true, error: null });
    this.remoteTimer = setTimeout(async () => {
      try {
        const projects = [...new Set((this.items || []).map((t) => t.projectKey).filter(Boolean))];
        const items = await Data.jiraSearch(term, projects);
        if (this.remote.term !== term) return;
        Object.assign(this.remote, { items, loading: false });
      } catch (e) {
        if (this.remote.term !== term) return;
        Object.assign(this.remote, { loading: false, error: e });
      }
      if (this.term === term) this.render();
    }, 350);
  }

  async load() {
    const body = this.q(".jira-body");
    const cfg = await Jira.config();
    this.q(".jira-open").href = `https://${cfg.site}/jira/your-work`;
    if (!Jira.configured(cfg)) {
      this.setCount(0);
      body.innerHTML = emptyState("ticket", "Jira sin configurar", "Añade tu email y un API token de Atlassian.",
        `<a class="btn btn-primary sm" href="options.html#jira" target="_blank">Configurar</a>`);
      return;
    }
    if (!this.loaded) body.innerHTML = skeletonRows(5, false);
    try {
      if (this.mode() === "notif") {
        this.notifs = await Data.jiraNotifications(this.cfg.days || 7);
        this.loaded = true;
        this.render();
        return;
      }
      if (this.mode() === "activity") {
        this.activity = await Data.jiraActivity(this.cfg.days || 7, this.person()?.accountId);
        this.loaded = true;
        this.render();
        return;
      }
      const { items, site } = await Data.jira(this.person()?.accountId);
      this.items = items;
      this.site = site;
      this.loaded = true;
      this.render();
    } catch (e) {
      this.setCount(0);
      const msg = e?.code === "unauthorized" ? "El token no es válido o ha caducado."
        : e?.code === "forbidden" ? "Atlassian ha rechazado el acceso (403)."
        : e?.code === "no_permission" ? "Falta el permiso para Atlassian: recarga la extensión en chrome://extensions."
        : e?.code === "network" ? "No se pudo conectar con Jira."
        : `Error al cargar Jira${e?.status ? ` (HTTP ${e.status})` : ""}.`;
      body.innerHTML = emptyState("alert", "No se pudieron cargar los tickets", msg,
        `<a class="btn sm" href="options.html#jira" target="_blank">Revisar configuración</a>`);
    }
  }

  tick() { this.load(); }

  renderActivity() {
    this.q(".jira-fold").hidden = true;
    const nt = jiraNorm(this.term || "");
    const events = (this.activity || []).filter((e) => !nt || jiraNorm(`${e.key} ${e.summary} ${e.from || ""} ${e.to}`).includes(nt));
    this.setCount(events.length, "Movimientos en el periodo");
    if (!events.length) {
      this.q(".jira-body").innerHTML = emptyState("ticket", nt ? "Sin coincidencias" : "Sin movimientos", nt ? "" : this.person() ? `${this.person().name.split(" ")[0]} no ha movido tickets en este periodo.` : "No has movido tickets en este periodo.");
      return;
    }
    const dayLabel = (ms) => {
      const d = startOfDay(0), t = new Date(ms);
      if (t >= d) return "Hoy";
      if (t >= addDays(d, -1)) return "Ayer";
      return capitalize(t.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, ""));
    };
    const pill = (name, c, muted) => `<span class="jira-status s-${esc(c)}${muted ? " is-from" : ""}">${esc(name)}</span>`;
    const row = (e) => {
      const what = e.kind === "status"
        ? `${e.from ? pill(e.from, e.fromCat, true) : ""}<span class="act-arrow" title="${e.steps > 1 ? `${e.steps} pasos seguidos` : ""}">${e.steps > 1 ? "⇢" : "→"}</span>${pill(e.to, e.toCat)}`
        : `<span class="act-field">${e.kind === "assignee" ? "Asignado" : e.kind === "sprint" ? "Sprint" : "Prioridad"}</span><span class="act-arrow">→</span><span class="act-value">${esc(e.to)}</span>`;
      return `
        <a class="jira-item act-item" href="${esc(e.link)}" target="_blank" rel="noopener" title="${esc(`${e.key} · ${e.summary}`)}">
          <span class="act-time">${fmtTime(new Date(e.at))}</span>
          <span class="jira-type t-${jiraTypeTone(e.type)}" title="${esc(e.type)}">${esc((e.type || "?").charAt(0).toUpperCase())}</span>
          <span class="jira-key">${esc(e.key)}</span>
          <span class="jira-summary">${esc(e.summary)}</span>
          <span class="act-what">${what}</span>
        </a>`;
    };
    const days = new Map();
    for (const e of events) {
      const k = dayLabel(e.at);
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(e);
    }
    this.q(".jira-body").innerHTML = [...days].map(([k, list]) => `
      <div class="jira-group">
        <div class="jira-group-head"><span class="jira-group-name">${esc(k)}</span><span class="jira-group-count">${list.length}</span></div>
        ${list.map(row).join("")}
      </div>`).join("");
  }

  renderNotifs() {
    this.q(".jira-fold").hidden = true;
    const nt = jiraNorm(this.term || "");
    const seen = this.cfg.notifSeen || 0;
    const list = (this.notifs || []).filter((n) => !nt || jiraNorm(`${n.key} ${n.summary} ${n.who} ${n.text || ""} ${n.to || ""}`).includes(nt));
    const unread = list.filter((n) => n.at > seen).length;
    this.setCount(unread, "Avisos sin leer");
    if (!list.length) {
      this.q(".jira-body").innerHTML = emptyState("check-circle", nt ? "Sin coincidencias" : "Sin avisos", nt ? "" : "Nadie ha tocado tus tickets en este periodo.");
      return;
    }
    const first = (name) => esc(String(name || "").split(" ")[0]);
    const pill = (name, c, muted) => `<span class="jira-status s-${esc(c)}${muted ? " is-from" : ""}">${esc(name)}</span>`;
    const row = (n) => {
      const what = n.kind === "status" ? `${n.from ? pill(n.from, n.fromCat, true) : ""}<span class="act-arrow">→</span>${pill(n.to, n.toCat)}`
        : n.kind === "assignee" ? (n.toMe ? `<span class="pr-badge jk-approve">Te ha asignado</span>` : `<span class="act-field">Asignado →</span><span class="act-value">${esc(n.to)}</span>`)
        : n.kind === "priority" ? `<span class="act-field">Prioridad →</span><span class="act-value">${esc(n.to)}</span>`
        : `<span class="notif-text${n.kind === "mention" ? " is-mention" : ""}">${n.kind === "mention" ? "@ " : `${icon("message")}`}${esc(n.text || "")}</span>`;
      return `
        <a class="jira-item act-item notif-item${n.at > seen ? " is-unread" : ""}${n.kind === "mention" || n.toMe ? " is-important" : ""}" href="${esc(n.link)}" target="_blank" rel="noopener"
           title="${esc(`${n.who} · ${n.key} · ${n.summary}${n.text ? `\n\n${n.text.slice(0, 400)}` : ""}`)}">
          <span class="act-time">${relTime(n.at).replace("hace ", "")}</span>
          <span class="notif-who" style="--h:${hueFor(n.who)}">${first(n.who)}</span>
          <span class="jira-key">${esc(n.key)}</span>
          <span class="jira-summary">${esc(n.summary)}</span>
          <span class="act-what">${what}</span>
        </a>`;
    };
    const days = new Map();
    for (const n of list) {
      const d = startOfDay(0), t = new Date(n.at);
      const k = t >= d ? "Hoy" : t >= addDays(d, -1) ? "Ayer" : capitalize(t.toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, ""));
      if (!days.has(k)) days.set(k, []);
      days.get(k).push(n);
    }
    this.q(".jira-body").innerHTML = [...days].map(([k, l]) => `
      <div class="jira-group">
        <div class="jira-group-head"><span class="jira-group-name">${esc(k)}</span><span class="jira-group-count">${l.length}</span></div>
        ${l.map(row).join("")}
      </div>`).join("");
  }

  /** Filtro por informador: botón (avatar o icono) y lista con los informadores de tus tickets. Devuelve el elegido. */
  renderReporters(all) {
    const counts = new Map();
    for (const t of all) if (t.reporter?.name) {
      const c = counts.get(t.reporter.name) || { r: t.reporter, n: 0 };
      c.n++;
      counts.set(t.reporter.name, c);
    }
    let sel = this.cfg.reporter || null;
    if (sel && !counts.has(sel) && all.length) sel = null; // ya no hay tickets suyos
    const btn = this.q(".jira-rep-btn");
    btn.classList.toggle("is-active", !!sel);
    btn.innerHTML = sel ? `${jiraReporterHtml(counts.get(sel).r)}<span class="jira-rep-x" title="Quitar filtro">${icon("x")}</span>` : icon("user");
    btn.title = sel ? `Informador: ${sel} (clic para cambiar)` : "Filtrar por informador";
    const list = [...counts.values()].sort((a, b) => b.n - a.n || a.r.name.localeCompare(b.r.name, LOCALE));
    this.q(".jira-rep-list").innerHTML = `
      <button class="pop-item${sel ? "" : " is-selected"}" data-jira-rep="">${icon("check", "icon pop-check")}<span class="pop-item-text">Todos</span><span class="jira-rep-n">${all.length}</span></button>
      ${list.map(({ r, n }) => `<button class="pop-item${r.name === sel ? " is-selected" : ""}" data-jira-rep="${esc(r.name)}">${icon("check", "icon pop-check")}${jiraReporterHtml(r)}<span class="pop-item-text">${esc(r.name)}</span><span class="jira-rep-n">${n}</span></button>`).join("")}`;
    return sel;
  }

  render() {
    if (this.mode() === "notif") return this.renderNotifs();
    if (this.mode() === "activity") return this.renderActivity();
    const all = this.items || [];
    const site = this.site;
    const term = this.term || "";
    const nt = jiraNorm(term);
    const rep = this.renderReporters(all);
    const items = all.filter((t) => (!nt || jiraNorm(`${t.key} ${t.summary}`).includes(nt)) && (!rep || t.reporter?.name === rep));
    const allKeys = new Set(all.map((t) => t.key));
    this.setCount(items.length, nt ? "Coincidencias en tus asignados" : "Asignados sin terminar");
    // Árbol padre → hijos (épica → tarea → subtarea). Si el padre no está asignado a mí,
    // aparece como "fantasma" (atenuado, no cuenta) para que sus hijos sigan agrupados.
    const nodes = new Map();
    items.forEach((t, i) => nodes.set(t.key, { t, order: i, children: [], ghost: false }));
    for (const n of [...nodes.values()]) {
      const p = n.t.parent;
      if (!p) continue;
      let parent = nodes.get(p.key);
      if (!parent) {
        const projectKey = p.key.split("-")[0];
        parent = { t: { ...p, project: n.t.projectKey === projectKey ? n.t.project : projectKey, projectKey,
          link: Jira.browseUrl(site, p.key) }, order: n.order, children: [], ghost: true };
        nodes.set(p.key, parent);
      }
      parent.order = Math.min(parent.order, n.order);
      parent.children.push(n);
      n.child = true;
    }
    const byOrder = (a, b) => a.order - b.order;
    const roots = [...nodes.values()].filter((n) => !n.child).sort(byOrder);
    const real = (n) => (n.ghost ? 0 : 1) + n.children.reduce((k, c) => k + real(c), 0);

    // Agrupado por proyecto (del nodo raíz); grupos en el orden del JQL
    const groups = new Map();
    for (const n of roots) {
      const k = n.t.projectKey || n.t.project;
      if (!groups.has(k)) groups.set(k, { key: n.t.projectKey, name: n.t.project, roots: [], count: 0 });
      const g = groups.get(k);
      g.roots.push(n);
      g.count += real(n);
    }
    const collapsedNodes = new Set(nt ? [] : this.cfg.collapsedNodes || []);
    // ¿Este ticket lleva hueco de PRs? (con «solo abiertas», solo si el campo Desarrollo dice que tiene alguna abierta)
    const pm = this.prsMode();
    const hasPRs = (t, ghost) => pm !== "off" && t.id && !ghost && (t.prCount == null || (t.prCount > 0 && (pm === "all" || t.prOpen !== false)));
    const tree = (n) => {
      const kids = n.children.length;
      const prs = hasPRs(n.t, n.ghost);
      const closed = (kids || prs) && collapsedNodes.has(n.t.key);
      const what = [kids ? `${kids} ${kids === 1 ? "hijo" : "hijos"}` : "", prs ? "PRs" : ""].filter(Boolean).join(" y ");
      const toggle = kids || prs
        ? `<span class="jira-node-toggle${closed ? " is-closed" : ""}" role="button" data-jira-node="${esc(n.t.key)}" title="${closed ? "Mostrar" : "Ocultar"} ${what}">${icon("chevron-down")}</span>`
        : `<span class="jira-node-toggle is-empty"></span>`;
      return row(n.t, n.ghost, toggle, closed && kids ? real(n) - (n.ghost ? 0 : 1) || kids : 0, closed) + (kids && !closed
        ? `<div class="jira-children">${n.children.sort(byOrder).map(tree).join("")}</div>` : "");
    };
    const row = (t, ghost = false, toggle = "", hidden = 0, prsClosed = false) => {
      const prio = jiraPriorityTone(t.priority);
      const due = jiraDue(t.due);
      return `
        <a class="jira-item${ghost ? " is-ghost" : ""}" href="${esc(t.link)}" target="_blank" rel="noopener" title="${esc(`${t.key} · ${t.summary}${ghost && !allKeys.has(t.key) ? " (no asignada a ti)" : ""}${t.assignee && !allKeys.has(t.key) ? ` · ${t.assignee}` : ""}`)}">
          ${toggle}<span class="jira-type t-${jiraTypeTone(t.type)}" title="${esc(t.type)}">${esc((t.type || "?").charAt(0).toUpperCase())}</span>
          <span class="jira-key">${esc(t.key)}</span>
          ${jiraReporterHtml(t.reporter)}
          <span class="jira-summary">${esc(t.summary)}</span>
          ${hidden ? `<span class="jira-hidden-count" title="${hidden} ocultos">+${hidden}</span>` : ""}
          ${prsClosed && hasPRs(t, ghost) && t.prCount ? `<span class="jira-hidden-count jira-pr-count" title="${t.prCount} PRs ocultas">${icon("git-pr")}${t.prCount}</span>` : ""}
          ${prio ? `<span class="jira-prio ${prio}" title="Prioridad: ${esc(t.priority)}"></span>` : ""}
          ${due ? `<span class="jira-due ${due.cls}" title="Vence: ${esc(t.due)}">${icon("calendar")}${esc(due.label)}</span>` : ""}
          ${remoteRow && t.assignee !== undefined ? `<span class="jira-assignee">${esc(t.assignee || "Sin asignar")}</span>` : ""}
          <span class="jira-status s-${esc(t.statusCat)}">${esc(t.status)}</span>
        </a>${hasPRs(t, ghost) && !prsClosed ? `<div class="jira-prs" data-jira-prs="${esc(t.id)}" data-jira-prt="${esc((t.prTypes || []).join(","))}"></div>` : ""}`;
    };
    let remoteRow = false;
    this.groupKeys = [...groups.keys()];
    this.renderFold();
    // Con filtro activo se despliega todo para que se vean las coincidencias
    const collapsed = new Set(nt ? [] : this.cfg.collapsed || []);
    const local = [...groups.entries()].map(([k, g]) => `
          <div class="jira-group${collapsed.has(k) ? " is-collapsed" : ""}">
            <button class="jira-group-head is-toggle" data-jira-group="${esc(k)}" aria-expanded="${!collapsed.has(k)}" title="${esc(g.name)} · ${collapsed.has(k) ? "Mostrar" : "Ocultar"}">
              ${icon("chevron-down", "icon jira-chevron")}
              <span class="jira-group-dot" style="--h:${hueFor(g.key || g.name)}"></span>
              <span class="jira-group-name">${esc(g.name || "Sin proyecto")}</span>
              ${g.key ? `<span class="jira-group-key">${esc(g.key)}</span>` : ""}
              <span class="jira-group-count">${g.count}</span>
            </button>
            ${g.roots.map(tree).join("")}
          </div>`).join("");

    if (!nt) {
      this.q(".jira-body").innerHTML = local || emptyState("check-circle", "Nada asignado", this.person() ? `${this.person().name} no tiene tickets pendientes.` : "No tienes tickets pendientes.");
      this.fillPRs();
      return;
    }

    // Con filtro: si no hay nada en mis asignados (o se pide con Enter / botón), busca en todo Jira
    let remote = "";
    if (term.length >= 2 && (!items.length || this.remote.forced)) {
      this.searchRemote(term);
      const r = this.remote;
      const found = (r.items || []).filter((t) => !items.some((x) => x.key === t.key));
      remoteRow = true;
      remote = `
        <div class="jira-group">
          <div class="jira-group-head">
            ${icon("search")}<span class="jira-group-name">En todo Jira</span>
            ${r.items ? `<span class="jira-group-count">${found.length}</span>` : ""}
          </div>
          ${r.loading ? skeletonRows(2, false)
            : r.error ? `<div class="pop-empty">No se pudo buscar en Jira${r.error.status ? ` (HTTP ${r.error.status})` : ""}.</div>`
            : found.length ? found.map((t) => row(t)).join("")
            : `<div class="pop-empty">Sin resultados para «${esc(term)}».</div>`}
        </div>`;
      remoteRow = false;
    } else if (term.length >= 2) {
      remote = `<button class="jira-remote-btn" data-jira-remote>${icon("search")}Buscar «${esc(term)}» en todo Jira</button>`;
    }
    this.q(".jira-body").innerHTML = (items.length ? local : `<div class="pop-empty">Nada en tus asignados.</div>`) + remote;
    this.fillPRs();
  }
}

/* ==========================================================================
   Widget: Pull requests (GitHub, token personal)
   ========================================================================== */
/** who = login de GitHub de otra persona o null (yo = @me) */
const prQuery = (mode, who) => {
  const u = who ? who.replace(/[^A-Za-z0-9-]/g, "") : "@me";
  return mode === "review"
    ? `is:pr is:open review-requested:${u} archived:false sort:updated-desc`
    : `is:pr is:open author:${u} archived:false sort:updated-desc`;
};

/** Personas para el selector: miembros de mis organizaciones de GitHub (se filtran en local). */
Data.ghPeople = function () {
  return cached("gh|people", 60 * 60e3, async () => {
    const orgs = (await GitHub.graphql("{ viewer { login organizations(first: 5) { nodes { login } } } }")).viewer;
    const people = new Map();
    for (const { login } of orgs.organizations.nodes || []) {
      let after = null;
      for (let page = 0; page < 5; page++) {
        const d = await GitHub.graphql(`query($o: String!, $a: String) { organization(login: $o) { membersWithRole(first: 100, after: $a) {
          pageInfo { hasNextPage endCursor } nodes { login name } } } }`, { o: login, a: after });
        const m = d.organization?.membersWithRole;
        (m?.nodes || []).forEach((u) => u.login !== orgs.login && people.set(u.login, { login: u.login, name: u.name || u.login, org: login }));
        if (!m?.pageInfo?.hasNextPage) break;
        after = m.pageInfo.endCursor;
      }
    }
    return [...people.values()].sort((a, b) => a.name.localeCompare(b.name, LOCALE));
  });
};
const PR_GQL = `query($q: String!) {
  search(query: $q, type: ISSUE, first: 50) {
    issueCount
    nodes { ... on PullRequest {
      number title url isDraft updatedAt reviewDecision
      author { login }
      repository { nameWithOwner name owner { login } }
      comments { totalCount }
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
    } }
  }
}`;

Data.prs = function (mode, who = null) {
  return cached(`prs|${mode}|${who || "me"}`, 50e3, async () => {
    const d = await GitHub.graphql(PR_GQL, { q: prQuery(mode, who) });
    return {
      total: d.search.issueCount,
      items: (d.search.nodes || []).filter((n) => n && n.number).map((n) => ({
        key: `${n.repository.nameWithOwner}#${n.number}`,
        number: n.number,
        title: n.title,
        url: n.url,
        draft: n.isDraft,
        updated: Date.parse(n.updatedAt),
        review: n.reviewDecision, // APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED | null
        ci: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state || null, // SUCCESS | FAILURE | ERROR | PENDING | EXPECTED
        comments: n.comments?.totalCount || 0,
        author: n.author?.login || "",
        repo: n.repository.nameWithOwner,
        repoName: n.repository.name
      }))
    };
  });
};

const PR_REVIEW = {
  APPROVED: ["Aprobada", "ok"],
  CHANGES_REQUESTED: ["Cambios", "bad"],
  REVIEW_REQUIRED: ["Pendiente", "wait"]
};
const PR_CI = {
  SUCCESS: ["check", "ok", "CI correcto"],
  FAILURE: ["x", "bad", "CI fallido"],
  ERROR: ["x", "bad", "CI con error"],
  PENDING: ["rotate", "wait", "CI en curso"],
  EXPECTED: ["rotate", "wait", "CI pendiente"]
};

class PRWidget extends Widget {
  template() {
    return `
      <section class="card pr-card" style="--tone: var(--gh)">
        ${this.head({ title: "Pull requests", iconName: "git-pr", extra: `
          <button class="jira-person pr-person" data-popover="${this.id}-person" aria-haspopup="true" aria-expanded="false"></button>
          <div class="popover popover-end jira-person-pop" id="${this.id}-person" hidden>
            <div class="pop-label">Ver a</div>
            <div class="pr-people"></div>
            <div class="pop-search">${icon("search")}<input class="pr-person-q" type="text" placeholder="Buscar en tu organización…" autocomplete="off" spellcheck="false" /></div>
            <div class="pr-people-results"></div>
          </div>
          <div class="toggle-mini pr-mode" role="group" aria-label="Mostrar">
            <button data-mode="mine">Mías</button><button data-mode="review">Revisar</button>
          </div>
          <a class="btn btn-ghost icon-only sm" href="https://github.com/pulls" target="_blank" rel="noopener" title="Abrir en GitHub">${icon("arrow-up-right")}</a>` })}
        <div class="card-body pr-body"></div>
      </section>`;
  }

  person() { return this.cfg.person?.login ? this.cfg.person : null; }

  renderPerson() {
    const p = this.person();
    const b = this.q(".pr-person");
    b.innerHTML = p ? `${avatar(p.name, p.login)}<span>${esc(p.name.split(" ")[0])}</span>${icon("chevron-down")}` : `<span>Yo</span>${icon("chevron-down")}`;
    b.classList.toggle("is-other", !!p);
    b.title = p ? `Viendo las PRs de ${p.name} (@${p.login})` : "Viendo mis PRs · clic para ver a otra persona";
    this.q('.pr-mode [data-mode="mine"]').textContent = p ? "Suyas" : "Mías";
    this.q(".card-title").textContent = p ? `PRs · ${p.name.split(" ")[0]}` : "Pull requests";
  }

  renderPeople() {
    const cur = this.person()?.login || null;
    const row = (p) => `
      <div class="pop-item jira-person-item${(p?.login || null) === cur ? " is-selected" : ""}" role="button" tabindex="0" data-pr-person="${esc(p?.login || "")}">
        ${icon("check", "icon pop-check")}
        ${p ? avatar(p.name, p.login) : '<span class="jira-me-dot"></span>'}
        <span class="pop-item-text">${esc(p ? p.name : "Yo")}${p ? `<span class="pop-item-sub">@${esc(p.login)}</span>` : ""}</span>
        ${p ? `<button class="setup-act" data-pr-unpin="${esc(p.login)}" title="Quitar de la lista">${icon("x")}</button>` : ""}
      </div>`;
    this.q(".pr-people").innerHTML = row(null) + (this.cfg.people || []).map(row).join("");
  }

  async searchPeople() {
    const q = jiraNorm(this.q(".pr-person-q").value.trim());
    const box = this.q(".pr-people-results");
    if (q.length < 2) { box.innerHTML = ""; return; }
    try {
      const pinned = new Set((this.cfg.people || []).map((p) => p.login));
      const found = (await Data.ghPeople()).filter((u) => !pinned.has(u.login) && jiraNorm(`${u.name} ${u.login}`).includes(q)).slice(0, 12);
      box.innerHTML = found.length
        ? found.map((u) => `<button class="pop-item" data-pr-add="${esc(u.login)}" data-name="${esc(u.name)}">${avatar(u.name, u.login)}<span class="pop-item-text">${esc(u.name)}<span class="pop-item-sub">@${esc(u.login)}</span></span>${icon("plus")}</button>`).join("")
        : '<div class="pop-empty">Nadie con ese nombre en tus organizaciones.</div>';
    } catch (_) {
      box.innerHTML = '<div class="pop-empty">No se pudo cargar la lista (¿el token tiene read:org?).</div>';
    }
  }

  selectPerson(p) {
    this.cfg.person = p;
    this.save();
    closePopovers();
    this.renderPerson();
    this.data = null;
    this.loaded = false;
    tracked(() => this.load());
  }

  mount() {
    this.renderPerson();
    this.renderMode();
    this.on(this.q(".pr-person"), "click", () => this.renderPeople());
    let pq;
    this.on(this.q(".pr-person-q"), "input", () => { clearTimeout(pq); pq = setTimeout(() => this.searchPeople(), 150); });
    this.on(this.q(".jira-person-pop"), "click", (e) => {
      const un = e.target.closest("[data-pr-unpin]");
      const add = e.target.closest("[data-pr-add]");
      const pick = e.target.closest("[data-pr-person]");
      if (un) {
        e.stopPropagation();
        this.cfg.people = (this.cfg.people || []).filter((p) => p.login !== un.dataset.prUnpin);
        if (this.person()?.login === un.dataset.prUnpin) return this.selectPerson(null);
        this.save();
        return this.renderPeople();
      }
      if (add) {
        const p = { login: add.dataset.prAdd, name: add.dataset.name };
        this.cfg.people = [...(this.cfg.people || []), p];
        this.q(".pr-person-q").value = "";
        this.q(".pr-people-results").innerHTML = "";
        return this.selectPerson(p);
      }
      if (pick) {
        const login = pick.dataset.prPerson;
        this.selectPerson(login ? (this.cfg.people || []).find((p) => p.login === login) || null : null);
      }
    });
    this.on(this.q(".pr-mode"), "click", (e) => {
      const b = e.target.closest("[data-mode]");
      if (!b || b.dataset.mode === this.mode()) return;
      this.cfg.mode = b.dataset.mode;
      this.save();
      this.renderMode();
      this.loaded = false;
      tracked(() => this.load());
    });
    this.on(this.q(".pr-body"), "click", (e) => {
      const head = e.target.closest("[data-pr-group]");
      if (!head) return;
      const set = new Set(this.cfg.collapsed || []);
      const k = head.dataset.prGroup;
      set.has(k) ? set.delete(k) : set.add(k);
      this.cfg.collapsed = [...set];
      this.save();
      this.render();
    });
    const onStore = (changes, area) => {
      if (area !== "local" || !changes[GitHub.KEY]) return;
      invalidate("prs|");
      this.loaded = false;
      this.load();
    };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
  }

  mode() { return this.cfg.mode === "review" ? "review" : "mine"; }

  renderMode() {
    this.qa(".pr-mode [data-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.mode === this.mode()));
  }

  async load() {
    const body = this.q(".pr-body");
    if (!GitHub.configured(await GitHub.config())) {
      this.setCount(0);
      body.innerHTML = emptyState("git-pr", "GitHub sin configurar", "Añade un token de GitHub en Configuración.",
        `<a class="btn btn-primary sm" href="options.html#github" target="_blank">Configurar</a>`);
      return;
    }
    if (!this.loaded) body.innerHTML = skeletonRows(5, false);
    try {
      this.data = await Data.prs(this.mode(), this.person()?.login);
      this.loaded = true;
      this.render();
    } catch (e) {
      this.setCount(0);
      const msg = e?.code === "unauthorized" ? "El token no es válido o ha caducado."
        : e?.code === "sso" ? "El token no está autorizado para el SSO de la organización (GitHub → Settings → Tokens → Configure SSO)."
        : e?.code === "forbidden" ? "GitHub ha rechazado el acceso (403)."
        : e?.code === "network" ? "No se pudo conectar con GitHub."
        : e?.message || "Error al cargar las PRs.";
      body.innerHTML = emptyState("alert", "No se pudieron cargar las PRs", msg,
        `<a class="btn sm" href="options.html#github" target="_blank">Revisar configuración</a>`);
    }
  }

  tick() { this.load(); }

  render() {
    const { items = [], total = 0 } = this.data || {};
    const review = this.mode() === "review";
    const who = this.person();
    this.setCount(total, review ? (who ? `PRs pendientes de revisión de ${who.name}` : "PRs pendientes de tu revisión") : (who ? `PRs abiertas de ${who.name}` : "PRs abiertas tuyas"));

    const groups = new Map();
    for (const p of items) {
      if (!groups.has(p.repo)) groups.set(p.repo, []);
      groups.get(p.repo).push(p);
    }
    const collapsed = new Set(this.cfg.collapsed || []);
    const row = (p) => {
      const rv = PR_REVIEW[p.review];
      const ci = PR_CI[p.ci];
      return `
        <a class="jira-item pr-item" href="${esc(p.url)}" target="_blank" rel="noopener" title="${esc(`${p.repo}#${p.number} · ${p.title}`)}">
          <span class="pr-state ${p.draft ? "is-draft" : "is-open"}" title="${p.draft ? "Borrador" : "Abierta"}">${icon("git-pr")}</span>
          <span class="jira-key">#${p.number}</span>
          <span class="jira-summary">${esc(p.title)}</span>
          ${review && p.author ? `<span class="jira-assignee">${esc(p.author)}</span>` : ""}
          ${p.comments ? `<span class="pr-comments" title="${p.comments} comentarios">${icon("message")}${p.comments}</span>` : ""}
          ${ci ? `<span class="pr-ci ${ci[1]}" title="${ci[2]}">${icon(ci[0])}</span>` : ""}
          ${p.draft ? `<span class="pr-badge draft">Borrador</span>` : rv ? `<span class="pr-badge ${rv[1]}">${rv[0]}</span>` : ""}
          <span class="pr-time">${mailTime(p.updated)}</span>
        </a>`;
    };
    this.q(".pr-body").innerHTML = items.length
      ? [...groups.entries()].map(([repo, list]) => `
          <div class="jira-group${collapsed.has(repo) ? " is-collapsed" : ""}">
            <button class="jira-group-head is-toggle" data-pr-group="${esc(repo)}" aria-expanded="${!collapsed.has(repo)}" title="${esc(repo)}">
              ${icon("chevron-down", "icon jira-chevron")}
              <span class="jira-group-dot" style="--h:${hueFor(repo)}"></span>
              <span class="jira-group-name">${esc(list[0].repoName)}</span>
              <span class="jira-group-key">${esc(repo.split("/")[0])}</span>
              <span class="jira-group-count">${list.length}</span>
            </button>
            ${list.map(row).join("")}
          </div>`).join("") + (total > items.length ? `<div class="pop-empty">Mostrando ${items.length} de ${total}.</div>` : "")
      : review
        ? emptyState("check-circle", "Nada que revisar", who ? `${who.name} no tiene PRs pendientes de revisión.` : "No tienes PRs pendientes de revisión.")
        : emptyState("git-pr", "Sin PRs abiertas", who ? `${who.name} no tiene pull requests abiertas.` : "No tienes pull requests abiertas.");
  }
}

/* ==========================================================================
   Widget: Jenkins (vista y/o jobs sueltos, API token)
   ========================================================================== */
function relTime(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "ahora";
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86400) return `hace ${Math.round(s / 3600)} h`;
  if (s < 7 * 86400) return `hace ${Math.round(s / 86400)} d`;
  return new Date(ms).toLocaleDateString(LOCALE, { day: "numeric", month: "short" }).replace(".", "");
}
function fmtDuration(ms) {
  if (!ms || ms < 0) return "";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

const JK_TREE = "name,fullName,url,color,lastBuild[number,result,building,timestamp,duration,estimatedDuration,url]";

Object.assign(Data, {
  /** Índice para el selector: todos los jobs + qué jobs tiene cada vista (solo para filtrar). */
  jenkinsIndex() {
    return cached("jk|index", 60 * 60e3, async () => {
      const d = await Jenkins.api("/api/json?tree=jobs[name],views[name,jobs[name]]");
      const views = (d.views || []).filter((v) => v.name !== "all")
        .map((v) => ({ name: v.name, jobs: (v.jobs || []).map((j) => j.name) }))
        .sort((a, b) => a.name.localeCompare(b.name, LOCALE));
      return { jobs: (d.jobs || []).map((j) => j.name), views };
    });
  },
  jenkinsJobs(jobs) {
    return cached(`jk|jobs|${jobs.join(",")}`, 30e3, async () => {
      const raw = await Promise.all(jobs.map((j) => Jenkins.api(`${Jenkins.jobPath(j)}/api/json?tree=${JK_TREE}`).catch((e) =>
        e.code === "not_found" ? { name: j, missing: true } : Promise.reject(e))));
      const items = raw.map((j) => {
        const b = j.lastBuild;
        return {
          name: j.fullName || j.name,
          url: j.url,
          missing: !!j.missing,
          disabled: j.color === "disabled",
          number: b?.number,
          result: b?.result || null,        // SUCCESS | FAILURE | UNSTABLE | ABORTED | NOT_BUILT | null
          building: !!b?.building,
          timestamp: b?.timestamp || 0,
          duration: b?.duration || 0,
          estimated: b?.estimatedDuration || 0,
          buildUrl: b?.url || j.url
        };
      });
      // En curso: ¿está parado esperando aprobación (input)?
      await Promise.all(items.filter((i) => i.building).map(async (i) => {
        try {
          const d = await Jenkins.api(`${Jenkins.jobPath(i.name)}/${i.number}/wfapi/describe`);
          i.pending = d.status === "PAUSED_PENDING_INPUT";
          if (i.pending) i.stage = (d.stages || []).find((s) => s.status === "PAUSED_PENDING_INPUT")?.name || "";
        } catch (_) { /* job no-pipeline */ }
      }));
      return items;
    });
  }
});

/** Tipo de pipeline por el nombre del job: [clave, letra, etiqueta]. El orden importa (rollback antes que deploy…). */
const JK_TYPES = [
  ["rollback", "R", "Rollback", /rollback/],
  ["db", "DB", "BBDD", /liquibase|(^|[-_])db([-_]|$)|database|snapshot/],
  ["secrets", "S", "Secretos", /secret|gsm/],
  ["tests", "T", "Tests", /e2e|test|bdd|sonar|quality|benchmark/],
  ["deploy", "D", "Deploy", /deploy|infrak8s|helm/],
  ["cron", "C", "Cron", /cron|backup|autoremediation/],
  ["build", "B", "Build", /build|^ci-|publish/]
];
function jkType(name) {
  const n = String(name).toLowerCase();
  const t = JK_TYPES.find(([, , , re]) => re.test(n));
  return t ? { key: t[0], letter: t[1], label: t[2] } : { key: "other", letter: "O", label: "Otros" };
}

const JK_STATE = {
  SUCCESS: ["ok", "Correcto"],
  FAILURE: ["bad", "Fallido"],
  UNSTABLE: ["warn", "Inestable"],
  ABORTED: ["off", "Abortado"],
  NOT_BUILT: ["off", "Sin construir"]
};

/** Servicio de un job (para subagrupar dentro de una vista, como la vista categorizada de Jenkins). */
function jkService(name) {
  return String(name)
    .replace(/^(pro|pre|qa)-/, "")
    .replace(/^(ci-(build|run)(-e2e)?|infrak8s-(deploy|build|rollback)|helm-rollback|gsm-secrets)-/, "")
    .replace(/-bdd-testing$/, "");
}

class JenkinsWidget extends Widget {
  template() {
    const id = this.id;
    return `
      <section class="card jk-card" style="--tone: var(--jenkins)">
        ${this.head({ title: "Jenkins", iconName: "server", extra: `
          <label class="links-search jk-filter no-drag" title="Filtrar jobs (Enter abre el primero, Esc limpia)">
            ${icon("search")}
            <input class="links-q jk-q" type="text" placeholder="Filtrar…" autocomplete="off" spellcheck="false" />
          </label>
          <button class="btn btn-ghost icon-only sm jk-fold" hidden></button>
          <button class="btn btn-ghost icon-only sm jk-bell" aria-pressed="false"></button>
          <button class="btn btn-ghost icon-only sm jk-pick-btn" data-popover="${id}-src" aria-haspopup="true" aria-expanded="false" title="Elegir jobs">${icon("plus")}</button>
          <div class="popover popover-end jk-pop" id="${id}-src" hidden>
            <div class="jk-groupby">
              <span>Agrupar</span>
              <div class="toggle-mini" role="group" aria-label="Agrupar por">
                <button data-jk-groupby="view">Vista</button><button data-jk-groupby="type">Tipo</button><button data-jk-groupby="none">Nada</button>
              </div>
            </div>
            <div class="pop-search">${icon("search")}<input class="jk-search" type="text" placeholder="Buscar job…" autocomplete="off" spellcheck="false" /></div>
            <label class="select-wrap jk-view-filter">
              <select class="jk-view" aria-label="Filtrar por vista"><option value="">Todas las vistas</option></select>
              ${icon("chevron-down")}
            </label>
            <div class="jk-list"></div>
          </div>
          <a class="btn btn-ghost icon-only sm jk-open" href="#" target="_blank" rel="noopener" title="Abrir Jenkins">${icon("arrow-up-right")}</a>` })}
        <div class="card-body jk-body"></div>
      </section>`;
  }

  mount() {
    this.cfg.jobs ||= [];
    this.term = "";
    const q = this.q(".jk-q");
    this.on(q, "input", () => { this.term = q.value.trim(); if (this.loaded) this.render(); });
    this.on(q, "keydown", (e) => {
      if (e.key === "Escape") { q.value = ""; this.term = ""; if (this.loaded) this.render(); }
      if (e.key === "Enter") {
        const first = this.q(".jk-body a.jk-item");
        if (first) open(first.href, "_blank", "noopener");
      }
    });
    this.renderBell();
    this.on(this.q(".jk-bell"), "click", () => {
      this.cfg.notify = !this.cfg.notify;
      this.save();
      this.renderBell();
      toast(this.cfg.notify
        ? "Te avisaré si un job de esta tarjeta espera aprobación o falla, aunque cierres el dashboard."
        : "Avisos de Jenkins desactivados en esta tarjeta.");
    });
    this.on(this.q(".jk-list"), "click", (e) => {
      const b = e.target.closest("[data-jk-toggle]");
      if (!b) return;
      e.stopPropagation();
      const name = b.dataset.jkToggle;
      this.cfg.jobs = this.cfg.jobs.includes(name) ? this.cfg.jobs.filter((j) => j !== name) : [...this.cfg.jobs, name];
      this.save();
      this.renderPicker();
      this.dirty = true;
    });
    this.on(this.q(".jk-groupby"), "click", (e) => {
      const b = e.target.closest("[data-jk-groupby]");
      if (!b) return;
      e.stopPropagation();
      this.cfg.groupBy = b.dataset.jkGroupby;
      this.save();
      this.renderGroupBy();
      if (this.loaded) this.render();
    });
    // Plegar todo (vistas/tipos) / desplegar todo (también subgrupos)
    this.on(this.q(".jk-fold"), "click", () => {
      const keys = this.foldKeys || { top: [], all: [] };
      const set = new Set(this.cfg.collapsed || []);
      const any = keys.all.some((k) => set.has(k));
      this.cfg.collapsed = any ? [...set].filter((k) => !keys.all.includes(k)) : [...new Set([...set, ...keys.top])];
      this.save();
      this.render();
    });
    this.on(this.q(".jk-body"), "click", (e) => {
      const head = e.target.closest("[data-jk-group]");
      if (!head) return;
      const set = new Set(this.cfg.collapsed || []);
      const k = head.dataset.jkGroup;
      set.has(k) ? set.delete(k) : set.add(k);
      this.cfg.collapsed = [...set];
      this.save();
      this.render();
    });
    this.renderGroupBy();
    this.on(this.q(".jk-search"), "input", () => this.renderPicker());
    this.on(this.q(".jk-view"), "change", () => this.renderPicker());
    this.on(this.q(".jk-pick-btn"), "click", () => { this.fillViews(); this.renderPicker(); });
    // Al cerrar el selector, recarga si se ha marcado/desmarcado algo
    new MutationObserver(() => {
      if (this.q(".jk-pop").hidden && this.dirty) { this.dirty = false; this.loaded = false; tracked(() => this.load()); }
    }).observe(this.q(".jk-pop"), { attributes: true, attributeFilter: ["hidden"] });
    this.on(this.q(".jk-body"), "click", (e) => {
      if (e.target.closest(".jk-start")) { e.stopPropagation(); this.q(".jk-pick-btn").click(); }
    });
    const onStore = (changes, area) => {
      if (area !== "local" || !changes[Jenkins.KEY]) return;
      invalidate("jk|");
      this.loaded = false;
      this.load();
    };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
  }

  groupBy() { return ["view", "type", "none"].includes(this.cfg.groupBy) ? this.cfg.groupBy : "view"; }

  renderBell() {
    const b = this.q(".jk-bell");
    const on = !!this.cfg.notify;
    b.innerHTML = icon(on ? "bell" : "bell-off");
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Avisos activados: aprobación pendiente o build fallido/inestable (clic para desactivar)"
      : "Avisarme con notificaciones de Chrome (aunque no tengas el dashboard abierto)";
  }

  renderGroupBy() {
    this.qa("[data-jk-groupby]").forEach((b) => b.classList.toggle("is-active", b.dataset.jkGroupby === this.groupBy()));
  }

  async fillViews() {
    const sel = this.q(".jk-view");
    if (sel.options.length > 1) return;
    try {
      const { views } = await Data.jenkinsIndex();
      sel.insertAdjacentHTML("beforeend", views.map((v) => `<option value="${esc(v.name)}">${esc(v.name)} (${v.jobs.length})</option>`).join(""));
    } catch (_) { /* sin vistas: se busca igual */ }
  }

  async renderPicker() {
    const box = this.q(".jk-list");
    const term = jiraNorm(this.q(".jk-search").value.trim());
    const view = this.q(".jk-view").value;
    const mine = this.cfg.jobs;
    const item = (name, on) => `
      <button class="pop-item jk-opt${on ? " is-selected" : ""}" data-jk-toggle="${esc(name)}">
        <span class="jk-check">${icon("check")}</span><span class="pop-item-text">${esc(name)}</span>
      </button>`;
    let idx;
    try { idx = await Data.jenkinsIndex(); } catch (_) {
      box.innerHTML = '<div class="pop-empty">No se pudo cargar la lista de jobs.</div>';
      return;
    }
    const pool = view ? idx.views.find((v) => v.name === view)?.jobs || [] : idx.jobs;
    const matches = pool.filter((n) => !mine.includes(n) && (!term || jiraNorm(n).includes(term)));
    const showAll = term || view;
    box.innerHTML =
      (mine.length ? `<div class="pop-label">Vigilando (${mine.length})</div>${mine.filter((n) => !term || jiraNorm(n).includes(term)).map((n) => item(n, true)).join("")}` : "") +
      (showAll
        ? `<div class="pop-label">${view ? `Vista ${esc(view)}` : "Resultados"}</div>${matches.slice(0, 60).map((n) => item(n, false)).join("")
            || '<div class="pop-empty">Sin coincidencias.</div>'}${matches.length > 60 ? `<div class="pop-empty">… y ${matches.length - 60} más: afina la búsqueda.</div>` : ""}`
        : `<div class="pop-empty">Busca un job o filtra por vista para marcarlo.</div>`);
  }

  async load() {
    const body = this.q(".jk-body");
    const cfg = await Jenkins.config();
    this.q(".jk-open").href = cfg.url;
    if (!Jenkins.configured(cfg)) {
      this.setCount(0);
      body.innerHTML = emptyState("server", "Jenkins sin configurar", "Añade URL, usuario y API token.",
        `<a class="btn btn-primary sm" href="options.html#jenkins" target="_blank">Configurar</a>`);
      return;
    }
    // Migración: la versión anterior permitía elegir una vista entera; sus jobs pasan a ser los marcados
    if (this.cfg.view) {
      try {
        const v = (await Data.jenkinsIndex()).views.find((x) => x.name === this.cfg.view);
        if (v) this.cfg.jobs = [...new Set([...this.cfg.jobs, ...v.jobs])];
        delete this.cfg.view;
        this.save();
      } catch (_) { /* se reintenta en la siguiente carga */ }
    }
    if (!this.cfg.jobs.length) {
      this.setCount(0);
      body.innerHTML = emptyState("server", "Elige qué jobs vigilar", "Márcalos a mano con el botón +.",
        `<button class="btn btn-primary sm jk-start">Elegir jobs</button>`);
      return;
    }
    if (!this.loaded) body.innerHTML = skeletonRows(Math.min(4, this.cfg.jobs.length), false);
    try {
      const [items, idx] = await Promise.all([
        Data.jenkinsJobs(this.cfg.jobs),
        this.groupBy() === "view" ? Data.jenkinsIndex().catch(() => null) : null
      ]);
      this.items = items;
      if (idx) this.index = idx;
      this.loaded = true;
      this.render();
    } catch (e) {
      this.setCount(0);
      const msg = e?.code === "unauthorized" ? "Usuario o token no válidos."
        : e?.code === "no_permission" ? "Falta el permiso para Jenkins: recarga la extensión en chrome://extensions."
        : e?.code === "network" ? "No se pudo conectar con Jenkins (¿VPN?)."
        : `Error al cargar Jenkins${e?.status ? ` (HTTP ${e.status})` : ""}.`;
      body.innerHTML = emptyState("alert", "No se pudo cargar Jenkins", msg,
        `<a class="btn sm" href="options.html#jenkins" target="_blank">Revisar configuración</a>`);
    }
  }

  tick() { this.load(); }

  render() {
    const items = this.items || [];
    const rank = (i) => (i.pending ? 0 : i.building ? 1 : i.result === "FAILURE" ? 2 : i.result === "UNSTABLE" ? 3 : 4);
    const attention = items.filter((i) => i.pending || i.building || i.result === "FAILURE").length;
    this.setCount(attention, "En curso, esperando aprobación o fallidos");
    const row = (i) => {
      if (i.missing) return `<div class="jira-item jk-item is-missing" title="El job ya no existe en Jenkins"><span class="jk-dot off"></span><span class="jira-summary">${esc(i.name)}</span><span class="pr-badge draft">No existe</span></div>`;
      const st = JK_STATE[i.result];
      const type = jkType(i.name);
      const progress = i.building && i.estimated ? Math.min(99, Math.round(((Date.now() - i.timestamp) / i.estimated) * 100)) : null;
      const dot = i.pending ? "wait" : i.building ? "run" : i.disabled ? "off" : st?.[0] || "off";
      const badge = i.pending ? `<span class="pr-badge jk-approve" title="${esc(i.stage)}">Aprobación</span>`
        : i.building ? `<span class="jk-progress" title="${progress ?? "?"}%"><span style="width:${progress ?? 30}%"></span></span>`
        : i.result && i.result !== "SUCCESS" ? `<span class="pr-badge ${st?.[0] === "bad" ? "bad" : "wait"}">${st?.[1] || i.result}</span>` : "";
      return `
        <a class="jira-item jk-item${i.disabled ? " is-disabled" : ""}" href="${esc(i.pending ? i.buildUrl + "input/" : i.buildUrl)}" target="_blank" rel="noopener"
           title="${esc(`${i.name}${i.number ? ` #${i.number}` : ""} · ${i.pending ? `Esperando aprobación: ${i.stage}` : i.building ? "En curso" : i.disabled ? "Deshabilitado" : st?.[1] || "Sin builds"}`)}">
          <span class="jira-type jk-type t-${type.key}" title="${esc(type.label)}">${type.letter}</span>
          <span class="jk-dot ${dot}"></span>
          <span class="jira-summary">${esc(i.name)}</span>
          ${i.number ? `<span class="jira-key">#${i.number}</span>` : ""}
          ${badge}
          <span class="jk-dur">${i.building ? fmtDuration(Date.now() - i.timestamp) : fmtDuration(i.duration)}</span>
          <span class="pr-time">${i.timestamp ? relTime(i.timestamp) : ""}</span>
        </a>`;
    };
    // Orden: lo que pide atención arriba; después, en el orden en que los marcaste
    const order = new Map(this.cfg.jobs.map((n, k) => [n, k]));
    // Filtro de la cabecera: por nombre de job o servicio; con filtro, todo desplegado
    const term = jiraNorm(this.term || "");
    const shown = term ? items.filter((i) => jiraNorm(i.name).includes(term) || jiraNorm(jkService(i.name)).includes(term)) : items;
    if (term && !shown.length) {
      this.foldKeys = { top: [], all: [] };
      this.renderFold();
      this.q(".jk-body").innerHTML = emptyState("search", "Sin coincidencias", `Ningún job contiene «${this.term}».`);
      return;
    }
    const sorted = [...shown].sort((a, b) => rank(a) - rank(b) || (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0));
    const by = this.groupBy();
    this.foldKeys = { top: [], all: [] };
    this.renderFold();
    if (by === "none") { this.q(".jk-body").innerHTML = sorted.map(row).join(""); return; }
    if (by === "view" && !this.index) { // el índice se pide en load(); mientras, sin agrupar
      Data.jenkinsIndex().then((idx) => { this.index = idx; this.render(); }).catch(() => {});
      this.q(".jk-body").innerHTML = sorted.map(row).join("");
      return;
    }

    // Vista: la más específica (menos jobs) que contenga el job. Tipo: por el nombre.
    const keyOf = (i) => {
      if (by === "type") return jkType(i.name).label;
      const views = this.index.views.filter((v) => v.jobs.includes(i.name)).sort((a, b) => a.jobs.length - b.jobs.length);
      return views[0]?.name || "Sin vista";
    };
    const groups = new Map();
    for (const i of sorted) {
      const k = keyOf(i);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(i);
    }
    const typeOrder = ["Build", "Deploy", "Rollback", "Tests", "BBDD", "Secretos", "Cron", "Otros"];
    const keys = [...groups.keys()].sort((a, b) => by === "type"
      ? typeOrder.indexOf(a) - typeOrder.indexOf(b)
      : Math.min(...groups.get(a).map(rank)) - Math.min(...groups.get(b).map(rank)) || a.localeCompare(b, LOCALE));
    const collapsed = new Set(term ? [] : this.cfg.collapsed || []);
    this.foldKeys = { top: keys.map((k) => `${by}:${k}`), all: [] };
    this.q(".jk-body").innerHTML = keys.map((k) => {
      const list = groups.get(k);
      const ck = `${by}:${k}`;
      const bad = list.filter((i) => i.pending || i.building || i.result === "FAILURE").length;
      return `
        <div class="jira-group${collapsed.has(ck) ? " is-collapsed" : ""}">
          <button class="jira-group-head is-toggle" data-jk-group="${esc(ck)}">
            ${icon("chevron-down", "icon jira-chevron")}
            ${by === "type"
              ? (() => { const t = jkType(list[0].name); return `<span class="jira-type jk-type t-${t.key}">${t.letter}</span>`; })()
              : `<span class="jira-group-dot" style="--h:${hueFor(k)}"></span>`}
            <span class="jira-group-name">${esc(k)}</span>
            ${collapsed.has(ck) ? `<span class="jk-group-dots">${list.map((i) => `<span class="jk-dot ${i.pending ? "wait" : i.building ? "run" : i.disabled ? "off" : JK_STATE[i.result]?.[0] || "off"}"></span>`).join("")}</span>` : ""}
            <span class="jira-group-count${bad ? " is-alert" : ""}">${list.length}</span>
          </button>
          ${by === "view" ? this.subgroups(list, ck, row, collapsed) : list.map(row).join("")}
        </div>`;
    }).join("");
    this.foldKeys.all.push(...this.foldKeys.top);
    this.renderFold();
  }

  renderFold() {
    const b = this.q(".jk-fold");
    const { top, all } = this.foldKeys || { top: [], all: [] };
    const set = new Set(this.cfg.collapsed || []);
    const any = all.some((k) => set.has(k));
    b.hidden = !top.length;
    b.innerHTML = icon(any ? "unfold" : "fold");
    b.title = any ? "Desplegar todo" : "Plegar todo";
  }

  /** Dentro de una vista: los jobs del mismo servicio (2 o más) van juntos bajo una subcabecera plegable. */
  subgroups(list, ck, row, collapsed) {
    const bySvc = new Map();
    for (const i of list) { const s = jkService(i.name); if (!bySvc.has(s)) bySvc.set(s, []); bySvc.get(s).push(i); }
    const done = new Set();
    const dotOf = (i) => (i.pending ? "wait" : i.building ? "run" : i.disabled ? "off" : JK_STATE[i.result]?.[0] || "off");
    return list.map((i) => {
      const s = jkService(i.name), g = bySvc.get(s);
      if (g.length < 2) return row(i);
      if (done.has(s)) return "";
      done.add(s);
      const sk = `${ck}/${s}`;
      this.foldKeys.all.push(sk);
      const closed = collapsed.has(sk);
      const worst = g.map(dotOf).sort((a, b) => ["wait", "run", "bad", "warn", "ok", "off"].indexOf(a) - ["wait", "run", "bad", "warn", "ok", "off"].indexOf(b))[0];
      return `
        <button class="jk-sub-head${closed ? " is-collapsed" : ""}" data-jk-group="${esc(sk)}" title="${esc(s)}: ${g.length} jobs">
          ${icon("chevron-down", "icon jira-chevron")}<span class="jk-dot ${worst}"></span><span class="jk-sub-name">${esc(s)}</span>
          ${closed ? `<span class="jk-group-dots">${g.map((x) => `<span class="jk-dot ${dotOf(x)}"></span>`).join("")}</span>` : ""}
          <span class="jk-sub-count">${g.length}</span>
        </button>
        ${closed ? "" : `<div class="jk-sub">${g.map(row).join("")}</div>`}`;
    }).join("");
  }
}

/* ==========================================================================
   Widget: Enlaces rápidos (lista Markdown editable, por tarjeta)
   ========================================================================== */
/** Lista Markdown anidada -> árbol [{ t, href?, children }]. Ignora hojas sin enlace (notas, secretos…). */
function parseLinksMd(md) {
  const root = { children: [] };
  const stack = [{ level: -1, node: root }];
  for (const raw of String(md).split(/\r?\n/)) {
    const m = raw.replace(/\t/g, "    ").match(/^(\s*)[-*+]\s+(.*\S)\s*$/);
    if (!m) continue;
    const level = Math.floor(m[1].length / 2);
    let text = m[2].replace(/:[a-z0-9_+-]+:\s*/gi, ""); // :jira: y similares
    let href = null;
    const link = text.match(/\[((?:[^[\]]|\[[^\]]*\])+)\]\(([^)\s]+)\)/); // admite "[[OA] opcache](…)"
    if (link) {
      href = link[2];
      text = (text.slice(0, link.index) + link[1] + text.slice(link.index + link[0].length)).trim();
    }
    if (href && !/^(https?:|mailto:)/i.test(href)) href = null;
    const node = { t: text.replace(/\s+/g, " ").trim(), ...(href ? { href } : {}), children: [] };
    while (stack.length > 1 && stack[stack.length - 1].level >= level) stack.pop();
    stack[stack.length - 1].node.children.push(node);
    stack.push({ level, node });
  }
  // Poda: fuera hojas sin enlace y ramas vacías
  const prune = (list) => list.map((n) => ({ ...n, children: prune(n.children) })).filter((n) => n.href || n.children.length);
  return prune(root.children);
}

function linksToMd(nodes, depth = 0) {
  return nodes.map((n) => `${"  ".repeat(depth)}- ${n.href ? `[${n.t}](${n.href})` : n.t}\n${linksToMd(n.children || [], depth + 1)}`).join("");
}

/** Separa un emoji inicial del texto: "🔥 Incis" -> ["🔥", "Incis"] */
function splitEmoji(t) {
  const m = t.match(/^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*|[\u{1F1E6}-\u{1F1FF}]{2}|\p{Emoji_Presentation})\s*(.*)$/u);
  return m ? [m[1], m[2] || m[1]] : [null, t];
}

class LinksWidget extends Widget {
  template() {
    return `
      <section class="card links-card" style="--tone: var(--links)">
        ${this.head({ title: this.cfg.title || "Enlaces", iconName: "link", extra: `
          <label class="links-search no-drag" title="Filtrar enlaces (Enter abre el primero, Esc limpia)">
            ${icon("search")}
            <input class="links-q" type="text" placeholder="Filtrar…" autocomplete="off" spellcheck="false" />
          </label>
          <button class="btn btn-ghost icon-only sm links-edit" title="Editar enlaces">${icon("pencil")}</button>` })}
        <div class="card-body links-body"></div>
      </section>`;
  }

  mount() {
    this.cfg.links ||= [];
    this.term = "";
    const input = this.q(".links-q");
    this.on(input, "input", () => { this.term = input.value.trim(); this.render(); });
    this.on(input, "keydown", (e) => {
      if (e.key === "Escape") { input.value = ""; this.term = ""; this.render(); }
      if (e.key === "Enter") {
        const first = this.q(".links-body a.link-chip");
        if (first) open(first.href, "_blank", "noopener");
      }
    });
    this.on(this.q(".links-edit"), "click", () => (this.editing ? this.finishEdit(false) : this.startEdit()));
    this.on(this.q(".links-body"), "click", (e) => {
      const head = e.target.closest("[data-links-group]");
      if (head) {
        const set = new Set(this.cfg.collapsed || []);
        const k = head.dataset.linksGroup;
        set.has(k) ? set.delete(k) : set.add(k);
        this.cfg.collapsed = [...set];
        this.save();
        return this.render();
      }
      if (e.target.closest(".links-save")) this.finishEdit(true);
      if (e.target.closest(".links-cancel")) this.finishEdit(false);
      if (e.target.closest(".links-start")) this.startEdit();
    });
  }

  load() { if (!this.editing) this.render(); }

  startEdit() {
    this.editing = true;
    this.q(".links-search").hidden = true;
    this.q(".links-edit").classList.add("is-active");
    this.q(".links-body").innerHTML = `
      <div class="links-editor">
        <input class="links-title" type="text" maxlength="40" placeholder="Título de la tarjeta" value="${esc(this.cfg.title || "Enlaces")}" />
        <textarea class="links-md" spellcheck="false" placeholder="- 🔥 [Incidencias](https://…)\n- 👁️ Grupo\n    - [Grafana](https://…)\n    - [Sentry](https://…)">${esc(linksToMd(this.cfg.links))}</textarea>
        <div class="links-hint">Lista Markdown, como en Obsidian. Los elementos sin enlace y con hijos son grupos; el resto sin enlace se ignora.</div>
        <div class="links-actions">
          <button class="btn sm links-cancel">Cancelar</button>
          <button class="btn btn-primary sm links-save">Guardar</button>
        </div>
      </div>`;
    this.q(".links-md").focus();
  }

  finishEdit(save) {
    if (save) {
      this.cfg.links = parseLinksMd(this.q(".links-md").value);
      this.cfg.title = this.q(".links-title").value.trim() || "Enlaces";
      this.q(".card-title").textContent = this.cfg.title;
      this.save();
    }
    this.editing = false;
    this.q(".links-search").hidden = false;
    this.q(".links-edit").classList.remove("is-active");
    this.render();
  }

  render() {
    if (this.editing) return;
    const links = this.cfg.links || [];
    const chip = (n) => {
      const [emo, label] = splitEmoji(n.t);
      const ico = emo
        ? `<span class="link-emoji">${esc(emo)}</span>`
        : /^https?:/i.test(n.href)
          ? `<img class="link-fav" src="${esc(chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(n.href)}&size=32`))}" alt="" loading="lazy" />`
          : `<span class="link-emoji">${icon("mail")}</span>`;
      return `<a class="link-chip" href="${esc(n.href)}" target="_blank" rel="noopener" title="${esc(`${n.t}\n${n.href}`)}">${ico}<span class="link-label">${esc(label)}</span></a>`;
    };
    // Hijos de un grupo: enlaces como chips; sub-ramas sin enlace como subtítulo
    const flat = (nodes, depth = 0) => nodes.map((n) => {
      const kids = n.children?.length ? flat(n.children, depth + 1) : "";
      if (n.href) return chip(n) + kids;
      return `<div class="link-sub" style="--d:${depth}">${esc(n.t)}</div>${kids}`;
    }).join("");

    const nt = jiraNorm(this.term);
    this.setCount(0);
    if (!links.length) {
      this.q(".links-body").innerHTML = emptyState("link", "Sin enlaces", "Pega tu lista de enlaces en Markdown.",
        `<button class="btn btn-primary sm links-start">Añadir enlaces</button>`);
      return;
    }
    if (nt) {
      const out = [];
      const walk = (nodes, path) => nodes.forEach((n) => {
        if (n.href && jiraNorm(`${path} ${n.t} ${n.href}`).includes(nt)) out.push(n);
        walk(n.children || [], `${path} ${n.t}`);
      });
      walk(links, "");
      this.q(".links-body").innerHTML = out.length ? `<div class="link-grid">${out.map(chip).join("")}</div>` : '<div class="pop-empty">Ningún enlace coincide.</div>';
      return;
    }
    const loose = links.filter((n) => n.href && !n.children.length);
    const groups = links.filter((n) => !(n.href && !n.children.length));
    const collapsed = new Set(this.cfg.collapsed || []);
    this.q(".links-body").innerHTML =
      (loose.length ? `<div class="link-grid">${loose.map(chip).join("")}</div>` : "") +
      groups.map((g) => {
        const k = g.t;
        const [emo, label] = splitEmoji(g.t);
        return `
          <div class="jira-group${collapsed.has(k) ? " is-collapsed" : ""}">
            <button class="jira-group-head is-toggle" data-links-group="${esc(k)}">
              ${icon("chevron-down", "icon jira-chevron")}${emo ? `<span class="link-emoji">${esc(emo)}</span>` : ""}<span class="jira-group-name">${esc(label)}</span>
            </button>
            <div class="link-grid">${g.href ? chip({ ...g, children: [] }) : ""}${flat(g.children)}</div>
          </div>`;
      }).join("");
  }
}

/* ==========================================================================
   Widget: New Relic (apps marcadas a mano + issues abiertas)
   ========================================================================== */
const NR_DEFAULT_TH = { errWarn: 1, errCrit: 5, apdexWarn: 0.85, apdexCrit: 0.7, msWarn: 1000, msCrit: 3000 };

Object.assign(Data, {
  nrApps() {
    return cached("nr|apps", 60e3, async () => {
      const d = await NewRelic.graphql(`{ actor { entitySearch(queryBuilder: { domain: APM, type: APPLICATION }) { results { entities {
        guid name reporting permalink alertSeverity
        ... on ApmApplicationEntityOutline { apmSummary { responseTimeAverage throughput errorRate apdexScore } } } } } } }`);
      return (d.actor.entitySearch.results.entities || []).map((e) => ({
        guid: e.guid, name: e.name, reporting: e.reporting, url: e.permalink, severity: e.alertSeverity,
        rpm: e.apmSummary?.throughput ?? null,
        ms: e.apmSummary?.responseTimeAverage != null ? e.apmSummary.responseTimeAverage * 1000 : null,
        err: e.apmSummary?.errorRate != null ? e.apmSummary.errorRate * 100 : null,
        apdex: e.apmSummary?.apdexScore ?? null
      })).sort((a, b) => a.name.localeCompare(b.name));
    });
  },
  nrIssues() { return cached("nr|issues", 60e3, () => NewRelic.openIssues()); },
  /** Serie de 60 min (tramos de 5) por app: { [app]: { ms: [...], err: [...] } } */
  nrSeries(apps) {
    return cached(`nr|series|${apps.join(",")}`, 2 * 60e3, async () => {
      if (!apps.length) return {};
      const rows = await NewRelic.nrql(`SELECT average(duration)*1000 AS ms, percentage(count(*), WHERE error IS true) AS err FROM Transaction ` +
        `WHERE appName IN (${apps.map(NewRelic.quote).join(",")}) FACET appName TIMESERIES 5 minutes SINCE 60 minutes ago LIMIT MAX`);
      const out = {};
      for (const r of rows) {
        const k = r.appName || r.facet;
        (out[k] ||= { t: [], ms: [], err: [] });
        out[k].t.push(r.beginTimeSeconds);
        out[k].ms.push(r.ms ?? 0);
        out[k].err.push(r.err ?? 0);
      }
      return out;
    });
  }
});

function sparkSvg(values, cls) {
  const v = (values || []).filter((x) => Number.isFinite(x));
  if (v.length < 2) return `<span class="nr-spark is-empty"></span>`;
  const w = 56, h = 16, max = Math.max(...v), min = Math.min(...v), span = max - min || 1;
  const pts = v.map((x, i) => `${((i / (v.length - 1)) * w).toFixed(1)},${(h - 1 - ((x - min) / span) * (h - 2)).toFixed(1)}`).join(" ");
  return `<svg class="nr-spark ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" /></svg>`;
}

class NewRelicWidget extends Widget {
  template() {
    const id = this.id;
    return `
      <section class="card nr-card" style="--tone: var(--newrelic)">
        ${this.head({ title: "New Relic", iconName: "activity", extra: `
          <button class="btn btn-ghost icon-only sm nr-bell" aria-pressed="false"></button>
          <button class="btn btn-ghost icon-only sm nr-pick-btn" data-popover="${id}-nr" aria-haspopup="true" aria-expanded="false" title="Elegir apps y umbrales">${icon("plus")}</button>
          <div class="popover popover-end nr-pop" id="${id}-nr" hidden>
            <div class="nr-opts">
              <span>Gráfico</span>
              <div class="toggle-mini" role="group"><button data-nr-spark="ms">Tiempo</button><button data-nr-spark="err">Errores</button></div>
            </div>
            <details class="nr-th">
              <summary>Umbrales (ámbar / rojo)</summary>
              <div class="nr-th-grid">
                <span>% error ≥</span><input type="number" step="0.1" min="0" data-th="errWarn" /><input type="number" step="0.1" min="0" data-th="errCrit" />
                <span>ms ≥</span><input type="number" step="50" min="0" data-th="msWarn" /><input type="number" step="50" min="0" data-th="msCrit" />
                <span>Apdex &lt;</span><input type="number" step="0.01" min="0" max="1" data-th="apdexWarn" /><input type="number" step="0.01" min="0" max="1" data-th="apdexCrit" />
              </div>
            </details>
            <div class="pop-search">${icon("search")}<input class="nr-search" type="text" placeholder="Buscar app…" autocomplete="off" spellcheck="false" /></div>
            <div class="nr-list"></div>
          </div>
          <a class="btn btn-ghost icon-only sm nr-open" href="https://one.newrelic.com/" target="_blank" rel="noopener" title="Abrir New Relic">${icon("arrow-up-right")}</a>` })}
        <div class="card-body nr-body"></div>
      </section>`;
  }

  th() { return { ...NR_DEFAULT_TH, ...(this.cfg.thresholds || {}) }; }

  renderBell() {
    const b = this.q(".nr-bell");
    const on = !!this.cfg.notify;
    b.innerHTML = icon(on ? "bell" : "bell-off");
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Avisos activados: issue crítica en una app vigilada (clic para desactivar)"
      : "Avisarme con notificaciones de Chrome si se abre una issue crítica en mis apps";
  }

  renderOpts() {
    this.qa("[data-nr-spark]").forEach((b) => b.classList.toggle("is-active", b.dataset.nrSpark === (this.cfg.spark || "ms")));
    const th = this.th();
    this.qa("[data-th]").forEach((i) => { if (document.activeElement !== i) i.value = th[i.dataset.th]; });
  }

  mount() {
    this.cfg.apps ||= [];
    this.renderBell();
    this.renderOpts();
    this.on(this.q(".nr-bell"), "click", () => {
      this.cfg.notify = !this.cfg.notify;
      this.save();
      this.renderBell();
      toast(this.cfg.notify ? "Te avisaré si se abre una issue crítica en tus apps, aunque cierres el dashboard." : "Avisos de New Relic desactivados en esta tarjeta.");
    });
    this.on(this.q(".nr-pick-btn"), "click", () => { this.renderOpts(); this.renderPicker(); });
    this.on(this.q(".nr-search"), "input", () => this.renderPicker());
    this.on(this.q(".nr-pop"), "click", (e) => {
      const sp = e.target.closest("[data-nr-spark]");
      const tg = e.target.closest("[data-nr-toggle]");
      if (sp) {
        this.cfg.spark = sp.dataset.nrSpark;
        this.save();
        this.renderOpts();
        if (this.loaded) this.render();
      } else if (tg) {
        e.stopPropagation();
        const n = tg.dataset.nrToggle;
        this.cfg.apps = this.cfg.apps.includes(n) ? this.cfg.apps.filter((a) => a !== n) : [...this.cfg.apps, n];
        this.save();
        this.renderPicker();
        this.dirty = true;
      }
    });
    this.on(this.q(".nr-pop"), "change", (e) => {
      const i = e.target.closest("[data-th]");
      if (!i || i.value === "") return;
      this.cfg.thresholds = { ...this.th(), [i.dataset.th]: Number(i.value) };
      this.save();
      if (this.loaded) this.render();
    });
    new MutationObserver(() => {
      if (this.q(".nr-pop").hidden && this.dirty) { this.dirty = false; this.loaded = false; tracked(() => this.load()); }
    }).observe(this.q(".nr-pop"), { attributes: true, attributeFilter: ["hidden"] });
    this.on(this.q(".nr-body"), "click", (e) => {
      if (e.target.closest(".nr-start")) { e.stopPropagation(); this.q(".nr-pick-btn").click(); }
    });
    const onStore = (changes, area) => {
      if (area !== "local" || !changes[NewRelic.KEY]) return;
      invalidate("nr|");
      this.loaded = false;
      this.load();
    };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
  }

  async renderPicker() {
    const box = this.q(".nr-list");
    let apps;
    try { apps = await Data.nrApps(); } catch (_) {
      box.innerHTML = '<div class="pop-empty">No se pudo cargar la lista de apps.</div>';
      return;
    }
    const term = jiraNorm(this.q(".nr-search").value.trim());
    const mine = this.cfg.apps;
    const item = (a, on) => `
      <button class="pop-item jk-opt${on ? " is-selected" : ""}" data-nr-toggle="${esc(a.name)}">
        <span class="jk-check nr-check">${icon("check")}</span><span class="pop-item-text">${esc(a.name)}</span>
        ${a.reporting ? "" : '<span class="pop-item-sub nr-off">sin datos</span>'}
      </button>`;
    const others = apps.filter((a) => !mine.includes(a.name) && (!term || jiraNorm(a.name).includes(term)))
      .sort((a, b) => (b.reporting - a.reporting) || (b.rpm || 0) - (a.rpm || 0));
    box.innerHTML =
      (mine.length ? `<div class="pop-label">Vigilando (${mine.length})</div>${mine.map((n) => item(apps.find((a) => a.name === n) || { name: n, reporting: false }, true)).join("")}` : "") +
      `<div class="pop-label">${term ? "Resultados" : "Apps (más tráfico primero)"}</div>` +
      (others.map((a) => item(a, false)).join("") || '<div class="pop-empty">Sin coincidencias.</div>');
  }

  async load() {
    const body = this.q(".nr-body");
    const cfg = await NewRelic.config();
    if (cfg.accountId) this.q(".nr-open").href = `https://one.newrelic.com/nr1-core?account=${cfg.accountId}`;
    if (!NewRelic.configured(cfg)) {
      this.setCount(0);
      body.innerHTML = emptyState("activity", "New Relic sin configurar", "Añade tu User API key y el ID de cuenta.",
        `<a class="btn btn-primary sm" href="options.html#newrelic" target="_blank">Configurar</a>`);
      return;
    }
    if (!this.cfg.apps.length) {
      this.setCount(0);
      body.innerHTML = emptyState("activity", "Elige qué apps vigilar", "Márcalas con el botón +.",
        `<button class="btn btn-primary sm nr-start">Elegir apps</button>`);
      return;
    }
    if (!this.loaded) body.innerHTML = skeletonRows(Math.min(4, this.cfg.apps.length), false);
    try {
      const [apps, issues, series] = await Promise.all([
        Data.nrApps(),
        Data.nrIssues().catch(() => []),
        Data.nrSeries(this.cfg.apps).catch(() => ({}))
      ]);
      Object.assign(this, { apps, issues, series, accountId: cfg.accountId, loaded: true });
      this.render();
    } catch (e) {
      this.setCount(0);
      const msg = e?.code === "unauthorized" ? "La API key no es válida."
        : e?.code === "no_permission" ? "Falta el permiso para New Relic: recarga la extensión en chrome://extensions."
        : e?.code === "network" ? "No se pudo conectar con New Relic."
        : e?.message || "Error al cargar New Relic.";
      body.innerHTML = emptyState("alert", "No se pudo cargar New Relic", msg,
        `<a class="btn sm" href="options.html#newrelic" target="_blank">Revisar configuración</a>`);
    }
  }

  tick() { this.load(); }

  render() {
    const th = this.th();
    const lvl = {
      err: (v) => (v == null ? "" : v >= th.errCrit ? "bad" : v >= th.errWarn ? "warn" : "ok"),
      ms: (v) => (v == null ? "" : v >= th.msCrit ? "bad" : v >= th.msWarn ? "warn" : "ok"),
      apdex: (v) => (v == null ? "" : v < th.apdexCrit ? "bad" : v < th.apdexWarn ? "warn" : "ok")
    };
    const rank = { bad: 0, warn: 1, ok: 2, "": 3 };
    const mine = new Set(this.cfg.apps);
    const rows = this.cfg.apps.map((n) => {
      const a = this.apps.find((x) => x.name === n) || { name: n, missing: true };
      const levels = [lvl.err(a.err), lvl.ms(a.ms), lvl.apdex(a.apdex)];
      const worst = a.missing || !a.reporting ? "off" : levels.reduce((w, l) => (rank[l] < rank[w] ? l : w), "ok");
      return { a, levels, worst };
    }).sort((x, y) => (rank[x.worst] ?? 4) - (rank[y.worst] ?? 4));

    const issues = (this.issues || []).filter((i) => (i.entityNames || []).some((n) => [...mine].some((m) => n.includes(m))));
    const crit = issues.filter((i) => i.priority === "CRITICAL").length;
    this.setCount(issues.length + rows.filter((r) => r.worst === "bad").length, "Issues abiertas y apps en rojo");

    const fmt = {
      rpm: (v) => (v == null ? "–" : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : Math.round(v)),
      ms: (v) => (v == null ? "–" : v >= 1000 ? `${(v / 1000).toFixed(1)}s` : `${Math.round(v)}ms`),
      err: (v) => (v == null ? "–" : `${v < 10 ? v.toFixed(2) : v.toFixed(1)}%`),
      apdex: (v) => (v == null ? "–" : v.toFixed(2))
    };
    const spark = this.cfg.spark || "ms";
    const issueRow = (i) => `
      <a class="jira-item nr-issue" href="https://one.newrelic.com/alerts-ai/issues-and-activity?account=${this.accountId || ""}" target="_blank" rel="noopener" title="${esc(i.title?.[0] || i.title || "")}">
        <span class="pr-badge ${i.priority === "CRITICAL" ? "bad" : "wait"}">${i.priority === "CRITICAL" ? "Crítica" : esc(i.priority || "")}</span>
        <span class="jira-summary">${esc((Array.isArray(i.title) ? i.title[0] : i.title) || "Issue")}</span>
        <span class="pr-time">${relTime(i.activatedAt || i.createdAt)}</span>
      </a>`;
    const appRow = ({ a, levels, worst }) => {
      if (a.missing) return `<div class="jira-item nr-row is-missing"><span class="jk-dot off"></span><span class="jira-summary">${esc(a.name)}</span><span class="pr-badge draft">No existe</span></div>`;
      const s = this.series?.[a.name];
      return `
        <a class="jira-item nr-row" href="${esc(a.url || "#")}" target="_blank" rel="noopener"
           title="${esc(`${a.name}\n${fmt.rpm(a.rpm)} rpm · ${fmt.ms(a.ms)} · ${fmt.err(a.err)} errores · Apdex ${fmt.apdex(a.apdex)}`)}">
          <span class="jk-dot ${worst === "off" ? "off" : worst}"></span>
          <span class="jira-summary">${esc(a.name)}</span>
          ${a.reporting ? sparkSvg(s?.[spark], spark === "err" ? "is-err" : "is-ms") : '<span class="pr-badge draft">Sin datos</span>'}
          <span class="nr-val nr-rpm">${fmt.rpm(a.rpm)}</span>
          <span class="nr-val ${levels[1]}">${fmt.ms(a.ms)}</span>
          <span class="nr-val ${levels[0]}">${fmt.err(a.err)}</span>
          <span class="nr-val ${levels[2]}">${fmt.apdex(a.apdex)}</span>
        </a>`;
    };
    this.q(".nr-body").innerHTML =
      (issues.length ? `
        <div class="jira-group">
          <div class="jira-group-head"><span class="jira-group-name">Issues abiertas</span><span class="jira-group-count${crit ? " is-alert" : ""}">${issues.length}</span></div>
          ${issues.map(issueRow).join("")}
        </div>` : "") +
      `<div class="nr-head-row"><span class="jira-summary"></span><span class="nr-spark-h">60 min</span><span class="nr-val">rpm</span><span class="nr-val">resp.</span><span class="nr-val">error</span><span class="nr-val">apdex</span></div>` +
      rows.map(appRow).join("");
  }
}

/* ==========================================================================
   Widget: Sentry (proyectos marcados a mano, issues sin resolver)
   ========================================================================== */
Object.assign(Data, {
  sentryProjects() {
    return cached("se|projects", 60 * 60e3, async () =>
      (await Sentry.projects()).map((p) => ({ id: p.id, slug: p.slug, platform: p.platform || "" }))
        .sort((a, b) => a.slug.localeCompare(b.slug)));
  },
  sentryIssues(ids, mode, period) {
    return cached(`se|issues|${ids.join(",")}|${mode}|${period}`, 60e3, async () =>
      (await Sentry.issues(ids, { mode, period })).map((i) => ({
        id: i.id, shortId: i.shortId, title: i.title, culprit: i.culprit || "", level: i.level,
        project: i.project?.slug || "", count: Number(i.count) || 0, users: i.userCount || 0,
        firstSeen: Date.parse(i.firstSeen), lastSeen: Date.parse(i.lastSeen), url: i.permalink,
        series: Object.values(i.stats || {})[0]?.map(([, n]) => n) || []
      })));
  }
});

class SentryWidget extends Widget {
  template() {
    const id = this.id;
    return `
      <section class="card se-card" style="--tone: var(--sentry)">
        ${this.head({ title: "Sentry", iconName: "bug", extra: `
          <div class="toggle-mini se-mode" role="group" aria-label="Mostrar">
            <button data-se-mode="top" title="Las que más eventos tienen en el periodo">Top</button><button data-se-mode="new" title="Aparecidas en el periodo">Nuevas</button>
          </div>
          <button class="btn btn-ghost icon-only sm se-bell" aria-pressed="false"></button>
          <button class="btn btn-ghost icon-only sm se-pick-btn" data-popover="${id}-se" aria-haspopup="true" aria-expanded="false" title="Elegir proyectos">${icon("plus")}</button>
          <div class="popover popover-end nr-pop se-pop" id="${id}-se" hidden>
            <div class="pop-search">${icon("search")}<input class="se-search" type="text" placeholder="Buscar proyecto…" autocomplete="off" spellcheck="false" /></div>
            <div class="nr-list se-list"></div>
          </div>
          <a class="btn btn-ghost icon-only sm se-open" href="https://sentry.io/" target="_blank" rel="noopener" title="Abrir Sentry">${icon("arrow-up-right")}</a>` })}
        <div class="jira-period se-period">
          <div class="toggle-mini" role="group" aria-label="Periodo">
            <button data-se-period="1h">1 h</button><button data-se-period="24h">24 h</button><button data-se-period="7d">7 días</button>
          </div>
        </div>
        <div class="card-body se-body"></div>
      </section>`;
  }

  mode() { return this.cfg.mode === "new" ? "new" : "top"; }
  period() { return ["1h", "24h", "7d"].includes(this.cfg.period) ? this.cfg.period : "24h"; }

  renderOpts() {
    this.qa("[data-se-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.seMode === this.mode()));
    this.qa("[data-se-period]").forEach((b) => b.classList.toggle("is-active", b.dataset.sePeriod === this.period()));
    const bell = this.q(".se-bell");
    const on = !!this.cfg.notify;
    bell.innerHTML = icon(on ? "bell" : "bell-off");
    bell.classList.toggle("is-on", on);
    bell.setAttribute("aria-pressed", String(on));
    bell.title = on ? "Avisos activados: issue nueva (error/fatal) en tus proyectos (clic para desactivar)"
      : "Avisarme con notificaciones de Chrome cuando aparezca una issue nueva en mis proyectos";
  }

  mount() {
    this.cfg.projects ||= [];
    this.renderOpts();
    const reload = () => { this.save(); this.renderOpts(); this.loaded = false; tracked(() => this.load()); };
    this.on(this.q(".se-mode"), "click", (e) => { const b = e.target.closest("[data-se-mode]"); if (b) { this.cfg.mode = b.dataset.seMode; reload(); } });
    this.on(this.q(".se-period"), "click", (e) => { const b = e.target.closest("[data-se-period]"); if (b) { this.cfg.period = b.dataset.sePeriod; reload(); } });
    this.on(this.q(".se-bell"), "click", () => {
      this.cfg.notify = !this.cfg.notify;
      this.save();
      this.renderOpts();
      toast(this.cfg.notify ? "Te avisaré cuando aparezca una issue nueva (error o fatal) en tus proyectos, aunque cierres el dashboard." : "Avisos de Sentry desactivados en esta tarjeta.");
    });
    this.on(this.q(".se-pick-btn"), "click", () => this.renderPicker());
    this.on(this.q(".se-search"), "input", () => this.renderPicker());
    this.on(this.q(".se-list"), "click", (e) => {
      const b = e.target.closest("[data-se-toggle]");
      if (!b) return;
      e.stopPropagation();
      const slug = b.dataset.seToggle;
      this.cfg.projects = this.cfg.projects.includes(slug) ? this.cfg.projects.filter((p) => p !== slug) : [...this.cfg.projects, slug];
      this.save();
      this.renderPicker();
      this.dirty = true;
    });
    new MutationObserver(() => {
      if (this.q(".se-pop").hidden && this.dirty) { this.dirty = false; this.loaded = false; tracked(() => this.load()); }
    }).observe(this.q(".se-pop"), { attributes: true, attributeFilter: ["hidden"] });
    this.on(this.q(".se-body"), "click", (e) => {
      if (e.target.closest(".se-start")) { e.stopPropagation(); return this.q(".se-pick-btn").click(); }
      const head = e.target.closest("[data-se-group]");
      if (!head) return;
      const set = new Set(this.cfg.collapsed || []);
      const k = head.dataset.seGroup;
      set.has(k) ? set.delete(k) : set.add(k);
      this.cfg.collapsed = [...set];
      this.save();
      this.render();
    });
    const onStore = (changes, area) => {
      if (area !== "local" || !changes[Sentry.KEY]) return;
      invalidate("se|");
      this.loaded = false;
      this.load();
    };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
  }

  async renderPicker() {
    const box = this.q(".se-list");
    let projects;
    try { projects = await Data.sentryProjects(); } catch (_) {
      box.innerHTML = '<div class="pop-empty">No se pudo cargar la lista de proyectos.</div>';
      return;
    }
    const term = jiraNorm(this.q(".se-search").value.trim());
    const mine = this.cfg.projects;
    const item = (p, on) => `
      <button class="pop-item jk-opt${on ? " is-selected" : ""}" data-se-toggle="${esc(p.slug)}">
        <span class="jk-check se-check">${icon("check")}</span><span class="pop-item-text">${esc(p.slug)}</span>
        ${p.platform ? `<span class="pop-item-sub nr-off">${esc(p.platform)}</span>` : ""}
      </button>`;
    box.innerHTML =
      (mine.length ? `<div class="pop-label">Vigilando (${mine.length})</div>${mine.map((s) => item(projects.find((p) => p.slug === s) || { slug: s }, true)).join("")}` : "") +
      `<div class="pop-label">${term ? "Resultados" : "Proyectos"}</div>` +
      (projects.filter((p) => !mine.includes(p.slug) && (!term || jiraNorm(p.slug).includes(term))).map((p) => item(p, false)).join("")
        || '<div class="pop-empty">Sin coincidencias.</div>');
  }

  async load() {
    const body = this.q(".se-body");
    const cfg = await Sentry.config();
    if (cfg.org) this.q(".se-open").href = `https://${cfg.org}.sentry.io/issues/`;
    if (!Sentry.configured(cfg)) {
      this.setCount(0);
      body.innerHTML = emptyState("bug", "Sentry sin configurar", "Añade un auth token y la organización.",
        `<a class="btn btn-primary sm" href="options.html#sentry" target="_blank">Configurar</a>`);
      return;
    }
    if (!this.cfg.projects.length) {
      this.setCount(0);
      body.innerHTML = emptyState("bug", "Elige qué proyectos vigilar", "Márcalos con el botón +.",
        `<button class="btn btn-primary sm se-start">Elegir proyectos</button>`);
      return;
    }
    if (!this.loaded) body.innerHTML = skeletonRows(4, false);
    try {
      const all = await Data.sentryProjects();
      const ids = this.cfg.projects.map((s) => all.find((p) => p.slug === s)?.id).filter(Boolean);
      this.issues = ids.length ? await Data.sentryIssues(ids, this.mode(), this.period()) : [];
      this.org = cfg.org;
      this.loaded = true;
      this.render();
    } catch (e) {
      this.setCount(0);
      const msg = e?.code === "unauthorized" ? "El token no es válido."
        : e?.code === "forbidden" ? "El token no tiene permiso (necesita org:read, project:read, event:read)."
        : e?.code === "no_permission" ? "Falta el permiso para Sentry: recarga la extensión en chrome://extensions."
        : e?.code === "network" ? "No se pudo conectar con Sentry."
        : `Error al cargar Sentry${e?.status ? ` (HTTP ${e.status})` : ""}.`;
      body.innerHTML = emptyState("alert", "No se pudo cargar Sentry", msg,
        `<a class="btn sm" href="options.html#sentry" target="_blank">Revisar configuración</a>`);
    }
  }

  tick() { this.load(); }

  render() {
    const list = this.issues || [];
    const since = Date.now() - ({ "1h": 1, "24h": 24, "7d": 168 }[this.period()]) * 3600e3;
    this.setCount(list.length, this.mode() === "new" ? "Issues nuevas en el periodo" : "Issues sin resolver con eventos en el periodo");
    if (!list.length) {
      this.q(".se-body").innerHTML = emptyState("check-circle", this.mode() === "new" ? "Nada nuevo" : "Sin errores",
        this.mode() === "new" ? "No han aparecido issues nuevas en este periodo." : "No hay issues sin resolver con eventos en este periodo.");
      return;
    }
    const fmtN = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));
    const row = (i) => `
      <a class="jira-item se-item" href="${esc(i.url)}" target="_blank" rel="noopener" title="${esc(`${i.shortId} · ${i.title}${i.culprit ? `\n${i.culprit}` : ""}\n${i.count} eventos · ${i.users} usuarios`)}">
        <span class="se-level l-${esc(i.level)}" title="${esc(i.level)}"></span>
        <span class="jira-key">${esc(i.shortId)}</span>
        <span class="jira-summary">${esc(i.title)}</span>
        ${i.firstSeen >= since ? '<span class="pr-badge bad">Nueva</span>' : ""}
        ${sparkSvg(i.series, "is-err")}
        <span class="nr-val" title="Eventos">${fmtN(i.count)}</span>
        <span class="nr-val se-users" title="Usuarios afectados">${icon("user")}${fmtN(i.users)}</span>
        <span class="pr-time">${relTime(i.lastSeen)}</span>
      </a>`;
    const groups = new Map();
    for (const i of list) (groups.get(i.project) || groups.set(i.project, []).get(i.project)).push(i);
    const collapsed = new Set(this.cfg.collapsed || []);
    const single = groups.size === 1;
    this.q(".se-body").innerHTML = [...groups.entries()].map(([proj, l]) => single ? l.map(row).join("") : `
      <div class="jira-group${collapsed.has(proj) ? " is-collapsed" : ""}">
        <button class="jira-group-head is-toggle" data-se-group="${esc(proj)}">
          ${icon("chevron-down", "icon jira-chevron")}<span class="jira-group-dot" style="--h:${hueFor(proj)}"></span>
          <span class="jira-group-name">${esc(proj)}</span><span class="jira-group-count">${l.length}</span>
        </button>
        ${l.map(row).join("")}
      </div>`).join("");
  }
}

/* ==========================================================================
   Widget: YouTube (mini reproductor embebido + lista guardada)
   ========================================================================== */
const ytClock = (s) => {
  s = Math.floor(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
};

class YouTubeWidget extends Widget {
  template() {
    return `
      <section class="card yt-card" style="--tone: var(--youtube)">
        ${this.head({ title: "YouTube", iconName: "play", extra: `
          <button class="btn btn-ghost icon-only sm yt-mini" title="Abrir en ventana mini (sigue sonando aunque cierres la pestaña)">${icon("pip")}</button>
          <button class="btn btn-ghost icon-only sm yt-toggle-list" title="Mostrar/ocultar la lista">${icon("list")}</button>
          <a class="btn btn-ghost icon-only sm yt-open" target="_blank" rel="noopener" title="Abrir en YouTube">${icon("arrow-up-right")}</a>` })}
        <div class="jira-search yt-add">
          ${icon("search")}
          <input class="jira-q yt-q" type="text" placeholder="Busca en YouTube o pega una URL" autocomplete="off" spellcheck="false" />
        </div>
        <div class="yt-stage" hidden></div>
        <div class="card-body yt-body"></div>
      </section>`;
  }

  mount() {
    this.cfg.items ||= [];
    this.playing = false;
    const input = this.q(".yt-q");
    this.on(input, "keydown", (e) => {
      if (e.key === "Escape") { input.value = ""; this.closeResults(); }
      if (e.key === "Enter") YouTube.parse(input.value) ? this.add(input.value) : this.search(input.value);
    });
    this.on(input, "paste", () => setTimeout(() => { if (YouTube.parse(input.value)) this.add(input.value); }, 0));
    this.on(this.q(".yt-toggle-list"), "click", () => { this.cfg.hideList = !this.cfg.hideList; this.save(); this.render(); });
    this.on(this.q(".yt-mini"), "click", () => this.openMini());
    this.on(this.q(".yt-stage"), "click", (e) => { if (e.target.closest(".yt-cover")) this.play(this.current(), true); });
    this.on(this.q(".yt-body"), "click", (e) => {
      if (e.target.closest(".yt-res-close")) return this.closeResults();
      const res = e.target.closest("[data-yt-res]");
      if (res) {
        e.preventDefault();
        const r = this.results?.[Number(res.dataset.ytRes)];
        if (r) this.addItem(r, !e.target.closest(".yt-res-save"));
        return;
      }
      const del = e.target.closest("[data-yt-del]");
      if (del) { e.preventDefault(); e.stopPropagation(); return this.remove(del.dataset.ytDel); }
      const row = e.target.closest("[data-yt]");
      if (row) { e.preventDefault(); this.play(this.cfg.items.find((i) => YouTube.key(i) === row.dataset.yt), true); }
    });
    this.on(window, "message", (e) => this.onPlayerMessage(e));
    this.on(window, "pagehide", () => this.flush());
  }

  current() { return this.cfg.items.find((i) => YouTube.key(i) === this.cfg.current) || this.cfg.items[0] || null; }

  async search(raw) {
    const q = raw.trim();
    if (!q) return this.closeResults();
    this.query = q;
    this.results = null;
    this.q(".yt-body").innerHTML = skeletonRows(5, false);
    try {
      this.results = await YouTube.search(q, 8);
    } catch (e) {
      this.results = [];
      toast(e.message === "network" ? "No se pudo conectar con YouTube" : "No se pudo leer la búsqueda de YouTube");
    }
    if (this.query === q) this.renderList();
  }

  closeResults() {
    if (!this.results && !this.query) return;
    this.results = null;
    this.query = "";
    this.renderList();
  }

  /** Desde un resultado de búsqueda: guarda en la lista y (opcional) reproduce. */
  addItem(r, playNow) {
    const k = YouTube.key(r);
    let it = this.cfg.items.find((i) => YouTube.key(i) === k);
    if (!it) {
      it = { v: r.v, list: r.list, t: 0, title: r.title, author: r.author, thumb: r.list ? r.thumb || "" : "", added: Date.now() };
      this.cfg.items.unshift(it);
    }
    if (playNow) {
      this.q(".yt-q").value = "";
      this.results = null;
      this.query = "";
      this.play(it, true);
    } else {
      this.save();
      toast(`Guardado "${it.title}"`);
    }
  }

  async add(raw) {
    const input = this.q(".yt-q");
    const p = YouTube.parse(raw);
    if (!p) return toast("No parece una URL de YouTube");
    input.value = "";
    const k = YouTube.key(p);
    let it = this.cfg.items.find((i) => YouTube.key(i) === k);
    if (!it) {
      it = { ...p, title: "", author: "", added: Date.now() };
      this.cfg.items.unshift(it);
      const meta = await YouTube.oembed(p);
      if (meta) Object.assign(it, meta);
      else toast("No se pudo leer el título (¿privado o no embebible?)");
    } else if (p.t) it.t = p.t;
    this.cfg.current = k;
    this.save();
    this.play(it, true);
  }

  remove(k) {
    const idx = this.cfg.items.findIndex((i) => YouTube.key(i) === k);
    if (idx < 0) return;
    const [gone] = this.cfg.items.splice(idx, 1);
    if (this.cfg.current === k) { this.cfg.current = this.cfg.items[0] ? YouTube.key(this.cfg.items[0]) : null; this.playing = false; }
    this.save();
    this.render();
    toast(`Quitado "${gone.title || gone.v || gone.list}"`, "Deshacer", () => {
      this.cfg.items.splice(idx, 0, gone);
      this.save();
      this.render();
    });
  }

  play(it, autoplay) {
    if (!it) return;
    this.flush();
    this.cfg.current = YouTube.key(it);
    this.playing = !!autoplay;
    this.save();
    this.render();
  }

  openMini() {
    const it = this.current();
    if (!it) return toast("Añade antes un vídeo");
    this.flush();
    const qs = new URLSearchParams({ t: String(Math.floor(it.t || 0)) });
    if (it.v) qs.set("v", it.v);
    if (it.list) qs.set("list", it.list);
    if (it.title) qs.set("title", it.title);
    chrome.windows.create({ url: chrome.runtime.getURL(`player.html?${qs}`), type: "popup", width: 480, height: 300 });
    this.playing = false;
    this.render();
  }

  onPlayerMessage(e) {
    const info = YouTube.readMessage(e, this.q(".yt-stage iframe"));
    const it = this.current();
    if (!info || !it) return;
    if (Number.isFinite(info.currentTime)) it.t = info.currentTime;
    if (info.playerState === 0 && !it.list) it.t = 0;
    const vd = info.videoData;
    if (vd?.video_id && it.list && vd.video_id !== it.v) it.v = vd.video_id;
    if (vd?.title && !it.title) { it.title = vd.title; it.author ||= vd.author || ""; this.dirty = true; this.renderList(); }
    this.dirty = true;
    if (!this.saveTimer) this.saveTimer = setTimeout(() => this.flush(), 15e3);
  }

  flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.dirty) { this.dirty = false; this.save(); }
  }

  destroy() { this.flush(); super.destroy(); }

  load() { if (!this.rendered) { this.rendered = true; this.render(); } }

  render() {
    const it = this.current();
    const stage = this.q(".yt-stage");
    const open = this.q(".yt-open");
    open.hidden = !it;
    if (it) open.href = YouTube.watchUrl(it);
    this.q(".yt-toggle-list").classList.toggle("is-active", !this.cfg.hideList);
    this.root.querySelector(".yt-card").classList.toggle("is-list-hidden", !!this.cfg.hideList);
    stage.hidden = !it;
    stage.classList.toggle("is-playing", !!(it && this.playing));
    if (it) {
      const src = YouTube.embedUrl(it, { autoplay: true });
      const frame = stage.querySelector("iframe");
      if (this.playing && frame?.dataset.key !== YouTube.key(it)) {
        stage.innerHTML = `<iframe data-key="${esc(YouTube.key(it))}" src="${esc(src)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" title="${esc(it.title || "YouTube")}"></iframe>`;
        YouTube.listen(stage.querySelector("iframe"), this.id);
      } else if (!this.playing) {
        const th = YouTube.thumb(it);
        stage.innerHTML = `
          <button class="yt-cover" title="Reproducir">
            ${th ? `<img src="${esc(th)}" alt="" />` : ""}
            <span class="yt-play"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg></span>
            <span class="yt-cover-meta">
              <span class="yt-cover-title">${esc(it.title || it.v || it.list)}</span>
              ${it.t > 5 ? `<span class="yt-cover-t">Seguir en ${ytClock(it.t)}</span>` : ""}
            </span>
          </button>`;
      }
    } else stage.innerHTML = "";
    this.renderList();
  }

  renderList() {
    const body = this.q(".yt-body");
    if (this.results) {
      this.root.querySelector(".yt-card").classList.add("is-searching");
      const saved = new Set(this.cfg.items.map(YouTube.key));
      body.innerHTML = `
        <div class="jira-group-head yt-res-head"><span class="jira-group-name">Resultados · ${esc(this.query)}</span>
          <button class="btn btn-ghost icon-only sm yt-res-close" title="Cerrar resultados (Esc)">${icon("x")}</button></div>` +
        (this.results.length ? this.results.map((r, i) => {
          const th = YouTube.thumb(r);
          return `
            <a class="jira-item yt-item yt-res" href="${esc(YouTube.watchUrl(r))}" data-yt-res="${i}" title="${esc([r.title, r.author, r.views].filter(Boolean).join(" · "))}">
              ${th ? `<img class="yt-thumb" src="${esc(th)}" alt="" loading="lazy" />` : `<span class="yt-thumb">${icon("list")}</span>`}
              ${r.list ? '<span class="jira-type" style="--c: var(--youtube)" title="Lista de reproducción">L</span>' : ""}
              <span class="jira-summary">${esc(r.title)}</span>
              ${r.author ? `<span class="jira-assignee">${esc(r.author)}</span>` : ""}
              ${r.live ? '<span class="pr-badge bad">Directo</span>' : r.len ? `<span class="pr-time">${esc(r.len)}</span>` : ""}
              ${saved.has(YouTube.key(r)) ? "" : `<button class="btn btn-ghost icon-only sm yt-del yt-res-save" title="Guardar en la lista sin reproducir">${icon("plus")}</button>`}
            </a>`;
        }).join("") : '<div class="pop-empty">Sin resultados.</div>');
      return;
    }
    this.root.querySelector(".yt-card").classList.remove("is-searching");
    const items = this.cfg.items;
    this.setCount(items.length > 1 ? items.length : 0, "Vídeos guardados");
    if (!items.length) {
      body.innerHTML = emptyState("play", "Sin vídeos", "Pega arriba la URL de un vídeo o una lista de YouTube.");
      return;
    }
    const cur = this.current();
    body.innerHTML = items.map((i) => {
      const k = YouTube.key(i), th = YouTube.thumb(i);
      return `
        <a class="jira-item yt-item${cur && k === YouTube.key(cur) ? " is-current" : ""}" href="${esc(YouTube.watchUrl(i))}" data-yt="${esc(k)}" title="${esc([i.title, i.author].filter(Boolean).join(" · ") || k)}">
          ${th ? `<img class="yt-thumb" src="${esc(th)}" alt="" loading="lazy" />` : `<span class="yt-thumb">${icon("list")}</span>`}
          ${i.list ? '<span class="jira-type" style="--c: var(--youtube)" title="Lista de reproducción">L</span>' : ""}
          <span class="jira-summary">${esc(i.title || i.v || i.list)}</span>
          ${i.author ? `<span class="jira-assignee">${esc(i.author)}</span>` : ""}
          ${i.t > 5 ? `<span class="pr-time" title="Posición guardada">${ytClock(i.t)}</span>` : ""}
          <button class="btn btn-ghost icon-only sm yt-del" data-yt-del="${esc(k)}" title="Quitar">${icon("x")}</button>
        </a>`;
    }).join("");
  }
}

/* ==========================================================================
   Widget: Lectura (RSS con pestañas)
   ========================================================================== */
const RSS_PRESET = `- 🏃 Running
  - [DC Rainmaker](https://www.dcrainmaker.com/feed)
  - [the5krunner](https://the5krunner.com/feed/)
  - [Steve Magness](https://stevemagness.substack.com/feed)
  - [Alex Hutchinson](https://www.outsideonline.com/byline/alex-hutchinson/feed/)
  - [iRunFar](https://www.irunfar.com/feed)
  - [LetsRun](https://www.letsrun.com/feed/)
  - [Runner's World ES](https://www.runnersworld.com/es/rss/all.xml/)
  - [Desnivel](https://www.desnivel.com/feed/)
- 🤖 IA
  - [Simon Willison](https://simonwillison.net/atom/everything/)
  - [Latent Space](https://www.latent.space/feed)
  - [Import AI](https://importai.substack.com/feed)
  - [Interconnects](https://www.interconnects.ai/feed)
  - [Pragmatic Engineer](https://newsletter.pragmaticengineer.com/feed)
  - [Ben's Bites](https://www.bensbites.com/feed)
  - [Hugging Face](https://huggingface.co/blog/feed.xml)
  - [r/LocalLLaMA](https://www.reddit.com/r/LocalLLaMA/top/.rss?t=day)
- 💻 Tech
  - [Hacker News 200+](https://hnrss.org/frontpage?points=200)
  - [Lobsters](https://lobste.rs/rss)
  - [r/selfhosted](https://www.reddit.com/r/selfhosted/top/.rss?t=day)
  - [selfh.st](https://selfh.st/rss/)
  - [Xataka](https://www.xataka.com/feedburner.xml)
  - [Genbeta](https://www.genbeta.com/feedburner.xml)
  - [The Verge](https://www.theverge.com/rss/index.xml)
  - [Muy Linux](https://www.muylinux.com/feed/)
  - [Raspberry Pi](https://www.raspberrypi.com/news/feed/)
  - [Tailscale](https://tailscale.com/blog/index.xml)
- ✨ Chulas
  - [Kottke](https://feeds.kottke.org/main)
  - [The Kid Should See This](https://thekidshouldseethis.com/feed)
  - [Colossal](https://www.thisiscolossal.com/feed/)
  - [Atlas Obscura](https://www.atlasobscura.com/feeds/latest)
  - [Public Domain Review](https://publicdomainreview.org/rss.xml)
  - [The Pudding](https://pudding.cool/feed/index.xml)
  - [FlowingData](https://flowingdata.com/feed)
  - [Hackaday](https://hackaday.com/blog/feed/)
  - [Microsiervos](https://www.microsiervos.com/index.xml)
  - [Menéame](https://www.meneame.net/rss)
- 🎮 Retro
  - [Time Extension](https://www.timeextension.com/feeds/latest)
  - [RetroRGB](https://www.retrorgb.com/feed)
  - [Retro Dodo](https://retrododo.com/feed/)
  - [Retro Handhelds](https://retrohandhelds.gg/rss/)
  - [r/SBCGaming](https://www.reddit.com/r/SBCGaming/top/.rss?t=day)
  - [r/retroid](https://www.reddit.com/r/retroid/top/.rss?t=week)
`;
const RSS_PRESET_NEWS = `- 📰 España
  - [El País](https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada)
  - [elDiario.es](https://www.eldiario.es/rss/)
  - [El Mundo](https://e00-elmundo.uecdn.es/elmundo/rss/portada.xml)
  - [El Confidencial](https://rss.elconfidencial.com/espana/)
  - [La Vanguardia](https://www.lavanguardia.com/rss/home.xml)
  - [20minutos](https://www.20minutos.es/rss/)
  - [Europa Press](https://www.europapress.es/rss/rss.aspx)
  - [Newtral](https://www.newtral.es/feed/)
  - [Maldita](https://maldita.es/feed/)
- 🌍 Mundo
  - [BBC Mundo](https://feeds.bbci.co.uk/mundo/rss.xml)
  - [El País Internacional](https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/internacional/portada)
  - [Europa Press Internacional](https://www.europapress.es/rss/rss.aspx?ch=00069)
  - [France 24](https://www.france24.com/es/rss)
  - [The Guardian](https://www.theguardian.com/world/rss)
  - [BBC World](https://feeds.bbci.co.uk/news/world/rss.xml)
`;
const RSS_PRESET_V = 2;
/** Marca i.hot (motivo) en lo popular: muchos puntos/votos, muchos más comentarios que lo normal en su
    feed, o la misma noticia en 3+ fuentes de la pestaña. */
function rssHot(list, data) {
  const median = (a) => { const v = [...a].sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : 0; };
  const med = new Map();
  const feedMed = (i, k) => {
    const key = `${i.feed}|${k}`;
    if (!med.has(key)) med.set(key, median((data?.[i.feed]?.items || []).map((x) => x[k] || 0)));
    return med.get(key);
  };
  // Relativo a su feed (1,5× la mediana) y con un mínimo absoluto
  const rules = [["points", 300, 1.5, (n) => `${n} puntos en Hacker News`], ["votes", 150, 1.5, (n) => `${n} meneos`], ["comments", 20, 2, (n, i, m) => `${n} comentarios (lo normal en ${i.src}: ${m})`]];
  for (const i of list) {
    for (const [k, min, f, why] of rules) {
      const n = i[k];
      if (!(n >= min)) continue;
      const m = feedMed(i, k);
      if (n >= f * m) { i.hot = why(n, i, m); break; }
    }
  }
  // Misma noticia en varias fuentes: palabras significativas en común
  const STOP = new Set("para como pero porque desde sobre entre hasta tras ante esta este estos estas that with from this have will what when your after about their into than more".split(" "));
  const words = (t) => new Set(jiraNorm(t).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 4 && !STOP.has(w)));
  const sets = list.map((i) => words(i.title));
  list.forEach((i, a) => {
    if (i.hot || sets[a].size < 3) return;
    const srcs = new Set([i.feed]);
    list.forEach((j, b) => {
      if (a === b || srcs.has(j.feed)) return;
      let common = 0;
      sets[a].forEach((w) => { if (sets[b].has(w)) common++; });
      if (common / Math.min(sets[a].size, sets[b].size) >= 0.5 && common >= 3) srcs.add(j.feed);
    });
    if (srcs.size >= 3) i.hot = `En ${srcs.size} fuentes de esta pestaña`;
  });
}

const RSS_DAYS = 7, RSS_MAX = 40, RSS_PER_FEED = 8;

class RssWidget extends Widget {
  template() {
    return `
      <section class="card rss-card" style="--tone: var(--rss)">
        ${this.head({ title: this.cfg.title || "Lectura", iconName: "rss", extra: `
          <button class="btn btn-ghost icon-only sm rss-later-btn" data-popover="${this.id}-later" aria-haspopup="true" aria-expanded="false" title="Lista de «Leer luego»">${icon("check-circle")}</button>
          <div class="popover popover-end rss-later-pop" id="${this.id}-later" hidden></div>
          <button class="btn btn-ghost icon-only sm rss-auto-tr" aria-pressed="false">${icon("languages")}</button>
          <button class="btn btn-ghost icon-only sm rss-refresh" title="Actualizar">${icon("refresh")}</button>
          <button class="btn btn-ghost icon-only sm rss-edit" title="Editar pestañas y fuentes">${icon("pencil")}</button>` })}
        <div class="segmented rss-tabs"></div>
        <div class="jira-search rss-search">
          ${icon("search")}
          <input class="jira-q rss-q" type="search" placeholder="Filtrar titulares…" autocomplete="off" spellcheck="false" />
        </div>
        <div class="card-body rss-body"></div>
      </section>`;
  }

  tabs() { return this.cfg.tabs || []; }
  activeTab() { return this.tabs().find((t) => t.t === this.cfg.active) || this.tabs()[0] || null; }

  mount() {
    if (!this.cfg.tabs) { this.cfg.tabs = parseLinksMd(RSS_PRESET + RSS_PRESET_NEWS); this.cfg.presetV = RSS_PRESET_V; this.save(); }
    // Tarjetas creadas antes: se añaden las pestañas nuevas del preset que no tengan (sin tocar las suyas)
    if ((this.cfg.presetV || 1) < RSS_PRESET_V) {
      const have = new Set(this.cfg.tabs.map((t) => t.t));
      this.cfg.tabs.push(...parseLinksMd(RSS_PRESET_NEWS).filter((t) => !have.has(t.t)));
      this.cfg.presetV = RSS_PRESET_V;
      this.save();
    }
    this.cfg.seen ||= {};
    this.term = "";
    this.open = null;
    this.sessionSeen = {};
    const input = this.q(".rss-q");
    this.on(input, "input", () => { this.term = input.value.trim(); this.render(); });
    this.on(input, "keydown", (e) => { if (e.key === "Escape") { input.value = ""; this.term = ""; this.render(); } });
    this.on(this.q(".rss-tabs"), "click", (e) => {
      const b = e.target.closest("[data-rss-tab]");
      if (b) this.switchTab(b.dataset.rssTab);
    });
    this.on(this.q(".rss-refresh"), "click", () => this.load(true));
    this.renderAutoTr();
    this.on(this.q(".rss-auto-tr"), "click", () => {
      this.cfg.autoTr = !this.cfg.autoTr;
      this.save();
      this.renderAutoTr();
      toast(this.cfg.autoTr ? "Traducción automática activada: al abrir un titular se traduce solo." : "Traducción automática desactivada.");
      if (this.cfg.autoTr && this.open) this.autoTranslate(this.itemByKey(this.open));
    });
    this.pruneHidden();
    this.mountTabDrag();
    this.on(this.q(".rss-edit"), "click", () => (this.editing ? this.finishEdit(false) : this.startEdit()));
    this.on(this.q(".rss-later-btn"), "click", () => this.renderLaterPop());
    this.on(this.q(".rss-later-pop"), "click", (e) => {
      const b = e.target.closest("[data-later]");
      if (!b) return;
      this.cfg.later = b.dataset.later;
      this.save();
      closePopovers();
      toast(`«Leer luego» irá a ${b.dataset.laterName}`);
    });
    this.on(this.q(".rss-body"), "click", (e) => {
      if (e.target.closest(".rss-save")) return this.finishEdit(true);
      if (e.target.closest(".rss-cancel")) return this.finishEdit(false);
      const later = e.target.closest("[data-rss-later]");
      if (later) { e.preventDefault(); e.stopPropagation(); return this.readLater(this.itemByKey(later.dataset.rssLater), later); }
      const ext = e.target.closest("[data-rss-ext]");
      if (ext) { e.preventDefault(); e.stopPropagation(); return window.open(ext.dataset.rssExt, "_blank", "noopener"); }
      const hide = e.target.closest("[data-rss-hide]");
      if (hide) { e.preventDefault(); e.stopPropagation(); return this.hideItem(hide.dataset.rssHide); }
      if (e.target.closest("[data-rss-open]")) return; // enlace normal
      const tr = e.target.closest("[data-rss-tr]");
      if (tr) { e.preventDefault(); return this.translate(this.itemByKey(tr.dataset.rssTr)); }
      const row = e.target.closest("[data-rss]");
      if (row && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
        e.preventDefault();
        this.open = this.open === row.dataset.rss ? null : row.dataset.rss;
        this.render();
        if (this.open && this.cfg.autoTr) this.autoTranslate(this.itemByKey(this.open));
      }
    });
  }

  allUrls() { return this.tabs().flatMap((t) => t.children.filter((f) => f.href).map((f) => f.href)); }

  async load(force = false) {
    if (this.editing) return;
    const body = this.q(".rss-body");
    if (!this.tabs().length) { this.renderTabs(); return this.render(); }
    if (!this.data) { this.renderTabs(); body.innerHTML = skeletonRows(6, false); }
    this.q(".rss-refresh").classList.add("is-spinning");
    // Primero la pestaña activa, luego el resto (contadores)
    const act = this.activeTab();
    const first = act ? act.children.map((f) => f.href) : [];
    await Rss.loadIcons();
    this.data = { ...(this.data || {}), ...(await Rss.feeds(first, { force })) };
    this.markSession();
    this.renderTabs();
    this.render();
    this.data = { ...this.data, ...(await Rss.feeds(this.allUrls(), { force })) };
    this.q(".rss-refresh").classList.remove("is-spinning");
    this.renderTabs();
    this.render();
  }

  tick(n) { if (n % 10 === 0) this.load(); }

  /** Al abrir una pestaña: lo nuevo se calcula con la visita anterior y se marca como visto ya. */
  markSession() {
    const tab = this.activeTab();
    if (!tab) return;
    if (!(tab.t in this.sessionSeen)) {
      this.sessionSeen[tab.t] = this.cfg.seen[tab.t] || 0;
      this.cfg.seen[tab.t] = Date.now();
      this.save();
    }
  }

  switchTab(t) {
    if (t === this.cfg.active) return;
    this.cfg.active = t;
    this.open = null;
    this.save();
    this.markSession();
    this.renderTabs();
    this.render();
    this.q(".rss-body").scrollTop = 0;
  }

  items(tab) {
    const cut = Date.now() - RSS_DAYS * 86400e3;
    const out = [];
    for (const f of tab.children.filter((x) => x.href)) {
      const d = this.data?.[f.href];
      if (!d) continue;
      d.items.filter((i) => !i.ts || i.ts > cut).slice(0, RSS_PER_FEED)
        .forEach((i) => out.push({ ...i, src: f.t, feed: f.href, site: d.site }));
    }
    const seen = new Set();
    const hidden = this.cfg.hidden || {};
    const list = out.sort((a, b) => b.ts - a.ts).filter((i) => !hidden[i.link] && !seen.has(i.link) && seen.add(i.link)).slice(0, RSS_MAX);
    rssHot(list, this.data);
    return list;
  }

  isNew(tab, i) {
    const since = tab.t in this.sessionSeen ? this.sessionSeen[tab.t] : this.cfg.seen[tab.t] || 0;
    return since > 0 && i.ts > since;
  }

  itemKey(i) { return i.link; }
  itemByKey(k) { const t = this.activeTab(); return t && this.items(t).find((i) => this.itemKey(i) === k); }

  renderTabs() {
    const el = this.q(".rss-tabs");
    const act = this.activeTab();
    el.hidden = this.editing || this.tabs().length < 2;
    el.innerHTML = this.tabs().map((t) => {
      const n = t === act ? 0 : this.items(t).filter((i) => this.isNew(t, i)).length;
      return `<button class="${t === act ? "is-active" : ""}" data-rss-tab="${esc(t.t)}" draggable="true" title="Arrastra para reordenar">${esc(t.t)}${n ? ` <span class="seg-count">${n}</span>` : ""}</button>`;
    }).join("");
  }

  render() {
    if (this.editing) return;
    const body = this.q(".rss-body");
    const tab = this.activeTab();
    this.q(".rss-search").hidden = !tab;
    if (!tab) {
      this.setCount(0);
      body.innerHTML = emptyState("rss", "Sin fuentes", "Añade pestañas y feeds en Markdown.", `<button class="btn btn-primary sm rss-edit-start">Editar fuentes</button>`);
      body.querySelector(".rss-edit-start").onclick = () => this.startEdit();
      return;
    }
    let list = this.items(tab);
    const nt = jiraNorm(this.term);
    if (nt) list = list.filter((i) => jiraNorm(`${i.title} ${i.src} ${i.text}`).includes(nt));
    const fresh = list.filter((i) => this.isNew(tab, i)).length;
    this.setCount(fresh, "Nuevos desde tu última visita");
    const errors = tab.children.filter((f) => this.data?.[f.href]?.error);
    const errHtml = errors.length ? `<div class="rss-errors" title="${esc(errors.map((f) => `${f.t}: ${this.data[f.href].error}`).join("\n"))}">${icon("alert")} ${errors.length} fuente${errors.length > 1 ? "s" : ""} sin responder: ${esc(errors.map((f) => f.t).join(", "))}</div>` : "";
    if (!list.length) {
      body.innerHTML = errHtml + (this.data ? emptyState("rss", nt ? "Nada coincide" : "Sin novedades", nt ? "Prueba con otro texto." : `Nada publicado en los últimos ${RSS_DAYS} días.`) : skeletonRows(6, false));
      return;
    }
    const missing = [];
    const fav = (i) => {
      const site = i.srcSite || i.site || i.feed || i.link;
      const d = Rss.iconFor(site);
      if (d) return `<img class="rss-fav" src="${esc(d)}" alt="" />`;
      if (d === undefined) missing.push(site);
      let host = "";
      try { host = new URL(site).hostname.replace(/^www\./, ""); } catch (_) {}
      return `<span class="rss-fav rss-fav-letter" style="--h:${hueFor(host || i.src)}">${esc((host || i.src || "?")[0].toUpperCase())}</span>`;
    };
    body.innerHTML = errHtml + list.map((i) => {
      const k = this.itemKey(i);
      const open = this.open === k;
      return `
        <a class="jira-item rss-item${this.isNew(tab, i) ? " is-new" : ""}${open ? " is-open" : ""}" href="${esc(i.link)}" target="_blank" rel="noopener" data-rss="${esc(k)}" title="${esc(`${i.title}\n${i.src}`)}">
          ${fav(i)}
          ${i.hot ? `<span class="rss-hot" title="${esc(i.hot)}">🔥</span>` : ""}
          <span class="jira-summary">${esc(i.title)}</span>
          <span class="jira-assignee">${esc(i.src)}</span>
          <span class="pr-time">${i.ts ? relTime(i.ts) : ""}</span>
          <span class="rss-acts">
            <button class="btn btn-ghost icon-only sm" data-rss-ext="${esc(i.link)}" title="Abrir en pestaña nueva">${icon("arrow-up-right")}</button>
            <button class="btn btn-ghost icon-only sm" data-rss-later="${esc(k)}" title="Leer luego (Google Tasks)">${icon("check-circle")}</button>
            <button class="btn btn-ghost icon-only sm rss-hide" data-rss-hide="${esc(k)}" title="Quitar de la lista">${icon("x")}</button>
          </span>
        </a>
        ${open ? this.previewHtml(i) : ""}`;
    }).join("");
    if (missing.length) Rss.fetchIcons(missing).then((found) => { if (found && !this.editing) this.render(); });
  }

  renderAutoTr() {
    const b = this.q(".rss-auto-tr");
    const on = !!this.cfg.autoTr;
    b.classList.toggle("is-on", on);
    b.setAttribute("aria-pressed", String(on));
    b.title = on ? "Traducción automática activada (clic para desactivar)" : "Traducir automáticamente al abrir un titular";
  }

  /* ---------- Quitar de la lista ---------- */
  hideItem(link) {
    this.cfg.hidden ||= {};
    this.cfg.hidden[link] = Date.now();
    if (this.open === link) this.open = null;
    this.save();
    this.render();
    this.renderTabs();
    toast("Quitado de la lista", "Deshacer", () => {
      delete this.cfg.hidden[link];
      this.save();
      this.render();
      this.renderTabs();
    });
  }

  /** Olvida los quitados que ya no pueden salir (más viejos que la ventana de días). */
  pruneHidden() {
    const h = this.cfg.hidden;
    if (!h) return;
    const cut = Date.now() - (RSS_DAYS + 2) * 86400e3;
    let n = 0;
    for (const [k, t] of Object.entries(h)) if (t < cut) { delete h[k]; n++; }
    if (n) this.save();
  }

  /* ---------- Reordenar pestañas arrastrando ---------- */
  mountTabDrag() {
    const el = this.q(".rss-tabs");
    let from = null;
    const clear = () => el.querySelectorAll(".is-drop-before, .is-drop-after").forEach((b) => b.classList.remove("is-drop-before", "is-drop-after"));
    this.on(el, "dragstart", (e) => {
      const b = e.target.closest("[data-rss-tab]");
      if (!b) return;
      from = b.dataset.rssTab;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", from);
      b.classList.add("is-dragging");
      e.stopPropagation();
    });
    this.on(el, "dragover", (e) => {
      const b = e.target.closest("[data-rss-tab]");
      if (from == null || !b) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      clear();
      if (b.dataset.rssTab === from) return;
      const r = b.getBoundingClientRect();
      b.classList.add(e.clientX < r.left + r.width / 2 ? "is-drop-before" : "is-drop-after");
    });
    this.on(el, "dragleave", (e) => { if (!el.contains(e.relatedTarget)) clear(); });
    this.on(el, "drop", (e) => {
      const b = e.target.closest("[data-rss-tab]");
      if (from == null || !b) return;
      e.preventDefault();
      const after = b.classList.contains("is-drop-after");
      const to = b.dataset.rssTab;
      clear();
      if (to === from) return;
      const tabs = this.tabs();
      const moving = tabs.find((t) => t.t === from);
      const rest = tabs.filter((t) => t !== moving);
      const idx = rest.findIndex((t) => t.t === to) + (after ? 1 : 0);
      rest.splice(idx, 0, moving);
      this.cfg.tabs = rest;
      this.save();
      this.renderTabs();
    });
    this.on(el, "dragend", () => { from = null; clear(); el.querySelectorAll(".is-dragging").forEach((b) => b.classList.remove("is-dragging")); });
  }

  /* ---------- Vista previa + traducción ---------- */
  previewHtml(i) {
    const k = this.itemKey(i);
    const tr = (this.trs ||= new Map()).get(k);
    const show = tr?.on && tr.text != null;
    const btn = !tr || !tr.on ? `${icon("languages")}Traducir` : tr.busy ? `${icon("languages")}Traduciendo…` : `${icon("languages")}Ver original`;
    return `<div class="mail-preview rss-preview${show ? " is-translated" : ""}">${show ? `<b>${esc(tr.title)}</b>\n${esc(tr.text)}` : esc(i.text || "Sin resumen en el feed.")}${tr?.error ? `\n<span class="rss-tr-err">${esc(tr.error)}</span>` : ""}
<span class="rss-preview-acts"><a class="btn btn-primary sm rss-preview-open" data-rss-open href="${esc(i.link)}" target="_blank" rel="noopener">${icon("arrow-up-right")}Abrir</a><button class="btn sm rss-tr-btn" data-rss-tr="${esc(k)}"${tr?.busy ? " disabled" : ""}>${btn}</button><a class="btn btn-ghost sm" data-rss-open href="https://translate.google.com/translate?sl=auto&tl=es&u=${encodeURIComponent(i.link)}" target="_blank" rel="noopener" title="Abrir el artículo entero traducido por Google Translate">${icon("arrow-up-right")}Abrir traducido</a></span></div>`;
  }

  /** Traduce título y resumen al español con la API de traducción integrada de Chrome (en el dispositivo). */
  /** Traducción automática al abrir: solo si aún no se intentó (no alterna). */
  autoTranslate(i) {
    if (!i) return;
    const cur = (this.trs ||= new Map()).get(this.itemKey(i));
    if (cur) { if (cur.text != null && !cur.on) { cur.on = true; this.render(); } return; }
    this.translate(i, true);
  }

  async translate(i, auto = false) {
    if (!i) return;
    const k = this.itemKey(i);
    this.trs ||= new Map();
    const cur = this.trs.get(k);
    if (cur?.text != null) { cur.on = !cur.on; return this.render(); }
    if (!("Translator" in self)) {
      this.trs.set(k, { on: false, error: "Este Chrome no trae traductor integrado: usa «Abrir traducido»." });
      return this.render();
    }
    this.trs.set(k, { on: true, busy: true });
    this.render();
    try {
      let source = "en";
      if ("LanguageDetector" in self) {
        try {
          const det = await LanguageDetector.create();
          source = (await det.detect(`${i.title}. ${i.text}`))[0]?.detectedLanguage || "en";
        } catch (_) { /* inglés por defecto */ }
      }
      if (source === "es") { this.trs.set(k, { on: false, error: auto ? "" : "Ya está en español." }); return this.render(); }
      const avail = await Translator.availability({ sourceLanguage: source, targetLanguage: "es" });
      if (avail === "unavailable") throw new Error(`No hay traducción ${source}→es en este Chrome.`);
      if (avail !== "available" && !auto) toast("Descargando el modelo de traducción (solo la primera vez)…");
      const t = await Translator.create({ sourceLanguage: source, targetLanguage: "es" });
      const [title, text] = await Promise.all([t.translate(i.title), i.text ? t.translate(i.text) : ""]);
      this.trs.set(k, { on: true, title, text });
    } catch (e) {
      const gesture = /gesture/i.test(e?.message || "");
      this.trs.set(k, { on: false, error: gesture ? "Hay que descargar el modelo de traducción: pulsa «Traducir» una vez." : e?.message || "No se pudo traducir." });
    }
    this.render();
  }

  /* ---------- Leer luego ---------- */
  async renderLaterPop() {
    const pop = this.q(".rss-later-pop");
    pop.innerHTML = '<div class="pop-empty">Cargando listas…</div>';
    const lists = await Data.allTaskLists();
    pop.innerHTML = `<div class="pop-label">«Leer luego» en</div>` + (lists.map((l) => {
      const acc = accountById(l.accId);
      return `<button class="pop-item${l.key === this.cfg.later ? " is-selected" : ""}" data-later="${esc(l.key)}" data-later-name="${esc(l.title)}">
        ${icon(l.key === this.cfg.later ? "check" : "check-circle")}<span class="pop-item-text">${esc(l.title)}</span><span class="pop-item-sub">${esc(acc?.email || "")}</span></button>`;
    }).join("") || '<div class="pop-empty">Sin listas de Tasks (conecta una cuenta de Google)</div>');
    placePopover(pop, this.q(".rss-later-btn"));
  }

  async readLater(i, btn) {
    if (!i) return;
    const lists = await Data.allTaskLists();
    const list = lists.find((l) => l.key === this.cfg.later);
    if (!list) {
      toast("Elige primero la lista de «Leer luego»");
      const pop = this.q(".rss-later-pop");
      closePopovers(pop);
      pop.hidden = false;
      return this.renderLaterPop();
    }
    btn.disabled = true;
    try {
      await Data.taskApi(list, null, "POST", { title: i.title, notes: `${i.link}\n${i.src}` });
      invalidate(`tasks|${list.key}`);
      btn.classList.add("is-done");
      btn.innerHTML = icon("check");
      toast(`Guardado en ${list.title}`);
    } catch (e) {
      btn.disabled = false;
      showError(`No se pudo crear la tarea (${accountById(list.accId)?.email || ""}).`);
    }
  }

  /* ---------- Edición (Markdown: pestañas = grupos, fuentes = enlaces) ---------- */
  startEdit() {
    this.editing = true;
    this.renderTabs();
    this.q(".rss-search").hidden = true;
    this.q(".rss-edit").classList.add("is-active");
    this.q(".rss-body").innerHTML = `
      <div class="links-editor">
        <input class="links-title rss-title" type="text" maxlength="40" placeholder="Título de la tarjeta" value="${esc(this.cfg.title || "Lectura")}" />
        <textarea class="links-md rss-md" spellcheck="false" placeholder="- 🏃 Running\n  - [DC Rainmaker](https://www.dcrainmaker.com/feed)\n  - https://www.irunfar.com">${esc(linksToMd(this.tabs()))}</textarea>
        <div class="links-hint">Cada elemento de primer nivel es una pestaña; dentro, sus fuentes. Vale la URL del feed o la de la web: el RSS se busca al guardar. <button class="rss-reset" type="button">Restaurar las fuentes iniciales</button></div>
        <div class="links-actions">
          <button class="btn sm rss-cancel">Cancelar</button>
          <button class="btn btn-primary sm rss-save">Guardar</button>
        </div>
      </div>`;
    this.q(".rss-reset").onclick = () => { this.q(".rss-md").value = RSS_PRESET + RSS_PRESET_NEWS; };
    this.q(".rss-md").focus();
  }

  async finishEdit(save) {
    if (save) {
      const md = this.q(".rss-md").value;
      // Fuentes sin enlace markdown: "- https://web" -> se trata como enlace con título pendiente
      const norm = md.replace(/^(\s*[-*+]\s+)(https?:\/\/\S+)\s*$/gm, (_, p, u) => `${p}[?](${u})`);
      const tabs = parseLinksMd(norm).map((t) => ({ ...t, children: t.href ? [] : t.children.flatMap((c) => (c.href ? [c] : c.children.filter((x) => x.href))) }))
        .filter((t) => !t.href && t.children.length);
      const saveBtn = this.q(".rss-save");
      saveBtn.disabled = true;
      saveBtn.textContent = "Buscando feeds…";
      const failed = [];
      await Promise.all(tabs.flatMap((t) => t.children).map(async (f) => {
        const known = this.allUrls().includes(f.href);
        if (known && f.t !== "?") return;
        try {
          const d = await Rss.discover(f.href);
          f.href = d.url;
          if (f.t === "?" || !f.t) f.t = d.title || new URL(d.url).hostname;
        } catch (_) {
          failed.push(f.href);
          if (f.t === "?") f.t = new URL(f.href).hostname;
        }
      }));
      this.cfg.tabs = tabs;
      this.cfg.title = this.q(".rss-title").value.trim() || "Lectura";
      this.q(".card-title").textContent = this.cfg.title;
      if (!tabs.find((t) => t.t === this.cfg.active)) this.cfg.active = tabs[0]?.t;
      this.save();
      if (failed.length) toast(`No encontré RSS en: ${failed.map((u) => new URL(u).hostname).join(", ")}`);
    }
    this.editing = false;
    this.q(".rss-edit").classList.remove("is-active");
    this.q(".rss-search").hidden = false;
    this.renderTabs();
    this.load();
  }
}

/* ==========================================================================
   Registro de tipos
   ========================================================================== */
/* ==========================================================================
   Widget: Garmin (Personal API: Body Battery, sueño, HRV, pasos, actividades)
   ========================================================================== */
Object.assign(Data, {
  garmin() {
    return cached("gm|all", 10 * 60e3, async () => {
      const today = new Date();
      const from = new Date(today); from.setDate(from.getDate() - 6);
      const from30 = new Date(today); from30.setDate(from30.getDate() - 45);
      const soft = (p, def) => p.catch((e) => { if (e?.code === "unauthorized" || e?.code === "not_configured") throw e; return def; });
      const [daily, sleep, bb, hrv, steps, vo2, fitAge, acts] = await Promise.all([
        Garmin.dailySummaries(from, today),
        soft(Garmin.sleepSummaries(from, today), []),
        soft(Garmin.bodyBattery(from, today), []),
        soft(Garmin.hrv(from, today), []),
        soft(Garmin.steps(from, today), []),
        soft(Garmin.vo2max(from30, today), []),
        soft(Garmin.fitnessAge(today), null),
        soft(Garmin.activities(12), [])
      ]);
      return { daily, sleep, bb, hrv, steps, vo2, fitAge, acts, at: Date.now() };
    });
  }
});

const GM_SPORT = {
  running: "🏃", trail_running: "🏃", treadmill_running: "🏃", track_running: "🏃", indoor_running: "🏃",
  cycling: "🚴", road_biking: "🚴", mountain_biking: "🚵", indoor_cycling: "🚴", gravel_cycling: "🚴", virtual_ride: "🚴",
  walking: "🚶", hiking: "🥾", lap_swimming: "🏊", open_water_swimming: "🏊", swimming: "🏊",
  strength_training: "🏋️", fitness_equipment: "🏋️", yoga: "🧘", pilates: "🧘", mobility: "🤸", breathwork: "🫁",
  elliptical: "🏃", stair_climbing: "🪜", rowing: "🚣", indoor_rowing: "🚣", tennis: "🎾", padel: "🎾", soccer: "⚽"
};
const GM_TE = { RECOVERY: "Recuperación", BASE: "Base", TEMPO: "Tempo", THRESHOLD: "Umbral", VO2MAX: "VO2 máx", ANAEROBIC_CAPACITY: "Anaeróbico", SPRINT: "Sprint", LACTATE_THRESHOLD: "Umbral" };
const GM_HRV = { BALANCED: ["Equilibrada", "ok"], UNBALANCED: ["Desequilibrada", "warn"], LOW: ["Baja", "bad"], POOR: ["Mala", "bad"] };
const GM_Q = { EXCELLENT: "Excelente", GOOD: "Buena", FAIR: "Regular", POOR: "Mala" };
const GM_STRESS = { calm: "tranquilo", balanced: "equilibrado", stressful: "estresado", very_stressful: "muy estresado" };

const gmDur = (s) => {
  if (!Number.isFinite(s)) return "–";
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, "0")}` : `${m} min`;
};
const gmKm = (m) => (m >= 100 ? `${(m / 1000).toFixed(m >= 10000 ? 1 : 2).replace(".", ",")} km` : "");
const gmNum = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString("es-ES") : "–");
const gmLocalTime = (ms) => { const d = new Date(ms); return fmtHM(d.getUTCHours(), d.getUTCMinutes()); };

/** Anillo SVG 0..1 con texto central. */
function gmRing(frac, lvl, center) {
  const r = 22, c = 2 * Math.PI * r, f = Math.max(0, Math.min(1, frac || 0));
  return `<svg class="gm-ring ${lvl || ""}" viewBox="0 0 56 56" aria-hidden="true">
      <circle class="gm-ring-bg" cx="28" cy="28" r="${r}" />
      <circle class="gm-ring-fg" cx="28" cy="28" r="${r}" stroke-dasharray="${(f * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 28 28)" />
      <text x="28" y="29.5" text-anchor="middle" dominant-baseline="middle">${center}</text>
    </svg>`;
}

/** Barras de 7 días (valores null = hueco). */
function gmBars(vals, lvlFn, max) {
  const m = max || Math.max(1, ...vals.filter(Number.isFinite));
  return `<span class="gm-bars">${vals.map((v) => `<i class="${Number.isFinite(v) ? lvlFn(v) : "none"}" style="--v:${Number.isFinite(v) ? Math.max(0.06, v / m) : 0.06}" title="${Number.isFinite(v) ? gmNum(v) : "sin datos"}"></i>`).join("")}</span>`;
}

class GarminWidget extends Widget {
  template() {
    return `
      <section class="card gm-card" style="--tone: var(--garmin)">
        ${this.head({ title: "Garmin", iconName: "heart-pulse", extra: `
          <button class="btn btn-ghost icon-only sm gm-refresh" title="Actualizar">${icon("refresh")}</button>
          <a class="btn btn-ghost icon-only sm" href="https://connect.garmin.com/modern/" target="_blank" rel="noopener" title="Abrir Garmin Connect">${icon("arrow-up-right")}</a>` })}
        <div class="card-body gm-body"></div>
      </section>`;
  }

  mount() {
    this.cfg.tab ||= "hoy";
    this.on(this.q(".gm-refresh"), "click", () => { invalidate("gm|"); this.load(true); });
    this.on(this.q(".gm-body"), "click", (e) => {
      const t = e.target.closest("[data-gm-tab]");
      if (t) { this.cfg.tab = t.dataset.gmTab; this.save(); this.render(); }
    });
    const onStore = (changes, area) => {
      if (area !== "local" || !changes[Garmin.KEY]) return;
      invalidate("gm|");
      this.loaded = false;
      this.load();
    };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
  }

  async load(force) {
    const body = this.q(".gm-body");
    const cfg = await Garmin.config();
    if (!Garmin.configured(cfg)) {
      body.innerHTML = emptyState("heart-pulse", "Garmin sin configurar", "Pega tu clave de la Personal API de Garmin Connect.",
        `<a class="btn btn-primary sm" href="options.html#garmin" target="_blank">Configurar</a>`);
      return;
    }
    if (!this.loaded) body.innerHTML = skeletonRows(4, false);
    const btn = this.q(".gm-refresh");
    if (force) btn.classList.add("is-spinning");
    try {
      this.data = await Data.garmin();
      this.loaded = true;
      this.render();
    } catch (e) {
      const msg = e?.code === "unauthorized" ? "La clave no es válida o ha caducado. Genera otra en Garmin Connect."
        : e?.code === "no_permission" ? "Falta el permiso para Garmin: recarga la extensión en chrome://extensions."
        : e?.code === "network" ? "No se pudo conectar con Garmin."
        : e?.message || "Error al cargar Garmin.";
      body.innerHTML = emptyState("alert", "No se pudo cargar Garmin", msg,
        `<a class="btn sm" href="options.html#garmin" target="_blank">Revisar clave</a>`);
    } finally { btn.classList.remove("is-spinning"); }
  }

  tick() { this.load(); }

  /** Normaliza los 7 días en un array por fecha. */
  days() {
    const { daily, sleep, bb, hrv, steps } = this.data;
    const by = (arr, k = "calendarDate") => Object.fromEntries((arr || []).map((x) => [x[k], x]));
    const D = by(daily), S = by(sleep), B = by(bb, "date"), H = by(hrv), P = by(steps);
    const out = [];
    for (let i = 6; i >= 0; i--) {
      const dt = new Date(); dt.setDate(dt.getDate() - i);
      const k = ymd(dt);
      out.push({ k, dt, d: D[k], s: S[k], b: B[k], h: H[k], p: P[k] });
    }
    return out;
  }

  render() {
    if (!this.data) return;
    const tab = this.cfg.tab;
    const tabs = [["hoy", "Hoy"], ["semana", "Semana"], ["act", "Actividades"]];
    const seg = `<div class="segmented gm-tabs" role="tablist">${tabs.map(([k, l]) => `<button class="${k === tab ? "is-active" : ""}" data-gm-tab="${k}">${l}</button>`).join("")}</div>`;
    const html = tab === "semana" ? this.weekHtml() : tab === "act" ? this.actsHtml() : this.todayHtml();
    this.q(".gm-body").innerHTML = seg + html;
  }

  todayHtml() {
    const days = this.days();
    const t = days[6];
    const d = t.d || {};
    const bbD = d.bodyBattery || {};
    const bbVals = (t.b?.bodyBatteryValuesArray || []).map((v) => v[1]).filter(Number.isFinite);
    const bbNow = bbD.latestValue ?? bbVals.at(-1);
    const bbLvl = bbNow == null ? "" : bbNow >= 60 ? "ok" : bbNow >= 30 ? "warn" : "bad";

    const s = t.s;
    const sc = s?.sleepScores?.overall;
    const scLvl = sc?.value == null ? "" : sc.value >= 80 ? "ok" : sc.value >= 60 ? "warn" : "bad";
    const phases = s ? [["deep", s.deepSleepSeconds, "Profundo"], ["light", s.lightSleepSeconds, "Ligero"], ["rem", s.remSleepSeconds, "REM"], ["awake", s.awakeSleepSeconds, "Despierto"]] : [];
    const phTot = phases.reduce((a, p) => a + (p[1] || 0), 0) || 1;
    const need = s?.sleepNeed?.actual;

    const h = t.h;
    const [hrvTxt, hrvLvl] = GM_HRV[h?.status] || ["–", ""];
    const bl = h?.baseline;
    const hrvBand = bl ? (() => {
      const lo = Math.min(bl.lowUpper, h.lastNightAvg) - 8, hi = Math.max(bl.balancedUpper, h.lastNightAvg) + 8, span = hi - lo;
      const x = (v) => `${(((v - lo) / span) * 100).toFixed(1)}%`;
      return `<span class="gm-band" title="Rango normal ${bl.balancedLow}–${bl.balancedUpper} ms"><i class="gm-band-ok" style="left:${x(bl.balancedLow)};right:calc(100% - ${x(bl.balancedUpper)})"></i><b style="left:${x(h.lastNightAvg)}"></b></span>`;
    })() : "";

    const st = t.p || {};
    const stepsNow = st.totalSteps;
    const stepGoal = st.stepGoal || 10000;
    const stLvl = stepsNow == null ? "" : stepsNow >= stepGoal ? "ok" : stepsNow >= stepGoal * 0.6 ? "warn" : "bad";

    const tile = (cls, ring, label, sub, extra = "", title = "") => `
      <div class="gm-tile ${cls}" title="${esc(title)}">
        ${ring}
        <div class="gm-tile-txt"><span class="gm-label">${label}</span><span class="gm-sub">${sub}</span>${extra}</div>
      </div>`;

    const tiles = [
      tile("gm-bb", gmRing((bbNow || 0) / 100, bbLvl, bbNow ?? "–"), "Body Battery",
        bbD.maxValue != null ? `máx ${bbD.maxValue} · mín ${bbD.minValue}` : "sin datos",
        sparkSvg(bbVals.slice(-60), "gm-spark"),
        bbD.chargedValue != null ? `Cargado +${bbD.chargedValue} · Gastado −${bbD.drainedValue}` : ""),
      tile("gm-sleep", gmRing((sc?.value || 0) / 100, scLvl, sc?.value ?? "–"), "Sueño",
        s ? `${gmDur(s.sleepTimeSeconds)}${sc?.qualifierKey ? ` · ${GM_Q[sc.qualifierKey] || ""}` : ""}` : "sin datos",
        s ? `<span class="gm-phases">${phases.map(([k, v]) => `<i class="ph-${k}" style="flex:${(v || 0) / phTot}"></i>`).join("")}</span>` : "",
        s ? `${gmLocalTime(s.sleepStartTimestampLocal)} → ${gmLocalTime(s.sleepEndTimestampLocal)}\n${phases.map(([, v, l]) => `${l}: ${gmDur(v)}`).join("\n")}${need ? `\nNecesitabas ${gmDur(need * 60)}` : ""}` : ""),
      tile("gm-hrv", gmRing(h ? Math.min(1, h.lastNightAvg / ((bl?.balancedUpper || 80) * 1.15)) : 0, hrvLvl, h?.lastNightAvg ?? "–"), "VFC (HRV)",
        h ? `${hrvTxt} · media 7d ${h.weeklyAvg} ms` : "sin datos", hrvBand,
        h ? `Anoche ${h.lastNightAvg} ms (pico 5 min ${h.lastNight5MinHigh})` : ""),
      tile("gm-steps", gmRing((stepsNow || 0) / stepGoal, stLvl, stepsNow == null ? "–" : stepsNow >= 1000 ? `${(stepsNow / 1000).toFixed(1).replace(".", ",")}k` : stepsNow), "Pasos",
        `objetivo ${gmNum(stepGoal)}${st.totalDistance ? ` · ${gmKm(st.totalDistance)}` : ""}`)
    ].join("");

    // Minutos de intensidad de la semana (lunes → hoy)
    const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const imDays = days.filter((x) => x.d?.intensityMinutes);
    const imAny = imDays.some((x) => x.d.intensityMinutes.moderate || x.d.intensityMinutes.vigorous);
    const im = imDays.filter((x) => x.dt >= monday)
      .reduce((a, x) => a + (x.d.intensityMinutes.moderate || 0) + 2 * (x.d.intensityMinutes.vigorous || 0), 0);
    const imGoal = d.intensityMinutes?.goal || 150;

    const vo2 = [...(this.data.vo2 || [])].reverse().find((v) => v.generic?.vo2MaxPreciseValue)?.generic;
    const fa = this.data.fitAge;
    const chip = (label, val, sub = "", lvl = "", title = "") => `<span class="gm-chip ${lvl}" title="${esc(title)}"><span>${label}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ""}</span>`;
    const chips = [
      d.heartRate?.restingValue != null && chip("FC reposo", d.heartRate.restingValue, "lpm", "", `Mín ${d.heartRate.minValue} · máx ${d.heartRate.maxValue}`),
      d.stress?.avgLevel != null && chip("Estrés", d.stress.avgLevel, GM_STRESS[d.stress.qualifier] || "", d.stress.avgLevel > 50 ? "bad" : d.stress.avgLevel > 25 ? "warn" : "ok"),
      imAny && chip("Intensidad", `${im}/${imGoal}`, "min sem.", im >= imGoal ? "ok" : "", "Minutos moderados + 2× vigorosos desde el lunes"),
      vo2 && chip("VO2 máx", String(vo2.vo2MaxPreciseValue).replace(".", ","), "", "", `${vo2.sport === "RUNNING" ? "Carrera" : vo2.sport || ""} · ${vo2.calendarDate}`),
      fa?.fitnessAge && chip("Edad fitness", Math.round(fa.fitnessAge), `de ${fa.chronologicalAge}`, fa.fitnessAge < fa.chronologicalAge ? "ok" : "warn", fa.achievableFitnessAge ? `Alcanzable: ${Math.round(fa.achievableFitnessAge)}` : ""),
      d.calories?.burnedTotal && chip("Calorías", gmNum(d.calories.burnedTotal), `${gmNum(d.calories.burnedActive)} activas`),
      d.pulseOx?.avgValue && chip("SpO₂", `${d.pulseOx.avgValue}%`, "", "", `Mín ${d.pulseOx.minValue}%`),
      d.respiration?.avgValue && chip("Respiración", d.respiration.avgValue, "rpm")
    ].filter(Boolean).join("");

    const last = (this.data.acts || [])[0];
    return `<div class="gm-tiles">${tiles}</div><div class="gm-chips">${chips}</div>` +
      (last ? `<div class="gm-last-label">Última actividad</div>${this.actRow(last)}` : "");
  }

  weekHtml() {
    const days = this.days();
    const dn = days.map((x) => "LMXJVSD"[(x.dt.getDay() + 6) % 7]);
    const avg = (v) => { const n = v.filter(Number.isFinite); return n.length ? n.reduce((a, b) => a + b, 0) / n.length : null; };
    const rows = [
      ["Sueño", days.map((x) => x.s?.sleepScores?.overall?.value), (v) => (v >= 80 ? "ok" : v >= 60 ? "warn" : "bad"), 100, (a) => `${Math.round(a)} pts`],
      ["Horas", days.map((x) => (x.s?.sleepTimeSeconds ? x.s.sleepTimeSeconds / 3600 : null)), (v) => (v >= 7 ? "ok" : v >= 6 ? "warn" : "bad"), 10, (a) => gmDur(a * 3600)],
      ["Body Battery", days.map((x) => x.d?.bodyBattery?.maxValue), (v) => (v >= 70 ? "ok" : v >= 40 ? "warn" : "bad"), 100, (a) => `máx ${Math.round(a)}`],
      ["HRV", days.map((x) => x.h?.lastNightAvg), (v) => { const b = days.at(-1).h?.baseline; return !b ? "" : v >= b.balancedLow ? "ok" : v >= b.lowUpper ? "warn" : "bad"; }, null, (a) => `${Math.round(a)} ms`],
      ["Pasos", days.map((x) => x.p?.totalSteps), (v) => (v >= (days.at(-1).p?.stepGoal || 10000) ? "ok" : ""), null, (a) => gmNum(a)],
      ["Estrés", days.map((x) => x.d?.stress?.avgLevel), (v) => (v > 50 ? "bad" : v > 25 ? "warn" : "ok"), 100, (a) => `${Math.round(a)}`],
      ["FC reposo", days.map((x) => x.d?.heartRate?.restingValue), () => "", null, (a) => `${Math.round(a)} lpm`]
    ];
    return `<div class="gm-week">
      <span></span><span class="gm-days">${dn.map((l, i) => `<i class="${i === 6 ? "is-today" : ""}">${l}</i>`).join("")}</span><span class="gm-avg-h">media</span>
      ${rows.map(([l, v, f, m, fmt]) => { const a = avg(v); return `<span class="gm-wl">${l}</span>${gmBars(v, f, m)}<span class="gm-avg">${a == null ? "–" : fmt(a)}</span>`; }).join("")}
    </div>`;
  }

  actRow(a) {
    const type = a.activityType?.typeKey || "";
    const isRun = /running/.test(type);
    const pace = isRun && a.distance > 0 ? (() => { const s = a.duration / (a.distance / 1000); return `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}/km`; })()
      : a.averageSpeed && a.distance > 500 ? `${(a.averageSpeed * 3.6).toFixed(1).replace(".", ",")} km/h` : "";
    const te = GM_TE[a.trainingEffectLabel];
    const when = new Date(a.beginTimestamp || Date.parse(a.startTimeGMT + "Z"));
    const tip = [a.activityName, a.startTimeLocal, a.averageHR && `FC media ${Math.round(a.averageHR)} · máx ${Math.round(a.maxHR)}`,
      a.aerobicTrainingEffect && `Efecto aeróbico ${a.aerobicTrainingEffect.toFixed(1)}`, a.calories && `${Math.round(a.calories)} kcal`,
      a.elevationGain > 5 && `Desnivel +${Math.round(a.elevationGain)} m`].filter(Boolean).join("\n");
    return `
      <a class="jira-item gm-act" href="https://connect.garmin.com/modern/activity/${a.activityId}" target="_blank" rel="noopener" title="${esc(tip)}">
        <span class="gm-sport">${GM_SPORT[type] || "⌚"}</span>
        <span class="jira-summary">${esc(a.activityName || type)}${a.pr || a.isPR ? ' <span class="gm-pr" title="Récord personal">🏆</span>' : ""}</span>
        ${te ? `<span class="pr-badge gm-te">${te}</span>` : ""}
        <span class="gm-val">${gmKm(a.distance)}</span>
        <span class="gm-val">${gmDur(a.duration)}</span>
        <span class="gm-val gm-pace">${pace}</span>
        ${a.averageHR ? `<span class="gm-val gm-hr">♥ ${Math.round(a.averageHR)}</span>` : '<span class="gm-val gm-hr"></span>'}
        <span class="pr-time">${relTime(when.getTime())}</span>
      </a>`;
  }

  actsHtml() {
    const acts = this.data.acts || [];
    if (!acts.length) return emptyState("heart-pulse", "Sin actividades", "No hay actividades recientes.");
    // Resumen de 7 días
    const since = Date.now() - 7 * 86400e3;
    const wk = acts.filter((a) => (a.beginTimestamp || 0) >= since);
    const runKm = wk.filter((a) => /running/.test(a.activityType?.typeKey)).reduce((s, a) => s + (a.distance || 0), 0) / 1000;
    const time = wk.reduce((s, a) => s + (a.duration || 0), 0);
    const load = wk.reduce((s, a) => s + (a.activityTrainingLoad || 0), 0);
    return `<div class="gm-chips">
        <span class="gm-chip"><span>7 días</span><b>${wk.length}</b><small>actividades</small></span>
        <span class="gm-chip"><span>Tiempo</span><b>${gmDur(time)}</b></span>
        ${runKm ? `<span class="gm-chip"><span>Carrera</span><b>${runKm.toFixed(1).replace(".", ",")}</b><small>km</small></span>` : ""}
        ${load ? `<span class="gm-chip" title="Suma de la carga de entrenamiento de cada actividad"><span>Carga</span><b>${Math.round(load)}</b></span>` : ""}
      </div>` + acts.map((a) => this.actRow(a)).join("");
  }
}

/* ==========================================================================
   Widget: Hora (digital/analógico, husos horarios, sol y luna)
   ========================================================================== */
/** Salida/puesta del sol (algoritmo de SunCalc, sin red). Devuelve instantes en ms o NaN (sol polar). */
const SunCalc = (() => {
  const rad = Math.PI / 180, dayMs = 864e5, J1970 = 2440588, J2000 = 2451545, e = rad * 23.4397, J0 = 0.0009;
  const toDays = (ms) => ms / dayMs - 0.5 + J1970 - J2000;
  const fromJulian = (j) => (j + 0.5 - J1970) * dayMs;
  const M = (d) => rad * (357.5291 + 0.98560028 * d);
  const L = (m) => m + rad * (1.9148 * Math.sin(m) + 0.02 * Math.sin(2 * m) + 0.0003 * Math.sin(3 * m)) + rad * 102.9372 + Math.PI;
  const transit = (ds, m, l) => J2000 + ds + 0.0053 * Math.sin(m) - 0.0069 * Math.sin(2 * l);
  function times(ms, lat, lng) {
    const lw = rad * -lng, phi = rad * lat;
    const n = Math.round(toDays(ms) - J0 - lw / (2 * Math.PI));
    const ds = J0 + lw / (2 * Math.PI) + n;
    const m = M(ds), l = L(m);
    const dec = Math.asin(Math.sin(l) * Math.sin(e));
    const noon = transit(ds, m, l);
    const at = (h) => {
      const w = Math.acos((Math.sin(h * rad) - Math.sin(phi) * Math.sin(dec)) / (Math.cos(phi) * Math.cos(dec)));
      const set = transit(J0 + (w + lw) / (2 * Math.PI) + n, m, l);
      return [fromJulian(noon - (set - noon)), fromJulian(set)];
    };
    const [sunrise, sunset] = at(-0.833);
    const [dawn, dusk] = at(-6);
    const [, goldenEnd] = at(6); // hora dorada: el sol a menos de 6° antes de la puesta
    return { sunrise, sunset, dawn, dusk, noon: fromJulian(noon), golden: goldenEnd, polarDay: Number.isNaN(sunrise) && Math.sign(lat) === Math.sign(dec) };
  }
  /** Fase lunar 0..1 (0 nueva, 0,5 llena) e iluminación. */
  function moon(ms) {
    const syn = 29.530588853;
    const f = ((((ms - Date.UTC(2000, 0, 6, 18, 14)) / dayMs) % syn) + syn) % syn / syn;
    return { phase: f, lit: (1 - Math.cos(2 * Math.PI * f)) / 2 };
  }
  return { times, moon };
})();

const CK_ALARMS_KEY = ClockCore.ALARMS_KEY;
const CK_TIMER_KEY = ClockCore.TIMER_KEY;
const CK_POMO = ClockCore.POMO;
const ckNextAlarm = ClockCore.nextAlarmTime;
function ckDaysText(days) {
  if (!days?.length) return "Una vez";
  const s = [...days].sort().join("");
  if (s === "0123456") return "Todos los días";
  if (s === "12345") return "Lunes a viernes";
  if (s === "06") return "Fines de semana";
  return [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d)).map((d) => ["D", "L", "M", "X", "J", "V", "S"][d]).join(" ");
}
const CK_MOON = [["🌑", "Luna nueva"], ["🌒", "Creciente"], ["🌓", "Cuarto creciente"], ["🌔", "Gibosa creciente"], ["🌕", "Luna llena"], ["🌖", "Gibosa menguante"], ["🌗", "Cuarto menguante"], ["🌘", "Menguante"]];
const ckFmtCache = new Map();
function ckFmt(tz, opts) {
  const k = tz + JSON.stringify(opts);
  if (!ckFmtCache.has(k)) ckFmtCache.set(k, new Intl.DateTimeFormat("es-ES", { timeZone: tz, ...opts }));
  return ckFmtCache.get(k);
}
/** Partes de fecha/hora de un instante en un huso. */
function ckParts(ms, tz) {
  const o = {};
  for (const p of ckFmt(tz, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" }).formatToParts(ms)) o[p.type] = Number(p.value);
  return o;
}
/** Desfase del huso en minutos respecto a UTC en ese instante. */
function ckOffset(ms, tz) {
  const p = ckParts(ms, tz);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
}
const ckHM = (ms, tz) => { if (!Number.isFinite(ms)) return "–"; const p = ckParts(ms, tz); return fmtHM(p.hour, p.minute); };
const ckDur = (min) => { min = Math.round(Math.abs(min)); const h = Math.floor(min / 60), m = min % 60; return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`; };
const ckLocalTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
function ckIsoWeek(y, m, d) {
  const t = new Date(Date.UTC(y, m - 1, d));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
}
const ckGmt = (off) => `GMT${off >= 0 ? "+" : "−"}${Math.floor(Math.abs(off) / 60)}${Math.abs(off) % 60 ? `:${pad(Math.abs(off) % 60)}` : ""}`;
const ckTzCity = (tz) => tz.split("/").pop().replace(/_/g, " ");

class ClockWidget extends Widget {
  template() {
    const id = this.id;
    return `
      <section class="card clock-card" style="--tone: var(--clock)">
        ${this.head({ title: "Hora", iconName: "clock", extra: `
          <button class="btn btn-ghost icon-only sm ck-timer-btn" data-popover="${id}-timer" aria-haspopup="true" aria-expanded="false" title="Temporizador y pomodoro">${icon("timer")}</button>
          <div class="popover popover-end ck-pop ck-timer-pop" id="${id}-timer" hidden></div>
          <button class="btn btn-ghost icon-only sm ck-alarm-btn" data-popover="${id}-alarm" aria-haspopup="true" aria-expanded="false" title="Alarmas">${icon("alarm")}</button>
          <div class="popover popover-end ck-pop ck-alarm-pop" id="${id}-alarm" hidden></div>
          <button class="btn btn-ghost icon-only sm ck-zone-btn" data-popover="${id}-zone" aria-haspopup="true" aria-expanded="false" title="Añadir zona horaria">${icon("plus")}</button>
          <div class="popover popover-end ck-pop ck-zone-pop" id="${id}-zone" hidden>
            <div class="pop-search">${icon("search")}<input class="ck-q" data-mode="zone" type="text" placeholder="Ciudad o huso (Tokio, UTC…)" autocomplete="off" spellcheck="false" /></div>
            <div class="ck-results"></div>
          </div>
          <button class="btn btn-ghost icon-only sm ck-opts-btn" data-popover="${id}-opts" aria-haspopup="true" aria-expanded="false" title="Estilo del reloj">${icon("settings")}</button>
          <div class="popover popover-end ck-pop ck-opts-pop" id="${id}-opts" hidden>
            <div class="nr-opts"><span>Reloj</span><div class="toggle-mini" role="group"><button data-ck-mode="digital">Digital</button><button data-ck-mode="analog">Analógico</button></div></div>
            <div class="nr-opts"><span>Segundos</span><div class="toggle-mini" role="group"><button data-ck-sec="1">Sí</button><button data-ck-sec="0">No</button></div></div>
            <div class="nr-opts" title="Para todo el dashboard"><span>Formato</span><div class="toggle-mini" role="group"><button data-ck-fmt="24">24 h</button><button data-ck-fmt="12">12 h</button></div></div>
          </div>
          <div class="popover popover-start ck-pop ck-loc-pop" id="${id}-loc" hidden>
            <div class="pop-search">${icon("search")}<input class="ck-q" data-mode="main" type="text" placeholder="Buscar ciudad…" autocomplete="off" spellcheck="false" /></div>
            <button class="pop-item ck-auto">${icon("locate")}<span class="pop-item-text">Mi ubicación y hora del equipo</span>${icon("check", "icon pop-check")}</button>
            <div class="ck-results"></div>
          </div>` })}
        <div class="card-body clock-body"></div>
      </section>`;
  }

  mount() {
    this.cfg.mode ||= "digital";
    if (this.cfg.seconds == null) this.cfg.seconds = true;
    this.cfg.zones ||= [];
    this.renderOpts();
    // Búsqueda (principal o zona extra): ciudades de Open-Meteo (traen su huso) + husos IANA que coincidan
    this.qa(".ck-q").forEach((input) => {
      let timer = null;
      this.on(input, "input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => this.search(input), 250);
      });
      this.on(input, "keydown", (e) => {
        if (e.key === "Enter") { const first = input.closest(".popover").querySelector("[data-ck-pick]"); if (first) { e.preventDefault(); first.click(); } }
      });
    });
    this.qa(".ck-pop").forEach((pop) => this.on(pop, "click", (e) => {
      const pick = e.target.closest("[data-ck-pick]");
      if (pick) return this.pick(pop.querySelector(".ck-q").dataset.mode, this.results[Number(pick.dataset.ckPick)]);
      if (e.target.closest(".ck-auto")) return this.pick("main", null);
      const m = e.target.closest("[data-ck-mode]");
      if (m) { this.cfg.mode = m.dataset.ckMode; this.save(); this.renderOpts(); this.render(); }
      const s = e.target.closest("[data-ck-sec]");
      if (s) { this.cfg.seconds = s.dataset.ckSec === "1"; this.save(); this.renderOpts(); this.render(); }
      const f = e.target.closest("[data-ck-fmt]");
      if (f) chrome.storage.local.set({ timeFormat: f.dataset.ckFmt }); // el onChanged repinta todo
    }));
    this.on(this.q(".clock-body"), "click", (e) => {
      const del = e.target.closest("[data-ck-del]");
      if (del) {
        const i = Number(del.dataset.ckDel);
        const [z] = this.cfg.zones.splice(i, 1);
        this.save();
        this.render();
        toast(`Quitada ${z.name}`, "Deshacer", () => { this.cfg.zones.splice(i, 0, z); this.save(); this.render(); });
        return;
      }
      if (e.target.closest("[data-ck-open-zone]")) { e.stopPropagation(); return this.q(".ck-zone-btn").click(); }
      if (e.target.closest("[data-ck-open-alarm]")) { e.stopPropagation(); return this.q(".ck-alarm-btn").click(); }
      const tm = e.target.closest("[data-tm]");
      if (tm) return this.timerAction(tm.dataset.tm);
      const main = e.target.closest("[data-ck-main]");
      if (main) {
        const i = Number(main.dataset.ckMain);
        const z = this.cfg.zones[i];
        const prev = this.cfg.place; // la automática no se guarda como zona
        this.cfg.zones.splice(i, 1, ...(prev ? [prev] : []));
        this.cfg.place = z;
        this.renderOpts();
        this.save();
        this.render();
      }
    });
    // Alarmas y temporizador: compartidos (chrome.storage.local); los dispara el service worker
    this.alarms = [];
    this.ckTimer = null;
    const readClock = () => chrome.storage.local.get([CK_ALARMS_KEY, CK_TIMER_KEY], (o) => {
      this.alarms = o[CK_ALARMS_KEY] || [];
      this.ckTimer = o[CK_TIMER_KEY] || null;
      this.renderAlarmPop();
      this.renderTimerPop();
      this.render();
    });
    readClock();
    const onStore = (ch, area) => { if (area === "local" && (ch[CK_ALARMS_KEY] || ch[CK_TIMER_KEY])) readClock(); };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
    this.on(this.q(".ck-alarm-pop"), "click", (e) => this.onAlarmPop(e));
    this.on(this.q(".ck-alarm-pop"), "change", (e) => {
      const t = e.target.closest("[data-al-on]");
      if (t) this.saveAlarms(this.alarms.map((a) => (a.id === t.dataset.alOn ? { ...a, on: t.checked } : a)));
    });
    this.on(this.q(".ck-alarm-pop"), "keydown", (e) => { if (e.key === "Enter" && e.target.closest(".al-new")) { e.preventDefault(); this.addAlarm(); } });
    this.on(this.q(".ck-timer-pop"), "click", (e) => this.onTimerPop(e));
    this.on(this.q(".ck-timer-pop"), "keydown", (e) => { if (e.key === "Enter" && e.target.closest(".tm-custom")) { e.preventDefault(); this.startCustom(); } });

    // Reloj: cada segundo, alineado al cambio de segundo; en pausa con la pestaña oculta
    const loop = () => {
      this.timer = setTimeout(() => { if (!document.hidden) this.tickSecond(); loop(); }, 1000 - (Date.now() % 1000) + 5);
    };
    loop();
    this.listeners.push(() => clearTimeout(this.timer));
  }

  renderOpts() {
    this.qa("[data-ck-mode]").forEach((b) => b.classList.toggle("is-active", b.dataset.ckMode === this.cfg.mode));
    this.qa("[data-ck-sec]").forEach((b) => b.classList.toggle("is-active", (b.dataset.ckSec === "1") === !!this.cfg.seconds));
    this.qa("[data-ck-fmt]").forEach((b) => b.classList.toggle("is-active", b.dataset.ckFmt === (TIME12 ? "12" : "24")));
    this.q(".ck-auto")?.classList.toggle("is-selected", !this.cfg.place);
  }

  async load() {
    if (!this.cfg.place && !this.auto) {
      try { const l = await Data.autoLocation(); this.auto = { name: l.name, lat: l.lat, lon: l.lon }; } catch (_) { this.auto = { name: ckTzCity(ckLocalTz()) }; }
    }
    this.render();
  }

  mainPlace() {
    return this.cfg.place || { ...(this.auto || { name: ckTzCity(ckLocalTz()) }), tz: ckLocalTz(), auto: true };
  }

  async search(input) {
    const pop = input.closest(".popover");
    const box = pop.querySelector(".ck-results");
    const q = input.value.trim();
    if (q.length < 2) { box.innerHTML = ""; return; }
    const nq = jiraNorm(q).replace(/\s+/g, "_");
    const tzs = (Intl.supportedValuesOf?.("timeZone") || []).concat("UTC").filter((t) => jiraNorm(t).includes(nq)).slice(0, 4)
      .map((tz) => ({ name: tz === "UTC" ? "UTC" : ckTzCity(tz), sub: tz, tz }));
    let cities = [];
    try {
      const d = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=es&format=json`)).json();
      cities = (d.results || []).filter((r) => r.timezone).map((r) => ({ name: r.name, sub: [r.admin1, r.country].filter(Boolean).join(", "), tz: r.timezone, lat: r.latitude, lon: r.longitude }));
    } catch (_) { /* solo husos */ }
    if (input.value.trim() !== q) return;
    this.results = [...cities, ...tzs];
    const now = Date.now();
    box.innerHTML = this.results.length ? `<div class="pop-sep"></div>` + this.results.map((r, i) => `
      <button class="pop-item" data-ck-pick="${i}">${icon(r.lat != null ? "pin" : "clock")}<span class="pop-item-text">${esc(r.name)}<span class="pop-item-sub">${esc(r.sub)}</span></span><span class="pop-item-sub ck-pop-time">${ckHM(now, r.tz)}</span></button>`).join("")
      : '<div class="pop-empty">Sin resultados</div>';
  }

  pick(mode, r) {
    closePopovers();
    this.qa(".ck-q").forEach((i) => (i.value = ""));
    this.qa(".ck-results").forEach((b) => (b.innerHTML = ""));
    const place = r ? { name: r.name, tz: r.tz, ...(r.lat != null ? { lat: r.lat, lon: r.lon } : {}) } : null;
    if (mode === "main") {
      this.cfg.place = place;
      if (!place) this.load();
    } else if (place) {
      this.cfg.zones.push(place);
    }
    this.save();
    this.renderOpts();
    this.render();
  }

  /* ---------- Alarmas ---------- */
  saveAlarms(list) {
    this.alarms = list;
    chrome.storage.local.set({ [CK_ALARMS_KEY]: list });
  }

  renderAlarmPop() {
    const pop = this.q(".ck-alarm-pop");
    const keepNew = pop.querySelector(".al-new");
    const draft = keepNew ? { time: pop.querySelector(".al-time").value, label: pop.querySelector(".al-label").value, days: [...pop.querySelectorAll(".al-day.is-on")].map((b) => Number(b.dataset.day)) } : null;
    const sorted = [...this.alarms].sort((a, b) => a.time.localeCompare(b.time));
    pop.innerHTML = `<div class="pop-label">Alarmas</div>
      ${sorted.length ? sorted.map((a) => `
        <div class="al-row${a.on ? "" : " is-off"}">
          <label class="al-switch"><input type="checkbox" data-al-on="${esc(a.id)}"${a.on ? " checked" : ""} /><i></i></label>
          <span class="al-time-v">${esc(fmtHMs(a.time))}</span>
          <span class="al-meta"><b>${esc(a.label || "Alarma")}</b><small>${esc(ckDaysText(a.days))}</small></span>
          <button class="btn btn-ghost icon-only sm" data-al-del="${esc(a.id)}" title="Borrar">${icon("x")}</button>
        </div>`).join("") : '<div class="pop-empty">Sin alarmas</div>'}
      <div class="pop-sep"></div>
      <div class="al-new">
        <div class="al-new-row">${timeFieldHtml("al-time", draft?.time || "07:30")}<input class="al-label" type="text" maxlength="60" placeholder="Etiqueta (opcional)" value="${esc(draft?.label || "")}" /></div>
        <div class="al-days">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button class="al-day${draft?.days.includes(d) ? " is-on" : ""}" data-day="${d}" title="${["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"][d]}">${"DLMXJVS"[d]}</button>`).join("")}
          <button class="al-preset" data-al-preset="work">L-V</button><button class="al-preset" data-al-preset="all">Todos</button></div>
        <button class="btn btn-primary sm al-add">${icon("plus")}Añadir alarma</button>
        <div class="al-hint">Sin días marcados suena una vez. Avisa con una notificación de Chrome aunque cierres el dashboard.</div>
      </div>`;
  }

  onAlarmPop(e) {
    e.stopPropagation();
    const del = e.target.closest("[data-al-del]");
    if (del) return this.saveAlarms(this.alarms.filter((a) => a.id !== del.dataset.alDel));
    const day = e.target.closest(".al-day");
    if (day) return day.classList.toggle("is-on");
    const pre = e.target.closest("[data-al-preset]");
    if (pre) {
      const set = pre.dataset.alPreset === "work" ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
      return this.qa(".ck-alarm-pop .al-day").forEach((b) => b.classList.toggle("is-on", set.includes(Number(b.dataset.day))));
    }
    if (e.target.closest(".al-add")) this.addAlarm();
  }

  addAlarm() {
    const pop = this.q(".ck-alarm-pop");
    const time = pop.querySelector(".al-time").value;
    if (!/^\d{2}:\d{2}$/.test(time)) return;
    const days = [...pop.querySelectorAll(".al-day.is-on")].map((b) => Number(b.dataset.day)).sort();
    const label = pop.querySelector(".al-label").value.trim();
    pop.querySelector(".al-label").value = "";
    pop.querySelectorAll(".al-day.is-on").forEach((b) => b.classList.remove("is-on"));
    this.saveAlarms([...this.alarms, { id: uid("al"), time, days, label, on: true }]);
    const next = ckNextAlarm({ time, days });
    toast(`Alarma a las ${time}${next ? `: suena en ${ckDur((next - Date.now()) / 60000)}` : ""}`);
  }

  nextAlarmHtml(now) {
    const next = this.alarms.filter((a) => a.on).map((a) => ({ a, t: ckNextAlarm(a, now) })).filter((x) => x.t).sort((x, y) => x.t - y.t)[0];
    if (!next) return "";
    const d = new Date(next.t);
    const day = ymd(d) === ymd(new Date(now)) ? "hoy" : ymd(d) === ymd(addDays(new Date(now), 1)) ? "mañana" : d.toLocaleDateString(LOCALE, { weekday: "long" });
    return `<button class="ck-next-alarm" data-ck-open-alarm title="Alarmas">${icon("alarm")}<span>${esc(fmtHMs(next.a.time))} ${day}${next.a.label ? ` · ${esc(next.a.label)}` : ""}</span><small>en ${ckDur((next.t - now) / 60000)}</small></button>`;
  }

  /* ---------- Temporizador / pomodoro ---------- */
  setTimer(t) {
    this.ckTimer = t;
    chrome.storage.local.set({ [CK_TIMER_KEY]: t });
    this.render();
  }

  renderTimerPop() {
    const pop = this.q(".ck-timer-pop");
    const p = { ...CK_POMO, ...(this.cfg.pomo || {}) };
    pop.innerHTML = `
      <div class="pop-label">Pomodoro</div>
      <div class="tm-pomo">
        <label>Trabajo<input type="number" min="1" max="180" data-pomo="work" value="${p.work}" /></label>
        <label>Descanso<input type="number" min="1" max="60" data-pomo="short" value="${p.short}" /></label>
        <label>Largo<input type="number" min="1" max="90" data-pomo="long" value="${p.long}" /></label>
        <label>Cada<input type="number" min="2" max="10" data-pomo="every" value="${p.every}" /></label>
      </div>
      <button class="btn btn-primary sm tm-pomo-start">🍅 Empezar pomodoro</button>
      <div class="pop-sep"></div>
      <div class="pop-label">Temporizador</div>
      <div class="tm-quick">${[1, 3, 5, 10, 15, 25, 30, 45, 60].map((m) => `<button class="btn sm" data-tm-quick="${m}">${m < 60 ? `${m} min` : "1 h"}</button>`).join("")}</div>
      <div class="tm-custom"><input class="tm-min" type="number" min="1" max="1440" placeholder="min" /><input class="tm-label" type="text" maxlength="60" placeholder="Etiqueta (opcional)" /><button class="btn sm tm-go" title="Empezar">${icon("resume")}</button></div>`;
  }

  onTimerPop(e) {
    const q = e.target.closest("[data-tm-quick]");
    if (q) return this.startTimer(Number(q.dataset.tmQuick));
    if (e.target.closest(".tm-go")) return this.startCustom();
    if (e.target.closest(".tm-pomo-start")) {
      const pomo = {};
      this.qa(".ck-timer-pop [data-pomo]").forEach((i) => (pomo[i.dataset.pomo] = Math.max(1, Number(i.value) || CK_POMO[i.dataset.pomo])));
      this.cfg.pomo = pomo;
      this.save();
      closePopovers();
      this.setTimer({ mode: "pomodoro", pomo, phase: "work", round: 1, start: Date.now(), dur: pomo.work * 60e3, end: Date.now() + pomo.work * 60e3 });
    }
  }

  startCustom() {
    const pop = this.q(".ck-timer-pop");
    const m = Number(pop.querySelector(".tm-min").value);
    if (!(m > 0)) return pop.querySelector(".tm-min").focus();
    this.startTimer(m, pop.querySelector(".tm-label").value.trim());
  }

  startTimer(min, label = "") {
    closePopovers();
    this.setTimer({ mode: "timer", label, start: Date.now(), dur: min * 60e3, end: Date.now() + min * 60e3 });
    if (min < 1) toast("Chrome no garantiza avisos de menos de 30 s.");
  }

  timerAction(a) {
    const t = this.ckTimer;
    if (!t) return;
    if (a === "stop" || a === "dismiss") return this.setTimer(null);
    if (a === "pause") return this.setTimer({ ...t, paused: true, remaining: Math.max(0, t.end - Date.now()), end: null });
    if (a === "resume") return this.setTimer({ ...t, paused: false, end: Date.now() + (t.remaining || 0), remaining: null });
    if (a === "plus") return this.setTimer(t.paused ? { ...t, remaining: (t.remaining || 0) + 60e3, dur: t.dur + 60e3 } : { ...t, end: (t.end || Date.now()) + 60e3, dur: t.dur + 60e3, done: null });
    if (a === "skip" && t.mode === "pomodoro") return this.setTimer({ ...t, paused: false, end: Date.now() - 1 }); // el service worker encadena la fase
  }

  timerLeft() {
    const t = this.ckTimer;
    if (!t) return null;
    return t.paused ? t.remaining || 0 : t.end ? Math.max(0, t.end - Date.now()) : 0;
  }

  timerHtml() {
    const t = this.ckTimer;
    if (!t) return "";
    const pomo = t.mode === "pomodoro";
    const label = pomo ? (t.phase === "work" ? `🍅 Pomodoro ${t.round}` : t.phase === "long" ? "☕ Descanso largo" : "☕ Descanso") : `⏲️ ${t.label || "Temporizador"}`;
    const done = !t.end && !t.paused;
    return `
      <div class="ck-timer${done ? " is-done" : ""}${t.paused ? " is-paused" : ""}${pomo && t.phase !== "work" ? " is-break" : ""}">
        <div class="ck-timer-top">
          <span class="ck-timer-label">${esc(label)}</span>
          <span class="ck-timer-left">${done ? "¡Tiempo!" : ""}</span>
          <span class="ck-timer-acts">
            ${done ? `<button class="btn btn-ghost icon-only sm" data-tm="plus" title="1 minuto más">+1</button><button class="btn btn-ghost icon-only sm" data-tm="dismiss" title="Cerrar">${icon("x")}</button>`
              : `<button class="btn btn-ghost icon-only sm" data-tm="${t.paused ? "resume" : "pause"}" title="${t.paused ? "Reanudar" : "Pausar"}">${icon(t.paused ? "resume" : "pause")}</button>
                 <button class="btn btn-ghost icon-only sm" data-tm="plus" title="+1 minuto">+1</button>
                 ${pomo ? `<button class="btn btn-ghost icon-only sm" data-tm="skip" title="Saltar a la siguiente fase">${icon("skip-forward")}</button>` : ""}
                 <button class="btn btn-ghost icon-only sm" data-tm="stop" title="Parar">${icon("square")}</button>`}
          </span>
        </div>
        <div class="ck-timer-bar"><i></i></div>
      </div>`;
  }

  tickTimer() {
    const t = this.ckTimer;
    // Reserva: si el service worker no lo ha procesado (p. ej. sin recargar la extensión), avisa la página
    if (t && !t.paused && t.end && Date.now() > t.end + 4000 && this.fallbackEnd !== t.end) {
      this.fallbackEnd = t.end;
      ClockCore.fireTimer();
    }
    const box = this.q(".ck-timer");
    if (!t || !box || (!t.end && !t.paused)) return;
    const left = this.timerLeft();
    const s = Math.ceil(left / 1000);
    box.querySelector(".ck-timer-left").textContent = s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
    box.querySelector(".ck-timer-bar i").style.width = `${Math.min(100, (1 - left / (t.dur || 1)) * 100).toFixed(2)}%`;
  }

  /* ---------- Pintado ---------- */
  render() {
    const now = Date.now();
    const P = this.mainPlace();
    const tz = P.tz;
    const p = ckParts(now, tz);
    const off = ckOffset(now, tz);
    const date = ckFmt(tz, { weekday: "long", day: "numeric", month: "long" }).format(now);
    const doy = Math.round((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(p.year, 0, 1)) / 864e5) + 1;
    const leap = (p.year % 4 === 0 && p.year % 100 !== 0) || p.year % 400 === 0;
    const face = this.cfg.mode === "analog" ? this.analogHtml() : `
      <div class="ck-digital"><span class="ck-hm"></span>${this.cfg.seconds ? '<span class="ck-ss"></span>' : ""}${TIME12 ? '<span class="ck-ap"></span>' : ""}</div>`;
    this.q(".clock-body").innerHTML = `
      <div class="ck-main${this.cfg.mode === "analog" ? " is-analog" : ""}">
        ${face}
        <div class="ck-info">
          <button class="ck-place" data-popover="${this.id}-loc" aria-haspopup="true" aria-expanded="false" title="Cambiar ciudad y huso horario">
            ${icon(P.auto ? "locate" : "pin")}<span>${esc(P.name || ckTzCity(tz))}</span>${icon("chevron-down", "icon chevron")}
          </button>
          <div class="ck-date">${esc(date)}</div>
          <div class="ck-sub">Semana ${ckIsoWeek(p.year, p.month, p.day)} · día ${doy} de ${leap ? 366 : 365} · ${ckGmt(off)}${P.auto ? "" : tz !== ckLocalTz() ? ` · aquí ${ckHM(now, ckLocalTz())}` : ""}</div>
        </div>
      </div>
      ${this.timerHtml()}
      ${P.lat != null ? this.sunHtml(now, P) : ""}
      ${this.nextAlarmHtml(now)}
      ${this.zonesHtml(now, off)}`;
    this.tickSecond();
  }

  analogHtml() {
    const ticks = Array.from({ length: 60 }, (_, i) => {
      const big = i % 5 === 0;
      return `<line class="${big ? "ck-tick-h" : "ck-tick-m"}" x1="50" y1="${big ? 6 : 6}" x2="50" y2="${big ? 13 : 9}" transform="rotate(${i * 6} 50 50)" />`;
    }).join("");
    return `<svg class="ck-analog" viewBox="0 0 100 100" aria-hidden="true">
        <circle class="ck-dial" cx="50" cy="50" r="47" />${ticks}
        <line class="ck-hand-h" x1="50" y1="54" x2="50" y2="27" />
        <line class="ck-hand-m" x1="50" y1="56" x2="50" y2="14" />
        ${this.cfg.seconds ? '<line class="ck-hand-s" x1="50" y1="60" x2="50" y2="10" />' : ""}
        <circle class="ck-pin" cx="50" cy="50" r="2.4" />
      </svg>`;
  }

  sunHtml(now, P) {
    const t = SunCalc.times(now, P.lat, P.lon);
    const y = SunCalc.times(now - 864e5, P.lat, P.lon);
    const moon = SunCalc.moon(now);
    const [mIc, mName] = CK_MOON[Math.round(moon.phase * 8) % 8];
    const moonHtml = `<span class="ck-moon" title="${esc(mName)} · ${Math.round(moon.lit * 100)}% iluminada">${mIc} ${Math.round(moon.lit * 100)}%</span>`;
    if (!Number.isFinite(t.sunrise)) {
      return `<div class="ck-sun"><div class="ck-sun-txt"><span>${t.polarDay ? "☀️ Sol todo el día" : "🌑 Noche polar"}</span>${moonHtml}</div></div>`;
    }
    const mins = (ms) => { const q = ckParts(ms, P.tz); return q.hour * 60 + q.minute; };
    const pct = (ms) => `${((mins(ms) / 1440) * 100).toFixed(2)}%`;
    const light = (t.sunset - t.sunrise) / 60000;
    const delta = Math.round(light - (y.sunset - y.sunrise) / 60000);
    const next = now < t.sunrise ? `Sale en ${ckDur((t.sunrise - now) / 60000)}`
      : now < t.sunset ? `Se pone en ${ckDur((t.sunset - now) / 60000)}`
      : (() => { const tm = SunCalc.times(now + 864e5, P.lat, P.lon); return `Sale en ${ckDur((tm.sunrise - now) / 60000)}`; })();
    this.sunNow = { tz: P.tz };
    return `
      <div class="ck-sun">
        <div class="ck-sun-bar" title="${esc(`Amanecer civil ${ckHM(t.dawn, P.tz)} · Salida ${ckHM(t.sunrise, P.tz)}\nMediodía solar ${ckHM(t.noon, P.tz)} · Hora dorada desde ${ckHM(t.golden, P.tz)}\nPuesta ${ckHM(t.sunset, P.tz)} · Anochecer civil ${ckHM(t.dusk, P.tz)}`)}">
          <i class="ck-tw" style="left:${pct(t.dawn)};right:calc(100% - ${pct(t.dusk)})"></i>
          <i class="ck-day" style="left:${pct(t.sunrise)};right:calc(100% - ${pct(t.sunset)})"></i>
          <i class="ck-gold" style="left:${pct(t.golden)};right:calc(100% - ${pct(t.sunset)})"></i>
          <b class="ck-now"></b>
        </div>
        <div class="ck-sun-txt">
          <span class="ck-sun-ev">${icon("sunrise")}${ckHM(t.sunrise, P.tz)}</span>
          <span class="ck-sun-ev">${icon("sunset")}${ckHM(t.sunset, P.tz)}</span>
          <span class="ck-sun-len" title="Respecto a ayer">${ckDur(light)} de luz <small>${delta === 0 ? "= ayer" : `${delta > 0 ? "+" : "−"}${Math.abs(delta)} min`}</small></span>
          <span class="ck-sun-next">${next}</span>
          ${moonHtml}
        </div>
      </div>`;
  }

  zonesHtml(now, mainOff) {
    const zs = this.cfg.zones;
    if (!zs.length) return `<button class="ck-add-zone" data-ck-open-zone>${icon("plus")}Añadir otra zona horaria</button>`;
    const mp = ckParts(now, this.mainPlace().tz);
    const mainDay = Date.UTC(mp.year, mp.month - 1, mp.day);
    return `<div class="ck-zones">${zs.map((z, i) => {
      const off = ckOffset(now, z.tz);
      const diff = off - mainOff;
      const zp = ckParts(now, z.tz);
      const dd = Math.round((Date.UTC(zp.year, zp.month - 1, zp.day) - mainDay) / 864e5);
      let ic = zp.hour >= 7 && zp.hour < 20 ? "☀️" : "🌙";
      if (z.lat != null) {
        const t = SunCalc.times(now, z.lat, z.lon);
        if (Number.isFinite(t.sunrise)) ic = now >= t.sunrise && now < t.sunset ? "☀️" : "🌙";
      }
      const work = zp.hour >= 9 && zp.hour < 18 && ![0, 6].includes(new Date(Date.UTC(zp.year, zp.month - 1, zp.day)).getUTCDay());
      return `
        <div class="ck-zone" title="${esc(`${z.name} · ${z.tz} · ${ckGmt(off)}${work ? " · en horario laboral" : ""}`)}">
          <span class="ck-zone-ic">${ic}</span>
          <span class="ck-zone-name">${esc(z.name)}</span>
          <span class="ck-zone-off">${diff === 0 ? "misma hora" : `${diff > 0 ? "+" : "−"}${String(Math.abs(diff) / 60).replace(".", ",")} h`}${dd ? ` · ${dd > 0 ? "mañana" : "ayer"}` : ""}</span>
          <span class="ck-zone-time${work ? " is-work" : ""}" data-ck-tz="${esc(z.tz)}">${ckHM(now, z.tz)}</span>
          <span class="ck-zone-acts">
            <button class="btn btn-ghost icon-only sm" data-ck-main="${i}" title="Usar como principal">${icon("pin")}</button>
            <button class="btn btn-ghost icon-only sm" data-ck-del="${i}" title="Quitar">${icon("x")}</button>
          </span>
        </div>`;
    }).join("")}</div>`;
  }

  /** Cada segundo: solo la hora, las manecillas y el punto del sol. Al cambiar de minuto, todo. */
  tickSecond() {
    const now = Date.now();
    const tz = this.mainPlace().tz;
    const p = ckParts(now, tz);
    const minuteKey = `${p.hour}:${p.minute}`;
    if (this.lastMinute && this.lastMinute !== minuteKey) { this.lastMinute = minuteKey; return this.render(); }
    this.lastMinute = minuteKey;
    const hm = this.q(".ck-hm");
    if (hm) hm.textContent = TIME12 ? `${p.hour % 12 || 12}:${pad(p.minute)}` : `${pad(p.hour)}:${pad(p.minute)}`;
    const ap = this.q(".ck-ap");
    if (ap) ap.textContent = ampm(p.hour);
    const ss = this.q(".ck-ss");
    if (ss) ss.textContent = pad(p.second);
    const rot = (sel, deg) => this.q(sel)?.setAttribute("transform", `rotate(${deg.toFixed(2)} 50 50)`);
    rot(".ck-hand-h", ((p.hour % 12) + p.minute / 60) * 30);
    rot(".ck-hand-m", (p.minute + p.second / 60) * 6);
    rot(".ck-hand-s", p.second * 6);
    this.tickTimer();
    const dot = this.q(".ck-now");
    if (dot) dot.style.left = `${(((p.hour * 60 + p.minute + p.second / 60) / 1440) * 100).toFixed(2)}%`;
  }
}

/* ==========================================================================
   Widget: You should be working (mensajes para no desconcentrarse)
   ========================================================================== */
const FOCUS_MSGS = [
  "Cierra esta pestaña y vuelve a lo tuyo.",
  "Eso que ibas a mirar puede esperar. Lo tuyo no.",
  "Una cosa. Solo una. La importante.",
  "El dashboard no se va a escapar. Tu tarea sí.",
  "¿Abriste esta pestaña para algo o por inercia?",
  "Si no lo empiezas ahora, mañana será peor.",
  "Lo perfecto es enemigo de lo hecho. Hazlo.",
  "Nadie va a hacer ese ticket por ti.",
  "5 minutos de foco valen más que 50 de picoteo.",
  "Deja el correo. Ya contestarás.",
  "Esa reunión no es excusa: aún quedan minutos útiles.",
  "Respira. Elige la siguiente tarea. Empieza.",
  "No mires el móvil. Ni se te ocurra.",
  "Tu yo de las 18:00 te lo agradecerá.",
  "Termina lo que empezaste antes de empezar otra cosa.",
  "Menos pestañas, más commits.",
  "El scroll infinito no paga facturas.",
  "Hecho > perfecto. Haz el primer paso feo.",
  "¿Qué es lo único que, si lo acabas hoy, hace el día bueno?",
  "Silencia Slack/Chat 25 minutos. No pasa nada.",
  "Este es el momento. No el de después del café.",
  "Si te aburre, divídelo. Si te asusta, empieza por lo fácil.",
  "Ese bug no se va a arreglar mirándolo de reojo.",
  "Deja de optimizar el dashboard y usa el dashboard. 😅"
];

class FocusWidget extends Widget {
  template() {
    return `
      <section class="card focus-card" style="--tone: var(--focus)">
        ${this.head({ title: "You should be working", iconName: "target", extra: `
          <button class="btn btn-ghost icon-only sm focus-next" title="Otro mensaje">${icon("refresh")}</button>
          <button class="btn btn-ghost icon-only sm focus-edit" title="Tus frases">${icon("pencil")}</button>` })}
        <div class="card-body focus-body"></div>
      </section>`;
  }

  mount() {
    this.idx = Math.floor(Math.random() * 1e6);
    this.on(this.q(".focus-next"), "click", () => { this.idx++; this.render(); });
    this.on(this.q(".focus-edit"), "click", () => (this.editing ? this.finishEdit(false) : this.startEdit()));
    this.on(this.q(".focus-body"), "click", (e) => {
      if (e.target.closest(".focus-pomo")) this.startPomodoro();
      if (e.target.closest(".focus-save")) this.finishEdit(true);
      if (e.target.closest(".focus-cancel")) this.finishEdit(false);
    });
    const read = () => chrome.storage.local.get([CK_TIMER_KEY, "tabOpens", "calRemindQueue"], (o) => {
      this.timer = o[CK_TIMER_KEY] || null;
      this.opens = o.tabOpens?.date === ymd(new Date()) ? o.tabOpens.n : 0;
      this.queue = o.calRemindQueue?.events || [];
      if (!this.editing) this.render();
    });
    read();
    const onStore = (ch, area) => { if (area === "local" && (ch[CK_TIMER_KEY] || ch.tabOpens || ch.calRemindQueue)) read(); };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
  }

  tick(n) { if (!this.editing && n % 5 === 0) { this.idx++; } if (!this.editing) this.render(); }

  messages() {
    const own = (this.cfg.messages || []).filter(Boolean);
    return this.cfg.onlyOwn && own.length ? own : [...FOCUS_MSGS, ...own];
  }

  /** Mensaje según el contexto; si no hay nada especial, uno de la lista. */
  pick() {
    const now = new Date();
    const h = now.getHours(), dow = now.getDay();
    const t = this.timer;
    const left = t && !t.paused && t.end ? Math.max(0, Math.round((t.end - Date.now()) / 60000)) : null;
    if (t?.mode === "pomodoro" && left != null) {
      return t.phase === "work"
        ? { big: `Pomodoro ${t.round}: quedan ${left} min.`, small: "Ni se te ocurra mirar otra cosa hasta que suene.", mood: "work" }
        : { big: "Descanso. Levántate de la silla.", small: `Vuelves al foco en ${left} min. Agua, estirar, mirar lejos.`, mood: "rest" };
    }
    if (h >= 0 && h < 6) return { big: `Son las ${fmtHM(h, now.getMinutes())}.`, small: "Lo que sea, mañana. Ahora a dormir.", mood: "rest" };
    if ((dow === 0 || dow === 6) && !this.cfg.weekendWork) return { big: `Es ${dow === 0 ? "domingo" : "sábado"}.`, small: "¿Qué haces aquí? Sal a correr. 🏃", mood: "rest" };
    const next = (this.queue || []).filter((e) => e.start > Date.now()).sort((a, b) => a.start - b.start)[0];
    if (next) {
      const m = Math.round((next.start - Date.now()) / 60000);
      if (m <= 10) return { big: `«${next.title}» en ${m} min.`, small: "Cierra lo que tengas y prepárate.", mood: "meet" };
      if (m >= 25 && m <= 120 && this.idx % 3 === 0) return { big: `${m} min hasta «${next.title}».`, small: "Da para un bloque de foco. Empieza ya.", mood: "work" };
    }
    if (this.opens >= 15 && this.idx % 2 === 0) return { big: `Pestaña nueva nº ${this.opens} de hoy.`, small: "¿Seguro que necesitabas abrir otra?", mood: "nag" };
    const list = this.messages();
    return { big: list[this.idx % list.length], small: h >= 19 ? "Y luego, a desconectar de verdad." : h < 10 ? "La mañana es la mejor hora para lo difícil." : "", mood: "" };
  }

  render() {
    if (this.editing) return;
    const m = this.pick();
    const t = this.timer;
    const running = t && t.end && !t.paused;
    this.q(".focus-body").innerHTML = `
      <div class="focus-msg ${m.mood ? `is-${m.mood}` : ""}">
        <p class="focus-big">${esc(m.big)}</p>
        ${m.small ? `<p class="focus-small">${esc(m.small)}</p>` : ""}
      </div>
      <div class="focus-foot">
        ${running ? "" : `<button class="btn btn-primary sm focus-pomo">🍅 Empezar pomodoro</button>`}
        <span class="focus-opens" title="Pestañas nuevas abiertas hoy">${this.opens ? `${this.opens} pestañas hoy` : ""}</span>
      </div>`;
  }

  startPomodoro() {
    const pomo = { ...CK_POMO, ...(this.cfg.pomo || {}) };
    chrome.storage.local.set({ [CK_TIMER_KEY]: { mode: "pomodoro", pomo, phase: "work", round: 1, start: Date.now(), dur: pomo.work * 60e3, end: Date.now() + pomo.work * 60e3 } });
    toast(`Pomodoro de ${pomo.work} min. A ello. Te aviso al acabar.`);
  }

  startEdit() {
    this.editing = true;
    this.q(".focus-edit").classList.add("is-active");
    this.q(".focus-body").innerHTML = `
      <div class="links-editor">
        <textarea class="links-md focus-md" spellcheck="false" placeholder="Una frase por línea">${esc((this.cfg.messages || []).join("\n"))}</textarea>
        <label class="focus-check"><input type="checkbox" class="focus-only"${this.cfg.onlyOwn ? " checked" : ""} /> Solo mis frases</label>
        <label class="focus-check"><input type="checkbox" class="focus-weekend"${this.cfg.weekendWork ? " checked" : ""} /> Trabajo en fin de semana (sin el mensaje de «¿qué haces aquí?»)</label>
        <div class="links-actions">
          <button class="btn sm focus-cancel">Cancelar</button>
          <button class="btn btn-primary sm focus-save">Guardar</button>
        </div>
      </div>`;
    this.q(".focus-md").focus();
  }

  finishEdit(save) {
    if (save) {
      this.cfg.messages = this.q(".focus-md").value.split("\n").map((s) => s.trim()).filter(Boolean);
      this.cfg.onlyOwn = this.q(".focus-only").checked;
      this.cfg.weekendWork = this.q(".focus-weekend").checked;
      this.save();
    }
    this.editing = false;
    this.q(".focus-edit").classList.remove("is-active");
    this.render();
  }
}

/* ==========================================================================
   Widget: Fichaje (Factorial con la sesión del navegador)
   ========================================================================== */
const fxHM = (min) => { const m = Math.max(0, Math.round(min)); return `${Math.floor(m / 60)} h ${pad(m % 60)}`; };

class FactorialWidget extends Widget {
  template() {
    return `
      <section class="card fx-card" style="--tone: var(--factorial)">
        ${this.head({ title: "Fichaje", iconName: "briefcase", extra: `
          <button class="btn btn-ghost icon-only sm fx-refresh" title="Actualizar">${icon("refresh")}</button>
          <button class="btn btn-ghost icon-only sm fx-edit" title="Ajustes">${icon("pencil")}</button>
          <a class="btn btn-ghost icon-only sm" href="${Factorial.APP}" target="_blank" title="Abrir Factorial">${icon("arrow-up-right")}</a>` })}
        <div class="card-body fx-body"></div>
      </section>`;
  }

  mount() {
    this.on(this.q(".fx-refresh"), "click", () => this.load(true));
    this.on(this.q(".fx-edit"), "click", () => (this.editing ? this.finishEdit(false) : this.startEdit()));
    this.on(this.q(".fx-body"), "click", (e) => {
      if (e.target.closest(".fx-act")) this.act();
      if (e.target.closest(".fx-break")) this.toggleBreak();
      if (e.target.closest(".fx-save")) this.finishEdit(true);
      if (e.target.closest(".fx-cancel")) this.finishEdit(false);
      if (e.target.closest(".fx-setup")) this.startEdit();
    });
  }

  async load(force) {
    if (this.editing) return;
    const body = this.q(".fx-body");
    if (!this.cfg.employeeId) {
      body.innerHTML = emptyState("briefcase", "Fichaje sin configurar", "Pon tu ID de empleado de Factorial.",
        `<button class="btn btn-primary sm fx-setup">Configurar</button>`);
      return;
    }
    if (!this.data) body.innerHTML = skeletonRows(2, false);
    const btn = this.q(".fx-refresh");
    if (force) btn.classList.add("is-spinning");
    try {
      this.data = await Factorial.day(this.cfg.employeeId);
      this.error = null;
    } catch (e) {
      this.error = e;
    } finally { btn.classList.remove("is-spinning"); }
    this.render();
  }

  tick(n) {
    if (this.editing || this.busy) return;
    if (n % 5 === 0 || (this.data && this.data.date !== Factorial.ymdLocal())) this.load();
    else this.render();
  }

  status() {
    const d = this.data;
    const now = Date.now();
    const open = d.open || d.shifts.find((s) => !s.end);
    const onBreak = !!open && open.workable === false;
    const worked = d.shifts.reduce((t, s) => t + (s.workable ? ((s.end ? s.end : now) - s.start) / 60000 : 0), 0)
      + (d.open && d.open.workable && !d.shifts.some((s) => s.id === d.open.id) ? (now - d.open.start) / 60000 : 0);
    return { open, onBreak, worked, contract: d.contractMinutes };
  }

  warning(st) {
    const now = new Date();
    const wd = now.getDay() > 0 && now.getDay() < 6;
    const [rh, rm] = (this.cfg.remindAt || "09:30").split(":").map(Number);
    if (wd && !st.open && !this.data.shifts.length && now.getHours() * 60 + now.getMinutes() >= rh * 60 + rm && st.contract !== 0)
      return "¿Se te ha olvidado fichar la entrada?";
    if (st.open && st.contract && st.worked > st.contract + 60) return "Llevas más de tu jornada: ¿se te olvidó fichar la salida?";
    return "";
  }

  render() {
    if (this.editing) return;
    const body = this.q(".fx-body");
    if (this.error && !this.data) {
      const e = this.error;
      const msg = e.code === "no_session" ? "No hay sesión de Factorial en este navegador."
        : e.code === "network" ? "No se pudo conectar con Factorial." : e.message;
      body.innerHTML = emptyState("alert", "No se pudo cargar el fichaje", msg,
        `<a class="btn btn-primary sm" href="${Factorial.APP}" target="_blank">Abrir Factorial</a>`);
      return;
    }
    if (!this.data) return;
    const st = this.status();
    const warn = this.warning(st);
    const pct = st.contract ? Math.min(100, (st.worked / st.contract) * 100) : 0;
    const label = st.onBreak ? `En pausa${st.open.breakName ? ` (${st.open.breakName})` : ""} desde las ${fmtTime(st.open.start)}`
      : st.open ? `Trabajando desde las ${fmtTime(st.open.start)}` : this.data.shifts.length ? "Fuera (jornada en pausa o cerrada)" : "Sin fichar hoy";
    const confirm = this.confirmUntil > Date.now();
    body.innerHTML = `
      <div class="fx-state ${st.onBreak ? "is-break" : st.open ? "is-in" : ""}${warn ? " is-warn" : ""}">
        <span class="fx-dot"></span><span class="fx-label">${esc(label)}</span>
      </div>
      <div class="fx-time">
        <span class="fx-worked">${fxHM(st.worked)}</span>
        ${st.contract ? `<span class="fx-of">de ${fxHM(st.contract)}</span>` : ""}
      </div>
      ${st.contract ? `<div class="fx-bar"><i style="width:${pct.toFixed(1)}%"></i></div>` : ""}
      ${st.contract && st.worked < st.contract && st.open && !st.onBreak ? `<div class="fx-sub">Sales a las ${fmtTime(new Date(Date.now() + (st.contract - st.worked) * 60000))} si no paras</div>` : ""}
      ${warn ? `<div class="fx-warn">${icon("alert")}<span>${esc(warn)}</span></div>` : ""}
      ${this.data.shifts.length ? `<ul class="fx-shifts">${this.data.shifts.map((s) => `
        <li${s.workable ? "" : ' class="is-break"'}><span>${s.workable ? "" : "☕ "}${fmtTime(s.start)} – ${s.end ? fmtTime(s.end) : "…"}</span><span>${fxHM(((s.end || Date.now()) - s.start) / 60000)}</span></li>`).join("")}</ul>` : ""}
      <div class="fx-foot">
        ${st.open ? `<button class="btn sm fx-break"${this.busy ? " disabled" : ""}>${st.onBreak ? `${icon("resume")} Reanudar` : `${icon("pause")} Pausa`}</button>` : ""}
        ${st.onBreak ? "" : `<button class="btn ${confirm ? "btn-danger" : "btn-primary"} sm fx-act"${this.busy ? " disabled" : ""}>
          ${this.busy ? "Fichando…" : confirm ? `¿Confirmar ${st.open ? "salida" : "entrada"}?` : st.open ? "Fichar salida" : "Fichar entrada"}
        </button>`}
        ${this.error ? `<span class="fx-err" title="${esc(this.error.message)}">${icon("alert")} sin actualizar</span>` : ""}
      </div>`;
  }

  async act() {
    if (this.busy) return;
    if (!(this.confirmUntil > Date.now())) {
      this.confirmUntil = Date.now() + 4000;
      this.render();
      clearTimeout(this.ct);
      this.ct = setTimeout(() => this.render(), 4100);
      return;
    }
    this.confirmUntil = 0;
    const out = !!this.status().open;
    this.busy = true;
    this.render();
    try {
      await (out ? Factorial.clockOut() : Factorial.clockIn());
      toast(out ? "Salida fichada" : "Entrada fichada");
    } catch (e) {
      const msg = e.code === "no_session" ? "No hay sesión de Factorial: entra en Factorial y vuelve a probar."
        : `No se pudo fichar: ${e.message}`;
      toast(msg, "Abrir Factorial", () => window.open(Factorial.APP, "_blank"));
    } finally {
      this.busy = false;
      await this.load();
    }
  }

  async toggleBreak() {
    if (this.busy) return;
    const st = this.status();
    if (!st.open) return;
    this.busy = true;
    this.render();
    try {
      await (st.onBreak ? Factorial.breakEnd() : Factorial.breakStart());
      toast(st.onBreak ? "Pausa terminada: a por ello" : "En pausa");
    } catch (e) {
      const msg = e.code === "no_session" ? "No hay sesión de Factorial: entra en Factorial y vuelve a probar." : `No se pudo ${st.onBreak ? "reanudar" : "pausar"}: ${e.message}`;
      toast(msg, "Abrir Factorial", () => window.open(Factorial.APP, "_blank"));
    } finally {
      this.busy = false;
      await this.load();
    }
  }

  startEdit() {
    this.editing = true;
    this.q(".fx-edit").classList.add("is-active");
    this.q(".fx-body").innerHTML = `
      <div class="links-editor fx-editor">
        <label class="fx-field">ID de empleado
          <input class="fx-emp" type="text" inputmode="numeric" value="${esc(this.cfg.employeeId || "")}" placeholder="p. ej. 123456" />
        </label>
        <div class="pop-hint">Está en la URL de tu perfil de Factorial o en el <code>employeeId</code> de la petición <code>ClockInWidget</code> (DevTools → Network).</div>
        <label class="fx-field">Avisar si no has fichado a las
          ${timeFieldHtml("fx-remind", this.cfg.remindAt || "09:30")}
        </label>
        <div class="links-actions">
          <button class="btn sm fx-cancel">Cancelar</button>
          <button class="btn btn-primary sm fx-save">Guardar</button>
        </div>
      </div>`;
    this.q(".fx-emp").focus();
  }

  finishEdit(save) {
    if (save) {
      this.cfg.employeeId = this.q(".fx-emp").value.replace(/\D/g, "");
      this.cfg.remindAt = this.q(".fx-remind").value || "09:30";
      this.save();
      this.data = null;
    }
    this.editing = false;
    this.q(".fx-edit").classList.remove("is-active");
    this.load();
  }
}

/* ==========================================================================
   Widget: Spotify (Web API: sonando ahora, controles, ❤️, playlists, recientes)
   ========================================================================== */
const spMs = (ms) => { const s = Math.max(0, Math.floor((ms || 0) / 1000)); return `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const spImg = (images, min = 64) => {
  const list = (images || []).filter((i) => i?.url);
  return (list.slice().sort((a, b) => (a.width || 0) - (b.width || 0)).find((i) => (i.width || 0) >= min) || list[0])?.url || "";
};

class SpotifyWidget extends Widget {
  template() {
    return `
      <section class="card sp-card" style="--tone: var(--spotify)">
        ${this.head({ title: "Spotify", iconName: "music", extra: `
          <button class="btn btn-ghost icon-only sm sp-refresh" title="Actualizar">${icon("refresh")}</button>
          <a class="btn btn-ghost icon-only sm" href="https://open.spotify.com" target="_blank" title="Abrir Spotify">${icon("arrow-up-right")}</a>` })}
        <div class="card-body sp-body"></div>
      </section>`;
  }

  mount() {
    this.lists = {};
    this.on(this.q(".sp-refresh"), "click", () => { this.lists = {}; this.load(true); });
    this.on(this.q(".sp-body"), "click", (e) => this.onClick(e));
    const onStore = (ch, area) => { if (area === "local" && (ch[Spotify.KEY] || ch[Spotify.TOKEN_KEY]?.newValue?.refresh !== ch[Spotify.TOKEN_KEY]?.oldValue?.refresh)) this.load(); };
    chrome.storage.onChanged.addListener(onStore);
    this.listeners.push(() => chrome.storage.onChanged.removeListener(onStore));
    // Progreso cada segundo y sondeo cada 10 s con la pestaña visible
    this.secs = 0;
    const iv = setInterval(() => {
      if (document.hidden || !this.pb) return;
      this.updateProgress();
      if (++this.secs % 10 === 0 || this.progressMs() >= (this.pb.item?.duration_ms || Infinity)) this.refreshPlayback();
    }, 1000);
    this.listeners.push(() => clearInterval(iv));
    this.on(document, "visibilitychange", () => { if (!document.hidden) this.refreshPlayback(); });
  }

  async load(force) {
    const body = this.q(".sp-body");
    const cfg = await Spotify.config();
    if (!cfg.clientId) {
      body.innerHTML = emptyState("music", "Spotify sin configurar", "Pon el Client ID de tu app de Spotify en Opciones.",
        `<a class="btn btn-primary sm" href="options.html#spotify" target="_blank">Configurar</a>`);
      return;
    }
    if (!(await Spotify.loggedIn())) {
      body.innerHTML = emptyState("music", "Conecta tu cuenta de Spotify", "Se abre el login de Spotify una vez.",
        `<button class="btn btn-primary sm sp-login">Conectar Spotify</button>`);
      return;
    }
    if (!this.pb && !this.loaded) body.innerHTML = skeletonRows(3, true);
    const btn = this.q(".sp-refresh");
    if (force) btn.classList.add("is-spinning");
    try {
      await this.refreshPlayback(true);
      this.loaded = true;
      this.loadList(this.cfg.tab || "playlists");
    } catch (e) {
      this.fail(e);
    } finally { btn.classList.remove("is-spinning"); }
  }

  tick() { if (!document.hidden) this.refreshPlayback(); }

  async refreshPlayback(throwErr) {
    try {
      const pb = await Spotify.playback();
      this.pb = pb ? { ...pb, fetchedAt: Date.now() } : null;
      const id = pb?.item?.type === "track" ? pb.item.id : null;
      if (id && id !== this.savedFor) {
        this.savedFor = id;
        this.saved = await Spotify.isSaved(id).catch(() => null);
      }
      this.error = null;
      this.render();
    } catch (e) {
      if (throwErr) throw e;
      if (e.code === "not_logged") this.load();
    }
  }

  async loadList(tab) {
    const L = this.lists[tab];
    if (L && Date.now() - L.at < 5 * 60e3) return this.render();
    try {
      const items = tab === "recent" ? await Spotify.recent(15) : await Spotify.playlists(30);
      this.lists[tab] = { at: Date.now(), items };
    } catch (e) {
      this.lists[tab] = { at: Date.now(), items: [], error: e.message };
    }
    this.render();
  }

  fail(e) {
    const msg = e.code === "auth" ? `Error de login: ${e.message}` : e.code === "network" ? "No se pudo conectar con Spotify." : e.message;
    this.q(".sp-body").innerHTML = emptyState("alert", "No se pudo cargar Spotify", msg,
      `<button class="btn sm sp-login">Volver a conectar</button>`);
  }

  progressMs() {
    const p = this.pb;
    if (!p) return 0;
    return Math.min(p.item?.duration_ms || 0, (p.progress_ms || 0) + (p.is_playing ? Date.now() - p.fetchedAt : 0));
  }

  updateProgress() {
    const dur = this.pb?.item?.duration_ms || 0;
    const cur = this.progressMs();
    const bar = this.q(".sp-bar i");
    if (bar) bar.style.width = `${dur ? (cur / dur) * 100 : 0}%`;
    const c = this.q(".sp-cur");
    if (c) c.textContent = spMs(cur);
  }

  render() {
    const body = this.q(".sp-body");
    if (!this.loaded && !this.pb) return;
    const p = this.pb, it = p?.item;
    const tab = this.cfg.tab || "playlists";
    const isTrack = it?.type === "track";
    const sub = it ? (isTrack ? it.artists.map((a) => a.name).join(", ") : it.show?.name || "") : "";
    const art = it ? spImg(isTrack ? it.album?.images : it.images || it.show?.images, 120) : "";
    const L = this.lists[tab];
    const listHtml = !L ? `<div class="sp-empty">Cargando…</div>` : L.error ? `<div class="sp-empty">${esc(L.error)}</div>`
      : !L.items.length ? `<div class="sp-empty">${tab === "recent" ? "Sin escuchas recientes" : "Sin playlists"}</div>`
      : L.items.map((x) => {
        if (tab === "recent") {
          const t = x.track;
          return `<li class="sp-item" data-uri="${esc(t.uri)}" title="Reproducir">
            <img src="${esc(spImg(t.album?.images, 48))}" alt="" loading="lazy" />
            <span class="sp-item-text"><b>${esc(t.name)}</b><small>${esc(t.artists.map((a) => a.name).join(", "))} · ${esc(relTime(new Date(x.played_at).getTime()))}</small></span>
          </li>`;
        }
        return `<li class="sp-item" data-context="${esc(x.uri)}" title="Reproducir">
          <img src="${esc(spImg(x.images, 48))}" alt="" loading="lazy" />
          <span class="sp-item-text"><b>${esc(x.name)}</b><small>${x.tracks?.total ?? x.items?.total ?? ""} canciones${x.owner?.display_name ? ` · ${esc(x.owner.display_name)}` : ""}</small></span>
        </li>`;
      }).join("");
    body.innerHTML = `
      ${it ? `
        <div class="sp-now">
          ${art ? `<img class="sp-art" src="${esc(art)}" alt="" />` : `<span class="sp-art sp-art-empty">${icon("music")}</span>`}
          <div class="sp-meta">
            <a class="sp-title" href="${esc(it.external_urls?.spotify || "#")}" target="_blank" title="${esc(it.name)}">${esc(it.name)}</a>
            <div class="sp-artist" title="${esc(sub)}">${esc(sub)}</div>
            ${p.device?.name ? `<div class="sp-device">${icon("play", "icon")} ${esc(p.device.name)}</div>` : ""}
          </div>
          ${isTrack ? `<button class="btn btn-ghost icon-only sp-like${this.saved ? " is-on" : ""}" title="${this.saved ? "Quitar de Me gusta" : "Me gusta"}">${icon("heart")}</button>` : ""}
        </div>
        <div class="sp-prog"><span class="sp-cur">${spMs(this.progressMs())}</span><div class="sp-bar"><i></i></div><span>${spMs(it.duration_ms)}</span></div>
        <div class="sp-ctrls">
          <button class="btn btn-ghost icon-only sp-prev" title="Anterior">${icon("skip-back")}</button>
          <button class="btn btn-primary icon-only sp-toggle" title="${p.is_playing ? "Pausa" : "Reproducir"}">${icon(p.is_playing ? "pause" : "resume")}</button>
          <button class="btn btn-ghost icon-only sp-next" title="Siguiente">${icon("skip-forward")}</button>
        </div>` : `
        <div class="sp-idle">${icon("music")}<span>Nada sonando. Elige algo abajo o abre Spotify en algún dispositivo.</span></div>`}
      <div class="toggle-mini sp-tabs" role="group">
        <button data-tab="playlists" class="${tab === "playlists" ? "is-active" : ""}">Playlists</button>
        <button data-tab="recent" class="${tab === "recent" ? "is-active" : ""}">Recientes</button>
      </div>
      <ul class="sp-list">${listHtml}</ul>`;
    this.updateProgress();
  }

  async act(fn, optimistic) {
    if (optimistic) { optimistic(); this.render(); }
    try {
      await fn();
    } catch (e) {
      toast(e.code === "no_device" ? "Abre Spotify en algún dispositivo (PC, móvil…) y vuelve a probar."
        : e.code === "premium" ? "Esta acción necesita Spotify Premium."
        : `Spotify: ${e.message}`);
    }
    setTimeout(() => this.refreshPlayback(), 500);
  }

  onClick(e) {
    const t = e.target;
    if (t.closest(".sp-login")) {
      Spotify.login().then(() => { this.lists = {}; this.load(); }).catch((err) => toast(`No se pudo conectar: ${err.message}`));
      return;
    }
    const tabBtn = t.closest(".sp-tabs [data-tab]");
    if (tabBtn) { this.cfg.tab = tabBtn.dataset.tab; this.save(); this.render(); this.loadList(this.cfg.tab); return; }
    if (t.closest(".sp-toggle")) {
      const playing = this.pb?.is_playing;
      return this.act(() => (playing ? Spotify.pause() : Spotify.play()), () => {
        if (!this.pb) return;
        this.pb.progress_ms = this.progressMs();
        this.pb.fetchedAt = Date.now();
        this.pb.is_playing = !playing;
      });
    }
    if (t.closest(".sp-next")) return this.act(() => Spotify.next());
    if (t.closest(".sp-prev")) return this.act(() => Spotify.previous());
    if (t.closest(".sp-like")) {
      const id = this.pb?.item?.id;
      if (!id) return;
      const was = this.saved;
      return this.act(() => (was ? Spotify.unsave(id) : Spotify.save(id)), () => { this.saved = !was; });
    }
    const bar = t.closest(".sp-bar");
    if (bar && this.pb?.item) {
      const r = bar.getBoundingClientRect();
      const ms = ((e.clientX - r.left) / r.width) * this.pb.item.duration_ms;
      return this.act(() => Spotify.seek(ms), () => { this.pb.progress_ms = ms; this.pb.fetchedAt = Date.now(); });
    }
    const item = t.closest(".sp-item");
    if (item) {
      const body = item.dataset.context ? { context_uri: item.dataset.context } : { uris: [item.dataset.uri] };
      return this.act(() => Spotify.play(body));
    }
  }
}

/* ==========================================================================
   Widget: ¿Despliego hoy? (política: ni viernes, ni desde las 13:00,
   ni festivos ni vísperas de festivo; festivos de date.nager.at + propios)
   ========================================================================== */
const DEPLOY_REGIONS = [["", "Solo nacionales"], ["ES-AN", "Andalucía"], ["ES-AR", "Aragón"], ["ES-AS", "Asturias"], ["ES-IB", "Baleares"],
  ["ES-CN", "Canarias"], ["ES-CB", "Cantabria"], ["ES-CL", "Castilla y León"], ["ES-CM", "Castilla-La Mancha"], ["ES-CT", "Cataluña"],
  ["ES-EX", "Extremadura"], ["ES-GA", "Galicia"], ["ES-RI", "La Rioja"], ["ES-MD", "Madrid"], ["ES-MC", "Murcia"], ["ES-NC", "Navarra"],
  ["ES-PV", "País Vasco"], ["ES-VC", "C. Valenciana"], ["ES-CE", "Ceuta"], ["ES-ML", "Melilla"]];
const DEPLOY_MSGS = {
  yes: ["Sí. Con el rollback a mano, por si acaso.", "Adelante, valiente. 🚀", "Hay ventana. Aprovéchala.", "Dale. Y avisa en el canal.",
    "Sí. Luego mira Grafana un rato, que no cuesta nada.", "Todo en verde. De momento.", "Ship it. Los astros están de tu parte.",
    "Sí, pero que sea una PR pequeñita.", "Venga. Hoy es buen día para romper cosas (y arreglarlas).", "Despliega. El on-call te lo agradecerá… o no."],
  soon: ["Sí, pero rapidito: quedan {left}.", "Corre, que se cierra la ventana en {left}.", "Tic tac: {left} para las {cut}.", "Si no está ya en la pipeline, olvídalo. Quedan {left}."],
  friday: ["Es viernes. Ni se te ocurra.", "Viernes = modo solo lectura.", "¿Quieres pasar el finde en un incidente? Pues eso.",
    "Los viernes no se toca pro. Es ley.", "Hoy se hacen PRs, no despliegues.", "Deja que el lunes-tú se encargue."],
  late: ["Pasadas las {cut}. Mañana será otro día.", "Ventana cerrada. Commit y a comer.", "Ya no. Deja la PR lista para mañana.",
    "Las {cut} han pasado. El pipeline está de siesta.", "Demasiado tarde. Nadie quiere un incidente a media tarde."],
  weekend: ["Es fin de semana. Cierra el portátil.", "¿{day}? Fuera de aquí.", "Hoy ni pro ni pre. Sal a correr.", "Fin de semana: el único deploy permitido es al sofá."],
  holiday: ["Es festivo ({name}). ¿Qué haces aquí?", "{name}. Hoy no se despliega ni se mira Slack.", "Festivo. Si estás leyendo esto, tienes un problema."],
  eve: ["Mañana es festivo ({name}). Nadie quiere un incidente en puente.", "Víspera de {name}. Las prisas, para otro día.",
    "Mañana no hay nadie para arreglarlo ({name}). Ni lo pienses."]
};

const Holidays = {
  async year(y, region) {
    const key = `holidays|ES|${y}`;
    const st = (await chrome.storage.local.get(key))[key];
    let list = st && Date.now() - st.at < 30 * 864e5 ? st.list : null;
    if (!list) {
      try {
        const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${y}/ES`);
        if (!r.ok) throw new Error(r.status);
        list = (await r.json()).map((h) => ({ date: h.date, name: h.localName, counties: h.global ? null : h.counties || [] }));
        await chrome.storage.local.set({ [key]: { at: Date.now(), list } });
      } catch (_) { list = st?.list || []; }
    }
    return list.filter((h) => !h.counties || (region && h.counties.includes(region)));
  }
};

class DeployWidget extends Widget {
  template() {
    return `
      <section class="card dp-card">
        ${this.head({ title: "¿Despliego hoy?", iconName: "rocket", extra: `
          <button class="btn btn-ghost icon-only sm dp-next" title="Otra frase">${icon("refresh")}</button>
          <button class="btn btn-ghost icon-only sm dp-edit" title="Ajustes">${icon("pencil")}</button>` })}
        <div class="card-body dp-body"></div>
      </section>`;
  }

  mount() {
    this.seed = Math.floor(Math.random() * 1e6); // frase nueva en cada pestaña
    this.on(this.q(".dp-next"), "click", () => { this.seed++; this.render(); });
    this.on(this.q(".dp-edit"), "click", () => (this.editing ? this.finishEdit(false) : this.startEdit()));
    this.on(this.q(".dp-body"), "click", (e) => {
      if (e.target.closest(".dp-save")) this.finishEdit(true);
      if (e.target.closest(".dp-cancel")) this.finishEdit(false);
    });
  }

  async load() {
    const y = new Date().getFullYear();
    const region = this.cfg.region ?? "ES-MD";
    const [a, b] = await Promise.all([Holidays.year(y, region), Holidays.year(y + 1, region)]);
    const own = (this.cfg.extra || "").split("\n").map((l) => l.trim().match(/^(\d{4}-\d{2}-\d{2})\s*(.*)$/)).filter(Boolean)
      .map((m) => ({ date: m[1], name: m[2] || "Festivo local" }));
    this.hol = new Map([...a, ...b, ...own].map((h) => [h.date, h.name]));
    this.render();
  }

  tick() { if (!this.editing) this.render(); }

  cutMin() { const [h, m] = (this.cfg.cutoff || "13:00").split(":").map(Number); return h * 60 + (m || 0); }

  /** Motivo por el que un día (00:00) no admite despliegues, o "" si sí. */
  dayBlock(d) {
    const dow = d.getDay();
    const name = this.hol?.get(ymd(d));
    if (name) return { kind: "holiday", name };
    if (dow === 0 || dow === 6) return { kind: "weekend" };
    if (dow === 5) return { kind: "friday" };
    const nextName = this.hol?.get(ymd(addDays(d, 1)));
    if (nextName) return { kind: "eve", name: nextName };
    return null;
  }

  verdict() {
    const now = new Date();
    const mins = now.getHours() * 60 + now.getMinutes();
    const cut = this.cutMin();
    const block = this.dayBlock(startOfDay(0));
    if (block) return block;
    if (mins >= cut) return { kind: "late" };
    const left = cut - mins;
    return left <= 60 ? { kind: "soon", left } : { kind: "yes", left };
  }

  nextWindow() {
    for (let i = 1; i <= 30; i++) {
      const d = startOfDay(i);
      if (!this.dayBlock(d)) return d;
    }
    return null;
  }

  render() {
    if (this.editing) return;
    const v = this.verdict();
    const cutS = fmtHMs(this.cfg.cutoff || "13:00");
    const pool = DEPLOY_MSGS[v.kind];
    const leftS = v.left != null ? (v.left >= 60 ? `${Math.floor(v.left / 60)} h ${pad(v.left % 60)} min` : `${v.left} min`) : "";
    const msg = pool[this.seed % pool.length].replace(/{left}/g, leftS).replace(/{cut}/g, cutS).replace(/{name}/g, v.name || "")
      .replace(/{day}/g, capitalize(new Date().toLocaleDateString(LOCALE, { weekday: "long" })));
    const ok = v.kind === "yes" || v.kind === "soon";
    const reason = { yes: `Ventana abierta hasta las ${cutS} (quedan ${leftS})`, soon: `Se cierra a las ${cutS}`, friday: "Viernes: no se despliega",
      late: `A partir de las ${cutS} no se despliega`, weekend: "Fin de semana", holiday: `Festivo: ${v.name}`, eve: `Víspera de festivo: ${v.name}` }[v.kind];
    const nw = ok ? null : this.nextWindow();
    const nwS = nw ? (ymd(nw) === ymd(startOfDay(1)) ? "mañana" : nw.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "short" }).replace(".", "")) : "";
    const card = this.q(".dp-card");
    card.classList.remove("is-yes", "is-soon", "is-no");
    card.classList.add(v.kind === "yes" ? "is-yes" : v.kind === "soon" ? "is-soon" : "is-no");
    this.q(".dp-body").innerHTML = `
      <div class="dp-answer">${ok ? (v.kind === "soon" ? "SÍ…" : "SÍ") : "NO"}</div>
      <div class="dp-msg">${esc(msg)}</div>
      <div class="dp-foot">
        <span>${esc(reason)}</span>
        ${nwS ? `<span>Próxima ventana: <b>${esc(nwS)}</b> (hasta las ${esc(cutS)})</span>` : ""}
      </div>`;
  }

  startEdit() {
    this.editing = true;
    this.q(".dp-edit").classList.add("is-active");
    const region = this.cfg.region ?? "ES-MD";
    this.q(".dp-body").innerHTML = `
      <div class="links-editor dp-editor">
        <label class="fx-field">Comunidad (festivos autonómicos)
          <select class="dp-region">${DEPLOY_REGIONS.map(([v, l]) => `<option value="${v}"${v === region ? " selected" : ""}>${l}</option>`).join("")}</select>
        </label>
        <label class="fx-field">Hora límite
          ${timeFieldHtml("dp-cut", this.cfg.cutoff || "13:00")}
        </label>
        <label class="fx-field">Festivos propios (locales, de empresa…), uno por línea: <code>AAAA-MM-DD Nombre</code>
          <textarea class="links-md dp-extra" spellcheck="false" placeholder="2026-05-15 San Isidro&#10;2026-11-09 La Almudena">${esc(this.cfg.extra || "")}</textarea>
        </label>
        <div class="links-actions">
          <button class="btn sm dp-cancel">Cancelar</button>
          <button class="btn btn-primary sm dp-save">Guardar</button>
        </div>
      </div>`;
  }

  finishEdit(save) {
    if (save) {
      this.cfg.region = this.q(".dp-region").value;
      this.cfg.cutoff = this.q(".dp-cut").value || "13:00";
      this.cfg.extra = this.q(".dp-extra").value.trim();
      this.save();
    }
    this.editing = false;
    this.q(".dp-edit").classList.remove("is-active");
    this.load();
  }
}

/* ==========================================================================
   Widget: Chats pendientes (Google Chat + IA local de Chrome)
   ========================================================================== */
const CHAT_KIND = { question: ["Te preguntan", 0], mention: ["Mención", 0], dm: ["Directo", 1], group: ["Grupo", 2] };

class ChatPendingWidget extends Widget {
  template() {
    return `
      <section class="card cp-card" style="--tone: var(--cal)">
        ${this.head({ title: "Chats pendientes", iconName: "message", extra: `
          <button class="btn btn-ghost icon-only sm cp-refresh" title="Actualizar">${icon("refresh")}</button>
          <button class="btn btn-ghost icon-only sm cp-edit" title="Chats ocultos">${icon("pencil")}</button>
          <a class="btn btn-ghost icon-only sm cp-open" href="https://chat.google.com" target="_blank" title="Abrir Google Chat">${icon("arrow-up-right")}</a>` })}
        <div class="card-body cp-body"></div>
      </section>`;
  }

  mount() {
    this.on(this.q(".cp-refresh"), "click", () => this.load(true));
    this.on(this.q(".cp-edit"), "click", () => (this.editing ? this.finishEdit(false) : this.startEdit()));
    this.on(this.q(".cp-body"), "click", (e) => this.onClick(e));
    const iv = setInterval(() => { if (!document.hidden && !this.editing) this.load(); }, 2 * 60e3);
    this.listeners.push(() => clearInterval(iv));
  }

  acc() {
    const all = state.accounts || [];
    return all.find((a) => a.id === this.cfg.accId) || all.find((a) => !/@(gmail|googlemail)\.com$/i.test(a.email)) || null;
  }

  async load(force) {
    if (this.editing || this.busy) return;
    const body = this.q(".cp-body");
    const acc = this.acc();
    if (!acc) {
      body.innerHTML = emptyState("message", "Sin cuenta de Workspace", "Conecta tu cuenta de empresa: la API de Chat no funciona con Gmail personal.");
      return;
    }
    this.busy = true;
    const btn = this.q(".cp-refresh");
    if (force) btn.classList.add("is-spinning");
    if (!this.items && !this.err) body.innerHTML = skeletonRows(3, true);
    try {
      const raw = await ChatPending.collect(acc, { excluded: (this.cfg.excluded || []).map((x) => x.key) });
      this.aiState = await ChatPending.aiStatus();
      const { ai, items } = await ChatPending.enrich(raw);
      this.ai = ai;
      items.sort((a, b) => CHAT_KIND[a.kind][1] - CHAT_KIND[b.kind][1] || a.oldest - b.oldest);
      this.items = items;
      this.err = null;
      this.brief = ai ? await ChatPending.briefing(items) : "";
      this.at = Date.now();
    } catch (e) {
      this.err = e;
    } finally {
      this.busy = false;
      btn.classList.remove("is-spinning");
    }
    this.render();
  }

  tick() { this.render(); }

  errorHtml(e) {
    const m = e.apiMessage || e.message || "";
    if (e.code === "scope_denied" || e.code === "needs_auth")
      return emptyState("message", "Falta permiso para leer Chat", "Se pide una vez: lectura de chats, mensajes, miembros y estado de lectura.",
        `<button class="btn btn-primary sm cp-grant">Dar permiso</button>`);
    if (e.status === 403 && /has not been used|disabled/i.test(m))
      return emptyState("alert", "Google Chat API sin activar", "Actívala en el proyecto de Google Cloud de la extensión.",
        `<a class="btn btn-primary sm" href="https://console.cloud.google.com/apis/library/chat.googleapis.com" target="_blank">Activar</a>`);
    return emptyState("alert", "No se pudo leer Chat", m || `HTTP ${e.status || ""}`, `<button class="btn sm cp-retry">Reintentar</button>`);
  }

  render() {
    if (this.editing) return;
    const body = this.q(".cp-body");
    if (this.err && !this.items) { body.innerHTML = this.errorHtml(this.err); return; }
    if (!this.items) return;
    this.setCount(this.items.length, "Conversaciones pendientes");
    const aiNote = this.ai ? "" : this.aiState === "downloadable" || this.aiState === "downloading"
      ? `<button class="btn btn-ghost sm cp-ai">${icon("download")} Activar resumen con IA local</button>`
      : `<span class="cp-ai-off" title="Chrome no ofrece su IA integrada (Gemini Nano) en este equipo">Sin IA local: se muestra el último mensaje</span>`;
    body.innerHTML = `
      ${this.brief ? `<div class="cp-brief">${icon("target")}<span>${esc(this.brief)}</span></div>` : ""}
      ${this.items.length ? `<ul class="cp-list">${this.items.map((it) => {
        const [label] = CHAT_KIND[it.kind];
        return `<li class="cp-item is-${it.kind}" data-key="${esc(it.key)}">
          <a class="cp-link" href="${esc(withAuthUser(it.url, this.acc()))}" target="_blank" rel="noopener">
            <span class="cp-av" style="--h:${hueFor(it.title)}">${esc((it.title.match(/\p{L}/u) || ["?"])[0].toUpperCase())}</span>
            <span class="cp-main">
              <span class="cp-top"><b class="cp-title">${esc(it.title)}</b><span class="cp-chip">${label}${it.count > 1 ? ` · ${it.count}` : ""}</span><span class="cp-time">${esc(relTime(it.oldest))}</span></span>
              <span class="cp-line">${esc(it.line || it.lastText)}</span>
            </span>
          </a>
          <button class="btn btn-ghost icon-only sm cp-hide" title="No mostrar este chat">${icon("eye-off")}</button>
        </li>`;
      }).join("")}</ul>` : emptyState("check-circle", "Nada pendiente en Chat", "Ni sin leer, ni menciones, ni preguntas esperando.")}
      <div class="cp-foot">${aiNote}${this.err ? `<span class="cp-stale" title="${esc(this.err.apiMessage || this.err.message || "")}">${icon("alert")} sin actualizar</span>` : ""}<span class="cp-at">${this.at ? `Actualizado ${esc(relTime(this.at))}` : ""}</span></div>`;
  }

  async onClick(e) {
    if (e.target.closest(".cp-grant")) {
      try { await ChatPending.grant(this.acc()); this.err = null; this.load(true); } catch (err) { toast(`Sin permiso: ${err.apiMessage || err.message}`); }
      return;
    }
    if (e.target.closest(".cp-retry")) return this.load(true);
    if (e.target.closest(".cp-ai")) {
      const b = e.target.closest(".cp-ai");
      b.disabled = true;
      try {
        await ChatPending.aiSession((p) => { b.textContent = `Descargando modelo… ${Math.round(p * 100)} %`; });
        toast("IA local lista");
        this.load(true);
      } catch (err) { b.disabled = false; toast(`No se pudo activar la IA: ${err.message}`); }
      return;
    }
    const hide = e.target.closest(".cp-hide");
    if (hide) {
      const li = hide.closest("[data-key]");
      const it = this.items.find((x) => x.key === li.dataset.key);
      this.cfg.excluded = [...(this.cfg.excluded || []), { key: it.key, title: it.title }];
      this.save();
      this.items = this.items.filter((x) => x.key !== it.key);
      this.render();
      toast(`«${it.title}» oculto`, "Deshacer", () => {
        this.cfg.excluded = (this.cfg.excluded || []).filter((x) => x.key !== it.key);
        this.save();
        this.load(true);
      });
      return;
    }
    if (e.target.closest(".cp-save")) this.finishEdit(true);
    if (e.target.closest(".cp-cancel")) this.finishEdit(false);
  }

  startEdit() {
    this.editing = true;
    this.q(".cp-edit").classList.add("is-active");
    const ex = this.cfg.excluded || [];
    const accs = (state.accounts || []).filter((a) => !/@(gmail|googlemail)\.com$/i.test(a.email));
    this.q(".cp-body").innerHTML = `
      <div class="links-editor cp-editor">
        ${accs.length > 1 ? `<label class="fx-field">Cuenta de Workspace
          <select class="cp-acc">${accs.map((a) => `<option value="${esc(a.id)}"${a.id === this.acc()?.id ? " selected" : ""}>${esc(a.email)}</option>`).join("")}</select></label>` : ""}
        <div class="fx-field">Chats ocultos (desmarca para volver a verlos)</div>
        ${ex.length ? ex.map((x, i) => `<label class="focus-check"><input type="checkbox" class="cp-ex" data-i="${i}" checked /> ${esc(x.title)}</label>`).join("") : '<div class="pop-hint">Ninguno. Usa el ojo tachado de cada fila para ocultar un chat.</div>'}
        <div class="links-actions">
          <button class="btn sm cp-cancel">Cancelar</button>
          <button class="btn btn-primary sm cp-save">Guardar</button>
        </div>
      </div>`;
  }

  finishEdit(save) {
    if (save) {
      const keep = new Set([...this.qa(".cp-ex")].filter((c) => c.checked).map((c) => +c.dataset.i));
      this.cfg.excluded = (this.cfg.excluded || []).filter((_, i) => keep.has(i));
      const acc = this.q(".cp-acc");
      if (acc) this.cfg.accId = acc.value;
      this.save();
    }
    this.editing = false;
    this.q(".cp-edit").classList.remove("is-active");
    this.items = null;
    this.load(true);
  }
}

/* ==========================================================================
   Widget: Divisor (separador de secciones con título opcional)
   ========================================================================== */
const DIV_TONES = ["text-3", "accent", "cal", "tasks", "mail", "links", "focus", "garmin", "wind"];
const DIV_STYLES = [["line", "Línea"], ["dashed", "Discontinua"], ["dots", "Puntos"], ["none", "Sin línea"]];

class DividerWidget extends Widget {
  template() {
    const id = this.id;
    return `
      <section class="card divider-card drag-handle">
        <span class="div-line"></span>
        <span class="div-text"></span>
        <span class="div-line"></span>
        <span class="div-tools">
          <button class="btn btn-ghost icon-only sm" data-popover="${id}-div" aria-haspopup="true" aria-expanded="false" title="Ajustes del divisor">${icon("sliders")}</button>
          ${this.menu()}
        </span>
        <div class="popover popover-end div-pop" id="${id}-div" hidden>
          <div class="pop-label">Título</div>
          <div class="pop-search"><input class="div-input" type="text" placeholder="Sin título (solo línea)" maxlength="80" spellcheck="false" /></div>
          <div class="pop-label">Línea</div>
          <div class="toggle-mini div-style" role="group">${DIV_STYLES.map(([k, l]) => `<button data-style="${k}">${l}</button>`).join("")}</div>
          <div class="pop-label">Alineación</div>
          <div class="toggle-mini div-align" role="group"><button data-align="left">Izquierda</button><button data-align="center">Centro</button><button data-align="right">Derecha</button></div>
          <div class="pop-label">Color</div>
          <div class="div-tones">${DIV_TONES.map((t) => `<button class="div-tone" data-tone="${t}" style="--sw: var(--${t})"></button>`).join("")}</div>
        </div>
      </section>`;
  }

  mount() {
    const input = this.q(".div-input");
    this.on(input, "input", () => {
      this.cfg.text = input.value.trim();
      this.render();
      clearTimeout(this.st);
      this.st = setTimeout(() => this.save(), 400);
    });
    this.on(input, "keydown", (e) => { if (e.key === "Enter") closePopovers(); });
    this.on(this.q(".div-pop"), "click", (e) => {
      const b = e.target.closest("[data-style],[data-align],[data-tone]");
      if (!b) return;
      Object.assign(this.cfg, b.dataset.style ? { style: b.dataset.style } : b.dataset.align ? { align: b.dataset.align } : { tone: b.dataset.tone });
      this.render();
      this.save();
    });
    this.render();
  }

  render() {
    const c = this.cfg;
    const style = c.style || "line", align = c.align || "left", tone = c.tone || "text-3";
    const card = this.q(".divider-card");
    card.className = `card divider-card drag-handle is-${style} is-${align}${c.text ? "" : " is-empty"}`;
    card.style.setProperty("--tone", `var(--${tone})`);
    this.q(".div-text").textContent = c.text || "";
    const input = this.q(".div-input");
    if (document.activeElement !== input) input.value = c.text || "";
    this.qa(".div-style [data-style]").forEach((b) => b.classList.toggle("is-active", b.dataset.style === style));
    this.qa(".div-align [data-align]").forEach((b) => b.classList.toggle("is-active", b.dataset.align === align));
    this.qa(".div-tone").forEach((b) => b.classList.toggle("is-active", b.dataset.tone === tone));
  }
}

const WIDGET_TYPES = {
  focus: { cls: FocusWidget, title: "You should be working", desc: "Mensajes para no desconcentrarte (y pomodoro rápido)", icon: "target", w: 3, h: 4, minW: 2, minH: 3 },
  clock: { cls: ClockWidget, title: "Hora", desc: "Reloj digital o analógico, husos horarios, sol y luna", icon: "clock", w: 3, h: 5, minW: 2, minH: 3 },
  weather: { cls: WeatherWidget, title: "Clima", desc: "Temperatura y previsión por horas", icon: "cloud-sun", w: 3, h: 5, minW: 2, minH: 4 },
  agenda: { cls: AgendaWidget, title: "Agenda", desc: "Timeline del día de tus calendarios", icon: "calendar", w: 3, h: 8, minW: 2, minH: 4 },
  mail: { cls: MailWidget, title: "Correo", desc: "Bandeja de entrada de tus cuentas", icon: "mail", w: 5, h: 8, minW: 3, minH: 3 },
  tasks: { cls: TasksWidget, title: "Tareas", desc: "Lista de Google Tasks editable", icon: "check-circle", w: 4, h: 8, minW: 3, minH: 3 },
  jira: { cls: JiraWidget, title: "Jira", desc: "Tus tickets asignados (API token)", icon: "ticket", w: 4, h: 8, minW: 3, minH: 3 },
  prs: { cls: PRWidget, title: "Pull requests", desc: "Tus PRs abiertas y las que te toca revisar", icon: "git-pr", w: 4, h: 8, minW: 3, minH: 3 },
  jenkins: { cls: JenkinsWidget, title: "Jenkins", desc: "Estado de los jobs de una vista o sueltos", icon: "server", w: 4, h: 6, minW: 3, minH: 3 },
  links: { cls: LinksWidget, title: "Enlaces", desc: "Enlaces rápidos en grupos (Markdown)", icon: "link", w: 4, h: 6, minW: 2, minH: 3 },
  newrelic: { cls: NewRelicWidget, title: "New Relic", desc: "Apps vigiladas (rpm, tiempo, errores, Apdex) e issues", icon: "activity", w: 5, h: 6, minW: 3, minH: 3 },
  sentry: { cls: SentryWidget, title: "Sentry", desc: "Issues sin resolver de tus proyectos", icon: "bug", w: 5, h: 7, minW: 3, minH: 3 },
  youtube: { cls: YouTubeWidget, title: "YouTube", desc: "Mini reproductor embebido con tu lista de vídeos", icon: "play", w: 4, h: 7, minW: 3, minH: 4 },
  rss: { cls: RssWidget, title: "Lectura", desc: "Titulares RSS por pestañas (running, IA, tech…)", icon: "rss", w: 5, h: 8, minW: 3, minH: 4 },
  factorial: { cls: FactorialWidget, title: "Fichaje", desc: "Experimental · entrada/salida en Factorial con tu sesión (API no oficial)", icon: "briefcase", w: 3, h: 5, minW: 2, minH: 4 },
  spotify: { cls: SpotifyWidget, title: "Spotify", desc: "Sonando ahora, controles, ❤️, playlists y recientes", icon: "music", w: 4, h: 7, minW: 3, minH: 4 },
  deploy: { cls: DeployWidget, title: "¿Despliego hoy?", desc: "Semáforo de despliegues: ni viernes, ni tarde, ni festivos", icon: "rocket", tone: "tasks", w: 3, h: 4, minW: 2, minH: 3 },
  chatpending: { cls: ChatPendingWidget, title: "Chats pendientes", desc: "Google Chat: sin leer, menciones y preguntas esperando, con resumen IA local", icon: "message", tone: "cal", w: 4, h: 7, minW: 3, minH: 4 },
  divider: { cls: DividerWidget, title: "Divisor", desc: "Separador de secciones con título opcional", icon: "divider", tone: "text-2", w: 12, h: 0.5, minW: 0.5, minH: 0.5 },
  garmin: { cls: GarminWidget, title: "Garmin", desc: "Body Battery, sueño, HRV, pasos y actividades", icon: "heart-pulse", w: 5, h: 8, minW: 3, minH: 5 }
};

const DEFAULT_LAYOUT = () => gridScale([
  { id: "weather-1", type: "weather", x: 0, y: 0, w: 3, h: 5, config: {} },
  { id: "agenda-1", type: "agenda", x: 0, y: 5, w: 3, h: 8, config: {} },
  { id: "mail-1", type: "mail", x: 3, y: 0, w: 5, h: 13, config: {} },
  { id: "tasks-1", type: "tasks", x: 8, y: 0, w: 4, h: 13, config: {} }
]);

/** Pasa un diseño de la rejilla clásica (12 columnas) a la fina. */
function gridScale(layout, k = GRID_FINE) {
  return layout.map((l) => ({ ...l, ...Object.fromEntries(["x", "y", "w", "h"].filter((p) => l[p] != null).map((p) => [p, l[p] * k])) }));
}

/* ==========================================================================
   Grid / layout
   ========================================================================== */
function cellHeightForViewport() {
  const top = $("board").getBoundingClientRect().top + scrollY;
  const avail = innerHeight - top - 16;
  return Math.max(22, Math.floor(avail / GRID_ROWS));
}

let persistTimer = null;
function persistLayout() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    // En móvil (1 columna) no se guarda la posición para no machacar el diseño de escritorio
    if (state.grid && state.grid.getColumn() === GRID_COLS) {
      state.grid.engine.nodes.forEach((n) => {
        const item = state.layout.find((l) => l.id === n.id);
        if (item) Object.assign(item, { x: n.x, y: n.y, w: n.w, h: n.h });
      });
    }
    storage.set("local", { layout: state.layout });
    saveSetups();
  }, 200);
}

function itemEl(inst) {
  const def = WIDGET_TYPES[inst.type];
  const el = document.createElement("div");
  el.className = "grid-stack-item";
  el.setAttribute("gs-id", inst.id);
  if (inst.x != null) el.setAttribute("gs-x", inst.x);
  if (inst.y != null) el.setAttribute("gs-y", inst.y);
  el.setAttribute("gs-w", inst.w || def.w * GRID_FINE);
  el.setAttribute("gs-h", inst.h || def.h * GRID_FINE);
  el.setAttribute("gs-min-w", def.minW * GRID_FINE);
  el.setAttribute("gs-min-h", def.minH * GRID_FINE);
  if (inst.x == null) el.setAttribute("gs-auto-position", "true");
  el.innerHTML = '<div class="grid-stack-item-content"></div>';
  return el;
}

function mountWidget(inst) {
  const def = WIDGET_TYPES[inst.type];
  if (!def) return null;
  const el = itemEl(inst);
  const content = el.firstElementChild;
  const widget = new def.cls(inst, content);
  content.innerHTML = widget.template();
  $("board").appendChild(el);
  state.grid.makeWidget(el);
  widget.mount();
  state.widgets.set(inst.id, widget);
  return widget;
}

function unmountWidget(id) {
  const w = state.widgets.get(id);
  if (!w) return;
  w.destroy();
  $(`${id}-menu`)?.remove();
  state.grid.removeWidget(w.root.parentElement, true);
  state.widgets.delete(id);
}

function addWidget(type, config = {}, size) {
  const def = WIDGET_TYPES[type];
  const inst = { id: uid(type), type, w: size?.w || def.w * GRID_FINE, h: size?.h || def.h * GRID_FINE, config: structuredClone(config) };
  state.layout.push(inst);
  const w = mountWidget(inst);
  persistLayout();
  tracked(() => w.load());
  requestAnimationFrame(() => w.root.parentElement.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  w.root.parentElement.classList.add("is-new");
  setTimeout(() => w.root.parentElement.classList.remove("is-new"), 900);
  return w;
}

function removeWidget(id) {
  const idx = state.layout.findIndex((l) => l.id === id);
  if (idx < 0) return;
  persistLayoutNow();
  const snapshot = structuredClone(state.layout[idx]);
  unmountWidget(id);
  state.layout.splice(idx, 1);
  persistLayout();
  toast(`Tarjeta "${WIDGET_TYPES[snapshot.type].title}" quitada`, "Deshacer", () => {
    state.layout.push(snapshot);
    const w = mountWidget(snapshot);
    persistLayout();
    tracked(() => w.load());
  });
}

function persistLayoutNow() {
  if (state.grid?.getColumn() === GRID_COLS) {
    state.grid.engine.nodes.forEach((n) => {
      const item = state.layout.find((l) => l.id === n.id);
      if (item) Object.assign(item, { x: n.x, y: n.y, w: n.w, h: n.h });
    });
  }
}

function buildBoard() {
  state.grid?.removeAll(true);
  state.widgets.forEach((w) => w.destroy());
  state.widgets.clear();
  document.querySelectorAll(".popover[id$='-menu'], .popover[id$='-loc'], .popover[id$='-cal']").forEach((p) => p.remove());

  const anim = state.grid.opts.animate;
  state.grid.setAnimation(false);
  if (state.grid.getColumn() !== GRID_COLS) state.grid.column(GRID_COLS, "none");
  state.grid.batchUpdate();
  state.layout.forEach((inst) => mountWidget(inst));
  state.grid.batchUpdate(false);
  applyColumns();
  if (anim) requestAnimationFrame(() => state.grid.setAnimation(true));
}

function resetLayout() {
  persistLayoutNow();
  const prev = structuredClone(state.layout);
  state.layout = DEFAULT_LAYOUT();
  buildBoard();
  persistLayout();
  reloadAll();
  toast("Diseño restablecido", "Deshacer", () => {
    state.layout = prev;
    buildBoard();
    persistLayout();
    reloadAll();
  });
}

function initGrid() {
  state.grid = GridStack.init({
    column: GRID_COLS,
    cellHeight: cellHeightForViewport(),
    margin: GRID_GAP,
    float: false,
    animate: false, // se activa tras el primer montaje para no animar la carga inicial
    handle: ".drag-handle",
    draggable: { handle: ".drag-handle", cancel: "input,textarea,button,select,option,a,label,.no-drag", scroll: true },
    resizable: { handles: "se, e, s, w, sw" }
  }, $("board"));

  state.grid.on("change", persistLayout);
  state.grid.on("dragstart resizestart", () => { closePopovers(); document.body.classList.add("is-arranging"); });
  state.grid.on("dragstop resizestop", () => document.body.classList.remove("is-arranging"));

  let t = null;
  addEventListener("resize", () => {
    clearTimeout(t);
    t = setTimeout(applyColumns, 120);
  });
}

// Responsive manual: el diseño se monta siempre en 12 columnas y luego se pasa a 1 en pantallas
// estrechas (si se inicializa en 1 columna, Gridstack apila en orden de inserción y pierde el orden).
const MOBILE_BP = 760;
function applyColumns() {
  const mobile = innerWidth < MOBILE_BP;
  const want = mobile ? 1 : GRID_COLS;
  if (state.grid.getColumn() !== want) state.grid.column(want, "list");
  state.grid.cellHeight(mobile ? 60 / GRID_FINE : cellHeightForViewport());
  document.body.classList.toggle("is-mobile", mobile);
}

// Menú "Añadir tarjeta"
$("addWidgetList").innerHTML = Object.entries(WIDGET_TYPES).map(([type, def]) => `
  <button class="pop-item add-widget-item" data-add-widget="${type}">
    <span class="add-widget-icon" style="--tone: var(--${def.tone || (type === "agenda" ? "cal" : type === "weather" ? "text-2" : type)})">${icon(def.icon)}</span>
    <span class="pop-item-text">${esc(def.title)}<span class="pop-item-sub">${esc(def.desc)}</span></span>
  </button>`).join("");

document.addEventListener("click", (e) => {
  const add = e.target.closest("[data-add-widget]");
  if (add) { closePopovers(); addWidget(add.dataset.addWidget); return; }
  const rm = e.target.closest("[data-remove-widget]");
  if (rm) { closePopovers(); removeWidget(rm.dataset.removeWidget); return; }
  const dup = e.target.closest("[data-duplicate-widget]");
  if (dup) {
    closePopovers();
    persistLayoutNow();
    const src = state.layout.find((l) => l.id === dup.dataset.duplicateWidget);
    if (src) addWidget(src.type, src.config, { w: src.w, h: src.h });
  }
});
$("btnResetLayout").addEventListener("click", () => { closePopovers(); resetLayout(); });

/* ==========================================================================
   Carga + polling
   ========================================================================== */
async function reloadAll() {
  renderAccounts();
  await tracked(() => Promise.allSettled([...state.widgets.values()].map((w) => w.load())));
  renderAccounts();
}

$("btnRefresh").addEventListener("click", () => { cache.clear(); reloadAll(); });

function startPolling() {
  setInterval(async () => {
    state.tick++;
    renderGreeting();
    if (document.hidden) return;
    await tracked(() => Promise.allSettled([...state.widgets.values()].map((w) => w.tick(state.tick))));
  }, POLL_MS);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && state.accounts.length && Date.now() - state.lastSync > POLL_MS) reloadAll();
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.timeFormat) {
    TIME12 = changes.timeFormat.newValue === "12";
    renderGreeting();
    for (const w of state.widgets.values()) { try { w.renderOpts?.(); w.render?.(); } catch (_) {} }
  }
  if (area !== "local" || !changes.accounts) return;
  const ids = (v) => (v || []).map((a) => a.id).sort().join();
  if (ids(changes.accounts.newValue) !== ids(changes.accounts.oldValue)) accountsChanged();
  else { state.accounts = changes.accounts.newValue || []; renderAccounts(); }
});

/* ==========================================================================
   Arranque
   ========================================================================== */
/* ==========================================================================
   Setups: diseños con nombre (trabajo, personal…). Cada uno guarda sus
   tarjetas y su configuración; cuentas, tokens y tema son globales.
   chrome.storage.local "setups" = { active, items: [{ id, name, layout }] }
   ========================================================================== */
function activeSetup() { return state.setups.items.find((s) => s.id === state.setups.active); }

/* ---------- Horarios: cambio automático de setup ----------
   item.schedule = [{ days: [1..5] (getDay), from: "09:00", to: "18:00" }]
   (to <= from = cruza medianoche). Si varias franjas coinciden, gana el setup
   de más arriba. El cambio es por flanco: solo al entrar en una franja; si
   cambias a mano dentro de ella, se respeta hasta la siguiente. */
const SCHED_DAYS = [[1, "L"], [2, "M"], [3, "X"], [4, "J"], [5, "V"], [6, "S"], [0, "D"]];
const hm = (t) => { const [h, m] = String(t || "0:0").split(":").map(Number); return h * 60 + (m || 0); };

/** Franja activa ahora: { id, key } (key identifica la franja concreta de hoy) o null. */
function scheduleMatch(items, now = new Date()) {
  const t = now.getHours() * 60 + now.getMinutes();
  const dow = now.getDay();
  for (const it of items) {
    for (const [i, r] of (it.schedule || []).entries()) {
      const days = r.days || [];
      if (!days.length) continue;
      const from = hm(r.from), to = hm(r.to);
      let start = null;
      if (from < to) { if (days.includes(dow) && t >= from && t < to) start = now; }
      else if (days.includes(dow) && t >= from) start = now;
      else if (days.includes((dow + 6) % 7) && t < to) start = addDays(now, -1);
      if (start) return { id: it.id, key: `${it.id}|${i}|${ymd(start)}` };
    }
  }
  return null;
}

function scheduleSummary(rules) {
  return (rules || []).filter((r) => r.days?.length).map((r) => {
    const idx = SCHED_DAYS.map(([d]) => r.days.includes(d));
    const runs = [];
    for (let i = 0; i < 7; i++) {
      if (!idx[i]) continue;
      let j = i;
      while (j + 1 < 7 && idx[j + 1]) j++;
      runs.push(j - i >= 2 ? `${SCHED_DAYS[i][1]}–${SCHED_DAYS[j][1]}` : SCHED_DAYS.slice(i, j + 1).map((x) => x[1]).join(","));
      i = j;
    }
    return `${runs.join(",")} ${fmtHMs(r.from)}–${fmtHMs(r.to)}`;
  }).join(" · ");
}

let schedLastKey = null; // franja vista por esta pestaña (para el flanco)
/** Aplica el horario: al arrancar (initial) o en cada minuto. */
function applySchedule(initial = false) {
  if (!state.setups) return;
  const m = scheduleMatch(state.setups.items);
  const key = m?.key || null;
  const changed = initial || key !== schedLastKey;
  schedLastKey = key;
  if (!m || !changed || m.id === state.setups.active || state.setups.override === key) return;
  if (initial) { state.setups.active = m.id; return; } // antes de pintar: sin toast ni recarga
  switchSetup(m.id, { auto: true });
}

function saveSetups() {
  if (!state.setups) return;
  const cur = activeSetup();
  if (cur) cur.layout = structuredClone(state.layout);
  storage.set("local", { setups: state.setups });
}

async function loadSetups(currentLayout) {
  const { setups } = await storage.get("local", "setups");
  let s = setups?.items?.length && setups.items.some((x) => x.id === setups.active) ? setups
    // Migración: el diseño que ya había pasa a ser el primer setup (en la escala clásica)
    : { active: "s1", items: [{ id: "s1", name: "Principal", layout: structuredClone(currentLayout) }], gridV: currentLayout.gridV };
  // Rejilla fina (v2): diseños guardados con 12 columnas se multiplican por 2 (mismo aspecto, pasos más finos)
  if ((s.gridV || 1) < 2) {
    s = { ...s, gridV: 2, items: s.items.map((it) => ({ ...it, layout: gridScale(it.layout || []) })) };
    storage.set("local", { setups: s });
  }
  return s;
}

function switchSetup(id, { auto = false } = {}) {
  if (id === state.setups.active || !state.setups.items.some((s) => s.id === id)) return;
  // Cambio a mano dentro de una franja: no se vuelve a forzar hasta la siguiente
  if (!auto) state.setups.override = scheduleMatch(state.setups.items)?.key || null;
  persistLayoutNow();
  saveSetups();
  state.setups.active = id;
  state.layout = structuredClone(activeSetup().layout).filter((l) => WIDGET_TYPES[l.type]);
  buildBoard();
  persistLayout();
  renderSetups();
  reloadAll();
  toast(auto ? `Setup: ${activeSetup().name} (por horario)` : `Setup: ${activeSetup().name}`);
}

function createSetup(copy) {
  persistLayoutNow();
  saveSetups();
  const n = state.setups.items.length + 1;
  const id = "s" + Date.now().toString(36);
  const base = copy ? activeSetup().name : "Setup";
  state.setups.items.push({ id, name: copy ? `${base} (copia)` : `${base} ${n}`, layout: copy ? structuredClone(state.layout) : DEFAULT_LAYOUT() });
  switchSetup(id);
  renameSetupInline(id);
}

function deleteSetup(id) {
  const items = state.setups.items;
  if (items.length < 2) return;
  const i = items.findIndex((s) => s.id === id);
  const [removed] = items.splice(i, 1);
  if (state.setups.active === id) {
    state.setups.active = items[Math.max(0, i - 1)].id;
    state.layout = structuredClone(activeSetup().layout);
    buildBoard();
    reloadAll();
  }
  persistLayout();
  renderSetups();
  toast(`Setup "${removed.name}" borrado`, "Deshacer", () => {
    items.splice(i, 0, removed);
    renderSetups();
    saveSetups();
  });
}

let schedDraft = null; // { id, rules } mientras se edita el horario de un setup

function renderSetups() {
  $("setupName").textContent = activeSetup().name;
  const many = state.setups.items.length > 1;
  $("setupList").innerHTML = state.setups.items.map((s, i) => {
    const sum = scheduleSummary(s.schedule);
    return `
    <div class="pop-item setup-item${s.id === state.setups.active ? " is-selected" : ""}" data-setup="${esc(s.id)}" role="button" tabindex="0" draggable="true" title="Arrastra para reordenar (o Alt+↑/↓)">
      ${icon("check", "icon pop-check")}
      <span class="pop-item-text setup-item-name">${esc(s.name)}${sum ? `<span class="pop-item-sub setup-sched-sum">${icon("clock")} ${esc(sum)}</span>` : ""}</span>
      ${i < 9 ? `<kbd class="setup-kbd">Alt+${i + 1}</kbd>` : ""}
      <button class="setup-act${sum ? " has-sched" : ""}" data-setup-sched="${esc(s.id)}" title="Horario automático">${icon("clock")}</button>
      <button class="setup-act" data-setup-rename="${esc(s.id)}" title="Renombrar">${icon("pencil")}</button>
      ${many ? `<button class="setup-act danger" data-setup-delete="${esc(s.id)}" title="Borrar">${icon("trash")}</button>` : ""}
    </div>${schedDraft?.id === s.id ? schedEditorHtml() : ""}`;
  }).join("");
}

function schedEditorHtml() {
  const rules = schedDraft.rules;
  return `
    <div class="setup-sched" data-sched-editor>
      ${rules.length ? "" : `<p class="setup-sched-empty">Sin horario: solo cambia a mano.</p>`}
      ${rules.map((r, i) => `
        <div class="setup-sched-rule" data-rule="${i}">
          <div class="setup-sched-days">${SCHED_DAYS.map(([d, l]) => `<button type="button" class="setup-day${r.days.includes(d) ? " is-on" : ""}" data-day="${d}">${l}</button>`).join("")}</div>
          <div class="setup-sched-times">
            ${timeFieldHtml("setup-time", r.from, 'data-k="from"')}
            <span>–</span>
            ${timeFieldHtml("setup-time", r.to, 'data-k="to"')}
            <button type="button" class="setup-act danger" data-rule-del title="Quitar franja">${icon("x")}</button>
          </div>
        </div>`).join("")}
      <button type="button" class="btn btn-ghost sm setup-sched-add">${icon("plus")} Franja</button>
      <p class="setup-sched-hint">Cambia solo al entrar en la franja. Si se solapan, gana el setup de más arriba.</p>
      <div class="setup-sched-actions">
        <button type="button" class="btn sm" data-sched-cancel>Cancelar</button>
        <button type="button" class="btn btn-primary sm" data-sched-save>Guardar</button>
      </div>
    </div>`;
}

function openSchedEditor(id) {
  const s = state.setups.items.find((x) => x.id === id);
  if (!s) return;
  schedDraft = schedDraft?.id === id ? null : { id, rules: structuredClone(s.schedule || []) };
  if (schedDraft && !schedDraft.rules.length) schedDraft.rules.push({ days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" });
  renderSetups();
}

function saveSchedDraft() {
  const s = state.setups.items.find((x) => x.id === schedDraft.id);
  const rules = schedDraft.rules.filter((r) => r.days.length && r.from && r.to && r.from !== r.to);
  if (s) { if (rules.length) s.schedule = rules; else delete s.schedule; }
  schedDraft = null;
  schedLastKey = undefined; // reevaluar ya (respeta el cambio manual de la franja actual)
  saveSetups();
  renderSetups();
  applySchedule();
}

function moveSetup(id, to) {
  const items = state.setups.items;
  const from = items.findIndex((s) => s.id === id);
  if (from < 0 || to < 0 || to >= items.length || from === to) return;
  const [it] = items.splice(from, 1);
  items.splice(to, 0, it);
  saveSetups();
  renderSetups();
  $("setupList").querySelector(`[data-setup="${CSS.escape(id)}"]`)?.focus();
}

function renameSetupInline(id) {
  const s = state.setups.items.find((x) => x.id === id);
  const row = $("setupList").querySelector(`[data-setup="${CSS.escape(id)}"]`);
  if (!s || !row) return;
  const pop = $("setupPop");
  if (pop.hidden) $("btnSetup").click();
  const nameEl = row.querySelector(".setup-item-name");
  const input = document.createElement("input");
  input.className = "setup-rename";
  input.value = s.name;
  input.maxLength = 40;
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (save && v) { s.name = v; saveSetups(); }
    renderSetups();
  };
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") finish(false);
  });
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("click", (e) => e.stopPropagation());
}

$("setupList").addEventListener("click", (e) => {
  const ed = e.target.closest("[data-sched-editor]");
  if (ed) {
    e.stopPropagation();
    const ri = Number(e.target.closest("[data-rule]")?.dataset.rule);
    const day = e.target.closest("[data-day]");
    if (day) {
      const d = Number(day.dataset.day), r = schedDraft.rules[ri];
      r.days = r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d];
      day.classList.toggle("is-on");
    } else if (e.target.closest("[data-rule-del]")) { schedDraft.rules.splice(ri, 1); renderSetups(); }
    else if (e.target.closest(".setup-sched-add")) { schedDraft.rules.push({ days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" }); renderSetups(); }
    else if (e.target.closest("[data-sched-cancel]")) { schedDraft = null; renderSetups(); }
    else if (e.target.closest("[data-sched-save]")) saveSchedDraft();
    return;
  }
  const sch = e.target.closest("[data-setup-sched]");
  if (sch) { e.stopPropagation(); return openSchedEditor(sch.dataset.setupSched); }
  const ren = e.target.closest("[data-setup-rename]");
  if (ren) { e.stopPropagation(); return renameSetupInline(ren.dataset.setupRename); }
  const del = e.target.closest("[data-setup-delete]");
  if (del) { e.stopPropagation(); return deleteSetup(del.dataset.setupDelete); }
  const row = e.target.closest("[data-setup]");
  if (row && !e.target.closest("input")) { closePopovers(); switchSetup(row.dataset.setup); }
});
$("setupList").addEventListener("input", (e) => {
  const inp = e.target.closest(".setup-time");
  if (!inp || !schedDraft) return;
  schedDraft.rules[Number(inp.closest("[data-rule]").dataset.rule)][inp.dataset.k] = inp.value;
});
// Reordenar: arrastrar filas
let setupDrag = null;
$("setupList").addEventListener("dragstart", (e) => {
  const row = e.target.closest?.("[data-setup]");
  if (!row || schedDraft) return e.preventDefault();
  setupDrag = row.dataset.setup;
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", setupDrag);
  row.classList.add("is-dragging");
});
$("setupList").addEventListener("dragover", (e) => {
  const row = e.target.closest("[data-setup]");
  if (!setupDrag || !row) return;
  e.preventDefault();
  const after = e.clientY > row.getBoundingClientRect().top + row.offsetHeight / 2;
  $("setupList").querySelectorAll(".drop-before,.drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
  if (row.dataset.setup !== setupDrag) row.classList.add(after ? "drop-after" : "drop-before");
});
$("setupList").addEventListener("drop", (e) => {
  const row = e.target.closest("[data-setup]");
  if (!setupDrag || !row) return;
  e.preventDefault();
  const items = state.setups.items;
  const after = row.classList.contains("drop-after");
  const id = setupDrag;
  const from = items.findIndex((s) => s.id === id);
  let to = items.findIndex((s) => s.id === row.dataset.setup) + (after ? 1 : 0);
  if (from < to) to--;
  moveSetup(id, to);
});
$("setupList").addEventListener("dragend", () => {
  setupDrag = null;
  $("setupList").querySelectorAll(".is-dragging,.drop-before,.drop-after").forEach((x) => x.classList.remove("is-dragging", "drop-before", "drop-after"));
});
$("setupList").addEventListener("keydown", (e) => {
  const row = e.target.closest("[data-setup]");
  if (row && e.target === row && e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
    e.preventDefault();
    e.stopPropagation();
    const i = state.setups.items.findIndex((s) => s.id === row.dataset.setup);
    return moveSetup(row.dataset.setup, i + (e.key === "ArrowUp" ? -1 : 1));
  }
  if (row && e.target === row && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); closePopovers(); switchSetup(row.dataset.setup); }
});
$("btnSetupCopy").addEventListener("click", () => createSetup(true));
$("btnSetupBlank").addEventListener("click", () => createSetup(false));

// Alt+1…9: cambiar de setup
document.addEventListener("keydown", (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || !/^Digit[1-9]$/.test(e.code)) return;
  if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
  const s = state.setups.items[Number(e.code.slice(5)) - 1];
  if (s) { e.preventDefault(); switchSetup(s.id); }
});

/** Setup anterior/siguiente (en bucle). */
function stepSetup(dir) {
  const items = state.setups.items;
  if (items.length < 2) return;
  const i = items.findIndex((s) => s.id === state.setups.active);
  switchSetup(items[(i + dir + items.length) % items.length].id);
}

// Ctrl+Shift+←/→: setup anterior/siguiente
document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
  if (e.target.closest?.("input,textarea,select,[contenteditable]")) return;
  e.preventDefault();
  stepSetup(e.key === "ArrowLeft" ? -1 : 1);
});

// Scroll horizontal (trackpad o rueda inclinada) fuera de zonas con scroll horizontal propio
let hwheel = { acc: 0, last: 0, lock: 0 };
document.addEventListener("wheel", (e) => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || e.ctrlKey) return;
  if (document.querySelector("dialog[open]") || e.target.closest?.("input,textarea,select,.popover")) return;
  for (let el = e.target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return;
  }
  const now = Date.now();
  if (now < hwheel.lock) { hwheel.lock = now + 400; return; } // inercia del mismo gesto: ignorar
  if (now - hwheel.last > 300) hwheel.acc = 0;
  hwheel.last = now;
  hwheel.acc += e.deltaMode === 1 ? e.deltaX * 40 : e.deltaX;
  if (Math.abs(hwheel.acc) >= 150) {
    stepSetup(hwheel.acc > 0 ? 1 : -1);
    hwheel = { acc: 0, last: now, lock: now + 700 }; // un cambio por gesto
  }
}, { passive: true });

async function loadLayout() {
  const { layout } = await storage.get("local", "layout");
  // Este "layout" suelto solo sirve para migrar a setups; va en la escala clásica salvo que ya haya setups v2
  if (Array.isArray(layout) && layout.length) return layout.filter((l) => WIDGET_TYPES[l.type]);

  // Migración desde la v2 (prefs globales) a configuración por tarjeta
  const { prefs } = await storage.get("sync", "prefs");
  const l = DEFAULT_LAYOUT();
  l.gridV = 2; // ya en la rejilla fina
  if (prefs) {
    l[0].config = { location: prefs.location || null, hours: prefs.wxHours || 24 };
    l[1].config = prefs.calendars ? { calendars: prefs.calendars } : {};
    l[2].config = { filter: prefs.mailFilter || "all", unreadOnly: !!prefs.mailUnreadOnly };
    l[3].config = prefs.taskList ? { list: prefs.taskList } : {};
  }
  return l;
}

(async () => {
  const { theme } = await storage.get("sync", "theme");
  state.theme = theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  applyTheme();
  renderGreeting();

  TIME12 = (await storage.get("local", "timeFormat")).timeFormat === "12";
  state.layout = await loadLayout();
  state.setups = await loadSetups(state.layout);
  applySchedule(true);
  state.layout = structuredClone(activeSetup().layout).filter((l) => WIDGET_TYPES[l.type]);
  renderSetups();
  initGrid();
  buildBoard();
  persistLayout();
  requestAnimationFrame(() => state.grid.setAnimation(true));

  state.accounts = await Auth.bootstrap();
  renderAccounts();
  await reloadAll();
  startPolling();
  setInterval(() => applySchedule(), 30e3);
})();
