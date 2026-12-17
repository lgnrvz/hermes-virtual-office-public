import React, { useEffect, useState } from 'react';
import { AlertTriangle, Terminal, X } from 'lucide-react';
import type { SubagentProfile, TaskStatus } from '../types/hermes';
import { ChibiAvatar } from './ChibiAvatar';

interface EmployeePanelProps {
  agent: SubagentProfile;
  onClose: () => void;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

function formatClock(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function statusMeta(status: TaskStatus) {
  switch (status) {
    case 'working':
      return { label: 'Working', color: 'text-amber-700', bg: 'bg-amber-100/80' };
    case 'recovering':
      return { label: 'Recovering', color: 'text-indigo-700', bg: 'bg-indigo-100/80' };
    case 'error':
      return { label: 'Error', color: 'text-red-700', bg: 'bg-red-100/80' };
    case 'completed':
      return { label: 'Completed', color: 'text-emerald-700', bg: 'bg-emerald-100/80' };
    case 'paused':
      return { label: 'Paused', color: 'text-slate-700', bg: 'bg-slate-200/80' };
    case 'waiting':
      return { label: 'Waiting', color: 'text-amber-800', bg: 'bg-amber-50' };
    default:
      return { label: 'Idle', color: 'text-[#5C4B3E]', bg: 'bg-[#EDE4D8]' };
  }
}

export const EmployeePanel: React.FC<EmployeePanelProps> = ({ agent, onClose }) => {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const meta = statusMeta(agent.status);
  const durationMs = agent.taskStartTime ? now - agent.taskStartTime : 0;
  const totalTokens = agent.inputTokens + agent.outputTokens;

  return (
    <div className="flex h-full flex-col bg-[#FAF6F0] text-[#2C2119]">
      {/* Header */}
      <div className="flex items-start justify-between border-b border-[#E5D9CA] px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-3">
          <ChibiAvatar
            appearanceSeed={agent.appearanceSeed}
            status={agent.status}
            isOrchestrator={agent.isOrchestrator}
            size={40}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display truncate text-base font-semibold capitalize text-[#231912]">
                {agent.profileName}
              </h2>
              <span className={`px-2 py-0.5 text-[11px] font-medium ${meta.bg} ${meta.color}`}>
                {agent.isOrchestrator ? 'Orchestrator' : meta.label}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#6E5B4B]">
              <span>{agent.role}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{agent.model}</span>
              <span aria-hidden="true">·</span>
              <span>
                {agent.isOrchestrator
                  ? 'Corner Office'
                  : agent.assignedDeskId
                    ? `Desk ${agent.assignedDeskId}`
                    : 'Lounge Queue'}
              </span>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close employee inspector"
          className="ml-2 rounded-md p-1.5 text-[#6E5B4B] transition-colors hover:bg-[#EDE4D8] hover:text-[#231912]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {/* Session & Data Origin */}
        <div className="space-y-1.5 border-b border-[#E5D9CA] pb-4 text-xs">
          <div className="flex justify-between gap-2">
            <span className="text-[#7B6756]">Task ID</span>
            <span className="font-mono-tabular truncate text-[#2C2119]">{agent.id}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-[#7B6756]">Telemetry Source</span>
            <span className="font-medium text-[#2C2119]">Hermes live bridge</span>
          </div>
        </div>

        {/* Active Task Section */}
        <div className="space-y-2 border-b border-[#E5D9CA] pb-4">
          <div className="text-xs font-semibold text-[#5C4B3E]">Current Task</div>
          {agent.isOrchestrator ? (
            <p className="text-sm font-medium leading-snug text-[#231912]">
              {agent.role || 'Boss · Task Orchestrator'}
            </p>
          ) : agent.currentTask ? (
            <p className="text-sm font-medium leading-snug text-[#231912]">
              {agent.currentTask}
            </p>
          ) : (
            <p className="text-xs text-[#7B6756]">
              No active task — roaming the studio on break.
            </p>
          )}

          {agent.lastError && (
            <div className="mt-2 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{agent.lastError}</span>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 pt-1 text-xs">
            <div>
              <div className="text-[#7B6756]">Start Time</div>
              <div className="font-mono-tabular mt-0.5 font-medium text-[#231912]">
                {formatClock(agent.taskStartTime)}
              </div>
            </div>
            <div>
              <div className="text-[#7B6756]">Duration</div>
              <div className="font-mono-tabular mt-0.5 font-medium text-[#231912]">
                {agent.taskStartTime ? formatDuration(durationMs) : '—'}
              </div>
            </div>
          </div>
        </div>

        {/* Tools & Tokens */}
        <div className="space-y-3 border-b border-[#E5D9CA] pb-4">
          <div className="text-xs font-semibold text-[#5C4B3E]">Execution & Token Telemetry</div>

          <div>
            <div className="mb-1 text-xs text-[#7B6756]">Active Tools</div>
            {agent.currentTools.length > 0 ? (
              <div className="font-mono-tabular flex flex-wrap items-center gap-1.5 text-xs text-[#2C2119]">
                {agent.currentTools.map((tool, idx) => (
                  <React.Fragment key={tool}>
                    {idx > 0 && <span className="text-[#A89687]">·</span>}
                    <span className="inline-flex items-center gap-1">
                      <Terminal className="h-3 w-3 text-[#8C623D]" />
                      {tool}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            ) : (
              <div className="text-xs text-[#8C7A6B]">None running</div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 pt-1 text-xs">
            <div>
              <div className="text-[#7B6756]">Total Tool Calls</div>
              <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[#231912]">
                {agent.totalToolCalls.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[#7B6756]">Total Tokens</div>
              <div className="font-mono-tabular mt-0.5 text-sm font-semibold text-[#231912]">
                {totalTokens.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[#7B6756]">Input Tokens</div>
              <div className="font-mono-tabular mt-0.5 font-medium text-[#2C2119]">
                {agent.inputTokens.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[#7B6756]">Output Tokens</div>
              <div className="font-mono-tabular mt-0.5 font-medium text-[#2C2119]">
                {agent.outputTokens.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[#7B6756]">Errors Encountered</div>
              <div className="font-mono-tabular mt-0.5 font-medium text-red-700">
                {agent.errorsCount}
              </div>
            </div>
            <div>
              <div className="text-[#7B6756]">Recovery Attempts</div>
              <div className="font-mono-tabular mt-0.5 font-medium text-indigo-700">
                {agent.recoveryCount}
              </div>
            </div>
          </div>
        </div>

        {/* Completed Tasks for this Subagent */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-[#5C4B3E]">
            <span>Completed Tasks</span>
            <span className="font-mono-tabular text-[#7B6756]">
              {agent.completedTasks.length}
            </span>
          </div>
          {agent.completedTasks.length === 0 ? (
            <div className="text-xs text-[#8C7A6B]">No completed tasks yet in this session.</div>
          ) : (
            <div className="space-y-2">
              {agent.completedTasks.map((t) => (
                <div
                  key={t.id}
                  className="border-b border-[#EDE4D8] pb-2 text-xs last:border-b-0"
                >
                  <div className="font-medium text-[#231912]">{t.task}</div>
                  <div className="font-mono-tabular mt-0.5 flex items-center gap-2 text-[11px] text-[#7B6756]">
                    <span>{formatDuration(t.durationMs)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t.toolCalls} tools</span>
                    <span aria-hidden="true">·</span>
                    <span>{(t.inputTokens + t.outputTokens).toLocaleString()} tok</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
