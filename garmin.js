/* ==========================================================================
   Garmin Connect Personal API (clave personal de connect.garmin.com).
   La clave se canjea por un token Bearer de 24 h, que se cachea.
   Clave y token en chrome.storage.local (no se sincronizan).
   Referencia: github.com/garmin/connect-personal-api-python
   ========================================================================== */

class GarminError extends Error {
  constructor(code, status) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.code = code;     // "not_configured" | "unauthorized" | "http" | "network" | "no_permission"
    this.status = status;
  }
}

const Garmin = (() => {
  const KEY = "garmin";
  const TOKEN_KEY = "garminToken";
  const BASE = "https://personal.connectapi.garmin.com";
  const TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token";
  const REFRESH_MARGIN = 60 * 60e3;

  const get = (k) => new Promise((r) => chrome.storage.local.get(k, (res) => r(res[k])));
  const set = (o) => new Promise((r) => chrome.storage.local.set(o, r));

  async function config() {
    const c = (await get(KEY)) || {};
    return { key: (c.key || "").trim() };
  }

  async function saveConfig({ key }) {
    const c = { key: String(key || "").trim() };
    await set({ [KEY]: c, [TOKEN_KEY]: null });
    return c;
  }

  const configured = (c) => !!c.key;

  async function request(url, init) {
    try {
      return await fetch(url, { ...init, credentials: "omit" });
    } catch (_) {
      const allowed = await chrome.permissions.contains({ origins: [BASE + "/*"] }).catch(() => true);
      throw new GarminError(allowed ? "network" : "no_permission");
    }
  }

  /** Caducidad del JWT (ms) o 24 h desde ahora si no se puede leer. */
  function jwtExp(tok) {
    try {
      const p = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (p.exp) return p.exp * 1000;
    } catch (_) {}
    return Date.now() + 24 * 3600e3;
  }

  let inflight = null;
  async function token(cfg, force = false) {
    const c = cfg || (await config());
    if (!configured(c)) throw new GarminError("not_configured");
    if (!force) {
      const t = await get(TOKEN_KEY);
      if (t?.token && t.exp - Date.now() > REFRESH_MARGIN) return t.token;
    }
    inflight ||= (async () => {
      const res = await request(BASE + TOKEN_PATH, { method: "POST", headers: { Authorization: "ApiKey " + c.key } });
      if (res.status === 401 || res.status === 403) throw new GarminError("unauthorized", res.status);
      if (!res.ok) throw new GarminError("http", res.status);
      let tok = (await res.text()).trim();
      if (tok.startsWith("{")) {
        const j = JSON.parse(tok);
        tok = j.access_token || j.accessToken || j.token || "";
      }
      tok = tok.replace(/^"|"$/g, "");
      if (!tok) throw new GarminError("http", res.status);
      await set({ [TOKEN_KEY]: { token: tok, exp: jwtExp(tok) } });
      return tok;
    })().finally(() => { inflight = null; });
    return inflight;
  }

  async function api(path, cfg) {
    const c = cfg || (await config());
    let tok = await token(c);
    let res = await request(BASE + path, { headers: { Authorization: "Bearer " + tok, Accept: "application/json" } });
    if (res.status === 401) {
      tok = await token(c, true);
      res = await request(BASE + path, { headers: { Authorization: "Bearer " + tok, Accept: "application/json" } });
    }
    if (res.status === 401 || res.status === 403) throw new GarminError("unauthorized", res.status);
    if (!res.ok) throw new GarminError("http", res.status);
    const txt = await res.text();
    return txt ? JSON.parse(txt) : null;
  }

  const d = (x) => (typeof x === "string" ? x : `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`);

  return {
    KEY, config, saveConfig, configured, token, api,
    dailySummaries: (a, b) => api(`/usersummary-service/v2/dailysummaries?startDate=${d(a)}&endDate=${d(b)}`).then((r) => r?.data || []),
    sleepSummaries: (a, b) => api(`/sleep-service/sleep/dailySleepSummariesByDate?startDate=${d(a)}&endDate=${d(b)}`).then((r) => r || []),
    bodyBattery: (a, b) => api(`/wellness-service/wellness/bodyBattery/reports/daily?startDate=${d(a)}&endDate=${d(b)}`).then((r) => r || []),
    hrv: (a, b) => api(`/hrv-service/hrv/daily/${d(a)}/${d(b)}`).then((r) => r?.hrvSummaries || []),
    steps: (a, b) => api(`/usersummary-service/stats/steps/daily/${d(a)}/${d(b)}`).then((r) => r || []),
    vo2max: (a, b) => api(`/metrics-service/metrics/maxmet/daily/${d(a)}/${d(b)}`).then((r) => r || []),
    fitnessAge: (day) => api(`/fitnessage-service/fitnessage/v2/${d(day)}`),
    activities: (limit = 10) => api(`/activitylist-service/activities/search/activities?start=0&limit=${limit}`).then((r) => r || []),
    profile: () => api("/userprofile-service/userprofile/settings")
  };
})();

self.Garmin = Garmin;
self.GarminError = GarminError;
