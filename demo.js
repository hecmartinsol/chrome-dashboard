/* ==========================================================================
   Modo demo: abre newtab.html?demo para ver el dashboard con datos ficticios.
   - chrome.storage se sustituye por un almacén en memoria: no lee ni escribe
     tu configuración real.
   - Google (Calendar, Gmail, Tasks), Jira y Jenkins devuelven datos inventados.
   - El clima y los festivos usan sus APIs públicas reales.
   Se usa para las capturas del README y para probar la interfaz sin cuentas.
   ========================================================================== */
(() => {
  if (!new URLSearchParams(location.search).has("demo")) return;
  document.documentElement.classList.add("is-demo");

  /* ---------- Almacén en memoria ---------- */
  const now = new Date();
  const day0 = new Date(now); day0.setHours(0, 0, 0, 0);
  const at = (d, h, m = 0) => { const x = new Date(day0); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x; };
  const ymdL = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const G = 2; // rejilla fina
  const L = (id, type, x, y, w, h, config = {}) => ({ id, type, x: x * G, y: y * G, w: w * G, h: h * G, config });
  const JOBS = [
    "ci-build-checkout-service", "ci-run-e2e-checkout-service-bdd-testing", "infrak8s-deploy-checkout-service",
    "ci-build-payments-service", "infrak8s-deploy-payments-service", "ci-build-web", "infrak8s-deploy-web", "db-migrations"
  ];
  const work = [
    L("clock-1", "clock", 0, 0, 3, 5), L("weather-1", "weather", 3, 0, 3, 5, { location: { lat: 40.4168, lon: -3.7038, name: "Madrid" } }),
    L("deploy-1", "deploy", 6, 0, 3, 5), L("focus-1", "focus", 9, 0, 3, 5),
    L("agenda-1", "agenda", 0, 5, 3, 8, { calendars: ["demo|primary", "demo|personal"] }),
    L("mail-1", "mail", 3, 5, 5, 8, { compact: true }),
    L("tasks-1", "tasks", 8, 5, 4, 8, { list: "demo|list1", sort: "date" })
  ];
  const dev = [
    L("jira-1", "jira", 0, 0, 6, 13, { prsMode: "all" }),
    L("jenkins-1", "jenkins", 6, 0, 6, 8, { jobs: JOBS, groupBy: "view" }),
    L("deploy-2", "deploy", 6, 8, 3, 5), L("clock-2", "clock", 9, 8, 3, 5)
  ];
  const mem = {
    local: {
      accounts: [{ id: "demo", kind: "chrome", email: "alex@example.com", needsAuth: false, addedAt: Date.now() }],
      setups: { active: "s1", gridV: 2, items: [{ id: "s1", name: "Trabajo", layout: work }, { id: "s2", name: "Dev", layout: dev }] },
      layout: work,
      jira: { site: "demo.atlassian.net", email: "alex@example.com", token: "demo" },
      jenkins: { url: "https://jenkins.example.com", user: "alex", token: "demo" },
      timeFormat: "24"
    },
    sync: { theme: new URLSearchParams(location.search).get("theme") || "dark" }
  };
  const listeners = new Set();
  const area = (name) => ({
    get(keys, cb) {
      const src = mem[name];
      let out = {};
      if (keys == null) out = structuredClone(src);
      else if (typeof keys === "string") { if (keys in src) out[keys] = structuredClone(src[keys]); }
      else if (Array.isArray(keys)) keys.forEach((k) => { if (k in src) out[k] = structuredClone(src[k]); });
      else Object.entries(keys).forEach(([k, def]) => { out[k] = k in src ? structuredClone(src[k]) : def; });
      if (cb) { setTimeout(() => cb(out)); return; }
      return Promise.resolve(out);
    },
    set(obj, cb) {
      const ch = {};
      for (const [k, v] of Object.entries(obj)) { ch[k] = { oldValue: mem[name][k], newValue: v }; mem[name][k] = structuredClone(v); }
      setTimeout(() => listeners.forEach((fn) => fn(ch, name)));
      if (cb) { setTimeout(cb); return; }
      return Promise.resolve();
    },
    remove(keys, cb) {
      [].concat(keys).forEach((k) => delete mem[name][k]);
      if (cb) { setTimeout(cb); return; }
      return Promise.resolve();
    }
  });
  const storage = { local: area("local"), sync: area("sync"), session: area("local"),
    onChanged: { addListener: (fn) => listeners.add(fn), removeListener: (fn) => listeners.delete(fn), hasListener: (fn) => listeners.has(fn) } };
  try { Object.defineProperty(chrome, "storage", { value: storage, configurable: true }); } catch (_) { chrome.storage = storage; }

  /* ---------- Google: Calendar, Gmail, Tasks ---------- */
  const people = ["Lucía Romero", "Marcos Vidal", "Sara Núñez", "Iván Ortega", "Nora Blanco", "Equipo Plataforma"];
  const email = (n) => `${n.toLowerCase().normalize("NFD").replace(/[^a-z ]/g, "").replace(/ /g, ".")}@example.com`;
  const MAILS = [
    // id, thread, from, subject, snippet, minutos atrás, no leído, etiquetas
    ["m1", "t1", 1, "Re: Revisión del diseño del nuevo checkout", "Me parece bien, solo cambiaría el orden de los pasos 2 y 3…", 12, true, ["L1"]],
    ["m2", "t2", 5, "Incidencia resuelta: latencia en pagos", "El pico de las 10:40 venía de un timeout del proveedor. Ya está mitigado.", 48, true, []],
    ["m3", "t1", 0, "Re: Revisión del diseño del nuevo checkout", "Os paso la versión 3 con los comentarios aplicados.", 95, false, ["L1"]],
    ["m4", "t3", 2, "Planificación del sprint 42", "Adjunto la propuesta de objetivos y la capacidad del equipo.", 180, false, ["L2"]],
    ["m5", "t1", 1, "Revisión del diseño del nuevo checkout", "¿Podéis echarle un ojo antes del jueves?", 300, false, ["L1"]],
    ["m6", "t4", 3, "Tu informe semanal de despliegues", "14 despliegues, 0 rollbacks, tiempo medio de pipeline 9 min.", 1500, false, []],
    ["m7", "t5", 4, "Invitación: retro del trimestre", "Viernes 12:00 · Sala Atlas y Meet", 2900, true, []],
    ["m8", "t6", 2, "Re: Presupuesto de infraestructura 2027", "Con los ajustes de reservas bajamos un 18 %.", 4400, false, ["L2"]]
  ].map(([id, threadId, p, subject, snippet, ago, unread, labels]) => ({ id, threadId, from: people[p], subject, snippet, date: Date.now() - ago * 60e3, unread, labels }));

  function calEvents(calId, from, to) {
    const out = [];
    for (let d = new Date(from); d < to; d.setDate(d.getDate() + 1)) {
      const off = Math.round((new Date(d).setHours(0, 0, 0, 0) - day0) / 864e5);
      const wd = d.getDay();
      const ev = (id, h1, m1, h2, m2, summary, extra = {}) => out.push({
        id: `${calId}-${off}-${id}`, status: "confirmed", summary, htmlLink: "https://calendar.google.com/",
        start: { dateTime: at(off, h1, m1).toISOString() }, end: { dateTime: at(off, h2, m2).toISOString() }, ...extra });
      if (calId === "primary" && wd > 0 && wd < 6) {
        ev("std", 9, 30, 9, 45, "Daily del equipo", { hangoutLink: "https://meet.google.com/abc-defg-hij", attendees: [{ email: "alex@example.com", self: true, responseStatus: "accepted" }, { email: email(people[0]) }, { email: email(people[1]) }] });
        if (wd % 2) ev("foc", 10, 0, 12, 0, "Bloque de foco");
        if (wd === 2 || wd === 4) ev("one", 12, 30, 13, 0, `1:1 con ${people[2]}`, { hangoutLink: "https://meet.google.com/xyz-abcd-efg" });
        ev("lun", 14, 0, 15, 0, "Comida");
        if (wd === 3) ev("arch", 15, 30, 16, 30, "Revisión de arquitectura", { location: "Sala Atlas" });
        if (wd === 1) ev("plan", 16, 0, 17, 0, "Planificación del sprint", { hangoutLink: "https://meet.google.com/pln-sprn-tqq" });
        if (wd === 5) ev("retro", 12, 0, 13, 0, "Retro del trimestre", { hangoutLink: "https://meet.google.com/rtr-qqqq-aaa" });
      }
      if (calId === "personal") {
        if (wd === 2 || wd === 4) ev("gym", 19, 0, 20, 0, "Entreno");
        if (wd === 6) ev("run", 9, 0, 10, 30, "Rodaje largo");
      }
    }
    return out;
  }

  const TASK_ITEMS = [
    { id: "k1", title: "Preparar la demo del checkout", notes: "Slides + vídeo corto del flujo nuevo", due: 0, position: "01" },
    { id: "k1a", title: "Grabar el vídeo", parent: "k1", due: null, position: "01" },
    { id: "k1b", title: "Revisar las slides con Lucía", parent: "k1", due: null, position: "02", status: "completed" },
    { id: "k2", title: "Responder a Marcos sobre el presupuesto", due: 0, position: "02" },
    { id: "k3", title: "Revisar la PR de pagos", due: 1, position: "03" },
    { id: "k4", title: "Actualizar el runbook de despliegues", due: 3, position: "04" },
    { id: "k5", title: "Renovar el certificado de staging", due: -1, position: "05" },
    { id: "k6", title: "Leer el RFC de observabilidad", due: 9, position: "06" },
    { id: "k7", title: "Ideas para la retro", due: null, position: "07" },
    { id: "k8", title: "Enviar el informe mensual", due: -3, position: "08", status: "completed" }
  ].map((t) => ({ kind: "tasks#task", status: "needsAction", updated: new Date().toISOString(), ...t,
    due: t.due == null ? undefined : `${ymdL(at(t.due, 0))}T00:00:00.000Z` }));

  function google(url, opts = {}) {
    const u = new URL(url);
    const p = u.pathname;
    const method = opts.method || "GET";
    if (method !== "GET") return Promise.resolve(opts.body && typeof opts.body === "object" ? { ...opts.body } : {});
    if (p.endsWith("/calendarList")) return { items: [
      { id: "primary", summary: "alex@example.com", summaryOverride: "Trabajo", backgroundColor: "#3e63dd", primary: true, accessRole: "owner" },
      { id: "personal", summary: "Personal", backgroundColor: "#30a46c", accessRole: "owner" }] };
    const ce = p.match(/\/calendars\/([^/]+)\/events$/);
    if (ce) return { items: calEvents(decodeURIComponent(ce[1]), new Date(u.searchParams.get("timeMin")), new Date(u.searchParams.get("timeMax"))) };
    if (p.endsWith("/labels/INBOX")) return { messagesUnread: MAILS.filter((m) => m.unread).length };
    if (p.endsWith("/labels")) return { labels: [
      { id: "L1", name: "Producto", type: "user", color: { backgroundColor: "#4a86e8", textColor: "#ffffff" } },
      { id: "L2", name: "Equipo", type: "user", color: { backgroundColor: "#16a766", textColor: "#ffffff" } }] };
    if (p.endsWith("/messages")) {
      const q = u.searchParams.get("q") || "";
      let list = MAILS;
      if (q.includes("is:unread")) list = list.filter((m) => m.unread);
      if (q.includes("has:attachment")) list = list.filter((m) => m.id === "m4");
      return { messages: list.map((m) => ({ id: m.id, threadId: m.threadId })) };
    }
    const mm = p.match(/\/messages\/([^/]+)$/);
    if (mm) {
      const m = MAILS.find((x) => x.id === mm[1]);
      if (!m) return {};
      const body = btoa(unescape(encodeURIComponent(`<p>${m.snippet}</p><p>Un saludo,<br>${m.from}</p>`))).replace(/\+/g, "-").replace(/\//g, "_");
      return { id: m.id, threadId: m.threadId, snippet: m.snippet, internalDate: String(m.date),
        labelIds: ["INBOX", ...(m.unread ? ["UNREAD"] : []), ...m.labels],
        payload: { headers: [{ name: "Subject", value: m.subject }, { name: "From", value: `${m.from} <${email(m.from)}>` }],
          mimeType: "text/html", body: { data: body } } };
    }
    if (p.endsWith("/users/@me/lists")) return { items: [{ id: "list1", title: "Mis tareas" }, { id: "list2", title: "Casa" }] };
    const tl = p.match(/\/lists\/([^/]+)\/tasks$/);
    if (tl) return { items: decodeURIComponent(tl[1]) === "list1" ? structuredClone(TASK_ITEMS) : [] };
    if (p.includes("/userinfo")) return { email: "alex@example.com", name: "Alex" };
    return {};
  }
  const patchAuth = () => {
    Auth.bootstrap = async () => mem.local.accounts;
    Auth.list = async () => mem.local.accounts;
    Auth.fetch = async (acc, url, opts) => google(url, opts);
    Auth.scopedFetch = async () => { throw Object.assign(new Error("demo"), { status: 403 }); };
  };
  patchAuth();

  /* ---------- Jira y Jenkins (fetch) ---------- */
  const SITE = "https://demo.atlassian.net";
  const issue = (key, id, summary, type, status, cat, prio, extra = {}) => ({ id, key, fields: {
    summary, issuetype: { name: type }, status: { name: status, statusCategory: { key: cat } }, priority: { name: prio },
    project: { key: key.split("-")[0], name: key.startsWith("PAY") ? "Pagos" : "Checkout" }, updated: new Date().toISOString(),
    reporter: { displayName: extra.rep || "Lucía Romero", avatarUrls: {} }, duedate: extra.due || null,
    parent: extra.parent ? { key: extra.parent[0], fields: { summary: extra.parent[1], issuetype: { name: "Epic" }, status: { name: "En curso", statusCategory: { key: "indeterminate" } } } } : undefined,
    customfield_10000: extra.prs ? `{pullrequest={dataType=pullrequest, state=${extra.prs[1]}, stateCount=${extra.prs[0]}}, json={"cachedValue":{"errors":[],"summary":{"pullrequest":{"overall":{"count":${extra.prs[0]},"state":"${extra.prs[1]}","open":${extra.prs[1] === "OPEN"}},"byInstanceType":{"github":{"count":${extra.prs[0]},"name":"GitHub"}}}}},"isStale":false}}` : null
  } });
  const ISSUES = [
    issue("CHK-120", "9120", "Checkout en un solo paso: validar disponibilidad antes del pago", "Story", "En curso", "indeterminate", "High", { parent: ["CHK-100", "Checkout v2"], prs: [2, "OPEN"], due: ymdL(at(2, 0)) }),
    issue("CHK-124", "9124", "Errores de validación del formulario sin traducir", "Bug", "En revisión", "indeterminate", "Medium", { parent: ["CHK-100", "Checkout v2"], prs: [1, "OPEN"], rep: "Marcos Vidal" }),
    issue("CHK-131", "9131", "Medir la conversión del nuevo paso de pago", "Task", "Por hacer", "new", "Medium", { parent: ["CHK-100", "Checkout v2"] }),
    issue("PAY-77", "8077", "Reintentos idempotentes en el webhook del proveedor", "Story", "En curso", "indeterminate", "Highest", { prs: [3, "MERGED"], rep: "Sara Núñez", due: ymdL(at(0, 0)) }),
    issue("PAY-81", "8081", "Alertas de latencia p95 por proveedor", "Task", "Por hacer", "new", "High", { rep: "Iván Ortega" }),
    issue("PAY-85", "8085", "Limpiar flags antiguos del motor de cobros", "Task", "Backlog", "new", "Low", { rep: "Nora Blanco" })
  ];
  const PRS = {
    "9120": [["#412", "feat(checkout): validar stock antes de crear el pago", "OPEN", "checkout-service", 40], ["#405", "refactor: extraer el cálculo de totales", "MERGED", "checkout-service", 2000]],
    "9124": [["#418", "fix(i18n): mensajes de validación", "OPEN", "web", 90]],
    "8077": [["#233", "feat(webhooks): clave de idempotencia", "MERGED", "payments-service", 3000], ["#236", "test: reintentos del webhook", "MERGED", "payments-service", 2500], ["#240", "chore: métricas de reintentos", "MERGED", "payments-service", 1400]]
  };
  const JK = {
    "ci-build-checkout-service": ["SUCCESS", 412, 9, 380], "ci-run-e2e-checkout-service-bdd-testing": ["FAILURE", 88, 40, 610],
    "infrak8s-deploy-checkout-service": ["SUCCESS", 233, 25, 140], "ci-build-payments-service": [null, 301, 1, 420, true],
    "infrak8s-deploy-payments-service": ["SUCCESS", 190, 300, 160], "ci-build-web": ["UNSTABLE", 1203, 120, 520],
    "infrak8s-deploy-web": ["SUCCESS", 877, 130, 150], "db-migrations": ["SUCCESS", 64, 1500, 60]
  };
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith(SITE)) {
      const u = new URL(url);
      if (u.pathname === "/rest/api/3/search/jql") return json({ issues: ISSUES, isLast: true });
      if (u.pathname === "/rest/api/3/field") return json([{ id: "customfield_10000", name: "Development", schema: { custom: "com.atlassian.jira.plugins.jira-development-integration-plugin:devsummarycf" } }]);
      if (u.pathname === "/rest/api/3/myself") return json({ accountId: "demo", displayName: "Alex" });
      if (u.pathname.includes("/dev-status/") && u.pathname.endsWith("/summary")) return json({ summary: { pullrequest: { byInstanceType: { github: {} } } } });
      if (u.pathname.includes("/dev-status/")) {
        const prs = (PRS[u.searchParams.get("issueId")] || []).map(([id, name, status, repo, ago]) => ({ id, name, status, url: "https://github.com/", repositoryName: `acme/${repo}`, lastUpdate: new Date(Date.now() - ago * 60e3).toISOString(), author: { name: "Alex" } }));
        return json({ errors: [], detail: [{ pullRequests: prs }] });
      }
      return json({});
    }
    if (url.startsWith("https://jenkins.example.com")) {
      const u = new URL(url);
      if (u.pathname === "/api/json") return json({ jobs: JOBS.map((name) => ({ name })), views: [
        { name: "all", jobs: [] }, { name: "checkout", jobs: JOBS.slice(0, 3).map((name) => ({ name })) },
        { name: "pagos", jobs: JOBS.slice(3, 5).map((name) => ({ name })) }, { name: "web", jobs: JOBS.slice(5).map((name) => ({ name })) }] });
      const m = u.pathname.match(/^\/job\/([^/]+)\/api\/json$/);
      if (m) {
        const name = decodeURIComponent(m[1]);
        const [result, number, ago, secs, building] = JK[name] || ["SUCCESS", 1, 60, 60];
        return json({ name, fullName: name, url: `https://jenkins.example.com/job/${name}/`, color: "blue",
          lastBuild: { number, result, building: !!building, timestamp: Date.now() - ago * 60e3, duration: secs * 1000, estimatedDuration: 600e3, url: `https://jenkins.example.com/job/${name}/${number}/` } });
      }
      if (u.pathname.endsWith("/wfapi/describe")) return json({ status: "IN_PROGRESS", stages: [] });
      return json({});
    }
    return realFetch(input, init);
  };

  self.DEMO = { mem, patchAuth };
})();
