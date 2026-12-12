import React, { useMemo, useState } from 'react';
import { Activity, BookmarkPlus, Send } from 'lucide-react';
import { computeEntityCorrelations } from '../lib/correlationEngine';
import { cleanAndNormalizeRecords } from '../lib/pipelineEngine';
import { retrieveContextualRecords } from '../lib/retrievalEngine';
import {
  CleanedRecordPayload,
  IntelligenceAnalysisResponse,
  NeuralTraceRun,
  NexusRecord,
  OutputLevel,
  RECORD_STATUSES,
  RecordStatus,
} from '../types/nexus';

interface IntelligenceChatViewProps {
  records: NexusRecord[];
  onSaveFindingAsRecord: (cleaned: CleanedRecordPayload) => Promise<void>;
  onRecordTrace: (trace: NeuralTraceRun) => void;
  onInspectTrace: (traceId: string) => void;
}

interface ChatExchange {
  id: string;
  traceId: string;
  query: string;
  outputLevel: OutputLevel;
  scopedCount: number;
  retrievedCount: number;
  durationMs: number;
  timestampUtc: string;
  result?: IntelligenceAnalysisResponse;
  error?: string;
  savedAsRecord?: boolean;
}

type ScopePreset = 'all' | 'verified_only' | 'flagged_only' | 'by_source';

const OUTPUT_LEVEL_OPTIONS: { id: OutputLevel; label: string }[] = [
  { id: 'quick_summary', label: 'إجابة مباشرة مختصرة' },
  { id: 'analytical_report', label: 'تحليل استخباراتي مفصل' },
  { id: 'comparison_table', label: 'جدول مقارنة' },
  { id: 'timeline', label: 'خط زمني للأحداث' },
];

const QUICK_PROMPTS: { label: string; query: string; preferredLevel: OutputLevel }[] = [
  {
    label: 'مقارنة المصادر ورصد التضارب',
    query: 'قارن بين المصادر المخزنة وارصد أي توافق أو تضارب بين السجلات مع توثيق الأدلة.',
    preferredLevel: 'comparison_table',
  },
  {
    label: 'الخط الزمني للأحداث والكيانات',
    query: 'استخرج جميع الكيانات والمؤشرات الرقمية ورتب الأحداث في خط زمني موثق بتوقيت UTC.',
    preferredLevel: 'timeline',
  },
  {
    label: 'تدقيق السجلات المرصودة (Flagged)',
    query: 'افحص السجلات المصنفة كـ Flagged أو التي تحتوي مؤشرات غير اعتيادية وحدد الفجوات المطلوبة.',
    preferredLevel: 'quick_summary',
  },
];

export const IntelligenceChatView: React.FC<IntelligenceChatViewProps> = ({
  records,
  onSaveFindingAsRecord,
  onRecordTrace,
  onInspectTrace,
}) => {
  const [scopePreset, setScopePreset] = useState<ScopePreset>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | RecordStatus>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [outputLevel, setOutputLevel] = useState<OutputLevel>('analytical_report');
  const [queryInput, setQueryInput] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [exchanges, setExchanges] = useState<ChatExchange[]>([]);

  const uniqueSources = useMemo(
    () => Array.from(new Set(records.map((r) => r.source))).sort(),
    [records],
  );

  const handleScopePreset = (preset: ScopePreset) => {
    setScopePreset(preset);
    if (preset === 'all') {
      setStatusFilter('all');
      setSourceFilter('all');
    } else if (preset === 'flagged_only') {
      setStatusFilter('flagged');
    } else if (preset === 'verified_only') {
      setStatusFilter('all');
    } else if (preset === 'by_source' && uniqueSources.length > 0 && sourceFilter === 'all') {
      setSourceFilter(uniqueSources[0]);
    }
  };

  const scopedRecords = useMemo(() => {
    return records.filter((rec) => {
      if (scopePreset === 'verified_only') {
        if (rec.status !== 'validated' && rec.status !== 'normalized') return false;
      } else if (statusFilter !== 'all' && rec.status !== statusFilter) {
        return false;
      }
      if (sourceFilter !== 'all' && rec.source !== sourceFilter) return false;
      if (dateFrom && rec.ingested_at.slice(0, 10) < dateFrom) return false;
      if (dateTo && rec.ingested_at.slice(0, 10) > dateTo) return false;
      return true;
    });
  }, [records, scopePreset, statusFilter, sourceFilter, dateFrom, dateTo]);

  const entityCorrelations = useMemo(
    () => computeEntityCorrelations(scopedRecords),
    [scopedRecords],
  );

  const runAnalysis = async (promptText: string, levelOverride?: OutputLevel) => {
    const trimmed = promptText.trim();
    if (!trimmed || analyzing) return;

    const chosenLevel = levelOverride ?? outputLevel;
    const exchangeId = `intel_${Date.now()}`;
    const traceId = `trace_${Date.now()}`;
    const nowUtc = new Date().toISOString();
    setAnalyzing(true);
    setQueryInput('');

    // Step 1: Programmatic Semantic & Lexical Context Retrieval from intelligence-core records
    const retrieval = retrieveContextualRecords(trimmed, scopedRecords, 40);
    const rankedCorrelations = computeEntityCorrelations(retrieval.rankedRecords);
    const totalStarted = performance.now();

    try {
      const response = await fetch('/api/intelligence/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          outputLevel: chosenLevel,
          records: retrieval.rankedRecords,
          correlations: rankedCorrelations,
        }),
      });

      const data = (await response.json()) as IntelligenceAnalysisResponse & {
        error?: string;
        execution_meta?: { model?: string; synthesisMs?: number; recordsSentCount?: number };
      };
      if (!response.ok) {
        throw new Error(data.error || 'تعذر تنفيذ التحليل الاستخباراتي.');
      }

      const synthesisMs =
        data.execution_meta?.synthesisMs ??
        Math.max(1, Math.round(performance.now() - totalStarted));
      const totalDurationMs = Math.round(retrieval.durationMs + synthesisMs);
      const citedRecordIds = Array.from(
        new Set(data.verified_facts?.map((f) => f.record_id).filter(Boolean) ?? []),
      );

      const traceRun: NeuralTraceRun = {
        traceId,
        kind: 'rag_query',
        title: trimmed.slice(0, 90),
        createdAtUtc: nowUtc,
        totalDurationMs,
        status: 'completed',
        telemetry: retrieval.telemetry,
        citedRecordIds,
        topRetrieved: retrieval.matches.slice(0, 12),
        steps: [
          {
            stepId: `${traceId}_1`,
            stage: 'storage',
            label: 'تحديد نطاق قاعدة البيانات',
            inputSummary: `${records.length} سجل في intelligence-core / records`,
            decision: `حصر ${scopedRecords.length} سجل ضمن الفلاتر المحددة`,
            durationMs: 1,
            status: 'success',
            timestampUtc: nowUtc,
          },
          {
            stepId: `${traceId}_2`,
            stage: 'retrieval',
            label: 'الاسترجاع الدلالي للسياق (RAG Retrieval)',
            inputSummary: `استعلام: "${trimmed.slice(0, 48)}"`,
            decision: `ترتيب واسترجاع ${retrieval.rankedRecords.length} مستند ذي صلة مع فحص البصمات`,
            durationMs: retrieval.durationMs,
            status: retrieval.rankedRecords.length === 0 ? 'warning' : 'success',
            timestampUtc: nowUtc,
          },
          {
            stepId: `${traceId}_3`,
            stage: 'sha256',
            label: 'تدقيق بصمات SHA-256 والروابط',
            inputSummary: `${rankedCorrelations.length} كيان مشترك`,
            decision: `تحقق التطابق المرجعي ومنع التكرار قبل الإرسال للمحرك`,
            durationMs: 1,
            status: rankedCorrelations.some((c) => c.hasConflict) ? 'warning' : 'success',
            timestampUtc: nowUtc,
          },
          {
            stepId: `${traceId}_4`,
            stage: 'synthesis',
            label: 'الصياغة الاستخباراتية وحظر الاختلاق',
            inputSummary: `${retrieval.rankedRecords.length} سجل مسترجع (${chosenLevel})`,
            decision: `توليد ${data.verified_facts?.length ?? 0} حقيقة مثبتة و${data.analytical_correlations?.length ?? 0} استنتاج و${data.gaps_and_hypotheses?.length ?? 0} فجوة`,
            durationMs: synthesisMs,
            status: 'success',
            timestampUtc: nowUtc,
          },
        ],
      };

      onRecordTrace(traceRun);

      setExchanges((prev) => [
        {
          id: exchangeId,
          traceId,
          query: trimmed,
          outputLevel: chosenLevel,
          scopedCount: scopedRecords.length,
          retrievedCount: retrieval.rankedRecords.length,
          durationMs: totalDurationMs,
          timestampUtc: nowUtc,
          result: data,
        },
        ...prev,
      ]);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'حدث خطأ أثناء التحليل.';
      const failDuration = Math.round(performance.now() - totalStarted + retrieval.durationMs);
      onRecordTrace({
        traceId,
        kind: 'rag_query',
        title: trimmed.slice(0, 90),
        createdAtUtc: nowUtc,
        totalDurationMs: failDuration,
        status: errorMsg.includes('TIMEOUT') ? 'timeout_aborted' : 'completed',
        telemetry: retrieval.telemetry,
        citedRecordIds: [],
        topRetrieved: retrieval.matches.slice(0, 12),
        steps: [
          {
            stepId: `${traceId}_1`,
            stage: 'retrieval',
            label: 'الاسترجاع الدلالي للسياق',
            inputSummary: `${scopedRecords.length} سجل`,
            decision: `استرجاع ${retrieval.rankedRecords.length} سجل`,
            durationMs: retrieval.durationMs,
            status: 'success',
            timestampUtc: nowUtc,
          },
          {
            stepId: `${traceId}_2`,
            stage: 'synthesis',
            label: 'محرك التحليل',
            inputSummary: trimmed.slice(0, 60),
            decision: errorMsg,
            durationMs: failDuration,
            status: errorMsg.includes('TIMEOUT') ? 'timeout' : 'warning',
            timestampUtc: nowUtc,
          },
        ],
      });

      setExchanges((prev) => [
        {
          id: exchangeId,
          traceId,
          query: trimmed,
          outputLevel: chosenLevel,
          scopedCount: scopedRecords.length,
          retrievedCount: retrieval.rankedRecords.length,
          durationMs: failDuration,
          timestampUtc: nowUtc,
          error: errorMsg,
        },
        ...prev,
      ]);
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveAsRecord = async (ex: ChatExchange) => {
    if (!ex.result) return;
    setSavingId(ex.id);
    try {
      const citedIds = ex.result.verified_facts?.map((f) => f.record_id).filter(Boolean) ?? [];
      const { records: cleaned } = await cleanAndNormalizeRecords(
        [
          {
            id: `RPT-${ex.id.slice(-6)}`,
            title: `تقرير استخباراتي: ${ex.query.slice(0, 120)}`,
            entity_name: ex.result.extracted_entities?.[0] || 'Nexus Intelligence Core',
            source: 'nexus:intelligence-core',
            category: 'intelligence_report',
            metric_value: ex.result.verified_facts?.length ?? ex.scopedCount,
            currency_or_unit: 'FACTS',
            status: 'normalized',
            classification_reason: `استنتاج تحليلي مستند إلى ${ex.scopedCount} سجل (${citedIds.slice(0, 5).join(', ')})`,
            raw_notes: ex.result.executive_summary.slice(0, 950),
          },
        ],
        'nexus:intelligence-core',
      );
      if (cleaned.length > 0) {
        await onSaveFindingAsRecord(cleaned[0]);
        setExchanges((prev) =>
          prev.map((item) => (item.id === ex.id ? { ...item, savedAsRecord: true } : item)),
        );
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runAnalysis(queryInput);
  };

  return (
    <div className="space-y-6">
      {/* Scope Filters & Output Mode Controls */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">
              واجهة المحادثة والتحليل الاستخباراتي (Conversational Intelligence)
            </h1>
            <p className="text-xs text-slate-500">
              النطاق النشط للبحث والاسترجاع:{' '}
              <strong className="font-mono text-slate-900 tabular-nums">
                {scopedRecords.length}
              </strong>{' '}
              سجل من أصل{' '}
              <strong className="font-mono text-slate-900 tabular-nums">{records.length}</strong>{' '}
              · يفصل المخرجات بين الحقائق المثبتة والاستنتاجات والفجوات.
            </p>
          </div>

          {/* 4 Output Mode Selector */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
            {OUTPUT_LEVEL_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOutputLevel(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  outputLevel === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Search Scope Quick Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <span className="text-xs text-slate-500">نطاق البحث:</span>
          {[
            { id: 'all', label: 'كل السجلات' },
            { id: 'verified_only', label: 'Validated و Normalized فقط' },
            { id: 'flagged_only', label: 'Flagged للمراجعة' },
            { id: 'by_source', label: 'مصدر محدد' },
          ].map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleScopePreset(preset.id as ScopePreset)}
              className={`px-3 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                scopePreset === preset.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Granular Filters */}
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <div className="lg:col-span-2 flex items-center gap-1 p-1 bg-slate-100 rounded-md overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setScopePreset('all');
                setStatusFilter('all');
              }}
              className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
                scopePreset !== 'verified_only' && statusFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              الكل
            </button>
            {RECORD_STATUSES.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setScopePreset('all');
                  setStatusFilter(st);
                }}
                className={`px-2.5 py-1.5 text-xs font-mono rounded whitespace-nowrap shrink-0 ${
                  scopePreset !== 'verified_only' && statusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <select
            aria-label="تصفية المصادر للتحليل"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              if (e.target.value !== 'all') setScopePreset('by_source');
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
          >
            <option value="all">كل المصادر</option>
            {uniqueSources.map((src) => (
              <option key={src} value={src}>
                {src}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label="من تاريخ"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />
            <span className="text-slate-400 text-xs">-</span>
            <input
              type="date"
              aria-label="إلى تاريخ"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-md"
            />
          </div>
        </div>
      </section>

      {/* Command Prompt Input + Quick Commands */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder="اطرح سؤالاً استخباراتياً أو اطلب مقارنة المصادر أو بناء خط زمني..."
            className="flex-1 px-4 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-slate-900"
          />
          <button
            type="submit"
            disabled={analyzing || !queryInput.trim()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Send className="w-4 h-4" />
            {analyzing ? 'جارٍ التحليل...' : 'تنفيذ الاستعلام'}
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs text-slate-500">أوامر سريعة:</span>
          {QUICK_PROMPTS.map((qp) => (
            <button
              key={qp.label}
              type="button"
              disabled={analyzing}
              onClick={() => {
                setOutputLevel(qp.preferredLevel);
                void runAnalysis(qp.query, qp.preferredLevel);
              }}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {qp.label}
            </button>
          ))}
        </div>
      </section>

      {/* Deterministic Cross-Source Entity Correlation Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            مصفوفة الربط بين الكيانات والمصادر (Correlation Matrix)
          </h2>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {entityCorrelations.length} entities
          </span>
        </div>

        {entityCorrelations.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">
            لا توجد سجلات ضمن النطاق المحدد لعرض روابط الكيانات.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4">الكيان</th>
                  <th className="py-2.5 px-4 font-mono">السجلات</th>
                  <th className="py-2.5 px-4">المصادر المرتبطة</th>
                  <th className="py-2.5 px-4">الحالات</th>
                  <th className="py-2.5 px-4">حالة التوافق</th>
                  <th className="py-2.5 px-4" dir="ltr">
                    Latest UTC
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entityCorrelations.map((corr) => (
                  <tr key={corr.entityName} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 font-medium text-slate-900">{corr.entityName}</td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{corr.recordCount}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-600" dir="ltr">
                      {corr.sources.join(' · ')}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600" dir="ltr">
                      {corr.statuses.join(' · ')}
                    </td>
                    <td className="py-2.5 px-4">
                      {corr.hasConflict ? (
                        <span className="text-amber-700 font-medium">تضارب أو تنبيه مرصود</span>
                      ) : (
                        <span className="text-emerald-700 font-medium">متسق عبر المصادر</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500 tabular-nums" dir="ltr">
                      {corr.latestIngestedAt.replace('T', ' ').slice(0, 19)}Z
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Intelligence Analysis Results Feed */}
      {exchanges.length > 0 && (
        <section className="space-y-6">
          {exchanges.map((ex) => (
            <article
              key={ex.id}
              className="bg-white border border-slate-200 rounded-lg overflow-hidden"
            >
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900">{ex.query}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono" dir="ltr">
                    <span>Level: {ex.outputLevel}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Retrieved: {ex.retrievedCount}/{ex.scopedCount}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{ex.durationMs} ms</span>
                    <span aria-hidden="true">·</span>
                    <span>{ex.timestampUtc.replace('T', ' ').slice(0, 19)}Z</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onInspectTrace(ex.traceId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Activity className="w-3.5 h-3.5" />
                    تتبع العمليات العصبية
                  </button>

                  {ex.result && (
                    <button
                      type="button"
                      disabled={Boolean(ex.savedAsRecord) || savingId === ex.id}
                      onClick={() => void handleSaveAsRecord(ex)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                      {ex.savedAsRecord
                        ? 'تم الحفظ في السجلات'
                        : savingId === ex.id
                          ? 'جارٍ الحفظ...'
                          : 'تحويل إلى سجل جديد'}
                    </button>
                  )}
                </div>
              </div>

              {ex.error ? (
                <div className="p-6 text-sm text-red-700 bg-red-50">{ex.error}</div>
              ) : ex.result ? (
                <div className="divide-y divide-slate-200">
                  {/* Executive Summary */}
                  <div className="p-6 space-y-2">
                    <h3 className="text-xs font-semibold text-slate-500">الملخص التنفيذي</h3>
                    <p className="text-sm text-slate-900 leading-relaxed">
                      {ex.result.executive_summary}
                    </p>
                    {(ex.result.extracted_entities?.length > 0 ||
                      ex.result.timeline_highlights?.length > 0) && (
                      <div className="pt-2 space-y-1 text-xs text-slate-600">
                        {ex.result.extracted_entities?.length > 0 && (
                          <div>
                            <span className="font-medium text-slate-800">الكيانات المستخرجة: </span>
                            <span>{ex.result.extracted_entities.join(' · ')}</span>
                          </div>
                        )}
                        {ex.result.timeline_highlights?.length > 0 && (
                          <div>
                            <span className="font-medium text-slate-800">نقاط الخط الزمني: </span>
                            <span>{ex.result.timeline_highlights.join(' · ')}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Timeline Events (when present) */}
                  {ex.result.timeline_events && ex.result.timeline_events.length > 0 && (
                    <div className="p-6 space-y-3">
                      <h3 className="text-sm font-semibold text-slate-900">الخط الزمني للأحداث (UTC)</h3>
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {ex.result.timeline_events.map((ev, idx) => (
                          <div key={`${ev.record_id}-${idx}`} className="p-3.5 flex flex-wrap items-baseline justify-between gap-2">
                            <div className="space-y-0.5">
                              <p className="text-sm font-medium text-slate-900">{ev.event_summary}</p>
                              <div className="flex items-center gap-2 text-xs text-slate-500 font-mono" dir="ltr">
                                <span>{ev.record_id}</span>
                                <span aria-hidden="true">·</span>
                                <span>{ev.entity_name}</span>
                                <span aria-hidden="true">·</span>
                                <span>{ev.source}</span>
                                <span aria-hidden="true">·</span>
                                <span>{ev.status}</span>
                              </div>
                            </div>
                            <span className="text-xs font-mono text-slate-500 tabular-nums" dir="ltr">
                              {ev.timestamp_utc}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 1. Verified Facts */}
                  <div className="p-6 space-y-3">
                    <h3 className="text-sm font-semibold text-emerald-800">
                      [حقيقة مثبتة من المصدر] الحقائق المؤكدة
                    </h3>
                    {ex.result.verified_facts?.length ? (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {ex.result.verified_facts.map((fact, idx) => (
                          <div key={`${fact.record_id}-${idx}`} className="p-3.5 space-y-1">
                            <p className="text-sm text-slate-900">{fact.claim}</p>
                            <div
                              className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono"
                              dir="ltr"
                            >
                              <span>ID: {fact.record_id}</span>
                              <span aria-hidden="true">·</span>
                              <span>Source: {fact.source}</span>
                              <span aria-hidden="true">·</span>
                              <span>Status: {fact.status}</span>
                              <span aria-hidden="true">·</span>
                              <span>UTC: {fact.ingested_at}</span>
                              {fact.content_hash && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>SHA-256: {fact.content_hash.slice(0, 12)}…</span>
                                </>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        لا توجد حقائق مؤكدة مطابقة داخل السجلات المحددة.
                      </p>
                    )}
                  </div>

                  {/* 2. Analytical Correlation */}
                  <div className="p-6 space-y-3">
                    <h3 className="text-sm font-semibold text-sky-800">
                      [تحليل / استنتاج] الربط الاستنتاجي والأنماط
                    </h3>
                    {ex.result.analytical_correlations?.length ? (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {ex.result.analytical_correlations.map((item, idx) => (
                          <div key={idx} className="p-3.5 space-y-1">
                            <p className="text-sm text-slate-900">{item.insight}</p>
                            <div
                              className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono"
                              dir="ltr"
                            >
                              <span>Pattern: {item.pattern_type}</span>
                              <span aria-hidden="true">·</span>
                              <span>Confidence: {item.confidence}</span>
                              <span aria-hidden="true">·</span>
                              <span>Records: {item.related_record_ids.join(', ')}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        لا توجد روابط استنتاجية إضافية ضمن هذا النطاق.
                      </p>
                    )}
                  </div>

                  {/* 3. Data Gaps & Hypotheses */}
                  <div className="p-6 space-y-3">
                    <h3 className="text-sm font-semibold text-amber-800">
                      [فرضية / نقص بيانات] الفجوات والمتطلبات الناقصة
                    </h3>
                    {ex.result.gaps_and_hypotheses?.length ? (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-md">
                        {ex.result.gaps_and_hypotheses.map((gap, idx) => (
                          <div key={idx} className="p-3.5 space-y-1">
                            <p className="text-sm text-slate-900">{gap.description}</p>
                            <p className="text-xs text-slate-600">
                              المطلوب للاستكمال: {gap.missing_requirement}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        لم يتم رصد فجوات بيانات جوهرية في السجلات المحددة.
                      </p>
                    )}
                  </div>

                  {/* Comparison Table */}
                  {ex.result.comparison_rows && ex.result.comparison_rows.length > 0 && (
                    <div className="p-6 space-y-3">
                      <h3 className="text-sm font-semibold text-slate-900">جدول المقارنة</h3>
                      <div className="overflow-x-auto border border-slate-200 rounded-md">
                        <table className="w-full text-right border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                              <th className="py-2.5 px-4">البعد / الكيان</th>
                              <th className="py-2.5 px-4">المصادر</th>
                              <th className="py-2.5 px-4 font-mono">العدد</th>
                              <th className="py-2.5 px-4">الحالات</th>
                              <th className="py-2.5 px-4" dir="ltr">
                                Metrics
                              </th>
                              <th className="py-2.5 px-4">ملاحظة التوافق</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {ex.result.comparison_rows.map((row, idx) => (
                              <tr key={idx}>
                                <td className="py-2.5 px-4 font-medium text-slate-900">
                                  {row.dimension}
                                </td>
                                <td className="py-2.5 px-4 font-mono text-slate-600" dir="ltr">
                                  {row.sources}
                                </td>
                                <td className="py-2.5 px-4 font-mono tabular-nums">
                                  {row.record_count}
                                </td>
                                <td className="py-2.5 px-4 font-mono">{row.statuses}</td>
                                <td className="py-2.5 px-4 font-mono tabular-nums" dir="ltr">
                                  {row.key_metrics}
                                </td>
                                <td className="py-2.5 px-4 text-slate-700">{row.alignment_note}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
            </article>
          ))}
        </section>
      )}
    </div>
  );
};
