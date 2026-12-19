import fs from 'node:fs/promises';
import path from 'node:path';
import { CURRENT_SCHEMA_VERSION, normalizeOrMigrateDatabase } from '../src/server/storage.ts';

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const fileArg = args.find((a) => !a.startsWith('--'));
  const targetPath = fileArg
    ? path.resolve(process.cwd(), fileArg)
    : path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'), 'store.json');

  const raw = await fs.readFile(targetPath, 'utf-8');
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  const { db, migrated } = normalizeOrMigrateDatabase(parsed);

  const summary = {
    path: targetPath,
    schemaVersion: db.schemaVersion,
    expectedSchemaVersion: CURRENT_SCHEMA_VERSION,
    migrated,
    users: db.users.length,
    workspaces: db.workspaces.length,
    totalArticles: db.workspaces.reduce((acc, w) => acc + w.archive.length, 0),
    totalSources: db.workspaces.reduce((acc, w) => acc + w.sources.length, 0),
    totalLogs: db.workspaces.reduce((acc, w) => acc + w.logs.length, 0),
    revokedSessions: db.revokedSessions.length,
    scheduledDeliveries: db.scheduledDeliveries.length,
  };

  console.log(JSON.stringify(summary, null, 2));

  if (dryRun || !migrated) {
    console.log(dryRun ? 'Dry run complete (no files modified).' : 'Store is already at the latest schema version.');
    return;
  }

  const backupPath = `${targetPath}.v1-backup.${Date.now()}.bak`;
  await fs.copyFile(targetPath, backupPath);
  const tmpPath = `${targetPath}.migrate.${process.pid}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(db, null, 2), { encoding: 'utf-8', mode: 0o600 });
  await fs.rename(tmpPath, targetPath);
  console.log(`Migrated successfully. Backup saved at ${backupPath}`);
}

main().catch((err) => {
  console.error('Migration failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
