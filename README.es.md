# Dashboard: una pestaña nueva para trabajar

[English](README.md) · **Español**

Extensión de Chrome (Manifest V3) que sustituye la pestaña nueva por un dashboard configurable: la agenda del día,
el correo, las tareas, tus tickets de Jira con sus pull requests, los pipelines de Jenkins, el clima, un reloj con
alarmas y pomodoro, y muchas tarjetas más que puedes arrastrar, redimensionar y agrupar en diseños con nombre.

Sin compilación, sin framework y sin servidor: JavaScript plano que habla directamente con la API de cada servicio
desde tu navegador.

![Dashboard, tema oscuro](docs/screenshots/dashboard-dark.png)

<table>
  <tr>
    <td><img src="docs/screenshots/dashboard-light.png" alt="Tema claro"></td>
    <td><img src="docs/screenshots/dev-setup.png" alt="Jira con sus PRs y Jenkins agrupado por servicio"></td>
  </tr>
  <tr>
    <td align="center">Tema claro</td>
    <td align="center">Otro diseño: tickets de Jira con sus PRs y Jenkins agrupado por vista y servicio</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/agenda-week.png" alt="Vista semana"></td>
    <td><img src="docs/screenshots/task-focus.png" alt="Modo foco de una tarea"></td>
  </tr>
  <tr>
    <td align="center">Vista semana de la agenda</td>
    <td align="center">Modo foco de una tarea: editar, fecha y hora, subtareas y pomodoro</td>
  </tr>
</table>

<p align="center"><img src="docs/screenshots/mail-threads.png" alt="Hilos y acciones en lote del correo" width="640"></p>
<p align="center">Correo: hilos plegables, selección múltiple y acciones en lote</p>

## Pruébalo en 1 minuto (modo demo)

1. Clona este repositorio.
2. Abre `chrome://extensions`, activa el **modo desarrollador** y pulsa **Cargar descomprimida** → elige la carpeta.
3. Abre `chrome-extension://<id-de-la-extensión>/newtab.html?demo` (el ID sale en `chrome://extensions`).

El modo demo usa datos inventados y un almacenamiento en memoria: no necesita cuentas y no toca tu configuración real.
Añade `&theme=light` para el tema claro. Las capturas de arriba están hechas así.

## Tarjetas

| Tarjeta | Qué muestra | Necesita |
|---|---|---|
| **Agenda** | Timeline del día de tus calendarios (multi-cuenta), crear escribiendo (`17:30 Café`), arrastrar para mover o estirar, vista semana y mes, avisos, abrir el Meet con la cuenta correcta, chat de Google Chat con los convocados | Google |
| **Correo** | Bandeja de todas las cuentas, etiquetas, vista previa, adjuntos, traducir (traductor integrado de Chrome), hilos, selección múltiple con leído/archivar/eliminar en lote y deshacer | Google |
| **Tareas** | Google Tasks con subtareas, grupos por vencimiento, reordenar arrastrando, selector de fecha que empieza en lunes, **modo foco** (título, notas, fecha, hora, subtareas, pomodoro) | Google |
| **Chats pendientes** | DMs y grupos sin leer, menciones y preguntas sin responder de Google Chat, con resumen de la IA local de Chrome (Gemini Nano) | Google Workspace |
| **Jira** | Tus tickets en árbol épica → historia → subtarea, avatar y filtro por informador, actividad y avisos, **PRs enlazadas** a cada ticket (todas / solo abiertas / ocultas) | API token de Jira Cloud |
| **Pull requests** | Tus PRs abiertas y las que te toca revisar, por repo, con CI y revisión | Token de GitHub |
| **Jenkins** | Los jobs que elijas, agrupados por vista y por servicio (como la vista categorizada), progreso, aprobaciones pendientes y avisos de fallo | API token de Jenkins |
| **New Relic** | Apps APM: rpm, tiempo de respuesta, errores, Apdex, sparklines e issues abiertas | User key de New Relic |
| **Sentry** | Issues sin resolver de tus proyectos, sparklines y avisos de errores nuevos | Token de Sentry |
| **¿Despliego hoy?** | Semáforo con una frase al azar en cada pestaña nueva según una política configurable: ni viernes, ni por la tarde, ni festivos ni vísperas | — |
| **Hora** | Reloj digital o analógico, husos horarios, sol y luna, **alarmas** y **temporizador/pomodoro** (suenan aunque la pestaña esté cerrada) | — |
| **Clima** | Tiempo actual y gráfica por horas con temperatura, lluvia y viento (Open-Meteo) | — |
| **Lectura (RSS)** | Titulares por pestañas, lo nuevo desde la última visita, lo popular, traducir y «leer luego» a Google Tasks | — |
| **Enlaces** | Enlaces rápidos en grupos plegables, editables como lista Markdown | — |
| **YouTube** | Mini reproductor con lista y ventana mini aparte | — |
| **Spotify** | Sonando ahora, controles, me gusta, playlists y recientes | App de Spotify (Client ID) |
| **Garmin** | Body Battery, sueño, VFC, pasos y actividades | Clave Personal API de Garmin |
| **Fichaje (Factorial)** | *Experimental.* Entrada, salida y pausas con la sesión del navegador (API no oficial, puede romperse) | Sesión de Factorial |
| **You should be working** | Mensajes según el contexto para no desconcentrarte y botón de pomodoro | — |
| **Divisor** | Separador de secciones con título opcional | — |

Y alrededor de las tarjetas:

- **Setups**: varios diseños con nombre (p. ej. Trabajo y Personal). Se cambia con `Alt+1…9`, `Ctrl+Shift+←/→` o
  scroll horizontal, se reordenan arrastrando y pueden tener **horario** para cambiar solos por días y horas.
- **Rejilla**: arrastra las tarjetas por la cabecera y redimensiona desde los bordes; 24 columnas y medias filas.
- **Avisos**: por tipo (notificación de escritorio, modal a pantalla completa o toast, sonido).
- **Temas** claro y oscuro, reloj de 12 o 24 h, modo privacidad que difumina el contenido y ancho completo.
- **Sincronización**: exporta e importa la configuración a un JSON en la carpeta que elijas (p. ej. una sincronizada
  con Dropbox o Drive) para tener el mismo dashboard en varios PCs. Las claves de API, solo si lo marcas.

## Instalación

### 1. Cargar la extensión

`chrome://extensions` → **Modo desarrollador** → **Cargar descomprimida** → esta carpeta. Las pestañas nuevas ya
abren el dashboard.

### 2. Conectar Google (Calendar, Gmail, Tasks)

Necesitas tu propio cliente OAuth en Google Cloud:

1. En [Google Cloud Console](https://console.cloud.google.com/) crea un proyecto y activa **Gmail API**,
   **Google Calendar API** y **Google Tasks API** (y **Google Chat API** si quieres las tarjetas de Chat).
2. Configura la **pantalla de consentimiento OAuth** (Externa; el modo de prueba vale) y añádete como usuario de prueba.
3. **Credenciales → Crear credenciales → ID de cliente de OAuth → Extensión de Chrome**, con el ID de tu extensión
   (en `chrome://extensions`). Copia el client ID.
4. Ponlo en `manifest.json` → `oauth2.client_id` (sustituye `YOUR_CLIENT_ID.apps.googleusercontent.com`) y recarga
   la extensión.
5. *(Opcional, para más cuentas de Google)* crea otro cliente de tipo **Aplicación web** con la URI de redirección
   `https://<id-de-la-extensión>.chromiumapp.org/` y pega su client ID en **Opciones → Cuentas adicionales**.

> **Consejo:** el ID de la extensión depende de la carpeta salvo que el manifest tenga una `"key"`. Si quieres el
> mismo ID en varios PCs, añade tu propia `"key"` en local. Mira [Tus valores de OAuth fuera de git](#tus-valores-de-oauth-fuera-de-git).

### 3. Otros servicios

Cada integración se configura en **Opciones** (clic derecho en el icono de la extensión → Opciones) y su tarjeta se
añade con **+ Tarjeta**. Los tokens se guardan en `chrome.storage.local` en tu equipo y solo se envían a la API de
ese servicio.

| Servicio | Qué poner en Opciones |
|---|---|
| Jira Cloud | Sitio (`tu-empresa.atlassian.net`), email y un [API token](https://id.atlassian.com/manage-profile/security/api-tokens) |
| GitHub | Un token clásico con scopes `repo` y `read:org` (autorízalo para SSO si tu organización lo usa) |
| Jenkins | URL, usuario y API token (acepta el permiso del sitio cuando lo pida) |
| New Relic | User API key e ID de cuenta |
| Sentry | Auth token (lectura de organización, proyectos y eventos) y slug de la organización |
| Garmin | Clave Personal API |
| Spotify | Client ID de una app creada en developer.spotify.com, con la redirect URI que muestra Opciones |

## Privacidad

- Todo se ejecuta en tu navegador. No hay backend: la extensión llama a cada API directamente con tus credenciales.
- Los tokens y claves viven en `chrome.storage.local` y Chrome no los sincroniza. La sincronización por carpeta solo
  los incluye si marcas «Incluir claves».
- El resumen de Chat y las traducciones usan la IA **local** de Chrome: el texto no sale de tu equipo.
- El clima usa Open-Meteo y los festivos date.nager.at (APIs públicas, sin clave).

## Tus valores de OAuth fuera de git

Si haces un fork, pondrás tus client IDs (y quizá una `"key"`) en `manifest.json` y `auth.js`. Para no subirlos,
el repo trae un filtro clean/smudge de git:

1. Crea `.local/oauth.json` (ignorado por git):
   ```json
   { "key": "MIIB… (opcional)", "clientId": "…apps.googleusercontent.com", "webClientId": "…apps.googleusercontent.com" }
   ```
2. Ejecuta `scripts/setup-local-oauth.sh` una vez.

A partir de ahí tu copia de trabajo lleva tus valores reales y en git siempre quedan los placeholders
(mira `scripts/oauth-filter.mjs`). El filtro necesita Node.js.

## Estructura

```
manifest.json      Manifest V3
newtab.html/css/js El dashboard: rejilla, tarjetas y su lógica
demo.js            Modo demo (?demo): datos inventados y almacenamiento en memoria
theme.css          Tokens de diseño (claro/oscuro)
background.js      Service worker: avisos, alarmas, notificaciones, reglas de red
auth.js            OAuth de Google multi-cuenta
jira.js github.js jenkins.js newrelic.js sentry.js garmin.js spotify.js factorial.js
                   Un cliente pequeño por servicio
rss.js youtube.js  Utilidades de RSS/Atom y YouTube
chatpending.js     Google Chat + IA local de Chrome
clock.js           Alarmas y temporizador/pomodoro
configsync.js      Sincronización de la configuración por carpeta
options.html/css/js Página de opciones
popup.*  player.*  Popup del icono y ventana mini de YouTube
vendor/gridstack/  Gridstack.js (MIT) para la rejilla
scripts/           Filtro de git para los valores de OAuth locales
docs/screenshots/  Imágenes de este README
```

## Contribuir

Issues y pull requests bienvenidos. No hay compilación: edita y recarga la extensión en `chrome://extensions`.
Usa el modo demo para probar cambios de interfaz sin cuentas.

## Licencia

[MIT](LICENSE). Gridstack.js tiene licencia MIT, mira `vendor/gridstack/LICENSE`.
