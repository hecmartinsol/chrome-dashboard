/* ==========================================================================
   Auth multi-cuenta (MV3). Compartido por newtab, popup, options y background.

   - Cuenta del perfil de Chrome  -> chrome.identity.getAuthToken (client "Aplicación de Chrome" del manifest)
   - Cuentas adicionales          -> chrome.identity.launchWebAuthFlow (client "Aplicación web",
                                     configurado en Opciones, redirect = chrome.identity.getRedirectURL())
   ========================================================================== */

const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/tasks"
];

// Client OAuth tipo "Aplicación web" para cuentas adicionales (launchWebAuthFlow).
// Redirect URI autorizado en Google Cloud: chrome.identity.getRedirectURL() -> https://<EXT_ID>.chromiumapp.org/
const DEFAULT_WEB_CLIENT_ID = "";

class AuthError extends Error {
  constructor(code, detail) {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

class ApiError extends Error {
  constructor(status, url) {
    super(`HTTP ${status}`);
    this.status = status;
    this.url = url;
  }
}

const Auth = (() => {
  const STORE_KEY = "accounts";
  const TOKEN_SKEW_MS = 60 * 1000;
  const inflight = new Map(); // accId -> Promise<token>

  const local = {
    get: (k) => new Promise((r) => chrome.storage.local.get(k, r)),
    set: (o) => new Promise((r) => chrome.storage.local.set(o, r))
  };
  const sync = {
    get: (k) => new Promise((r) => chrome.storage.sync.get(k, r))
  };

  /* ---------- Store ---------- */
  async function list() {
    const res = await local.get(STORE_KEY);
    return Array.isArray(res[STORE_KEY]) ? res[STORE_KEY] : [];
  }

  async function save(accounts) {
    await local.set({ [STORE_KEY]: accounts });
  }

  async function patch(id, fields) {
    const all = await list();
    const i = all.findIndex((a) => a.id === id);
    if (i >= 0) all[i] = { ...all[i], ...fields };
    else all.push({ id, ...fields });
    await save(all);
    return all.find((a) => a.id === id);
  }

  /* ---------- Chrome profile account ---------- */
  function chromeToken(interactive, scopes = GOOGLE_SCOPES) {
    return new Promise((resolve) => {
      chrome.identity.getAuthToken({ interactive, scopes }, (res) => {
        void chrome.runtime.lastError;
        // Chrome >= 105 puede devolver { token } en lugar de string
        resolve((res && typeof res === "object" ? res.token : res) || null);
      });
    });
  }

  function dropChromeToken(token) {
    return new Promise((r) => chrome.identity.removeCachedAuthToken({ token }, r));
  }

  /* ---------- Web auth flow accounts ---------- */
  async function webClientId() {
    const { webClientId } = await sync.get("webClientId");
    return (webClientId || DEFAULT_WEB_CLIENT_ID || "").trim();
  }

  function redirectUrl() {
    return chrome.identity.getRedirectURL();
  }

  async function webFlow({ interactive, loginHint, scopes = GOOGLE_SCOPES }) {
    const clientId = await webClientId();
    if (!clientId) throw new AuthError("no_web_client");

    const params = new URLSearchParams({
      client_id: clientId,
      response_type: "token",
      redirect_uri: redirectUrl(),
      scope: scopes.join(" "),
      include_granted_scopes: "true"
    });
    if (!interactive) params.set("prompt", "none");
    else if (!loginHint) params.set("prompt", "select_account");
    if (loginHint) params.set("login_hint", loginHint);

    const url = "https://accounts.google.com/o/oauth2/v2/auth?" + params;
    const responseUrl = await new Promise((resolve, reject) => {
      chrome.identity.launchWebAuthFlow({ url, interactive }, (u) => {
        const err = chrome.runtime.lastError;
        if (err || !u) reject(new AuthError("flow_failed", err && err.message));
        else resolve(u);
      });
    });

    const frag = new URLSearchParams(new URL(responseUrl).hash.slice(1));
    if (frag.get("error")) throw new AuthError(frag.get("error"));
    const token = frag.get("access_token");
    if (!token) throw new AuthError("no_token");
    return { token, expiresAt: Date.now() + Number(frag.get("expires_in") || 3600) * 1000 };
  }

  async function profileEmail(token) {
    const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
      headers: { Authorization: "Bearer " + token }
    });
    if (!r.ok) throw new AuthError("profile_failed", "HTTP " + r.status);
    return (await r.json()).emailAddress;
  }

  /* ---------- Connect ---------- */
  async function connectChrome({ interactive = true } = {}) {
    const token = await chromeToken(interactive);
    if (!token) throw new AuthError("chrome_denied");
    const email = await profileEmail(token);
    // Si ya existía como cuenta web, la cuenta de Chrome la sustituye
    const all = (await list()).filter((a) => a.email !== email || a.kind === "chrome");
    await save(all);
    return patch("chrome", { kind: "chrome", email, needsAuth: false, addedAt: Date.now() });
  }

  async function connectWeb() {
    const { token, expiresAt } = await webFlow({ interactive: true });
    const email = await profileEmail(token);
    const dup = (await list()).find((a) => a.email === email);
    if (dup) {
      if (dup.kind === "chrome") return dup;
      return patch(dup.id, { token, expiresAt, needsAuth: false });
    }
    return patch("web:" + email, { kind: "web", email, token, expiresAt, needsAuth: false, addedAt: Date.now() });
  }

  /** Conecta la cuenta del perfil si no está; si ya está, abre selector de cuenta (web flow). */
  async function connect() {
    const all = await list();
    if (!all.some((a) => a.kind === "chrome")) {
      try { return await connectChrome(); } catch (e) {
        if (!(await webClientId())) throw e;
      }
    }
    return connectWeb();
  }

  /* ---------- Tokens ---------- */
  async function getToken(acc, { interactive = false, force = false, cachedOnly = false } = {}) {
    if (acc.kind === "chrome") {
      const t = await chromeToken(interactive);
      if (!t) {
        if (!cachedOnly) await patch(acc.id, { needsAuth: true });
        acc.needsAuth = true;
        throw new AuthError("needs_auth");
      }
      if (acc.needsAuth) { acc.needsAuth = false; await patch(acc.id, { needsAuth: false }); }
      return t;
    }

    if (!force && acc.token && acc.expiresAt - TOKEN_SKEW_MS > Date.now()) return acc.token;
    if (cachedOnly) throw new AuthError("expired");

    if (inflight.has(acc.id)) return inflight.get(acc.id);
    const p = (async () => {
      try {
        const { token, expiresAt } = await webFlow({ interactive, loginHint: acc.email });
        Object.assign(acc, { token, expiresAt, needsAuth: false });
        await patch(acc.id, { token, expiresAt, needsAuth: false });
        return token;
      } catch (e) {
        acc.needsAuth = true;
        await patch(acc.id, { needsAuth: true });
        throw new AuthError("needs_auth", e.message);
      } finally {
        inflight.delete(acc.id);
      }
    })();
    inflight.set(acc.id, p);
    return p;
  }

  async function reconnect(acc) {
    if (acc.kind === "chrome") return connectChrome({ interactive: true });
    await getToken(acc, { interactive: true, force: true });
    return acc;
  }

  /* ---------- Permisos extra bajo demanda (p. ej. Google Chat) ---------- */
  // Se piden solo al usar la función, para no obligar a volver a dar permiso a todo el dashboard.
  const extraTokens = new Map(); // `${accId}|${scopes}` -> { token, expiresAt }
  async function extraToken(acc, extra, { force = false, interactive = true } = {}) {
    const scopes = [...GOOGLE_SCOPES, ...extra];
    const k = `${acc.id}|${extra.join(" ")}`;
    const c = extraTokens.get(k);
    if (!force && c && c.expiresAt - TOKEN_SKEW_MS > Date.now()) return c.token;
    let token = null, expiresAt = Date.now() + 50 * 60e3;
    if (acc.kind === "chrome") {
      token = (await chromeToken(false, scopes)) || (interactive ? await chromeToken(true, scopes) : null);
    } else {
      let r = null;
      try { r = await webFlow({ interactive: false, loginHint: acc.email, scopes }); } catch (e) {
        if (!interactive) throw new AuthError("scope_denied");
        r = await webFlow({ interactive: true, loginHint: acc.email, scopes });
      }
      ({ token, expiresAt } = r);
    }
    if (!token) throw new AuthError("scope_denied");
    extraTokens.set(k, { token, expiresAt });
    return token;
  }

  /** Como fetch pero con permisos extra; los errores llevan el mensaje de la API. */
  async function scopedFetch(acc, url, extra, { method = "GET", body, interactive = true } = {}) {
    const run = (t) => fetch(url, {
      method,
      headers: { Authorization: "Bearer " + t, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
    let token = await extraToken(acc, extra, { interactive });
    let res = await run(token);
    if (res.status === 401) {
      if (acc.kind === "chrome") await dropChromeToken(token);
      res = await run(await extraToken(acc, extra, { force: true, interactive }));
    }
    const text = await res.text();
    const json = text ? (() => { try { return JSON.parse(text); } catch (_) { return null; } })() : null;
    if (!res.ok) {
      const e = new ApiError(res.status, url);
      e.apiMessage = json?.error?.message || "";
      e.apiReason = json?.error?.details?.find((d) => d.reason)?.reason || json?.error?.status || "";
      throw e;
    }
    return json;
  }

  /* ---------- API ---------- */
  async function apiFetch(acc, url, { method = "GET", body, cachedOnly = false } = {}) {
    let token = await getToken(acc, { cachedOnly });
    const run = (t) =>
      fetch(url, {
        method,
        headers: {
          Authorization: "Bearer " + t,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });

    let res = await run(token);
    if (res.status === 401 && !cachedOnly) {
      if (acc.kind === "chrome") await dropChromeToken(token);
      token = await getToken(acc, { force: true });
      res = await run(token);
    }
    if (!res.ok) throw new ApiError(res.status, url);
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  /* ---------- Remove ---------- */
  async function remove(id) {
    const all = await list();
    const acc = all.find((a) => a.id === id);
    if (!acc) return;
    try {
      if (acc.kind === "chrome") {
        const t = await chromeToken(false);
        if (t) await dropChromeToken(t);
      } else if (acc.token) {
        fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(acc.token), { method: "POST" }).catch(() => {});
      }
    } catch (_) { /* best effort */ }
    await save(all.filter((a) => a.id !== id));
  }

  /** Migración silenciosa: si el perfil ya concedió permisos, añade la cuenta sin pedir nada. */
  async function bootstrap() {
    const all = await list();
    if (all.length) return all;
    try { await connectChrome({ interactive: false }); } catch (_) { /* sin sesión previa */ }
    return list();
  }

  return { list, connect, connectChrome, connectWeb, reconnect, remove, bootstrap, getToken, fetch: apiFetch, scopedFetch, webClientId, redirectUrl };
})();

self.Auth = Auth;
self.AuthError = AuthError;
self.ApiError = ApiError;
