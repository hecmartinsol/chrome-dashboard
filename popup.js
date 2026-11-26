/* Popup de la extensión */
const $ = (id) => document.getElementById(id);

function hueFor(str) {
  let h = 0;
  for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

async function render() {
  const accounts = await Auth.list();
  $("accounts").innerHTML = accounts.map((a) => `
    <div class="acc">
      <span class="acc-dot" style="--h:${hueFor(a.email)}"></span>
      <span class="acc-email" title="${esc(a.email)}">${esc(a.email)}</span>
      ${a.needsAuth ? '<span class="acc-warn">Reconectar</span>' : ""}
    </div>`).join("");
  $("btnAdd").textContent = accounts.length ? "Añadir otra cuenta" : "Conectar Google";
}

$("btnOpen").addEventListener("click", () => chrome.tabs.create({ url: "newtab.html" }));

// El popup se cierra al abrirse la ventana de OAuth: el alta se hace desde Opciones
$("btnAdd").addEventListener("click", () => chrome.tabs.create({ url: "options.html#add" }));

render();
