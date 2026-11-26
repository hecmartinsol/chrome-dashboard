/* Opciones del dashboard: cuentas + client ID web */
const $ = (id) => document.getElementById(id);

function hueFor(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

async function renderAccounts() {
  const accounts = await Auth.list();
  $("accounts").innerHTML = accounts.length
    ? accounts.map((a) => `
        <div class="row">
          <span class="dot" style="--h:${hueFor(a.email)}"></span>
          <div class="row-main">
            <div class="row-title">${esc(a.email)}</div>
            <div class="row-sub ${a.needsAuth ? "warn" : ""}">
              ${a.needsAuth ? "Sesión caducada" : a.kind === "chrome" ? "Perfil de Chrome" : "Cuenta adicional"}
            </div>
          </div>
          ${a.needsAuth ? `<button class="btn" data-reconnect="${esc(a.id)}">Reconectar</button>` : ""}
          <button class="btn btn-ghost" data-remove="${esc(a.id)}">Desconectar</button>
        </div>`).join("")
    : '<div class="empty">Ninguna cuenta conectada.</div>';
}

$("accounts").addEventListener("click", async (e) => {
  const rm = e.target.closest("[data-remove]");
  const rc = e.target.closest("[data-reconnect]");
  if (rm) { await Auth.remove(rm.dataset.remove); renderAccounts(); }
  if (rc) {
    const acc = (await Auth.list()).find((a) => a.id === rc.dataset.reconnect);
    try { await Auth.reconnect(acc); } catch (_) { /* cancelado */ }
    renderAccounts();
  }
});

$("btnAdd").addEventListener("click", async () => {
  try { await Auth.connect(); } catch (e) { console.error(e); }
  renderAccounts();
});

$("redirect").textContent = Auth.redirectUrl();
$("btnCopy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(Auth.redirectUrl());
  $("btnCopy").textContent = "Copiado";
  setTimeout(() => ($("btnCopy").textContent = "Copiar"), 1500);
});

Auth.webClientId().then((id) => ($("webClientId").value = id));
$("btnSave").addEventListener("click", () => {
  chrome.storage.sync.set({ webClientId: $("webClientId").value.trim() }, () => {
    $("saved").hidden = false;
    setTimeout(() => ($("saved").hidden = true), 1500);
  });
});

/* ---------- Jira ---------- */
Jira.config().then((c) => {
  $("jiraSite").value = c.site;
  $("jiraEmail").value = c.email;
  $("jiraToken").value = c.token;
  $("jiraExtra").value = (c.extraProjects || []).join(", ");
});

$("btnJiraSave").addEventListener("click", async () => {
  const st = $("jiraStatus");
  const cfg = await Jira.saveConfig({ site: $("jiraSite").value, email: $("jiraEmail").value, token: $("jiraToken").value, extraProjects: $("jiraExtra").value });
  $("jiraSite").value = cfg.site;
  st.hidden = false;
  st.classList.remove("warn");
  if (!Jira.configured(cfg)) { st.textContent = "Guardado (faltan datos)"; st.classList.add("warn"); return; }
  st.textContent = "Probando…";
  try {
    const me = await Jira.myself(cfg);
    st.textContent = `Conectado como ${me.displayName}`;
  } catch (e) {
    st.classList.add("warn");
    st.textContent = e.code === "unauthorized" ? "Email o token incorrectos"
      : e.code === "no_permission" ? "La extensión no tiene permiso para este sitio: recárgala en chrome://extensions"
      : `No se pudo conectar (${e.message})`;
  }
});

/* ---------- GitHub ---------- */
GitHub.config().then((c) => ($("ghToken").value = c.token));

$("btnGhSave").addEventListener("click", async () => {
  const st = $("ghStatus");
  const cfg = await GitHub.saveConfig({ token: $("ghToken").value });
  st.hidden = false;
  st.classList.remove("warn");
  if (!GitHub.configured(cfg)) { st.textContent = "Guardado (sin token)"; st.classList.add("warn"); return; }
  st.textContent = "Probando…";
  try {
    const me = await GitHub.viewer(cfg);
    st.textContent = `Conectado como ${me.login}`;
  } catch (e) {
    st.classList.add("warn");
    st.textContent = e.code === "unauthorized" ? "Token incorrecto o caducado"
      : e.code === "sso" ? "Token sin autorizar para el SSO de la organización"
      : `No se pudo conectar (${e.message})`;
  }
});

/* ---------- Jenkins ---------- */
Jenkins.config().then((c) => {
  $("jkUrl").value = c.url;
  $("jkUser").value = c.user;
  $("jkToken").value = c.token;
});

$("btnJkSave").addEventListener("click", async () => {
  const st = $("jkStatus");
  const cfg = await Jenkins.saveConfig({ url: $("jkUrl").value, user: $("jkUser").value, token: $("jkToken").value });
  $("jkUrl").value = cfg.url;
  st.hidden = false;
  st.classList.remove("warn");
  if (!Jenkins.configured(cfg)) { st.textContent = "Guardado (faltan datos)"; st.classList.add("warn"); return; }
  st.textContent = "Probando…";
  try {
    const me = await Jenkins.me(cfg);
    st.textContent = `Conectado como ${me.fullName || me.id}`;
  } catch (e) {
    st.classList.add("warn");
    st.textContent = e.code === "unauthorized" ? "Usuario o token incorrectos"
      : e.code === "no_permission" ? "La extensión no tiene permiso para ese servidor: recárgala en chrome://extensions"
      : e.code === "network" ? "No se pudo conectar (¿VPN?)"
      : `No se pudo conectar (${e.message})`;
  }
});

/* ---------- New Relic ---------- */
NewRelic.config().then((c) => {
  $("nrKey").value = c.key;
  $("nrAccount").value = c.accountId || "";
  $("nrRegion").value = c.region;
});

$("btnNrSave").addEventListener("click", async () => {
  const st = $("nrStatus");
  const cfg = await NewRelic.saveConfig({ key: $("nrKey").value, accountId: $("nrAccount").value, region: $("nrRegion").value });
  st.hidden = false;
  st.classList.remove("warn");
  if (!cfg.key) { st.textContent = "Guardado (sin API key)"; st.classList.add("warn"); return; }
  st.textContent = "Probando…";
  try {
    const me = await NewRelic.whoami(cfg);
    const acc = (me.accounts || []).find((a) => a.id === cfg.accountId);
    if (!cfg.accountId && me.accounts?.length) {
      $("nrAccount").value = me.accounts[0].id;
      await NewRelic.saveConfig({ ...cfg, accountId: me.accounts[0].id });
    }
    st.textContent = acc || !cfg.accountId
      ? `Conectado como ${me.user?.name || me.user?.email} · ${(acc || me.accounts?.[0])?.name || ""}`
      : `Conectado, pero la clave no ve la cuenta ${cfg.accountId}`;
    if (cfg.accountId && !acc) st.classList.add("warn");
  } catch (e) {
    st.classList.add("warn");
    st.textContent = e.code === "unauthorized" ? "API key incorrecta"
      : e.code === "no_permission" ? "La extensión no tiene permiso: recárgala en chrome://extensions"
      : `No se pudo conectar (${e.message})`;
  }
});

/* ---------- Sentry ---------- */
Sentry.config().then((c) => {
  $("seToken").value = c.token;
  $("seOrg").value = c.org;
});

$("btnSeSave").addEventListener("click", async () => {
  const st = $("seStatus");
  let cfg = await Sentry.saveConfig({ token: $("seToken").value, org: $("seOrg").value });
  st.hidden = false;
  st.classList.remove("warn");
  if (!cfg.token) { st.textContent = "Guardado (sin token)"; st.classList.add("warn"); return; }
  st.textContent = "Probando…";
  try {
    const orgs = await Sentry.orgs(cfg);
    if (!cfg.org && orgs.length) {
      cfg = await Sentry.saveConfig({ ...cfg, org: orgs[0].slug });
      $("seOrg").value = cfg.org;
    }
    const org = orgs.find((o) => o.slug === cfg.org);
    const projects = org ? await Sentry.projects(cfg) : [];
    st.textContent = org ? `Conectado · ${org.name} (${projects.length} proyectos)` : `Conectado, pero no ves la organización "${cfg.org}"`;
    if (!org) st.classList.add("warn");
  } catch (e) {
    st.classList.add("warn");
    st.textContent = e.code === "unauthorized" ? "Token incorrecto"
      : e.code === "no_permission" ? "La extensión no tiene permiso: recárgala en chrome://extensions"
      : `No se pudo conectar (${e.message})`;
  }
});

/* ---------- Garmin ---------- */
Garmin.config().then((c) => { $("gmKey").value = c.key; });

$("btnGmSave").addEventListener("click", async () => {
  const st = $("gmStatus");
  const cfg = await Garmin.saveConfig({ key: $("gmKey").value });
  st.hidden = false;
  st.classList.remove("warn");
  if (!cfg.key) { st.textContent = "Guardado (sin clave)"; st.classList.add("warn"); return; }
  st.textContent = "Probando…";
  try {
    const p = await Garmin.profile();
    st.textContent = `Conectado como ${p?.displayName || "tu cuenta"}`;
  } catch (e) {
    st.classList.add("warn");
    st.textContent = e.code === "unauthorized" ? "Clave incorrecta o caducada"
      : e.code === "no_permission" ? "La extensión no tiene permiso: recárgala en chrome://extensions"
      : `No se pudo conectar (${e.message})`;
  }
});

/* ---------- Sincronización ---------- */
const syncSt = (msg, warn = false) => { const st = $("syncStatus"); st.hidden = !msg; st.textContent = msg; st.classList.toggle("warn", warn); };
const fmtWhen = (t) => (t ? new Date(t).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" }) : "nunca");
async function renderSync() {
  const s = await ConfigSync.status();
  $("syncFolder").textContent = s.folder ? `📁 ${s.folder}/${ConfigSync.FILE}` : "Sin elegir";
  $("syncFolder").title = s.folder ? `Exportado: ${fmtWhen(s.lastExportAt)} · Importado: ${fmtWhen(s.lastImportAt)}${s.lastImportFrom ? ` (de ${s.lastImportFrom})` : ""}` : "";
  $("btnSyncPerm").hidden = !s.folder || s.permission === "granted";
  $("syncName").value = s.deviceName || "";
  $("syncAuto").checked = s.auto !== false;
  $("syncSecrets").checked = !!s.includeSecrets;
  ["btnSyncExport", "btnSyncImport"].forEach((id) => ($(id).disabled = !s.folder));
}
$("btnSyncDir").addEventListener("click", async () => {
  try {
    await ConfigSync.chooseDir();
    const { file } = await ConfigSync.readFile();
    const m = await ConfigSync.meta();
    if (file && file.device?.id !== m.deviceId && confirm(`En esa carpeta ya hay una configuración de ${file.device?.name || "otro PC"} (${fmtWhen(file.savedAt)}).\n\n¿Importarla a este PC? (Cancelar = sobrescribirla con la de este PC)`)) {
      await ConfigSync.apply(file);
      syncSt(`Importada de ${file.device?.name || "otro PC"}`);
    } else {
      const r = await ConfigSync.exportNow({ force: true });
      syncSt(r.ok ? "Carpeta elegida y configuración exportada" : `No se pudo exportar (${r.error || r.reason})`, !r.ok);
    }
  } catch (e) {
    if (e.name !== "AbortError") syncSt(`No se pudo usar la carpeta (${e.message})`, true);
  }
  renderSync();
});
$("btnSyncPerm").addEventListener("click", async () => {
  const p = await ConfigSync.permission(null, true);
  syncSt(p === "granted" ? "Carpeta reconectada" : "Sin permiso: elige la carpeta de nuevo", p !== "granted");
  renderSync();
});
$("syncName").addEventListener("change", async () => { await ConfigSync.setMeta({ deviceName: $("syncName").value.trim() || "PC" }); ConfigSync.exportNow({ force: true }); syncSt("Nombre guardado"); });
$("syncAuto").addEventListener("change", async () => { await ConfigSync.setMeta({ auto: $("syncAuto").checked }); syncSt($("syncAuto").checked ? "Sincronización automática activada" : "Sincronización automática en pausa"); });
$("syncSecrets").addEventListener("change", async () => {
  await ConfigSync.setMeta({ includeSecrets: $("syncSecrets").checked });
  const r = await ConfigSync.exportNow({ force: true });
  syncSt($("syncSecrets").checked ? "Las claves se incluyen en el archivo" : "Claves quitadas del archivo", !r.ok && r.reason !== "no_folder");
});
$("btnSyncExport").addEventListener("click", async () => {
  const r = await ConfigSync.exportNow({ force: true });
  syncSt(r.ok ? "Exportado" : r.reason === "permission" ? "Falta permiso: pulsa «Reconectar»" : `No se pudo exportar (${r.error || r.reason})`, !r.ok);
  renderSync();
});
$("btnSyncImport").addEventListener("click", async () => {
  const { file, reason, error } = await ConfigSync.readFile();
  if (!file) return syncSt(reason === "no_file" ? "Aún no hay archivo en la carpeta" : reason === "permission" ? "Falta permiso: pulsa «Reconectar»" : `No se pudo leer (${error || reason})`, true);
  await ConfigSync.apply(file);
  syncSt(`Importado (${file.device?.name || "?"}, ${fmtWhen(file.savedAt)}). Recarga el dashboard.`);
  renderSync();
});
$("btnSyncDownload").addEventListener("click", () => ConfigSync.download());
$("syncFile").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    const file = JSON.parse(await f.text());
    ConfigSync.validate(file);
    await ConfigSync.apply(file);
    syncSt(`Cargado ${f.name}. Recarga el dashboard.`);
  } catch (err) { syncSt(err.message, true); }
  renderSync();
});
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch[ConfigSync.META_KEY]) renderSync(); });
renderSync();

/* ---------- Índice lateral (se genera con los títulos de las secciones) ---------- */
(() => {
  const slug = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const sections = [...document.querySelectorAll(".page > .section")].filter((s) => s.querySelector("h2"));
  const nav = document.createElement("nav");
  nav.className = "toc";
  nav.setAttribute("aria-label", "Secciones");
  nav.innerHTML = `<div class="toc-title">Secciones</div>` + sections.map((s) => {
    const name = s.querySelector("h2").textContent.replace(/\s*\(.*\)\s*$/, "").trim();
    s.id ||= slug(name);
    return `<a href="#${s.id}" data-toc="${s.id}">${name}</a>`;
  }).join("");
  document.body.append(nav);
  const links = new Map([...nav.querySelectorAll("[data-toc]")].map((a) => [a.dataset.toc, a]));
  const setActive = (id) => links.forEach((a, k) => a.classList.toggle("is-active", k === id));
  // Sección activa: la última cuyo título ha pasado por arriba de la ventana
  const spy = () => {
    let cur = sections[0]?.id;
    for (const s of sections) if (s.getBoundingClientRect().top < 120) cur = s.id;
    if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) cur = sections.at(-1).id;
    setActive(cur);
    links.get(cur)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  addEventListener("scroll", spy, { passive: true });
  nav.addEventListener("click", (e) => {
    const a = e.target.closest("[data-toc]");
    if (!a) return;
    e.preventDefault();
    document.getElementById(a.dataset.toc).scrollIntoView({ behavior: "smooth", block: "start" });
    history.replaceState(null, "", `#${a.dataset.toc}`);
  });
  spy();
})();

renderAccounts();
if (location.hash === "#add") $("btnAdd").focus();

/* ---------- Avisos por tipo ---------- */
async function renderAlerts() {
  const prefs = await alertPrefs();
  $("alertsBody").innerHTML = Object.entries(ALERT_KINDS).map(([k, label]) => {
    const p = prefs[k];
    return `<tr data-kind="${k}">
      <td>${esc(label)}</td>
      <td><input type="checkbox" data-f="desktop"${p.desktop ? " checked" : ""} aria-label="Notificación de escritorio" /></td>
      <td><select data-f="screen">${[["modal", "Modal"], ["toast", "Toast"], ["none", "Nada"]].map(([v, l]) => `<option value="${v}"${p.screen === v ? " selected" : ""}>${l}</option>`).join("")}</select></td>
      <td><input type="checkbox" data-f="sound"${p.sound ? " checked" : ""} aria-label="Sonido" /></td>
      <td><button class="btn btn-ghost sm" data-test="${k}">Probar</button></td>
    </tr>`;
  }).join("");
}
let alertsSaving = Promise.resolve(); // en cola: dos cambios seguidos no se pisan
$("alertsBody").addEventListener("change", (e) => {
  const row = e.target.closest("tr[data-kind]");
  if (!row) return;
  const f = e.target.dataset.f;
  const v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
  alertsSaving = alertsSaving.then(async () => {
    const prefs = await alertPrefs();
    prefs[row.dataset.kind][f] = v;
    await chrome.storage.local.set({ [ALERT_PREFS_KEY]: prefs });
  });
  const st = $("alertsStatus");
  st.hidden = false;
  st.textContent = "Guardado";
  clearTimeout(st._t);
  st._t = setTimeout(() => (st.hidden = true), 1500);
});
$("alertsBody").addEventListener("click", (e) => {
  const k = e.target.closest("[data-test]")?.dataset.test;
  if (!k) return;
  notifyDash(`ts|${Date.now()}`, {
    type: "basic", iconUrl: "icons/icon128.png", title: `🔔 Prueba: ${ALERT_KINDS[k]}`,
    message: "Así se verá este aviso.", contextMessage: "Dashboard · prueba"
  }, null, k);
  const st = $("alertsStatus");
  st.hidden = false;
  st.textContent = "Aviso enviado: mira el escritorio y las pestañas del dashboard";
  clearTimeout(st._t);
  st._t = setTimeout(() => (st.hidden = true), 3000);
});
renderAlerts();

/* ---------- Spotify ---------- */
const spSt = (msg, warn = false) => { const st = $("spStatus"); st.hidden = !msg; st.textContent = msg; st.classList.toggle("warn", warn); };
async function renderSpotify() {
  $("spRedirect").textContent = Spotify.redirectUri();
  $("spClient").value = (await Spotify.config()).clientId;
  const logged = await Spotify.loggedIn();
  $("btnSpLogout").hidden = !logged;
  if (logged) Spotify.me().then((m) => spSt(`Conectado como ${m?.display_name || m?.id || "tu cuenta"}${m?.product ? ` (${m.product})` : ""}`)).catch(() => spSt("Conectado"));
}
$("btnSpCopy").addEventListener("click", () => navigator.clipboard.writeText(Spotify.redirectUri()).then(() => spSt("Redirect URI copiada")));
$("btnSpSave").addEventListener("click", async () => {
  const c = await Spotify.saveConfig({ clientId: $("spClient").value });
  if (!c.clientId) return spSt("Falta el Client ID", true);
  spSt("Abriendo el login de Spotify…");
  try {
    await Spotify.login();
    await renderSpotify();
  } catch (e) {
    spSt(/redirect/i.test(e.message) ? "Spotify rechaza el redirect: añade la Redirect URI de arriba en tu app" : `No se pudo conectar: ${e.message}`, true);
  }
});
$("btnSpLogout").addEventListener("click", async () => { await Spotify.logout(); spSt("Desconectado"); renderSpotify(); });
renderSpotify();

/* ---------- General: formato de hora ---------- */
const timeRadios = [...document.querySelectorAll('input[name="timeFormat"]')];
const syncTimeFmt = (v) => timeRadios.forEach((r) => (r.checked = r.value === (v === "12" ? "12" : "24")));
chrome.storage.local.get("timeFormat", (o) => syncTimeFmt(o.timeFormat));
timeRadios.forEach((r) => r.addEventListener("change", () => r.checked && chrome.storage.local.set({ timeFormat: r.value })));
chrome.storage.onChanged.addListener((ch, area) => { if (area === "local" && ch.timeFormat) syncTimeFmt(ch.timeFormat.newValue); });
