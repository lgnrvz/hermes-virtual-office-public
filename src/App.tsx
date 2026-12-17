import { useState } from 'react';
import { OfficeCanvas } from './components/OfficeCanvas';
import { StudioRail } from './components/StudioRail';
import { TaskViewerModal } from './components/TaskViewerModal';
import { useOfficeSocket } from './hooks/useOfficeSocket';
import { FALLBACK_USD_PHP, fmtK, fmtPHP, usdTitle } from './lib/format';

export default function App() {
  const { snapshot, wsConnected } = useOfficeSocket();

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [viewerTaskId, setViewerTaskId] = useState<string | null>(null);

  const { metrics, totals } = snapshot;
  const rate = snapshot.usdPhp?.rate || FALLBACK_USD_PHP;
  const rateMeta = snapshot.usdPhp;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#1F1916] text-[#FAF6F0]">
      {/* Single top bar: title, live telemetry, connection badge */}
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-[#3A2E25] bg-[#241C18] px-4 py-2.5 sm:px-5">
        <a
          href="/"
          className="font-display order-1 whitespace-nowrap shrink-0 text-lg font-semibold tracking-tight text-[#FAF6F0]"
        >
          Hermes Pixel Office
        </a>

        <div className="order-3 flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#CBBBA9] lg:order-2 lg:w-auto lg:flex-1">
          <div className="flex items-center gap-1.5">
            {wsConnected && (
              <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            )}
            <span className="whitespace-nowrap font-medium text-[#FAF6F0]">
              {wsConnected ? 'WebSocket synced' : 'Reconnecting'}
            </span>
          </div>

          <span aria-hidden="true" className="hidden sm:inline text-[#5C4B3E]">
            |
          </span>

          <div className="font-mono-tabular flex flex-wrap items-center gap-x-3.5 gap-y-1">
            <span>
              Active <strong className="text-[#FAF6F0]">{metrics.activeCount}</strong>
            </span>
            <span>
              Working <strong className="text-amber-400">{metrics.workingCount}</strong>
            </span>
            <span>
              Idle <strong className="text-[#E5D9CA]">{metrics.idleCount}</strong>
            </span>
            <span>
              Errors{' '}
              <strong className={metrics.errorCount > 0 ? 'text-red-400' : 'text-[#E5D9CA]'}>
                {metrics.errorCount}
              </strong>
            </span>
            <span>
              Completed <strong className="text-emerald-400">{metrics.completedCount}</strong>
            </span>
          </div>

          <span aria-hidden="true" className="hidden sm:inline text-[#5C4B3E]">
            |
          </span>

          <div className="font-mono-tabular flex flex-wrap items-center gap-x-4 gap-y-1">
            <span
              data-testid="header-tokens"
              title={`${Number(totals.tokens || 0).toLocaleString()} tokens (incl. cache read/write) across ${totals.tasks} synced Hermes tasks`}
            >
              Tokens{' '}
              <strong className="text-[#FAF6F0]">{fmtK(totals.tokens)}</strong>
            </span>
            <span
              data-testid="header-cost"
              title={`${usdTitle(totals.cost)} total across synced Hermes tasks · $1 = ₱${rate.toFixed(2)}`}
            >
              Est. API cost{' '}
              <strong className="text-emerald-400">{fmtPHP(totals.cost, rate)}</strong>
            </span>
            <span
              data-testid="header-rate"
              className="hidden sm:inline text-[10.5px] text-[#9C8B7A]"
              title={`USD → PHP rate from ${rateMeta?.source || 'fallback'} · updated ${
                rateMeta?.updated || 'n/a'
              }${rateMeta?.stale ? ' (stale)' : ''}`}
            >
              $1 = ₱{rate.toFixed(2)}
            </span>
          </div>
        </div>

        <span
          data-testid="live-badge"
          className="order-2 ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#3A2E25] bg-[#1B1512] px-3 py-1 text-[11px] font-semibold text-[#E5D9CA] lg:order-3"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          LIVE
        </span>
      </header>

      {/* Main Viewport: 2.5D Office Canvas + always-visible Inspector Rail */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative min-h-[220px] flex-1 overflow-hidden lg:min-h-0">
          <OfficeCanvas
            agents={snapshot.agents}
            selectedAgentId={selectedAgentId}
            onSelectAgent={setSelectedAgentId}
          />
        </div>

        <StudioRail
          agents={snapshot.agents}
          roster={snapshot.roster}
          activeTasks={snapshot.activeTasks}
          taskHistory={snapshot.taskHistory}
          selectedAgentId={selectedAgentId}
          usdPhp={snapshot.usdPhp}
          onSelectAgent={setSelectedAgentId}
          onOpenTask={(id) => setViewerTaskId(id)}
        />
      </main>

      <TaskViewerModal
        taskId={viewerTaskId}
        usdPhpRate={rate}
        onClose={() => setViewerTaskId(null)}
      />
    </div>
  );
}
