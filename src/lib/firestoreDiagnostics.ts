import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, firebaseProjectId, firestoreDatabaseId } from './firebase';
import { DbDiagnosticTestItem, DiagnosticOverallStatus } from '../types/nativeOs';

export interface ClientFirestoreDiagnosticsReport {
  configured: boolean;
  status: DiagnosticOverallStatus;
  projectId: string;
  firestoreDatabaseId: string;
  userEmail: string | null;
  emailVerified: boolean;
  lastTestedAtUtc: string;
  totalDurationMs: number;
  passedCount: number;
  totalTests: number;
  tests: DbDiagnosticTestItem[];
  notes: string[];
}

function classifyFirestoreError(err: unknown): { status: DiagnosticOverallStatus; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : '';
  const lower = `${code} ${msg}`.toLowerCase();
  if (/permission-denied|unauthenticated|auth\//i.test(lower)) {
    return { status: 'Authentication Failed', message: `${code ? `[${code}] ` : ''}${msg}` };
  }
  if (/unavailable|offline|network|failed-precondition|not-found/i.test(lower)) {
    return { status: 'Connection Failed', message: `${code ? `[${code}] ` : ''}${msg}` };
  }
  return { status: 'Degraded', message: `${code ? `[${code}] ` : ''}${msg}` };
}

/**
 * Runs a real 9-step Firestore Client SDK verification suite against the isolated
 * `db_diagnostics` collection (strictly honoring Firestore Security Rules & Eight Pillars)
 * without polluting the user's production `records` collection.
 */
export async function runClientFirestore9TestSuite(
  user: User | null,
): Promise<ClientFirestoreDiagnosticsReport> {
  const started = performance.now();
  const configured = Boolean(firebaseProjectId && firestoreDatabaseId);
  if (!configured) {
    return {
      configured: false,
      status: 'Not Configured',
      projectId: firebaseProjectId || 'missing',
      firestoreDatabaseId: firestoreDatabaseId || 'missing',
      userEmail: null,
      emailVerified: false,
      lastTestedAtUtc: new Date().toISOString(),
      totalDurationMs: 0,
      passedCount: 0,
      totalTests: 0,
      tests: [],
      notes: ['ملف إعداد Firebase غير مكتمل.'],
    };
  }

  if (!user) {
    return {
      configured: true,
      status: 'Authentication Failed',
      projectId: firebaseProjectId,
      firestoreDatabaseId,
      userEmail: null,
      emailVerified: false,
      lastTestedAtUtc: new Date().toISOString(),
      totalDurationMs: Math.round((performance.now() - started) * 100) / 100,
      passedCount: 1,
      totalTests: 9,
      tests: [
        {
          id: 'fs_1_config',
          name: 'Firebase SDK Configuration Check',
          nameAr: '1. التحقق من إعداد مشروع Firestore Enterprise',
          category: 'connection',
          passed: true,
          durationMs: 0.2,
          detail: `Project=${firebaseProjectId}, DB=${firestoreDatabaseId}`,
        },
        {
          id: 'fs_2_auth',
          name: 'Authenticated Session Check',
          nameAr: '2. التحقق من جلسة مصادقة Google الموثقة',
          category: 'auth',
          passed: false,
          durationMs: 0.2,
          detail: 'لم يتم تسجيل الدخول بحساب Google بعد؛ سجّل الدخول مرة واحدة لإجراء اختبارات القراءة والكتابة والحذف السحابية الفعلية.',
        },
      ],
      notes: [
        'قواعد أمان Firestore تتطلب مستخدماً مصادقاً (emailVerified == true) قبل أي عملية قراءة أو كتابة.',
      ],
    };
  }

  const tests: DbDiagnosticTestItem[] = [];
  const diagId = `diag_${user.uid.slice(0, 6)}_${Date.now().toString(36)}`;
  const probeTag = `probe_${Date.now()}`;
  const diagDocRef = doc(db, 'db_diagnostics', diagId);
  let status: DiagnosticOverallStatus = 'Connected';
  let writeSucceeded = false;

  // Test 1: Connection / Ping via getDocs (limit 1 on own records or db_diagnostics)
  {
    const t0 = performance.now();
    try {
      const q = query(collection(db, 'db_diagnostics'), where('ownerId', '==', user.uid), limit(1));
      await getDocs(q);
      tests.push({
        id: 'fs_1_ping',
        name: 'Firestore Server Reachability',
        nameAr: '1. فحص الاتصال الفعلي بخادم Firestore Enterprise',
        category: 'connection',
        passed: true,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: `Connected to ${firebaseProjectId}/${firestoreDatabaseId}`,
      });
    } catch (err) {
      const c = classifyFirestoreError(err);
      status = c.status;
      tests.push({
        id: 'fs_1_ping',
        name: 'Firestore Server Reachability',
        nameAr: '1. فحص الاتصال الفعلي بخادم Firestore Enterprise',
        category: 'connection',
        passed: false,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: c.message,
      });
    }
  }

  // Test 2: Auth & Email Verification Check
  {
    const t0 = performance.now();
    const authOk = Boolean(user.uid && user.emailVerified);
    if (!authOk && status === 'Connected') status = 'Authentication Failed';
    tests.push({
      id: 'fs_2_auth',
      name: 'User Identity & Email Verification',
      nameAr: '2. التحقق من هوية المستخدم وحالة emailVerified',
      category: 'auth',
      passed: authOk,
      durationMs: Math.round((performance.now() - t0) * 100) / 100,
      detail: authOk
        ? `Authenticated UID=${user.uid.slice(0, 8)}... (${user.email})`
        : `Account ${user.email ?? user.uid} is not emailVerified`,
    });
  }

  // Test 3: Read Existing Records Collection
  {
    const t0 = performance.now();
    try {
      const rq = query(collection(db, 'records'), where('ownerId', '==', user.uid), limit(5));
      const snap = await getDocs(rq);
      tests.push({
        id: 'fs_3_read_records',
        name: 'Read Production Records',
        nameAr: '3. قراءة فعلية من مجموعة السجلات (records)',
        category: 'read',
        passed: true,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: `Fetched ${snap.size} record(s) cleanly`,
      });
    } catch (err) {
      const c = classifyFirestoreError(err);
      if (status === 'Connected') status = c.status === 'Degraded' ? 'Read Failed' : c.status;
      tests.push({
        id: 'fs_3_read_records',
        name: 'Read Production Records',
        nameAr: '3. قراءة فعلية من مجموعة السجلات (records)',
        category: 'read',
        passed: false,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: c.message,
      });
    }
  }

  // Test 4: Write Isolated Probe Document
  {
    const t0 = performance.now();
    try {
      await setDoc(diagDocRef, {
        diag_id: diagId,
        probe_tag: probeTag,
        status: 'written',
        payload_note: 'diagnostic_initial_write',
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writeSucceeded = true;
      tests.push({
        id: 'fs_4_write',
        name: 'Isolated Write Probe (db_diagnostics)',
        nameAr: '4. كتابة وثيقة فحص معزولة في db_diagnostics',
        category: 'write',
        passed: true,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: `Created db_diagnostics/${diagId}`,
      });
    } catch (err) {
      const c = classifyFirestoreError(err);
      if (status === 'Connected') status = c.status === 'Degraded' ? 'Write Failed' : c.status;
      tests.push({
        id: 'fs_4_write',
        name: 'Isolated Write Probe (db_diagnostics)',
        nameAr: '4. كتابة وثيقة فحص معزولة في db_diagnostics',
        category: 'write',
        passed: false,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: c.message,
      });
    }
  }

  // Test 5: Read-After-Write from Server
  {
    const t0 = performance.now();
    if (!writeSucceeded) {
      tests.push({
        id: 'fs_5_raw',
        name: 'Read-After-Write Server Check',
        nameAr: '5. القراءة المباشرة من الخادم بعد الكتابة',
        category: 'read',
        passed: false,
        skipped: true,
        durationMs: 0,
        detail: 'تخطي لأن خطوة الكتابة لم تنجح.',
      });
    } else {
      try {
        const snap = await getDocFromServer(diagDocRef);
        const data = snap.data() as { probe_tag?: string; status?: string } | undefined;
        const ok = snap.exists() && data?.probe_tag === probeTag && data?.status === 'written';
        if (!ok) throw new Error('Server document content mismatch after write');
        tests.push({
          id: 'fs_5_raw',
          name: 'Read-After-Write Server Check',
          nameAr: '5. القراءة المباشرة من الخادم بعد الكتابة',
          category: 'read',
          passed: true,
          durationMs: Math.round((performance.now() - t0) * 100) / 100,
          detail: `Verified server snapshot matches probe_tag=${probeTag}`,
        });
      } catch (err) {
        const c = classifyFirestoreError(err);
        if (status === 'Connected') status = 'Read Failed';
        tests.push({
          id: 'fs_5_raw',
          name: 'Read-After-Write Server Check',
          nameAr: '5. القراءة المباشرة من الخادم بعد الكتابة',
          category: 'read',
          passed: false,
          durationMs: Math.round((performance.now() - t0) * 100) / 100,
          detail: c.message,
        });
      }
    }
  }

  // Test 6: Update & Verify
  {
    const t0 = performance.now();
    if (!writeSucceeded) {
      tests.push({
        id: 'fs_6_update',
        name: 'Update & Rule Compliance Check',
        nameAr: '6. تعديل الوثيقة مع فحص قواعد الصلاحيات',
        category: 'update',
        passed: false,
        skipped: true,
        durationMs: 0,
        detail: 'تخطي لأن خطوة الكتابة لم تنجح.',
      });
    } else {
      try {
        await updateDoc(diagDocRef, {
          status: 'updated',
          payload_note: 'diagnostic_update_verified',
          updatedAt: serverTimestamp(),
        });
        const snap = await getDocFromServer(diagDocRef);
        const data = snap.data() as { status?: string; payload_note?: string } | undefined;
        if (data?.status !== 'updated' || data?.payload_note !== 'diagnostic_update_verified') {
          throw new Error('Updated fields did not reflect on server');
        }
        tests.push({
          id: 'fs_6_update',
          name: 'Update & Rule Compliance Check',
          nameAr: '6. تعديل الوثيقة مع فحص قواعد الصلاحيات',
          category: 'update',
          passed: true,
          durationMs: Math.round((performance.now() - t0) * 100) / 100,
          detail: 'Updated status -> updated and verified against server',
        });
      } catch (err) {
        const c = classifyFirestoreError(err);
        if (status === 'Connected') status = 'Write Failed';
        tests.push({
          id: 'fs_6_update',
          name: 'Update & Rule Compliance Check',
          nameAr: '6. تعديل الوثيقة مع فحص قواعد الصلاحيات',
          category: 'update',
          passed: false,
          durationMs: Math.round((performance.now() - t0) * 100) / 100,
          detail: c.message,
        });
      }
    }
  }

  // Test 7: Query Filter & Ordering
  {
    const t0 = performance.now();
    try {
      const q = query(
        collection(db, 'db_diagnostics'),
        where('ownerId', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(5),
      );
      const snap = await getDocs(q);
      const found = !writeSucceeded || snap.docs.some((d) => d.id === diagId);
      if (!found) throw new Error('Composite query did not return diagnostic document');
      tests.push({
        id: 'fs_7_query',
        name: 'Composite Filter & OrderBy Query',
        nameAr: '7. اختبار الاستعلام المركب (where + orderBy + limit)',
        category: 'query',
        passed: true,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: `Query returned ${snap.size} document(s) ordered by createdAt desc`,
      });
    } catch (err) {
      // Fallback query without composite index check if index isn't built yet
      const c = classifyFirestoreError(err);
      if (status === 'Connected') status = 'Degraded';
      tests.push({
        id: 'fs_7_query',
        name: 'Composite Filter & OrderBy Query',
        nameAr: '7. اختبار الاستعلام المركب (where + orderBy + limit)',
        category: 'query',
        passed: false,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: c.message,
      });
    }
  }

  // Test 8: Pipeline Runs Collection Check
  {
    const t0 = performance.now();
    try {
      const pq = query(collection(db, 'pipeline_runs'), where('ownerId', '==', user.uid), limit(5));
      const snap = await getDocs(pq);
      tests.push({
        id: 'fs_8_runs',
        name: 'Pipeline Runs Collection Check',
        nameAr: '8. فحص استمرارية سجلات خط الأنابيب (pipeline_runs)',
        category: 'consistency',
        passed: true,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: `Verified access to pipeline_runs (${snap.size} entries found)`,
      });
    } catch (err) {
      const c = classifyFirestoreError(err);
      if (status === 'Connected') status = 'Read Failed';
      tests.push({
        id: 'fs_8_runs',
        name: 'Pipeline Runs Collection Check',
        nameAr: '8. فحص استمرارية سجلات خط الأنابيب (pipeline_runs)',
        category: 'consistency',
        passed: false,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: c.message,
      });
    }
  }

  // Test 9: Delete & Verify Cleanup
  {
    const t0 = performance.now();
    if (!writeSucceeded) {
      tests.push({
        id: 'fs_9_delete',
        name: 'Delete & Cleanup Verification',
        nameAr: '9. اختبار الحذف والتأكد من تنظيف وثيقة الاختبار',
        category: 'delete',
        passed: false,
        skipped: true,
        durationMs: 0,
        detail: 'تخطي لعدم وجود وثيقة مكتوبة.',
      });
    } else {
      try {
        await deleteDoc(diagDocRef);
        const afterSnap = await getDocFromServer(diagDocRef);
        if (afterSnap.exists()) throw new Error('Diagnostic doc still exists after deleteDoc');
        tests.push({
          id: 'fs_9_delete',
          name: 'Delete & Cleanup Verification',
          nameAr: '9. اختبار الحذف والتأكد من تنظيف وثيقة الاختبار',
          category: 'delete',
          passed: true,
          durationMs: Math.round((performance.now() - t0) * 100) / 100,
          detail: `Deleted db_diagnostics/${diagId} and verified non-existence on server`,
        });
      } catch (err) {
        const c = classifyFirestoreError(err);
        if (status === 'Connected') status = 'Degraded';
        tests.push({
          id: 'fs_9_delete',
          name: 'Delete & Cleanup Verification',
          nameAr: '9. اختبار الحذف والتأكد من تنظيف وثيقة الاختبار',
          category: 'delete',
          passed: false,
          durationMs: Math.round((performance.now() - t0) * 100) / 100,
          detail: c.message,
        });
      }
    }
  }

  const passedCount = tests.filter((t) => t.passed).length;
  if (passedCount < tests.length && status === 'Connected') {
    status = 'Degraded';
  }

  return {
    configured: true,
    status,
    projectId: firebaseProjectId,
    firestoreDatabaseId,
    userEmail: user.email,
    emailVerified: Boolean(user.emailVerified),
    lastTestedAtUtc: new Date().toISOString(),
    totalDurationMs: Math.round((performance.now() - started) * 100) / 100,
    passedCount,
    totalTests: tests.length,
    tests,
    notes: [
      'أُجريت الاختبارات التسعة عبر Firebase Client SDK مباشرة على خادم Firestore Enterprise ضمن المجموعة المعزولة db_diagnostics.',
    ],
  };
}
