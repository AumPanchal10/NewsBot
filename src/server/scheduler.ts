import { buildDailyDigest } from './digestBuilder.ts';
import { getServerEmailCapabilities, sendEmailViaServerProvider } from './emailDelivery.ts';
import { runCollectionPipeline } from './pipeline.ts';
import { loadDatabase, persistDatabase } from './storage.ts';

let schedulerTimer: NodeJS.Timeout | null = null;
const lastTriggeredDateByWorkspace = new Map<string, string>();

function getLocalClockParts(date: Date, timezone: string): {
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
  return `${targetParts.dateKey} · ${String(deliveryHour).padStart(2, '0')}:${String(deliveryMinute).padStart(2, '0')} (${timezone}, approx. ±15m window)`;
}

export function startDailyScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
  }

  schedulerTimer = setInterval(async () => {
    try {
      const db = await loadDatabase();
      const now = new Date();
      const emailCaps = getServerEmailCapabilities();

      for (const ws of db.workspaces) {
        if (!ws.settings.setupCompleted || !ws.settings.automationActive) continue;

        const clock = getLocalClockParts(now, ws.settings.timezone);
        const lastKey = lastTriggeredDateByWorkspace.get(ws.workspaceId);

        if (
          clock.hour === ws.settings.deliveryHour &&
          clock.minute >= ws.settings.deliveryMinute &&
          clock.minute <= ws.settings.deliveryMinute + 15 &&
          lastKey !== clock.dateKey
        ) {
          lastTriggeredDateByWorkspace.set(ws.workspaceId, clock.dateKey);
          try {
            await runCollectionPipeline('Scheduled', ws.workspaceId);
            const refreshedDb = await loadDatabase();
            const refreshedWs = refreshedDb.workspaces.find((w) => w.workspaceId === ws.workspaceId);
            if (!refreshedWs) continue;

            refreshedWs.settings.nextScheduledRun = computeNextScheduledRunDisplay(
              refreshedWs.settings.timezone,
              refreshedWs.settings.deliveryHour,
              refreshedWs.settings.deliveryMinute,
              refreshedWs.settings.automationActive
            );

            // Attempt server-side automated digest email delivery if recipient & server provider configured
            const recipient = refreshedWs.settings.recipientEmail?.trim();
            if (recipient && emailCaps.anyConfigured && refreshedWs.settings.emailDeliveryProvider !== 'gmail') {
              const appUrl = process.env.APP_URL || 'http://localhost:3000';
              const digest = buildDailyDigest(refreshedWs.archive, refreshedWs.settings, appUrl);
              if (digest.totalNewArticles === 0 && refreshedWs.settings.noNewsBehavior === 'skip') {
                if (refreshedWs.logs.length > 0) {
                  refreshedWs.logs[0].emailStatus = 'Skipped (No New Articles)';
                }
              } else if (
                refreshedWs.settings.lastDigestFingerprint &&
                refreshedWs.settings.lastDigestFingerprint === digest.fingerprint
              ) {
                if (refreshedWs.logs.length > 0) {
                  refreshedWs.logs[0].emailStatus = 'Duplicate Guarded';
                }
              } else {
                const sendResult = await sendEmailViaServerProvider({
                  toEmail: recipient,
                  subject: digest.subject,
                  htmlBody: digest.htmlBody,
                  textBody: digest.textBody,
                  preferredProvider: refreshedWs.settings.emailDeliveryProvider,
                });
                if (sendResult.sent) {
                  refreshedWs.settings.lastDigestSentAt = new Date().toISOString();
                  refreshedWs.settings.lastDigestFingerprint = digest.fingerprint;
                  if (refreshedWs.logs.length > 0) {
                    refreshedWs.logs[0].emailStatus = 'Sent';
                  }
                } else if (refreshedWs.logs.length > 0) {
                  refreshedWs.logs[0].emailStatus = 'Failed';
                  refreshedWs.logs[0].errorDetails =
                    refreshedWs.logs[0].errorDetails || sendResult.error || 'Server email failed.';
                }
              }
            }

            await persistDatabase(refreshedDb);
          } catch {
            // Errors are captured inside runCollectionPipeline execution logs
          }
        }
      }
    } catch {
      // Scheduler tick safety net
    }
  }, 60 * 1000);
}
