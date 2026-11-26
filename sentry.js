/* ==========================================================================
   Sentry (API REST) con auth token (sntrys_/sntryu_…). Compartido por
   newtab, options y background. Token en chrome.storage.local.
   ========================================================================== */

class SentryError extends Error {
  constructor(code, status) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.code = code;     // "not_configured" | "unauthorized" | "forbidden" | "http" | "network" | "no_permission"
    this.status = status;
  }
}

const Sentry = (() => {
  const KEY = "sentry";
  const DEFAULT_URL = "https://sentry.io";

  async function config() {
    const res = await new Promise((r) => chrome.storage.local.get(KEY, r));
    const c = res[KEY] || {};
    return { token: (c.token || "").trim(), org: (c.org || "").trim(), url: (c.url || DEFAULT_URL).replace(/\/+$/, "") };
  }

  async function saveConfig({ token, org, url }) {
    const c = { token: String(token || "").trim(), org: String(org || "").trim(), url: String(url || DEFAULT_URL).trim().replace(/\/+$/, "") };
    await new Promise((r) => chrome.storage.local.set({ [KEY]: c }, r));
    return c;
  }

  const configured = (c) => !!(c.token && c.org);

  async function api(path, cfg) {
    const c = cfg || (await config());
    if (!c.token) throw new SentryError("not_configured");
    let res;
    try {
      res = await fetch(`${c.url}/api/0${path}`, { headers: { Authorization: "Bearer " + c.token }, credentials: "omit" });
    } catch (_) {
      const allowed = await chrome.permissions.contains({ origins: [new URL(c.url).origin + "/*"] }).catch(() => true);
      throw new SentryError(allowed ? "network" : "no_permission");
    }
    if (res.status === 401) throw new SentryError("unauthorized", 401);
    if (res.status === 403) throw new SentryError("forbidden", 403);
    if (!res.ok) throw new SentryError("http", res.status);
    return res.json();
  }

  const orgs = (cfg) => api("/organizations/", cfg);
  const projects = async (cfg) => {
    const c = cfg || (await config());
    return api(`/organizations/${encodeURIComponent(c.org)}/projects/?per_page=100`, c);
  };

  /**
   * Issues sin resolver de unos proyectos (ids numéricos).
   * mode "top": más eventos en el periodo · "new": aparecidas en el periodo.
   * Contadores limitados al periodo; stats = serie horaria (24h) o diaria (14d) para la sparkline.
   */
  async function issues(projectIds, { mode = "top", period = "24h", limit = 50 } = {}, cfg) {
    const c = cfg || (await config());
    const qs = new URLSearchParams({
      query: mode === "new" ? `is:unresolved firstSeen:-${period}` : "is:unresolved",
      statsPeriod: period,
      groupStatsPeriod: period === "7d" ? "14d" : "24h",
      sort: mode === "new" ? "new" : "freq",
      limit: String(limit)
    });
    projectIds.forEach((id) => qs.append("project", id));
    return api(`/organizations/${encodeURIComponent(c.org)}/issues/?${qs}`, c);
  }

  return { config, saveConfig, configured, api, orgs, projects, issues, KEY };
})();

self.Sentry = Sentry;
self.SentryError = SentryError;
