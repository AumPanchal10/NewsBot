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
  const wsId = sanitizeFirestoreId(params.workspaceId || 'ws_default');
  const displayName = (currentUser.displayName || currentUser.email.split('@')[0] || 'User').slice(0, 80);

  // Sync user public + private profile
  const userDocRef = doc(firestoreDb, 'users', uid);
  const userPrivateRef = doc(firestoreDb, 'users', uid, 'private', 'info');
  try {
    const existingUser = await getDoc(userDocRef);
    const batch = writeBatch(firestoreDb);
    if (!existingUser.exists()) {
      batch.set(userDocRef, {
        uid,
        displayName,
        createdAt: serverTimestamp(),
      });
    } else if (existingUser.data()?.displayName !== displayName) {
      batch.update(userDocRef, { displayName });
    }
    batch.set(userPrivateRef, {
      uid,
      email: currentUser.email.slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  // Sync workspace + atomic admin member record
  const wsRef = doc(firestoreDb, 'workspaces', wsId);
  const memberRef = doc(firestoreDb, 'workspaces', wsId, 'members', uid);
  try {
    const existingWs = await getDoc(wsRef);
    const wsPayload = {
      name: (params.workspaceName || 'Primary Workspace').slice(0, 80),
      recipientEmail: (params.settings.recipientEmail || '').slice(0, 160),
      timezone: (params.settings.timezone || 'Asia/Kolkata').slice(0, 64),
      deliveryHour: Math.min(23, Math.max(0, Math.floor(params.settings.deliveryHour || 8))),
      setupCompleted: Boolean(params.settings.setupCompleted),
      automationActive: Boolean(params.settings.automationActive),
      updatedAt: serverTimestamp(),
    };

    if (!existingWs.exists()) {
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
        email: currentUser.email.slice(0, 160),
        displayName,
        role: 'admin',
        addedAt: serverTimestamp(),
      });
      await batch.commit();
    } else if (existingWs.data()?.ownerId === uid) {
      await writeBatch(firestoreDb).update(wsRef, wsPayload).commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${wsId}`);
  }

  // Sync top 10 weekly insights scoped to workspace
  for (const ins of params.insights.slice(0, 10)) {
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
            headline: ins.headline.slice(0, 300),
            publisher: ins.publisher.slice(0, 120),
            primaryCategory: ins.primaryCategory.slice(0, 80),
            articleUrl: ins.articleUrl.slice(0, 500),
            sessionNote: (ins.sessionNote || '').slice(0, 400),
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
