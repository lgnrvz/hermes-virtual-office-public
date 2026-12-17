import type { CanonicalEventType, NormalizedHermesEvent } from '../src/types/hermes';
import type { OfficeStateStore } from './hermesBridge';

/**
 * ============================================================================
 * HERMES TASK DELEGATION ADAPTER
 * ============================================================================
 * Edit this single file to adapt Hermes Pixel Office to any custom Hermes
 * Agent runtime, hook runner, or `delegate_tool` event schema.
 *
 * Supported endpoints (consumed by the standalone Hermes bridge):
 *   1. POST /api/hermes/delegate  -> High-level orchestrator + subagent tasks
 *   2. POST /api/hermes/hook      -> Native Hermes lifecycle hook callbacks
 * ============================================================================
 */

export const HERMES_EVENT_ALIASES: Record<string, CanonicalEventType> = {
  // Spawn / session creation
  subagent_spawn: 'subagent_spawn',
  onsessionstart: 'subagent_spawn',
  session_start: 'subagent_spawn',
  subagent_start: 'subagent_spawn',
  spawn: 'subagent_spawn',
  agent_created: 'subagent_spawn',

  // Task delegation & execution start
  task_start: 'task_start',
  delegate_task: 'task_start',
  delegate_start: 'task_start',
  delegate_tool: 'task_start',
  agent_start: 'task_start',
  turn_start: 'task_start',
  pre_llm_call: 'task_start',
  task_assigned: 'task_start',

  // Tool invocations
  tool_call: 'tool_call',
  pre_tool_call: 'tool_call',
  post_tool_call: 'tool_call',
  tool_use: 'tool_call',

  // Token usage telemetry
  token_update: 'token_update',
  usage: 'token_update',
  llm_usage: 'token_update',

  // Errors & recovery
  error: 'error',
  on_error: 'error',
  tool_error: 'error',
  task_error: 'error',
  exception: 'error',
  recovery: 'recovery',
  on_recovery: 'recovery',
  recovering: 'recovery',
  retry: 'recovery',
  fix_start: 'recovery',

  // Task pause / wait / completion
  task_pause: 'task_pause',
  pause: 'task_pause',
  paused: 'task_pause',
  task_wait: 'task_wait',
  wait: 'task_wait',
  waiting: 'task_wait',
  awaiting_approval: 'task_wait',
  task_complete: 'task_complete',
  task_completed: 'task_complete',
  delegate_complete: 'task_complete',
  turn_end: 'task_complete',
  complete: 'task_complete',
  done: 'task_complete',

  // Subagent teardown
  subagent_stop: 'subagent_stop',
  subagentstop: 'subagent_stop',
  session_end: 'subagent_stop',
  terminate: 'subagent_stop',
  agent_terminated: 'subagent_stop',
};

export interface HermesDelegationItem {
  subagent_id?: string;
  session_id?: string;
  agent_id?: string;
  profile_name?: string;
  profile?: string;
  name?: string;
  role?: string;
  model?: string;
  task?: string;
  goal?: string;
  prompt?: string;
  tools?: string[];
  tool_name?: string;
  status?: 'spawn' | 'working' | 'tool_call' | 'error' | 'recovering' | 'paused' | 'waiting' | 'completed' | 'terminated';
  error?: string;
  input_tokens?: number;
  output_tokens?: number;
}

export interface HermesDelegationBatchPayload {
  orchestrator_id?: string;
  orchestrator_name?: string;
  orchestrator_model?: string;
  parent_session_id?: string;
  delegations?: HermesDelegationItem[];
  tasks?: HermesDelegationItem[];
  subagents?: HermesDelegationItem[];
}

function readOptionalString(
  raw: Record<string, unknown>,
  keys: string[]
): string | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function readOptionalNumber(
  raw: Record<string, unknown>,
  keys: string[]
): number | undefined {
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return val;
    }
  }
  return undefined;
}

/**
 * Normalizes a single Hermes hook or webhook JSON payload into the
 * internal CanonicalEventType structure consumed by OfficeStateStore.
 */
export function normalizeHermesPayload(
  raw: Record<string, unknown>
): NormalizedHermesEvent | null {
  const rawEvent = (
    readOptionalString(raw, ['event', 'type', 'hook_event', 'hook']) ?? ''
  ).toLowerCase();

  const agentId =
    readOptionalString(raw, [
      'session_id',
      'execution_id',
      'subagent_id',
      'agent_id',
      'agentId',
      'id',
    ]) ?? '';

  if (!rawEvent || !agentId) {
    return null;
  }

  const type: CanonicalEventType = HERMES_EVENT_ALIASES[rawEvent] ?? 'task_start';

  const profileName = readOptionalString(raw, [
    'profile_name',
    'profileName',
    'profile',
    'agent_name',
    'name',
  ]);
  const role = readOptionalString(raw, ['role']);
  const model = readOptionalString(raw, ['model', 'assigned_model', 'llm_model']);
  const task = readOptionalString(raw, ['task', 'goal', 'current_task', 'prompt', 'objective']);
  const toolName = readOptionalString(raw, ['tool_name', 'toolName', 'tool']);

  const tools = Array.isArray(raw.tools)
    ? raw.tools.map((t) => String(t)).filter(Boolean)
    : undefined;

  const inputTokens = readOptionalNumber(raw, ['input_tokens', 'inputTokens']);
  const outputTokens = readOptionalNumber(raw, ['output_tokens', 'outputTokens']);

  const rawDelta = raw.tokensDelta as Record<string, unknown> | undefined;
  const tokensDelta =
    rawDelta && typeof rawDelta === 'object'
      ? {
          input: typeof rawDelta.input === 'number' ? rawDelta.input : 0,
          output: typeof rawDelta.output === 'number' ? rawDelta.output : 0,
        }
      : typeof (raw.delta_input_tokens ?? raw.delta_output_tokens) === 'number'
        ? {
            input: Number(raw.delta_input_tokens ?? 0),
            output: Number(raw.delta_output_tokens ?? 0),
          }
        : undefined;

  const errorMessage = readOptionalString(raw, [
    'error',
    'error_message',
    'errorMessage',
    'message',
  ]);

  return {
    type,
    agentId,
    profileName,
    role,
    model,
    isOrchestrator: Boolean(
      raw.is_orchestrator ??
        raw.isOrchestrator ??
        (role && role.toLowerCase().includes('orchestrator'))
    ),
    task,
    toolName,
    tools,
    inputTokens,
    outputTokens,
    tokensDelta,
    errorMessage,
    source: 'hermes',
    timestamp: typeof raw.timestamp === 'number' ? raw.timestamp : Date.now(),
  };
}

/**
 * Translates high-level Hermes `delegate_tool` payloads (single or batch)
 * into ordered office events, ensuring the Hermes Orchestrator Boss sits at
 * the corner desk and visibly dispatches work to each subagent.
 */
export function adaptDelegationPayload(
  raw: Record<string, unknown>
): NormalizedHermesEvent[] {
  const now = typeof raw.timestamp === 'number' ? raw.timestamp : Date.now();
  const events: NormalizedHermesEvent[] = [];

  const orchestratorId =
    readOptionalString(raw, [
      'orchestrator_id',
      'parent_session_id',
      'parent_agent_id',
    ]) || 'hermes-orchestrator';

  const orchestratorName =
    readOptionalString(raw, ['orchestrator_name']) || 'Hermes';
  const orchestratorModel =
    readOptionalString(raw, ['orchestrator_model']) || 'nous-hermes-405b';

  const batchList = (raw.delegations ?? raw.tasks ?? raw.subagents) as
    | unknown[]
    | undefined;

  const items: Record<string, unknown>[] = Array.isArray(batchList)
    ? batchList.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    : [raw];

  if (items.length === 0) return events;

  // Ensure the Boss Orchestrator exists in the office corner
  events.push({
    type: 'subagent_spawn',
    agentId: orchestratorId,
    profileName: orchestratorName,
    role: 'Boss · Task Orchestrator',
    model: orchestratorModel,
    isOrchestrator: true,
    source: 'hermes',
    timestamp: now,
  });

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const subagentId =
      readOptionalString(item, [
        'subagent_id',
        'session_id',
        'agent_id',
        'agentId',
        'id',
      ]) ?? '';
    if (!subagentId) continue;

    const status = (readOptionalString(item, ['status']) ?? 'working').toLowerCase();
    const profileName = readOptionalString(item, [
      'profile_name',
      'profileName',
      'profile',
      'agent_name',
      'name',
    ]);
    const role = readOptionalString(item, ['role']) || 'Hermes Subagent';
    const model = readOptionalString(item, ['model', 'assigned_model', 'llm_model']);
    const task = readOptionalString(item, ['task', 'goal', 'prompt', 'objective']);
    const toolName = readOptionalString(item, ['tool_name', 'toolName', 'tool']);
    const tools = Array.isArray(item.tools)
      ? item.tools.map((t) => String(t)).filter(Boolean)
      : undefined;
    const inputTokens = readOptionalNumber(item, ['input_tokens', 'inputTokens']);
    const outputTokens = readOptionalNumber(item, ['output_tokens', 'outputTokens']);
    const errorMessage = readOptionalString(item, ['error', 'error_message', 'message']);

    const statusToType: Record<string, CanonicalEventType> = {
      spawn: 'subagent_spawn',
      working: 'task_start',
      tool_call: 'tool_call',
      error: 'error',
      recovering: 'recovery',
      recovery: 'recovery',
      paused: 'task_pause',
      waiting: 'task_wait',
      completed: 'task_complete',
      complete: 'task_complete',
      terminated: 'subagent_stop',
    };

    const type: CanonicalEventType = statusToType[status] ?? 'task_start';

    events.push({
      type,
      agentId: subagentId,
      profileName,
      role,
      model,
      isOrchestrator: false,
      task,
      toolName,
      tools,
      inputTokens,
      outputTokens,
      errorMessage,
      source: 'hermes',
      timestamp: now + i,
    });
  }

  return events;
}

/**
 * Applies either raw hook events (`/api/hermes/hook`) or high-level delegation
 * payloads (`/api/hermes/delegate`) to OfficeStateStore.
 */
export function processHermesWebhookPayload(
  store: OfficeStateStore,
  body: unknown,
  kind: 'event' | 'delegate' = 'event'
): number {
  const entries = Array.isArray(body) ? body : [body];
  let processed = 0;

  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;

    const normalizedList =
      kind === 'delegate'
        ? adaptDelegationPayload(obj)
        : (() => {
            const single = normalizeHermesPayload(obj);
            return single ? [single] : [];
          })();

    for (const evt of normalizedList) {
      // Skip duplicate spawn event when orchestrator already exists on floor
      if (evt.isOrchestrator && evt.type === 'subagent_spawn' && store.getAgent(evt.agentId)) {
        continue;
      }
      store.applyEvent(evt);
      if (evt.type === 'task_complete') {
        setTimeout(() => store.settleCompletedAgent(evt.agentId), 3200);
      }
      processed++;
    }
  }

  return processed;
}
