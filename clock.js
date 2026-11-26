/* ==========================================================================
   Hora: alarmas y temporizador / pomodoro (compartido por el service worker y la página).
   clockAlarms: [{ id, time: "HH:MM", days: [0-6] (vacío = una vez), label, on }]
   clockTimer:  { mode: "timer"|"pomodoro", end, paused, remaining, label, phase, round, pomo } | null
   El service worker lo dispara con chrome.alarms; la página, de reserva, si ve el
   temporizador vencido y sin procesar (p. ej. service worker sin recargar).
   ========================================================================== */
/* ---------- Avisos: notificación de escritorio + modal en el dashboard ---------- */
const DASH_ALERTS_KEY = "dashAlerts"; // [{ id, kind, title, message, context, url, ts }]
const DASH_ALERTS_MAX_AGE = 3 * 3600e3;

/* Preferencias por tipo de aviso: notificación de escritorio, cómo se ve en el dashboard y sonido */
const ALERT_PREFS_KEY = "alertPrefs"; // { [tipo]: { desktop, screen: "modal"|"toast"|"none", sound } }
const ALERT_KINDS = {
  ev: "Agenda (antes de eventos)",
  jk: "Jenkins",
  nr: "New Relic",
  se: "Sentry",
  alarm: "Reloj · alarmas",
  timer: "Reloj · temporizador y pomodoro"
};
const ALERT_DEFAULT = { desktop: true, screen: "modal", sound: true };

async function alertPrefs() {
  const saved = (await chrome.storage.local.get(ALERT_PREFS_KEY))[ALERT_PREFS_KEY] || {};
  return Object.fromEntries(Object.keys(ALERT_KINDS).map((k) => [k, { ...ALERT_DEFAULT, ...(saved[k] || {}) }]));
}

/**
 * Avisa según las preferencias del tipo: notificación de Chrome y/o cola que muestran
 * las pestañas del dashboard (modal o toast). `pref` fuerza el tipo (p. ej. "alarm").
 */
async function notifyDash(id, opts, cb, pref) {
  const kind = id.slice(0, id.indexOf("|"));
  const pk = pref || kind;
  const p = (await alertPrefs())[pk] || ALERT_DEFAULT;
  if (p.desktop) chrome.notifications.create(id, { ...opts, silent: !p.sound }, cb);
  else cb?.(id);
  if (p.screen === "none") return;
  const url = ["jk", "nr", "se", "ev"].includes(kind) ? id.slice(3, id.lastIndexOf("|")) : "";
  const st = await chrome.storage.local.get(DASH_ALERTS_KEY);
  const now = Date.now();
  const list = (st[DASH_ALERTS_KEY] || []).filter((a) => now - a.ts < DASH_ALERTS_MAX_AGE);
  list.push({ id, kind, pref: pk, screen: p.screen, sound: p.sound, title: opts.title, message: opts.message, context: opts.contextMessage || "", url, ts: now });
  await chrome.storage.local.set({ [DASH_ALERTS_KEY]: list.slice(-20) });
}

async function dismissDashAlerts(ids) {
  const st = await chrome.storage.local.get(DASH_ALERTS_KEY);
  const list = st[DASH_ALERTS_KEY] || [];
  const next = ids ? list.filter((a) => !ids.includes(a.id)) : [];
  if (next.length !== list.length) await chrome.storage.local.set({ [DASH_ALERTS_KEY]: next });
}

const ClockCore = (() => {
  const ALARMS_KEY = "clockAlarms";
  const TIMER_KEY = "clockTimer";
  const POMO = { work: 25, short: 5, long: 15, every: 4 };

  /** Próximo instante (hora local del equipo) de una alarma. */
  function nextAlarmTime(a, from = Date.now()) {
    const [h, m] = a.time.split(":").map(Number);
    for (let i = 0; i < 8; i++) {
      const d = new Date(from);
      d.setDate(d.getDate() + i);
      d.setHours(h, m, 0, 0);
      if (+d <= from) continue;
      if (!a.days?.length || a.days.includes(d.getDay())) return +d;
    }
    return null;
  }

  function notify(title, message, context) {
    notifyDash(`ck|${Date.now()}`, {
      type: "basic", iconUrl: "icons/icon128.png", title, message,
      contextMessage: context || "Hora", requireInteraction: true, priority: 2, silent: false
    }, null, /alarma/i.test(context || "") ? "alarm" : "timer");
  }

  let firing = false;
  /** Fin del temporizador: avisa y, en pomodoro, encadena la siguiente fase. */
  async function fireTimer() {
    if (firing) return;
    firing = true;
    try {
      const st = await chrome.storage.local.get(TIMER_KEY);
      const t = st[TIMER_KEY];
      if (!t || t.paused || !t.end || t.end > Date.now() + 2000) return;
      if (t.mode !== "pomodoro") {
        notify(`⏲️ ${t.label || "Temporizador"}`, "¡Tiempo!", "Hora · temporizador");
        await chrome.storage.local.set({ [TIMER_KEY]: { ...t, end: null, done: Date.now() } });
        return;
      }
      const p = { ...POMO, ...(t.pomo || {}) };
      let { phase = "work", round = 1 } = t;
      if (phase === "work") {
        const long = round % p.every === 0;
        phase = long ? "long" : "short";
        notify(`🍅 Pomodoro ${round} hecho`, `${long ? "Descanso largo" : "Descanso"}: ${long ? p.long : p.short} min${t.label ? ` · ${t.label}` : ""}`, "Hora · pomodoro");
      } else {
        round += 1;
        phase = "work";
        notify("☕ Fin del descanso", `Pomodoro ${round}: ${p.work} min${t.label ? ` · ${t.label}` : ""}`, "Hora · pomodoro");
      }
      const mins = phase === "work" ? p.work : phase === "long" ? p.long : p.short;
      await chrome.storage.local.set({ [TIMER_KEY]: { ...t, phase, round, start: Date.now(), dur: mins * 60e3, end: Date.now() + mins * 60e3 } });
    } finally {
      firing = false;
    }
  }

  async function fireAlarm(id) {
    const st = await chrome.storage.local.get(ALARMS_KEY);
    const alarms = st[ALARMS_KEY] || [];
    const a = alarms.find((x) => x.id === id);
    if (!a || !a.on) return false;
    notify(`⏰ ${a.time}${a.label ? ` · ${a.label}` : ""}`, a.days?.length ? "Alarma" : "Alarma (una vez)", "Hora · alarma");
    if (!a.days?.length) { a.on = false; await chrome.storage.local.set({ [ALARMS_KEY]: alarms }); }
    return true;
  }

  return { ALARMS_KEY, TIMER_KEY, POMO, nextAlarmTime, notify, fireTimer, fireAlarm };
})();

self.ClockCore = ClockCore;
self.notifyDash = notifyDash;
self.dismissDashAlerts = dismissDashAlerts;
self.DASH_ALERTS_KEY = DASH_ALERTS_KEY;
self.ALERT_PREFS_KEY = ALERT_PREFS_KEY;
self.ALERT_KINDS = ALERT_KINDS;
self.ALERT_DEFAULT = ALERT_DEFAULT;
self.alertPrefs = alertPrefs;
