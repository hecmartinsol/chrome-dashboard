/* ==========================================================================
   Jira Cloud con API token personal (Basic email:token). Compartido por
   newtab y options. Credenciales en chrome.storage.local (no se sincronizan).
   ========================================================================== */

class JiraError extends Error {
  constructor(code, status) {
    super(status ? `${code} (HTTP ${status})` : code);
    this.code = code;     // "not_configured" | "unauthorized" | "forbidden" | "http" | "network" | "no_permission"
    this.status = status;
  }
}

const Jira = (() => {
  const KEY = "jira";
  const DEFAULT_SITE = ""; // sin valor por defecto: se configura en Opciones (p. ej. tu-empresa.atlassian.net)

  /** "https://foo.atlassian.net/jira" -> "foo.atlassian.net" */
  function normalizeSite(s) {
    return String(s || "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  }

  async function config() {
    const res = await new Promise((r) => chrome.storage.local.get(KEY, r));
    const c = res[KEY] || {};
    return { site: normalizeSite(c.site) || DEFAULT_SITE, email: (c.email || "").trim(), token: (c.token || "").trim(), extraProjects: parseProjects(c.extraProjects) };
  }

  /** "ops, support" -> ["OPS", "SUPPORT"] (proyectos donde buscar también al escribir solo un número). */
  const parseProjects = (v) => (Array.isArray(v) ? v : String(v || "").split(/[\s,;]+/)).map((x) => String(x).trim().toUpperCase()).filter((x) => /^[A-Z][A-Z0-9]+$/.test(x));

  async function saveConfig({ site, email, token, extraProjects }) {
    const c = { site: normalizeSite(site) || DEFAULT_SITE, email: String(email || "").trim(), token: String(token || "").trim(), extraProjects: parseProjects(extraProjects) };
    await new Promise((r) => chrome.storage.local.set({ [KEY]: c }, r));
    return c;
  }

  const configured = (c) => !!(c.site && c.email && c.token);

  async function api(path, { cfg, params } = {}) {
    const c = cfg || (await config());
    if (!configured(c)) throw new JiraError("not_configured");
    const url = `https://${c.site}${path}${params ? "?" + new URLSearchParams(params) : ""}`;
    let res;
    try {
      res = await fetch(url, {
        headers: { Authorization: "Basic " + btoa(`${c.email}:${c.token}`), Accept: "application/json" },
        credentials: "omit" // solo el token: sin cookies de sesión del navegador
      });
    } catch (_) {
      // Sin host permission el fetch muere por CORS y parece un fallo de red
      const allowed = await chrome.permissions.contains({ origins: [`https://${c.site}/*`] }).catch(() => true);
      throw new JiraError(allowed ? "network" : "no_permission");
    }
    if (res.status === 401) throw new JiraError("unauthorized", 401);
    if (res.status === 403) throw new JiraError("forbidden", 403);
    if (!res.ok) throw new JiraError("http", res.status);
    return res.json();
  }

  const myself = (cfg) => api("/rest/api/3/myself", { cfg });

  /** Pagina con nextPageToken hasta `max` resultados (la API da como mucho 100 por página). */
  async function search(jql, { fields, max = 300, cfg, expand } = {}) {
    const out = [];
    let nextPageToken;
    do {
      const params = { jql, maxResults: String(Math.min(100, max - out.length)), fields: fields.join(",") };
      if (nextPageToken) params.nextPageToken = nextPageToken;
      if (expand) params.expand = expand;
      const data = await api("/rest/api/3/search/jql", { cfg, params });
      out.push(...(data.issues || []));
      nextPageToken = data.isLast === false || data.nextPageToken ? data.nextPageToken : null;
    } while (nextPageToken && out.length < max);
    return out;
  }

  const browseUrl = (site, key) => `https://${site}/browse/${encodeURIComponent(key)}`;

  const statuses = (cfg) => api("/rest/api/3/status", { cfg });

  const fields = (cfg) => api("/rest/api/3/field", { cfg });

  /**
   * PRs enlazadas a un ticket (API dev-status, la que usa el panel «Desarrollo» de Jira).
   * applicationType es el tipo de instancia de la integración (p. ej. la app de GitHub
   * da "oAuth-com.github.integration.production", no "GitHub"): si no se conoce, se saca del resumen.
   */
  async function pullRequests(issueId, cfg, types) {
    if (!types?.length) {
      const s = await api("/rest/dev-status/latest/issue/summary", { cfg, params: { issueId } });
      types = Object.keys(s.summary?.pullrequest?.byInstanceType || {});
    }
    const all = await Promise.all(types.map((applicationType) =>
      api("/rest/dev-status/latest/issue/detail", { cfg, params: { issueId, applicationType, dataType: "pullrequest" } })
        .then((d) => (d.detail || []).flatMap((x) => x.pullRequests || [])).catch(() => [])));
    return all.flat();
  }

  return { config, saveConfig, configured, myself, statuses, search, fields, pullRequests, browseUrl, normalizeSite, DEFAULT_SITE, KEY };
})();

self.Jira = Jira;
self.JiraError = JiraError;
