import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  assertSessionSecurityConfig,
  createSessionToken,
  hashPassword,
  revokeSessionTokenDurable,
  verifyPassword,
  verifySessionSignature,
  verifySessionTokenDurable,
} from '../src/server/sessionAuth.ts';
import {
  mutateDatabase,
  resetStorageCacheForTesting,
} from '../src/server/storage.ts';

describe('Session security & durable revocation', () => {
  let tmpDir: string;
  const origNodeEnv = process.env.NODE_ENV;
  const origSecret = process.env.SESSION_SECRET;
  const origDataDir = process.env.DATA_DIR;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-intel-auth-'));
    process.env.DATA_DIR = tmpDir;
    process.env.NODE_ENV = 'test';
    process.env.SESSION_SECRET = 'test-signing-secret-with-more-than-32-chars!!';
    resetStorageCacheForTesting();
  });

  afterEach(async () => {
    process.env.NODE_ENV = origNodeEnv;
    if (origSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = origSecret;
    if (origDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = origDataDir;
    resetStorageCacheForTesting();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('hashes passwords with scrypt and verifies timing-safely', () => {
    const hash = hashPassword('StrongPass!234');
    assert.ok(hash.includes(':'));
    assert.equal(verifyPassword('StrongPass!234', hash), true);
    assert.equal(verifyPassword('WrongPassword', hash), false);
    assert.equal(verifyPassword('StrongPass!234', undefined), false);
  });

  it('requires a >= 32 character SESSION_SECRET when NODE_ENV=production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.SESSION_SECRET;
    assert.throws(() => assertSessionSecurityConfig(), /SESSION_SECRET/i);

    process.env.SESSION_SECRET = 'too-short';
    assert.throws(() => assertSessionSecurityConfig(), /SESSION_SECRET/i);

    process.env.SESSION_SECRET = 'a'.repeat(32);
    assert.doesNotThrow(() => assertSessionSecurityConfig());
  });

  it('rejects tampered session tokens', () => {
    const token = createSessionToken(
      { userId: 'u1', name: 'Alice', email: 'alice@example.com', role: 'admin' },
      0
    );
    const [payload, sig] = token.split('.');
    const tampered = `${payload}x.${sig}`;
    assert.equal(verifySessionSignature(tampered), null);
    assert.ok(verifySessionSignature(token));
  });

  it('persists session revocation durably across memory cache resets (restarts)', async () => {
    const token = createSessionToken(
      { userId: 'u1', name: 'Alice', email: 'alice@example.com', role: 'admin' },
      0
    );
    assert.ok(await verifySessionTokenDurable(token));

    const revoked = await revokeSessionTokenDurable(token);
    assert.equal(revoked, true);

    // Simulate process restart by dropping in-memory cache
    resetStorageCacheForTesting();
    assert.equal(await verifySessionTokenDurable(token), null);
  });

  it('invalidates all existing tokens when account sessionEpoch increments (password change/reset)', async () => {
    await mutateDatabase((db) => {
      db.users.push({
        userId: 'u-epoch',
        name: 'Bob',
        email: 'bob@example.com',
        passwordHash: hashPassword('OldPassword123!'),
        sessionEpoch: 1,
        createdAt: new Date().toISOString(),
      });
    });

    const oldToken = createSessionToken(
      { userId: 'u-epoch', name: 'Bob', email: 'bob@example.com', role: 'editor' },
      1
    );
    assert.ok(await verifySessionTokenDurable(oldToken));

    // Rotate epoch (like password reset)
    await mutateDatabase((db) => {
      const user = db.users.find((u) => u.userId === 'u-epoch')!;
      user.sessionEpoch = 2;
    });

    resetStorageCacheForTesting();
    assert.equal(await verifySessionTokenDurable(oldToken), null);

    const newToken = createSessionToken(
      { userId: 'u-epoch', name: 'Bob', email: 'bob@example.com', role: 'editor' },
      2
    );
    assert.ok(await verifySessionTokenDurable(newToken));
  });
});
