import { buildDailyDigest } from './digestBuilder.ts';
import { getServerEmailCapabilities, sendEmailViaServerProvider } from './emailDelivery.ts';
import { runCollectionPipeline } from './pipeline.ts';
import { resolveSafeAppBaseUrl } from './security.ts';
import {
  INSTANCE_ID,
  loadDatabase,
  mutateDatabase,
  type ScheduledDeliveryRecord,
} from './storage.ts';
import type { ExecutionLog } from '../shared/types.ts';

const DELIVERY_LEASE_MS = 10 * 60 * 1000;
const DELIVERY_HEARTBEAT_MS = 60 * 1000;
const MAX_DELIVERY_ATTEMPTS = 3;
const CATCH_UP_WINDOW_MINUTES = 6 * 60; // 6-hour catch-up window after scheduled time

let schedulerTimer: NodeJS.Timeout | null = null;

export function getLocalClockParts(date: Date, timezone: string): {
  dateKey: string;
  hour: number;
  minute: number;
  displayLabel: string;
} {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone || 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(date);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const dateKey = `${map.year}-${map.month}-${map.day}`;
    const hour = Number(map.hour) % 24;
    const minute = Number(map.minute);
    const displayLabel = `${dateKey} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} (${timezone})`;
    return { dateKey, hour, minute, displayLabel };
  } catch {
    return {
      dateKey: date.toISOString().slice(0, 10),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      displayLabel: date.toISOString(),
    };
  }
}

export function computeNextScheduledRunDisplay(
  timezone: string,
  deliveryHour: number,
  deliveryMinute: number,
  active: boolean
): string | null {
  if (!active) return null;
  const now = new Date();
  const current = getLocalClockParts(now, timezone);
  const nowMinutes = current.hour * 60 + current.minute;
  const targetMinutes = deliveryHour * 60 + deliveryMinute;
  const targetDate = nowMinutes < targetMinutes ? now : new Date(now.getTime() + 24 * 3600 * 1000);
  const targetParts = getLocalClockParts(targetDate, timezone);
  return `${targetParts.dateKey} · ${String(deliveryHour).padStart(2, '0')}:${String(deliveryMinute).padStart(2, '0')} (${timezone}, durable catch-up enabled)`;
}

export function isWithinScheduleWindow(
  nowMinutes: number,
  targetMinutes: number,
  catchUpWindowMinutes = CATCH_UP_WINDOW_MINUTES
): boolean {
  return nowMinutes >= targetMinutes && nowMinutes <= targetMinutes + catchUpWindowMinutes;
}

export function buildDeliveryIdempotencyKey(workspaceId: string, dateKey: string): string {
  return `${workspaceId}:${dateKey}`;
}

/**
 * Atomically claims a scheduled delivery slot for (workspaceId, dateKey) using
 * a persistent lease inside mutateDatabase(). Prevents duplicate emails across
 * multiple instances and restarts while allowing lease recovery on crash.
 */
export async function claimScheduledDelivery(
  workspaceId: string,
  dateKey: string,
  nowMs = Date.now(),
  ownerInstanceId = INSTANCE_ID,
  leaseDurationMs = DELIVERY_LEASE_MS
): Promise<{ claimed: boolean; record: ScheduledDeliveryRecord | null; reason?: string }> {
  const idempotencyKey = buildDeliveryIdempotencyKey(workspaceId, dateKey);

  return mutateDatabase((db) => {
    const existing = db.scheduledDeliveries.find((d) => d.idempotencyKey === idempotencyKey);
    const nowIso = new Date(nowMs).toISOString();

    if (existing) {
      if (
        existing.status === 'sent' ||
        existing.status === 'skipped' ||
        existing.status === 'duplicate_guarded'
      ) {
        return { claimed: false, record: existing, reason: `already_${existing.status}` };
      }
      if (
        (existing.status === 'claimed' || existing.status === 'collecting') &&
        existing.leaseExpiresAt > nowMs
      ) {
        return { claimed: false, record: existing, reason: 'lease_active' };
      }
      if (existing.status === 'failed' && existing.attemptCount >= MAX_DELIVERY_ATTEMPTS) {
        return { claimed: false, record: existing, reason: 'max_attempts_reached' };
      }

      existing.status = 'claimed';
      existing.ownerInstanceId = ownerInstanceId;
      existing.leaseExpiresAt = nowMs + leaseDurationMs;
      existing.attemptCount += 1;
      existing.updatedAt = nowIso;
      return { claimed: true, record: existing };
    }

    const record: ScheduledDeliveryRecord = {
      idempotencyKey,
      workspaceId,
      dateKey,
      status: 'claimed',
      ownerInstanceId,
      leaseExpiresAt: nowMs + leaseDurationMs,
      attemptCount: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    db.scheduledDeliveries.push(record);
    return { claimed: true, record };
  });
}

export async function renewScheduledDeliveryLease(
  idempotencyKey: string,
  ownerInstanceId = INSTANCE_ID,
  leaseDurationMs = DELIVERY_LEASE_MS,
  nowMs = Date.now()
): Promise<boolean> {
  return mutateDatabase((db) => {
    const entry = db.scheduledDeliveries.find((d) => d.idempotencyKey === idempotencyKey);
    if (!entry || entry.ownerInstanceId !== ownerInstanceId) {
      return false;
    }
    if (entry.status !== 'claimed' && entry.status !== 'collecting') {
      return false;
    }
    entry.leaseExpiresAt = nowMs + leaseDurationMs;
    entry.updatedAt = new Date(nowMs).toISOString();
    return true;
  });
}

async function finalizeScheduledDelivery(
  idempotencyKey: string,
  ownerInstanceId: string,
  patch: Partial<
    Pick<
      ScheduledDeliveryRecord,
      'status' | 'executionId' | 'digestFingerprint' | 'emailStatus' | 'lastError'
    >
  >
): Promise<boolean> {
  return mutateDatabase((db) => {
    const entry = db.scheduledDeliveries.find((d) => d.idempotencyKey === idempotencyKey);
    if (!entry || entry.ownerInstanceId !== ownerInstanceId) return false;
    Object.assign(entry, patch, {
      leaseExpiresAt: 0,
      updatedAt: new Date().toISOString(),
    });
    return true;
  });
}

export async function runSchedulerTick(now = new Date()): Promise<void> {
  const db = await loadDatabase();
  const emailCaps = getServerEmailCapabilities();

  for (const ws of db.workspaces) {
    if (!ws.settings.setupCompleted || !ws.settings.automationActive) continue;

    const clock = getLocalClockParts(now, ws.settings.timezone);
    const nowMinutes = clock.hour * 60 + clock.minute;
    const targetMinutes = ws.settings.deliveryHour * 60 + ws.settings.deliveryMinute;

    if (!isWithinScheduleWindow(nowMinutes, targetMinutes)) {
      continue;
    }

    const claim = await claimScheduledDelivery(ws.workspaceId, clock.dateKey, now.getTime());
    if (!claim.claimed || !claim.record) {
      continue;
    }

    const idempotencyKey = claim.record.idempotencyKey;
    const ownerInstanceId = claim.record.ownerInstanceId;
    let deliveryLeaseLost = false;
    const heartbeatTimer = setInterval(() => {
      renewScheduledDeliveryLease(idempotencyKey, ownerInstanceId)
        .then((renewed) => {
          if (!renewed) deliveryLeaseLost = true;
        })
        .catch(() => undefined);
    }, DELIVERY_HEARTBEAT_MS);
    heartbeatTimer.unref?.();

    try {
      const movedToCollecting = await mutateDatabase((txDb) => {
        const entry = txDb.scheduledDeliveries.find((d) => d.idempotencyKey === idempotencyKey);
        if (!entry || entry.ownerInstanceId !== ownerInstanceId) {
          return false;
        }
        entry.status = 'collecting';
        entry.updatedAt = new Date().toISOString();
        return true;
      });
      if (!movedToCollecting) continue;

      const runResult = await runCollectionPipeline('Scheduled', ws.workspaceId);
      if (deliveryLeaseLost) {
        continue;
      }

      // Build email decision from freshest state
      let finalEmailStatus: ExecutionLog['emailStatus'] = 'Not Triggered';
      let finalDeliveryStatus: ScheduledDeliveryRecord['status'] = 'skipped';
      let digestFingerprint: string | undefined;
      let lastError: string | undefined;
      let emailJob: {
        toEmail: string;
        subject: string;
        htmlBody: string;
        textBody: string;
        preferredProvider: typeof ws.settings.emailDeliveryProvider;
      } | null = null;

      await mutateDatabase((txDb) => {
        const entry = txDb.scheduledDeliveries.find((d) => d.idempotencyKey === idempotencyKey);
        if (!entry || entry.ownerInstanceId !== ownerInstanceId) {
          deliveryLeaseLost = true;
          return;
        }
        const refreshedWs = txDb.workspaces.find((w) => w.workspaceId === ws.workspaceId);
        if (!refreshedWs) return;

        refreshedWs.settings.nextScheduledRun = computeNextScheduledRunDisplay(
          refreshedWs.settings.timezone,
          refreshedWs.settings.deliveryHour,
          refreshedWs.settings.deliveryMinute,
          refreshedWs.settings.automationActive
        );

        const recipient = refreshedWs.settings.recipientEmail?.trim();
        if (recipient && emailCaps.anyConfigured && refreshedWs.settings.emailDeliveryProvider !== 'gmail') {
          let appUrl: string;
          try {
            appUrl = resolveSafeAppBaseUrl();
          } catch (err) {
            finalEmailStatus = 'Failed';
            finalDeliveryStatus = 'failed';
            lastError =
              err instanceof Error
                ? err.message
                : 'APP_URL must be configured in production for scheduled digest links.';
            if (refreshedWs.logs.length > 0) {
              refreshedWs.logs[0].emailStatus = 'Failed';
              refreshedWs.logs[0].errorDetails = refreshedWs.logs[0].errorDetails || lastError;
            }
            return;
          }
          const digest = buildDailyDigest(refreshedWs.archive, refreshedWs.settings, appUrl);
          digestFingerprint = digest.fingerprint;

          if (digest.totalNewArticles === 0 && refreshedWs.settings.noNewsBehavior === 'skip') {
            finalEmailStatus = 'Skipped (No New Articles)';
            finalDeliveryStatus = 'skipped';
            if (refreshedWs.logs.length > 0) refreshedWs.logs[0].emailStatus = finalEmailStatus;
          } else if (
            refreshedWs.settings.lastDigestFingerprint &&
            refreshedWs.settings.lastDigestFingerprint === digest.fingerprint
          ) {
            finalEmailStatus = 'Duplicate Guarded';
            finalDeliveryStatus = 'duplicate_guarded';
            if (refreshedWs.logs.length > 0) refreshedWs.logs[0].emailStatus = finalEmailStatus;
          } else {
            emailJob = {
              toEmail: recipient,
              subject: digest.subject,
              htmlBody: digest.htmlBody,
              textBody: digest.textBody,
              preferredProvider: refreshedWs.settings.emailDeliveryProvider,
            };
          }
        }
      });

      if (deliveryLeaseLost) {
        continue;
      }

      if (emailJob) {
        const sendResult = await sendEmailViaServerProvider(emailJob);
        if (sendResult.sent) {
          finalEmailStatus = 'Sent';
          finalDeliveryStatus = 'sent';
          await mutateDatabase((txDb) => {
            const entry = txDb.scheduledDeliveries.find((d) => d.idempotencyKey === idempotencyKey);
            if (!entry || entry.ownerInstanceId !== ownerInstanceId) {
              deliveryLeaseLost = true;
              return;
            }
            const refreshedWs = txDb.workspaces.find((w) => w.workspaceId === ws.workspaceId);
            if (!refreshedWs) return;
            refreshedWs.settings.lastDigestSentAt = new Date().toISOString();
            if (digestFingerprint) refreshedWs.settings.lastDigestFingerprint = digestFingerprint;
            if (refreshedWs.logs.length > 0) refreshedWs.logs[0].emailStatus = 'Sent';
          });
        } else {
          finalEmailStatus = 'Failed';
          finalDeliveryStatus = 'failed';
          lastError = sendResult.error || 'Server email delivery failed.';
          await mutateDatabase((txDb) => {
            const entry = txDb.scheduledDeliveries.find((d) => d.idempotencyKey === idempotencyKey);
            if (!entry || entry.ownerInstanceId !== ownerInstanceId) return;
            const refreshedWs = txDb.workspaces.find((w) => w.workspaceId === ws.workspaceId);
            if (!refreshedWs) return;
            if (refreshedWs.logs.length > 0) {
              refreshedWs.logs[0].emailStatus = 'Failed';
              refreshedWs.logs[0].errorDetails = refreshedWs.logs[0].errorDetails || lastError!;
            }
          });
        }
      }

      if (!deliveryLeaseLost) {
        await finalizeScheduledDelivery(idempotencyKey, ownerInstanceId, {
          status: finalDeliveryStatus,
          executionId: runResult.log.executionId,
          digestFingerprint,
          emailStatus: finalEmailStatus,
          lastError,
        });
      }
    } catch (err) {
      if (!deliveryLeaseLost) {
        await finalizeScheduledDelivery(idempotencyKey, ownerInstanceId, {
          status: 'failed',
          emailStatus: 'Failed',
          lastError: err instanceof Error ? err.message : 'Scheduled delivery failed.',
        });
      }
    } finally {
      clearInterval(heartbeatTimer);
    }
  }
}

export function startDailyScheduler(): void {
  stopDailyScheduler();
  // Run an immediate catch-up tick shortly after startup to recover missed runs from restarts
  const startupTimer = setTimeout(() => {
    runSchedulerTick().catch(() => undefined);
  }, 10 * 1000);
  startupTimer.unref?.();

  schedulerTimer = setInterval(() => {
    runSchedulerTick().catch(() => undefined);
  }, 60 * 1000);
  schedulerTimer.unref?.();
}

export function stopDailyScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}
