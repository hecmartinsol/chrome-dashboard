/* ==========================================================================
   GitHub (GraphQL) con token personal. Compartido por newtab y options.
   Token en chrome.storage.local (no se sincroniza).
   ========================================================================== */

class GitHubError extends Error {
  constructor(code, status, detail) {
    super(detail || (status ? `${code} (HTTP ${status})` : code));
    this.code = code;     // "not_configured" | "unauthorized" | "sso" | "forbidden" | "http" | "graphql" | "network"
    this.status = status;
  }
}

const GitHub = (() => {
  const KEY = "github";
  const API = "https://api.github.com/graphql";

  async function config() {
    const res = await new Promise((r) => chrome.storage.local.get(KEY, r));
    return { token: (res[KEY]?.token || "").trim() };
  }

  async function saveConfig({ token }) {
    const c = { token: String(token || "").trim() };
    await new Promise((r) => chrome.storage.local.set({ [KEY]: c }, r));
    return c;
  }

  const configured = (c) => !!c.token;

  async function graphql(query, variables = {}, cfg) {
    const c = cfg || (await config());
    if (!configured(c)) throw new GitHubError("not_configured");
    let res;
    try {
      res = await fetch(API, {
        method: "POST",
        headers: { Authorization: "Bearer " + c.token, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
        credentials: "omit"
      });
    } catch (_) {
      throw new GitHubError("network");
    }
    if (res.status === 401) throw new GitHubError("unauthorized", 401);
    if (res.status === 403) {
      // Org con SAML SSO: el token existe pero no está autorizado para la org
      throw new GitHubError(res.headers.get("X-GitHub-SSO") ? "sso" : "forbidden", 403);
    }
    if (!res.ok) throw new GitHubError("http", res.status);
    const data = await res.json();
    if (data.errors?.length && !data.data) throw new GitHubError("graphql", 200, data.errors[0].message);
    return data.data;
  }

  const viewer = (cfg) => graphql("query { viewer { login name } }", {}, cfg).then((d) => d.viewer);

  return { config, saveConfig, configured, graphql, viewer, KEY };
})();

self.GitHub = GitHub;
self.GitHubError = GitHubError;
