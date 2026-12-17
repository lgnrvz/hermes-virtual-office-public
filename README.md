<div align="center">

<img src="docs/assets/hero.png" alt="Hermes Pixel Office: a 2.5D pixel-art office with six characters at desks" width="100%" />

# Hermes Pixel Office

**A live 2.5D pixel-art office for your Hermes agent workforce.** Each delegation profile is a permanent pixel employee. Hermes, the boss, roams the floor when the office is quiet, takes the corner desk while a task runs, and stays pinned while you are mid-conversation.

![mode: live only](https://img.shields.io/badge/mode-live%20only-2E7D32?style=flat-square)
![Node 22](https://img.shields.io/badge/Node-22-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![Python stdlib bridge](https://img.shields.io/badge/bridge-Python%20stdlib-3776AB?style=flat-square&logo=python&logoColor=white)

[Quick start](#quick-start) · [Connect your Hermes](#connect-your-hermes) · [Architecture](#architecture) · [API](#api) · [Troubleshooting](#troubleshooting)

</div>

## What this is

Hermes Pixel Office renders real Hermes subagent activity as an isometric pixel-art room: each delegation profile gets a desk, a sprite and a status.

- **Hermes-native** — data comes from your Hermes home (`state.db`, `config.yaml`, delegation logs).
- **Self-contained** — one Node server and one Python bridge; no extra database, queue or monitoring service.
- **Turn-aware boss** — Hermes roams only when no task is running and no main-chat turn is in flight.

## Screenshots

![The live dashboard: header telemetry, office canvas, employee legend and active task rail](docs/assets/office.png)

![Task History tab listing completed delegations](docs/assets/task-history.png)

<img src="docs/assets/task-viewer.png" alt="Task Viewer modal for a completed research task: expanded prompt, expanded context details, downloadable reference files and the live transcript" width="640" />

## Features

- **Persistent staff** — profiles from your `config.yaml` idle, walk to a desk when a task lands, and never despawn.
- **Hermes, the boss** — holds the corner desk, draws a delegation arc, and roams only when idle.
- **Telemetry and history** — live counts, tokens, PHP cost, Task Viewer (goal, result, prompt, context, files, transcript) and 30 days of history.
- **Live transport** — one `/ws` stream patches the UI; the header shows sync state and a LIVE badge.

## Architecture

One Node process serves the UI and API; one Python bridge turns Hermes state into office calls. Both read the same `.env`.

```mermaid
flowchart LR
    subgraph H["Hermes home (~/.hermes)"]
        CFG["config.yaml<br/>roster"]
        DB["state.db<br/>read-only"]
        LOGS["delegation logs"]
    end
    subgraph B["Bridge - 1.5 s poll, state.json cursors"]
        POLL["poll loop"]
    end
    API["Express server :8802"]
    WS["WebSocket /ws"]
    UI["React + canvas office"]
    CFG --> POLL
    DB --> POLL
    LOGS --> POLL
    POLL -->|"delegate / hook / sync"| API
    API --> WS --> UI
    UI -->|"/api/*"| API
```

### How Hermes feeds the office

[`bridge/hermes_office_bridge.py`](bridge/hermes_office_bridge.py) uses only the Python 3 standard library. Every `POLL_INTERVAL` (default 1.5 s) it reads `~/.hermes/config.yaml` (`delegation.backends.profile_routes.profiles` for the roster), `~/.hermes/profiles/<name>/config.yaml` (per-profile model), `~/.hermes/state.db` (read-only subagent rows, transcripts, tokens, cost) and `~/.hermes/cache/delegation/live/` (transcript tail and tool calls).

It pushes `delegate` / `hook` / `sync` calls to the office. Cursors, dedupe flags and the task snapshot live in `~/.local/share/hermes-office-bridge/` (`state.json`, `tasks.json`), so restarts never replay old work; an empty office replays up to `REHYDRATE_RECENT` completions younger than `REHYDRATE_MAX_AGE`. A locked database or stopped office skips the tick and retries; the bridge never exits on I/O errors.

## Quick start

Requires Node 22 + npm, Python 3, and Hermes at `~/.hermes` with delegation profiles.

```bash
git clone https://github.com/lgnrvz/hermes-virtual-office-public.git
cd hermes-virtual-office-public

npm install
npm run build                 # vite build -> dist/ ; esbuild server.ts -> server.js
cp .env.example .env          # optional: change PORT/HOST/HERMES_HOME
npm run start:all             # server + bridge in one terminal
```

Or separately: `NODE_ENV=production node server.js` and `npm run bridge`. Open <http://localhost:8802>; the office fills in as Hermes tasks run.

```bash
curl -s http://localhost:8802/api/health
# {"ok":true,"mode":"live","hermesConnected":true,"activeAgents":6,...}
```

<details>
<summary><b>Run as systemd user units</b></summary>

```bash
./scripts/install-systemd.sh
systemctl --user daemon-reload
systemctl --user enable --now hermes-pixel-office.service hermes-office-bridge.service
npm run build && systemctl --user restart hermes-pixel-office.service   # after changes
```

The script rewrites repository path, port, host and Hermes home in the [`deploy/`](deploy) templates; options are `--port`, `--host`, `--hermes-home`. A `.env` overrides unit defaults; keep them in sync. Logs: `journalctl --user -u hermes-office-bridge -f`.

</details>

## Connect your Hermes

The bridge discovers employees from your delegation config. Add the profiles you want:

```yaml
# ~/.hermes/config.yaml (excerpt)
delegation:
  backend: profile_routes
  backends:
    profile_routes:
      profiles:
        - name: research
          description: Research and source discovery.
        - name: analyst
          description: Complex reasoning and decision support.
        - name: technical
          description: Engineering, implementation, troubleshooting.
        - name: quality
          description: Independent verification, testing, quality review.
        - name: knowledge
          description: Memory retrieval and document knowledge.
```

Names are free-form: add, rename or remove entries and the roster follows on the next poll. Without a `profile_routes` list, the five profiles above are the fallback roster.

Each profile's model comes from its own config file, so use your own provider and model ids:

```yaml
# ~/.hermes/profiles/research/config.yaml
model:
  provider: your-provider
  default: your-model-name
```

Then set your Hermes home in `.env` (`HERMES_HOME=~/.hermes`, `OFFICE_URL=http://127.0.0.1:8802`). `HERMES_HOME` may be `~`-relative or absolute; inside a Hermes profile shell it points at `~/.hermes/profiles/<name>`, which the bridge normalizes back to the shared root. `OFFICE_BRIDGE_HERMES_HOME` overrides it.

**Boss chat state.** The boss stays at its desk while a task runs or a main-session conversation is in flight, derived from `state.db` turn state and the gateway when present. Set `MAIN_CHAT_PROFILE` to watch another profile; turns older than `MAIN_CHAT_MAX_AGE` are stale.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Mode, Hermes link, agents, tokens, rate, boss state |
| GET | `/api/hermes/state` | Full snapshot |
| GET | `/api/tasks` | Active, history, roster, totals |
| GET | `/api/task?id=<id>` | Task detail: prompt, context, transcript, files, cost |
| GET | `/api/download?task=<id>&path=<abs>` | Whitelisted attachment download |
| WS | `/ws` | Live snapshot and events |
| POST | `/api/hermes/delegate` | Bridge: start or assign a subagent |
| POST | `/api/hermes/hook` | Bridge: lifecycle events |
| POST | `/api/hermes/sync` | Bridge: roster, tasks, totals, rate |

`POST /api/hermes/*` endpoints are bridge-internal. `/api/download` serves only paths whitelisted for that task (404 otherwise). Payloads and hook names are in [HERMES_INTEGRATION.md](HERMES_INTEGRATION.md).

## Configuration

Copy [`.env.example`](.env.example) to `.env`. The Node server loads it, `scripts/start-all.sh` exports it, and the bridge reads it from the repository root without overriding values already set in your shell or systemd unit.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8802` | Dashboard, API and WebSocket port |
| `HOST` | `127.0.0.1` | Bind address; `0.0.0.0` exposes it on LAN/tailnet |
| `HERMES_HOME` | `~/.hermes` | Hermes root (`state.db`, `config.yaml`, logs) |
| `OFFICE_BRIDGE_HERMES_HOME` | — | Bridge override of `HERMES_HOME` |
| `OFFICE_URL` | `http://127.0.0.1:8802` | Office base URL for the bridge |
| `POLL_INTERVAL` | `1.5` | Poll period in seconds |
| `IDLE_LINGER` | `300` | Seconds a finished agent stays before roaming |
| `REHYDRATE_RECENT` | `3` | Replayed completions for an empty office (`0` off) |
| `REHYDRATE_MAX_AGE` | `21600` | Max age of replayed completions, seconds |
| `MAIN_CHAT_MAX_AGE` | `1800` | Older unfinished main-chat turns are stale |
| `MAIN_CHAT_PROFILE` | `default` | Profile watched for main chat |

## PWA and HTTPS

Production builds ship a web manifest and service worker, so the office installs as a standalone app. Browsers only allow service workers on `localhost` or an HTTPS origin. Keep `HOST=127.0.0.1` and put an HTTPS reverse proxy in front for other devices — for example Tailscale Serve (`tailscale serve --bg 8802`). The service worker caches the app shell and hashed assets only; `/api/*` and `/ws` are never cached. There is no authentication, so do not expose the port to the public internet.

## Troubleshooting

- **The office is empty.** Expected until a task runs. Check `hermesConnected` in `/api/health`, then run the bridge with `--verbose` and confirm `hermes_home`.
- **Roster shows `offline` employees.** The profile is listed in `config.yaml` but `~/.hermes/profiles/<name>/` is missing. Create it or remove the entry.
- **The header shows the fallback rate.** `open.er-api.com` was unreachable; it retries and falls back to `64.000918`.
- **Hermes will not leave his desk.** `mainChatActive` is set or a task is running; turns older than `MAIN_CHAT_MAX_AGE` are discarded.
- **Port 8802 is in use.** Find it with `ss -ltnp | grep 8802` and stop the stale process, or change `PORT` and `OFFICE_URL`.

## Design notes and limits

- **In-memory store.** Office state lives in the Node process and reseeds from `tasks.json` on restart.
- **Boss logic is turn-based.** The latest non-subagent, non-cron, non-oneshot main-session message decides: `user`/`tool`, or `assistant` with `finish_reason=tool_calls`, is in flight; `finish_reason=stop` clears it.
- **Extra concurrency.** The first running task of a profile drives its employee; extra tasks get a temporary `worker:<id>` agent, pruned after `IDLE_LINGER`.

---

**More detail:** [HERMES_INTEGRATION.md](HERMES_INTEGRATION.md) for delegate and hook payloads · [`deploy/hermes-pixel-office.service`](deploy/hermes-pixel-office.service) · [`deploy/hermes-office-bridge.service`](deploy/hermes-office-bridge.service) · [LICENSE](LICENSE) (MIT © 2026 NRVZ)
