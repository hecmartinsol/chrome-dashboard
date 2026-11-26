/* Ventana mini: popup de Chrome con solo el reproductor. Sobrevive al cerrar la nueva pestaña. */
(() => {
  const p = new URLSearchParams(location.search);
  const it = { v: p.get("v"), list: p.get("list"), t: Number(p.get("t")) || 0 };
  if (p.get("title")) document.title = p.get("title");
  if (!it.v && !it.list) {
    document.body.innerHTML = '<div class="err">Nada que reproducir.</div>';
    return;
  }
  const f = document.createElement("iframe");
  f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
  f.allowFullscreen = true;
  f.referrerPolicy = "strict-origin-when-cross-origin";
  f.src = YouTube.embedUrl(it, { autoplay: true });
  YouTube.listen(f, "mini");
  addEventListener("message", (e) => {
    const info = YouTube.readMessage(e, f);
    if (info?.videoData?.title) document.title = info.videoData.title;
  });
  document.body.appendChild(f);
})();
