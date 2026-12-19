import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { AppSettings, WeeklyInsightRecord } from '../shared/types';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: Array<{
      providerId?: string | null;
      email?: string | null;
    }>;
  };
}

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const firebaseAuth = getAuth(app);
export const firestoreDb = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: firebaseAuth.currentUser?.uid,
      email: firebaseAuth.currentUser?.email,
      emailVerified: firebaseAuth.currentUser?.emailVerified,
      isAnonymous: firebaseAuth.currentUser?.isAnonymous,
      tenantId: firebaseAuth.currentUser?.tenantId,
      providerInfo:
        firebaseAuth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testFirestoreConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(firestoreDb, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testFirestoreConnection();

function sanitizeFirestoreId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'default_id';
}

const syncQueue = new Map<string, Promise<void>>();

export async function syncWorkspaceSnapshotToFirestore(params: {
  workspaceId: string;
  workspaceName: string;
  settings: AppSettings;
  insights: WeeklyInsightRecord[];
}): Promise<void> {
  const currentUser = firebaseAuth.currentUser;
  if (!currentUser || !currentUser.emailVerified || !currentUser.email) {
    return;
  }

  const uid = sanitizeFirestoreId(currentUser.uid);
  const rawWsId = params.workspaceId || 'ws-default';
  // Scope the shared backend default workspace ID per Firebase user so distinct
  // accounts never collide on or overwrite a single global workspaces/ws-default doc.
  const wsId =
    rawWsId === 'ws-default'
      ? sanitizeFirestoreId(`ws_${uid}`)
      : sanitizeFirestoreId(rawWsId);
  const key = `${uid}:${wsId}`;
  const prev = syncQueue.get(key) ?? Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(() => runSyncWorkspaceSnapshot(params, uid, wsId, currentUser.email!, currentUser.displayName));
  syncQueue.set(key, next);
  try {
    await next;
  } finally {
    if (syncQueue.get(key) === next) {
      syncQueue.delete(key);
    }
  }
}

async function runSyncWorkspaceSnapshot(
  params: {
    workspaceId: string;
    workspaceName: string;
    settings: AppSettings;
    insights: WeeklyInsightRecord[];
  },
  uid: string,
  wsId: string,
  rawEmail: string,
  rawDisplayName: string | null
): Promise<void> {
  const email = rawEmail.trim().slice(0, 160);
  if (email.length < 5) return;
  const displayName =
    (rawDisplayName || email.split('@')[0] || 'User').trim().slice(0, 80) || 'User';

  // Sync user public + private profile (skipping no-op writes to conserve quota)
  const userDocRef = doc(firestoreDb, 'users', uid);
  const userPrivateRef = doc(firestoreDb, 'users', uid, 'private', 'info');
  try {
    const [existingUser, existingPrivate] = await Promise.all([
      getDoc(userDocRef),
      getDoc(userPrivateRef),
    ]);
    const batch = writeBatch(firestoreDb);
    let userWriteCount = 0;

    if (!existingUser.exists()) {
      batch.set(userDocRef, {
        uid,
        displayName,
        createdAt: serverTimestamp(),
      });
      userWriteCount += 1;
    } else if (existingUser.data()?.displayName !== displayName) {
      batch.update(userDocRef, { displayName });
      userWriteCount += 1;
    }

    if (!existingPrivate.exists()) {
      batch.set(userPrivateRef, {
        uid,
        email,
        updatedAt: serverTimestamp(),
      });
      userWriteCount += 1;
    } else if (existingPrivate.data()?.email !== email) {
      batch.update(userPrivateRef, {
        email,
        updatedAt: serverTimestamp(),
      });
      userWriteCount += 1;
    }

    if (userWriteCount > 0) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  // Check member doc FIRST: firestore.rules allows reading own member doc even
  // before the workspace exists, whereas reading workspaces/{wsId} requires membership.
  const wsRef = doc(firestoreDb, 'workspaces', wsId);
  const memberRef = doc(firestoreDb, 'workspaces', wsId, 'members', uid);
  const rawName = (params.workspaceName || 'Primary Workspace').trim().slice(0, 80);
  const workspaceName = rawName.length >= 2 ? rawName : 'Primary Workspace';
  const rawTz = (params.settings.timezone || 'Asia/Kolkata').trim().slice(0, 64);
  const timezone = rawTz.length >= 2 ? rawTz : 'UTC';
  const rawHour = Number(params.settings.deliveryHour);
  const deliveryHour = Number.isFinite(rawHour)
    ? Math.min(23, Math.max(0, Math.floor(rawHour)))
    : 8;
  const wsPayload = {
    name: workspaceName,
    recipientEmail: (params.settings.recipientEmail || '').trim().slice(0, 160),
    timezone,
    deliveryHour,
    setupCompleted: Boolean(params.settings.setupCompleted),
    automationActive: Boolean(params.settings.automationActive),
    updatedAt: serverTimestamp(),
  };

  let memberRole: 'admin' | 'editor' | 'viewer' | null = null;
  let opType: OperationType = OperationType.GET;
  try {
    const existingMember = await getDoc(memberRef);

    if (!existingMember.exists()) {
      opType = OperationType.WRITE;
      const batch = writeBatch(firestoreDb);
      batch.set(wsRef, {
        workspaceId: wsId,
        ownerId: uid,
        createdAt: serverTimestamp(),
        ...wsPayload,
      });
      batch.set(memberRef, {
        uid,
        workspaceId: wsId,
        email,
        displayName,
        role: 'admin',
        addedAt: serverTimestamp(),
      });
      await batch.commit();
      memberRole = 'admin';
    } else {
      const roleVal = existingMember.data()?.role;
      memberRole =
        roleVal === 'admin' || roleVal === 'editor' || roleVal === 'viewer'
          ? roleVal
          : null;

      if (memberRole === 'admin') {
        opType = OperationType.GET;
        const existingWs = await getDoc(wsRef);
        if (existingWs.exists()) {
          const cur = existingWs.data();
          const hasChanges =
            cur?.name !== wsPayload.name ||
            cur?.recipientEmail !== wsPayload.recipientEmail ||
            cur?.timezone !== wsPayload.timezone ||
            cur?.deliveryHour !== wsPayload.deliveryHour ||
            cur?.setupCompleted !== wsPayload.setupCompleted ||
            cur?.automationActive !== wsPayload.automationActive;
          if (hasChanges) {
            opType = OperationType.WRITE;
            await writeBatch(firestoreDb).update(wsRef, wsPayload).commit();
          }
        }
      }
    }
  } catch (err) {
    handleFirestoreError(err, opType, `workspaces/${wsId}`);
  }

  // Only editors and admins can create workspace insights per firestore.rules
  if (memberRole !== 'admin' && memberRole !== 'editor') {
    return;
  }

  // Sync top 10 weekly insights scoped to workspace
  for (const ins of params.insights.slice(0, 10)) {
    const articleUrl = (ins.articleUrl || '').trim().slice(0, 500);
    const headline = (ins.headline || '').trim().slice(0, 300);
    const publisher = (ins.publisher || '').trim().slice(0, 120);
    const primaryCategory = (ins.primaryCategory || '').trim().slice(0, 80);
    if (articleUrl.length < 8 || !headline || !publisher || !primaryCategory) {
      continue;
    }

    const insightId = sanitizeFirestoreId(ins.insightId);
    const articleId = sanitizeFirestoreId(ins.articleId);
    const insRef = doc(firestoreDb, 'workspaces', wsId, 'insights', insightId);
    try {
      const existingIns = await getDoc(insRef);
      if (!existingIns.exists()) {
        await writeBatch(firestoreDb)
          .set(insRef, {
            insightId,
            workspaceId: wsId,
            articleId,
            headline,
            publisher,
            primaryCategory,
            articleUrl,
            sessionNote: (ins.sessionNote || '').trim().slice(0, 400),
            authorUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
          .commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `workspaces/${wsId}/insights/${insightId}`);
    }
  }
}
