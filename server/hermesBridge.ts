import type {
  ActivityLogEntry,
  CompletedTaskRecord,
  HermesTaskSummary,
  NormalizedHermesEvent,
  OfficeMetrics,
  OfficeSnapshot,
  OfficeTotals,
  OrchestratorInfo,
  SubagentProfile,
  SubagentRosterEntry,
  SyncPayload,
  UsdPhpInfo,
} from '../src/types/hermes';

const MAX_DESKS = 8;
const MAX_HISTORY_ITEMS = 200;
const PROFILE_AGENT_PREFIX = 'profile:';

const EMPTY_TOTALS: OfficeTotals = { running: 0, tasks: 0, history: 0, tokens: 0, cost: null };

function isPersistentAgentId(id: string): boolean {
  return id.startsWith(PROFILE_AGENT_PREFIX);
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function cleanSummary(raw: HermesTaskSummary): HermesTaskSummary {
  return {
    id: raw.id,
    profile: raw.profile,
    description: raw.description,
    goal: raw.goal,
    status: raw.status,
    state: raw.state,
    model: raw.model,
    started_at: raw.started_at ?? null,
    ended_at: raw.ended_at ?? null,
    duration: raw.duration ?? null,
    updated_at: raw.updated_at ?? null,
    session_id: raw.session_id,
    delegation_id: raw.delegation_id,
    task_index: raw.task_index ?? null,
    input_tokens: Number(raw.input_tokens || 0),
    output_tokens: Number(raw.output_tokens || 0),
    cache_read_tokens: Number(raw.cache_read_tokens || 0),
    cache_write_tokens: Number(raw.cache_write_tokens || 0),
    reasoning_tokens: Number(raw.reasoning_tokens || 0),
    total_tokens: Number(raw.total_tokens || 0),
    api_calls: Number(raw.api_calls || 0),
    tool_calls: Number(raw.tool_calls || 0),
    cost: raw.cost === null || raw.cost === undefined ? null : Number(raw.cost),
    cost_status: raw.cost_status,
    last_activity: raw.last_activity ?? null,
    result: raw.result,
    toolsets: raw.toolsets,
    end_reason: raw.end_reason,
  };
}

function sortActive(tasks: HermesTaskSummary[]): HermesTaskSummary[] {
  return [...tasks].sort((a, b) => (b.started_at || 0) - (a.started_at || 0));
}

function sortHistory(tasks: HermesTaskSummary[]): HermesTaskSummary[] {
  return [...tasks].sort(
    (a, b) => (b.ended_at || b.started_at || 0) - (a.ended_at || a.started_at || 0)
  );
}

/**
 * Live-only office state store. Hermes subagents appear on the floor through
 * real lifecycle events pushed by the standalone Hermes bridge; the bridge
 * also pushes the full task roster/totals via applySync().
 */
export class OfficeStateStore {
  private hermesConnected = false;
  private lastHermesEventAt: number | null = null;
  private agents = new Map<string, SubagentProfile>();
  private completedHistory: CompletedTaskRecord[] = [];
  private roster: SubagentRosterEntry[] = [];
  private orchestrator: OrchestratorInfo | null = null;
  private activeTasks: HermesTaskSummary[] = [];
  private taskHistory: HermesTaskSummary[] = [];
  private totals: OfficeTotals = { ...EMPTY_TOTALS };
  private usdPhp: UsdPhpInfo | null = null;
  private mainChatActive = false;
  private mainChatLastAt: number | null = null;
  private mainChatWindow = 150;
  private mainChatTurnState: string | null = null;
  private mainChatTurnSource: string | null = null;
  private mainChatDbActive = false;
  private mainChatGatewayActive = false;
  private mainChatGatewayActiveAgents: number | null = null;
  private mainChatGatewaySource: string | null = null;
  private mainChatGatewayState: string | null = null;
  private bossBusy = false;
  private now = Date.now();
  private listeners = new Set<
    (snapshot: OfficeSnapshot, log?: ActivityLogEntry, lastEvent?: NormalizedHermesEvent) => void
  >();

  getBossBusy(): boolean {
    return this.bossBusy;
  }

  getMainChatActive(): boolean {
    return this.mainChatActive;
  }

  subscribe(
    fn: (
      snapshot: OfficeSnapshot,
      log?: ActivityLogEntry,
      lastEvent?: NormalizedHermesEvent
    ) => void
  ): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(lastEvent?: NormalizedHermesEvent) {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap, undefined, lastEvent);
    }
  }

  getAgents(): SubagentProfile[] {
    return Array.from(this.agents.values());
  }

  getAgent(id: string): SubagentProfile | undefined {
    return this.agents.get(id);
  }

  private findAvailableDeskId(): number | null {
    const occupied = new Set<number>();
    for (const agent of this.agents.values()) {
      if (agent.assignedDeskId !== null) {
        occupied.add(agent.assignedDeskId);
      }
    }
    for (let desk = 1; desk <= MAX_DESKS; desk++) {
      if (!occupied.has(desk)) return desk;
    }
    return null;
  }

  /**
   * Every Hermes delegation profile is a permanent office employee: stable
   * agent id `profile:<name>`, stable desk, idle when it has no task. The
   * boss/orchestrator is permanent too.
   */
  private ensurePersistentAgents() {
    const now = Date.now();
    this.roster.forEach((entry, index) => {
      const id = `${PROFILE_AGENT_PREFIX}${entry.name}`;
      let agent = this.agents.get(id);
      if (!agent) {
        const wantDesk = index + 1;
        const occupied = new Set<number>();
        for (const a of this.agents.values()) {
          if (a.assignedDeskId !== null) occupied.add(a.assignedDeskId);
        }
        agent = {
          id,
          profileName: entry.name,
          role: entry.description || 'Hermes Subagent',
          model: entry.model || 'hermes',
          source: 'hermes',
          appearanceSeed: hashString(id),
          assignedDeskId: occupied.has(wantDesk) ? this.findAvailableDeskId() : wantDesk,
          isOrchestrator: false,
          status: 'idle',
          currentTask: null,
          taskStartTime: null,
          lastError: null,
          currentTools: [],
          totalToolCalls: 0,
          inputTokens: 0,
          outputTokens: 0,
          errorsCount: 0,
          recoveryCount: 0,
          completedTasks: [],
          spawnedAt: now,
          lastUpdatedAt: now,
        };
        this.agents.set(id, agent);
      } else {
        if (entry.description) agent.role = entry.description;
        if (entry.model) agent.model = entry.model;
      }
      agent.lastUpdatedAt = now;

      // Roster is authoritative between lifecycle events: working when the
      // profile has a running task, idle (not despawned) otherwise.
      if (entry.status === 'working') {
        if (agent.status === 'idle' || agent.status === 'completed' || agent.status === 'error') {
          agent.status = 'working';
          agent.lastError = null;
          agent.currentTools = [];
          agent.currentTask = agent.currentTask || entry.activeGoal || 'Executing delegated task';
          agent.taskStartTime =
            entry.activeStartedAt && entry.activeStartedAt > 0
              ? Math.round(entry.activeStartedAt * 1000)
              : agent.taskStartTime ?? now;
        }
      } else if (agent.status === 'working') {
        agent.status = 'idle';
        agent.currentTask = null;
        agent.taskStartTime = null;
        agent.currentTools = [];
        agent.lastError = null;
      }
    });

    const orch = this.orchestrator || {
      id: 'hermes-main',
      name: 'Hermes',
      model: 'hermes',
    };
    let boss = this.agents.get(orch.id);
    if (!boss) {
      boss = {
        id: orch.id,
        profileName: orch.name || 'Hermes',
        role: 'Boss · Task Orchestrator',
        model: orch.model || 'hermes',
        source: 'hermes',
        appearanceSeed: hashString(orch.id),
        assignedDeskId: 0,
        isOrchestrator: true,
        delegatedCount: 0,
        lastDelegatedAt: null,
        status: 'idle',
        currentTask: null,
        taskStartTime: null,
        lastError: null,
        currentTools: [],
        totalToolCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        errorsCount: 0,
        recoveryCount: 0,
        completedTasks: [],
        spawnedAt: now,
        lastUpdatedAt: now,
      };
      this.agents.set(orch.id, boss);
    } else {
      if (orch.name) boss.profileName = orch.name;
      if (orch.model) boss.model = orch.model;
    }
    this.refreshBossStatus();
  }

  /**
   * Boss policy: Hermes stays seated/working at the corner desk whenever any
   * subagent task is running OR the user is chatting with Hermes (main-profile
   * turn in flight). With no active tasks and no main chat it is idle, so the
   * simulation wanders it around the office like any other idle employee.
   */
  private refreshBossStatus() {
    const boss = Array.from(this.agents.values()).find((a) => a.isOrchestrator);
    if (!boss) return;
    const running = this.activeTasks.length;
    const chat = this.mainChatActive;
    const busy = chat || running > 0;
    this.bossBusy = busy;
    const now = Date.now();
    boss.lastUpdatedAt = now;
    if (busy) {
      boss.status = 'working';
      boss.lastError = null;
      boss.currentTask = chat
        ? running > 0
          ? `chatting with user · ${running} task${running === 1 ? '' : 's'} running`
          : 'chatting with user'
        : 'orchestrating workforce';
      boss.taskStartTime = boss.taskStartTime ?? now;
    } else if (boss.status !== 'idle') {
      boss.status = 'idle';
      boss.currentTask = null;
      boss.taskStartTime = null;
      boss.currentTools = [];
      boss.lastError = null;
    }
  }

  /**
   * Apply the roster / task / totals snapshot pushed by the Hermes bridge
   * (also used at boot to seed from the bridge's shared tasks.json).
   */
  applySync(payload: Partial<SyncPayload>): OfficeSnapshot {
    if (!payload || typeof payload !== 'object') return this.getSnapshot();

    if (typeof payload.now === 'number' && payload.now > 0) {
      // bridge timestamps are epoch seconds
      this.now = payload.now > 1e12 ? payload.now : Math.round(payload.now * 1000);
    }

    if (payload.orchestrator && typeof payload.orchestrator === 'object' && payload.orchestrator.id) {
      this.orchestrator = {
        id: String(payload.orchestrator.id),
        name: String(payload.orchestrator.name || 'Hermes'),
        model: String(payload.orchestrator.model || 'hermes'),
      };
    }

    // Main-chat / boss flags from the bridge (also accept nested main_chat/boss)
    const bossPayload = (payload.boss && typeof payload.boss === 'object' ? payload.boss : null) as
      | {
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
          busy?: boolean;
        }
      | null;
    const mcPayload = (payload.main_chat && typeof payload.main_chat === 'object' ? payload.main_chat : null) as
      | {
          active?: boolean;
          db_active?: boolean;
          gateway_turn_active?: boolean;
          active_source?: string;
          turn_state?: string | null;
          last_at?: number | null;
          window?: number;
          gateway?: {
            source?: string;
            active_agents?: number;
            gateway_state?: string | null;
          };
        }
      | null;
    const chatFlag =
      typeof payload.mainChatActive === 'boolean'
        ? payload.mainChatActive
        : typeof bossPayload?.mainChatActive === 'boolean'
          ? bossPayload.mainChatActive
          : typeof mcPayload?.active === 'boolean'
            ? mcPayload.active
            : undefined;
    if (typeof chatFlag === 'boolean') this.mainChatActive = chatFlag;
    const chatLast =
      typeof payload.mainChatLastAt === 'number'
        ? payload.mainChatLastAt
        : typeof bossPayload?.mainChatLastAt === 'number'
          ? bossPayload.mainChatLastAt
          : typeof mcPayload?.last_at === 'number'
            ? mcPayload.last_at
            : undefined;
    if (typeof chatLast === 'number') this.mainChatLastAt = chatLast;
    const chatWindow =
      typeof bossPayload?.mainChatWindow === 'number'
        ? bossPayload.mainChatWindow
        : typeof mcPayload?.window === 'number'
          ? mcPayload.window
          : undefined;
    if (typeof chatWindow === 'number' && chatWindow > 0) this.mainChatWindow = chatWindow;

    const turnState =
      typeof bossPayload?.mainChatTurnState === 'string'
        ? bossPayload.mainChatTurnState
        : typeof mcPayload?.turn_state === 'string'
          ? mcPayload.turn_state
          : null;
    if (turnState !== null) this.mainChatTurnState = turnState;
    const turnSource =
      typeof bossPayload?.mainChatTurnSource === 'string'
        ? bossPayload.mainChatTurnSource
        : typeof mcPayload?.active_source === 'string'
          ? mcPayload.active_source
          : null;
    if (turnSource !== null) this.mainChatTurnSource = turnSource;
    const dbActive =
      typeof bossPayload?.mainChatDbActive === 'boolean'
        ? bossPayload.mainChatDbActive
        : typeof mcPayload?.db_active === 'boolean'
          ? mcPayload.db_active
          : undefined;
    if (typeof dbActive === 'boolean') this.mainChatDbActive = dbActive;
    const gatewayActive =
      typeof bossPayload?.mainChatGatewayActive === 'boolean'
        ? bossPayload.mainChatGatewayActive
        : typeof mcPayload?.gateway_turn_active === 'boolean'
          ? mcPayload.gateway_turn_active
          : undefined;
    if (typeof gatewayActive === 'boolean') this.mainChatGatewayActive = gatewayActive;
    const gatewayAgents =
      typeof bossPayload?.mainChatGatewayActiveAgents === 'number'
        ? bossPayload.mainChatGatewayActiveAgents
        : typeof mcPayload?.gateway?.active_agents === 'number'
          ? mcPayload.gateway.active_agents
          : undefined;
    if (typeof gatewayAgents === 'number') this.mainChatGatewayActiveAgents = gatewayAgents;
    const gatewaySource =
      typeof bossPayload?.mainChatGatewaySource === 'string'
        ? bossPayload.mainChatGatewaySource
        : typeof mcPayload?.gateway?.source === 'string'
          ? mcPayload.gateway.source
          : undefined;
    if (typeof gatewaySource === 'string') this.mainChatGatewaySource = gatewaySource;
    const gatewayState =
      typeof bossPayload?.mainChatGatewayState === 'string'
        ? bossPayload.mainChatGatewayState
        : typeof mcPayload?.gateway?.gateway_state === 'string'
          ? mcPayload.gateway.gateway_state
          : undefined;
    if (typeof gatewayState === 'string') this.mainChatGatewayState = gatewayState;

    if (Array.isArray(payload.roster)) {
      this.roster = payload.roster
        .filter((r) => r && typeof r === 'object' && r.name)
        .map((r) => ({
          name: String(r.name),
          description: String(r.description || ''),
          model: String(r.model || ''),
          status: r.status === 'working' ? 'working' : r.status === 'offline' ? 'offline' : 'idle',
          activeTasks: Number(r.activeTasks || 0),
          activeTaskId: r.activeTaskId ?? null,
          activeGoal: r.activeGoal ?? null,
          activeStartedAt: r.activeStartedAt ?? null,
          totalTasks: Number(r.totalTasks || 0),
          tokens: Number(r.tokens || 0),
          cost: r.cost === null || r.cost === undefined ? null : Number(r.cost),
        }));
    }

    const incoming = Array.isArray(payload.tasks)
      ? payload.tasks
      : [...(payload.active || []), ...(payload.history || [])];
    if (Array.isArray(payload.tasks) || Array.isArray(payload.active) || Array.isArray(payload.history)) {
      const cleaned = incoming
        .filter((t) => t && typeof t === 'object' && t.id)
        .map((t) => cleanSummary(t as HermesTaskSummary));
      const uniq = new Map<string, HermesTaskSummary>();
      for (const t of cleaned) uniq.set(t.id, t);
      const all = Array.from(uniq.values());
      this.activeTasks = sortActive(all.filter((t) => t.status === 'running'));
      this.taskHistory = sortHistory(all.filter((t) => t.status !== 'running')).slice(
        0,
        MAX_HISTORY_ITEMS
      );
    }

    if (payload.totals && typeof payload.totals === 'object') {
      const t = payload.totals;
      this.totals = {
        running: Number(t.running || 0),
        tasks: Number(t.tasks || 0),
        history: Number(t.history || 0),
        tokens: Number(t.tokens || 0),
        cost: t.cost === null || t.cost === undefined ? null : Number(t.cost),
      };
    }

    const rate = payload.usd_php ?? payload.usdPhp;
    if (rate && typeof rate === 'object' && Number(rate.rate) > 0) {
      this.usdPhp = {
        rate: Number(rate.rate),
        currency: rate.currency || 'PHP',
        source: rate.source || '',
        updated: rate.updated || '',
        stale: Boolean(rate.stale),
        fetched_at: rate.fetched_at,
      };
    }

    this.hermesConnected = true;
    this.ensurePersistentAgents();
    this.emit();
    return this.getSnapshot();
  }

  applyEvent(event: NormalizedHermesEvent): OfficeSnapshot {
    this.hermesConnected = true;
    this.lastHermesEventAt = event.timestamp;

    let agent = this.agents.get(event.agentId);

    if (!agent && event.type !== 'subagent_stop') {
      const isProfileEmployee = isPersistentAgentId(event.agentId);
      const profileName =
        event.profileName ||
        (isProfileEmployee
          ? event.agentId.slice(PROFILE_AGENT_PREFIX.length)
          : `Subagent-${event.agentId.slice(0, 6)}`);
      const isBoss = Boolean(event.isOrchestrator);
      const rosterIndex = this.roster.findIndex((r) => r.name === profileName);
      const profileDesk =
        rosterIndex >= 0 && rosterIndex + 1 <= MAX_DESKS ? rosterIndex + 1 : null;
      agent = {
        id: event.agentId,
        profileName,
        role:
          event.role ||
          (isBoss
            ? 'Boss · Task Orchestrator'
            : (this.roster.find((r) => r.name === profileName)?.description ?? 'Hermes Subagent')),
        model: event.model || 'hermes-unspecified',
        source: 'hermes',
        appearanceSeed: hashString(event.agentId + profileName),
        assignedDeskId: isBoss
          ? 0
          : isProfileEmployee
            ? profileDesk ?? this.findAvailableDeskId()
            : this.findAvailableDeskId(),
        isOrchestrator: isBoss,
        delegatedCount: isBoss ? 0 : undefined,
        lastDelegatedAt: isBoss ? null : undefined,
        status: 'idle',
        currentTask: null,
        taskStartTime: null,
        lastError: null,
        currentTools: [],
        totalToolCalls: 0,
        inputTokens: 0,
        outputTokens: 0,
        errorsCount: 0,
        recoveryCount: 0,
        completedTasks: [],
        spawnedAt: event.timestamp,
        lastUpdatedAt: event.timestamp,
      };
      this.agents.set(agent.id, agent);

      if (event.type === 'subagent_spawn') {
        this.emit(event);
        return this.getSnapshot();
      }
    }

    if (!agent) {
      return this.getSnapshot();
    }

    // Update optional metadata if provided
    if (event.profileName) agent.profileName = event.profileName;
    if (event.role) agent.role = event.role;
    if (event.model) agent.model = event.model;
    if (typeof event.inputTokens === 'number') agent.inputTokens = event.inputTokens;
    if (typeof event.outputTokens === 'number') agent.outputTokens = event.outputTokens;
    if (event.tokensDelta) {
      agent.inputTokens += event.tokensDelta.input ?? 0;
      agent.outputTokens += event.tokensDelta.output ?? 0;
    }
    agent.lastUpdatedAt = event.timestamp;

    switch (event.type) {
      case 'subagent_spawn': {
        break;
      }

      case 'task_start': {
        if (agent.assignedDeskId === null && !agent.isOrchestrator) {
          agent.assignedDeskId = this.findAvailableDeskId();
        }
        agent.status = 'working';
        agent.currentTask = event.task || 'Executing delegated task';
        agent.taskStartTime = agent.taskStartTime ?? event.timestamp;
        agent.lastError = null;
        if (event.tools) {
          agent.currentTools = event.tools;
        }

        const orchestrator = !agent.isOrchestrator
          ? Array.from(this.agents.values()).find((a) => a.isOrchestrator)
          : undefined;
        if (orchestrator) {
          orchestrator.delegatedCount = (orchestrator.delegatedCount ?? 0) + 1;
          orchestrator.lastDelegatedAt = event.timestamp;
          orchestrator.currentTask = `Delegated to ${agent.profileName}`;
        }
        break;
      }

      case 'tool_call': {
        agent.totalToolCalls += 1;
        if (event.toolName) {
          const filtered = agent.currentTools.filter((t) => t !== event.toolName);
          agent.currentTools = [event.toolName, ...filtered].slice(0, 4);
        }
        if (agent.status === 'idle') {
          agent.status = 'working';
          agent.currentTask = agent.currentTask || 'Running tool pipeline';
          agent.taskStartTime = agent.taskStartTime ?? event.timestamp;
        }
        break;
      }

      case 'token_update': {
        // Token totals already applied above
        break;
      }

      case 'error': {
        agent.status = 'error';
        agent.errorsCount += 1;
        agent.lastError = event.errorMessage || 'Tool execution failed';
        break;
      }

      case 'recovery': {
        agent.status = 'recovering';
        agent.recoveryCount += 1;
        agent.lastError = null;
        break;
      }

      case 'task_pause': {
        agent.status = 'paused';
        break;
      }

      case 'task_wait': {
        agent.status = 'waiting';
        break;
      }

      case 'task_complete': {
        const completedAt = event.timestamp;
        const startedAt = agent.taskStartTime ?? completedAt;
        const taskName = agent.currentTask || event.task || 'Delegated task';
        const record: CompletedTaskRecord = {
          id: `${agent.id}-${completedAt}`,
          agentId: agent.id,
          profileName: agent.profileName,
          model: agent.model,
          source: 'hermes',
          task: taskName,
          startedAt,
          completedAt,
          durationMs: Math.max(0, completedAt - startedAt),
          toolCalls: agent.totalToolCalls,
          inputTokens: agent.inputTokens,
          outputTokens: agent.outputTokens,
          errorsCount: agent.errorsCount,
          recoveryCount: agent.recoveryCount,
          status: 'completed',
        };
        agent.completedTasks.unshift(record);
        if (agent.completedTasks.length > 50) agent.completedTasks.length = 50;
        this.completedHistory.unshift(record);
        if (this.completedHistory.length > MAX_HISTORY_ITEMS) {
          this.completedHistory.length = MAX_HISTORY_ITEMS;
        }
        agent.status = 'completed';
        agent.currentTask = null;
        agent.taskStartTime = null;
        agent.lastError = null;
        agent.currentTools = [];
        break;
      }

      case 'subagent_stop': {
        if (isPersistentAgentId(agent.id)) {
          // Profile employees are permanent: return them to idle, never despawn.
          agent.status = 'idle';
          agent.currentTask = null;
          agent.taskStartTime = null;
          agent.currentTools = [];
          agent.lastError = null;
          agent.lastUpdatedAt = event.timestamp;
          break;
        }
        if (agent.currentTask) {
          const completedAt = event.timestamp;
          const startedAt = agent.taskStartTime ?? completedAt;
          const record: CompletedTaskRecord = {
            id: `${agent.id}-${completedAt}`,
            agentId: agent.id,
            profileName: agent.profileName,
            model: agent.model,
            source: 'hermes',
            task: agent.currentTask,
            startedAt,
            completedAt,
            durationMs: Math.max(0, completedAt - startedAt),
            toolCalls: agent.totalToolCalls,
            inputTokens: agent.inputTokens,
            outputTokens: agent.outputTokens,
            errorsCount: agent.errorsCount,
            recoveryCount: agent.recoveryCount,
            status: 'terminated',
          };
          this.completedHistory.unshift(record);
          if (this.completedHistory.length > MAX_HISTORY_ITEMS) {
            this.completedHistory.length = MAX_HISTORY_ITEMS;
          }
        }
        this.agents.delete(agent.id);
        break;
      }
    }

    this.refreshBossStatus();
    this.emit(event);
    return this.getSnapshot();
  }

  /**
   * Transitions an agent from 'completed' celebration state back to 'idle'
   * after the brief celebration beat.
   */
  settleCompletedAgent(agentId: string) {
    const agent = this.agents.get(agentId);
    if (agent && agent.status === 'completed') {
      agent.status = 'idle';
      agent.lastUpdatedAt = Date.now();
      this.emit();
    }
  }

  getMetrics(): OfficeMetrics {
    const agents = Array.from(this.agents.values());
    let workingCount = 0;
    let idleCount = 0;
    let errorCount = 0;
    const models = new Set<string>();

    for (const a of agents) {
      if (a.model) models.add(a.model);
      if (a.status === 'working' || a.status === 'recovering') {
        workingCount++;
      } else if (a.status === 'error') {
        errorCount++;
      } else if (a.status === 'idle' || a.status === 'completed') {
        idleCount++;
      }
    }

    return {
      activeCount: agents.length,
      workingCount,
      idleCount,
      errorCount,
      completedCount: this.taskHistory.filter((h) => h.status === 'completed').length,
      activeModels: Array.from(models),
    };
  }

  getSnapshot(): OfficeSnapshot {
    return {
      hermesConnected: this.hermesConnected,
      lastHermesEventAt: this.lastHermesEventAt,
      agents: Array.from(this.agents.values()),
      metrics: this.getMetrics(),
      roster: [...this.roster],
      activeTasks: [...this.activeTasks],
      taskHistory: [...this.taskHistory],
      totals: { ...this.totals },
      usdPhp: this.usdPhp,
      mainChatActive: this.mainChatActive,
      mainChatLastAt: this.mainChatLastAt,
      mainChatWindow: this.mainChatWindow,
      mainChatTurnState: this.mainChatTurnState,
      mainChatTurnSource: this.mainChatTurnSource,
      mainChatDbActive: this.mainChatDbActive,
      mainChatGatewayActive: this.mainChatGatewayActive,
      mainChatGatewayActiveAgents: this.mainChatGatewayActiveAgents,
      mainChatGatewaySource: this.mainChatGatewaySource,
      mainChatGatewayState: this.mainChatGatewayState,
      bossBusy: this.bossBusy,
      now: this.now,
    };
  }
}
