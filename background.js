// Service worker del Dashboard (MV3)
// Cada minuto:
//  - total de correos no leídos (INBOX) de todas las cuentas -> badge del icono
//  - Jenkins: notificaciones de Chrome para los jobs de las tarjetas con la campana activa
//    (aprobación pendiente, build fallido o inestable). Funciona aunque no haya ninguna pestaña abierta.
//  - Agenda: aviso X minutos antes de cada evento (tarjetas Agenda con la campana configurada)
// Además, alarmas y temporizador/pomodoro de la tarjeta Hora (chrome.alarms con hora exacta).

importScripts("auth.js", "jenkins.js", "newrelic.js", "sentry.js", "clock.js");

const ALARM = "refreshDashboard";

function ensureAlarm() {
  chrome.alarms.get(ALARM, (a) => {
    if (!a) chrome.alarms.create(ALARM, { periodInMinutes: 1 });
  });
}

const tick = () => { updateBadge(); checkJenkins(); checkNewRelic(); checkSentry(); checkCalendarReminders(); };
/* Reglas de red (declarativeNetRequest) con el ID de esta instalación, sin
   escribirlo en el código: 1) Referer para los embeds de YouTube (sin él dan
   error 153); 2) Origin/Referer de Factorial para su GraphQL (solo desde aquí). */
async function setupNetRules() {
  const id = chrome.runtime.id;
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1, 2],
    addRules: [
      { id: 1, priority: 1,
        action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "set", value: `https://${id}.chromiumapp.org/` }] },
        condition: { urlFilter: "||youtube-nocookie.com/embed/*dashext=1", resourceTypes: ["sub_frame"] } },
      { id: 2, priority: 1,
        action: { type: "modifyHeaders", requestHeaders: [
          { header: "origin", operation: "set", value: "https://app.factorialhr.com" },
          { header: "referer", operation: "set", value: "https://app.factorialhr.com/" }] },
        condition: { urlFilter: "||api.factorialhr.com/graphql", initiatorDomains: [id], resourceTypes: ["xmlhttprequest"] } }
    ]
  }).catch((e) => console.warn("DNR", e));
}

chrome.runtime.onInstalled.addListener(() => { setupNetRules(); ensureAlarm(); tick(); scheduleClock(); });
chrome.runtime.onStartup.addListener(() => { setupNetRules(); ensureAlarm(); tick(); scheduleClock(); });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) tick();
  else if (alarm.name.startsWith("ck|")) fireClockAlarm(alarm.name.slice(3));
  else if (alarm.name === CK_TIMER_ALARM) fireTimer();
});

async function updateBadge() {
  const accounts = await Auth.list();
  if (!accounts.length) return chrome.action.setBadgeText({ text: "" });

  // cachedOnly: nunca abre flujos de login desde segundo plano
  const counts = await Promise.allSettled(accounts.map((acc) =>
    Auth.fetch(acc, "https://gmail.googleapis.com/gmail/v1/users/me/labels/INBOX", { cachedOnly: true })
      .then((l) => l.messagesUnread || 0)));

  const total = counts.reduce((n, r) => n + (r.status === "fulfilled" ? r.value : 0), 0);
  await chrome.action.setBadgeBackgroundColor({ color: "#5b5bd6" });
  await chrome.action.setBadgeText({ text: total ? (total > 99 ? "99+" : String(total)) : "" });
}

/* ==========================================================================
   Jenkins -> notificaciones
   ========================================================================== */
const JK_STATE_KEY = "jkNotifyState"; // { [job]: [claves ya avisadas, p. ej. "123:input", "123:FAILURE"] }

/** Jobs a vigilar: los de todas las tarjetas Jenkins con config.notify, en cualquier setup. */
async function watchedJobs() {
  const { setups, layout } = await chrome.storage.local.get(["setups", "layout"]);
  const layouts = [...(setups?.items || []).map((s) => s.layout || []), layout || []];
  const jobs = new Set();
  for (const l of layouts) for (const inst of l) {
    if (inst.type === "jenkins" && inst.config?.notify) (inst.config.jobs || []).forEach((j) => jobs.add(j));
  }
  return [...jobs];
}

let checking = false;
async function checkJenkins() {
  if (checking) return;
  checking = true;
  try {
    const cfg = await Jenkins.config();
    const jobs = await watchedJobs();
    if (!Jenkins.configured(cfg) || !jobs.length) return;
    const store = await chrome.storage.local.get(JK_STATE_KEY);
    const seen = store[JK_STATE_KEY] || {};
    const next = {};
    const tree = "name,fullName,url,lastBuild[number,result,building,url]";

    await Promise.all(jobs.map(async (name) => {
      let job;
      try { job = await Jenkins.api(`${Jenkins.jobPath(name)}/api/json?tree=${tree}`, cfg); } catch (_) { next[name] = seen[name] || []; return; }
      const b = job.lastBuild;
      const keys = [];
      if (b?.building) {
        try {
          const d = await Jenkins.api(`${Jenkins.jobPath(name)}/${b.number}/wfapi/describe`, cfg);
          if (d.status === "PAUSED_PENDING_INPUT") {
            const stage = (d.stages || []).find((s) => s.status === "PAUSED_PENDING_INPUT")?.name || "";
            keys.push({ key: `${b.number}:input`, title: `⏸ ${name} #${b.number}`, message: `Esperando aprobación${stage ? `: ${stage}` : ""}`, url: b.url + "input/", sticky: true });
          }
        } catch (_) { /* no es pipeline */ }
      } else if (b && (b.result === "FAILURE" || b.result === "UNSTABLE")) {
        keys.push({ key: `${b.number}:${b.result}`, title: `${b.result === "FAILURE" ? "❌" : "⚠️"} ${name} #${b.number}`, message: b.result === "FAILURE" ? "Build fallido" : "Build inestable", url: b.url });
      }
      const prev = seen[name];
      // Primera vez que se vigila este job: se toma como referencia, sin avisar de lo antiguo
      if (prev) {
        for (const k of keys) {
          if (prev.includes(k.key)) continue;
          notifyDash(`jk|${k.url}|${Date.now()}`, {
            type: "basic",
            iconUrl: "icons/icon128.png",
            title: k.title,
            message: k.message,
            contextMessage: "Jenkins · clic para abrir",
            requireInteraction: !!k.sticky,
            priority: k.sticky ? 2 : 1
          });
        }
      }
      next[name] = [...new Set([...(prev || []), ...keys.map((k) => k.key)])].slice(-20);
    }));
    await chrome.storage.local.set({ [JK_STATE_KEY]: next });
  } finally {
    checking = false;
  }
}

/* ==========================================================================
   New Relic -> notificaciones (issues críticas en apps vigiladas)
   ========================================================================== */
const NR_STATE_KEY = "nrNotifyState"; // { ready: true, seen: [issueId…] }

async function watchedApps() {
  const { setups, layout } = await chrome.storage.local.get(["setups", "layout"]);
  const layouts = [...(setups?.items || []).map((s) => s.layout || []), layout || []];
  const apps = new Set();
  for (const l of layouts) for (const inst of l) {
    if (inst.type === "newrelic" && inst.config?.notify) (inst.config.apps || []).forEach((a) => apps.add(a));
  }
  return [...apps];
}

let nrChecking = false;
async function checkNewRelic() {
  if (nrChecking) return;
  nrChecking = true;
  try {
    const cfg = await NewRelic.config();
    const apps = await watchedApps();
    if (!NewRelic.configured(cfg) || !apps.length) return;
    const issues = await NewRelic.openIssues(cfg);
    const { [NR_STATE_KEY]: st = {} } = await chrome.storage.local.get(NR_STATE_KEY);
    const seen = new Set(st.seen || []);
    const relevant = issues.filter((i) => i.priority === "CRITICAL" && (i.entityNames || []).some((n) => apps.some((a) => n.includes(a))));
    if (st.ready) {
      for (const i of relevant) {
        if (seen.has(i.issueId)) continue;
        const title = Array.isArray(i.title) ? i.title[0] : i.title;
        notifyDash(`nr|https://one.newrelic.com/alerts-ai/issues-and-activity?account=${cfg.accountId}|${Date.now()}`, {
          type: "basic",
          iconUrl: "icons/icon128.png",
          title: `🔴 New Relic · ${(i.entityNames || [])[0] || "issue crítica"}`,
          message: String(title || "Issue crítica abierta").slice(0, 200),
          contextMessage: "New Relic · clic para abrir",
          requireInteraction: true,
          priority: 2
        });
      }
    }
    // Se guardan las abiertas ahora (las cerradas salen solas); primera pasada = referencia
    await chrome.storage.local.set({ [NR_STATE_KEY]: { ready: true, seen: issues.map((i) => i.issueId) } });
  } catch (e) {
    console.warn("New Relic", e.message);
  } finally {
    nrChecking = false;
  }
}

/* ==========================================================================
   Sentry -> notificaciones (issues nuevas error/fatal en proyectos vigilados)
   ========================================================================== */
const SE_STATE_KEY = "seNotifyState"; // { ready: true, seen: [issueId…] }

async function watchedSentryProjects() {
  const { setups, layout } = await chrome.storage.local.get(["setups", "layout"]);
  const layouts = [...(setups?.items || []).map((s) => s.layout || []), layout || []];
  const slugs = new Set();
  for (const l of layouts) for (const inst of l) {
    if (inst.type === "sentry" && inst.config?.notify) (inst.config.projects || []).forEach((p) => slugs.add(p));
  }
  return [...slugs];
}

let seChecking = false;
async function checkSentry() {
  if (seChecking) return;
  seChecking = true;
  try {
    const cfg = await Sentry.config();
    const slugs = await watchedSentryProjects();
    if (!Sentry.configured(cfg) || !slugs.length) return;
    const projects = await Sentry.projects(cfg);
    const ids = slugs.map((s) => projects.find((p) => p.slug === s)?.id).filter(Boolean);
    if (!ids.length) return;
    const fresh = (await Sentry.issues(ids, { mode: "new", period: "24h", limit: 50 }, cfg))
      .filter((i) => i.level === "error" || i.level === "fatal");
    const { [SE_STATE_KEY]: st = {} } = await chrome.storage.local.get(SE_STATE_KEY);
    const seen = new Set(st.seen || []);
    if (st.ready) {
      for (const i of fresh) {
        if (seen.has(i.id)) continue;
        notifyDash(`se|${i.permalink}|${Date.now()}`, {
          type: "basic",
          iconUrl: "icons/icon128.png",
          title: `🐞 Sentry · ${i.project?.slug || ""} · ${i.shortId}`,
          message: String(i.title || "Issue nueva").slice(0, 200),
          contextMessage: `${i.level} · ${i.count} eventos · clic para abrir`,
          priority: i.level === "fatal" ? 2 : 1
        });
      }
    }
    await chrome.storage.local.set({ [SE_STATE_KEY]: { ready: true, seen: [...new Set([...fresh.map((i) => i.id), ...seen])].slice(0, 500) } });
  } catch (e) {
    console.warn("Sentry", e.message);
  } finally {
    seChecking = false;
  }
}

chrome.notifications.onClicked.addListener((id) => {
  dismissDashAlerts([id]);
  if (id.startsWith("ck|")) return chrome.notifications.clear(id);
  if (id.startsWith("ev|")) {
    const url = id.slice(3, id.lastIndexOf("|")).split("\n")[0];
    if (url) chrome.tabs.create({ url });
    return chrome.notifications.clear(id);
  }
  if (!id.startsWith("jk|") && !id.startsWith("nr|") && !id.startsWith("se|")) return;
  const url = id.slice(3, id.lastIndexOf("|"));
  chrome.tabs.create({ url });
  chrome.notifications.clear(id);
});

// Al activar/desactivar la campana (cambia la config de las tarjetas), revisar ya
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.setups || changes.layout) { checkJenkins(); checkNewRelic(); checkSentry(); calFetchedAt = 0; checkCalendarReminders(); }
  if (changes[CK_ALARMS_KEY] || changes[CK_TIMER_KEY]) scheduleClock();
});

/* ==========================================================================
   Hora: alarmas y temporizador / pomodoro (lógica en clock.js)
   ========================================================================== */
const CK_ALARMS_KEY = ClockCore.ALARMS_KEY;
const CK_TIMER_KEY = ClockCore.TIMER_KEY;
const CK_TIMER_ALARM = "ckTimer";
const nextAlarmTime = ClockCore.nextAlarmTime;
const fireTimer = ClockCore.fireTimer;

async function scheduleClock() {
  const st = await chrome.storage.local.get([CK_ALARMS_KEY, CK_TIMER_KEY]);
  const alarms = st[CK_ALARMS_KEY] || [];
  const existing = (await chrome.alarms.getAll()).filter((a) => a.name.startsWith("ck|"));
  const want = new Map();
  for (const a of alarms) if (a.on) { const t = nextAlarmTime(a); if (t) want.set(`ck|${a.id}`, t); }
  for (const a of existing) if (!want.has(a.name) || Math.abs(a.scheduledTime - want.get(a.name)) > 1000) await chrome.alarms.clear(a.name);
  for (const [name, when] of want) {
    const cur = existing.find((a) => a.name === name);
    if (!cur || Math.abs(cur.scheduledTime - when) > 1000) chrome.alarms.create(name, { when });
  }
  const t = st[CK_TIMER_KEY];
  const cur = await chrome.alarms.get(CK_TIMER_ALARM);
  if (t && !t.paused && t.end) {
    if (t.end <= Date.now()) return fireTimer();
    if (!cur || Math.abs(cur.scheduledTime - t.end) > 1000) chrome.alarms.create(CK_TIMER_ALARM, { when: t.end });
  } else if (cur) chrome.alarms.clear(CK_TIMER_ALARM);
}

async function fireClockAlarm(id) {
  if (await ClockCore.fireAlarm(id)) scheduleClock();
}

/* ==========================================================================
   Agenda -> aviso antes de cada evento
   Tarjetas Agenda con config.remind = [minutos antes…]. Se piden los eventos de las
   próximas 12 h cada 5 min (token en caché, sin abrir login) y se guardan para seguir
   avisando aunque el token caduque.
   ========================================================================== */
const CAL_QUEUE_KEY = "calRemindQueue"; // { events: [{ key, title, start, link, meet, cal, leads }], at }
const CAL_SEEN_KEY = "calRemindSeen";   // ["key|lead", …]
let calFetchedAt = 0;
let calChecking = false;

async function remindCards() {
  const { setups, layout } = await chrome.storage.local.get(["setups", "layout"]);
  const layouts = [...(setups?.items || []).map((s) => s.layout || []), layout || []];
  const byCal = new Map(); // calKey -> Set(leads)
  for (const l of layouts) for (const inst of l) {
    const leads = inst.type === "agenda" ? inst.config?.remind || [] : [];
    if (!leads.length) continue;
    for (const k of inst.config.calendars || []) {
      const s = byCal.get(k) || new Set();
      leads.forEach((x) => s.add(x));
      byCal.set(k, s);
    }
  }
  return byCal;
}

/** Enlace de Google (Meet, evento) con authuser para que abra con la cuenta del calendario. */
function withAuthUser(url, email) {
  if (!url || !email) return url;
  try {
    const u = new URL(url);
    if (!/(^|\.)google\.com$/.test(u.hostname)) return url; // Zoom/Teams: tal cual
    u.searchParams.set("authuser", email);
    return u.toString();
  } catch (_) { return url; }
}

async function fetchReminderEvents(byCal) {
  const accounts = await Auth.list();
  const now = Date.now();
  const timeMin = new Date(now - 5 * 60e3).toISOString(), timeMax = new Date(now + 12 * 3600e3).toISOString();
  const out = [];
  let ok = 0;
  await Promise.all([...byCal].map(async ([calKey, leads]) => {
    const i = calKey.indexOf("|");
    const acc = accounts.find((a) => a.id === calKey.slice(0, i));
    if (!acc) return;
    try {
      const data = await Auth.fetch(acc, `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calKey.slice(i + 1))}/events?timeMin=${timeMin}&timeMax=${timeMax}&singleEvents=true&orderBy=startTime&maxResults=50`, { cachedOnly: true });
      ok++;
      for (const e of data.items || []) {
        if (e.status === "cancelled" || !e.start?.dateTime) continue;
        if ((e.attendees || []).find((a) => a.self)?.responseStatus === "declined") continue;
        out.push({
          key: `${calKey}|${e.id}|${e.start.dateTime}`, title: e.summary || "(Sin título)", start: Date.parse(e.start.dateTime),
          link: e.htmlLink || "", meet: e.hangoutLink || e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri || "",
          location: e.location || "", leads: [...leads]
        });
      }
    } catch (_) { /* token caducado: se usa la cola guardada */ }
  }));
  return ok ? out : null;
}

async function checkCalendarReminders() {
  if (calChecking) return;
  calChecking = true;
  try {
    const byCal = await remindCards();
    if (!byCal.size) return;
    const st = await chrome.storage.local.get([CAL_QUEUE_KEY, CAL_SEEN_KEY, "timeFormat"]);
    const timeFmt = st.timeFormat;
    let queue = st[CAL_QUEUE_KEY]?.events || [];
    if (Date.now() - calFetchedAt > 5 * 60e3) {
      const fresh = await fetchReminderEvents(byCal);
      if (fresh) {
        // Dedupe: mismo evento en dos calendarios
        const seenEv = new Set();
        queue = fresh.filter((e) => { const k = `${e.title}|${e.start}`; return !seenEv.has(k) && seenEv.add(k); });
        calFetchedAt = Date.now();
        await chrome.storage.local.set({ [CAL_QUEUE_KEY]: { events: queue, at: Date.now() } });
      }
    }
    const seen = new Set(st[CAL_SEEN_KEY] || []);
    const now = Date.now();
    let changed = false;
    const accounts = await Auth.list().catch(() => []);
    for (const e of queue) {
      // La campana pudo cambiar después de pedir la cola: se usan los minutos actuales de sus calendarios
      const calKey = e.key.split("|").slice(0, 2).join("|");
      const leads = byCal.has(calKey) ? [...byCal.get(calKey)] : e.leads;
      // Solo el aviso más cercano que toque (si se abre Chrome tarde no salen todos de golpe)
      const due = leads.filter((l) => now >= e.start - l * 60e3 && now < e.start + 60e3 && !seen.has(`${e.key}|${l}`)).sort((a, b) => a - b);
      if (!due.length) continue;
      due.forEach((l) => seen.add(`${e.key}|${l}`));
      changed = true;
      const mins = Math.max(0, Math.round((e.start - now) / 60e3));
      const st = new Date(e.start);
      const hhmm = timeFmt === "12" ? `${st.getHours() % 12 || 12}:${String(st.getMinutes()).padStart(2, "0")} ${st.getHours() < 12 ? "am" : "pm"}`
        : st.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
      const email = accounts.find((a) => a.id === e.key.split("|")[0])?.email;
      notifyDash(`ev|${withAuthUser(e.meet || e.link, email)}|${Date.now()}`, {
        type: "basic", iconUrl: "icons/icon128.png",
        title: `📅 ${e.title}`,
        message: mins ? `Empieza en ${mins} min (${hhmm})` : `Empieza ahora (${hhmm})`,
        contextMessage: `Agenda · ${e.meet ? "clic para unirte a la videollamada" : "clic para abrir el evento"}${e.location ? ` · ${e.location}` : ""}`,
        requireInteraction: true, priority: 2
      });
    }
    if (changed) await chrome.storage.local.set({ [CAL_SEEN_KEY]: [...seen].slice(-300) });
  } finally {
    calChecking = false;
  }
}
