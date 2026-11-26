/* ==========================================================================
   Spotify Web API con OAuth PKCE (sin secreto) vía chrome.identity.
   Client ID de una app propia en developer.spotify.com, con el redirect
   https://<EXT_ID>.chromiumapp.org/spotify. Tokens solo en este navegador.
   Los controles de reproducción requieren Spotify Premium.
   ========================================================================== */

class SpotifyError extends Error {
  constructor(code, detail, status) {
    super(detail || code);
    this.code = code; // "not_configured" | "not_logged" | "no_device" | "premium" | "http" | "network" | "auth"
    this.status = status;
  }
}

const Spotify = (() => {
  const KEY = "spotify";            // { clientId }
  const TOKEN_KEY = "spotifyToken"; // { access, refresh, exp }
  const API = "https://api.spotify.com/v1";
  const ACCOUNTS = "https://accounts.spotify.com";
  const SCOPES = [
    "user-read-currently-playing", "user-read-playback-state", "user-modify-playback-state",
    "user-read-recently-played", "playlist-read-private", "playlist-read-collaborative",
    "user-library-read", "user-library-modify"
  ];

  const get = (k) => new Promise((r) => chrome.storage.local.get(k, (o) => r(o[k])));
  const set = (o) => new Promise((r) => chrome.storage.local.set(o, r));

  const redirectUri = () => chrome.identity.getRedirectURL("spotify");
  async function config() { const c = (await get(KEY)) || {}; return { clientId: (c.clientId || "").trim() }; }
  async function saveConfig({ clientId }) {
    const c = { clientId: String(clientId || "").trim() };
    await set({ [KEY]: c });
    return c;
  }
  async function loggedIn() { return !!(await get(TOKEN_KEY))?.refresh; }

  /* ---------- PKCE ---------- */
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  function verifier() {
    const a = new Uint8Array(48);
    crypto.getRandomValues(a);
    return b64url(a);
  }
  async function challenge(v) { return b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v))); }

  async function tokenRequest(params) {
    let res;
    try {
      res = await fetch(`${ACCOUNTS}/api/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(params)
      });
    } catch (_) { throw new SpotifyError("network"); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new SpotifyError("auth", j.error_description || j.error || `HTTP ${res.status}`, res.status);
    return j;
  }

  async function storeToken(j, prevRefresh) {
    const t = { access: j.access_token, refresh: j.refresh_token || prevRefresh, exp: Date.now() + (j.expires_in || 3600) * 1000 };
    await set({ [TOKEN_KEY]: t });
    return t;
  }

  /** Abre el login de Spotify (necesita un clic del usuario). */
  async function login() {
    const { clientId } = await config();
    if (!clientId) throw new SpotifyError("not_configured");
    const v = verifier();
    const state = verifier().slice(0, 16);
    const url = `${ACCOUNTS}/authorize?` + new URLSearchParams({
      client_id: clientId, response_type: "code", redirect_uri: redirectUri(),
      code_challenge_method: "S256", code_challenge: await challenge(v), scope: SCOPES.join(" "), state
    });
    const back = await new Promise((resolve, reject) => chrome.identity.launchWebAuthFlow({ url, interactive: true }, (u) => {
      const err = chrome.runtime.lastError;
      err || !u ? reject(new SpotifyError("auth", err?.message || "Login cancelado")) : resolve(u);
    }));
    const q = new URL(back).searchParams;
    if (q.get("error")) throw new SpotifyError("auth", q.get("error"));
    if (q.get("state") !== state) throw new SpotifyError("auth", "state no coincide");
    const j = await tokenRequest({ grant_type: "authorization_code", code: q.get("code"), redirect_uri: redirectUri(), client_id: clientId, code_verifier: v });
    return storeToken(j);
  }

  async function logout() { await set({ [TOKEN_KEY]: null }); }

  let refreshing = null;
  async function accessToken(force = false) {
    const t = await get(TOKEN_KEY);
    if (!t?.refresh) throw new SpotifyError("not_logged");
    if (!force && t.access && t.exp - Date.now() > 60e3) return t.access;
    refreshing ||= (async () => {
      const { clientId } = await config();
      try {
        const j = await tokenRequest({ grant_type: "refresh_token", refresh_token: t.refresh, client_id: clientId });
        return (await storeToken(j, t.refresh)).access;
      } catch (e) {
        if (e.status === 400) { await logout(); throw new SpotifyError("not_logged", "La sesión de Spotify ha caducado"); }
        throw e;
      }
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  async function api(path, { method = "GET", body, query } = {}) {
    const url = `${API}${path}${query ? `${path.includes("?") ? "&" : "?"}${new URLSearchParams(query)}` : ""}`;
    const doFetch = async (tok) => {
      try {
        return await fetch(url, { method, headers: { Authorization: `Bearer ${tok}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
      } catch (_) { throw new SpotifyError("network"); }
    };
    let res = await doFetch(await accessToken());
    if (res.status === 401) res = await doFetch(await accessToken(true));
    if (res.status === 204 || res.status === 202) return null;
    const txt = await res.text();
    const j = txt ? (() => { try { return JSON.parse(txt); } catch (_) { return null; } })() : null;
    if (!res.ok) {
      const msg = j?.error?.message || `HTTP ${res.status}`;
      const reason = j?.error?.reason || "";
      if (res.status === 404 && /NO_ACTIVE_DEVICE|device/i.test(reason + msg)) throw new SpotifyError("no_device", msg, 404);
      if (res.status === 403 && /PREMIUM/i.test(reason + msg)) throw new SpotifyError("premium", msg, 403);
      throw new SpotifyError("http", msg, res.status);
    }
    return j;
  }

  /** Control de reproducción; si no hay dispositivo activo, usa el primero disponible. */
  async function control(method, path, body) {
    try {
      return await api(path, { method, body });
    } catch (e) {
      if (e.code !== "no_device") throw e;
      const devs = (await api("/me/player/devices"))?.devices || [];
      const d = devs.find((x) => !x.is_restricted);
      if (!d) throw e;
      return api(path, { method, body, query: { device_id: d.id } });
    }
  }

  return {
    KEY, TOKEN_KEY, redirectUri, config, saveConfig, loggedIn, login, logout, api,
    me: () => api("/me"),
    playback: () => api("/me/player", { query: { additional_types: "track,episode" } }),
    play: (body) => control("PUT", "/me/player/play", body),
    pause: () => control("PUT", "/me/player/pause"),
    next: () => control("POST", "/me/player/next"),
    previous: () => control("POST", "/me/player/previous"),
    seek: (ms) => control("PUT", `/me/player/seek?position_ms=${Math.round(ms)}`),
    recent: (limit = 15) => api("/me/player/recently-played", { query: { limit } }).then((r) => r?.items || []),
    playlists: (limit = 30) => api("/me/playlists", { query: { limit } }).then((r) => r?.items || []),
    isSaved: (id) => api("/me/tracks/contains", { query: { ids: id } }).then((r) => !!r?.[0]),
    save: (id) => api("/me/tracks", { method: "PUT", query: { ids: id } }),
    unsave: (id) => api("/me/tracks", { method: "DELETE", query: { ids: id } })
  };
})();

self.Spotify = Spotify;
self.SpotifyError = SpotifyError;
