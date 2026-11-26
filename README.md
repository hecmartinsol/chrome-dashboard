# Dashboard — a new tab for getting work done

**English** · [Español](README.es.md)

A Chrome extension (Manifest V3) that replaces the new tab page with a configurable dashboard: your day's calendar,
inbox, tasks, Jira tickets with their pull requests, Jenkins pipelines, weather, a clock with alarms and a pomodoro
timer, plus many more cards you can drag, resize and group into named layouts.

No build step, no framework, no server: plain JavaScript that talks directly to each service's API from your browser.

> The interface is in **Spanish**. Code comments are in Spanish too.

![Dashboard, dark theme](docs/screenshots/dashboard-dark.png)

<table>
  <tr>
    <td><img src="docs/screenshots/dashboard-light.png" alt="Light theme"></td>
    <td><img src="docs/screenshots/dev-setup.png" alt="Jira with linked PRs and Jenkins grouped by service"></td>
  </tr>
  <tr>
    <td align="center">Light theme</td>
    <td align="center">A second layout: Jira tickets with their PRs, Jenkins grouped by view and service</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/agenda-week.png" alt="Week view"></td>
    <td><img src="docs/screenshots/task-focus.png" alt="Task focus mode"></td>
  </tr>
  <tr>
    <td align="center">Calendar week view</td>
    <td align="center">Task focus mode: edit, set date and time, subtasks, start a pomodoro</td>
  </tr>
</table>

<p align="center"><img src="docs/screenshots/mail-threads.png" alt="Mail threads and bulk actions" width="640"></p>
<p align="center">Mail: collapsible threads, multi-select and bulk actions</p>

## Try it in 1 minute (demo mode)

1. Clone this repository.
2. Open `chrome://extensions`, turn on **Developer mode** and click **Load unpacked** → select the folder.
3. Open `chrome-extension://<extension-id>/newtab.html?demo` (the ID is shown in `chrome://extensions`).

Demo mode uses made-up data and an in-memory store, so it doesn't need any account and never touches your real
configuration. Add `&theme=light` for the light theme. It's also how the screenshots above were made.

## Cards

| Card | What it shows | Needs |
|---|---|---|
| **Agenda** | Day timeline of your calendars (multi-account), quick create (`17:30 Coffee`), drag to move/resize, week & month view, reminders, open Meet with the right account, create a Google Chat group with the attendees | Google |
| **Mail** | Inbox of all accounts, labels, preview, attachments, translate (Chrome's on-device translator), threads, multi-select with bulk read/archive/delete and undo | Google |
| **Tasks** | Google Tasks with subtasks, groups by due date, drag to reorder, Monday-first date picker, **focus mode** modal (title, notes, date, time, subtasks, pomodoro) | Google |
| **Chats pending** | Unread DMs/groups, mentions and unanswered questions from Google Chat, with a summary from Chrome's on-device AI (Gemini Nano) | Google Workspace |
| **Jira** | Your open tickets as an epic → story → subtask tree, reporter avatars and filter, activity and notifications, **linked PRs** per ticket (all / open only / hidden) | Jira Cloud API token |
| **Pull requests** | Your open PRs and review requests, grouped by repo, with CI and review state | GitHub token |
| **Jenkins** | Jobs you pick, grouped by view and by service (like the Categorized Jobs view), progress, pending approvals, failure notifications | Jenkins API token |
| **New Relic** | APM apps: throughput, response time, error rate, Apdex, sparklines, open issues | New Relic user key |
| **Sentry** | Unresolved issues of your projects with sparklines and alerts for new errors | Sentry token |
| **Should I deploy today?** | A traffic light with a random line on every new tab, based on a configurable policy: no Fridays, no afternoons, no holidays or their eves | — |
| **Clock** | Digital/analog clock, time zones, sunrise/sunset and moon, **alarms** and **timer/pomodoro** (fire even with the tab closed) | — |
| **Weather** | Current conditions and an hourly chart with temperature, rain and wind (Open-Meteo) | — |
| **Reading (RSS)** | Headlines in tabs, new-since-last-visit, popular stories, translate, "read later" to Google Tasks | — |
| **Links** | Quick links in collapsible groups, edited as a Markdown list | — |
| **YouTube** | Mini player with a playlist and a detachable mini window | — |
| **Spotify** | Now playing, controls, like, playlists and recently played | Spotify app (Client ID) |
| **Garmin** | Body Battery, sleep, HRV, steps and recent activities | Garmin Personal API key |
| **Clock-in (Factorial)** | *Experimental.* Clock in/out and breaks using your browser session (unofficial API, may break) | Factorial session |
| **You should be working** | Context-aware nudges to stay focused, and a pomodoro button | — |
| **Divider** | Section separator with an optional title | — |

And around the cards:

- **Layouts ("setups")**: several named layouts (e.g. Work and Personal). Switch with `Alt+1…9`, `Ctrl+Shift+←/→`
  or a horizontal swipe, reorder them by dragging, and **schedule** them to switch automatically by day and time.
- **Grid**: drag cards by their header, resize from the edges, 24 columns with half rows.
- **Alerts**: per-type preferences (desktop notification, full-screen modal or toast, sound).
- **Themes**: light and dark; 12 h / 24 h clock; privacy mode that blurs the content; full width.
- **Config sync**: export/import your configuration to a JSON file in a folder you choose (e.g. one synced with
  Dropbox or Drive), so several computers share the same dashboard. API keys only if you opt in.

## Setup

### 1. Load the extension

`chrome://extensions` → **Developer mode** → **Load unpacked** → this folder. New tabs now open the dashboard.

### 2. Connect Google (Calendar, Gmail, Tasks)

You need your own OAuth client in Google Cloud:

1. In [Google Cloud Console](https://console.cloud.google.com/) create a project and enable **Gmail API**,
   **Google Calendar API** and **Google Tasks API** (and **Google Chat API** if you want the Chat cards).
2. Configure the **OAuth consent screen** (External, testing mode is fine) and add yourself as a test user.
3. **Credentials → Create credentials → OAuth client ID → Chrome Extension**, with your extension ID
   (from `chrome://extensions`). Copy the client ID.
4. Put it in `manifest.json` → `oauth2.client_id` (replace `YOUR_CLIENT_ID.apps.googleusercontent.com`) and reload
   the extension.
5. *(Optional, for extra Google accounts)* create a second client of type **Web application** with the redirect URI
   `https://<extension-id>.chromiumapp.org/` and paste its client ID in **Options → Additional accounts**.

> **Tip:** the extension ID depends on the folder path unless the manifest has a `"key"`. If you want a stable ID
> across computers, add your own `"key"` locally. See [Keeping your OAuth values out of git](#keeping-your-oauth-values-out-of-git).

### 3. Other services

Each integration is configured in **Options** (right-click the extension icon → Options), and its card is added from
**+ Tarjeta**. Tokens are stored in `chrome.storage.local` on your computer and are only sent to that service's API.

| Service | What to paste in Options |
|---|---|
| Jira Cloud | Site (`your-company.atlassian.net`), email and an [API token](https://id.atlassian.com/manage-profile/security/api-tokens) |
| GitHub | A classic personal access token with `repo` and `read:org` scopes (authorize it for SSO if your org uses it) |
| Jenkins | URL, user and API token (grant the site permission when asked) |
| New Relic | User API key and account ID |
| Sentry | Auth token (read access to org, projects and events) and organization slug |
| Garmin | Personal API key |
| Spotify | Client ID of an app created at developer.spotify.com, with the redirect URI shown in Options |

## Privacy

- Everything runs in your browser. There is no backend; the extension calls each API directly with your credentials.
- Tokens and keys live in `chrome.storage.local` and are not synced by Chrome. The optional folder sync only includes
  them if you tick "Include API keys".
- The Chat summary and the translations use Chrome's **on-device** AI: the text doesn't leave your computer.
- Weather uses Open-Meteo and holidays use date.nager.at (public APIs, no key).

## Keeping your OAuth values out of git

If you fork this repo, you'll put your own client IDs (and maybe a `"key"`) in `manifest.json` and `auth.js`.
To avoid committing them, this repo includes a git clean/smudge filter:

1. Create `.local/oauth.json` (ignored by git):
   ```json
   { "key": "MIIB… (optional)", "clientId": "…apps.googleusercontent.com", "webClientId": "…apps.googleusercontent.com" }
   ```
2. Run `scripts/setup-local-oauth.sh` once.

From then on your working copy has your real values, and git always stores placeholders
(see `scripts/oauth-filter.mjs`). The filter needs Node.js.

## Project structure

```
manifest.json      Manifest V3
newtab.html/css/js The dashboard: grid, cards and their logic
demo.js            Demo mode (?demo): fake data and in-memory storage
theme.css          Design tokens (light/dark)
background.js      Service worker: reminders, alarms, notifications, network rules
auth.js            Multi-account Google OAuth
jira.js github.js jenkins.js newrelic.js sentry.js garmin.js spotify.js factorial.js
                   One small client per service
rss.js youtube.js  RSS/Atom and YouTube helpers
chatpending.js     Google Chat + Chrome's on-device AI
clock.js           Alarms and timer/pomodoro
configsync.js      Folder sync of the configuration
options.html/css/js Options page
popup.*  player.*  Toolbar popup and YouTube mini window
vendor/gridstack/  Gridstack.js (MIT) for the grid
scripts/           Git filter for local OAuth values
docs/screenshots/  Images for this README
```

## Contributing

Issues and pull requests are welcome. There's no build: edit, then reload the extension in `chrome://extensions`.
Use demo mode to try UI changes without accounts.

## License

[MIT](LICENSE). Gridstack.js is MIT-licensed, see `vendor/gridstack/LICENSE`.
