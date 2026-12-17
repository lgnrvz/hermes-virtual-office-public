# Hermes Agent Task Delegation Integration Guide

Hermes Pixel Office normally receives live data from the standalone bridge ([`bridge/hermes_office_bridge.py`](bridge/hermes_office_bridge.py)). If you want to push events from your own code or a custom Hermes wrapper instead, the mapping lives in **one adapter file**:

- **`server/hermesDelegationAdapter.ts`** — maps incoming Hermes hook names, field aliases, and `delegate_tool` batches into office events.

---

## 1. High-Level Delegation Endpoint (Recommended)

Send task delegations from the boss agent directly to:

```
POST /api/hermes/delegate
Content-Type: application/json
```

### Single Subagent Task Delegation

When this request arrives:
1. The office is always **Live** (no mock/sandbox mode).
2. `Hermes` (the boss) spawns at the corner boss desk (if not already present).
3. The subagent spawns, receives an open workstation, walks to its desk, and starts working while the Boss displays a golden delegation arc. For the standalone bridge the `subagent_id` is `profile:<name>` (the profile's permanent employee) or `worker:<task id>` for extra concurrent tasks.

```json
{
  "orchestrator_id": "hermes-main",
  "orchestrator_name": "Hermes",
  "subagent_id": "sub-research-01",
  "profile_name": "Researcher",
  "role": "Docs & API Explorer",
  "model": "nous-hermes-3-70b",
  "task": "auditing webhook payload contracts",
  "tools": ["web_search", "read_file"],
  "status": "working"
}
```

### Parallel `delegate_tool` Batch Delegation

To dispatch multiple subagents from one orchestrator call:

```json
{
  "orchestrator_id": "hermes-main",
  "delegations": [
    {
      "subagent_id": "sub-arch-01",
      "profile_name": "Architect",
      "model": "nous-hermes-405b",
      "task": "designing schema migration",
      "status": "working"
    },
    {
      "subagent_id": "sub-test-02",
      "profile_name": "TestRunner",
      "model": "hermes-3-8b",
      "task": "running integration suite",
      "status": "working"
    }
  ]
}
```

Supported `status` values on `/api/hermes/delegate`:
`spawn`, `working`, `tool_call`, `error`, `recovering`, `paused`, `waiting`, `completed`, `terminated`.

---

## 2. Native Hermes Hook Endpoint

Forward native Hermes lifecycle hooks to:

```
POST /api/hermes/hook
Content-Type: application/json
```

Accepts either a single JSON object or an array of event objects:

```json
{
  "event": "pre_tool_call",
  "session_id": "sub-research-01",
  "profile_name": "Researcher",
  "tool_name": "grep_search",
  "input_tokens": 840,
  "output_tokens": 190
}
```

### Recognized Event Aliases (`HERMES_EVENT_ALIASES`)

| Canonical Event | Accepted Hermes Event / Hook Names |
|---|---|
| `subagent_spawn` | `onsessionstart`, `session_start`, `subagent_spawn`, `subagent_start`, `spawn` |
| `task_start` | `task_start`, `delegate_task`, `delegate_start`, `delegate_tool`, `agent_start`, `turn_start` |
| `tool_call` | `tool_call`, `pre_tool_call`, `post_tool_call`, `tool_use` |
| `token_update` | `token_update`, `usage`, `llm_usage` |
| `error` | `error`, `on_error`, `tool_error`, `task_error`, `exception` |
| `recovery` | `recovery`, `on_recovery`, `recovering`, `retry`, `fix_start` |
| `task_pause` | `task_pause`, `pause`, `paused` |
| `task_wait` | `task_wait`, `wait`, `waiting`, `awaiting_approval` |
| `task_complete` | `task_complete`, `task_completed`, `delegate_complete`, `turn_end`, `complete` |
| `subagent_stop` | `subagent_stop`, `subagentstop`, `session_end`, `terminate` |

---

## 3. Customizing Field Mapping

Open `server/hermesDelegationAdapter.ts` to:
- Add new hook aliases to `HERMES_EVENT_ALIASES`.
- Map custom field names from your Hermes wrapper inside `normalizeHermesPayload(...)` or `adaptDelegationPayload(...)`.
