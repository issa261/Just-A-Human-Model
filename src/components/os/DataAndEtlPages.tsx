import React, { useEffect, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import { CleanedRecordPayload, PipelineRunLog, PipelineStats, ScheduledSource } from '../../types/nexus';
import { PipelineView } from '../PipelineView';

export const DatasetManagerPage: React.FC = () => {
  const [rawText, setRawText] = useState(
    'اللغة العربيةُ غنيةٌ بالتراكيب البلاغية والعلمية، وتُعدُّ أساساً متيناً لبناء النماذج اللغوية.\nمنظومة justahumanmdel تدير خط أنابيب البيانات العربي بدقة وتزيل التكرار عبر بصمة SHA-256.\nxyz123 !! @@ corrupted garbage',
  );
  const [stripDiacritics, setStripDiacritics] = useState(true);
  const [normalizeAlef, setNormalizeAlef] = useState(true);
  const [report, setReport] = useState<{
    datasetVersion: string;
    totalInputCount: number;
    acceptedCount: number;
    rejectedCount: number;
    duplicatesRemoved: number;
    totalTokens: number;
    rejectionReasons: Record<string, number>;
    domainDistribution: Record<string, number>;
    documents: Array<{ docId: string; text: string; domain: string; split: string; tokenCount: number }>;
  } | null>(null);
  const [files, setFiles] = useState<{
    raw: Array<{ name: string; sizeBytes: number }>;
    processed: Array<{ name: string; sizeBytes: number }>;
  }>({ raw: [], processed: [] });

  const loadFiles = async () => {
    const resp = await fetch('/api/datasets');
    if (resp.ok) {
      const data = (await resp.json()) as typeof files;
      setFiles(data);
    }
  };

  useEffect(() => {
    void loadFiles();
  }, []);

  const handleProcess = async () => {
    const lines = rawText.split('\n').map((l) => l.trim()).filter(Boolean);
    const resp = await fetch('/api/datasets/process-arabic', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rawTexts: lines,
        policy: { preserveDiacritics: !stripDiacritics, normalizeAlef },
      }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { report: typeof report };
      setReport(data.report);
      void loadFiles();
    }
  };

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5">
        <h1 className="text-lg font-bold text-white">إدارة البيانات العربية — Arabic Data Pipeline</h1>
        <p className="text-xs text-slate-400 mt-1">
          تطبيع Unicode NFC، ضبط التشكيل والألف، كشف اللغة والجودة، إزالة التكرار عبر SHA-256، وتقسيم Train / Validation / Test.
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-6 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap gap-4 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={stripDiacritics}
                onChange={(e) => setStripDiacritics(e.target.checked)}
                className="accent-cyan-500"
              />
              إزالة التشكيل (Strip Diacritics)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={normalizeAlef}
                onChange={(e) => setNormalizeAlef(e.target.checked)}
                className="accent-cyan-500"
              />
              توحيد الألف (Normalize Alef)
            </label>
          </div>

          <textarea
            rows={7}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            className="w-full p-3 text-xs bg-[#070b14] border border-slate-700 rounded text-slate-100 leading-relaxed"
          />

          <button
            type="button"
            onClick={() => void handleProcess()}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded"
          >
            تشغيل معالجة البيانات العربية
          </button>
        </section>

        <section className="lg:col-span-6 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">تقرير الجودة والتقسيم</h2>
          {report ? (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-3 gap-2 font-mono" dir="ltr">
                <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
                  Accepted: <strong className="text-emerald-300">{report.acceptedCount}/{report.totalInputCount}</strong>
                </div>
                <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
                  Rejected: <strong className="text-red-300">{report.rejectedCount}</strong>
                </div>
                <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
                  Tokens: <strong className="text-cyan-300">{report.totalTokens}</strong>
                </div>
              </div>
              <div className="max-h-52 overflow-y-auto space-y-1.5">
                {report.documents.map((doc) => (
                  <div key={doc.docId} className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
                    <div className="flex justify-between font-mono text-[10px] text-cyan-300" dir="ltr">
                      <span>{doc.split} · {doc.domain}</span>
                      <span>{doc.tokenCount} tokens</span>
                    </div>
                    <div className="text-slate-200 mt-1">{doc.text}</div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">شغّل المعالجة لعرض إحصاءات القبول والرفض والرموز.</p>
          )}
          <div className="pt-2 border-t border-slate-800 text-[11px] text-slate-400">
            ملفات معالجة محفوظة: {files.processed.length} · ملفات خام: {files.raw.length}
          </div>
        </section>
      </div>
    </div>
  );
};

interface EtlWorkbenchPageProps {
  existingHashes: Set<string>;
  runLogs: PipelineRunLog[];
  timeoutSeconds: number;
  scheduledSources: ScheduledSource[];
  onAddScheduledSource: (item: Omit<ScheduledSource, 'id'>) => void;
  onToggleScheduledSource: (id: string) => void;
  onRunScheduledNow: (id: string) => Promise<void>;
  onDeleteScheduledSource: (id: string) => void;
  onPersistCleanedBatch: (
    records: CleanedRecordPayload[],
    stats: PipelineStats,
    sourceLabel: string,
    durationMs?: number,
  ) => Promise<{ inserted: number; skippedDuplicates: number }>;
  onKnowledgeChanged: () => void;
}

const ETL_12_SOURCES = [
  { id: 'open_web', label: 'Open Web (URL)' },
  { id: 'search_api', label: 'Search API (URL)' },
  { id: 'rest_api', label: 'REST API (JSON URL)' },
  { id: 'json', label: 'JSON Structured' },
  { id: 'csv', label: 'CSV Text' },
  { id: 'xlsx', label: 'Excel (.xlsx)' },
  { id: 'geojson', label: 'GeoJSON' },
  { id: 'kml', label: 'KML' },
  { id: 'pdf', label: 'PDF Text' },
  { id: 'txt', label: 'TXT Plaintext' },
  { id: 'html', label: 'HTML Document' },
  { id: 'markdown', label: 'Markdown' },
] as const;

export const EtlWorkbenchPage: React.FC<EtlWorkbenchPageProps> = ({
  existingHashes,
  runLogs,
  timeoutSeconds,
  scheduledSources,
  onAddScheduledSource,
  onToggleScheduledSource,
  onRunScheduledNow,
  onDeleteScheduledSource,
  onPersistCleanedBatch,
  onKnowledgeChanged,
}) => {
  const [subTab, setSubTab] = useState<'native_12' | 'firestore_pipeline'>('native_12');
  const [sourceKind, setSourceKind] = useState<(typeof ETL_12_SOURCES)[number]['id']>('txt');
  const [sourceLabel, setSourceLabel] = useState('corpus:arabic-knowledge');
  const [url, setUrl] = useState('');
  const [payload, setPayload] = useState(
    'مشروع JUST A HUMAN MODEL يجمع بين النموذج العربي الأصلي وقاعدة البيانات intelligence-core لضمان دقة النتائج وتوثيقها.',
  );
  const [jobResult, setJobResult] = useState<{
    job: { jobId: string; stage: string; progressPercent: number; cleanedCount: number; chunksIndexed: number; duplicatesRemoved: number; error?: string };
    knowledgeDocId?: string | null;
  } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runAcquisition = async (overridePayload?: unknown) => {
    setRunning(true);
    setError(null);
    try {
      const resp = await fetch('/api/ingestion/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceKind,
          sourceLabel,
          url: url.trim() || undefined,
          payload: overridePayload ?? payload,
          timeoutSec: timeoutSeconds,
        }),
      });
      const data = (await resp.json()) as typeof jobResult & { error?: string };
      if (!resp.ok) throw new Error(data.error || 'فشل الجلب');
      setJobResult(data);
      onKnowledgeChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشلت العملية');
    } finally {
      setRunning(false);
    }
  };

  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rows = await readSheet(file);
      if (rows.length < 2) throw new Error('ملف Excel فارغ');
      const headers = rows[0].map((h) => String(h ?? '').trim());
      const objects = rows.slice(1).map((r) => {
        const obj: Record<string, unknown> = {};
        headers.forEach((h, i) => {
          if (h) obj[h] = r[i];
        });
        return obj;
      });
      setSourceKind('xlsx');
      setSourceLabel(`xlsx:${file.name}`);
      await runAcquisition(objects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قراءة ملف Excel');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">مختبر جلب البيانات — 12-Source ETL Workbench</h1>
          <p className="text-xs text-slate-400 mt-1">
            جلب وتنظيف البيانات من 12 نوع مصدر، مع Retry وRate Limit وفهرسة تلقائية في قاعدة المعرفة الدائمة ومزامنة Firestore.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSubTab('native_12')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'native_12'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            محرك المصادر الـ 12 (RAG)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('firestore_pipeline')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'firestore_pipeline'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            خط أنابيب Firestore المجدول
          </button>
        </div>
      </header>

      {subTab === 'native_12' ? (
        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400 block">نوع المصدر (12 مدعومة)</span>
              <select
                value={sourceKind}
                onChange={(e) => setSourceKind(e.target.value as typeof sourceKind)}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded text-slate-100"
              >
                {ETL_12_SOURCES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">تسمية المصدر</span>
              <input
                type="text"
                dir="ltr"
                value={sourceLabel}
                onChange={(e) => setSourceLabel(e.target.value)}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">رابط URL (للمصادر الشبكية)</span>
              <input
                type="url"
                dir="ltr"
                placeholder="https://..."
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
          </div>

          <textarea
            rows={5}
            value={payload}
            onChange={(e) => setPayload(e.target.value)}
            placeholder="ألصق هنا JSON / CSV / GeoJSON / KML / HTML / Markdown / TXT..."
            className="w-full p-3 text-xs font-mono bg-[#070b14] border border-slate-700 rounded text-slate-100"
          />

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={running}
              onClick={() => void runAcquisition()}
              className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded disabled:opacity-40"
            >
              {running ? 'جارٍ الجلب والفهرسة...' : 'تشغيل خط الجلب والتنظيف'}
            </button>

            <label className="px-3 py-2 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded cursor-pointer text-slate-200">
              رفع ملف Excel (.xlsx)
              <input type="file" accept=".xlsx" className="hidden" onChange={handleExcelFile} />
            </label>

            {running && (
              <button
                type="button"
                onClick={() => void fetch('/api/ingestion/stop', { method: 'POST' })}
                className="px-3 py-2 text-xs bg-red-600 text-white rounded"
              >
                إيقاف
              </button>
            )}
          </div>

          {error && <div className="p-3 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded">{error}</div>}
          {jobResult && (
            <div className="p-3.5 text-xs bg-[#070b14] border border-emerald-500/40 rounded font-mono space-y-1" dir="ltr">
              <div className="text-emerald-300">
                Job {jobResult.job.jobId}: {jobResult.job.stage} ({jobResult.job.progressPercent}%)
              </div>
              <div className="text-slate-300">
                Cleaned Records: {jobResult.job.cleanedCount} · RAG Chunks Indexed: {jobResult.job.chunksIndexed} · KnowledgeDoc: {jobResult.knowledgeDocId ?? '—'}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white text-slate-900 rounded-lg p-4 border border-slate-700">
          <PipelineView
            existingHashes={existingHashes}
            runLogs={runLogs}
            timeoutSeconds={timeoutSeconds}
            scheduledSources={scheduledSources}
            onAddScheduledSource={onAddScheduledSource}
            onToggleScheduledSource={onToggleScheduledSource}
            onRunScheduledNow={onRunScheduledNow}
            onDeleteScheduledSource={onDeleteScheduledSource}
            onPersistCleanedBatch={onPersistCleanedBatch}
          />
        </div>
      )}
    </div>
  );
};
