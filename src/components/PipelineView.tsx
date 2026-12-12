import React, { useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Clock,
  Globe,
  Play,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { readSheet } from 'read-excel-file/browser';
import {
  CleanedRecordPayload,
  PipelineRunLog,
  PipelineStats,
  ScheduleIntervalMinutes,
  ScheduledSource,
} from '../types/nexus';

interface PipelineViewProps {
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
}

const DEFAULT_RAW_JSON = `[
  {
    "id": "API-901",
    "title": "   Gateway Throughput Spike  ",
    "entity": "Jeddah Edge POP",
    "category": "Telemetry",
    "amount": "1,840.25",
    "unit": "req/s",
    "lat": 21.4858,
    "lon": 39.1925,
    "url": "https://telemetry.example.com/nodes/jeddah?utm_source=cron",
    "notes": "Normalized from string formatting"
  },
  {
    "id": "API-902",
    "title": "Gateway Throughput Spike",
    "entity": "Jeddah Edge POP",
    "category": "telemetry",
    "amount": 1840.25,
    "unit": "REQ/S",
    "notes": "Duplicate retry payload to be filtered"
  },
  {
    "id": "API-903",
    "title": "N/A",
    "amount": null
  },
  {
    "id": "API-904",
    "title": "Storage Quota Threshold Warning",
    "entity": "Archive Node 03",
    "category": "Operations",
    "amount": -15.5,
    "unit": "GB"
  }
]`;

const DEFAULT_GEOJSON = `{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "id": "GEO-101",
      "properties": {
        "name": "Riyadh Core Relay",
        "entity_name": "Riyadh DC-01",
        "metric_value": 99.98,
        "currency_or_unit": "PCT"
      },
      "geometry": { "type": "Point", "coordinates": [46.6753, 24.7136] }
    }
  ]
}`;

const INTERVAL_OPTIONS: Array<{ value: ScheduleIntervalMinutes; label: string }> = [
  { value: 5, label: 'كل 5 دقائق (حرج)' },
  { value: 60, label: 'كل ساعة (متوسط)' },
  { value: 1440, label: 'يومياً (روتيني)' },
];

export const PipelineView: React.FC<PipelineViewProps> = ({
  existingHashes,
  runLogs,
  timeoutSeconds,
  scheduledSources,
  onAddScheduledSource,
  onToggleScheduledSource,
  onRunScheduledNow,
  onDeleteScheduledSource,
  onPersistCleanedBatch,
}) => {
  const [sourceMode, setSourceMode] = useState<
    | 'sample_json'
    | 'sample_csv'
    | 'custom_json'
    | 'custom_csv'
    | 'excel'
    | 'geojson'
    | 'kml'
    | 'external_api'
    | 'web_search'
  >('sample_json');

  const [customPayload, setCustomPayload] = useState(DEFAULT_RAW_JSON);
  const [excelRows, setExcelRows] = useState<Record<string, unknown>[]>([]);
  const [excelFileName, setExcelFileName] = useState<string>('');
  const [externalUrl, setExternalUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchEntityHint, setSearchEntityHint] = useState('');
  const [groundingSources, setGroundingSources] = useState<Array<{ uri?: string; title?: string }>>(
    [],
  );

  const [runningClean, setRunningClean] = useState(false);
  const [persisting, setPersisting] = useState(false);
  const [cleanedPreview, setCleanedPreview] = useState<CleanedRecordPayload[]>([]);
  const [stats, setStats] = useState<PipelineStats | null>(null);
  const [lastDurationMs, setLastDurationMs] = useState<number | undefined>(undefined);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Scheduler form state
  const [schedLabel, setSchedLabel] = useState('');
  const [schedType, setSchedType] = useState<'api' | 'web_search' | 'sample_json' | 'sample_csv'>(
    'sample_json',
  );
  const [schedTarget, setSchedTarget] = useState('');
  const [schedInterval, setSchedInterval] = useState<ScheduleIntervalMinutes>(60);
  const [runningSchedId, setRunningSchedId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleModeChange = (nextMode: typeof sourceMode) => {
    setSourceMode(nextMode);
    setError(null);
    setFeedback(null);
    if (nextMode === 'geojson' && customPayload === DEFAULT_RAW_JSON) {
      setCustomPayload(DEFAULT_GEOJSON);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setFeedback(null);

    const lower = file.name.toLowerCase();
    try {
      if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const rows = await readSheet(file);
        if (rows.length < 2) {
          throw new Error('ملف Excel لا يحتوي على صف عناوين وصفوف بيانات.');
        }
        const headers = rows[0].map((cell) => String(cell ?? '').trim());
        const objects: Record<string, unknown>[] = [];
        for (let i = 1; i < rows.length; i += 1) {
          const obj: Record<string, unknown> = {};
          let hasVal = false;
          headers.forEach((h, idx) => {
            if (!h) return;
            const val = rows[i][idx];
            if (val !== null && val !== undefined && String(val).trim() !== '') {
              hasVal = true;
            }
            obj[h] = val ?? '';
          });
          if (hasVal) objects.push(obj);
        }
        setExcelRows(objects);
        setExcelFileName(file.name);
        setSourceMode('excel');
        setFeedback(`تمت قراءة ${objects.length} صف من ملف Excel (${file.name}). اضغط تشغيل المعالجة.`);
      } else {
        const text = await file.text();
        setCustomPayload(text);
        if (lower.endsWith('.csv')) setSourceMode('custom_csv');
        else if (lower.endsWith('.geojson')) setSourceMode('geojson');
        else if (lower.endsWith('.kml')) setSourceMode('kml');
        else setSourceMode('custom_json');
        setFeedback(`تم تحميل الملف ${file.name} بنجاح. اضغط تشغيل المعالجة.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر قراءة الملف المرفوع.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRunClean = async () => {
    setError(null);
    setFeedback(null);
    setGroundingSources([]);
    setRunningClean(true);

    try {
      let response: Response;
      if (sourceMode === 'external_api') {
        response = await fetch('/api/pipeline/fetch-url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: externalUrl }),
        });
      } else if (sourceMode === 'web_search') {
        response = await fetch('/api/pipeline/web-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: searchQuery, entityHint: searchEntityHint }),
        });
      } else if (sourceMode === 'excel') {
        if (excelRows.length === 0) {
          throw new Error('يرجى رفع ملف Excel (.xlsx) أولاً.');
        }
        response = await fetch('/api/pipeline/clean', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            format: 'excel_rows',
            payload: excelRows,
            sourceLabel: `excel:${excelFileName || 'upload.xlsx'}`,
          }),
        });
      } else {
        const format =
          sourceMode === 'custom_json'
            ? 'json'
            : sourceMode === 'custom_csv'
              ? 'csv'
              : sourceMode;
        response = await fetch('/api/pipeline/clean', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            format,
            payload:
              format === 'json' || format === 'csv' || format === 'geojson' || format === 'kml'
                ? customPayload
                : undefined,
            sourceLabel: `pipeline:${sourceMode}`,
          }),
        });
      }

      const data = (await response.json()) as {
        records?: CleanedRecordPayload[];
        stats?: PipelineStats;
        groundingSources?: Array<{ uri?: string; title?: string }>;
        durationMs?: number;
        error?: string;
      };

      if (!response.ok || !data.records || !data.stats) {
        throw new Error(data.error || 'فشلت عملية تنظيف البيانات.');
      }

      setCleanedPreview(data.records);
      setStats(data.stats);
      setLastDurationMs(data.durationMs);
      if (data.groundingSources) {
        setGroundingSources(data.groundingSources);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطأ أثناء تشغيل خط الأنابيب.');
    } finally {
      setRunningClean(false);
    }
  };

  const handlePersist = async () => {
    if (!stats || cleanedPreview.length === 0) return;

    setPersisting(true);
    setError(null);
    try {
      const result = await onPersistCleanedBatch(
        cleanedPreview,
        stats,
        `web:${sourceMode}`,
        lastDurationMs,
      );
      setFeedback(
        `تم إدراج ${result.inserted} سجل نظيف في records (وتجاهل ${result.skippedDuplicates} سجل مكرر موجود مسبقاً).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ السجلات.');
    } finally {
      setPersisting(false);
    }
  };

  const handleCreateSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    const label = schedLabel.trim();
    if (!label) return;
    if ((schedType === 'api' || schedType === 'web_search') && !schedTarget.trim()) return;

    const nextRun = new Date(Date.now() + schedInterval * 60 * 1000).toISOString();
    onAddScheduledSource({
      label,
      sourceType: schedType,
      target:
        schedType === 'sample_json' || schedType === 'sample_csv'
          ? schedType
          : schedTarget.trim(),
      intervalMinutes: schedInterval,
      enabled: true,
      nextRunAtUtc: nextRun,
    });
    setSchedLabel('');
    setSchedTarget('');
  };

  const handleRunSchedNowClick = async (id: string) => {
    setRunningSchedId(id);
    try {
      await onRunScheduledNow(id);
    } finally {
      setRunningSchedId(null);
    }
  };

  const needsTextArea =
    sourceMode === 'custom_json' ||
    sourceMode === 'custom_csv' ||
    sourceMode === 'geojson' ||
    sourceMode === 'kml';

  return (
    <div className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">
              مختبر خط أنابيب البيانات والجلب (ETL & Ingestion Workbench)
            </h1>
            <p className="text-sm text-slate-600">
              جلب من Open Web (بحث ذكي)، REST API، أو ملفات (JSON / CSV / Excel .xlsx / GeoJSON /
              KML) ضمن مهلة <span className="font-mono">{timeoutSeconds}s</span>، مع حساب SHA-256
              وتوحيد الروابط والإحداثيات.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.json,.geojson,.kml,.xlsx,.xls"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              رفع ملف (Excel / CSV / JSON)
            </button>
            <button
              type="button"
              onClick={handleRunClean}
              disabled={runningClean}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4" />
              {runningClean ? 'جارٍ الجلب والتنقيح...' : 'تشغيل الجلب والتنظيف'}
            </button>
          </div>
        </div>

        {/* Source Mode Selector */}
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
          {[
            { id: 'sample_json', label: 'عينة JSON' },
            { id: 'sample_csv', label: 'عينة CSV' },
            { id: 'custom_json', label: 'JSON مخصص' },
            { id: 'custom_csv', label: 'CSV مخصص' },
            { id: 'excel', label: 'Excel (.xlsx)' },
            { id: 'geojson', label: 'GeoJSON' },
            { id: 'kml', label: 'KML' },
            { id: 'external_api', label: 'API خارجي' },
            { id: 'web_search', label: 'بحث الويب والإنترنت' },
          ].map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => handleModeChange(mode.id as typeof sourceMode)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                sourceMode === mode.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>

        {needsTextArea && (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              بيانات المصدر الخام ({sourceMode})
            </label>
            <textarea
              rows={8}
              dir="ltr"
              value={customPayload}
              onChange={(e) => setCustomPayload(e.target.value)}
              className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        )}

        {sourceMode === 'excel' && (
          <div className="p-4 bg-slate-50 border border-dashed border-slate-300 rounded-md flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-700">
              {excelFileName ? (
                <span>
                  الملف المحمل: <strong className="font-mono">{excelFileName}</strong> (
                  {excelRows.length} صف جاهز للمعالجة)
                </span>
              ) : (
                <span>اختر ملف Excel (.xlsx) عبر زر "رفع ملف" أعلاه لتحويل صفوفه تلقائياً.</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100"
            >
              اختيار ملف .xlsx
            </button>
          </div>
        )}

        {sourceMode === 'external_api' && (
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              رابط API الخارجي (JSON / GeoJSON / CSV) — يلتزم بمهلة {timeoutSeconds} ثانية
            </label>
            <input
              type="url"
              dir="ltr"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              placeholder="https://api.example.com/v1/records"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>
        )}

        {sourceMode === 'web_search' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                موضوع البحث على الإنترنت (Google Search Grounding)
              </label>
              <div className="relative">
                <Globe className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="مثال: أحدث تقارير أداء مراكز البيانات السحابية في السعودية 2026"
                  className="w-full pr-9 pl-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                الكيان المستهدف (اختياري)
              </label>
              <input
                type="text"
                value={searchEntityHint}
                onChange={(e) => setSearchEntityHint(e.target.value)}
                placeholder="مثال: Riyadh Cloud Zone"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>
          </div>
        )}

        {groundingSources.length > 0 && (
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5">
            <div className="text-xs font-semibold text-slate-700">
              المصادر المستخرجة من محرك البحث ({groundingSources.length}):
            </div>
            <ul className="space-y-1 text-xs font-mono" dir="ltr">
              {groundingSources.map((src, i) => (
                <li key={i} className="truncate text-sky-700">
                  <a href={src.uri} target="_blank" rel="noreferrer" className="hover:underline">
                    {src.title || src.uri}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}

        {error && (
          <div className="p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-md">
            {error}
          </div>
        )}
        {feedback && (
          <div className="p-3 text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md">
            {feedback}
          </div>
        )}
      </section>

      {/* Cleaning Results Preview */}
      {stats && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <span>
                الإجمالي الخام:{' '}
                <strong className="font-mono text-slate-900 tabular-nums">{stats.raw_count}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                النظيفة الجاهزة:{' '}
                <strong className="font-mono text-emerald-700 tabular-nums">
                  {stats.cleaned_count}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                مكررة محذوفة:{' '}
                <strong className="font-mono text-amber-700 tabular-nums">
                  {stats.duplicates_removed}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                فارغة مستبعدة:{' '}
                <strong className="font-mono text-slate-900 tabular-nums">
                  {stats.empty_removed}
                </strong>
              </span>
              {lastDurationMs !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-500 tabular-nums" dir="ltr">
                    {lastDurationMs} ms
                  </span>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={handlePersist}
              disabled={persisting || cleanedPreview.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-md hover:bg-emerald-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              {persisting ? 'جارٍ الإدراج...' : 'إدراج في intelligence-core'}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">record_id</th>
                  <th className="py-2.5 px-4">العنوان وسبب التصنيف</th>
                  <th className="py-2.5 px-4 text-left" dir="ltr">
                    metric_value
                  </th>
                  <th className="py-2.5 px-4">status</th>
                  <th className="py-2.5 px-4" dir="ltr">
                    content_hash
                  </th>
                  <th className="py-2.5 px-4">حالة التكرار</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {cleanedPreview.map((item) => {
                  const alreadyExists = existingHashes.has(item.content_hash);
                  return (
                    <tr key={item.content_hash} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-mono" dir="ltr">
                        {item.record_id}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">{item.title}</div>
                        <div className="text-slate-500">{item.classification_reason}</div>
                      </td>
                      <td className="py-2.5 px-4 text-left font-mono tabular-nums" dir="ltr">
                        {item.metric_value} {item.currency_or_unit}
                      </td>
                      <td className="py-2.5 px-4 font-mono">{item.status}</td>
                      <td className="py-2.5 px-4 font-mono text-slate-500" dir="ltr">
                        {item.content_hash.slice(0, 14)}…
                      </td>
                      <td className="py-2.5 px-4">
                        {alreadyExists ? (
                          <span className="text-amber-700 font-medium">موجود مسبقاً</span>
                        ) : (
                          <span className="text-emerald-700 font-medium">جديد للإدراج</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Scheduled Ingestion Manager (5m / 1h / 24h) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              جدولة التحديث التلقائي للمصادر (Ingestion Scheduler)
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-500" dir="ltr">
            NEXUS_TIMEOUT = {timeoutSeconds}s
          </span>
        </div>

        <form
          onSubmit={handleCreateSchedule}
          className="p-5 bg-slate-50/70 border-b border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-700 mb-1">اسم المهمة</label>
            <input
              type="text"
              value={schedLabel}
              onChange={(e) => setSchedLabel(e.target.value)}
              placeholder="مثال: مراقبة بوابة الدفع"
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">نوع المصدر</label>
            <select
              value={schedType}
              onChange={(e) =>
                setSchedType(e.target.value as 'api' | 'web_search' | 'sample_json' | 'sample_csv')
              }
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
            >
              <option value="sample_json">عينة JSON</option>
              <option value="sample_csv">عينة CSV</option>
              <option value="api">REST API URL</option>
              <option value="web_search">بحث ويب ذكي</option>
            </select>
          </div>

          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {schedType === 'api'
                ? 'رابط الـ API'
                : schedType === 'web_search'
                  ? 'عبارة البحث'
                  : 'المسار الداخلي'}
            </label>
            <input
              type="text"
              dir={schedType === 'api' ? 'ltr' : 'rtl'}
              disabled={schedType === 'sample_json' || schedType === 'sample_csv'}
              value={
                schedType === 'sample_json' || schedType === 'sample_csv'
                  ? schedType
                  : schedTarget
              }
              onChange={(e) => setSchedTarget(e.target.value)}
              placeholder={
                schedType === 'api'
                  ? 'https://api.example.com/feed'
                  : 'عبارة البحث الدورية...'
              }
              className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md disabled:bg-slate-100"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">الدورية</label>
            <select
              value={schedInterval}
              onChange={(e) => setSchedInterval(Number(e.target.value) as ScheduleIntervalMinutes)}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md"
            >
              {INTERVAL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-1">
            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800"
            >
              <Plus className="w-3.5 h-3.5" />
              إضافة
            </button>
          </div>
        </form>

        {scheduledSources.length === 0 ? (
          <div className="p-5 text-xs text-slate-500">
            لا توجد مهام مجدولة حالياً. أضف مصدراً أعلاه لتشغيله تلقائياً كل 5 دقائق أو ساعة أو
            يومياً.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4">المهمة</th>
                  <th className="py-2.5 px-4">النوع والهدف</th>
                  <th className="py-2.5 px-4">الدورية</th>
                  <th className="py-2.5 px-4">آخر تنفيذ / الحالة</th>
                  <th className="py-2.5 px-4">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scheduledSources.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{item.label}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600" dir="ltr">
                      {item.sourceType} · {item.target}
                    </td>
                    <td className="py-2.5 px-4">
                      {item.intervalMinutes === 5
                        ? 'كل 5 دقائق'
                        : item.intervalMinutes === 60
                          ? 'كل ساعة'
                          : 'يومياً'}
                    </td>
                    <td className="py-2.5 px-4">
                      {item.lastMessage ? (
                        <span
                          className={
                            item.lastStatus === 'timeout' || item.lastStatus === 'error'
                              ? 'text-red-700'
                              : 'text-emerald-700'
                          }
                        >
                          {item.lastMessage}
                        </span>
                      ) : (
                        <span className="text-slate-400">بانتظار التنفيذ</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onToggleScheduledSource(item.id)}
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium ${
                            item.enabled
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : 'bg-slate-100 border-slate-200 text-slate-600'
                          }`}
                        >
                          {item.enabled ? 'مفعّل' : 'متوقف'}
                        </button>
                        <button
                          type="button"
                          disabled={runningSchedId === item.id}
                          onClick={() => void handleRunSchedNowClick(item.id)}
                          className="px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] hover:bg-slate-800 disabled:opacity-50"
                        >
                          {runningSchedId === item.id ? 'جارٍ...' : 'تشغيل الآن'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteScheduledSource(item.id)}
                          aria-label="حذف المهمة"
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pipeline Audit History */}
      {runLogs.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-3.5 border-b border-slate-200">
            <h2 className="text-sm font-semibold text-slate-900">سجل عمليات المعالجة السابقة</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4">المصدر</th>
                  <th className="py-2.5 px-4 font-mono">الخام</th>
                  <th className="py-2.5 px-4 font-mono">المدرج</th>
                  <th className="py-2.5 px-4 font-mono">المكرر</th>
                  <th className="py-2.5 px-4 font-mono">الفارغ</th>
                  <th className="py-2.5 px-4" dir="ltr">
                    executed_at (UTC)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {runLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 px-4 font-mono" dir="ltr">
                      {log.source_label}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{log.raw_count}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-emerald-700">
                      {log.inserted_count}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-amber-700">
                      {log.duplicates_removed}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{log.empty_removed}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-500" dir="ltr">
                      {log.executed_at.replace('T', ' ').slice(0, 19)}Z
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
