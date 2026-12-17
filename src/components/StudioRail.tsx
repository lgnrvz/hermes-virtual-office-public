import React, { useEffect, useState } from 'react';
import { Activity, History } from 'lucide-react';
import type {
  HermesTaskSummary,
  SubagentProfile,
  SubagentRosterEntry,
  UsdPhpInfo,
} from '../types/hermes';
import { ChibiAvatar } from './ChibiAvatar';
import { EmployeePanel } from './EmployeePanel';
import { fmtClock, fmtDur, fmtK, fmtPHP, usdTitle } from '../lib/format';
import { FALLBACK_USD_PHP } from '../lib/format';

interface StudioRailProps {
  agents: SubagentProfile[];
  roster: SubagentRosterEntry[];
  activeTasks: HermesTaskSummary[];
  taskHistory: HermesTaskSummary[];
  selectedAgentId: string | null;
  usdPhp: UsdPhpInfo | null;
  onSelectAgent: (id: string | null) => void;
  onOpenTask: (id: string) => void;
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

function taskElapsed(t: HermesTaskSummary, nowSec: number): number | null {
  if (t.status === 'running' && t.started_at) return Math.max(0, nowSec - t.started_at);
  return t.duration ?? null;
}

export const StudioRail: React.FC<StudioRailProps> = ({
  agents,
  roster,
  activeTasks,
  taskHistory,
  selectedAgentId,
  usdPhp,
  onSelectAgent,
  onOpenTask,
}) => {
  const [activeTab, setActiveTab] = useState<'active' | 'history'>('active');
  const [nowSec, setNowSec] = useState(Date.now() / 1000);

  useEffect(() => {
    const id = setInterval(() => setNowSec(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);

  const rate = usdPhp?.rate || FALLBACK_USD_PHP;
  const selectedAgent = agents.find((a) => a.id === selectedAgentId) ?? null;

  if (selectedAgent) {
    return (
      <aside className="flex h-[45%] min-h-0 w-full flex-col border-t border-[#3A2E25] bg-[#FAF6F0] lg:h-full lg:w-[340px] lg:shrink-0 lg:border-l lg:border-t-0">
        <EmployeePanel agent={selectedAgent} onClose={() => onSelectAgent(null)} />
      </aside>
    );
  }

  type LegendRow = {
    key: string;
    name: string;
    description: string;
    model: string;
    status: 'working' | 'idle' | 'offline' | 'error';
    isBoss: boolean;
    totalTasks: number | null;
    tokens: number;
    meta: string | null;
    activeGoal: string | null;
    agentId: string | null;
    activeTaskId: string | null;
    seed: number;
  };

  const statusForAgent = (status: string): LegendRow['status'] =>
    status === 'working' || status === 'recovering'
      ? 'working'
      : status === 'error'
        ? 'error'
        : 'idle';

  const orchestratorAgent = agents.find((a) => a.isOrchestrator) ?? null;
  const rosterNames = new Set(roster.map((r) => r.name));

  // Every office employee (orchestrator boss + subagent roster + any ad-hoc
  // spawned agents) renders as one legend row, so the legend rows always add
  // up to the header's "Active" count.
  const legendRows: LegendRow[] = [
    ...(orchestratorAgent
      ? [
          {
            key: orchestratorAgent.id,
            name: orchestratorAgent.profileName || 'Hermes',
            description: orchestratorAgent.role || 'Boss · Task Orchestrator',
            model: orchestratorAgent.model,
            status: statusForAgent(orchestratorAgent.status),
            isBoss: true,
            totalTasks: orchestratorAgent.completedTasks?.length ?? 0,
            tokens: (orchestratorAgent.inputTokens || 0) + (orchestratorAgent.outputTokens || 0),
            meta:
              typeof orchestratorAgent.delegatedCount === 'number'
                ? `${orchestratorAgent.delegatedCount} delegated`
                : null,
            // Boss description ("chatting with user · N tasks running") is kept
            // internal for animation only — never shown in the legend.
            activeGoal: null,
            agentId: orchestratorAgent.id,
            activeTaskId: null,
            seed: orchestratorAgent.appearanceSeed ?? hashSeed(orchestratorAgent.id),
          } satisfies LegendRow,
        ]
      : []),
    ...roster.map((entry) => {
      const liveAgent =
        agents.find((a) => a.id === `profile:${entry.name}`) ||
        agents.find((a) => a.profileName === entry.name && !a.isOrchestrator);
      return {
        key: entry.name,
        name: entry.name,
        description: entry.description || 'Hermes subagent',
        model: entry.model,
        status: entry.status,
        isBoss: false,
        totalTasks: entry.totalTasks,
        tokens: entry.tokens,
        meta: null,
        activeGoal: entry.status === 'working' ? entry.activeGoal : null,
        agentId: liveAgent ? liveAgent.id : null,
        activeTaskId: entry.activeTaskId,
        seed: hashSeed(entry.name),
      } satisfies LegendRow;
    }),
    ...agents
      .filter(
        (a) =>
          !a.isOrchestrator &&
          !rosterNames.has(a.profileName) &&
          !a.id.startsWith('profile:'),
      )
      .map((a) => ({
        key: a.id,
        name: a.profileName || a.id,
        description: a.role || 'Hermes subagent',
        model: a.model,
        status: statusForAgent(a.status),
        isBoss: false,
        totalTasks: a.completedTasks?.length ?? 0,
        tokens: (a.inputTokens || 0) + (a.outputTokens || 0),
        meta: null,
        activeGoal: a.currentTask,
        agentId: a.id,
        activeTaskId: null,
        seed: a.appearanceSeed ?? hashSeed(a.id),
      } satisfies LegendRow)),
  ];

  const workingProfiles = legendRows.filter((r) => r.status === 'working').length;
  const subagentCount = legendRows.filter((r) => !r.isBoss).length;

  return (
    <aside className="flex h-[45%] min-h-0 w-full flex-col border-t border-[#3A2E25] bg-[#FAF6F0] text-[#2C2119] lg:h-full lg:w-[350px] lg:shrink-0 lg:border-l lg:border-t-0">
      {/* Employee legend — orchestrator boss + every subagent profile */}
      <div className="flex max-h-[70%] shrink-0 flex-col border-b border-[#E5D9CA]">
        <div className="flex items-center justify-between border-b border-[#EDE4D8] px-4 py-2.5">
          <h2 className="font-display text-sm font-semibold text-[#231912]">Employee Legend</h2>
          <span
            className="font-mono-tabular text-xs text-[#7B6756]"
            data-testid="roster-count"
          >
            {legendRows.length} agents{workingProfiles > 0 ? ` · ${workingProfiles} working` : ''}
          </span>
        </div>

        <div
          className="flex-1 divide-y divide-[#EDE4D8] overflow-y-auto px-2 py-1"
          data-testid="roster-list"
        >
          {legendRows.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#7B6756]">
              Waiting for the Hermes bridge roster…
            </div>
          ) : (
            legendRows.map((row, index) => {
              const showSubagentsHeading = index === 1 && legendRows[0]?.isBoss;
              const clickable = Boolean(row.agentId) || Boolean(row.activeTaskId);
              const statusLabel =
                row.status === 'error'
                  ? 'error'
                  : row.status === 'working'
                    ? 'working'
                    : row.status === 'offline'
                      ? 'offline'
                      : 'idle';
              const statusClass =
                row.status === 'working'
                  ? 'text-amber-700'
                  : row.status === 'error'
                    ? 'text-red-700'
                    : row.status === 'offline'
                      ? 'text-[#A89687]'
                      : 'text-[#6E5B4B]';

              const inner = (
                <>
                  <ChibiAvatar
                    appearanceSeed={row.seed}
                    status={row.status === 'working' ? 'working' : 'idle'}
                    size={30}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-xs font-semibold capitalize text-[#231912]">
                          {row.name}
                        </span>
                        {row.isBoss && (
                          <span
                            className="shrink-0 rounded-full bg-[#2C2119] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-[#FAF6F0]"
                            data-testid="boss-badge"
                          >
                            Boss
                          </span>
                        )}
                      </span>
                      <span
                        className={`shrink-0 text-[11px] font-medium capitalize ${statusClass}`}
                        data-testid={`roster-status-${row.key}`}
                      >
                        {statusLabel}
                      </span>
                    </div>
                    <div
                      className="mt-0.5 line-clamp-2 text-[10.5px] leading-tight text-[#7B6756]"
                      title={row.description}
                    >
                      {row.description || 'Hermes subagent'}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                      {row.model && (
                        <span className="font-mono-tabular truncate rounded border border-[#E5D9CA] bg-[#F4EDE3] px-1.5 py-0.5 text-[#6E5B4B]">
                          {row.model}
                        </span>
                      )}
                      {row.isBoss ? (
                        row.meta && (
                          <span className="font-mono-tabular shrink-0 text-[#9C8B7A]">
                            {row.meta}
                          </span>
                        )
                      ) : (
                        <>
                          <span className="font-mono-tabular shrink-0 text-[#9C8B7A]">
                            {row.totalTasks ?? 0} {(row.totalTasks ?? 0) === 1 ? 'task' : 'tasks'}
                          </span>
                          {row.tokens > 0 && (
                            <span className="font-mono-tabular shrink-0 text-[#9C8B7A]">
                              · {fmtK(row.tokens)} tok
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    {row.status === 'working' && row.activeGoal && !row.isBoss && (
                      <div className="mt-1 truncate text-[10.5px] text-amber-800">
                        {row.activeGoal}
                      </div>
                    )}
                  </div>
                </>
              );

              return (
                <React.Fragment key={row.key}>
                  {showSubagentsHeading && (
                    <div
                      className="px-2 pb-0.5 pt-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-[#9C8B7A]"
                      data-testid="legend-subagents-heading"
                    >
                      Subagents · {subagentCount}
                    </div>
                  )}
                  {clickable ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (row.agentId) onSelectAgent(row.agentId);
                        else if (row.activeTaskId) onOpenTask(row.activeTaskId);
                      }}
                      className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-[#F2E9DD] ${
                        row.isBoss ? 'bg-[#F4EDE3]' : ''
                      }`}
                      data-testid={`roster-row-${row.key}`}
                    >
                      {inner}
                    </button>
                  ) : (
                    <div
                      className={`flex items-start gap-2 px-2 py-1.5 ${row.isBoss ? 'bg-[#F4EDE3]' : ''}`}
                      data-testid={`roster-row-${row.key}`}
                    >
                      {inner}
                    </div>
                  )}
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>

      {/* Active Tasks / Task History tabs */}
      <div className="shrink-0 border-b border-[#E5D9CA] px-3 py-2">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#EDE4D8] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('active')}
            data-testid="tab-active-tasks"
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'active'
                ? 'bg-[#FAF6F0] text-[#231912] shadow-sm'
                : 'text-[#6E5B4B] hover:text-[#231912]'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Active Tasks
            {activeTasks.length > 0 && (
              <span className="font-mono-tabular rounded-full bg-[#E5D9CA] px-1.5 text-[10px] text-[#2C2119]">
                {activeTasks.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            data-testid="tab-task-history"
            className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 text-xs font-medium transition-colors ${
              activeTab === 'history'
                ? 'bg-[#FAF6F0] text-[#231912] shadow-sm'
                : 'text-[#6E5B4B] hover:text-[#231912]'
            }`}
          >
            <History className="h-3.5 w-3.5" />
            Task History
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3">
        {activeTab === 'active' && (
          <div className="space-y-2" data-testid="panel-active-tasks">
            {activeTasks.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#7B6756]">
                No Hermes subagent tasks running right now.
              </div>
            ) : (
              activeTasks.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onOpenTask(t.id)}
                  data-testid={`active-task-${t.id}`}
                  className="w-full rounded-xl border border-[#E0D2BE] bg-white px-3 py-2.5 text-left transition-colors hover:border-[#C9B79E] hover:bg-[#FBF6EE]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold capitalize text-[#231912]">
                      {t.profile}
                    </span>
                    <span className="font-mono-tabular shrink-0 text-[10.5px] text-[#9C8B7A]">
                      {fmtClock(t.started_at)}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-3 break-words text-[12px] leading-snug text-[#2C2119]">
                    {t.goal}
                  </div>
                  <div className="font-mono-tabular mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[#7B6756]">
                    <span className="font-semibold capitalize text-blue-700">{t.status}</span>
                    <span aria-hidden="true">·</span>
                    <span>{fmtDur(taskElapsed(t, nowSec))}</span>
                    <span aria-hidden="true">·</span>
                    <span>{fmtK(t.total_tokens)} tok</span>
                    <span aria-hidden="true">·</span>
                    <span title={usdTitle(t.cost)}>{fmtPHP(t.cost, rate)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        )}

        {activeTab === 'history' && (
          <div className="space-y-2" data-testid="panel-task-history">
            {taskHistory.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#7B6756]">
                Completed and stopped Hermes tasks will appear here.
              </div>
            ) : (
              taskHistory.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onOpenTask(t.id)}
                  data-testid={`history-task-${t.id}`}
                  className="w-full rounded-xl border border-[#E9DFD1] bg-white px-3 py-2.5 text-left transition-colors hover:border-[#C9B79E] hover:bg-[#FBF6EE]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold capitalize text-[#231912]">
                      {t.profile}
                    </span>
                    <span
                      className={`shrink-0 text-[10.5px] font-semibold capitalize ${
                        t.status === 'completed'
                          ? 'text-emerald-700'
                          : t.status === 'failed'
                            ? 'text-red-700'
                            : 'text-[#7B6756]'
                      }`}
                    >
                      {t.status}
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-2 break-words text-[12px] leading-snug text-[#2C2119]">
                    {t.goal}
                  </div>
                  <div className="font-mono-tabular mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[#7B6756]">
                    <span>{fmtDur(t.duration)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{fmtK(t.total_tokens)} tok</span>
                    <span aria-hidden="true">·</span>
                    <span title={usdTitle(t.cost)}>{fmtPHP(t.cost, rate)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{fmtClock(t.ended_at || t.started_at)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
