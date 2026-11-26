#!/usr/bin/env bash
# Activa el filtro de git que mantiene tus IDs de OAuth solo en local (ver scripts/oauth-filter.mjs).
# Uso: crea .local/oauth.json con tus valores y ejecuta este script una vez en tu clon.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[ -f .local/oauth.json ] || { echo "Falta .local/oauth.json (mira README → Configuración de Google OAuth)"; exit 1; }
git config filter.oauth.clean  'node scripts/oauth-filter.mjs clean %f'
git config filter.oauth.smudge 'node scripts/oauth-filter.mjs smudge %f'
git config filter.oauth.required false
# Reaplica el smudge a los archivos ya extraídos
rm -f manifest.json auth.js && git checkout -- manifest.json auth.js
echo "Listo: manifest.json y auth.js llevan tus valores en local; en git quedan los placeholders."
