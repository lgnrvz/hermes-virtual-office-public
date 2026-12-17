#!/usr/bin/env python3
"""Hermes -> Hermes Virtual Office bridge (standalone: reads Hermes data directly).

Reads Hermes state on this host itself — no external service or HTTP API other
than the virtual office itself:

  * ~/.hermes/config.yaml                       (delegation profile routes roster)
  * ~/.hermes/state.db                          (read-only: resumable_subagents,
                                                 sessions, session_model_usage, messages)
  * ~/.hermes/cache/delegation/live/<deleg_id>/  (manifest.json + task-N.log transcripts)

and translates real Hermes subagent task lifecycle into Hermes Virtual Office
("Hermes Pixel Office") events on http://127.0.0.1:8802. The app is live-only:
there is no mock/sandbox mode.

Translation
-----------
  new running task              -> POST /api/hermes/delegate   (boss + subagent spawn, walk to desk)
  new transcript tool events    -> POST /api/hermes/hook       {event: "tool_call", session_id}
  token totals changed          -> POST /api/hermes/hook       {event: "token_update", input_tokens, output_tokens}
  status completed              -> POST /api/hermes/hook       {event: "task_complete", task, tokens}
  status failed                 -> POST /api/hermes/hook       {event: "error", error_message, tokens}
  stopped / cancelled / expired -> POST /api/hermes/hook       {event: "subagent_stop"}
  idle agent lingering too long -> POST /api/hermes/hook       {event: "subagent_stop"} (frees the desk)

Every delegation profile in ~/.hermes/config.yaml is a permanent office employee
(`profile:<name>`): the first running task of a profile drives that employee's
desk and it returns to idle afterwards; extra concurrent tasks spawn a temporary
`worker:<subagent id>` agent. The boss orchestrator is permanent too.

Task telemetry (roster, active tasks, task history with prompt/transcript/files,
token + USD/PHP cost totals) is written atomically to a shared snapshot file
(~/.local/share/hermes-office-bridge/tasks.json) and pushed to the office via
POST /api/hermes/sync so the UI can list every subagent and open a full task
viewer without any other backend service.

Only the Python standard library is used. Cursor/dedupe state is persisted to
~/.local/share/hermes-office-bridge/state.json so restarts never replay old
tasks. If the office (or the Hermes DB) is unavailable the tick is skipped and
retried on the next poll; the bridge never crashes on I/O errors.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import signal
import socket
import sqlite3
import stat
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


def _load_dotenv() -> None:
    """Load KEY=VALUE lines from the repo-root .env without overriding the shell."""
    env_file = Path(__file__).resolve().parent.parent / ".env"
    try:
        lines = env_file.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


_load_dotenv()

# --------------------------------------------------------------------------- #
# Configuration
# --------------------------------------------------------------------------- #

def _resolve_hermes_home() -> Path:
    """Resolve the shared Hermes root (holds state.db and cache/delegation/live).

    Precedence: OFFICE_BRIDGE_HERMES_HOME, then HERMES_HOME, then ~/.hermes.
    Inside Hermes profile shells HERMES_HOME points at the profile dir
    (~/.hermes/profiles/<name>) while the shared state DB lives in ~/.hermes,
    so a profile path is normalized back to the Hermes root.
    """
    raw = (
        os.environ.get("OFFICE_BRIDGE_HERMES_HOME")
        or os.environ.get("HERMES_HOME")
        or "~/.hermes"
    )
    path = Path(os.path.expanduser(raw))
    if path.parent.name == "profiles":
        path = path.parent.parent
    return path


HERMES_HOME = _resolve_hermes_home()
OFFICE_URL = os.environ.get("OFFICE_URL", "http://127.0.0.1:8802").rstrip("/")
POLL_INTERVAL = float(os.environ.get("POLL_INTERVAL", "1.5"))
STATE_FILE = os.environ.get(
    "STATE_FILE", os.path.expanduser("~/.local/share/hermes-office-bridge/state.json")
)
DATA_DIR = Path(os.environ.get("BRIDGE_DATA_DIR", os.path.expanduser("~/.local/share/hermes-office-bridge")))
TASKS_FILE = Path(os.environ.get("TASKS_FILE", str(DATA_DIR / "tasks.json")))
HISTORY_FILE = Path(os.environ.get("HISTORY_FILE", str(DATA_DIR / "tasks-history.json")))
ORCHESTRATOR_ID = os.environ.get("ORCHESTRATOR_ID", "hermes-main")
ORCHESTRATOR_NAME = os.environ.get("ORCHESTRATOR_NAME", "Hermes")
ORCHESTRATOR_MODEL = os.environ.get("ORCHESTRATOR_MODEL", "hermes")
# Legacy recency window (kept for payload back-compat only). The boss's chat
# state is driven by the main-session turn state: active while the user's
# message is unanswered or Hermes is still running tools, inactive the moment
# Hermes' final reply (finish_reason='stop') is recorded. This value no longer
# keeps the boss at its desk.
MAIN_CHAT_WINDOW = float(os.environ.get("MAIN_CHAT_WINDOW", "150"))
# Safety cap for an unfinished main-chat turn: a crashed/abandoned turn must not
# pin the boss at its desk forever (seconds; env MAIN_CHAT_MAX_AGE).
MAIN_CHAT_MAX_AGE = float(os.environ.get("MAIN_CHAT_MAX_AGE", "1800"))
# Sessions that never count as "user chatting with Hermes": subagent task
# sessions, cron runs and one-shot startup sessions.
MAIN_CHAT_EXCLUDED_SOURCES = {"subagent", "cron", "oneshot"}
# System rows stored as role=user/assistant that are NOT a turn trigger:
# session metadata, hidden prompt scaffolding and background-process notices.
# NOTE: internal_notification is deliberately NOT ignored here: an async
# delegation completion starts a real main-agent turn, so it must keep the boss
# at its desk while Hermes processes/replies. It still is not a human message
# from the user (see MAIN_CHAT_TRIGGER_DISPLAY_KINDS / human_message).
MAIN_CHAT_IGNORED_DISPLAY_KINDS = (
    "session_meta",
    "hidden",
    "process_complete",
)
MAIN_CHAT_TRIGGER_DISPLAY_KINDS = ("internal_notification",)
# Profile the office watches for the main chat turn and the gateway live
# active-work scope. Served profiles other than this one (other served profiles)
# must not pin the boss at its desk.
MAIN_CHAT_PROFILE = os.environ.get("MAIN_CHAT_PROFILE", "default")
GATEWAY_CONTROL_TIMEOUT = float(os.environ.get("GATEWAY_CONTROL_TIMEOUT", "1.0"))
GATEWAY_STATE_MAX_AGE = float(os.environ.get("GATEWAY_STATE_MAX_AGE", "120"))
REHYDRATE_RECENT = int(os.environ.get("REHYDRATE_RECENT", "3"))
REHYDRATE_MAX_AGE = float(os.environ.get("REHYDRATE_MAX_AGE", "21600"))
IDLE_LINGER = float(os.environ.get("IDLE_LINGER", "300"))
MAX_TASK_CHARS = int(os.environ.get("MAX_TASK_CHARS", "180"))
MAX_TOOLS_PER_TICK = int(os.environ.get("MAX_TOOLS_PER_TICK", "5"))
HTTP_TIMEOUT = float(os.environ.get("HTTP_TIMEOUT", "3.0"))
LOG_TAIL_BYTES = int(os.environ.get("LOG_TAIL_BYTES", "262144"))
DB_ROW_LIMIT = int(os.environ.get("DB_ROW_LIMIT", "200"))
SYNC_MIN_INTERVAL = float(os.environ.get("SYNC_MIN_INTERVAL", "1.0"))
SYNC_HEARTBEAT = float(os.environ.get("SYNC_HEARTBEAT", "15.0"))
TASKS_WRITE_MIN_INTERVAL = float(os.environ.get("TASKS_WRITE_MIN_INTERVAL", "2.0"))
HISTORY_MAX_AGE = float(os.environ.get("HISTORY_MAX_AGE", str(30 * 86400)))
MAX_EVENTS_PER_TASK = int(os.environ.get("MAX_EVENTS_PER_TASK", "600"))
EVENT_TEXT_CAP = int(os.environ.get("EVENT_TEXT_CAP", "3000"))
MAX_FILES_PER_TASK = 30

VERBOSE = False

# Fallback roster descriptions, used only when ~/.hermes/config.yaml has no
# delegation.backends.profile_routes.profiles list.
FALLBACK_PROFILE_ROUTES = [
    ("research", "Research, source discovery, and information extraction."),
    ("analyst", "Problem analysis, complex reasoning, and decision support."),
    ("technical", "Engineering, implementation, and troubleshooting."),
    ("quality", "Independent verification, testing, and quality review."),
    ("knowledge", "Memory retrieval, knowledge organization, and document knowledge."),
]

TERMINAL_STATES = ("completed", "failed", "expired", "stopped", "cancelled")
EVENT_RE = re.compile(r"^(\d{2}:\d{2}:\d{2})\s+(\S+)\s*\|\s?(.*)$")
TOOL_RE = re.compile(r"^(?:->\s*)?([A-Za-z_][\w.\-]*)\((.*)$", re.S)
SUBAGENT_ID_RE = re.compile(r"^sa-(\d+)-")

RUNNING_STATUSES = {"running"}
COMPLETED_STATUSES = {"completed"}
FAILED_STATUSES = {"failed"}
STOPPED_STATUSES = {"stopped", "cancelled", "canceled", "expired"}

# Live USD -> PHP rate for cost display (cached; falls back to last known/constant).
USD_PHP_URL = "https://open.er-api.com/v6/latest/USD"
USD_PHP_FALLBACK = 64.000918
USD_PHP_TTL = 6 * 3600
USD_PHP_RETRY = 300
_usd_php_state = {
    "rate": USD_PHP_FALLBACK,
    "currency": "PHP",
    "source": "fallback",
    "updated": "",
    "fetched_at": 0.0,
    "attempt_at": 0.0,
}


def get_usd_php() -> dict:
    """Return {rate, currency, source, updated, stale, fetched_at}. Refreshes every 6h."""
    now = time.time()
    st = dict(_usd_php_state)
    fresh = st["fetched_at"] > 0 and (now - st["fetched_at"]) < USD_PHP_TTL
    if not fresh and (now - st["attempt_at"]) >= USD_PHP_RETRY:
        try:
            req = urllib.request.Request(USD_PHP_URL, headers={"User-Agent": "hermes-office-bridge/1.0"})
            with urllib.request.urlopen(req, timeout=6) as r:
                data = json.loads(r.read().decode("utf-8", "replace"))
            rate = float(data["rates"]["PHP"])
            if rate > 0:
                _usd_php_state.update(
                    {
                        "rate": rate,
                        "currency": "PHP",
                        "source": USD_PHP_URL,
                        "updated": data.get("time_last_update_utc") or "",
                        "fetched_at": now,
                        "attempt_at": now,
                    }
                )
        except Exception:
            _usd_php_state["attempt_at"] = now
    out = dict(_usd_php_state)
    out["stale"] = not (out["fetched_at"] > 0 and (now - out["fetched_at"]) < USD_PHP_TTL)
    return out


def now_ts() -> float:
    return time.time()


def log(message: str, verbose_only: bool = False) -> None:
    if verbose_only and not VERBOSE:
        return
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{stamp}] {message}", flush=True)


def clip(text: str, limit: int = MAX_TASK_CHARS) -> str:
    text = " ".join((text or "").split())
    if len(text) <= limit:
        return text
    return text[: limit - 1].rstrip() + "…"


def public_task(task: dict) -> dict:
    return {k: v for k, v in task.items() if not k.startswith("_")}


def _task_stamp(task: dict) -> float:
    vals = []
    for k in ("ended_at", "started_at"):
        v = task.get(k)
        if isinstance(v, (int, float)) and v > 0:
            vals.append(float(v))
    return max(vals) if vals else 0.0


# --------------------------------------------------------------------------- #
# Hermes config: delegation profile routes (the subagent roster)
# --------------------------------------------------------------------------- #
def parse_profile_routes(path: Path) -> list[dict]:
    """Read delegation.backends.profile_routes.profiles from config.yaml.

    Minimal indentation parser so PyYAML is not required.
    """
    try:
        lines = path.read_text(errors="replace").splitlines()
    except OSError:
        return []

    def indent(ln: str) -> int:
        return len(ln) - len(ln.lstrip(" "))

    start = None
    for i, ln in enumerate(lines):
        if indent(ln) == 0 and ln.strip() == "delegation:":
            start = i
            break
    if start is None:
        return []
    end = len(lines)
    for j in range(start + 1, len(lines)):
        ln = lines[j]
        if ln.strip() and not ln.lstrip().startswith("#") and indent(ln) == 0:
            end = j
            break

    pr = None
    for j in range(start + 1, end):
        if lines[j].strip().startswith("profile_routes:"):
            pr = j
            break
    if pr is None:
        return []
    pr_ind = indent(lines[pr])

    prof = None
    for j in range(pr + 1, end):
        ln = lines[j]
        if not ln.strip() or ln.lstrip().startswith("#"):
            continue
        if indent(ln) <= pr_ind:
            break
        if ln.strip().startswith("profiles:"):
            prof = j
            break
    if prof is None:
        return []
    prof_ind = indent(lines[prof])

    routes: list[dict] = []
    cur = None
    j = prof + 1
    while j < end:
        ln = lines[j]
        j += 1
        if not ln.strip() or ln.lstrip().startswith("#"):
            continue
        ind = indent(ln)
        if ind <= prof_ind:
            break
        s = ln.strip()
        if s.startswith("- "):
            if cur:
                routes.append(cur)
            cur = {"name": "", "description": ""}
            s = s[2:].strip()
        if cur is None:
            continue
        m = re.match(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$", s)
        if not m:
            continue
        key, val = m.group(1), m.group(2).strip()
        if val in (">", ">-", "|", "|-", ">+", "|+"):
            block = []
            while j < end:
                nxt = lines[j]
                if not nxt.strip():
                    j += 1
                    continue
                if indent(nxt) <= ind:
                    break
                block.append(nxt.strip())
                j += 1
            val = " ".join(block) if val.startswith(">") else "\n".join(block)
        if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
            val = val[1:-1]
        if key in ("name", "description"):
            cur[key] = val
    if cur:
        routes.append(cur)

    out: list[dict] = []
    seen = set()
    for r in routes:
        name = (r.get("name") or "").strip()
        if not name or name in seen:
            continue
        seen.add(name)
        out.append({"name": name, "description": (r.get("description") or "").strip()})
    return out


# --------------------------------------------------------------------------- #
# Text rendering helpers for transcript events (portable, stdlib only)
# --------------------------------------------------------------------------- #
def _json_to_plain(obj):
    """Turn decoded JSON into readable plain text (no braces/quotes/keys noise)."""
    if obj is None:
        return ""
    if isinstance(obj, bool):
        return "true" if obj else "false"
    if isinstance(obj, (int, float)):
        return str(obj)
    if isinstance(obj, str):
        s = obj.strip()
        if s[:1] in "[{" and s[-1:] in "]}":
            try:
                return _json_to_plain(json.loads(s))
            except Exception:
                pass
        return obj.strip()
    if isinstance(obj, list):
        out = []
        for item in obj:
            p = _json_to_plain(item)
            if not p:
                continue
            out.append("- " + p.replace("\n", "\n  "))
        return "\n".join(out)
    if isinstance(obj, dict):
        if len(obj) == 1:
            k0, v0 = next(iter(obj.items()))
            if k0 in ("summary", "result", "answer", "text", "message", "output", "content", "diff") and isinstance(v0, str):
                return _json_to_plain(v0)
        lines = []
        for k, v in obj.items():
            if v is None:
                continue
            if k == "success" and v is True:
                continue
            if k == "exit_code" and v == 0:
                continue
            if k == "error" and not v:
                continue
            p = _json_to_plain(v)
            if not p:
                continue
            lines.append(f"{k}:\n{p}" if "\n" in p else f"{k}: {p}")
        return "\n".join(lines)
    return str(obj)


def _strip_trunc_marker(s: str) -> str:
    return re.sub(r"\s*…\(\+\d+ chars\)\s*$", "", (s or "").strip()).rstrip()


def _loose_json_to_plain(s: str) -> str:
    """Best-effort plain text from valid OR log-truncated JSON."""
    s = _strip_trunc_marker(s)
    if not s:
        return ""
    if s[:1] not in "[{":
        return s
    try:
        return _json_to_plain(json.loads(s))
    except Exception:
        pass
    for suffix in ('"}', '"]}', '"]', '"}', ']}', '"}]}'):
        try:
            return _json_to_plain(json.loads(s + suffix))
        except Exception:
            continue
    keys = list(re.finditer(r'"([A-Za-z0-9_\- ]{1,60})"\s*:\s*', s))
    pairs = []
    for i, m in enumerate(keys):
        vs = m.end()
        ve = keys[i + 1].start() if i + 1 < len(keys) else len(s)
        rv = s[vs:ve].strip().rstrip(",").strip()
        if rv.startswith('"'):
            raw = rv if (rv.endswith('"') and not rv.endswith('\\"')) else rv + '"'
            try:
                v = json.loads(raw)
            except Exception:
                v = rv.strip('"').replace("\\n", "\n").replace('\\"', '"')
        else:
            v = rv.rstrip("}").strip().strip('"')
        if v:
            pairs.append((m.group(1), v))
    if not pairs:
        return s.strip('{}[] "')
    out = []
    for k, v in pairs:
        out.append(f"{k}:\n{v}" if "\n" in v else f"{k}: {v}")
    return "\n".join(out)


def _json_to_plain_best(s: str) -> str:
    s = _strip_trunc_marker(s)
    if s[:1] in "[{":
        return _loose_json_to_plain(s)
    return _json_to_plain(s)


def humanize_event(kind: str, text: str) -> str:
    """Render one transcript event as plain text, unwrapping JSON payloads."""
    if kind == "header":
        return text
    raw = text
    if kind == "user" and raw.startswith("kickoff:"):
        return raw.split(" | context:", 1)[0]
    if kind == "final":
        s = raw.strip()
        if s.startswith("end status="):
            return ""
        m = re.match(r"^status=\S+\s+duration=[\d.]+s\s+summary:\s*(.*)$", s, re.S)
        if m:
            return _json_to_plain_best(m.group(1)).strip()
        return _json_to_plain_best(s) if s[:1] in "[{" else s
    if kind in ("assistant", "think"):
        s = raw.strip()
        if s[:1] in "[{":
            return _loose_json_to_plain(s)
        return raw
    if kind == "tool":
        s = raw.strip()
        m = re.match(r"^->\s*(\w+)\((.*)\)$", s, re.S)
        if m:
            name, args = m.group(1), m.group(2)
            if args[:1] in "[{":
                try:
                    return f"{name}:\n{_json_to_plain(json.loads(args))}"
                except Exception:
                    pass
            return f"{name}({args})"
        return raw
    if kind == "result":
        s = raw.strip()
        m = re.match(r"^(.*?):\s*([\[{].*)$", s, re.S)
        prefix, js = (m.group(1), m.group(2)) if m else (s, None)
        if js:
            try:
                obj = json.loads(js)
            except Exception:
                obj = None
            if isinstance(obj, dict):
                if isinstance(obj.get("output"), str):
                    body = obj["output"].rstrip()
                    ec = obj.get("exit_code")
                    err = obj.get("error")
                    if ec not in (0, None):
                        body += f"\n(exit_code {ec})"
                    if err:
                        body += f"\n(error: {err})"
                    return (prefix + "\n" + body).strip() if prefix else body
                if isinstance(obj.get("content"), str):
                    return obj["content"].rstrip()
                if obj.get("success") is True and isinstance(obj.get("diff"), str):
                    return obj["diff"].rstrip()
                plain = _json_to_plain(obj)
                return (prefix + "\n" + plain).strip() if prefix else plain
            if isinstance(obj, list):
                return _json_to_plain(obj)
        if js and js.strip()[:1] in "[{":
            loose = _loose_json_to_plain(js)
            return f"{prefix}\n{loose}".strip() if prefix else loose
        return raw
    s = raw.strip()
    if s[:1] in "[{":
        try:
            return _json_to_plain(json.loads(s))
        except Exception:
            pass
    return raw


def _parse_raw_events(lines: list[str]) -> list[dict]:
    events: list[dict] = []
    for raw in lines:
        line = raw.rstrip("\n")
        m = EVENT_RE.match(line)
        if m:
            events.append({"time": m.group(1), "kind": m.group(2), "text": m.group(3)})
        elif events:
            events[-1]["text"] += "\n" + line
        elif line.strip():
            events.append({"time": "", "kind": "header", "text": line})
    return events


def _humanize_events(events: list[dict], cap: int = EVENT_TEXT_CAP) -> list[dict]:
    out: list[dict] = []
    for e in events:
        txt = humanize_event(e["kind"], e["text"]).strip()
        if not txt:
            continue
        if len(txt) > cap:
            txt = txt[:cap] + "\n… (truncated)"
        out.append({"time": e["time"], "kind": e["kind"], "text": txt})
    return out


# --------------------------------------------------------------------------- #
# Hermes data source (direct DB + live transcript logs, read-only)
# --------------------------------------------------------------------------- #
# The Files section shows ONLY files explicitly downloaded for the user:
# regular files at the top level of ~/Downloads whose mtime falls inside the
# task window. Repo edits, READMEs, scratch screenshots, HTML dumps,
# log-referenced paths and delegation live-dir files are intentionally NOT
# discovered, so a code-only task has an empty Files list.
TASK_DOWNLOAD_EXT_RE = re.compile(
    r"\.(?:pdf|epub|mobi|azw3?|csv|xlsx?|docx?|pptx?|odt|ods|odp|rtf|"
    r"zip|tar\.gz|tgz|7z|rar|apk|deb|rpm|iso|img|"
    r"png|jpe?g|gif|webp|svg|txt|json|md|"
    r"mp3|mp4|wav|mkv|otf|ttf)$",
    re.IGNORECASE,
)
TASK_FILES_WINDOW_SLACK = 120
TASK_FILES_PER_VOLATILE_DIR = 20


class HermesDataSource:
    def __init__(self, hermes_home: Path):
        self.home = Path(hermes_home)
        self.state_db = self.home / "state.db"
        self.live_dir = self.home / "cache" / "delegation" / "live"
        self.profiles_dir = self.home / "profiles"
        self.config_file = self.home / "config.yaml"
        self.gateway_state_file = self.home / "gateway_state.json"
        self.gateway_socket = self.home / "gateway.sock"
        self.gateway_socket_pointer = self.home / "gateway.sock.path"
        self._model_cache: dict[str, str] = {}
        self._routes_cache: tuple = (None, [])

    # ---- sqlite -----------------------------------------------------------
    def _db(self) -> sqlite3.Connection:
        con = sqlite3.connect(f"file:{self.state_db}?mode=ro", uri=True, timeout=3.0)
        con.row_factory = sqlite3.Row
        return con

    # ---- roster ------------------------------------------------------------
    def profile_routes(self) -> list[dict]:
        try:
            mtime = self.config_file.stat().st_mtime
        except OSError:
            mtime = None
        cached_mtime, cached_routes = self._routes_cache
        if mtime is not None and cached_mtime == mtime:
            return list(cached_routes)
        routes = parse_profile_routes(self.config_file)
        if not routes:
            routes = [{"name": n, "description": d} for n, d in FALLBACK_PROFILE_ROUTES]
        self._routes_cache = (mtime, routes)
        return list(routes)

    def route_names(self) -> list[str]:
        return [r["name"] for r in self.profile_routes()]

    def route_descriptions(self) -> dict[str, str]:
        return {r["name"]: r["description"] for r in self.profile_routes()}

    def profile_exists(self, name: str) -> bool:
        try:
            return (self.profiles_dir / name).is_dir()
        except OSError:
            return False

    # ---- main chat activity (user <-> Hermes) -----------------------------
    def _gateway_socket_path(self) -> Path:
        """Resolve the gateway control socket (same contract as gateway.control_socket)."""
        try:
            if self.gateway_socket.exists():
                return self.gateway_socket
        except OSError:
            pass
        try:
            pointer = self.gateway_socket_pointer.read_text(encoding="utf-8").strip()
            if pointer:
                return Path(pointer)
        except OSError:
            pass
        return self.gateway_socket

    def _gateway_control_active_work(self, profile: str) -> dict | None:
        """Ask the live gateway control socket for ``active-work`` scoped to *profile*.

        This is the gateway's own liveness answer (one JSON line per connection):
        per-profile ``chat``/``managed``/``session`` units are exactly the main
        agent's in-flight turns. Background async delegations are deliberately
        not counted here by the gateway, and other served profiles have their own scope.
        Returns None when the socket is absent/unreachable/malformed so the
        caller can fall back to gateway_state.json.
        """
        path = self._gateway_socket_path()
        request = (
            json.dumps(
                {
                    "verb": "active-work",
                    "id": 1,
                    "protocol": 1,
                    "params": {"profile": profile},
                }
            ).encode("utf-8")
            + b"\n"
        )
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
                sock.settimeout(max(0.1, GATEWAY_CONTROL_TIMEOUT))
                sock.connect(str(path))
                sock.sendall(request)
                chunks: list[bytes] = []
                total = 0
                while b"\n" not in b"".join(chunks):
                    chunk = sock.recv(65536)
                    if not chunk:
                        break
                    chunks.append(chunk)
                    total += len(chunk)
                    if total > 512 * 1024:
                        return None
        except (OSError, ValueError):
            return None
        raw = b"".join(chunks).partition(b"\n")[0]
        try:
            response = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return None
        if not isinstance(response, dict) or response.get("ok") is not True:
            return None
        result = response.get("result")
        return result if isinstance(result, dict) else None

    def _read_gateway_state(self) -> dict:
        try:
            raw = self.gateway_state_file.read_text(encoding="utf-8")
            parsed = json.loads(raw)
        except (OSError, ValueError):
            return {}
        return parsed if isinstance(parsed, dict) else {}

    def gateway_activity(self, now: float) -> dict:
        """Live gateway signal for the main/default profile agent's active turns.

        Prefers the gateway control socket ``active-work`` verb scoped to
        MAIN_CHAT_PROFILE (identifies main-profile chat/managed/session turns and
        ignores background delegations and other served profiles). Falls back to
        gateway_state.json's aggregate ``active_agents`` (running/degraded and
        fresh) when the socket cannot be reached, e.g. older gateways.
        """
        info = {
            "source": "none",
            "profile": MAIN_CHAT_PROFILE,
            "reachable": False,
            "main_active": False,
            "active_agents": 0,
            "turn_units": [],
            "gateway_active": False,
            "gateway_state": None,
            "gateway_updated_at": None,
            "gateway_age": None,
            "fresh": False,
        }
        state = self._read_gateway_state()
        if state:
            gw_state = str(state.get("gateway_state") or "").strip().lower() or None
            total_agents = state.get("active_agents")
            try:
                total_agents = max(0, int(total_agents or 0))
            except (TypeError, ValueError):
                total_agents = 0
            updated_raw = state.get("updated_at")
            age = None
            if isinstance(updated_raw, str) and updated_raw:
                try:
                    ts = datetime.fromisoformat(updated_raw.replace("Z", "+00:00"))
                    if ts.tzinfo is None:
                        ts = ts.replace(tzinfo=timezone.utc)
                    age = now - ts.timestamp()
                except ValueError:
                    age = None
            fresh = age is not None and -30.0 <= age <= GATEWAY_STATE_MAX_AGE
            running = gw_state in ("running", "degraded", "draining")
            info.update(
                {
                    "gateway_state": gw_state,
                    "gateway_updated_at": updated_raw if isinstance(updated_raw, str) else None,
                    "gateway_age": round(age, 3) if age is not None else None,
                    "fresh": fresh,
                    "gateway_active": bool(running and fresh and total_agents > 0),
                    "active_agents": total_agents,
                }
            )

        live = self._gateway_control_active_work(MAIN_CHAT_PROFILE)
        if isinstance(live, dict) and isinstance(live.get("active_work"), list):
            units = [u for u in live["active_work"] if isinstance(u, dict)]
            turn_kinds = ("chat", "managed", "session")
            turn_units = [u for u in units if str(u.get("kind") or "") in turn_kinds]
            try:
                scoped_agents = max(0, int(live.get("active_agents") or 0))
            except (TypeError, ValueError):
                scoped_agents = len(units)
            # A gateway that answers without naming units still reports a count.
            main_active = bool(turn_units) or (not units and scoped_agents > 0)
            info.update(
                {
                    "source": "control_socket",
                    "reachable": True,
                    "main_active": main_active,
                    "active_agents": scoped_agents,
                    "turn_units": [
                        {
                            "kind": u.get("kind"),
                            "route": u.get("route"),
                            "session": u.get("session"),
                            "elapsed_s": u.get("elapsed_s"),
                            "waiting_for_user": bool(u.get("waiting_for_user")),
                        }
                        for u in turn_units
                    ],
                }
            )
            return info

        # Socket unavailable: gateway_state.json is aggregate across profiles and
        # includes non-chat work. Accept it only while the file is live/fresh.
        info["main_active"] = bool(info["gateway_active"])
        info["source"] = "gateway_state" if state else "none"
        return info

    def main_chat_activity(self, now: float) -> dict:
        """Turn state of the main (non-subagent) chat: user <-> Hermes.

        Combines two independent main-agent signals:

        (a) Durable DB turn state — the latest main-profile message (subagent
            profile sessions such as research/analyst/technical/quality/
            knowledge, cron, oneshot excluded). System rows hidden/session_meta/
            process_complete are ignored, but internal_notification is NOT: an
            async delegation completion starts a real main-agent turn. Mapping:
              role='user' (human)                     -> active waiting_reply
              role='user' display=internal_notification -> active working
              role='tool'                             -> active working
              role='assistant' finish='tool_calls'    -> active working
              role='assistant' finish='stop'          -> inactive replied
              anything else (interrupted / meta)      -> inactive idle
            An unfinished turn older than MAIN_CHAT_MAX_AGE is stale/inactive.

        (b) Gateway live activity for MAIN_CHAT_PROFILE (default): the gateway
            control socket's scoped active-work answer (chat/managed/session
            units; background delegations and other profiles excluded), falling
            back to a fresh gateway_state.json while running/degraded.

        active = db_active or gateway_turn_active; only when the gateway is idle
        AND the latest relevant row is a final stop does the boss leave its desk.
        """
        info = {
            "active": False,
            "db_active": False,
            "gateway_turn_active": False,
            "active_source": "none",
            "last_at": None,
            "age": None,
            "window": MAIN_CHAT_WINDOW,
            "max_age": MAIN_CHAT_MAX_AGE,
            "session_id": None,
            "source": "",
            "role": None,
            "finish_reason": None,
            "display_kind": None,
            "turn_state": "idle",
            "db_turn_state": "idle",
            "turn_trigger": None,
            "human_message": False,
            "gateway": {},
        }
        excluded_sources = tuple(MAIN_CHAT_EXCLUDED_SOURCES)
        route_names = tuple(self.route_names())
        ignored_kinds = tuple(MAIN_CHAT_IGNORED_DISPLAY_KINDS)
        src_q = ",".join("?" for _ in excluded_sources)
        kind_q = ",".join("?" for _ in ignored_kinds)
        prof_q = ",".join("?" for _ in route_names)
        prof_clause = f"and coalesce(s.profile_name,'') not in ({prof_q}) " if route_names else ""
        sql = (
            "select m.timestamp, m.session_id, m.role, m.finish_reason, m.display_kind, s.source "
            "from sessions s "
            "join messages m on m.session_id = s.id "
            "where s.source not in (" + src_q + ") "
            + prof_clause +
            "and m.id = ("
            "  select m2.id from messages m2 "
            "  where m2.session_id = s.id "
            "    and m2.role in ('user','assistant','tool') "
            f"    and coalesce(m2.display_kind,'') not in ({kind_q}) "
            "  order by m2.timestamp desc, m2.id desc limit 1"
            ") "
            "order by m.timestamp desc, m.id desc limit 1"
        )
        params: list = list(excluded_sources) + list(route_names) + list(ignored_kinds)
        row = None
        try:
            con = self._db()
            try:
                row = con.execute(sql, tuple(params)).fetchone()
            finally:
                con.close()
        except sqlite3.Error:
            row = None

        last_at = None
        age = None
        role = ""
        finish_reason = ""
        display_kind = ""
        db_active = False
        db_turn_state = "idle"
        trigger = None
        human_message = False

        if row and row["timestamp"] is not None:
            last_at = float(row["timestamp"])
            age = now - last_at
            role = (row["role"] or "").strip().lower()
            finish_reason = (row["finish_reason"] or "").strip().lower()
            display_kind = (row["display_kind"] or "").strip().lower()
            internal = display_kind in MAIN_CHAT_TRIGGER_DISPLAY_KINDS
            human_message = role == "user" and not internal

            if role == "user" and internal:
                db_active, db_turn_state, trigger = True, "working", "internal_notification"
            elif role == "user":
                db_active, db_turn_state, trigger = True, "waiting_reply", "user"
            elif role == "tool":
                db_active, db_turn_state, trigger = True, "working", "tool"
            elif role == "assistant" and finish_reason == "tool_calls":
                db_active, db_turn_state, trigger = True, "working", "tool_calls"
            elif role == "assistant" and finish_reason == "stop":
                db_active, db_turn_state, trigger = False, "replied", "assistant_stop"
            else:
                db_active, db_turn_state, trigger = False, "idle", None

            # Stuck-state safety cap: only an in-flight DB turn can age out; a
            # delivered final reply is already inactive. Tolerate slight skew.
            if db_active and (age > MAIN_CHAT_MAX_AGE or age < -30.0):
                db_active, db_turn_state = False, "stale"

        try:
            gateway = self.gateway_activity(now)
        except Exception:
            gateway = {
                "source": "none",
                "profile": MAIN_CHAT_PROFILE,
                "reachable": False,
                "main_active": False,
                "active_agents": 0,
                "turn_units": [],
                "gateway_active": False,
                "gateway_state": None,
                "gateway_updated_at": None,
                "gateway_age": None,
                "fresh": False,
            }
        gateway_active = bool(gateway.get("main_active"))
        active = db_active or gateway_active
        if db_active and gateway_active:
            active_source = "db+gateway"
        elif db_active:
            active_source = "db"
        elif gateway_active:
            active_source = "gateway"
        else:
            active_source = "none"

        if db_active:
            turn_state = db_turn_state
        elif gateway_active:
            turn_state = "working"
        else:
            turn_state = db_turn_state

        info.update(
            {
                "last_at": last_at,
                "age": round(age, 3) if age is not None else None,
                "session_id": row["session_id"] if row else None,
                "source": (row["source"] or "") if row else "",
                "role": role or None,
                "finish_reason": finish_reason or None,
                "display_kind": display_kind or None,
                "turn_state": turn_state,
                "db_turn_state": db_turn_state,
                "db_active": db_active,
                "gateway_turn_active": gateway_active,
                "active_source": active_source,
                "turn_trigger": trigger,
                "human_message": human_message,
                "gateway": gateway,
                "active": active,
            }
        )
        return info

    # ---- delegation manifests / transcript logs ---------------------------
    def _manifest_entries(self) -> list[dict]:
        entries: list[dict] = []
        if not self.live_dir.is_dir():
            return entries
        for d in sorted(self.live_dir.iterdir()):
            mf = d / "manifest.json"
            if not mf.is_file():
                continue
            try:
                m = json.loads(mf.read_text())
            except Exception:
                continue
            try:
                started = time.mktime(time.strptime(m.get("started", ""), "%Y-%m-%d %H:%M:%S"))
            except Exception:
                started = 0.0
            delegation_id = (m.get("delegation_id") or d.name or "").strip()
            for t in m.get("tasks") or []:
                if not isinstance(t, dict):
                    continue
                entries.append(
                    {
                        "goal": (t.get("goal") or "").strip(),
                        "log": t.get("log") or str(d / f"task-{t.get('index', 0)}.log"),
                        "delegation_id": delegation_id,
                        "task_index": t.get("index", 0),
                        "started": started,
                        "manifest_model": t.get("model") or m.get("model"),
                    }
                )
        return entries

    @staticmethod
    def _match_manifest_task(entries, delegation_id, goal, start_epoch, task_index=None):
        """Same matcher as the Sub-Agent Monitor: delegation_id, then goal, then nearest start / index."""
        if not entries:
            return None
        goal_key = (goal or "").strip()
        delegation_key = (delegation_id or "").strip()
        candidates: list[dict] = []
        if delegation_key:
            candidates = [e for e in entries if e["delegation_id"] == delegation_key]
            if candidates and goal_key:
                goal_matches = [e for e in candidates if e["goal"] == goal_key]
                if goal_matches:
                    candidates = goal_matches
        if not candidates:
            if not goal_key:
                return None
            candidates = [e for e in entries if e["goal"] == goal_key]
        if not candidates:
            return None
        if len(candidates) == 1:
            return candidates[0]

        def rank(e):
            idx = e.get("task_index")
            idx_num = idx if isinstance(idx, int) else 999
            idx_miss = 1 if (task_index is not None and idx != task_index) else 0
            return (abs(e.get("started", 0) - (start_epoch or 0)), idx_miss, idx_num)

        return min(candidates, key=rank)

    def _read_log_tail(self, log_path: str) -> list[str]:
        try:
            with open(log_path, "rb") as fh:
                fh.seek(0, os.SEEK_END)
                size = fh.tell()
                fh.seek(max(0, size - LOG_TAIL_BYTES))
                chunk = fh.read().decode("utf-8", "replace")
        except OSError:
            return []
        lines = chunk.splitlines()
        if size > LOG_TAIL_BYTES and lines:
            lines = lines[1:]  # drop the (possibly partial) first line
        return lines

    def _tail_events(self, log_path: str, tail_bytes: int = 24000) -> list[dict]:
        try:
            with open(log_path, "rb") as fh:
                fh.seek(0, os.SEEK_END)
                size = fh.tell()
                fh.seek(max(0, size - tail_bytes))
                chunk = fh.read().decode("utf-8", "replace")
        except OSError:
            return []
        return _humanize_events(_parse_raw_events(chunk.splitlines()))

    def parse_events_from_log(self, log_path: str, max_lines: int = 2000) -> dict | None:
        try:
            with open(log_path, "r", errors="replace") as f:
                lines = f.readlines()
        except OSError:
            return None
        total = len(lines)
        if total > max_lines:
            lines = lines[:12] + ["… truncated …\n"] + lines[-(max_lines - 13):]
        raw = _parse_raw_events(lines)
        return {"events": _humanize_events(raw), "lines": total}

    def _result_from_log(self, log_path: str) -> str:
        events = self._tail_events(log_path)
        for ev in reversed(events):
            if ev["kind"] in ("final", "assistant"):
                txt = ev["text"].strip()
                if txt:
                    return txt[:600]
        return ""

    def _last_activity_from_log(self, log_path: str):
        events = self._tail_events(log_path)
        if not events:
            return None
        ev = events[-1]
        return {"time": ev["time"], "kind": ev["kind"], "text": ev["text"][:300]}

    def tool_events(self, task: dict) -> list[dict]:
        """Tool-call events for a task: live transcript log, else session messages."""
        log_path = task.get("_log_path")
        if log_path:
            events = _parse_raw_events(self._read_log_tail(log_path))
            return [e for e in events if e["kind"] == "tool"]
        session_id = task.get("session_id")
        if not session_id:
            return []
        out: list[dict] = []
        try:
            con = self._db()
            try:
                rows = con.execute(
                    "select tool_name, timestamp from messages "
                    "where session_id=? and tool_name is not null and tool_name != '' "
                    "order by timestamp, id limit 400",
                    (session_id,),
                ).fetchall()
            finally:
                con.close()
            for r in rows:
                stamp = r["timestamp"]
                t = time.strftime("%H:%M:%S", time.localtime(stamp)) if stamp else ""
                out.append({"time": t, "kind": "tool", "text": f"{r['tool_name']}()"})
        except sqlite3.Error:
            return []
        return out

    # ---- prompt / messages -------------------------------------------------
    def load_prompt(self, session_id: str, goal: str = "", context: str = "") -> str:
        """The exact prompt handed to the subagent = first user message of its session."""
        if session_id:
            try:
                con = self._db()
                try:
                    row = con.execute(
                        "select content from messages where session_id=? and role='user' "
                        "order by timestamp, id limit 1",
                        (session_id,),
                    ).fetchone()
                finally:
                    con.close()
                if row and row["content"]:
                    return row["content"]
            except sqlite3.Error:
                pass
        if context:
            return f"CONTEXT:\n{context}\n\nTASK:\n{goal}"
        return goal

    def load_messages(self, session_id: str, limit: int = 400) -> list[dict]:
        if not session_id:
            return []
        try:
            con = self._db()
        except sqlite3.Error:
            return []
        try:
            rows = con.execute(
                "select role, content, tool_name, timestamp from messages "
                "where session_id=? order by timestamp, id limit ?",
                (session_id, limit),
            ).fetchall()
        except sqlite3.Error:
            rows = []
        finally:
            con.close()
        out = []
        for r in rows:
            content = r["content"] or ""
            if len(content) > 6000:
                content = content[:6000] + "\n…"
            kind = r["role"] or "message"
            if r["tool_name"]:
                kind = f"tool:{r['tool_name']}"
            out.append(
                {
                    "time": time.strftime("%H:%M:%S", time.localtime(r["timestamp"])) if r["timestamp"] else "",
                    "kind": kind,
                    "text": content,
                }
            )
        return out

    # ---- profiles ---------------------------------------------------------
    def profile_model(self, name: str) -> str:
        if name in self._model_cache:
            return self._model_cache[name]
        model = ""
        try:
            lines = (self.profiles_dir / name / "config.yaml").read_text(errors="replace").splitlines()
            in_model = False
            for ln in lines[:15]:
                if ln.startswith("model:"):
                    in_model = True
                    continue
                if in_model:
                    m = re.match(r"\s+default:\s*(\S+)", ln)
                    if m:
                        model = m.group(1).strip("'\"")
                        break
                    if ln and not ln[0].isspace():
                        break
        except OSError:
            pass
        self._model_cache[name] = model
        return model

    # ---- usage ------------------------------------------------------------
    @staticmethod
    def _load_usage(con: sqlite3.Connection, session_ids: list[str]) -> dict:
        usage: dict = {}
        if not session_ids:
            return usage
        qmarks = ",".join("?" for _ in session_ids)
        try:
            rows = con.execute(
                f"select session_id, sum(api_call_count) api_calls, sum(input_tokens) input_tok, "
                f"sum(output_tokens) output_tok, sum(cache_read_tokens) cache_read, "
                f"sum(cache_write_tokens) cache_write, sum(reasoning_tokens) reasoning "
                f"from session_model_usage where session_id in ({qmarks}) group by session_id",
                tuple(session_ids),
            ).fetchall()
            for r in rows:
                usage[r["session_id"]] = dict(r)
        except sqlite3.Error:
            pass
        return usage

    # ---- task files (discovery + whitelist for /api/download) --------------
    @staticmethod
    def _task_time_window(task: dict, now: float):
        def _num(v):
            try:
                v = float(v)
            except (TypeError, ValueError):
                return None
            return v if v > 0 else None

        start = _num(task.get("started_at"))
        end = _num(task.get("ended_at"))
        lo = (start - TASK_FILES_WINDOW_SLACK) if start else 0.0
        hi = (end if end else now) + TASK_FILES_WINDOW_SLACK
        return lo, hi

    def discover_task_files(self, task: dict) -> list[dict]:
        """Files explicitly downloaded for the user during one task.

        Only regular files at the top level of ~/Downloads whose mtime falls
        inside [started_at - 120s, (ended_at or now) + 120s] are returned.
        Log-referenced paths, delegation live dirs, profile scratch dirs and
        repo files are NOT scanned, so a code-only task has an empty list.
        The same method backs /api/download: a requested path is only served
        when it re-validates as belonging to the task being asked about.
        """
        if not isinstance(task, dict):
            return []
        task_id = str(task.get("id") or "")
        if not task_id:
            return []
        now = time.time()
        found: dict = {}

        def add(path):
            p = str(path or "").strip()
            if not p or "\x00" in p:
                return
            try:
                real = os.path.realpath(p)
                st = os.stat(real)
            except OSError:
                return
            if not stat.S_ISREG(st.st_mode):
                return
            if real in found:
                return
            found[real] = {
                "name": os.path.basename(real) or real,
                "path": real,
                "size": int(st.st_size),
                "mtime": round(float(st.st_mtime), 3),
                "download_url": "/api/download?task="
                + urllib.parse.quote(task_id, safe="")
                + "&path="
                + urllib.parse.quote(real, safe=""),
            }

        # Only explicit user downloads: top-level files in ~/Downloads modified
        # inside the task window. Everything else is deliberately ignored.
        lo, hi = self._task_time_window(task, now)
        recent = []
        try:
            entries = list(os.scandir(Path.home() / "Downloads"))
        except OSError:
            entries = []
        for de in entries:
            if de.name.startswith("."):
                continue
            if not TASK_DOWNLOAD_EXT_RE.search(de.name):
                continue
            try:
                if not de.is_file(follow_symlinks=False):
                    continue
                st = de.stat(follow_symlinks=False)
            except OSError:
                continue
            if lo <= st.st_mtime <= hi:
                recent.append((st.st_mtime, de.path))
        recent.sort(reverse=True)
        for _, p in recent[:TASK_FILES_PER_VOLATILE_DIR]:
            add(p)

        files = sorted(found.values(), key=lambda f: f["mtime"], reverse=True)
        return files[:MAX_FILES_PER_TASK]

    # ---- task collection --------------------------------------------------
    def collect(self, now: float) -> list[dict]:
        """All profile-routed subagent tasks from Hermes state (live rows)."""
        entries = self._manifest_entries()
        desc_map = self.route_descriptions()
        con = self._db()
        try:
            rows = con.execute(
                "select subagent_id, state, record_json, created_at, updated_at, expires_at "
                "from resumable_subagents order by created_at desc limit ?",
                (DB_ROW_LIMIT,),
            ).fetchall()

            recs: list[tuple] = []
            session_ids: list[str] = []
            for row in rows:
                try:
                    rec = json.loads(row["record_json"] or "{}")
                except Exception:
                    continue
                route = ((rec.get("route_request") or {}).get("profile") or "").strip()
                if not route:
                    continue
                sid = rec.get("session_id") or ""
                if sid:
                    session_ids.append(sid)
                recs.append((row, rec, route, sid))

            sessions: dict = {}
            if session_ids:
                qmarks = ",".join("?" for _ in session_ids)
                try:
                    srows = con.execute(
                        f"select id, model, started_at, ended_at, end_reason, api_call_count, "
                        f"tool_call_count, input_tokens, output_tokens, cache_read_tokens, "
                        f"cache_write_tokens, reasoning_tokens, estimated_cost_usd, cost_status, "
                        f"last_activity_at, last_activity_description, title "
                        f"from sessions where id in ({qmarks})",
                        tuple(session_ids),
                    ).fetchall()
                    sessions = {r["id"]: dict(r) for r in srows}
                except sqlite3.Error:
                    sessions = {}

            usage = self._load_usage(con, session_ids)
        finally:
            con.close()

        tasks: list[dict] = []
        for row, rec, route, sid in recs:
            sess = sessions.get(sid) or {}
            goal = (rec.get("goal") or "").strip()
            start = sess.get("started_at") or rec.get("run_started_at") or row["created_at"]
            end = sess.get("ended_at")
            if end is None and rec.get("stopped_at"):
                end = rec.get("stopped_at")
            state = (row["state"] or "").strip().lower()
            expires_at = row["expires_at"]
            try:
                expired = end is None and bool(expires_at) and now > float(expires_at)
            except (TypeError, ValueError):
                expired = False
            running = end is None and state not in TERMINAL_STATES and not expired
            if running:
                status = "running"
            elif expired:
                status = "expired"
                end = max(float(expires_at), start or float(expires_at))
            elif state in TERMINAL_STATES:
                status = state
            else:
                outcome = str(rec.get("outcome") or "").strip().lower()
                if end is not None and state in RUNNING_STATUSES:
                    # Session already ended (ended_at/stopped_at) but the
                    # resumable row was never flipped to a terminal state.
                    # Never report 'running' here or the employee stays pinned
                    # at its desk until the row expires.
                    status = "failed" if (rec.get("failure_reason") or "").strip() else "completed"
                else:
                    status = (rec.get("outcome") or state or "completed")
                    if str(status).lower() in ("ok", "success", "done"):
                        status = "completed"
            # Only emit statuses the bridge can act on; any unknown outcome is
            # treated as finished so the office frees the desk.
            if status not in RUNNING_STATUSES | COMPLETED_STATUSES | FAILED_STATUSES | STOPPED_STATUSES:
                status = "completed"

            rec_did = (rec.get("delegation_id") or "").strip()
            idx_hint = None
            m = SUBAGENT_ID_RE.match(row["subagent_id"] or "")
            if m:
                idx_hint = int(m.group(1))
            if rec.get("task_index") is not None:
                try:
                    idx_hint = int(rec["task_index"])
                except (TypeError, ValueError):
                    pass
            man = self._match_manifest_task(entries, rec_did, goal, start, idx_hint)
            log_path = man["log"] if man else None

            u = usage.get(sid) or {}
            in_tok = u.get("input_tok") if u.get("input_tok") is not None else sess.get("input_tokens", 0)
            out_tok = u.get("output_tok") if u.get("output_tok") is not None else sess.get("output_tokens", 0)
            cache_read = u.get("cache_read") if u.get("cache_read") is not None else sess.get("cache_read_tokens", 0)
            cache_write = u.get("cache_write") if u.get("cache_write") is not None else sess.get("cache_write_tokens", 0)
            reasoning = u.get("reasoning") if u.get("reasoning") is not None else sess.get("reasoning_tokens", 0)
            api_calls = u.get("api_calls") if u.get("api_calls") is not None else sess.get("api_call_count", 0)
            in_tok, out_tok = int(in_tok or 0), int(out_tok or 0)
            cache_read, cache_write = int(cache_read or 0), int(cache_write or 0)

            # Cost: Hermes marks rows whose pricing is unknown; never dress that up as $0.
            cost_status = (sess.get("cost_status") or "").strip().lower()
            sess_cost = sess.get("estimated_cost_usd")
            if not sess or cost_status in ("unknown", "none") or sess_cost is None:
                cost = None
            else:
                cost = round(float(sess_cost), 6)

            last_activity = self._last_activity_from_log(log_path) if log_path else None
            if not last_activity and sess.get("last_activity_description"):
                last_activity = {"time": "", "kind": "activity", "text": sess["last_activity_description"]}
            result = self._result_from_log(log_path) if log_path else ""

            tasks.append(
                {
                    "id": row["subagent_id"],
                    "profile": route,
                    "description": desc_map.get(route, f"{route} subagent"),
                    "goal": goal,
                    "context": (rec.get("context") or "")[:4000],
                    "status": status,
                    "state": state,
                    "model": sess.get("model")
                    or rec.get("model")
                    or (man or {}).get("manifest_model")
                    or self.profile_model(route)
                    or "hermes",
                    "started_at": start,
                    "ended_at": end,
                    "duration": (end - start) if (start and end) else (now - start if start else None),
                    "updated_at": row["updated_at"],
                    "session_id": sid,
                    "delegation_id": (man or {}).get("delegation_id") or rec_did or "",
                    "task_index": (man or {}).get("task_index") if man else idx_hint,
                    "input_tokens": in_tok,
                    "output_tokens": out_tok,
                    "cache_read_tokens": cache_read,
                    "cache_write_tokens": cache_write,
                    "reasoning_tokens": int(reasoning or 0),
                    "total_tokens": in_tok + out_tok + cache_read + cache_write,
                    "api_calls": int(api_calls or 0),
                    "tool_calls": int(sess.get("tool_call_count") or 0),
                    "cost": cost,
                    "cost_status": cost_status,
                    "last_activity": last_activity,
                    "result": result,
                    "toolsets": rec.get("toolsets") or [],
                    "end_reason": sess.get("end_reason") or rec.get("failure_reason") or "",
                    "_log_path": log_path,
                }
            )
        return tasks


# --------------------------------------------------------------------------- #
# Office HTTP client
# --------------------------------------------------------------------------- #
def http_json(url: str, payload=None, timeout: float = HTTP_TIMEOUT):
    """Return (ok, data_or_error_string). Never raises."""
    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        url, data=data, headers=headers, method="POST" if payload is not None else "GET"
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8", "replace")
        try:
            return True, json.loads(body)
        except json.JSONDecodeError:
            return True, {"raw": body}
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", "replace")[:300]
        except Exception:
            pass
        return False, f"HTTP {exc.code} {url} {detail}"
    except Exception as exc:  # URLError, timeout, connection reset, ...
        return False, f"{type(exc).__name__}: {exc}"


# --------------------------------------------------------------------------- #
# Tool name helpers
# --------------------------------------------------------------------------- #
def tool_name_from_event(ev: dict) -> str:
    kind = str(ev.get("kind") or "").strip()
    text = str(ev.get("text") or "").strip()
    if kind.startswith("tool:"):
        return (kind.split(":", 1)[1].strip() or "tool")[:48]
    m = TOOL_RE.match(text)
    if m:
        return m.group(1)[:48]
    m2 = re.match(r"^([A-Za-z_][\w.\-]*)\s*[:\[\s]", text)
    if m2:
        return m2.group(1)[:48]
    return "tool"


def event_sig(ev: dict):
    return [ev.get("time"), ev.get("text")]


# --------------------------------------------------------------------------- #
# Bridge
# --------------------------------------------------------------------------- #
class Bridge:
    def __init__(self, state_path: Path, source: HermesDataSource, hydrate: bool = True):
        self.state_path = state_path
        self.source = source
        self.hydrate_enabled = hydrate
        self.records: dict[str, dict] = {}
        self.dirty = False
        self.last_hydrate_attempt = 0.0
        self.sent_any_event = False
        self.error_log_at: dict[str, float] = {}
        self.detail_cache: dict[str, tuple] = {}
        self.history_cache: dict[str, dict] = {}
        self._history_sig = None
        self._history_written_at = 0.0
        self._tasks_sig = None
        self._tasks_written_at = 0.0
        self._sync_sig = None
        self._sync_sent_at = 0.0
        self._load()
        self._load_history()

    # ------------------------------------------------------------------ state
    def _load(self) -> None:
        try:
            raw = json.loads(self.state_path.read_text(encoding="utf-8"))
            tasks = raw.get("tasks") if isinstance(raw, dict) else None
            if isinstance(tasks, dict):
                self.records = {str(k): dict(v) for k, v in tasks.items() if isinstance(v, dict)}
            log(f"loaded state: {len(self.records)} tracked task(s) from {self.state_path}")
        except FileNotFoundError:
            log(f"no state file yet ({self.state_path}); starting fresh")
        except Exception as exc:
            log(f"WARNING could not read state file ({exc}); starting fresh")
            self.records = {}

    def save(self) -> None:
        if not self.dirty:
            return
        try:
            self.state_path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self.state_path.with_suffix(self.state_path.suffix + ".tmp")
            payload = {"version": 2, "updated_at": now_ts(), "tasks": self.records}
            tmp.write_text(json.dumps(payload, indent=1, sort_keys=True), encoding="utf-8")
            os.replace(tmp, self.state_path)
            self.dirty = False
        except Exception as exc:
            log(f"WARNING could not persist state: {exc}")

    def _load_history(self) -> None:
        try:
            raw = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
            tasks = raw.get("tasks") if isinstance(raw, dict) else None
            if isinstance(tasks, dict):
                self.history_cache = {str(k): v for k, v in tasks.items() if isinstance(v, dict)}
                log(f"loaded task history: {len(self.history_cache)} task(s)")
        except FileNotFoundError:
            self.history_cache = {}
        except Exception as exc:
            log(f"WARNING could not read task history ({exc}); starting fresh")
            self.history_cache = {}

    @staticmethod
    def _atomic_write(path: Path, payload: dict) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, default=str), encoding="utf-8")
        os.replace(tmp, path)

    def record_for(self, task_id: str) -> dict:
        rec = self.records.get(task_id)
        if rec is None:
            rec = {
                "delegated": False,
                "completed": False,
                "stopped": False,
                "errored": False,
                "tool_cursor": 0,
                "last_tool_sig": None,
                "input_tokens": 0,
                "output_tokens": 0,
            }
            self.records[task_id] = rec
        return rec

    def _set(self, rec: dict, key: str, value) -> None:
        if rec.get(key) != value:
            rec[key] = value
            self.dirty = True

    def _reset_markers(self, rec: dict) -> None:
        rec.update(
            {
                "delegated": False,
                "completed": False,
                "stopped": False,
                "errored": False,
                "tool_cursor": 0,
                "last_tool_sig": None,
            }
        )
        self.dirty = True

    def _warn(self, key: str, message: str) -> None:
        now = now_ts()
        if now - self.error_log_at.get(key, 0.0) >= 15.0:
            self.error_log_at[key] = now
            log(message)

    # ------------------------------------------------------------- primitives
    def post_hook(self, payload: dict) -> bool:
        ok, data = http_json(f"{OFFICE_URL}/api/hermes/hook", payload)
        if not ok:
            self._warn(f"hook:{payload.get('event')}", f"office hook failed: {data}")
            return False
        self.sent_any_event = True
        return True

    def post_delegate(self, task: dict, tokens: dict, agent_id: str | None = None) -> bool:
        payload = {
            "orchestrator_id": ORCHESTRATOR_ID,
            "orchestrator_name": ORCHESTRATOR_NAME,
            "orchestrator_model": ORCHESTRATOR_MODEL,
            "delegations": [
                {
                    "subagent_id": agent_id or task["id"],
                    "profile_name": task.get("profile") or "subagent",
                    "role": task.get("description") or "Hermes Subagent",
                    "model": task.get("model") or "hermes",
                    "task": clip(task.get("goal") or "Subagent task"),
                    "status": "working",
                    "input_tokens": int(tokens.get("input") or 0),
                    "output_tokens": int(tokens.get("output") or 0),
                }
            ],
        }
        ok, data = http_json(f"{OFFICE_URL}/api/hermes/delegate", payload)
        if not ok:
            self._warn("delegate", f"office delegate failed: {data}")
            return False
        self.sent_any_event = True
        return True

    # ------------------------------------------------------------------ tick
    def tick(self) -> None:
        try:
            tasks = self.source.collect(now_ts())
        except sqlite3.Error as exc:
            self._warn("hermes-db", f"Hermes state.db unavailable: {exc}")
            return
        except Exception as exc:
            self._warn("hermes-src", f"Hermes source error: {type(exc).__name__}: {exc}")
            return

        ok, snapshot = http_json(f"{OFFICE_URL}/api/hermes/state")
        if not ok or not isinstance(snapshot, dict):
            self._warn("office", f"office API unavailable: {snapshot}")
            return

        if self.hydrate_enabled:
            if self._maybe_hydrate(tasks, snapshot):
                ok, snapshot = http_json(f"{OFFICE_URL}/api/hermes/state")
                if not ok or not isinstance(snapshot, dict):
                    return

        agent_ids = {a.get("id") for a in snapshot.get("agents") or [] if isinstance(a, dict)}
        primary_by_profile = self._primary_agents(tasks)

        for task in tasks:
            task_id = str(task["id"])
            status = (task.get("status") or "").strip().lower()
            rec = self.record_for(task_id)
            agent_id = self._agent_id_for(task, rec, primary_by_profile)

            if status in RUNNING_STATUSES:
                self._handle_running(task, rec, agent_id)
            elif status in COMPLETED_STATUSES:
                self._handle_completed(task, rec, agent_id)
            elif status in FAILED_STATUSES:
                self._handle_failed(task, rec, agent_id)
            elif status in STOPPED_STATUSES:
                self._handle_stopped(task, rec, agent_id)

        # Fade out finished / failed agents after IDLE_LINGER so desks stay free.
        active_agent_ids = {
            (self.records.get(str(t["id"])) or {}).get("agent_id") or ""
            for t in tasks
            if (t.get("status") or "").strip().lower() in RUNNING_STATUSES
        }
        self._prune_idle(agent_ids, active_agent_ids)

        # Release delegated tasks whose resumable row disappeared while still
        # considered in flight (otherwise that employee stays 'working').
        self._prune_orphans({str(t["id"]) for t in tasks})

        self.save()

        # Roster + task detail + totals for the UI (shared snapshot + WS sync)
        try:
            self.publish(tasks, now_ts())
        except Exception as exc:
            self._warn("publish", f"task publish failed: {type(exc).__name__}: {exc}")

    # ---------------------------------------------------- agent identity mapping
    # Every Hermes delegation profile is a permanent office employee
    # (`profile:<name>`, idle when it has no work). The first running task of a
    # profile drives that employee; additional concurrent tasks get a temporary
    # worker agent (`worker:<subagent id>`) that is released on completion.
    @staticmethod
    def profile_agent_id(profile: str) -> str:
        return f"profile:{profile or 'subagent'}"

    def _primary_agents(self, tasks: list[dict]) -> dict[str, str]:
        """profile -> subagent id of the task that owns the profile employee."""
        by_profile: dict[str, list[dict]] = {}
        for t in tasks:
            if (t.get("status") or "").strip().lower() in RUNNING_STATUSES:
                by_profile.setdefault(t.get("profile") or "subagent", []).append(t)
        out: dict[str, str] = {}
        for profile, lst in by_profile.items():
            lst.sort(key=lambda t: (t.get("started_at") or 0, str(t.get("id"))))
            out[profile] = str(lst[0]["id"])
        return out

    def _agent_id_for(self, task: dict, rec: dict, primary_by_profile: dict[str, str]) -> str:
        tid = str(task.get("id") or "")
        profile = task.get("profile") or "subagent"
        status = (task.get("status") or "").strip().lower()
        if status in RUNNING_STATUSES:
            aid = (
                self.profile_agent_id(profile)
                if primary_by_profile.get(profile) == tid
                else f"worker:{tid}"
            )
            self._set(rec, "agent_id", aid)
            return aid
        return rec.get("agent_id") or self.profile_agent_id(profile)

    # -------------------------------------------------------------- hydration
    def _maybe_hydrate(self, tasks: list[dict], snapshot: dict) -> bool:
        """Re-populate a freshly (re)started office with the live picture."""
        agents = snapshot.get("agents") or []
        fresh = len(agents) == 0 and not self.sent_any_event
        if not fresh:
            return False
        now = now_ts()
        if now - self.last_hydrate_attempt < 10.0:
            return False
        self.last_hydrate_attempt = now

        running = [t for t in tasks if (t.get("status") or "").strip().lower() in RUNNING_STATUSES]
        completed = [
            t
            for t in tasks
            if (t.get("status") or "").strip().lower() in COMPLETED_STATUSES
            and isinstance(t.get("ended_at"), (int, float))
            and (now - float(t["ended_at"])) <= REHYDRATE_MAX_AGE
        ]
        completed.sort(key=lambda t: float(t.get("ended_at") or 0), reverse=True)
        recent = completed[: max(0, REHYDRATE_RECENT)]

        if not running and not recent:
            return False

        log(
            f"office is empty; rehydrating {len(running)} running + "
            f"{len(recent)} recent completed task(s)"
        )

        for task in recent + running:
            self._reset_markers(self.record_for(str(task["id"])))

        delivered = False
        primary_by_profile = self._primary_agents(tasks)

        for task in reversed(recent):
            task_id = str(task["id"])
            rec = self.record_for(task_id)
            agent_id = self.profile_agent_id(task.get("profile") or "subagent")
            self._set(rec, "agent_id", agent_id)
            tokens = self._tokens(task)
            if not self.post_delegate(task, tokens, agent_id):
                return delivered
            delivered = True
            self._set(rec, "delegated", True)
            if self._send_complete(task, rec, agent_id):
                log(f"rehydrated completed task {task_id} ({task.get('profile')})")
            else:
                return delivered

        for task in running:
            task_id = str(task["id"])
            rec = self.record_for(task_id)
            agent_id = self._agent_id_for(task, rec, primary_by_profile)
            tokens = self._tokens(task)
            if not self.post_delegate(task, tokens, agent_id):
                return delivered
            delivered = True
            self._set(rec, "delegated", True)
            self._set(rec, "input_tokens", tokens["input"])
            self._set(rec, "output_tokens", tokens["output"])
            log(f"rehydrated running task {task_id} ({task.get('profile')}) -> {agent_id}")
            self._sync_tools(task, rec, announce_latest=True, agent_id=agent_id)

        return delivered

    # --------------------------------------------------------------- handlers
    @staticmethod
    def _tokens(task: dict) -> dict:
        return {
            "input": int(task.get("input_tokens") or 0),
            "output": int(task.get("output_tokens") or 0),
        }

    def _handle_running(self, task: dict, rec: dict, agent_id: str = "") -> None:
        task_id = str(task["id"])
        agent_id = agent_id or self.profile_agent_id(task.get("profile") or "subagent")
        tokens = self._tokens(task)

        if (
            not rec.get("delegated")
            or rec.get("completed")
            or rec.get("errored")
            or rec.get("stopped")
        ):
            if rec.get("delegated"):
                # The task resumed/re-ran under the same id after a terminal
                # state: reset markers so the employee is re-delegated and
                # driven again instead of sitting idle while work is running.
                self._reset_markers(rec)
            if not self.post_delegate(task, tokens, agent_id):
                return
            self._set(rec, "delegated", True)
            self._set(rec, "input_tokens", tokens["input"])
            self._set(rec, "output_tokens", tokens["output"])
            self._set(rec, "completed", False)
            self._set(rec, "stopped", False)
            self._set(rec, "errored", False)
            log(f"delegated task {task_id} ({task.get('profile')}) -> {agent_id}: {clip(task.get('goal') or '', 80)}")
            self._sync_tools(task, rec, announce_latest=True, agent_id=agent_id)
            return

        if tokens["input"] != rec.get("input_tokens") or tokens["output"] != rec.get("output_tokens"):
            payload = {
                "event": "token_update",
                "session_id": agent_id,
                "input_tokens": tokens["input"],
                "output_tokens": tokens["output"],
            }
            if self.post_hook(payload):
                self._set(rec, "input_tokens", tokens["input"])
                self._set(rec, "output_tokens", tokens["output"])
                log(f"token_update {task_id}: in={tokens['input']} out={tokens['output']}", verbose_only=True)

        self._sync_tools(task, rec, announce_latest=False, agent_id=agent_id)

    def _sync_tools(
        self, task: dict, rec: dict, announce_latest: bool = False, agent_id: str | None = None
    ) -> None:
        task_id = str(task["id"])
        session_key = agent_id or task_id
        tools = self.source.tool_events(task)
        cursor = int(rec.get("tool_cursor") or 0)
        last_sig = rec.get("last_tool_sig")

        if cursor > 0:
            if last_sig is not None:
                try:
                    pos = next(
                        i for i in range(len(tools) - 1, -1, -1) if event_sig(tools[i]) == last_sig
                    )
                    cursor = pos + 1
                except StopIteration:
                    cursor = len(tools)
            else:
                cursor = min(cursor, len(tools))
        if cursor > len(tools):
            cursor = len(tools)

        if announce_latest:
            if tools:
                latest = tools[-1]
                if self.post_hook(
                    {
                        "event": "tool_call",
                        "session_id": session_key,
                        "profile_name": task.get("profile") or "",
                        "tool_name": tool_name_from_event(latest),
                    }
                ):
                    cursor = len(tools)
                    self._set(rec, "tool_cursor", cursor)
                    self._set(rec, "last_tool_sig", event_sig(latest))
            return

        new_events = tools[cursor:]
        if not new_events:
            return

        emitted = new_events[:MAX_TOOLS_PER_TICK]
        for ev in emitted:
            name = tool_name_from_event(ev)
            if not self.post_hook(
                {
                    "event": "tool_call",
                    "session_id": session_key,
                    "profile_name": task.get("profile") or "",
                    "tool_name": name,
                }
            ):
                return
            log(f"tool_call {task_id} -> {name}", verbose_only=True)

        last = emitted[-1]
        self._set(rec, "tool_cursor", cursor + len(emitted))
        self._set(rec, "last_tool_sig", event_sig(last))

    def _send_complete(self, task: dict, rec: dict, agent_id: str | None = None) -> bool:
        task_id = str(task["id"])
        tokens = self._tokens(task)
        payload = {
            "event": "task_complete",
            "session_id": agent_id or task_id,
            "task": clip(task.get("goal") or "Subagent task"),
            "input_tokens": tokens["input"],
            "output_tokens": tokens["output"],
        }
        if not self.post_hook(payload):
            return False
        self._set(rec, "completed", True)
        self._set(rec, "completed_at", now_ts())
        self._set(rec, "input_tokens", tokens["input"])
        self._set(rec, "output_tokens", tokens["output"])
        return True

    def _handle_completed(self, task: dict, rec: dict, agent_id: str = "") -> None:
        task_id = str(task["id"])
        agent_id = agent_id or self.profile_agent_id(task.get("profile") or "subagent")
        if not rec.get("delegated"):
            self._set(rec, "completed", True)
            self._set(rec, "completed_at", rec.get("completed_at") or now_ts())
            self._set(rec, "stopped", True)
            return
        if not rec.get("completed"):
            if self._send_complete(task, rec, agent_id):
                log(f"task_complete {task_id} ({task.get('profile')}) -> {agent_id}")

    def _handle_failed(self, task: dict, rec: dict, agent_id: str = "") -> None:
        task_id = str(task["id"])
        agent_id = agent_id or self.profile_agent_id(task.get("profile") or "subagent")
        if not rec.get("delegated") or rec.get("errored"):
            return
        tokens = self._tokens(task)
        reason = clip(
            task.get("result")
            or task.get("end_reason")
            or (task.get("last_activity") or {}).get("text")
            or "Subagent task failed",
            200,
        )
        payload = {
            "event": "error",
            "session_id": agent_id,
            "profile_name": task.get("profile") or "",
            "error_message": reason,
            "input_tokens": tokens["input"],
            "output_tokens": tokens["output"],
        }
        if self.post_hook(payload):
            self._set(rec, "errored", True)
            self._set(rec, "errored_at", now_ts())
            self._set(rec, "input_tokens", tokens["input"])
            self._set(rec, "output_tokens", tokens["output"])
            log(f"error {task_id} ({task.get('profile')}): {reason}")

    def _handle_stopped(self, task: dict, rec: dict, agent_id: str = "") -> None:
        task_id = str(task["id"])
        agent_id = agent_id or self.profile_agent_id(task.get("profile") or "subagent")
        if not rec.get("delegated") or rec.get("stopped"):
            self._set(rec, "stopped", True)
            return
        if self.post_hook(
            {
                "event": "subagent_stop",
                "session_id": agent_id,
                "profile_name": task.get("profile") or "",
            }
        ):
            self._set(rec, "stopped", True)
            log(f"subagent_stop {task_id} ({task.get('status')}) -> {agent_id}")

    def _prune_idle(self, agent_ids: set, active_agent_ids: set | None = None) -> None:
        """Let completed/failed agents leave the floor after IDLE_LINGER."""
        active = {a for a in (active_agent_ids or set()) if a}
        now = now_ts()
        for task_id, rec in self.records.items():
            if not rec.get("delegated") or rec.get("stopped"):
                continue
            if not (rec.get("completed") or rec.get("errored")):
                continue
            agent_id = rec.get("agent_id") or task_id
            if agent_id in active:
                # A newer running task owns this (permanent) profile employee:
                # retire this finished record silently. Sending subagent_stop
                # would knock the busy employee back to idle.
                self._set(rec, "stopped", True)
                continue
            if agent_id not in agent_ids:
                self._set(rec, "stopped", True)
                continue
            since = float(rec.get("completed_at") or rec.get("errored_at") or 0)
            if since and now - since >= IDLE_LINGER:
                if self.post_hook({"event": "subagent_stop", "session_id": agent_id}):
                    self._set(rec, "stopped", True)
                    log(f"subagent_stop {task_id} ({agent_id} idle {int(IDLE_LINGER)}s)")

    def _prune_orphans(self, live_task_ids: set) -> None:
        """Release delegated tasks that vanished from Hermes while in flight.

        If a resumable_subagents row is removed (manual cleanup, retention) while
        its task is still tracked as running, no terminal event is ever emitted
        and the employee would stay 'working' forever. Emit subagent_stop so the
        office frees the desk.
        """
        for task_id, rec in self.records.items():
            if task_id in live_task_ids:
                continue
            if not rec.get("delegated") or rec.get("stopped"):
                continue
            if rec.get("completed") or rec.get("errored"):
                continue
            agent_id = rec.get("agent_id") or task_id
            if self.post_hook({"event": "subagent_stop", "session_id": agent_id}):
                self._set(rec, "stopped", True)
                log(f"subagent_stop {task_id} (orphaned: no longer in Hermes state) -> {agent_id}")

    # ------------------------------------------------------ task detail publish
    def _detail_sig(self, task: dict) -> tuple:
        lp = task.get("_log_path") or task.get("log_path")
        lmsig = None
        if lp:
            try:
                st = os.stat(lp)
                lmsig = (round(st.st_mtime, 3), st.st_size)
            except OSError:
                lmsig = None
        la = task.get("last_activity") or {}
        return (
            task.get("status"),
            task.get("ended_at"),
            task.get("total_tokens"),
            task.get("cost"),
            task.get("updated_at"),
            task.get("result"),
            task.get("session_id"),
            lmsig,
            la.get("text"),
        )

    def _build_detail(self, task: dict) -> dict:
        detail = public_task(task)
        log_path = task.get("_log_path") or task.get("log_path") or None
        log_data = self.source.parse_events_from_log(log_path) if log_path else None
        if log_data and log_data.get("events"):
            events = log_data["events"]
            source_label = "live-transcript"
        else:
            events = self.source.load_messages(task.get("session_id") or "")
            source_label = "session-messages"
        detail["prompt"] = self.source.load_prompt(
            task.get("session_id") or "", task.get("goal") or "", task.get("context") or ""
        )
        detail["events"] = events[-MAX_EVENTS_PER_TASK:]
        detail["transcript_source"] = source_label
        detail["log_path"] = log_path
        try:
            detail["files"] = self.source.discover_task_files(task)
        except Exception:
            detail["files"] = []
        return detail

    def _build_roster(self, tasks: list[dict]) -> list[dict]:
        roster = []
        for route in self.source.profile_routes():
            name = route["name"]
            mine = [t for t in tasks if t.get("profile") == name]
            active = [t for t in mine if t.get("status") == "running"]
            active.sort(key=lambda t: t.get("started_at") or 0, reverse=True)
            costs = [t.get("cost") for t in mine if isinstance(t.get("cost"), (int, float))]
            if active:
                status = "working"
            elif self.source.profile_exists(name):
                status = "idle"
            else:
                status = "offline"
            roster.append(
                {
                    "name": name,
                    "description": route.get("description") or "",
                    "model": self.source.profile_model(name),
                    "status": status,
                    "activeTasks": len(active),
                    "activeTaskId": active[0]["id"] if active else None,
                    "activeGoal": active[0].get("goal") if active else None,
                    "activeStartedAt": active[0].get("started_at") if active else None,
                    "totalTasks": len(mine),
                    "tokens": sum(int(t.get("total_tokens") or 0) for t in mine),
                    "cost": round(sum(costs), 6) if costs else None,
                }
            )
        return roster

    @staticmethod
    def _build_totals(tasks: list[dict]) -> dict:
        costs = [t.get("cost") for t in tasks if isinstance(t.get("cost"), (int, float))]
        return {
            "running": sum(1 for t in tasks if t.get("status") == "running"),
            "tasks": len(tasks),
            "history": sum(1 for t in tasks if t.get("status") != "running"),
            "tokens": sum(int(t.get("total_tokens") or 0) for t in tasks),
            "cost": round(sum(costs), 6) if costs else None,
        }

    @staticmethod
    def _publish_summary(detail: dict) -> dict:
        drop = {"events", "prompt", "context", "files", "transcript_source", "log_path"}
        return {k: v for k, v in detail.items() if k not in drop and not k.startswith("_")}

    def publish(self, live_tasks: list[dict], now: float) -> None:
        # 1. cached full details for live tasks
        details: list[dict] = []
        for task in live_tasks:
            tid = str(task.get("id") or "")
            if not tid:
                continue
            sig = self._detail_sig(task)
            cached_entry = self.detail_cache.get(tid)
            if cached_entry and cached_entry[0] == sig:
                details.append(cached_entry[1])
            else:
                detail = self._build_detail(task)
                self.detail_cache[tid] = (sig, detail)
                details.append(detail)

        live_ids = {d["id"] for d in details}

        # 2. durable history (tasks that left resumable_subagents)
        hist = dict(self.history_cache)
        cutoff = now - HISTORY_MAX_AGE
        for tid in list(hist):
            entry = hist[tid]
            stamp = _task_stamp(entry)
            if not stamp or stamp < cutoff:
                del hist[tid]
        for detail in details:
            hist[detail["id"]] = detail

        snapshot_only: list[dict] = []
        for tid, entry in hist.items():
            if tid in live_ids:
                continue
            t = dict(entry)
            t["id"] = t.get("id") or tid
            if (t.get("status") or "") == "running":
                t["status"] = "expired"
                if t.get("ended_at") is None:
                    t["ended_at"] = t.get("updated_at") or t.get("started_at")
            start, end = t.get("started_at"), t.get("ended_at")
            if start and end:
                t["duration"] = end - start
            snapshot_only.append(t)

        all_tasks = details + snapshot_only
        all_tasks.sort(key=_task_stamp, reverse=True)

        roster = self._build_roster(all_tasks)
        totals = self._build_totals(all_tasks)
        rate = get_usd_php()

        # Boss behavior flags: seated/working while any subagent task runs OR a
        # main-chat turn with the user is still in flight (user waiting /
        # Hermes working); immediately free to roam once Hermes' final reply is
        # delivered and no subagent task is running.
        try:
            main_chat = self.source.main_chat_activity(now)
        except Exception:
            main_chat = {
                "active": False,
                "db_active": False,
                "gateway_turn_active": False,
                "active_source": "none",
                "last_at": None,
                "age": None,
                "window": MAIN_CHAT_WINDOW,
                "max_age": MAIN_CHAT_MAX_AGE,
                "turn_state": "idle",
                "gateway": {},
            }
        running = int(totals.get("running") or 0)
        main_chat_active = bool(main_chat.get("active"))
        gateway_raw = main_chat.get("gateway")
        gateway_info = gateway_raw if isinstance(gateway_raw, dict) else {}
        boss = {
            "mainChatActive": main_chat_active,
            "mainChatLastAt": main_chat.get("last_at"),
            "mainChatWindow": MAIN_CHAT_WINDOW,
            "mainChatMaxAge": MAIN_CHAT_MAX_AGE,
            "mainChatTurnState": main_chat.get("turn_state"),
            "mainChatTurnSource": main_chat.get("active_source"),
            "mainChatDbActive": bool(main_chat.get("db_active")),
            "mainChatGatewayActive": bool(main_chat.get("gateway_turn_active")),
            "mainChatGatewayActiveAgents": gateway_info.get("active_agents"),
            "mainChatGatewaySource": gateway_info.get("source"),
            "mainChatGatewayState": gateway_info.get("gateway_state"),
            "activeSubagentTasks": running,
            "busy": main_chat_active or running > 0,
            "roaming": (not main_chat_active) and running == 0,
        }

        public_tasks = [public_task(t) for t in all_tasks]
        payload = {
            "version": 1,
            "now": now,
            "usd_php": rate,
            "orchestrator": {
                "id": ORCHESTRATOR_ID,
                "name": ORCHESTRATOR_NAME,
                "model": ORCHESTRATOR_MODEL,
            },
            "main_chat": main_chat,
            "boss": boss,
            "roster": roster,
            "tasks": public_tasks,
            "totals": totals,
        }

        # 3. shared snapshot file (served by /api/tasks, /api/task, /api/download)
        if self._write_tasks_snapshot(payload, now):
            self.history_cache = hist
            self._save_history(hist, now)

        # 4. push summaries to the office (store + WebSocket broadcast)
        self._push_sync(payload, now)

    def _write_tasks_snapshot(self, payload: dict, now: float) -> bool:
        try:
            blob = json.dumps(payload, default=str, sort_keys=True)
        except Exception as exc:
            self._warn("tasks-json", f"tasks snapshot encode failed: {exc}")
            return False
        sig = hashlib.md5(blob.encode("utf-8")).hexdigest()
        changed = sig != self._tasks_sig
        due = (now - self._tasks_written_at) >= TASKS_WRITE_MIN_INTERVAL
        if not changed or (not due and self._tasks_sig is not None):
            return False
        try:
            TASKS_FILE.parent.mkdir(parents=True, exist_ok=True)
            tmp = TASKS_FILE.with_suffix(TASKS_FILE.suffix + ".tmp")
            tmp.write_text(blob, encoding="utf-8")
            os.replace(tmp, TASKS_FILE)
            self._tasks_sig = sig
            self._tasks_written_at = now
            return True
        except Exception as exc:
            self._warn("tasks-json", f"WARNING could not write tasks snapshot: {exc}")
            return False

    def _save_history(self, hist: dict, now: float) -> None:
        parts = []
        for tid, t in hist.items():
            if not isinstance(t, dict):
                continue
            parts.append((str(tid), t.get("status"), t.get("total_tokens"), t.get("cost"), t.get("ended_at")))
        parts.sort(key=lambda p: p[0])
        sig = repr(parts)
        if sig == self._history_sig and (now - self._history_written_at) < 5.0:
            return
        try:
            self._atomic_write(
                HISTORY_FILE, {"version": 1, "saved_at": now, "tasks": hist}
            )
            self._history_sig = sig
            self._history_written_at = now
        except Exception as exc:
            self._warn("history", f"WARNING could not write task history: {exc}")

    def _push_sync(self, payload: dict, now: float) -> None:
        sync_payload = {
            "now": payload["now"],
            "orchestrator": payload.get("orchestrator"),
            "roster": payload["roster"],
            "tasks": [self._publish_summary(t) for t in payload["tasks"]],
            "totals": payload["totals"],
            "usd_php": payload["usd_php"],
            "main_chat": payload.get("main_chat"),
            "boss": payload.get("boss"),
            "mainChatActive": (payload.get("boss") or {}).get("mainChatActive"),
            "bossBusy": (payload.get("boss") or {}).get("busy"),
        }
        try:
            sig = hashlib.md5(
                json.dumps(sync_payload, default=str, sort_keys=True).encode("utf-8")
            ).hexdigest()
        except Exception:
            return
        changed = sig != self._sync_sig
        due = (now - self._sync_sent_at) >= SYNC_MIN_INTERVAL
        heartbeat = (now - self._sync_sent_at) >= SYNC_HEARTBEAT
        if not (heartbeat or (changed and due) or self._sync_sig is None):
            return
        ok, data = http_json(f"{OFFICE_URL}/api/hermes/sync", sync_payload)
        if not ok:
            self._warn("sync", f"office sync failed: {data}")
            return
        self._sync_sig = sig
        self._sync_sent_at = now


# --------------------------------------------------------------------------- #
# Entry point
# --------------------------------------------------------------------------- #
def main() -> int:
    global VERBOSE, OFFICE_URL, HERMES_HOME
    parser = argparse.ArgumentParser(
        description="Bridge Hermes subagents (state.db + delegation logs) -> Hermes Virtual Office"
    )
    parser.add_argument("--once", action="store_true", help="run a single poll tick and exit")
    parser.add_argument("--state", default=STATE_FILE, help="cursor/dedupe state file path")
    parser.add_argument("--hermes-home", default=str(HERMES_HOME), help="Hermes home dir (default ~/.hermes)")
    parser.add_argument("--office-url", default=OFFICE_URL)
    parser.add_argument("--interval", type=float, default=POLL_INTERVAL)
    parser.add_argument("--no-hydrate", action="store_true", help="do not rehydrate an empty office on start")
    parser.add_argument("--verbose", action="store_true", help="log per-tool-call / token activity")
    args = parser.parse_args()

    HERMES_HOME = Path(args.hermes_home).expanduser()
    OFFICE_URL = args.office_url.rstrip("/")
    VERBOSE = args.verbose

    source = HermesDataSource(HERMES_HOME)
    bridge = Bridge(Path(args.state).expanduser(), source, hydrate=not args.no_hydrate)
    log(
        f"hermes-office-bridge starting: hermes_home={HERMES_HOME} office={OFFICE_URL} "
        f"interval={args.interval}s state={bridge.state_path} hydrate={bridge.hydrate_enabled} "
        f"profiles={','.join(source.route_names()) or '-'}"
    )

    if args.once:
        bridge.tick()
        bridge.save()
        return 0

    stop = {"flag": False}

    def _stop(signum, _frame):
        stop["flag"] = True
        log(f"signal {signum} received; shutting down")

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    while not stop["flag"]:
        started = time.monotonic()
        try:
            bridge.tick()
        except Exception as exc:  # never die on an unexpected error
            log(f"WARNING tick failed (will retry): {type(exc).__name__}: {exc}")
        elapsed = time.monotonic() - started
        sleep_for = max(0.2, args.interval - elapsed)
        deadline = time.monotonic() + sleep_for
        while not stop["flag"] and time.monotonic() < deadline:
            time.sleep(min(0.2, max(0.0, deadline - time.monotonic())))

    bridge.save()
    log("hermes-office-bridge stopped")
    return 0


if __name__ == "__main__":
    sys.exit(main())
