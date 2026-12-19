import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  CURRENT_SCHEMA_VERSION,
  loadDatabase,
  mutateDatabase,
  normalizeOrMigrateDatabase,
  resetStorageCacheForTesting,
} from '../src/server/storage.ts';

describe('Transactional storage & legacy migration', () => {
  let tmpDir: string;
  const origDataDir = process.env.DATA_DIR;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-intel-store-'));
    process.env.DATA_DIR = tmpDir;
    resetStorageCacheForTesting();
  });

  afterEach(async () => {
    if (origDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = origDataDir;
    resetStorageCacheForTesting();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('migrates legacy single-tenant store.json cleanly into schemaVersion 2 without data loss', async () => {
    const legacy = {
      settings: {
        workspaceName: 'Legacy Newsroom',
        setupCompleted: true,
        recipientEmail: 'editor@example.com',
      },
      sources: [],
      categories: [],
      archive: [
        {
          articleId: 'ART-1',
          dateCollected: '2026-12-01T00:00:00.000Z',
          publicationDate: '2026-12-01T00:00:00.000Z',
          publicationDateEstimated: false,
          primaryCategory: 'Media & Entertainment AI',
          secondaryTags: ['Streaming'],
          mediaSubcategories: ['D3'],
          headline: 'Legacy archived article preserved',
          publisher: 'Test Publisher',
          sourceId: 'SRC-D01',
          sourceGroup: 'D',
          sourceTier: 1,
          region: 'US',
          description: 'Sample',
          articleUrl: 'https://example.com/article-1',
          priority: 'HIGH PRIORITY',
          priorityScore: 90,
          scoreReasons: ['Test'],
          mediaRelevanceScore: 85,
          duplicateGroupId: 'GRP-1',
          relatedCoverage: [],
        },
      ],
      logs: [{ executionId: 'EXE-OLD' }],
      weeklyInsights: [{ insightId: 'INS-1', headline: 'Key trend' }],
      authAccount: {
        name: 'Legacy Admin',
        email: 'legacy@example.com',
        passwordHash: 'salt:hash',
      },
    };

    const { db, migrated } = normalizeOrMigrateDatabase(legacy);
    assert.equal(migrated, true);
    assert.equal(db.schemaVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(db.users.length, 1);
    assert.equal(db.users[0].email, 'legacy@example.com');
    assert.equal(db.users[0].sessionEpoch, 0);
    assert.equal(db.workspaces.length, 1);
    assert.equal(db.workspaces[0].name, 'Legacy Newsroom');
    assert.equal(db.workspaces[0].archive.length, 1);
    assert.equal(db.workspaces[0].archive[0].articleId, 'ART-1');
    assert.equal(db.workspaces[0].logs.length, 1);
    assert.equal(db.workspaces[0].weeklyInsights.length, 1);
    assert.deepEqual(db.revokedSessions, []);
    assert.deepEqual(db.scheduledDeliveries, []);
    assert.deepEqual(db.collectionLocks, []);
    assert.deepEqual(db.rateLimits, []);
    assert.deepEqual(db.workspaces[0].weeklyBriefings, []);
  });

  it('serializes concurrent mutateDatabase calls without losing writes', async () => {
    await loadDatabase();

    await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        mutateDatabase((db) => {
          db.users.push({
            userId: `usr-${idx}`,
            name: `User ${idx}`,
            email: `user${idx}@example.com`,
            sessionEpoch: 0,
            createdAt: new Date().toISOString(),
          });
        })
      )
    );

    resetStorageCacheForTesting();
    const reloaded = await loadDatabase();
    assert.equal(reloaded.users.length, 12, 'All 12 concurrent mutations must persist cleanly');
  });
});
