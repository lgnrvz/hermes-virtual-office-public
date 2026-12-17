#!/usr/bin/env python3
"""Unit tests for HermesDataSource.main_chat_activity() turn-state detection.

Builds a throwaway SQLite DB shaped like ~/.hermes/state.db (only the columns
the bridge reads) and asserts the boss chat flag is driven by turn state rather
than a recency window.
"""

from __future__ import annotations

import json
import socket
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hermes_office_bridge as bridge  # noqa: E402

MESSAGES_SCHEMA = """
CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    profile_name TEXT,
    model TEXT,
    started_at REAL,
    ended_at REAL,
    end_reason TEXT,
    api_call_count INTEGER,
    tool_call_count INTEGER,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cache_read_tokens INTEGER,
    cache_write_tokens INTEGER,
    reasoning_tokens INTEGER,
    estimated_cost_usd REAL,
    cost_status TEXT,
    last_activity_at REAL,
    last_activity_description TEXT,
    title TEXT
);
CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT,
    tool_calls TEXT,
    tool_name TEXT,
    timestamp REAL NOT NULL,
    finish_reason TEXT,
    display_kind TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    compacted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE resumable_subagents (
    subagent_id TEXT PRIMARY KEY,
    state TEXT,
    record_json TEXT,
    created_at REAL,
    updated_at REAL,
    expires_at REAL
);
"""


class MainChatActivityTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.db = self.home / "state.db"
        self.now = time.time()
        con = sqlite3.connect(self.db)
        con.executescript(MESSAGES_SCHEMA)
        con.execute("insert into sessions(id, source, profile_name) values('main', 'telegram', 'default')")
        con.execute("insert into sessions(id, source, profile_name) values('cli-main', 'cli', 'default')")
        con.execute("insert into sessions(id, source, profile_name) values('cron-1', 'cron', 'default')")
        con.execute("insert into sessions(id, source, profile_name) values('sa-1', 'subagent', 'default')")
        con.execute("insert into sessions(id, source, profile_name) values('prof-tech', 'telegram', 'technical')")
        con.commit()
        con.close()
        self.source = bridge.HermesDataSource(self.home)
        self._socket_threads: list[threading.Thread] = []

    def tearDown(self) -> None:
        for t in self._socket_threads:
            t.join(timeout=2.0)
        self.tmp.cleanup()

    # helpers -------------------------------------------------------------
    def write_gateway_state(self, *, active_agents: int, age: float) -> None:
        updated = datetime.fromtimestamp(self.now - age, tz=timezone.utc).isoformat()
        (self.home / "gateway_state.json").write_text(
            json.dumps(
                {
                    "gateway_state": "running",
                    "active_agents": active_agents,
                    "active_work": None,
                    "updated_at": updated,
                }
            ),
            encoding="utf-8",
        )

    def serve_gateway_once(self, result: dict) -> None:
        path = self.home / "gateway.sock"
        try:
            path.unlink()
        except FileNotFoundError:
            pass
        srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        srv.bind(str(path))
        srv.listen(1)
        srv.settimeout(5.0)

        def run() -> None:
            try:
                conn, _ = srv.accept()
                with conn:
                    buf = b""
                    while b"\n" not in buf:
                        chunk = conn.recv(65536)
                        if not chunk:
                            break
                        buf += chunk
                    reply = {"ok": True, "protocol": 1, "id": 1, "result": result}
                    conn.sendall((json.dumps(reply) + "\n").encode("utf-8"))
            except OSError:
                pass
            finally:
                srv.close()

        t = threading.Thread(target=run, daemon=True)
        t.start()
        self._socket_threads.append(t)
    def add(
        self,
        role: str,
        age: float,
        *,
        session: str = "main",
        finish_reason=None,
        display_kind=None,
        content: str = "x",
    ) -> None:
        con = sqlite3.connect(self.db)
        con.execute(
            "insert into messages(session_id, role, content, timestamp, finish_reason, display_kind) "
            "values(?,?,?,?,?,?)",
            (session, role, content, self.now - age, finish_reason, display_kind),
        )
        con.commit()
        con.close()

    def reset_messages(self) -> None:
        con = sqlite3.connect(self.db)
        con.execute("delete from messages")
        con.commit()
        con.close()

    def activity(self) -> dict:
        return self.source.main_chat_activity(self.now)

    # cases ---------------------------------------------------------------
    def test_empty_db_is_inactive(self) -> None:
        info = self.activity()
        self.assertFalse(info["active"])
        self.assertEqual(info["turn_state"], "idle")

    def test_user_message_activates_waiting_reply(self) -> None:
        self.add("user", 1)
        info = self.activity()
        self.assertTrue(info["active"])
        self.assertEqual(info["role"], "user")
        self.assertEqual(info["turn_state"], "waiting_reply")

    def test_assistant_tool_calls_and_tool_rows_stay_active(self) -> None:
        self.add("user", 5)
        self.add("assistant", 4, finish_reason="tool_calls")
        self.assertTrue(self.activity()["active"])
        self.assertEqual(self.activity()["turn_state"], "working")
        self.add("tool", 3)
        info = self.activity()
        self.assertTrue(info["active"], "tool row must keep the turn active")
        self.assertEqual(info["role"], "tool")
        self.assertEqual(info["turn_state"], "working")

    def test_final_stop_reply_is_inactive_immediately(self) -> None:
        self.add("user", 9)
        self.add("assistant", 7, finish_reason="tool_calls")
        self.add("tool", 6)
        self.add("assistant", 2, finish_reason="stop")
        info = self.activity()
        self.assertFalse(info["active"], "stop reply must clear the boss right away")
        self.assertEqual(info["role"], "assistant")
        self.assertEqual(info["finish_reason"], "stop")
        self.assertEqual(info["turn_state"], "replied")
        # still inside the legacy MAIN_CHAT_WINDOW, proving recency is not used
        self.assertLess(info["age"], bridge.MAIN_CHAT_WINDOW)

    def test_internal_notification_counts_as_turn_trigger_not_human_message(self) -> None:
        self.add("user", 9)
        self.add("assistant", 2, finish_reason="stop")
        self.add("user", 0.5, display_kind="internal_notification", content="[ASYNC DELEGATION BATCH COMPLETE]")
        info = self.activity()
        self.assertTrue(info["active"], "an async notification starts a real main-agent turn")
        self.assertEqual(info["role"], "user")
        self.assertEqual(info["display_kind"], "internal_notification")
        self.assertEqual(info["turn_state"], "working")
        self.assertEqual(info["turn_trigger"], "internal_notification")
        self.assertFalse(info["human_message"], "internal notification is not the user sending a message")
        self.assertTrue(info["db_active"])
        self.assertNotEqual(info["turn_state"], "waiting_reply")

    def test_internal_notification_alone_is_active_turn_trigger(self) -> None:
        self.add("user", 1, display_kind="internal_notification")
        info = self.activity()
        self.assertTrue(info["active"])
        self.assertEqual(info["turn_trigger"], "internal_notification")
        self.assertFalse(info["human_message"])
        self.assertIsNotNone(info["last_at"])

    def test_gateway_active_even_when_latest_db_row_is_a_prior_stop(self) -> None:
        self.add("user", 20)
        self.add("assistant", 19, finish_reason="stop")
        self.write_gateway_state(active_agents=1, age=0)
        info = self.activity()
        self.assertFalse(info["db_active"])
        self.assertTrue(info["gateway_turn_active"])
        self.assertTrue(info["active"], "gateway processing a turn must keep the boss at its desk")
        self.assertEqual(info["active_source"], "gateway")
        self.assertEqual(info["turn_state"], "working")
        self.assertEqual(info["gateway"]["source"], "gateway_state")

    def test_gateway_idle_and_final_stop_makes_boss_idle(self) -> None:
        self.add("user", 20)
        self.add("assistant", 19, finish_reason="stop")
        self.write_gateway_state(active_agents=0, age=0)
        info = self.activity()
        self.assertFalse(info["db_active"])
        self.assertFalse(info["gateway_turn_active"])
        self.assertFalse(info["active"])
        self.assertEqual(info["turn_state"], "replied")

    def test_stale_gateway_state_does_not_pin_boss(self) -> None:
        self.add("user", 20)
        self.add("assistant", 19, finish_reason="stop")
        self.write_gateway_state(active_agents=1, age=bridge.GATEWAY_STATE_MAX_AGE + 30)
        info = self.activity()
        self.assertFalse(info["gateway_turn_active"])
        self.assertFalse(info["active"])
        self.assertFalse(info["gateway"]["fresh"])

    def test_gateway_socket_scopes_active_work_to_main_chat_turn(self) -> None:
        self.add("user", 20)
        self.add("assistant", 19, finish_reason="stop")
        # A background delegation or cron-like unit must NOT pin the boss.
        self.serve_gateway_once(
            {"active_agents": 1, "profile": "default", "active_work": [
                {"kind": "delegation", "delegation_id": "deleg_x", "session": "sa-1"}
            ]}
        )
        info = self.activity()
        self.assertFalse(info["gateway_turn_active"])
        self.assertFalse(info["active"])
        self.assertEqual(info["gateway"]["source"], "control_socket")

        # A default-profile chat turn must pin the boss even with a prior stop row.
        self.serve_gateway_once(
            {"active_agents": 1, "profile": "default", "active_work": [
                {"kind": "chat", "route": "agent:main:telegram:dm:7131338140", "session": "main"}
            ]}
        )
        info = self.activity()
        self.assertTrue(info["gateway_turn_active"])
        self.assertTrue(info["active"])
        self.assertEqual(info["active_source"], "gateway")
        self.assertEqual(len(info["gateway"]["turn_units"]), 1)

    def test_internal_notification_turn_while_gateway_active_stays_active(self) -> None:
        self.add("user", 20)
        self.add("assistant", 19, finish_reason="stop")
        self.add("user", 1, display_kind="internal_notification")
        self.add("assistant", 0.7, finish_reason="tool_calls")
        self.write_gateway_state(active_agents=1, age=0)
        info = self.activity()
        self.assertTrue(info["active"])
        self.assertTrue(info["db_active"])
        self.assertTrue(info["gateway_turn_active"])
        self.assertEqual(info["active_source"], "db+gateway")
        self.assertEqual(info["turn_state"], "working")
        # Final reply delivered + gateway idle flips it off immediately.
        self.add("assistant", 0.1, finish_reason="stop")
        self.write_gateway_state(active_agents=0, age=0)
        info = self.activity()
        self.assertFalse(info["active"])
        self.assertEqual(info["turn_state"], "replied")

    def test_interrupted_assistant_row_is_inactive(self) -> None:
        self.add("user", 30)
        self.add("assistant", 29, finish_reason=None, content="Operation interrupted.")
        info = self.activity()
        self.assertFalse(info["active"])
        self.assertEqual(info["turn_state"], "idle")

    def test_stale_unfinished_turn_is_capped(self) -> None:
        self.add("user", bridge.MAIN_CHAT_MAX_AGE + 10)
        info = self.activity()
        self.assertFalse(info["active"])
        self.assertEqual(info["turn_state"], "stale")

    def test_user_message_just_inside_max_age_is_active(self) -> None:
        self.add("user", bridge.MAIN_CHAT_MAX_AGE - 10)
        self.assertTrue(self.activity()["active"])

    def test_excluded_sessions_and_profiles_ignored(self) -> None:
        self.add("user", 20)
        self.add("assistant", 19, finish_reason="stop")
        # newer traffic from subagent/cron/session-meta/subagent-profile routes
        self.add("user", 1, session="cron-1")
        self.add("user", 1, session="sa-1")
        self.add("assistant", 0.5, session="sa-1", finish_reason="tool_calls")
        self.add("user", 0.8, session="prof-tech")
        info = self.activity()
        self.assertFalse(info["active"])
        self.assertEqual(info["session_id"], "main")

    def test_subagent_work_does_not_count_while_main_waits(self) -> None:
        self.add("user", 10)
        self.add("tool", 1, session="sa-1")
        self.add("assistant", 0.5, session="sa-1", finish_reason="tool_calls")
        self.assertTrue(self.activity()["active"])

    def test_newest_main_session_wins_across_sources(self) -> None:
        self.add("user", 20, session="main")
        self.add("assistant", 19, session="main", finish_reason="stop")
        self.add("user", 2, session="cli-main")
        info = self.activity()
        self.assertTrue(info["active"])
        self.assertEqual(info["source"], "cli")


class TaskStatusNormalizationTest(unittest.TestCase):
    """A finished session must never be reported as a still-running task."""

    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.db = self.home / "state.db"
        self.now = time.time()
        con = sqlite3.connect(self.db)
        con.executescript(MESSAGES_SCHEMA)
        con.execute(
            "create table session_model_usage (session_id TEXT, model TEXT, input_tokens INTEGER, "
            "output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_tokens INTEGER, "
            "reasoning_tokens INTEGER, api_calls INTEGER)"
        )
        con.execute(
            "insert into sessions(id, source, profile_name, model, started_at, ended_at, end_reason, "
            "api_call_count, tool_call_count, input_tokens, output_tokens, cache_read_tokens, "
            "cache_write_tokens, reasoning_tokens, estimated_cost_usd, cost_status, "
            "last_activity_at, last_activity_description, title) "
            "values('s1','subagent','default','m',1,?, 'stop', 1, 0, 10, 5, 0, 0, 0, 0.01, 'estimated', "
            "?, 'did work', 'title')",
            (self.now - 5, self.now - 5),
        )
        con.commit()
        con.close()
        self.source = bridge.HermesDataSource(self.home)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def add_row(self, subagent_id, state, *, ended, expires_at, outcome="completed", profile="technical"):
        import json

        rec = {
            "goal": "g",
            "route_request": {"profile": profile},
            "session_id": "s1",
            "outcome": outcome,
        }
        con = sqlite3.connect(self.db)
        con.execute(
            "insert into resumable_subagents(subagent_id, state, record_json, created_at, updated_at, expires_at) "
            "values(?,?,?,?,?,?)",
            (subagent_id, state, json.dumps(rec), self.now - 60, self.now - 5, expires_at),
        )
        con.commit()
        con.close()

    def collect_status(self, subagent_id: str) -> str:
        tasks = self.source.collect(self.now)
        for t in tasks:
            if t["id"] == subagent_id:
                return t["status"]
        self.fail(f"task {subagent_id} not collected")

    def test_session_ended_but_row_state_running_is_not_running(self) -> None:
        self.add_row("sa-0-a", "running", ended=True, expires_at=self.now + 3600, outcome="running")
        self.assertEqual(self.collect_status("sa-0-a"), "completed")

    def test_running_session_stays_running(self) -> None:
        con = sqlite3.connect(self.db)
        con.execute("update sessions set ended_at=NULL where id='s1'")
        con.commit()
        con.close()
        self.add_row("sa-0-b", "running", ended=False, expires_at=self.now + 3600, outcome="running")
        self.assertEqual(self.collect_status("sa-0-b"), "running")

    def test_past_expiry_reports_expired(self) -> None:
        con = sqlite3.connect(self.db)
        con.execute("update sessions set ended_at=NULL where id='s1'")
        con.commit()
        con.close()
        self.add_row("sa-0-c", "running", ended=False, expires_at=self.now - 5, outcome="running")
        self.assertEqual(self.collect_status("sa-0-c"), "expired")

    def test_unknown_outcome_is_not_running(self) -> None:
        self.add_row("sa-0-d", "completed", ended=True, expires_at=self.now + 3600, outcome="max_steps")
        self.assertEqual(self.collect_status("sa-0-d"), "completed")


class StubSource:
    """Minimal source stub for Bridge prune/delegate tests."""

    def __init__(self):
        self.tool_calls = 0

    def tool_events(self, task):
        return []

    def profile_routes(self):
        return [{"name": "technical", "description": "t"}]

    def profile_exists(self, name):
        return True

    def profile_model(self, name):
        return "m"


class StubBridge(bridge.Bridge):
    def __init__(self, state_path, history_path):
        self.events = []
        self.delegations = []
        old_hist = bridge.HISTORY_FILE
        bridge.HISTORY_FILE = history_path
        try:
            import typing

            super().__init__(
                state_path, typing.cast(bridge.HermesDataSource, StubSource()), hydrate=False
            )
        finally:
            bridge.HISTORY_FILE = old_hist

    def post_hook(self, payload):
        self.events.append(payload)
        return True

    def post_delegate(self, task, tokens, agent_id=None):
        self.delegations.append((str(task.get("id")), agent_id))
        return True


class BridgePruneTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.bridge = StubBridge(self.dir / "state.json", self.dir / "history.json")

    def tearDown(self):
        self.tmp.cleanup()

    def test_idle_prune_does_not_stop_profile_agent_with_new_running_task(self):
        b = self.bridge
        old = {
            "delegated": True,
            "completed": True,
            "completed_at": bridge.now_ts() - bridge.IDLE_LINGER - 10,
            "agent_id": "profile:technical",
            "stopped": False,
            "errored": False,
        }
        b.records["sa-old"] = old
        b.records["sa-new"] = {
            "delegated": True,
            "completed": False,
            "stopped": False,
            "errored": False,
            "agent_id": "profile:technical",
        }
        b._prune_idle({"profile:technical"}, {"profile:technical"})
        self.assertEqual(b.events, [], "must not idle an employee running a newer task")
        self.assertTrue(old["stopped"])

    def test_idle_prune_stops_unowned_completed_agent_after_linger(self):
        b = self.bridge
        rec = {
            "delegated": True,
            "completed": True,
            "completed_at": bridge.now_ts() - bridge.IDLE_LINGER - 10,
            "agent_id": "profile:quality",
            "stopped": False,
            "errored": False,
        }
        b.records["sa-q"] = rec
        b._prune_idle({"profile:quality"}, set())
        self.assertEqual(b.events, [{"event": "subagent_stop", "session_id": "profile:quality"}])
        self.assertTrue(rec["stopped"])

    def test_orphan_running_record_is_released(self):
        b = self.bridge
        rec = {
            "delegated": True,
            "completed": False,
            "stopped": False,
            "errored": False,
            "agent_id": "profile:technical",
        }
        b.records["sa-gone"] = rec
        b._prune_orphans({"sa-other"})
        self.assertEqual(b.events, [{"event": "subagent_stop", "session_id": "profile:technical"}])
        self.assertTrue(rec["stopped"])

    def test_orphan_prune_skips_completed_and_live(self):
        b = self.bridge
        done = {"delegated": True, "completed": True, "stopped": False, "errored": False}
        live = {"delegated": True, "completed": False, "stopped": False, "errored": False}
        b.records["sa-done"] = done
        b.records["sa-live"] = live
        b._prune_orphans({"sa-live"})
        self.assertEqual(b.events, [])
        self.assertFalse(done["stopped"])
        self.assertFalse(live["stopped"])

    def test_handle_running_redelegates_previously_finished_record(self):
        b = self.bridge
        rec = {
            "delegated": True,
            "completed": True,
            "completed_at": 123.0,
            "stopped": True,
            "errored": False,
            "agent_id": "profile:technical",
            "tool_cursor": 5,
            "last_tool_sig": ["a", "b"],
            "input_tokens": 0,
            "output_tokens": 0,
        }
        b.records["sa-resume"] = rec
        task = {
            "id": "sa-resume",
            "profile": "technical",
            "status": "running",
            "goal": "resumed work",
            "input_tokens": 1,
            "output_tokens": 2,
        }
        b._handle_running(task, rec, "profile:technical")
        self.assertEqual(b.delegations, [("sa-resume", "profile:technical")])
        self.assertTrue(rec["delegated"])
        self.assertFalse(rec["completed"])
        self.assertFalse(rec["stopped"])
        self.assertEqual(rec["tool_cursor"], 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
