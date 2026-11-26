/* ==========================================================================
   Chats pendientes (Google Chat API con la cuenta de Workspace + IA local de Chrome).
   - Pendiente: DMs y grupos sin leer, menciones (a ti o @all) en espacios y
     preguntas sin responder (reglas + confirmación de la IA).
   - Nombres y tu users/ID salen de la lista de miembros de cada chat (caché 1 día).
   - IA: LanguageModel (Gemini Nano) de Chrome; el texto no sale del PC. Sin IA,
     se muestra el último mensaje y las preguntas solo por reglas.
   ========================================================================== */
const ChatPending = (() => {
  const API = "https://chat.googleapis.com/v1";
  const SCOPES = [
    "https://www.googleapis.com/auth/chat.spaces.readonly",
    "https://www.googleapis.com/auth/chat.messages.readonly",
    "https://www.googleapis.com/auth/chat.memberships.readonly",
    "https://www.googleapis.com/auth/chat.users.readstate.readonly"
  ];
  const MEMBERS_KEY = "chatMembers"; // { space: { at, me, members: { "users/ID": { name, email } } } }
  const AI_KEY = "chatAiCache";      // { "<space>|<lastMsg>": { pending, line, at } }
  const MAX_SPACES = 40;

  const get = (k) => new Promise((r) => chrome.storage.local.get(k, (o) => r(o[k])));
  const set = (o) => new Promise((r) => chrome.storage.local.set(o, r));

  /** Inicio de la ventana: hace 3 días laborables (sáb/dom no cuentan). */
  function windowStart(days = 3) {
    const d = new Date();
    let n = 0;
    while (n < days) {
      d.setDate(d.getDate() - 1);
      if (d.getDay() !== 0 && d.getDay() !== 6) n++;
    }
    return d;
  }

  const api = (acc, path, interactive = false) => Auth.scopedFetch(acc, API + path, SCOPES, { interactive });

  async function pool(items, n, fn) {
    const out = [];
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch((e) => ({ error: e })); }
    }));
    return out;
  }

  /** Pide el permiso de lectura (con la ventana de Google). */
  async function grant(acc) { await api(acc, "/spaces?pageSize=1", true); }

  async function members(acc, space, cache) {
    const c = cache[space];
    if (c && Date.now() - c.at < 864e5) return c;
    const out = { at: Date.now(), me: null, members: {} };
    let token = "";
    do {
      const r = await api(acc, `/${space}/members?pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
      for (const m of r?.memberships || []) {
        const u = m.member || {};
        if (!u.name) continue;
        out.members[u.name] = { name: u.type === "BOT" ? "🤖 bot" : u.displayName || "", email: (u.email || "").toLowerCase() };
        if (u.email && u.email.toLowerCase() === acc.email.toLowerCase()) out.me = u.name;
      }
      token = r?.nextPageToken || "";
    } while (token);
    cache[space] = out;
    return out;
  }

  const isMention = (msg, me) => (msg.annotations || []).some((a) => a.type === "USER_MENTION"
    && (a.userMention?.user?.name === me || a.userMention?.user?.name === "users/all"));

  /** Recoge las conversaciones pendientes (sin IA). */
  async function collect(acc, { excluded = [] } = {}) {
    const since = windowStart();
    const sinceIso = since.toISOString();
    const sp = await api(acc, "/spaces?pageSize=1000");
    const spaces = (sp?.spaces || [])
      .filter((s) => !s.singleUserBotDm && !excluded.includes(s.name) && (!s.lastActiveTime || new Date(s.lastActiveTime) >= since))
      .sort((a, b) => (b.lastActiveTime || "").localeCompare(a.lastActiveTime || ""))
      .slice(0, MAX_SPACES);
    const cache = (await get(MEMBERS_KEY)) || {};
    const res = await pool(spaces, 6, async (s) => {
      const [rs, ms] = await Promise.all([
        api(acc, `/users/me/${s.name}/spaceReadState`).catch(() => null),
        api(acc, `/${s.name}/messages?pageSize=30&orderBy=${encodeURIComponent("createTime desc")}&filter=${encodeURIComponent(`createTime > "${sinceIso}"`)}`)
      ]);
      const msgs = (ms?.messages || []).filter((m) => m.sender?.type !== "BOT" || s.spaceType !== "SPACE").reverse(); // cronológico
      if (!msgs.length) return null;
      const mem = await members(acc, s.name, cache);
      const me = mem.me;
      const lastRead = rs?.lastReadTime ? new Date(rs.lastReadTime) : new Date(0);
      const mine = (m) => m.sender?.name === me;
      const unread = msgs.filter((m) => !mine(m) && new Date(m.createTime) > lastRead);
      const last = msgs[msgs.length - 1];
      const nameOf = (id) => mem.members[id]?.name || "Alguien";
      const isDm = s.spaceType === "DIRECT_MESSAGE", isGroup = s.spaceType === "GROUP_CHAT";
      const others = Object.entries(mem.members).filter(([id]) => id !== me).map(([, v]) => v.name).filter(Boolean);
      const title = isDm ? others[0] || s.displayName || "Mensaje directo"
        : isGroup ? (s.displayName || others.slice(0, 3).join(", ") + (others.length > 3 ? ` +${others.length - 3}` : ""))
        : s.displayName || "Espacio";
      let kind = null, pend = [];
      if (isDm || isGroup) {
        if (unread.length) { kind = isDm ? "dm" : "group"; pend = unread; }
        else if (!mine(last) && (isDm || isMention(last, me) || /\?\s*$/.test(last.text || ""))) { kind = "question"; pend = [last]; }
      } else {
        const ment = unread.filter((m) => isMention(m, me));
        if (ment.length) { kind = "mention"; pend = ment; }
        else if (!mine(last) && isMention(last, me)) { kind = "question"; pend = [last]; }
      }
      if (!kind) return null;
      // Últimos mensajes como contexto para la IA (con nombres)
      const ctx = msgs.slice(-8).map((m) => `${mine(m) ? "Yo" : nameOf(m.sender?.name)}: ${(m.text || m.argumentText || "[adjunto]").replace(/\s+/g, " ").slice(0, 400)}`);
      return {
        key: s.name, kind, title, spaceType: s.spaceType,
        url: s.spaceUri || `https://chat.google.com/${isDm ? "dm" : "room"}/${s.name.split("/")[1]}`,
        count: pend.length, oldest: new Date(pend[0].createTime).getTime(), newest: new Date(last.createTime).getTime(),
        lastId: last.name, lastText: `${mine(last) ? "Tú" : nameOf(last.sender?.name)}: ${(last.text || "[adjunto]").replace(/\s+/g, " ")}`,
        ctx, ruleOnly: kind === "question"
      };
    });
    await set({ [MEMBERS_KEY]: cache });
    const errors = res.filter((r) => r?.error).map((r) => r.error);
    if (!res.some((r) => r && !r.error) && errors.length === spaces.length && errors.length) throw errors[0];
    return res.filter((r) => r && !r.error);
  }

  /* ---------- IA local (Gemini Nano) ---------- */
  let session = null;
  async function aiStatus() {
    if (!("LanguageModel" in self)) return "unavailable";
    try { return await LanguageModel.availability({ expectedInputs: [{ type: "text", languages: ["es", "en"] }], expectedOutputs: [{ type: "text", languages: ["es"] }] }); }
    catch (_) { return "unavailable"; }
  }
  /** Crea la sesión (si hay que descargar el modelo, necesita un clic). */
  async function aiSession(onProgress) {
    if (session) return session;
    session = await LanguageModel.create({
      expectedInputs: [{ type: "text", languages: ["es", "en"] }],
      expectedOutputs: [{ type: "text", languages: ["es"] }],
      initialPrompts: [{ role: "system", content: "Eres el asistente del usuario (\"Yo\" en las conversaciones). Lees fragmentos de Google Chat del trabajo y dices en español, muy breve, qué esperan de él. Nunca inventes datos." }],
      monitor(m) { m.addEventListener("downloadprogress", (e) => onProgress?.(e.loaded)); }
    });
    return session;
  }

  const ITEM_SCHEMA = { type: "object", properties: { pending: { type: "boolean" }, line: { type: "string" } }, required: ["pending", "line"] };

  /** Añade a cada item { line, pending } con IA (con caché por último mensaje). */
  async function enrich(items) {
    if ((await aiStatus()) !== "available") return { ai: false, items };
    const s = await aiSession();
    const cache = (await get(AI_KEY)) || {};
    for (const it of items) {
      const k = `${it.key}|${it.lastId}`;
      if (!cache[k]) {
        try {
          const ask = `Conversación (${it.spaceType === "DIRECT_MESSAGE" ? "mensaje directo" : it.spaceType === "GROUP_CHAT" ? "chat de grupo" : "espacio"} «${it.title}»), del más antiguo al más reciente:\n${it.ctx.join("\n")}\n\n`
            + `¿Hay algo pendiente que el usuario («Yo») deba responder o hacer? Responde JSON: pending (true/false) y line (máx. 90 caracteres, empieza por un verbo o por quién lo pide; p. ej. «Dani pregunta si mergeas la PR hoy»).`;
          const clone = await s.clone();
          const out = JSON.parse(await clone.prompt(ask, { responseConstraint: ITEM_SCHEMA }));
          clone.destroy?.();
          cache[k] = { pending: !!out.pending, line: String(out.line || "").slice(0, 140), at: Date.now() };
        } catch (_) { cache[k] = { pending: true, line: "", at: Date.now() }; }
      }
      it.line = cache[k].line;
      it.aiPending = cache[k].pending;
    }
    // Limpieza: entradas de más de 7 días
    for (const [k, v] of Object.entries(cache)) if (Date.now() - v.at > 7 * 864e5) delete cache[k];
    await set({ [AI_KEY]: cache });
    // Las «preguntas» por reglas que la IA descarta se quitan; lo no leído se queda siempre
    return { ai: true, items: items.filter((it) => !it.ruleOnly || it.aiPending) };
  }

  /** Briefing global a partir de las líneas (una sola frase o dos). */
  let briefCache = { k: "", text: "" };
  async function briefing(items) {
    if (!items.length) return "";
    const k = items.map((i) => `${i.key}|${i.lastId}`).join(",");
    if (briefCache.k === k) return briefCache.text;
    try {
      const s = await aiSession();
      const clone = await s.clone();
      const text = (await clone.prompt(`Pendientes del usuario en Chat (ya ordenados por prioridad):\n${items.slice(0, 10).map((i, n) => `${n + 1}. [${i.title}] ${i.line || i.lastText}`).join("\n")}\n\n`
        + "Escribe un briefing de 1-2 frases en español, directo, empezando por cuántas cosas importantes hay y cuáles son las más urgentes. Sin saludos ni listas.")).trim();
      clone.destroy?.();
      briefCache = { k, text };
      return text;
    } catch (_) { return ""; }
  }

  return { SCOPES, grant, collect, aiStatus, aiSession, enrich, briefing, windowStart };
})();

self.ChatPending = ChatPending;
