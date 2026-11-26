/* ==========================================================================
   RSS / Atom: descarga, parseo y descubrimiento de feeds (sin dependencias).
   Caché en chrome.storage.local (rssCache) para no bajar todo en cada pestaña.
   ========================================================================== */

const Rss = (() => {
  const CACHE_KEY = "rssCache";
  const TTL = 20 * 60e3;          // refresco de cada feed
  const KEEP_MS = 8 * 86400e3;    // se guardan 8 días de items
  const MAX_PER_FEED = 30;

  const text = (el, sel) => el.querySelector(sel)?.textContent?.trim() || "";
  // querySelector no entiende prefijos (content:encoded, dc:date): se busca por localName
  const byLocal = (el, name) => [...el.children].find((c) => c.localName === name);

  function plain(html, max = 600) {
    if (!html) return "";
    const doc = new DOMParser().parseFromString(html, "text/html");
    doc.querySelectorAll("script, style").forEach((n) => n.remove());
    const t = (doc.body?.textContent || "").replace(/\s+/g, " ").trim();
    return t.length > max ? `${t.slice(0, max).replace(/\s+\S*$/, "")}…` : t;
  }

  function parse(xml, feedUrl) {
    const doc = new DOMParser().parseFromString(xml, "text/xml");
    if (doc.querySelector("parsererror")) throw new Error("parse");
    const atom = doc.documentElement.localName === "feed";
    const nodes = [...doc.querySelectorAll(atom ? "entry" : "item")];
    const chan = atom ? doc.documentElement : doc.querySelector("channel");
    let site = "";
    if (atom) site = [...chan.querySelectorAll(":scope > link")].find((l) => (l.getAttribute("rel") || "alternate") === "alternate")?.getAttribute("href") || "";
    else site = byLocal(chan, "link")?.textContent?.trim() || "";
    const items = nodes.map((n) => {
      let link, date, body;
      if (atom) {
        const ls = [...n.querySelectorAll("link")];
        link = (ls.find((l) => (l.getAttribute("rel") || "alternate") === "alternate") || ls[0])?.getAttribute("href") || "";
        date = text(n, "published") || text(n, "updated");
        body = text(n, "summary") || text(n, "content");
      } else {
        link = byLocal(n, "link")?.textContent?.trim() || (byLocal(n, "guid")?.getAttribute("isPermaLink") !== "false" ? byLocal(n, "guid")?.textContent?.trim() : "") || "";
        date = byLocal(n, "pubDate")?.textContent || byLocal(n, "date")?.textContent || "";
        body = byLocal(n, "description")?.textContent || byLocal(n, "encoded")?.textContent || "";
      }
      const ts = Date.parse(date) || 0;
      try { link = new URL(link, site || feedUrl).href; } catch (_) { /* tal cual */ }
      // Señales de popularidad: puntos de HN (en la descripción), votos de Menéame, nº de comentarios (slash:comments)
      const num = (name) => { const c = [...n.children].find((x) => x.localName === name && /^\s*\d+\s*$/.test(x.textContent)); return c ? Number(c.textContent) : null; };
      const points = Number((body.match(/Points:\s*(\d+)/) || [])[1]) || null;
      const comments = num("comments") ?? (Number((body.match(/# Comments:\s*(\d+)/) || [])[1]) || null);
      const votes = num("votes");
      // Agregadores (Google News): la web original viene en <source url="…">
      const srcSite = !atom ? byLocal(n, "source")?.getAttribute("url") || "" : "";
      return { title: plain(text(n, "title"), 300) || "(sin título)", link, ts, text: plain(body), points, votes, comments, ...(srcSite ? { srcSite } : {}) };
    }).filter((i) => i.link);
    return { title: plain(text(chan, "title"), 120), site, items };
  }

  async function get(url) {
    const res = await fetch(url, { credentials: "omit", headers: { Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { body: await res.text(), type: res.headers.get("content-type") || "", url: res.url };
  }

  const store = {
    load: () => new Promise((r) => chrome.storage.local.get(CACHE_KEY, (o) => r(o[CACHE_KEY] || {}))),
    save: (c) => new Promise((r) => chrome.storage.local.set({ [CACHE_KEY]: c }, r))
  };
  let mem = null;
  let saveTimer = null;
  const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => store.save(mem), 500); };

  /** Items del feed (de la caché si es reciente). Errores -> { error } sin romper el resto. */
  async function feed(url, { force = false } = {}) {
    mem ||= await store.load();
    const c = mem[url];
    if (c && !force && Date.now() - c.at < TTL) return c;
    try {
      const { body } = await get(url);
      const f = parse(body, url);
      const cut = Date.now() - KEEP_MS;
      const items = f.items.filter((i) => !i.ts || i.ts > cut).sort((a, b) => b.ts - a.ts).slice(0, MAX_PER_FEED);
      mem[url] = { at: Date.now(), title: f.title, site: f.site, items };
    } catch (e) {
      mem[url] = { ...(c || { items: [] }), at: Date.now(), error: e.message };
    }
    persist();
    return mem[url];
  }

  /** Varias a la vez, con concurrencia limitada. */
  async function feeds(urls, opts) {
    const out = {};
    const queue = [...new Set(urls)];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length) { const u = queue.shift(); out[u] = await feed(u, opts); }
    }));
    return out;
  }

  /** URL de una web o de un feed -> { url del feed, title }. */
  async function discover(input) {
    let url = String(input).trim();
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    const { body, type, url: finalUrl } = await get(url);
    if (/xml|rss|atom/i.test(type) || /^\s*<\?xml|<rss[\s>]|<feed[\s>]/i.test(body.slice(0, 500))) {
      return { url, title: parse(body, url).title };
    }
    const doc = new DOMParser().parseFromString(body, "text/html");
    const alt = [...doc.querySelectorAll('link[rel~="alternate"]')]
      .find((l) => /rss|atom/i.test(l.getAttribute("type") || ""));
    const candidates = alt ? [new URL(alt.getAttribute("href"), finalUrl).href] : ["/feed", "/rss", "/feed.xml", "/rss.xml", "/atom.xml", "/index.xml"].map((p) => new URL(p, finalUrl).href);
    for (const c of candidates) {
      try {
        const r = await get(c);
        const f = parse(r.body, c);
        if (f.items.length || alt) return { url: c, title: f.title || doc.title };
      } catch (_) { /* siguiente */ }
    }
    throw new Error("no_feed");
  }

  /* ---------- Favicons propios (sin pasar por Google): se bajan de cada web y se guardan como data URL ---------- */
  const ICON_KEY = "rssIcons";
  const ICON_TTL = 30 * 86400e3;     // los que se encontraron
  const ICON_FAIL_TTL = 3 * 86400e3; // los que no: se reintenta en unos días
  const ICON_MAX = 600 * 1024;   // descarga máxima; se guarda reducido a 32 px
  let icons = null;
  let iconsLoading = null;
  const pending = new Set();

  const originOf = (u) => { try { return new URL(u).origin; } catch (_) { return ""; } };
  const loadIcons = () => (icons ? Promise.resolve(icons) : (iconsLoading ||= new Promise((r) => chrome.storage.local.get(ICON_KEY, (o) => r((icons = o[ICON_KEY] || {}))))));

  /** data URL del icono, "" si la web no tiene, undefined si aún no se sabe. */
  function iconFor(url) {
    const o = originOf(url);
    const c = icons?.[o];
    if (!c) return undefined;
    if (Date.now() - c.at > (c.d ? ICON_TTL : ICON_FAIL_TTL)) return c.d || undefined;
    return c.d;
  }

  const toDataUrl = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });

  /** Reduce a 32×32 PNG (los .ico y PNG grandes pesan mucho). Si no se puede decodificar, null. */
  async function shrink(blob) {
    try {
      const bmp = await createImageBitmap(blob);
      if (!bmp.width || !bmp.height) return null;
      if (bmp.width <= 32 && bmp.height <= 32 && blob.size < 8 * 1024) return await toDataUrl(blob);
      const c = new OffscreenCanvas(32, 32);
      const k = Math.min(32 / bmp.width, 32 / bmp.height);
      const w = bmp.width * k, h = bmp.height * k;
      const ctx = c.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bmp, (32 - w) / 2, (32 - h) / 2, w, h);
      return await toDataUrl(await c.convertToBlob({ type: "image/png" }));
    } catch (_) { return null; }
  }

  async function tryImage(url) {
    try {
      const res = await fetch(url, { credentials: "omit" });
      if (!res.ok) return null;
      const type = (res.headers.get("content-type") || "").toLowerCase();
      const blob = await res.blob();
      if (!blob.size || blob.size > ICON_MAX) return null;
      if (!/^image\//.test(type) && !/\.ico(\?|$)/i.test(url)) return null;
      const fixed = /^image\//.test(type) ? blob : new Blob([blob], { type: "image/x-icon" });
      if (/svg/.test(fixed.type)) return fixed.size < 40 * 1024 ? await toDataUrl(fixed) : null;
      return (await shrink(fixed)) || (fixed.size < 64 * 1024 ? await toDataUrl(fixed) : null);
    } catch (_) { return null; }
  }

  async function findIcon(origin) {
    const cands = [];
    try {
      const res = await fetch(origin + "/", { credentials: "omit", headers: { Accept: "text/html" } });
      if (res.ok && /html/i.test(res.headers.get("content-type") || "")) {
        const html = (await res.text()).slice(0, 300000);
        const doc = new DOMParser().parseFromString(html, "text/html");
        const base = res.url || origin + "/";
        const score = (l) => {
          const rel = (l.getAttribute("rel") || "").toLowerCase();
          const size = Number((l.getAttribute("sizes") || "").split("x")[0]) || 0;
          const href = l.getAttribute("href") || "";
          if (/mask-icon/.test(rel)) return -1;
          if (/\.svg(\?|$)/i.test(href)) return 90;
          if (/apple-touch-icon/.test(rel)) return 40;
          if (size) return 100 - Math.abs(size - 32);
          return 60;
        };
        [...doc.querySelectorAll('link[rel~="icon"], link[rel="shortcut icon"], link[rel~="apple-touch-icon"], link[rel~="apple-touch-icon-precomposed"]')]
          .filter((l) => l.getAttribute("href") && score(l) >= 0)
          .sort((a, b) => score(b) - score(a))
          .forEach((l) => { try { cands.push(new URL(l.getAttribute("href"), base).href); } catch (_) {} });
      }
    } catch (_) { /* sin HTML: se prueba /favicon.ico */ }
    cands.push(origin + "/favicon.ico");
    for (const c of [...new Set(cands)].slice(0, 4)) {
      const d = await tryImage(c);
      if (d) return d;
    }
    return "";
  }

  let iconSave = null;
  /** Busca los iconos de las webs que falten. Devuelve true si se encontró alguno nuevo. */
  async function fetchIcons(urls) {
    await loadIcons();
    const todo = [...new Set(urls.map(originOf))].filter((o) => o && iconFor(o) === undefined && !pending.has(o));
    if (!todo.length) return false;
    todo.forEach((o) => pending.add(o));
    let found = false;
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (todo.length) {
        const o = todo.shift();
        const d = await findIcon(o);
        icons[o] = { d, at: Date.now() };
        pending.delete(o);
        if (d) found = true;
      }
    }));
    clearTimeout(iconSave);
    iconSave = setTimeout(() => chrome.storage.local.set({ [ICON_KEY]: icons }), 300);
    return found;
  }

  return { feed, feeds, discover, parse, plain, iconFor, fetchIcons, loadIcons };
})();

self.Rss = Rss;
