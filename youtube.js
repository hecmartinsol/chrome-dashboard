/* ==========================================================================
   YouTube: parseo de URLs, URLs de embed/watch y oEmbed (sin API key).
   Compartido por newtab y player (ventana mini).
   Los embeds llevan el marcador `dashext=1`: la regla de rules.json les pone
   un Referer (las páginas chrome-extension:// no lo envían y YouTube responde
   con el error 153).
   ========================================================================== */

const YouTube = (() => {
  const EMBED = "https://www.youtube-nocookie.com";
  const ID = /^[\w-]{11}$/;

  /** "1h2m3s" | "90s" | "90" -> segundos */
  function parseT(s) {
    if (!s) return 0;
    if (/^\d+$/.test(s)) return Number(s);
    const m = String(s).match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
    return m ? (Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0)) : 0;
  }

  /** URL o ID -> { v, list, t } | null */
  function parse(input) {
    const s = String(input || "").trim();
    if (ID.test(s)) return { v: s, list: null, t: 0 };
    if (/^(PL|UU|OL|RD|FL|LL)[\w-]{10,}$/.test(s)) return { v: null, list: s, t: 0 };
    let u;
    try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch (_) { return null; }
    const host = u.hostname.replace(/^(www|m|music)\./, "");
    if (!/^(youtube\.com|youtu\.be|youtube-nocookie\.com)$/.test(host)) return null;
    let v = u.searchParams.get("v");
    if (!v && host === "youtu.be") v = u.pathname.split("/")[1];
    if (!v) v = (u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/) || [])[1];
    if (v && !ID.test(v)) v = null;
    const list = u.searchParams.get("list");
    const t = parseT(u.searchParams.get("t") || u.searchParams.get("start") || (u.hash.match(/t=([\w]+)/) || [])[1]);
    return v || list ? { v: v || null, list: list || null, t } : null;
  }

  const key = (it) => (it.list ? `l:${it.list}` : `v:${it.v}`);

  function embedUrl(it, { autoplay = false, t = it.t } = {}) {
    const qs = new URLSearchParams({ rel: "0", playsinline: "1", enablejsapi: "1", dashext: "1" });
    if (autoplay) qs.set("autoplay", "1");
    if (it.list) qs.set("list", it.list);
    if (t > 5) qs.set("start", String(Math.floor(t)));
    return `${EMBED}/embed/${it.v || "videoseries"}?${qs}`;
  }

  function watchUrl(it, t = it.t) {
    if (!it.v) return `https://www.youtube.com/playlist?list=${encodeURIComponent(it.list)}`;
    const qs = new URLSearchParams({ v: it.v });
    if (it.list) qs.set("list", it.list);
    if (t > 5) qs.set("t", `${Math.floor(t)}s`);
    return `https://www.youtube.com/watch?${qs}`;
  }

  const thumb = (it) => it.thumb || (it.v ? `https://i.ytimg.com/vi/${it.v}/mqdefault.jpg` : "");

  /** Título, canal y miniatura. null si es privado o no existe. */
  async function oembed(it) {
    try {
      const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watchUrl({ ...it, t: 0 }))}`, { credentials: "omit" });
      if (!res.ok) return null;
      const d = await res.json();
      return { title: d.title || "", author: d.author_name || "", thumb: it.v ? "" : (d.thumbnail_url || "") };
    } catch (_) { return null; }
  }

  /** Búsqueda sin API key: página de resultados + ytInitialData. [{ v|list, title, author, len, live, thumb }] */
  async function search(q, limit = 8) {
    let res;
    try {
      res = await fetch(`https://www.youtube.com/results?${new URLSearchParams({ search_query: q, hl: "es" })}`, { credentials: "omit" });
    } catch (_) { throw new Error("network"); }
    if (!res.ok) throw new Error(`http ${res.status}`);
    const html = await res.text();
    const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!m) throw new Error("parse");
    const out = [];
    const txt = (t) => t?.simpleText ?? t?.runs?.map((r) => r.text).join("") ?? t?.content ?? "";
    const walk = (o) => {
      if (!o || typeof o !== "object" || out.length >= limit) return;
      if (o.videoRenderer) {
        const r = o.videoRenderer;
        if (r.videoId) out.push({
          v: r.videoId, list: null, title: txt(r.title), author: txt(r.ownerText) || txt(r.longBylineText) || txt(r.shortBylineText), len: txt(r.lengthText),
          live: !!r.badges?.some((b) => /LIVE/.test(b.metadataBadgeRenderer?.style || "")), views: txt(r.shortViewCountText)
        });
        return;
      }
      if (o.lockupViewModel) {
        const l = o.lockupViewModel;
        const meta = l.metadata?.lockupMetadataViewModel;
        const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
        const rawParts = rows.flatMap((r) => r.metadataParts || []);
        const ptext = (p) => p.text?.content ?? p.avatarStack?.avatarStackViewModel?.text?.content;
        const parts = rawParts.map(ptext).filter(Boolean);
        const byAvatar = (meta?.image?.decoratedAvatarViewModel?.a11yLabel || "").replace(/^Ir al canal /, "");
        const channel = ptext(rawParts.find((p) => JSON.stringify(p).includes("WEB_PAGE_TYPE_CHANNEL")) || {}) || byAvatar
          || parts.find((p) => !/\d|visualizaciones|usuarios|views|watching|hace|ago/i.test(p)) || "";
        const views = parts.find((p) => /visualizaciones|usuarios|views|watching/i.test(p)) || "";
        const badge = (JSON.stringify(l.contentImage || {}).match(/"thumbnailBadgeViewModel":\{[\s\S]*?"text":"([^"]+)"/) || [])[1] || "";
        const thumb = l.contentImage?.collectionThumbnailViewModel?.primaryThumbnail?.thumbnailViewModel?.image?.sources?.[0]?.url || "";
        if (l.contentType === "LOCKUP_CONTENT_TYPE_PLAYLIST" && /^PL|^OL/.test(l.contentId || ""))
          out.push({ v: null, list: l.contentId, title: meta?.title?.content || "", author: channel, len: parts.find((p) => /v[ií]deos?/i.test(p)) || "", thumb });
        else if (l.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" && ID.test(l.contentId || ""))
          out.push({ v: l.contentId, list: null, title: meta?.title?.content || "", author: channel, views,
            len: /^[\d:]+$/.test(badge) ? badge : "", live: /directo|live/i.test(badge) || /usuarios|watching/i.test(views) });
        return;
      }
      for (const k in o) walk(o[k]);
    };
    walk(JSON.parse(m[1]));
    return out;
  }

  /** Mensajes del player (enablejsapi): pide eventos y devuelve un parser. */
  function listen(iframe, id) {
    const send = () => iframe.contentWindow?.postMessage(JSON.stringify({ event: "listening", id, channel: "widget" }), EMBED);
    iframe.addEventListener("load", () => { send(); setTimeout(send, 1000); });
  }
  function readMessage(e, iframe) {
    if (e.origin !== EMBED || e.source !== iframe?.contentWindow) return null;
    try { const d = typeof e.data === "string" ? JSON.parse(e.data) : e.data; return d?.info || null; } catch (_) { return null; }
  }

  return { parse, parseT, key, embedUrl, watchUrl, thumb, oembed, search, listen, readMessage, EMBED };
})();

self.YouTube = YouTube;
