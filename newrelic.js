/* ==========================================================================
   New Relic (NerdGraph) con User API key (NRAK-…). Compartido por newtab,
   options y background. Clave en chrome.storage.local (no se sincroniza).
   ========================================================================== */

class NewRelicError extends Error {
  constructor(code, status, detail) {
    super(detail || (status ? `${code} (HTTP ${status})` : code));
    this.code = code;     // "not_configured" | "unauthorized" | "http" | "graphql" | "network" | "no_permission"
    this.status = status;
  }
}

const NewRelic = (() => {
  const KEY = "newrelic";
  const API = { us: "https://api.newrelic.com/graphql", eu: "https://api.eu.newrelic.com/graphql" };

  async function config() {
    const res = await new Promise((r) => chrome.storage.local.get(KEY, r));
    const c = res[KEY] || {};
    return { key: (c.key || "").trim(), accountId: Number(c.accountId) || null, region: c.region === "eu" ? "eu" : "us" };
  }

  async function saveConfig({ key, accountId, region }) {
    const c = { key: String(key || "").trim(), accountId: Number(accountId) || null, region: region === "eu" ? "eu" : "us" };
    await new Promise((r) => chrome.storage.local.set({ [KEY]: c }, r));
    return c;
  }

  const configured = (c) => !!(c.key && c.accountId);

  async function graphql(query, variables = {}, cfg) {
    const c = cfg || (await config());
    if (!c.key) throw new NewRelicError("not_configured");
    let res;
    try {
      res = await fetch(API[c.region], {
        method: "POST",
        headers: { "API-Key": c.key, "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
        credentials: "omit"
      });
    } catch (_) {
      const allowed = await chrome.permissions.contains({ origins: [new URL(API[c.region]).origin + "/*"] }).catch(() => true);
      throw new NewRelicError(allowed ? "network" : "no_permission");
    }
    if (res.status === 401 || res.status === 403) throw new NewRelicError("unauthorized", res.status);
    if (!res.ok) throw new NewRelicError("http", res.status);
    const data = await res.json();
    if (data.errors?.length && !data.data) throw new NewRelicError("graphql", 200, data.errors[0].message);
    return data.data;
  }

  /** Usuario y cuentas visibles (para probar la clave). */
  const whoami = (cfg) => graphql("{ actor { user { name email } accounts { id name } } }", {}, cfg).then((d) => d.actor);

  /** NRQL en la cuenta configurada. */
  async function nrql(query, cfg) {
    const c = cfg || (await config());
    const d = await graphql(`query($id: Int!, $q: Nrql!) { actor { account(id: $id) { nrql(query: $q, timeout: 20) { results } } } }`,
      { id: c.accountId, q: query }, c);
    return d.actor.account.nrql.results || [];
  }

  /** Issues abiertas (alertas) de la cuenta. */
  async function openIssues(cfg) {
    const c = cfg || (await config());
    const d = await graphql(`query($id: Int!) { actor { account(id: $id) { aiIssues { issues(filter: { states: [ACTIVATED, CREATED] }) {
      issues { issueId title priority state activatedAt createdAt entityNames entityGuids } } } } } }`, { id: c.accountId }, c);
    return d.actor.account.aiIssues.issues.issues || [];
  }

  const quote = (s) => `'${String(s).replace(/'/g, "\\'")}'`;

  return { config, saveConfig, configured, graphql, whoami, nrql, openIssues, quote, KEY };
})();

self.NewRelic = NewRelic;
self.NewRelicError = NewRelicError;
