import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { ExecutionLog } from '../shared/types';

interface ExecutionLogsProps {
  logs: ExecutionLog[];
}

export const ExecutionLogs: React.FC<ExecutionLogsProps> = ({ logs }) => {
  const [expandedId, setExpandedId] = useState<string | null>(logs[0]?.executionId || null);

  const successRuns = logs.filter((l) => l.executionStatus === 'Success').length;
  const failedRuns = logs.filter((l) => l.executionStatus === 'Failed').length;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="font-display text-lg font-semibold text-[#182235]">Pipeline Execution Logs</h2>
        <p className="mt-1 text-xs text-[#64748B]">
          Automated daily scheduler and manual collection runs, duplicate counts, and feed diagnostics.
        </p>
      </div>

      {/* Summary Row */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
          <div className="text-xs font-medium text-[#64748B]">Total Recorded Runs</div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#182235]">{logs.length}</div>
        </div>
        <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
          <div className="text-xs font-medium text-[#64748B]">Clean Successes</div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#21A67A]">{successRuns}</div>
        </div>
        <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
          <div className="text-xs font-medium text-[#64748B]">Failed Runs</div>
          <div className="font-mono-tabular mt-2 text-2xl font-bold text-[#DC5555]">{failedRuns}</div>
        </div>
      </div>

      {logs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center text-sm text-[#64748B]">
          No automation or manual runs logged yet. Use <strong>Collect Now</strong> in the top bar to execute your first collection.
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E5EAF2] bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5EAF2] bg-[#F8FAFC] text-[#64748B]">
                  <th className="px-5 py-3 font-semibold">Execution</th>
                  <th className="px-4 py-3 font-semibold">Trigger</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Duration</th>
                  <th className="px-4 py-3 font-semibold text-right">Sources</th>
                  <th className="px-4 py-3 font-semibold text-right">Accepted / Dups</th>
                  <th className="px-4 py-3 font-semibold">Email Status</th>
                  <th className="px-5 py-3 font-semibold text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF2]">
                {logs.map((log) => {
                  const isOpen = expandedId === log.executionId;
                  return (
                    <React.Fragment key={log.executionId}>
                      <tr className="hover:bg-slate-50/70">
                        <td className="px-5 py-3.5">
                          <div className="font-mono-tabular font-semibold text-[#182235]">
                            {log.executionId}
                          </div>
                          <div className="font-mono-tabular mt-0.5 text-[11px] text-[#64748B]">
                            {new Date(log.executionStart).toLocaleString()}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-[#334155] whitespace-nowrap">{log.triggerType}</td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              log.executionStatus === 'Success'
                                ? 'text-[#21A67A]'
                                : log.executionStatus === 'Partial Success'
                                  ? 'text-[#D97706]'
                                  : 'text-[#DC5555]'
                            }`}
                          >
                            {log.executionStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular text-[#334155]">
                          {(log.durationMs / 1000).toFixed(2)}s
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular text-[#334155]">
                          {log.successfulSources}/{log.sourcesAttempted}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono-tabular text-[#182235]">
                          {log.articlesAccepted} / {log.duplicatesRemoved}
                        </td>
                        <td className="px-4 py-3.5 text-[#475569] whitespace-nowrap">
                          {log.emailStatus}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isOpen ? null : log.executionId)}
                            className="inline-flex items-center gap-1 rounded-md border border-[#E5EAF2] px-2.5 py-1 text-xs font-medium text-[#182235] hover:bg-slate-50 whitespace-nowrap"
                          >
                            {isOpen ? 'Hide' : 'Inspect'}
                            {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-[#F8FAFC]">
                          <td colSpan={8} className="px-5 py-4">
                            <div className="text-xs text-[#334155]">
                              <div>
                                <strong>Discovered:</strong>{' '}
                                <span className="font-mono-tabular">{log.articlesDiscovered}</span> ·{' '}
                                <strong>Accepted:</strong>{' '}
                                <span className="font-mono-tabular">{log.articlesAccepted}</span> ·{' '}
                                <strong>Duplicates Removed:</strong>{' '}
                                <span className="font-mono-tabular">{log.duplicatesRemoved}</span> ·{' '}
                                <strong>Failed Sources:</strong>{' '}
                                <span className="font-mono-tabular">{log.failedSources}</span>
                              </div>
                              {log.errorDetails && (
                                <div className="mt-2 text-[#DC5555]">
                                  <strong>Summary:</strong> {log.errorDetails}
                                </div>
                              )}
                              {log.feedErrors.length > 0 && (
                                <ul className="mt-2 space-y-1 border-t border-[#E5EAF2] pt-2 text-[#DC5555]">
                                  {log.feedErrors.map((fe) => (
                                    <li key={fe.sourceId}>
                                      {fe.sourceName} ({fe.sourceId}): {fe.error}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
