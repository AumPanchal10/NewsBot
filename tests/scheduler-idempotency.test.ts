import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  buildDeliveryIdempotencyKey,
  claimScheduledDelivery,
  isWithinScheduleWindow,
} from '../src/server/scheduler.ts';
import { mutateDatabase, resetStorageCacheForTesting } from '../src/server/storage.ts';

describe('Durable idempotent scheduled delivery', () => {
  let tmpDir: string;
  const origDataDir = process.env.DATA_DIR;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-intel-sched-'));
    process.env.DATA_DIR = tmpDir;
    resetStorageCacheForTesting();
  });

  afterEach(async () => {
    if (origDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = origDataDir;
    resetStorageCacheForTesting();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('prevents concurrent duplicate claims across simulated instances', async () => {
    const baseMs = Date.parse('2026-12-19T08:00:00Z');
    const [claimA, claimB] = await Promise.all([
      claimScheduledDelivery('ws-default', '2026-12-19', baseMs, 'instance-a', 60_000),
      claimScheduledDelivery('ws-default', '2026-12-19', baseMs, 'instance-b', 60_000),
    ]);

    const winners = [claimA, claimB].filter((c) => c.claimed);
    const losers = [claimA, claimB].filter((c) => !c.claimed);
    assert.equal(winners.length, 1, 'Exactly one instance must claim the delivery slot');
    assert.equal(losers.length, 1);
    assert.equal(losers[0].reason, 'lease_active');
  });

  it('remains idempotent after delivery succeeds even across restarts', async () => {
    const baseMs = Date.parse('2026-12-19T08:00:00Z');
    const first = await claimScheduledDelivery('ws-default', '2026-12-19', baseMs, 'instance-a');
    assert.equal(first.claimed, true);

    await mutateDatabase((db) => {
      const entry = db.scheduledDeliveries.find(
        (d) => d.idempotencyKey === buildDeliveryIdempotencyKey('ws-default', '2026-12-19')
      )!;
      entry.status = 'sent';
      entry.leaseExpiresAt = 0;
    });

    // Simulate restart
    resetStorageCacheForTesting();
    const second = await claimScheduledDelivery('ws-default', '2026-12-19', baseMs + 5000, 'instance-b');
    assert.equal(second.claimed, false);
    assert.equal(second.reason, 'already_sent');

    // Next day is claimable
    const nextDay = await claimScheduledDelivery('ws-default', '2026-12-20', baseMs + 86_400_000, 'instance-b');
    assert.equal(nextDay.claimed, true);
  });

  it('reclaims expired leases after a crash and caps failed retries at 3 attempts', async () => {
    const baseMs = Date.parse('2026-12-19T08:00:00Z');
    const c1 = await claimScheduledDelivery('ws-1', '2026-12-19', baseMs, 'crashed-inst', 1000);
    assert.equal(c1.claimed, true);

    // After lease expires, another instance can recover
    const c2 = await claimScheduledDelivery('ws-1', '2026-12-19', baseMs + 2000, 'live-inst', 1000);
    assert.equal(c2.claimed, true);
    assert.equal(c2.record?.attemptCount, 2);

    // Mark failed twice more to reach cap (3)
    await mutateDatabase((db) => {
      const entry = db.scheduledDeliveries.find((d) => d.workspaceId === 'ws-1')!;
      entry.status = 'failed';
      entry.leaseExpiresAt = 0;
    });
    const c3 = await claimScheduledDelivery('ws-1', '2026-12-19', baseMs + 4000, 'live-inst', 1000);
    assert.equal(c3.claimed, true);
    assert.equal(c3.record?.attemptCount, 3);

    await mutateDatabase((db) => {
      const entry = db.scheduledDeliveries.find((d) => d.workspaceId === 'ws-1')!;
      entry.status = 'failed';
      entry.leaseExpiresAt = 0;
    });
    const c4 = await claimScheduledDelivery('ws-1', '2026-12-19', baseMs + 6000, 'live-inst', 1000);
    assert.equal(c4.claimed, false);
    assert.equal(c4.reason, 'max_attempts_reached');
  });

  it('supports durable catch-up window after restart', () => {
    assert.equal(isWithinScheduleWindow(7 * 60 + 59, 8 * 60), false); // Before scheduled minute
    assert.equal(isWithinScheduleWindow(8 * 60, 8 * 60), true); // Exact minute
    assert.equal(isWithinScheduleWindow(10 * 60 + 30, 8 * 60), true); // 2.5h late catch-up
    assert.equal(isWithinScheduleWindow(15 * 60, 8 * 60), false); // Outside 6h catch-up window
  });
});
