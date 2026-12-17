import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Download, X } from 'lucide-react';
import type { HermesTaskDetail } from '../types/hermes';
import {
  cap,
  fmtBytes,
  fmtClock,
  fmtCostUsd,
  fmtDateTime,
  fmtDur,
  fmtK,
  fmtPHP,
  statusColorClass,
  usdTitle,
} from '../lib/format';

interface TaskViewerModalProps {
  taskId: string | null;
  usdPhpRate: number;
  onClose: () => void;
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[#7B6756]">
        {label}
      </div>
      {children}
    </div>
  );
}

export const TaskViewerModal: React.FC<TaskViewerModalProps> = ({
  taskId,
  usdPhpRate,
  onClose,
}) => {
  const [detail, setDetail] = useState<HermesTaskDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [openSections, setOpenSections] = useState({ prompt: false, context: false });
  const [nowSec, setNowSec] = useState(Date.now() / 1000);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const eventsRef = useRef<HTMLDivElement | null>(null);
  const lastTaskId = useRef<string | null>(null);

  const refresh = useCallback(async (id: string) => {
    try {
      const r = await fetch(`/api/task?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (!r.ok) throw new Error(`task ${r.status}`);
      const data = (await r.json()) as HermesTaskDetail;
      setDetail(data);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'failed to load task');
    }
  }, []);

  useEffect(() => {
    if (!taskId) {
      setDetail(null);
      setError(null);
      lastTaskId.current = null;
      return;
    }
    const isNew = lastTaskId.current !== taskId;
    lastTaskId.current = taskId;
    if (isNew) {
      setDetail(null);
      setError(null);
      setOpenSections({ prompt: false, context: false });
      setLoading(true);
    }
    refresh(taskId).finally(() => setLoading(false));

    const t = setInterval(() => {
      refresh(taskId);
    }, 3000);
    return () => clearInterval(t);
  }, [taskId, refresh]);

  useEffect(() => {
    if (!taskId) return;
    const t = setInterval(() => setNowSec(Date.now() / 1000), 1000);
    return () => clearInterval(t);
  }, [taskId]);

  useEffect(() => {
    if (!taskId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [taskId, onClose]);

  const events = useMemo(() => {
    const list = Array.isArray(detail?.events) ? detail!.events! : [];
    return [...list].reverse();
  }, [detail]);

  if (!taskId) return null;

  const t = detail;
  const elapsed =
    t && t.status === 'running' && t.started_at
      ? Math.max(0, nowSec - t.started_at)
      : t?.duration ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Task details"
      data-testid="task-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full flex-col overflow-hidden border-[#3A2E25] bg-[#FAF6F0] text-[#231912] shadow-2xl sm:h-auto sm:max-h-[92vh] sm:max-w-3xl sm:rounded-2xl sm:border">
        {/* Header */}
        <div className="flex shrink-0 items-center gap-2 border-b border-[#E5D9CA] bg-[#FAF6F0] px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-display text-sm font-semibold capitalize text-[#231912]">
              {t ? cap(t.profile) : 'Task'}
            </span>
            <span className="font-mono-tabular truncate text-[11px] text-[#7B6756]">
              · {t ? t.id : taskId}
            </span>
            {t && (
              <span
                className={`rounded-full border border-[#E5D9CA] bg-white px-2 py-0.5 text-[10.5px] font-semibold ${statusColorClass(
                  t.status
                )}`}
              >
                {cap(t.status)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close task viewer"
            data-testid="task-modal-close"
            className="shrink-0 rounded-md border border-[#E5D9CA] bg-white p-1.5 text-[#6E5B4B] transition-colors hover:bg-[#EDE4D8] hover:text-[#231912]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div ref={bodyRef} className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          {!t && !error && (
            <div className="py-10 text-center text-xs text-[#7B6756]">
              {loading ? 'Loading task…' : 'Select a task to inspect.'}
            </div>
          )}
          {error && !t && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              Could not load task: {error}
            </div>
          )}

          {t && (
            <div className="space-y-5">
              {/* Chips */}
              <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                {t.model && (
                  <span className="rounded-full border border-[#E5D9CA] bg-white px-2 py-0.5 text-[#6E5B4B]">
                    {t.model}
                  </span>
                )}
                {t.delegation_id && (
                  <span className="font-mono-tabular rounded-full border border-[#E5D9CA] bg-white px-2 py-0.5 text-[#6E5B4B]">
                    {t.delegation_id}
                    {t.task_index !== null && t.task_index !== undefined ? ` #${t.task_index}` : ''}
                  </span>
                )}
                {t.session_id && (
                  <span className="font-mono-tabular rounded-full border border-[#E5D9CA] bg-white px-2 py-0.5 text-[#6E5B4B]">
                    {t.session_id}
                  </span>
                )}
                {t.result ? null : null}
              </div>

              {/* Metrics */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                <Metric label="Elapsed" value={fmtDur(elapsed)} testId="task-modal-elapsed" />
                <Metric
                  label="Est. cost (PHP)"
                  value={fmtPHP(t.cost, usdPhpRate)}
                  title={`${usdTitle(t.cost)} · $1 = ₱${usdPhpRate.toFixed(2)}`}
                  testId="task-modal-cost"
                />
                <Metric label="Total tokens" value={fmtK(t.total_tokens)} title={`${fmtK(t.total_tokens)} incl. cache`} />
                <Metric label="Input" value={fmtK(t.input_tokens)} small />
                <Metric label="Output" value={fmtK(t.output_tokens)} small />
                <Metric label="Cache read" value={fmtK(t.cache_read_tokens)} small />
                <Metric label="Cache write" value={fmtK(t.cache_write_tokens)} small />
                <Metric label="Reasoning" value={fmtK(t.reasoning_tokens)} small />
                <Metric label="API calls" value={String(t.api_calls ?? 0)} small />
                <Metric label="Tool calls" value={String(t.tool_calls ?? 0)} small />
                <Metric label="Started" value={fmtDateTime(t.started_at)} small />
                {t.status === 'running' ? (
                  <Metric label="Ended" value="—" small />
                ) : (
                  <Metric label="Ended" value={fmtDateTime(t.ended_at)} small />
                )}
              </div>

              <Section label="Goal">
                <div
                  data-testid="task-modal-goal"
                  className="whitespace-pre-wrap break-words rounded-xl border border-[#E5D9CA] bg-white px-3 py-2.5 text-[13px] leading-relaxed text-[#2C2119]"
                >
                  {t.goal || '(no goal recorded)'}
                </div>
              </Section>

              {t.result && (
                <Section label="Result">
                  <div className="whitespace-pre-wrap break-words rounded-xl border border-[#E5D9CA] bg-white px-3 py-2.5 text-[12.5px] leading-relaxed text-[#2C2119]">
                    {t.result}
                  </div>
                </Section>
              )}

              <Collapsible
                label="Prompt given"
                open={openSections.prompt}
                onToggle={() =>
                  setOpenSections((s) => ({ ...s, prompt: !s.prompt }))
                }
                testId="task-modal-prompt"
              >
                <div className="font-mono-tabular max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[#E5D9CA] bg-white px-3 py-2.5 text-[11.5px] leading-relaxed text-[#2C2119]">
                  {t.prompt || '(prompt not recorded)'}
                </div>
              </Collapsible>

              <Collapsible
                label="Context details"
                open={openSections.context}
                onToggle={() =>
                  setOpenSections((s) => ({ ...s, context: !s.context }))
                }
                testId="task-modal-context"
              >
                <div className="whitespace-pre-wrap break-words rounded-xl border border-[#E5D9CA] bg-white px-3 py-2.5 text-[12px] leading-relaxed text-[#2C2119]">
                  {t.context || '(no context)'}
                </div>
              </Collapsible>

              <Section label="Files">
                {Array.isArray(t.files) && t.files.length > 0 ? (
                  <div className="space-y-1.5" data-testid="task-modal-files">
                    {t.files.map((f) => (
                      <div
                        key={f.path}
                        className="flex min-w-0 items-center gap-2 rounded-lg border border-[#E5D9CA] bg-white px-2.5 py-2"
                      >
                        <div
                          className="min-w-0 flex-1 break-all text-xs font-semibold text-[#2C2119]"
                          title={f.path}
                        >
                          {f.name}
                        </div>
                        <div className="font-mono-tabular shrink-0 text-[10.5px] text-[#7B6756]">
                          {fmtBytes(f.size)}
                        </div>
                        <a
                          href={f.download_url}
                          download
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[#DFCFC0] bg-[#F4EDE3] px-2 py-1 text-[11px] font-semibold text-[#2C2119] transition-colors hover:bg-[#5B4636] hover:text-[#FAF6F0]"
                        >
                          <Download className="h-3 w-3" />
                          Download
                        </a>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-[#E5D9CA] px-3 py-3 text-center text-[11.5px] text-[#7B6756]">
                    No files downloaded for this task.
                  </div>
                )}
              </Section>

              <Section label="Transcript">
                <div className="mb-1 text-[10.5px] text-[#9C8B7A]">
                  {t.transcript_source || 'session-messages'} · newest first
                </div>
                <div
                  ref={eventsRef}
                  data-testid="task-modal-events"
                  className="flex max-h-[55vh] flex-col overflow-y-auto overscroll-contain rounded-xl border border-[#E5D9CA] bg-white"
                >
                  {events.length === 0 ? (
                    <div className="px-3 py-4 text-center text-[11.5px] text-[#7B6756]">
                      No transcript yet
                    </div>
                  ) : (
                    events.map((e, idx) => (
                      <div
                        key={`${e.time}-${idx}`}
                        className="grid grid-cols-[52px_72px_1fr] items-baseline gap-2 border-b border-[#F1EADF] px-3 py-2 last:border-b-0 max-sm:grid-cols-[48px_1fr] max-sm:gap-x-2"
                      >
                        <span className="font-mono-tabular text-[10px] text-[#9C8B7A]">
                          {e.time}
                        </span>
                        <span
                          className={`truncate rounded px-1.5 py-0.5 text-center text-[9.5px] font-semibold capitalize ${
                            e.kind === 'tool'
                              ? 'bg-[#F4EDE3] text-[#5B4636]'
                              : e.kind === 'result'
                                ? 'bg-amber-100 text-amber-800'
                                : e.kind === 'final'
                                  ? 'bg-indigo-100 text-indigo-800'
                                  : e.kind === 'assistant' || e.kind === 'think'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : e.kind === 'user' || e.kind === 'start'
                                      ? 'bg-blue-100 text-blue-800'
                                      : 'bg-[#F4EDE3] text-[#7B6756]'
                          }`}
                        >
                          {cap(e.kind)}
                        </span>
                        <span
                          className={`whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-[#2C2119] max-sm:col-span-2 ${
                            e.kind === 'tool' || e.kind === 'result' ? 'font-mono-tabular text-[10.5px]' : ''
                          }`}
                        >
                          {e.text}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </Section>

              <div className="font-mono-tabular pb-2 text-[10px] text-[#9C8B7A]">
                synced {fmtClock(Date.now() / 1000)} · USD cost {fmtCostUsd(t.cost)} · rate $1 = ₱
                {usdPhpRate.toFixed(2)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

function Metric({
  label,
  value,
  small,
  title,
  testId,
}: {
  label: string;
  value: string;
  small?: boolean;
  title?: string;
  testId?: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-[#E5D9CA] bg-white px-2.5 py-2" title={title}>
      <div className="text-[10px] text-[#7B6756]">{label}</div>
      <div
        data-testid={testId}
        className={`font-mono-tabular mt-0.5 break-words font-bold text-[#231912] ${
          small ? 'text-[12.5px] font-semibold' : 'text-base'
        }`}
      >
        {value}
      </div>
    </div>
  );
}

function Collapsible({
  label,
  open,
  onToggle,
  children,
  testId,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <div data-testid={testId}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-xl border border-[#E5D9CA] bg-white px-3 py-2 text-left text-xs font-semibold text-[#2C2119] transition-colors hover:bg-[#F4EDE3]"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-[#9C8B7A] transition-transform ${
            open ? 'rotate-90' : ''
          }`}
        />
        <span>{label}</span>
        <span className="ml-auto text-[10.5px] font-normal text-[#9C8B7A]">
          {open ? 'click to collapse' : 'click to expand'}
        </span>
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}
