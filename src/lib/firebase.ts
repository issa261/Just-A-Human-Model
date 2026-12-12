import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// Connect explicitly to the provisioned 'intelligence-core' Firestore database
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const firestoreDatabaseId = firebaseConfig.firestoreDatabaseId;
export const firebaseProjectId = firebaseConfig.projectId;

// Persist session in browser storage so user signs in once and stays connected
void setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('Auth persistence setup warning:', err);
});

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
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface FirestoreConnectionProbe {
  ok: boolean;
  latencyMs: number;
  authSignedIn: boolean;
  emailVerified: boolean;
  error?: string;
  code?: string;
}

export async function testConnection(): Promise<FirestoreConnectionProbe> {
  const started = performance.now();
  const currentUser = auth.currentUser;
  if (!currentUser) {
    return {
      ok: false,
      latencyMs: 0,
      authSignedIn: false,
      emailVerified: false,
      code: 'auth/unauthenticated',
      error: 'لم يتم تسجيل الدخول بحساب Google بعد؛ قواعد Firestore تتطلب مصادقة للاتصال.',
    };
  }
  try {
    await getDocFromServer(doc(db, 'db_diagnostics', `ping_${currentUser.uid.slice(0, 8)}`));
    return {
      ok: true,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
      authSignedIn: true,
      emailVerified: Boolean(currentUser.emailVerified),
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const code =
      typeof (error as { code?: unknown })?.code === 'string'
        ? (error as { code: string }).code
        : undefined;
    // permission-denied on non-existent probe doc with read rule if uid mismatch or missing doc is still an error
    return {
      ok: false,
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
      authSignedIn: true,
      emailVerified: Boolean(currentUser.emailVerified),
      code,
      error: msg,
    };
  }
}
