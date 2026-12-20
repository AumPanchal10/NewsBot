import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  getWorkspaceAiUsageSummary,
  loadDatabase,
  releaseWorkspaceAiReservation,
  reserveWorkspaceAiQuota,
  resetStorageCacheForTesting,
  settleWorkspaceAiReservation,
} from '../src/server/storage.ts';

async function withTempAiEnv(
  env: Record<string, string>,
  fn: (wsId: string) => Promise<void>
): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aid-ai-resv-'));
  const keys = ['DATA_DIR', ...Object.keys(env)];
  const saved = new Map<string, string | undefined>();
  for (const k of keys) saved.set(k, process.env[k]);

  process.env.DATA_DIR = tmpDir;
  for (const [k, v] of Object.entries(env)) {
    process.env[k] = v;
  }
  resetStorageCacheForTesting();

  try {
    const db = await loadDatabase();
    await fn(db.workspaces[0].workspaceId);
  } finally {
    for (const [k, v] of saved.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    resetStorageCacheForTesting();
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

describe('Atomic AI budget reservations', () => {
  it('allows only maxDailyRequests across simultaneous calls from multiple users', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '2',
        AI_DAILY_USER_MAX_REQUESTS: '5',
        AI_DAILY_WORKSPACE_BUDGET_USD: '5.00',
      },
      async (wsId) => {
        const nowMs = Date.now();
        const attempts = await Promise.all([
          reserveWorkspaceAiQuota(wsId, 'usr-1', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-2', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-3', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-4', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-5', 'article_analysis', { nowMs }),
        ]);

        const allowed = attempts.filter((r) => r.allowed);
        const rejected = attempts.filter((r) => !r.allowed);

        assert.equal(allowed.length, 2);
        assert.equal(rejected.length, 3);

        const db = await loadDatabase();
        const summary = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-1', nowMs);
        assert.equal(summary.requestsToday, 0);
        assert.equal(summary.reservedRequests, 2);
        assert.equal(summary.budgetExceeded, true);
      }
    );
  });

  it('enforces per-user cap atomically without blocking other users inside workspace budget', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '4',
        AI_DAILY_USER_MAX_REQUESTS: '2',
        AI_DAILY_WORKSPACE_BUDGET_USD: '5.00',
      },
      async (wsId) => {
        const nowMs = Date.now();
        const userAAttempts = await Promise.all([
          reserveWorkspaceAiQuota(wsId, 'usr-a', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-a', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-a', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-a', 'article_analysis', { nowMs }),
        ]);

        assert.equal(userAAttempts.filter((r) => r.allowed).length, 2);
        assert.equal(userAAttempts.filter((r) => !r.allowed).length, 2);

        const userB = await reserveWorkspaceAiQuota(wsId, 'usr-b', 'article_analysis', { nowMs });
        assert.equal(userB.allowed, true);
      }
    );
  });

  it('prevents concurrent calls from exceeding the daily USD cost budget', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '10',
        AI_DAILY_USER_MAX_REQUESTS: '10',
        AI_DAILY_WORKSPACE_BUDGET_USD: '0.02',
      },
      async (wsId) => {
        const nowMs = Date.now();
        // Each reservation holds $0.008 -> 2 fit ($0.016 <= $0.02), 3rd would be $0.024 > $0.02
        const attempts = await Promise.all([
          reserveWorkspaceAiQuota(wsId, 'usr-1', 'article_analysis', {
            maxEstimatedCostUsd: 0.008,
            nowMs,
          }),
          reserveWorkspaceAiQuota(wsId, 'usr-2', 'article_analysis', {
            maxEstimatedCostUsd: 0.008,
            nowMs,
          }),
          reserveWorkspaceAiQuota(wsId, 'usr-3', 'article_analysis', {
            maxEstimatedCostUsd: 0.008,
            nowMs,
          }),
          reserveWorkspaceAiQuota(wsId, 'usr-4', 'article_analysis', {
            maxEstimatedCostUsd: 0.008,
            nowMs,
          }),
        ]);

        assert.equal(attempts.filter((r) => r.allowed).length, 2);
        assert.equal(attempts.filter((r) => !r.allowed).length, 2);

        const db = await loadDatabase();
        const summary = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-1', nowMs);
        assert.equal(summary.reservedCostUsd, 0.016);
      }
    );
  });

  it('reconciles reservations against actual cost and releases unused hold difference', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '10',
        AI_DAILY_USER_MAX_REQUESTS: '10',
        AI_DAILY_WORKSPACE_BUDGET_USD: '0.015',
      },
      async (wsId) => {
        const nowMs = Date.now();
        const first = await reserveWorkspaceAiQuota(wsId, 'usr-1', 'article_analysis', {
          maxEstimatedCostUsd: 0.01,
          nowMs,
        });
        assert.equal(first.allowed, true);
        if (!first.allowed) return;

        // While first is in flight ($0.01 held), a second $0.01 reservation must fail ($0.02 > $0.015)
        const blocked = await reserveWorkspaceAiQuota(wsId, 'usr-2', 'article_analysis', {
          maxEstimatedCostUsd: 0.01,
          nowMs,
        });
        assert.equal(blocked.allowed, false);

        // Settle first with actual cost $0.002 -> frees $0.008 difference!
        const settled = await settleWorkspaceAiReservation(
          wsId,
          first.reservation.reservationId,
          'usr-1',
          {
            inputTokens: 1000,
            outputTokens: 680,
            totalTokens: 1680,
            estimatedCostUsd: 0.002,
            estimated: false,
            operation: 'article_analysis',
            durationMs: 950,
          },
          nowMs + 1000
        );
        assert.ok(settled);
        assert.equal(settled.requestsToday, 1);
        assert.equal(settled.reservedRequests, 0);
        assert.equal(settled.reservedCostUsd, 0);
        assert.equal(settled.estimatedCostUsd, 0.002);

        // Now second $0.01 reservation fits cleanly ($0.002 + $0.01 = $0.012 <= $0.015)
        const second = await reserveWorkspaceAiQuota(wsId, 'usr-2', 'article_analysis', {
          maxEstimatedCostUsd: 0.01,
          nowMs: nowMs + 1500,
        });
        assert.equal(second.allowed, true);
      }
    );
  });

  it('releases unused reservations on failure, timeout, or cancellation and expires stale holds', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '2',
        AI_DAILY_USER_MAX_REQUESTS: '2',
        AI_DAILY_WORKSPACE_BUDGET_USD: '1.00',
      },
      async (wsId) => {
        const nowMs = Date.now();
        const r1 = await reserveWorkspaceAiQuota(wsId, 'usr-1', 'weekly_briefing', { nowMs });
        assert.equal(r1.allowed, true);
        if (!r1.allowed) return;

        // Release as timeout -> frees slot, records failedRequests + timedOutRequests
        await releaseWorkspaceAiReservation(
          wsId,
          r1.reservation.reservationId,
          { operation: 'weekly_briefing', timedOut: true },
          nowMs + 500
        );

        let db = await loadDatabase();
        let summary = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-1', nowMs + 500);
        assert.equal(summary.requestsToday, 0);
        assert.equal(summary.reservedRequests, 0);
        assert.equal(summary.failedRequests, 1);
        assert.equal(summary.timedOutRequests, 1);

        // Reserve & release as cancelled -> frees slot without incrementing failedRequests
        const r2 = await reserveWorkspaceAiQuota(wsId, 'usr-1', 'trend_detection', { nowMs });
        assert.equal(r2.allowed, true);
        if (!r2.allowed) return;
        await releaseWorkspaceAiReservation(
          wsId,
          r2.reservation.reservationId,
          { operation: 'trend_detection', cancelled: true },
          nowMs + 600
        );

        db = await loadDatabase();
        summary = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-1', nowMs + 600);
        assert.equal(summary.reservedRequests, 0);
        assert.equal(summary.failedRequests, 1);

        // Stale reservation expires cleanly after TTL without manual release
        const r3 = await reserveWorkspaceAiQuota(wsId, 'usr-1', 'article_analysis', {
          ttlMs: 1000,
          nowMs,
        });
        assert.equal(r3.allowed, true);
        db = await loadDatabase();
        const beforeExpiry = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-1', nowMs + 500);
        const afterExpiry = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-1', nowMs + 1500);
        assert.equal(beforeExpiry.reservedRequests, 1);
        assert.equal(afterExpiry.reservedRequests, 0);

        const r4 = await reserveWorkspaceAiQuota(wsId, 'usr-1', 'article_analysis', {
          nowMs: nowMs + 1500,
        });
        assert.equal(r4.allowed, true);
      }
    );
  });

  it('counts failed call tokens, user attribution, error reasons, and distinguishes zero vs unknown cost in the budget', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '10',
        AI_DAILY_USER_MAX_REQUESTS: '10',
        AI_DAILY_WORKSPACE_BUDGET_USD: '0.02',
      },
      async (wsId) => {
        const nowMs = Date.now();

        // 1. Malformed JSON with measured provider usage -> charged to budget, separate from successes
        const r1 = await reserveWorkspaceAiQuota(wsId, 'usr-fail-a', 'article_analysis', {
          maxEstimatedCostUsd: 0.008,
          nowMs,
        });
        assert.equal(r1.allowed, true);
        if (!r1.allowed) return;
        await releaseWorkspaceAiReservation(
          wsId,
          r1.reservation.reservationId,
          {
            operation: 'article_analysis',
            errorCode: 'MALFORMED_JSON',
            reason: 'AI model returned malformed JSON.',
            inputTokens: 1000,
            outputTokens: 400,
            totalTokens: 1400,
            costUsd: 0.0013,
            budgetCostUsd: 0.0013,
            costStatus: 'measured',
            estimated: false,
          },
          nowMs + 200
        );

        // 2. Timeout with unknown cost -> costUsd: null stored, conservative fallback budgetCostUsd charged
        const r2 = await reserveWorkspaceAiQuota(wsId, 'usr-fail-b', 'weekly_briefing', {
          maxEstimatedCostUsd: 0.015,
          nowMs: nowMs + 300,
        });
        assert.equal(r2.allowed, true);
        if (!r2.allowed) return;
        await releaseWorkspaceAiReservation(
          wsId,
          r2.reservation.reservationId,
          {
            operation: 'weekly_briefing',
            timedOut: true,
            errorCode: 'TIMEOUT',
            reason: 'AI analysis timed out after 45s.',
            inputTokens: null,
            outputTokens: null,
            totalTokens: null,
            costUsd: null,
            budgetCostUsd: 0.004,
            costStatus: 'unknown',
            estimated: true,
          },
          nowMs + 400
        );

        // 3. Confirmed zero-cost rejection -> zeroCostRequests incremented, no budget charge
        const r3 = await reserveWorkspaceAiQuota(wsId, 'usr-fail-a', 'trend_detection', {
          maxEstimatedCostUsd: 0.008,
          nowMs: nowMs + 500,
        });
        assert.equal(r3.allowed, true);
        if (!r3.allowed) return;
        await releaseWorkspaceAiReservation(
          wsId,
          r3.reservation.reservationId,
          {
            operation: 'trend_detection',
            errorCode: 'QUOTA',
            reason: 'Provider quota temporarily reached.',
            inputTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            costUsd: 0,
            budgetCostUsd: 0,
            costStatus: 'zero',
            estimated: false,
          },
          nowMs + 600
        );

        // 4. Mid-flight client abort after dispatch -> unknown cost still charged, not counted as failedRequests
        const r4 = await reserveWorkspaceAiQuota(wsId, 'usr-fail-b', 'article_analysis', {
          maxEstimatedCostUsd: 0.008,
          nowMs: nowMs + 700,
        });
        assert.equal(r4.allowed, true);
        if (!r4.allowed) return;
        await releaseWorkspaceAiReservation(
          wsId,
          r4.reservation.reservationId,
          {
            operation: 'article_analysis',
            cancelled: true,
            errorCode: 'CANCELLED',
            reason: 'Client closed request mid-flight.',
            inputTokens: null,
            outputTokens: null,
            totalTokens: null,
            costUsd: null,
            budgetCostUsd: 0.001,
            costStatus: 'unknown',
            estimated: true,
          },
          nowMs + 800
        );

        const db = await loadDatabase();
        const ws = db.workspaces[0];
        const summaryA = getWorkspaceAiUsageSummary(ws, 'usr-fail-a', nowMs + 900);
        const summaryB = getWorkspaceAiUsageSummary(ws, 'usr-fail-b', nowMs + 900);

        // Successful vs failed tracked separately
        assert.equal(summaryA.requestsToday, 0);
        assert.equal(summaryA.successfulRequests, 0);
        assert.equal(summaryA.failedRequests, 3);
        assert.equal(summaryA.timedOutRequests, 1);
        assert.equal(summaryA.userFailedRequests, 2);
        assert.equal(summaryB.userFailedRequests, 1);

        // Budget includes measured failed cost + unknown fallback charges (0.0013 + 0.004 + 0 + 0.001)
        assert.equal(summaryA.estimatedCostUsd, 0.0063);
        assert.equal(summaryA.successfulCostUsd, 0);
        assert.equal(summaryA.failedCostUsd, 0.0063);
        assert.equal(summaryA.failedTokens, 1400);
        assert.equal(summaryA.totalTokens, 1400);

        // Zero cost vs unknown cost kept strictly distinct
        assert.equal(summaryA.unknownCostRequests, 2);
        assert.equal(summaryA.zeroCostRequests, 1);
        assert.equal(summaryA.costStatus, 'unknown');

        // Error breakdown & safe recent failure log
        assert.equal(summaryA.errorCounts?.MALFORMED_JSON, 1);
        assert.equal(summaryA.errorCounts?.TIMEOUT, 1);
        assert.equal(summaryA.errorCounts?.QUOTA, 1);
        assert.equal(summaryA.recentFailures?.length, 4);

        const timeoutEntry = summaryA.recentFailures?.find((f) => f.errorCode === 'TIMEOUT');
        assert.equal(timeoutEntry?.costUsd, null);
        assert.equal(timeoutEntry?.budgetCostUsd, 0.004);
        assert.equal(timeoutEntry?.costStatus, 'unknown');
        assert.equal(timeoutEntry?.userId, 'usr-fail-b');

        const quotaEntry = summaryA.recentFailures?.find((f) => f.errorCode === 'QUOTA');
        assert.equal(quotaEntry?.costUsd, 0);
        assert.equal(quotaEntry?.budgetCostUsd, 0);
        assert.equal(quotaEntry?.costStatus, 'zero');
        assert.equal(quotaEntry?.userId, 'usr-fail-a');

        const malformedEntry = summaryA.recentFailures?.find((f) => f.errorCode === 'MALFORMED_JSON');
        assert.equal(malformedEntry?.costUsd, 0.0013);
        assert.equal(malformedEntry?.inputTokens, 1000);
        assert.equal(malformedEntry?.outputTokens, 400);
        assert.equal(malformedEntry?.userId, 'usr-fail-a');

        // Per-user records capture failed cost & attribution
        const userARec = ws.aiUsage[0].byUser['usr-fail-a'];
        const userBRec = ws.aiUsage[0].byUser['usr-fail-b'];
        assert.equal(userARec.estimatedCostUsd, 0.0013);
        assert.equal(userARec.zeroCostRequests, 1);
        assert.equal(userBRec.estimatedCostUsd, 0.005);
        assert.equal(userBRec.unknownCostRequests, 2);
      }
    );
  });

  it('enforces shared USD budget across mixed concurrent operations including discussion_pack', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '20',
        AI_DAILY_USER_MAX_REQUESTS: '20',
        AI_DAILY_WORKSPACE_BUDGET_USD: '0.03',
      },
      async (wsId) => {
        const nowMs = Date.now();
        // Default holds: discussion_pack $0.018, weekly_briefing $0.015, article_analysis $0.008
        // Only a subset whose sum <= $0.03 may be approved simultaneously.
        const results = await Promise.all([
          reserveWorkspaceAiQuota(wsId, 'usr-1', 'discussion_pack', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-2', 'weekly_briefing', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-3', 'article_analysis', { nowMs }),
          reserveWorkspaceAiQuota(wsId, 'usr-4', 'trend_detection', { nowMs }),
        ]);

        const allowed = results.filter((r) => r.allowed);
        assert.ok(allowed.length >= 1 && allowed.length <= 2);

        const totalReserved = allowed.reduce((sum, r) => sum + r.reservation.reservedCostUsd, 0);
        assert.ok(totalReserved <= 0.03);

        const db = await loadDatabase();
        const summary = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-1', nowMs);
        assert.equal(summary.reservedRequests, allowed.length);
        assert.equal(summary.reservedCostUsd, Number(totalReserved.toFixed(6)));
      }
    );
  });

  it('attributes midnight-UTC settlements to the original reservation day without polluting the next day', async () => {
    await withTempAiEnv(
      {
        AI_DAILY_WORKSPACE_MAX_REQUESTS: '5',
        AI_DAILY_USER_MAX_REQUESTS: '5',
        AI_DAILY_WORKSPACE_BUDGET_USD: '1.00',
      },
      async (wsId) => {
        const now = Date.now();
        const nextMidnightMs = (Math.floor(now / 86_400_000) + 1) * 86_400_000;
        const beforeMidnightMs = nextMidnightMs - 10_000;
        const afterMidnightMs = nextMidnightMs + 10_000;

        const resv = await reserveWorkspaceAiQuota(wsId, 'usr-utc', 'discussion_pack', {
          nowMs: beforeMidnightMs,
        });
        assert.equal(resv.allowed, true);
        if (!resv.allowed) return;

        await settleWorkspaceAiReservation(
          wsId,
          resv.reservation.reservationId,
          'usr-utc',
          {
            inputTokens: 900,
            outputTokens: 600,
            totalTokens: 1500,
            estimatedCostUsd: 0.0018,
            estimated: false,
            operation: 'discussion_pack',
            durationMs: 2000,
          },
          afterMidnightMs
        );

        const db = await loadDatabase();
        const prevDay = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-utc', beforeMidnightMs);
        const nextDay = getWorkspaceAiUsageSummary(db.workspaces[0], 'usr-utc', afterMidnightMs);

        assert.equal(prevDay.requestsToday, 1);
        assert.equal(prevDay.reservedRequests, 0);
        assert.equal(prevDay.estimatedCostUsd, 0.0018);
        assert.equal(nextDay.requestsToday, 0);
        assert.equal(nextDay.reservedRequests, 0);
        assert.equal(nextDay.estimatedCostUsd, 0);
      }
    );
  });
});

