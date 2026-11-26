/* ==========================================================================
   Jenkins con API token (Basic usuario:token). Compartido por newtab y options.
   Credenciales en chrome.storage.local (no se sincronizan).
   ========================================================================== */

class JenkinsError extends Error {
  constructor(code, status) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.code = code;     // "not_configured" | "unauthorized" | "forbidden" | "not_found" | "http" | "network" | "no_permission"
    this.status = status;
  }
}

const Jenkins = (() => {
  const KEY = "jenkins";
  const DEFAULT_URL = ""; // sin valor por defecto: se configura en Opciones

  const normalizeUrl = (u) => String(u || "").trim().replace(/\/+$/, "").replace(/^(?!https?:\/\/)/, "https://");

  async function config() {
    const res = await new Promise((r) => chrome.storage.local.get(KEY, r));
    const c = res[KEY] || {};
    return { url: c.url ? normalizeUrl(c.url) : DEFAULT_URL, user: (c.user || "").trim(), token: (c.token || "").trim() };
  }

  async function saveConfig({ url, user, token }) {
    const c = { url: url ? normalizeUrl(url) : DEFAULT_URL, user: String(user || "").trim(), token: String(token || "").trim() };
    await new Promise((r) => chrome.storage.local.set({ [KEY]: c }, r));
    return c;
  }

  const configured = (c) => !!(c.url && c.user && c.token);

  async function api(path, cfg) {
    const c = cfg || (await config());
    if (!configured(c)) throw new JenkinsError("not_configured");
    let res;
    try {
      res = await fetch(c.url + path, {
        headers: { Authorization: "Basic " + btoa(`${c.user}:${c.token}`), Accept: "application/json" },
        credentials: "omit"
      });
    } catch (_) {
      const origin = new URL(c.url).origin + "/*";
      const allowed = await chrome.permissions.contains({ origins: [origin] }).catch(() => true);
      throw new JenkinsError(allowed ? "network" : "no_permission");
    }
    if (res.status === 401) throw new JenkinsError("unauthorized", 401);
    if (res.status === 403) throw new JenkinsError("forbidden", 403);
    if (res.status === 404) throw new JenkinsError("not_found", 404);
    if (!res.ok) throw new JenkinsError("http", res.status);
    return res.json();
  }

  const me = (cfg) => api("/me/api/json?tree=id,fullName", cfg);

  /** "a/b" -> "/job/a/job/b" (jobs dentro de carpetas) */
  const jobPath = (name) => name.split("/").map((p) => "/job/" + encodeURIComponent(p)).join("");

  return { config, saveConfig, configured, api, me, jobPath, normalizeUrl, DEFAULT_URL, KEY };
})();

self.Jenkins = Jenkins;
self.JenkinsError = JenkinsError;
