#!/usr/bin/env node
/*
 * Filtro clean/smudge de git para no subir tus IDs de OAuth ni la "key" del manifest.
 *
 *   clean  (al hacer git add):  tus valores reales  -> placeholders
 *   smudge (al hacer checkout): placeholders        -> tus valores reales
 *
 * Los valores viven en .local/oauth.json (ignorado por git):
 *   { "key": "MIIB…", "clientId": "…apps.googleusercontent.com", "webClientId": "…apps.googleusercontent.com" }
 * Sin ese archivo el filtro no toca nada. Se activa con scripts/setup-local-oauth.sh.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [mode, file = ""] = process.argv.slice(2);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PH_CLIENT = "YOUR_CLIENT_ID.apps.googleusercontent.com";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  let cfg = null;
  try { cfg = JSON.parse(fs.readFileSync(path.join(root, ".local/oauth.json"), "utf8")); } catch (_) {}
  process.stdout.write(cfg ? transform(input, cfg) : input);
});

function transform(s, cfg) {
  const name = path.basename(file);
  if (name === "manifest.json") {
    if (mode === "clean") {
      s = s.replace(/^\s*"key":\s*"[^"]*",\r?\n/m, "");
      if (cfg.clientId) s = s.split(cfg.clientId).join(PH_CLIENT);
    } else {
      if (cfg.key && !/^\s*"key":/m.test(s)) s = s.replace(/^(\s*)"version":\s*"[^"]*",\r?\n/m, (m, sp) => `${m}${sp}"key": "${cfg.key}",\n`);
      if (cfg.clientId) s = s.split(PH_CLIENT).join(cfg.clientId);
    }
  }
  if (name === "auth.js" && cfg.webClientId) {
    s = mode === "clean"
      ? s.split(`DEFAULT_WEB_CLIENT_ID = "${cfg.webClientId}"`).join('DEFAULT_WEB_CLIENT_ID = ""')
      : s.split('DEFAULT_WEB_CLIENT_ID = ""').join(`DEFAULT_WEB_CLIENT_ID = "${cfg.webClientId}"`);
  }
  return s;
}
