export type TaskStatus =
  | 'idle'
  | 'working'
  | 'error'
  | 'recovering'
  | 'completed'
  | 'paused'
  | 'waiting';

export type CharacterFSMState =
  | 'IDLE'
  | 'WALKING'
  | 'INTERACTING'
  | 'EATING'
  | 'DRINKING'
  | 'USING_BATHROOM'
  | 'SITTING'
  | 'WORKING'
  | 'ERROR'
  | 'RECOVERING'
  | 'CELEBRATING'
  | 'LEAVING';

export type EventSourceType = 'hermes' | 'system';

export interface CompletedTaskRecord {
  id: string;
  agentId: string;
  profileName: string;
  model: string;
  source: 'hermes';
  task: string;
  startedAt: number;
  completedAt: number;
  durationMs: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  errorsCount: number;
  recoveryCount: number;
  status: 'completed' | 'terminated';
}

export interface SubagentProfile {
  id: string;
  profileName: string;
  role: string;
  model: string;
  source: 'hermes';
  appearanceSeed: number;
  assignedDeskId: number | null;
  isOrchestrator?: boolean;
  delegatedCount?: number;
  lastDelegatedAt?: number | null;
  status: TaskStatus;
  currentTask: string | null;
  taskStartTime: number | null;
  lastError: string | null;
  currentTools: string[];
  totalToolCalls: number;
  inputTokens: number;
  outputTokens: number;
  errorsCount: number;
  recoveryCount: number;
  completedTasks: CompletedTaskRecord[];
  spawnedAt: number;
  lastUpdatedAt: number;
}

export type ActivityEventType =
  | 'spawn'
  | 'task_start'
  | 'tool_call'
  | 'error'
  | 'recovery'
  | 'complete'
  | 'pause'
  | 'wait'
  | 'terminate'
  | 'system';

export interface ActivityLogEntry {
  id: string;
  timestamp: number;
  agentId?: string;
  agentName?: string;
  type: ActivityEventType;
  message: string;
  source: EventSourceType;
}

/* ------------------------------------------------------------------------- */
/* Hermes task records (built by the standalone Hermes -> office bridge)      */
/* ------------------------------------------------------------------------- */

export type HermesTaskStatus =
  | 'running'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'cancelled'
  | 'expired';

export interface HermesTaskEvent {
  time: string;
  kind: string;
  text: string;
}

export interface HermesTaskFile {
  name: string;
  path: string;
  size: number;
  mtime: number;
  download_url: string;
}

export interface HermesTaskSummary {
  id: string;
  profile: string;
  description?: string;
  goal: string;
  status: HermesTaskStatus;
  state?: string;
  model: string;
  started_at: number | null;
  ended_at: number | null;
  duration: number | null;
  updated_at?: number | null;
  session_id?: string;
  delegation_id?: string;
  task_index?: number | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  api_calls: number;
  tool_calls: number;
  cost: number | null;
  cost_status?: string;
  last_activity?: { time: string; kind: string; text: string } | null;
  result?: string;
  toolsets?: string[];
  end_reason?: string;
}

export interface HermesTaskDetail extends HermesTaskSummary {
  context?: string;
  prompt?: string;
  events?: HermesTaskEvent[];
  transcript_source?: string;
  log_path?: string | null;
  files?: HermesTaskFile[];
}

export interface SubagentRosterEntry {
  name: string;
  description: string;
  model: string;
  status: 'working' | 'idle' | 'offline';
  activeTasks: number;
  activeTaskId: string | null;
  activeGoal: string | null;
  /** Epoch seconds when the profile's active task started (null when idle). */
  activeStartedAt?: number | null;
  totalTasks: number;
  tokens: number;
  cost: number | null;
}

export interface OrchestratorInfo {
  id: string;
  name: string;
  model: string;
}

export interface OfficeTotals {
  running: number;
  tasks: number;
  history: number;
  tokens: number;
  cost: number | null;
}

export interface UsdPhpInfo {
  rate: number;
  currency?: string;
  source?: string;
  updated?: string;
  stale?: boolean;
  fetched_at?: number;
}

export interface BossBehaviorFlags {
  mainChatActive?: boolean;
  mainChatLastAt?: number | null;
  mainChatWindow?: number;
  mainChatTurnState?: string | null;
  mainChatTurnSource?: string | null;
  mainChatDbActive?: boolean;
  mainChatGatewayActive?: boolean;
  mainChatGatewayActiveAgents?: number | null;
  mainChatGatewaySource?: string | null;
  mainChatGatewayState?: string | null;
  activeSubagentTasks?: number;
  busy?: boolean;
  roaming?: boolean;
}

export interface MainChatState {
  active?: boolean;
  db_active?: boolean;
  gateway_turn_active?: boolean;
  active_source?: string;
  last_at?: number | null;
  age?: number | null;
  window?: number;
  session_id?: string | null;
  source?: string;
  turn_state?: string | null;
  turn_trigger?: string | null;
  human_message?: boolean;
  gateway?: {
    source?: string;
    profile?: string;
    main_active?: boolean;
    active_agents?: number;
    gateway_active?: boolean;
    gateway_state?: string | null;
    turn_units?: Array<{
      kind?: string;
      route?: string | null;
      session?: string | null;
      elapsed_s?: number | null;
      waiting_for_user?: boolean;
    }>;
  };
}

export interface SyncPayload {
  now?: number;
  roster?: SubagentRosterEntry[];
  orchestrator?: OrchestratorInfo;
  tasks?: HermesTaskSummary[];
  active?: HermesTaskSummary[];
  history?: HermesTaskSummary[];
  totals?: OfficeTotals;
  usd_php?: UsdPhpInfo;
  usdPhp?: UsdPhpInfo;
  main_chat?: MainChatState;
  boss?: BossBehaviorFlags;
  mainChatActive?: boolean;
  mainChatLastAt?: number | null;
  bossBusy?: boolean;
}

export interface OfficeMetrics {
  activeCount: number;
  workingCount: number;
  idleCount: number;
  errorCount: number;
  completedCount: number;
  activeModels: string[];
}

export interface OfficeSnapshot {
  hermesConnected: boolean;
  lastHermesEventAt: number | null;
  agents: SubagentProfile[];
  metrics: OfficeMetrics;
  roster: SubagentRosterEntry[];
  activeTasks: HermesTaskSummary[];
  taskHistory: HermesTaskSummary[];
  totals: OfficeTotals;
  usdPhp: UsdPhpInfo | null;
  /** True while the user is chatting with Hermes (main-profile turn in flight). */
  mainChatActive?: boolean;
  /** Epoch seconds of the latest main-profile user/assistant message. */
  mainChatLastAt?: number | null;
  /** Recency window (seconds) for mainChatActive. */
  mainChatWindow?: number;
  /** Durable DB turn state / overall main-chat turn state. */
  mainChatTurnState?: string | null;
  /** Which source kept the boss at its desk: db, gateway, db+gateway, none. */
  mainChatTurnSource?: string | null;
  /** Latest main-profile DB row is an in-flight turn. */
  mainChatDbActive?: boolean;
  /** Gateway reports the main profile agent processing a turn. */
  mainChatGatewayActive?: boolean;
  /** Gateway active_agents count (profile-scoped when control socket answers). */
  mainChatGatewayActiveAgents?: number | null;
  /** Gateway signal provenance: control_socket, gateway_state or none. */
  mainChatGatewaySource?: string | null;
  /** Gateway lifecycle state from gateway_state.json. */
  mainChatGatewayState?: string | null;
  /** True while the boss must stay seated: main chat active OR tasks running. */
  bossBusy?: boolean;
  now: number;
}

export type CanonicalEventType =
  | 'subagent_spawn'
  | 'task_start'
  | 'tool_call'
  | 'token_update'
  | 'error'
  | 'recovery'
  | 'task_complete'
  | 'task_pause'
  | 'task_wait'
  | 'subagent_stop';

export interface NormalizedHermesEvent {
  type: CanonicalEventType;
  agentId: string;
  profileName?: string;
  role?: string;
  model?: string;
  isOrchestrator?: boolean;
  task?: string;
  toolName?: string;
  tools?: string[];
  inputTokens?: number;
  outputTokens?: number;
  tokensDelta?: { input?: number; output?: number };
  errorMessage?: string;
  source: 'hermes';
  timestamp: number;
}

export type WsServerMessage =
  | { type: 'snapshot'; payload: OfficeSnapshot }
  | {
      type: 'event';
      payload: {
        snapshot: OfficeSnapshot;
        log?: ActivityLogEntry;
        lastEvent?: NormalizedHermesEvent;
      };
    };
