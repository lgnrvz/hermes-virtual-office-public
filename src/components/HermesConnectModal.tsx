import React from 'react';
import { Check, Copy, X } from 'lucide-react';

interface HermesConnectModalProps {
  open: boolean;
  hermesConnected: boolean;
  lastHermesEventAt: number | null;
  onClose: () => void;
}

/**
 * Read-only info modal: the standalone `hermes-office-bridge` user service
 * reads ~/.hermes (state.db + delegation logs + config.yaml) and pushes real
 * subagent tasks into this office. There is no mock mode and no manual test
 * dispatch — every entry on screen comes from live Hermes data.
 */
export const HermesConnectModal: React.FC<HermesConnectModalProps> = ({
  open,
  hermesConnected,
  lastHermesEventAt,
  onClose,
}) => {
  const [copied, setCopied] = React.useState(false);

  if (!open) return null;

  const origin = window.location.origin;
  const snippet = `# systemctl --user status hermes-office-bridge
# The bridge reads live Hermes data (no API calls needed):
#   ~/.hermes/config.yaml                         delegation profile routes (roster)
#   ~/.hermes/state.db                            sessions, tokens, cost
#   ~/.hermes/cache/delegation/live/*/task-*.log  transcripts, prompt, files
#
# It pushes into this office over:
#   POST ${origin}/api/hermes/hook      (task lifecycle: tool_call, token_update, complete, error, stop)
#   POST ${origin}/api/hermes/delegate  (spawn subagent desk on the floor)
#   POST ${origin}/api/hermes/sync      (roster + tasks + totals + USD->PHP rate)
#
# Task data served for the UI:
#   GET  ${origin}/api/tasks
#   GET  ${origin}/api/task?id=<task-id>
#   GET  ${origin}/api/download?task=<task-id>&path=<file>`;

  const handleCopy = () => {
    navigator.clipboard.writeText(snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
      <div className="w-full max-w-2xl rounded-xl border border-[#D8C8B4] bg-[#FAF6F0] text-[#231912] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E5D9CA] px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold">Hermes Bridge · Live Telemetry</h2>
            <p className="mt-0.5 text-xs text-[#6E5B4B]">
              All subagents, tasks, tokens and costs on this page come from live Hermes data pushed
              by the bridge service.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1.5 text-[#6E5B4B] hover:bg-[#EDE4D8] hover:text-[#231912]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5D9CA] bg-white px-3.5 py-2.5">
            <div className="space-y-1">
              <div className="text-[#7B6756]">Bridge Service</div>
              <div className="font-mono-tabular font-medium text-[#231912]">
                hermes-office-bridge.service → {origin}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[#7B6756]">Live Stream Status</div>
              <div
                className={`mt-0.5 font-medium ${
                  hermesConnected ? 'text-emerald-700' : 'text-[#6E5B4B]'
                }`}
              >
                {hermesConnected && lastHermesEventAt
                  ? `Connected · Last event ${new Date(lastHermesEventAt).toLocaleTimeString()}`
                  : 'Waiting for the bridge to sync'}
              </div>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-medium text-[#4A3B30]">Standalone Bridge Notes</span>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 rounded-md border border-[#D8C8B4] bg-white px-2.5 py-1 text-xs font-medium text-[#2C2119] hover:bg-[#F2E9DD]"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-700" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <pre className="font-mono-tabular max-h-56 overflow-auto rounded-lg border border-[#3A2E25] bg-[#1F1916] p-3 text-[11px] leading-relaxed text-[#EFE6D8]">
              {snippet}
            </pre>
          </div>
        </div>

        <div className="flex items-center justify-end border-t border-[#E5D9CA] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-[#2C2119] px-4 py-1.5 text-xs font-medium text-[#FAF6F0] hover:bg-[#423227]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
