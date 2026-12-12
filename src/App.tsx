import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { AddRecordModal } from './components/AddRecordModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { DatasetManagerPage, EtlWorkbenchPage } from './components/os/DataAndEtlPages';
import { DirectChatPage } from './components/os/DirectChatPage';
import { KnowledgeCenterPage, MemoryManagerPage } from './components/os/KnowledgeAndMemoryPages';
import { NeuralBrainPage } from './components/os/NeuralBrainPage';
import { OsSidebar } from './components/os/OsSidebar';
import {
  ModelArchitecturePage,
  ModelManagerPage,
  OverviewPage,
} from './components/os/OverviewAndModelsPages';
import { QualityCenterPage } from './components/os/QualityCenterPage';
import {
  CloudStatusPage,
  SecurityCenterPage,
  SettingsTokenizerPage,
  SystemLogsPage,
} from './components/os/SystemOpsPages';
import { EvaluationLabPage, TrainingStudioPage } from './components/os/TrainingAndEvalPages';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import { cleanAndNormalizeRecords } from './lib/pipelineEngine';
import { computeNeuralTelemetry } from './lib/retrievalEngine';
import {
  ActiveModelSummary,
  BrainEvent,
  CloudStatusReport,
  OsPageId,
  SamplingControls,
  SystemMetrics,
} from './types/nativeOs';
import {
  CleanedRecordPayload,
  NeuralTraceRun,
  NexusRecord,
  PipelineRunLog,
  PipelineStats,
  RecordStatus,
  ScheduledSource,
} from './types/nexus';

const LOCAL_RECORDS_KEY = 'nexus_workspace_records_v1';
const LOCAL_RUNS_KEY = 'nexus_workspace_runs_v1';
const LOCAL_TRACES_KEY = 'nexus_neural_traces_v1';
const LOCAL_SCHEDULES_KEY = 'nexus_scheduled_sources_v1';
const LOCAL_SAMPLING_KEY = 'nexus_native_sampling_v1';

const DEFAULT_SAMPLING: SamplingControls = {
  maxNewTokens: 28,
  temperature: 0.75,
  topK: 24,
  topP: 0.9,
  repetitionPenalty: 1.15,
};

const SAMPLE_SEED_INPUT = [
  {
    id: 'NX-101',
    title: 'Core API Gateway Latency',
    entity_name: 'Riyadh Edge Cluster',
    source: 'api:telemetry',
    category: 'telemetry',
    metric_value: '18.45',
    currency_or_unit: 'MS',
    status: 'validated',
    lat: 24.7136,
    lon: 46.6753,
    raw_notes: 'P95 gateway latency across 3 availability zones',
  },
  {
    id: 'NX-102',
    title: 'Enterprise Data Sync Settlement',
    entity_name: 'Al-Noor Financial',
    source: 'csv:settlements',
    category: 'transaction',
    metric_value: '$14,250.00',
    currency_or_unit: 'SAR',
    status: 'normalized',
    raw_notes: 'Batch #402 normalized from formatted currency string',
  },
  {
    id: 'NX-103',
    title: 'Anomaly: Unmatched Webhook Payload',
    entity_name: 'Partner Billing Node',
    source: 'api:webhooks',
    category: 'risk',
    metric_value: -42.0,
    currency_or_unit: 'ERR',
    status: 'flagged',
    raw_notes: 'Negative delta automatically flagged for review',
  },
];

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

function NeuralIntelligenceOs() {
  const [activePage, setActivePage] = useState<OsPageId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Native Transformer OS State
  const [activeModel, setActiveModel] = useState<ActiveModelSummary | null>(null);
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null);
  const [cloudStatus, setCloudStatus] = useState<CloudStatusReport | null>(null);
  const [liveBrainEvents, setLiveBrainEvents] = useState<BrainEvent[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [brainRequestFilter, setBrainRequestFilter] = useState<string | null>(null);
  const [defaultSampling, setDefaultSampling] = useState<SamplingControls>(() =>
    readJsonStorage<SamplingControls>(LOCAL_SAMPLING_KEY, DEFAULT_SAMPLING),
  );

  // Preserved Firestore intelligence-core / records Workspace State
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [records, setRecords] = useState<NexusRecord[]>([]);
  const [runLogs, setRunLogs] = useState<PipelineRunLog[]>([]);
  const [neuralTraces, setNeuralTraces] = useState<NeuralTraceRun[]>(() =>
    readJsonStorage<NeuralTraceRun[]>(LOCAL_TRACES_KEY, []),
  );
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const [scheduledSources, setScheduledSources] = useState<ScheduledSource[]>(() =>
    readJsonStorage<ScheduledSource[]>(LOCAL_SCHEDULES_KEY, []),
  );
  const [timeoutSeconds, setTimeoutSeconds] = useState<number>(15);
  const [loadingRecords, setLoadingRecords] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const runningScheduleIdsRef = useRef<Set<string>>(new Set());

  const refreshOsTelemetry = useCallback(async () => {
    try {
      const [mRes, sysRes, cldRes, hRes] = await Promise.all([
        fetch('/api/models/active'),
        fetch('/api/system/metrics'),
        fetch('/api/cloud/status'),
        fetch('/api/health'),
      ]);
      if (mRes.ok) setActiveModel((await mRes.json()) as ActiveModelSummary);
      if (sysRes.ok) setMetrics((await sysRes.json()) as SystemMetrics);
      if (cldRes.ok) setCloudStatus((await cldRes.json()) as CloudStatusReport);
      if (hRes.ok) {
        const h = (await hRes.json()) as { timeoutSeconds?: number };
        if (typeof h.timeoutSeconds === 'number' && h.timeoutSeconds > 0) {
          setTimeoutSeconds(h.timeoutSeconds);
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }, []);

  useEffect(() => {
    void refreshOsTelemetry();
    const timer = setInterval(() => void refreshOsTelemetry(), 6000);
    return () => clearInterval(timer);
  }, [refreshOsTelemetry]);

  // Connect to Live Brain SSE Stream & initial history
  useEffect(() => {
    fetch('/api/brain/events')
      .then((r) => r.json())
      .then((d: { events?: BrainEvent[] }) => {
        if (Array.isArray(d.events)) setLiveBrainEvents(d.events);
      })
      .catch(() => undefined);

    const es = new EventSource('/api/brain/stream');
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(evt.data) as BrainEvent;
        setLiveBrainEvents((prev) => [parsed, ...prev].slice(0, 250));
      } catch {
        // ignore heartbeat/invalid frame
      }
    };

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const recordTrace = useCallback((trace: NeuralTraceRun) => {
    setNeuralTraces((prev) => {
      const next = [trace, ...prev].slice(0, 25);
      writeJsonStorage(LOCAL_TRACES_KEY, next);
      return next;
    });
    setSelectedTraceId(trace.traceId);
  }, []);

  const loadLocalWorkspace = useCallback(async () => {
    setLoadingRecords(true);
    let local = readJsonStorage<NexusRecord[]>(LOCAL_RECORDS_KEY, []);
    if (local.length === 0 && !localStorage.getItem(LOCAL_RECORDS_KEY)) {
      const { records: seeded } = await cleanAndNormalizeRecords(SAMPLE_SEED_INPUT, 'seed:quickstart');
      local = seeded.map((item) => ({
        ...item,
        id: `${item.record_id}_${item.content_hash.slice(0, 8)}`,
        ownerId: 'local-workspace',
      }));
      writeJsonStorage(LOCAL_RECORDS_KEY, local);
    }
    setRecords(local);
    setRunLogs(readJsonStorage<PipelineRunLog[]>(LOCAL_RUNS_KEY, []));
    setLoadingRecords(false);
  }, []);

  const loadCloudData = useCallback(async (uid: string) => {
    setLoadingRecords(true);
    try {
      const recordsQuery = query(
        collection(db, 'records'),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'desc'),
        limit(100),
      );
      const recordsSnap = await getDocs(recordsQuery);
      const loadedRecords: NexusRecord[] = recordsSnap.docs.map((snap) => ({
        id: snap.id,
        ...(snap.data() as Omit<NexusRecord, 'id'>),
      }));
      setRecords(loadedRecords);
    } catch {
      try {
        const fallbackQuery = query(
          collection(db, 'records'),
          where('ownerId', '==', uid),
          limit(100),
        );
        const snap = await getDocs(fallbackQuery);
        const loaded: NexusRecord[] = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<NexusRecord, 'id'>),
          }))
          .sort((a, b) => b.ingested_at.localeCompare(a.ingested_at));
        setRecords(loaded);
      } catch (innerErr) {
        handleFirestoreError(innerErr, OperationType.LIST, 'records');
      }
    }

    try {
      const runsQuery = query(
        collection(db, 'pipeline_runs'),
        where('ownerId', '==', uid),
        limit(20),
      );
      const runsSnap = await getDocs(runsQuery);
      const loadedRuns: PipelineRunLog[] = runsSnap.docs
        .map((d) => ({
          id: d.id,
          ...(d.data() as Omit<PipelineRunLog, 'id'>),
        }))
        .sort((a, b) => b.executed_at.localeCompare(a.executed_at));
      setRunLogs(loadedRuns);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, 'pipeline_runs');
    } finally {
      setLoadingRecords(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (user) {
      void loadCloudData(user.uid);
    } else {
      void loadLocalWorkspace();
    }
  }, [authReady, user, loadCloudData, loadLocalWorkspace]);

  const handleOneTimeGoogleSignIn = async () => {
    setSyncNotice(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setSyncNotice(err instanceof Error ? err.message : 'تعذر تسجيل الدخول بحساب Google.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const existingHashes = useMemo(
    () => new Set(records.map((r) => r.content_hash)),
    [records],
  );

  const handleAddRecord = async (cleaned: CleanedRecordPayload) => {
    const docId = `${cleaned.record_id}_${cleaned.content_hash.slice(0, 8)}`;

    if (user) {
      const path = `records/${docId}`;
      try {
        await setDoc(doc(db, 'records', docId), {
          ...cleaned,
          ownerId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await loadCloudData(user.uid);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
      return;
    }

    const nextRecord: NexusRecord = {
      ...cleaned,
      id: docId,
      ownerId: 'local-workspace',
    };
    const nextList = [nextRecord, ...records.filter((r) => r.content_hash !== cleaned.content_hash)];
    setRecords(nextList);
    writeJsonStorage(LOCAL_RECORDS_KEY, nextList);
  };

  const handleUpdateStatus = async (docId: string, nextStatus: RecordStatus) => {
    if (user) {
      const path = `records/${docId}`;
      try {
        await updateDoc(doc(db, 'records', docId), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
        setRecords((prev) =>
          prev.map((rec) => (rec.id === docId ? { ...rec, status: nextStatus } : rec)),
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
      return;
    }

    const nextList = records.map((rec) =>
      rec.id === docId ? { ...rec, status: nextStatus } : rec,
    );
    setRecords(nextList);
    writeJsonStorage(LOCAL_RECORDS_KEY, nextList);
  };

  const handleDeleteRecord = async (docId: string) => {
    if (user) {
      const path = `records/${docId}`;
      try {
        await deleteDoc(doc(db, 'records', docId));
        setRecords((prev) => prev.filter((rec) => rec.id !== docId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
      return;
    }

    const nextList = records.filter((rec) => rec.id !== docId);
    setRecords(nextList);
    writeJsonStorage(LOCAL_RECORDS_KEY, nextList);
  };

  const handlePersistCleanedBatch = useCallback(
    async (
      cleanedBatch: CleanedRecordPayload[],
      stats: PipelineStats,
      sourceLabel: string,
      durationMs = 15,
      traceKind: 'pipeline_ingestion' | 'scheduled_sync' = 'pipeline_ingestion',
    ): Promise<{ inserted: number; skippedDuplicates: number }> => {
      const runId = `run_${Date.now()}`;
      const executedAt = new Date().toISOString();

      let inserted = 0;
      let skippedDuplicates = 0;
      const additions: NexusRecord[] = [];

      if (user) {
        const batch = writeBatch(db);
        for (const item of cleanedBatch) {
          if (existingHashes.has(item.content_hash)) {
            skippedDuplicates += 1;
            continue;
          }
          const docId = `${item.record_id}_${item.content_hash.slice(0, 8)}`;
          batch.set(doc(db, 'records', docId), {
            ...item,
            ownerId: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          additions.push({ ...item, id: docId, ownerId: user.uid });
          inserted += 1;
        }

        batch.set(doc(db, 'pipeline_runs', runId), {
          run_id: runId,
          source_label: sourceLabel.slice(0, 120),
          raw_count: stats.raw_count,
          inserted_count: inserted,
          duplicates_removed: stats.duplicates_removed + skippedDuplicates,
          empty_removed: stats.empty_removed,
          executed_at: executedAt,
          ownerId: user.uid,
          createdAt: serverTimestamp(),
        });

        try {
          await batch.commit();
          await loadCloudData(user.uid);
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, 'records');
        }
      } else {
        for (const item of cleanedBatch) {
          if (existingHashes.has(item.content_hash)) {
            skippedDuplicates += 1;
            continue;
          }
          additions.push({
            ...item,
            id: `${item.record_id}_${item.content_hash.slice(0, 8)}`,
            ownerId: 'local-workspace',
          });
          inserted += 1;
        }

        const nextRecords = [...additions, ...records];
        setRecords(nextRecords);
        writeJsonStorage(LOCAL_RECORDS_KEY, nextRecords);

        const newRun: PipelineRunLog = {
          id: runId,
          run_id: runId,
          source_label: sourceLabel.slice(0, 120),
          raw_count: stats.raw_count,
          inserted_count: inserted,
          duplicates_removed: stats.duplicates_removed + skippedDuplicates,
          empty_removed: stats.empty_removed,
          executed_at: executedAt,
          ownerId: 'local-workspace',
        };
        const nextRuns = [newRun, ...runLogs].slice(0, 20);
        setRunLogs(nextRuns);
        writeJsonStorage(LOCAL_RUNS_KEY, nextRuns);
      }

      const resultingPool = [...additions, ...records];
      recordTrace({
        traceId: `trace_${runId}`,
        kind: traceKind,
        title: `جلب وتنقيح: ${sourceLabel}`,
        createdAtUtc: executedAt,
        totalDurationMs: durationMs,
        status: 'completed',
        telemetry: computeNeuralTelemetry(resultingPool, additions),
        citedRecordIds: additions.map((a) => a.record_id),
        topRetrieved: additions.slice(0, 8).map((a) => ({
          record_id: a.record_id,
          title: a.title,
          entity_name: a.entity_name,
          source: a.source,
          status: a.status,
          score: 5,
          matchedFields: ['ingestion'],
        })),
        steps: [
          {
            stepId: `${runId}_ing`,
            stage: 'ingestion',
            label: 'جلب البيانات الخام',
            inputSummary: sourceLabel,
            decision: `استلام ${stats.raw_count} سجل خام ضمن المهلة`,
            durationMs: Math.max(1, Math.round(durationMs * 0.45)),
            status: 'success',
            timestampUtc: executedAt,
          },
          {
            stepId: `${runId}_san`,
            stage: 'sanitization',
            label: 'التنقيح والتطبيع والتصنيف',
            inputSummary: `${stats.raw_count} سجل خام`,
            decision: `إسقاط ${stats.empty_removed} فارغ وتطبيع ${stats.cleaned_count} سجل`,
            durationMs: Math.max(1, Math.round(durationMs * 0.25)),
            status: 'success',
            timestampUtc: executedAt,
          },
          {
            stepId: `${runId}_sha`,
            stage: 'sha256',
            label: 'فحص البصمة الرقمية SHA-256',
            inputSummary: `${stats.cleaned_count} سجل مرشح`,
            decision: `منع ${stats.duplicates_removed + skippedDuplicates} سجل مكرر`,
            durationMs: Math.max(1, Math.round(durationMs * 0.15)),
            status: skippedDuplicates > 0 ? 'warning' : 'success',
            timestampUtc: executedAt,
          },
          {
            stepId: `${runId}_db`,
            stage: 'storage',
            label: 'الكتابة في intelligence-core / records',
            inputSummary: `${inserted} سجل جديد`,
            decision: `تخزين ${inserted} سجل بنجاح`,
            durationMs: Math.max(1, Math.round(durationMs * 0.15)),
            status: 'success',
            timestampUtc: executedAt,
          },
        ],
      });

      return { inserted, skippedDuplicates };
    },
    [existingHashes, loadCloudData, recordTrace, records, runLogs, user],
  );

  const executeScheduledSource = useCallback(
    async (sched: ScheduledSource) => {
      if (runningScheduleIdsRef.current.has(sched.id)) return;
      runningScheduleIdsRef.current.add(sched.id);

      const started = performance.now();
      const nowUtc = new Date().toISOString();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutSeconds * 1000);

      try {
        let resp: Response;
        if (sched.sourceType === 'api') {
          resp = await fetch('/api/pipeline/fetch-url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: sched.target }),
            signal: controller.signal,
          });
        } else if (sched.sourceType === 'web_search') {
          resp = await fetch('/api/pipeline/web-search', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: sched.target, entityHint: sched.label }),
            signal: controller.signal,
          });
        } else {
          resp = await fetch('/api/pipeline/clean', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              format: sched.sourceType,
              sourceLabel: `sched:${sched.label}`,
            }),
            signal: controller.signal,
          });
        }

        const data = (await resp.json()) as {
          records?: CleanedRecordPayload[];
          stats?: PipelineStats;
          durationMs?: number;
          error?: string;
        };

        if (!resp.ok || !data.records || !data.stats) {
          throw new Error(data.error || `HTTP ${resp.status}`);
        }

        const res = await handlePersistCleanedBatch(
          data.records,
          data.stats,
          `sched:${sched.label}`,
          data.durationMs ?? Math.round(performance.now() - started),
          'scheduled_sync',
        );

        const nextRun = new Date(Date.now() + sched.intervalMinutes * 60 * 1000).toISOString();
        setScheduledSources((prev) => {
          const updated = prev.map((item) =>
            item.id === sched.id
              ? {
                  ...item,
                  lastRunAtUtc: nowUtc,
                  nextRunAtUtc: nextRun,
                  lastStatus: 'ok' as const,
                  lastMessage: `تم الجلب (${res.inserted} جديد، ${res.skippedDuplicates} مكرر)`,
                }
              : item,
          );
          writeJsonStorage(LOCAL_SCHEDULES_KEY, updated);
          return updated;
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'فشل الجلب المجدول';
        const nextRun = new Date(Date.now() + sched.intervalMinutes * 60 * 1000).toISOString();
        setScheduledSources((prev) => {
          const updated = prev.map((item) =>
            item.id === sched.id
              ? {
                  ...item,
                  lastRunAtUtc: nowUtc,
                  nextRunAtUtc: nextRun,
                  lastStatus: 'error' as const,
                  lastMessage: message,
                }
              : item,
          );
          writeJsonStorage(LOCAL_SCHEDULES_KEY, updated);
          return updated;
        });
      } finally {
        clearTimeout(timer);
        runningScheduleIdsRef.current.delete(sched.id);
      }
    },
    [handlePersistCleanedBatch, timeoutSeconds],
  );

  useEffect(() => {
    const timer = setInterval(() => {
      const nowIso = new Date().toISOString();
      for (const sched of scheduledSources) {
        if (!sched.enabled) continue;
        if (!sched.nextRunAtUtc || sched.nextRunAtUtc <= nowIso) {
          void executeScheduledSource(sched);
        }
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [executeScheduledSource, scheduledSources]);

  const handleSeedSampleData = async () => {
    const { records: cleaned, stats } = await cleanAndNormalizeRecords(
      SAMPLE_SEED_INPUT,
      'seed:quickstart',
    );
    await handlePersistCleanedBatch(cleaned, stats, 'seed:quickstart', 10);
  };

  return (
    <div className="min-h-screen bg-[#060912] text-slate-100 flex flex-col lg:flex-row">
      <OsSidebar
        activePage={activePage}
        onSelectPage={setActivePage}
        activeModel={activeModel}
        metrics={metrics}
        sseConnected={sseConnected}
        firestoreConnected={Boolean(user)}
        userEmail={user?.email ?? null}
        signingIn={signingIn}
        onGoogleSignIn={() => void handleOneTimeGoogleSignIn()}
        onGoogleSignOut={() => void handleSignOut()}
        mobileOpen={mobileMenuOpen}
        onToggleMobile={() => setMobileMenuOpen((v) => !v)}
      />

      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-7 max-w-[1440px]">
        {syncNotice && (
          <div className="mb-4 p-3 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded">
            {syncNotice}
          </div>
        )}

        {activePage === 'overview' && (
          <OverviewPage
            activeModel={activeModel}
            metrics={metrics}
            cloud={cloudStatus}
            recordsCount={records.length}
            onNavigate={setActivePage}
          />
        )}

        {activePage === 'chat' && (
          <DirectChatPage
            activeModel={activeModel}
            defaultSampling={defaultSampling}
            onInspectBrainRequest={(reqId) => {
              setBrainRequestFilter(reqId);
              setActivePage('brain');
            }}
          />
        )}

        {activePage === 'brain' && (
          <NeuralBrainPage
            liveEvents={liveBrainEvents}
            sseConnected={sseConnected}
            initialRequestFilter={brainRequestFilter}
            legacyRecords={records}
            legacyTraces={neuralTraces}
            selectedTraceId={selectedTraceId}
            onSelectTrace={setSelectedTraceId}
          />
        )}

        {activePage === 'architecture' && (
          <ModelArchitecturePage
            activeModel={activeModel}
            onModelUpdated={refreshOsTelemetry}
          />
        )}

        {activePage === 'registry' && (
          <ModelManagerPage onModelUpdated={refreshOsTelemetry} />
        )}

        {activePage === 'training' && (
          <TrainingStudioPage onTrainingFinished={refreshOsTelemetry} />
        )}

        {activePage === 'evaluation' && <EvaluationLabPage />}

        {activePage === 'quality' && <QualityCenterPage />}

        {activePage === 'datasets' && <DatasetManagerPage />}

        {activePage === 'etl' && (
          <EtlWorkbenchPage
            existingHashes={existingHashes}
            runLogs={runLogs}
            timeoutSeconds={timeoutSeconds}
            scheduledSources={scheduledSources}
            onAddScheduledSource={(item) => {
              const created: ScheduledSource = { ...item, id: `sched_${Date.now()}` };
              setScheduledSources((prev) => {
                const next = [created, ...prev];
                writeJsonStorage(LOCAL_SCHEDULES_KEY, next);
                return next;
              });
            }}
            onToggleScheduledSource={(id) => {
              setScheduledSources((prev) => {
                const next = prev.map((it) => (it.id === id ? { ...it, enabled: !it.enabled } : it));
                writeJsonStorage(LOCAL_SCHEDULES_KEY, next);
                return next;
              });
            }}
            onRunScheduledNow={async (id) => {
              const target = scheduledSources.find((s) => s.id === id);
              if (target) await executeScheduledSource(target);
            }}
            onDeleteScheduledSource={(id) => {
              setScheduledSources((prev) => {
                const next = prev.filter((it) => it.id !== id);
                writeJsonStorage(LOCAL_SCHEDULES_KEY, next);
                return next;
              });
            }}
            onPersistCleanedBatch={handlePersistCleanedBatch}
            onKnowledgeChanged={() => void refreshOsTelemetry()}
          />
        )}

        {activePage === 'knowledge' && (
          <KnowledgeCenterPage
            records={records}
            loadingRecords={loadingRecords}
            onRefreshRecords={() => (user ? void loadCloudData(user.uid) : void loadLocalWorkspace())}
            onOpenAddModal={() => setIsAddModalOpen(true)}
            onSeedSampleData={handleSeedSampleData}
            onUpdateStatus={handleUpdateStatus}
            onDeleteRecord={handleDeleteRecord}
            onSaveFindingAsRecord={handleAddRecord}
            onRecordTrace={recordTrace}
            onInspectTrace={(traceId) => {
              setSelectedTraceId(traceId);
              setActivePage('brain');
            }}
          />
        )}

        {activePage === 'memory' && <MemoryManagerPage />}

        {activePage === 'cloud' && <CloudStatusPage cloud={cloudStatus} />}

        {activePage === 'logs' && <SystemLogsPage />}

        {activePage === 'security' && <SecurityCenterPage />}

        {activePage === 'settings' && (
          <SettingsTokenizerPage
            defaultSampling={defaultSampling}
            onSaveDefaultSampling={(next) => {
              setDefaultSampling(next);
              writeJsonStorage(LOCAL_SAMPLING_KEY, next);
            }}
            onModelUpdated={refreshOsTelemetry}
          />
        )}
      </main>

      <AddRecordModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onSubmitRecord={handleAddRecord}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <NeuralIntelligenceOs />
    </ErrorBoundary>
  );
}
