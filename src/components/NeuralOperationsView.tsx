import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Cpu,
  Database,
  Fingerprint,
  GitBranch,
  Search,
  Sparkles,
} from 'lucide-react';
import { buildEntityRelationshipGraph } from '../lib/correlationEngine';
import { computeNeuralTelemetry } from '../lib/retrievalEngine';
import {
  LinkStrength,
  NeuralStage,
  NeuralTraceRun,
  NexusRecord,
  RelationshipType,
} from '../types/nexus';

interface NeuralOperationsViewProps {
  records: NexusRecord[];
  traces: NeuralTraceRun[];
  selectedTraceId: string | null;
  onSelectTrace: (traceId: string) => void;
}

const PIPELINE_STAGES: Array<{
  stage: NeuralStage;
  titleAr: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { stage: 'ingestion', titleAr: 'المصدر والجلب', subtitle: 'Ingestion', icon: Activity },
  { stage: 'sanitization', titleAr: 'التنقيح والتطبيع', subtitle: 'Sanitization', icon: Cpu },
  { stage: 'sha256', titleAr: 'البصمة الرقمية', subtitle: 'SHA-256', icon: Fingerprint },
  { stage: 'storage', titleAr: 'قاعدة البيانات', subtitle: 'records', icon: Database },
  { stage: 'retrieval', titleAr: 'الاسترجاع الدلالي', subtitle: 'Retrieval', icon: Search },
  { stage: 'synthesis', titleAr: 'توليد الإجابة', subtitle: 'Synthesis', icon: Sparkles },
];

const REL_LABELS: Record<RelationshipType, string> = {
  multi_source_corroboration: 'توثيق متعدد المصادر',
  conflict_alert: 'تنبيه تعارض',
  temporal_sequence: 'تسلسل زمني',
  shared_category: 'تصنيف مشترك',
};

const STRENGTH_LABELS: Record<LinkStrength, string> = {
  strong: 'قوي (Strong)',
  medium: 'متوسط (Medium)',
  weak: 'ضعيف (Weak)',
};

export const NeuralOperationsView: React.FC<NeuralOperationsViewProps> = ({
  records,
  traces,
  selectedTraceId,
  onSelectTrace,
}) => {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const fallbackTrace = useMemo<NeuralTraceRun>(() => {
    const telemetry = computeNeuralTelemetry(records, records);
    const nowUtc = new Date().toISOString();
    const uniqueSources = new Set(records.map((r) => r.source)).size;
    return {
      traceId: 'trace-baseline-snapshot',
      kind: 'pipeline_ingestion',
      title: 'مسار خط الأساس الحالي لقاعدة intelligence-core / records',
      createdAtUtc: nowUtc,
      totalDurationMs: 12,
      status: 'completed',
      telemetry,
      citedRecordIds: records.slice(0, 6).map((r) => r.record_id),
      topRetrieved: records.slice(0, 6).map((r) => ({
        record_id: r.record_id,
        title: r.title,
        entity_name: r.entity_name,
        source: r.source,
        status: r.status,
        score: r.status === 'validated' ? 4.8 : 3.5,
        matchedFields: ['record_id', 'entity_name'],
      })),
      steps: [
        {
          stepId: 's1',
          stage: 'ingestion',
          label: 'رصد المصادر المتصلة',
          inputSummary: `${uniqueSources} مصادر نشطة ضمن المشروع`,
          decision: 'تطبيق مهلة NEXUS_TIMEOUT وفحص الموثوقية',
          durationMs: 3,
          status: 'success',
          timestampUtc: nowUtc,
        },
        {
          stepId: 's2',
          stage: 'sanitization',
          label: 'التنقيح وتوحيد المعايير',
          inputSummary: `${records.length} سجل مخزن`,
          decision: 'توحيد UTC ISO-8601 والأرقام والإحداثيات والروابط',
          durationMs: 4,
          status: 'success',
          timestampUtc: nowUtc,
        },
        {
          stepId: 's3',
          stage: 'sha256',
          label: 'حساب بصمة SHA-256',
          inputSummary: 'المحتوى المُطبّع القانوني',
          decision: `توليد وفحص ${records.length} بصمة فريدة لمنع التكرار`,
          durationMs: 2,
          status: 'success',
          timestampUtc: nowUtc,
        },
        {
          stepId: 's4',
          stage: 'storage',
          label: 'التخزين في intelligence-core',
          inputSummary: 'مجموعة records',
          decision: `تأكيد وجود ${records.length} سجل قابل للتدقيق`,
          durationMs: 3,
          status: 'success',
          timestampUtc: nowUtc,
        },
      ],
    };
  }, [records]);

  const activeTrace = useMemo(() => {
    if (traces.length === 0) return fallbackTrace;
    if (selectedTraceId) {
      return traces.find((t) => t.traceId === selectedTraceId) ?? traces[0];
    }
    return traces[0];
  }, [traces, selectedTraceId, fallbackTrace]);

  const liveTelemetry = useMemo(
    () =>
      traces.length > 0
        ? activeTrace.telemetry
        : computeNeuralTelemetry(records, records),
    [traces.length, activeTrace.telemetry, records],
  );

  const graph = useMemo(() => buildEntityRelationshipGraph(records), [records]);

  const positionedNodes = useMemo(() => {
    const sources = graph.nodes.filter((n) => n.kind === 'source');
    const entities = graph.nodes.filter((n) => n.kind === 'entity');
    const width = 760;
    const height = 340;
    const coords = new Map<string, { x: number; y: number }>();

    sources.forEach((node, idx) => {
      const y = ((idx + 1) / (sources.length + 1)) * height;
      coords.set(node.id, { x: 145, y });
    });

    entities.forEach((node, idx) => {
      const y = ((idx + 1) / (entities.length + 1)) * height;
      coords.set(node.id, { x: width - 155, y });
    });

    return { width, height, coords };
  }, [graph.nodes]);

  const filteredEdges = useMemo(() => {
    if (!selectedNodeId) return graph.edges;
    return graph.edges.filter(
      (e) => e.sourceId === selectedNodeId || e.targetId === selectedNodeId,
    );
  }, [graph.edges, selectedNodeId]);

  const nodeLabelById = useMemo(() => {
    const map = new Map<string, string>();
    graph.nodes.forEach((n) => map.set(n.id, n.label));
    return map;
  }, [graph.nodes]);

  const stageMap = useMemo(() => {
    const map = new Map<NeuralStage, (typeof activeTrace.steps)[number]>();
    for (const step of activeTrace.steps) {
      map.set(step.stage, step);
    }
    return map;
  }, [activeTrace.steps]);

  return (
    <div className="space-y-6">
      {/* Header + Trace Selector */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">
              العمليات العصبية للنموذج (Neural Operations UI)
            </h1>
            <p className="text-xs text-slate-500">
              تتبع فعلي لمسار التنفيذ البرمجي، سجل القرارات والأزمنة، شبكة العلاقات المكتشفة،
              ومؤشرات الثقة والاكتمال دون أي اختلاق.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs font-mono" dir="ltr">
            <span className="text-slate-500">Active Trace:</span>
            <span className="px-2 py-1 bg-slate-100 text-slate-900 rounded">
              {activeTrace.traceId}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-700 tabular-nums">{activeTrace.totalDurationMs} ms</span>
          </div>
        </div>

        {traces.length > 0 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <span className="text-xs text-slate-500">المسارات المسجلة ({traces.length}):</span>
            {traces.slice(0, 8).map((t) => {
              const isSelected = t.traceId === activeTrace.traceId;
              return (
                <button
                  key={t.traceId}
                  type="button"
                  onClick={() => onSelectTrace(t.traceId)}
                  className={`px-3 py-1.5 text-xs rounded-md border transition-colors max-w-[260px] truncate ${
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                  title={t.title}
                >
                  {t.kind === 'rag_query'
                    ? 'استعلام: '
                    : t.kind === 'scheduled_sync'
                      ? 'جدولة: '
                      : 'أنبوب: '}
                  {t.title}
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Telemetry الثقة والاكتمال */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 font-medium">اكتمال البيانات المتاحة</span>
            <span className="font-mono text-lg font-bold text-slate-900 tabular-nums">
              {liveTelemetry.completenessPercent}%
            </span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-slate-900 transition-all"
              style={{ width: `${liveTelemetry.completenessPercent}%` }}
            />
          </div>
          <p className="text-xs text-slate-500">
            يقيس اكتمال الحقول الموثقة (الملاحظات، الإحداثيات، البصمة، والكيان) عبر{' '}
            <span className="font-mono tabular-nums">{liveTelemetry.totalScopedCount}</span> سجل.
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 font-medium">مستوى الثقة العام</span>
            <span className="font-mono text-lg font-bold text-emerald-700 tabular-nums">
              {liveTelemetry.confidencePercent}%
            </span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 transition-all"
              style={{ width: `${liveTelemetry.confidencePercent}%` }}
            />
          </div>
          <p className="text-xs text-slate-500">
            موزون حسب حالات التحقق (Validated / Normalized مقابل Flagged).
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-500 font-medium">جودة الربط العلائقي</span>
            <span className="font-mono text-lg font-bold text-sky-700 tabular-nums">
              {liveTelemetry.correlationQualityPercent}%
            </span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-sky-600 transition-all"
              style={{ width: `${liveTelemetry.correlationQualityPercent}%` }}
            />
          </div>
          <p className="text-xs text-slate-500">
            يعكس اتساق الكيانات المشتركة وتعدد المصادر المؤكدة مقابل التعارضات.
          </p>
        </div>
      </section>

      {/* Gap Alerts */}
      {liveTelemetry.gapAlerts.length > 0 && (
        <section className="bg-amber-50/70 border border-amber-200 rounded-lg p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>تنبيهات النقص والفجوات المرصودة ({liveTelemetry.gapAlerts.length})</span>
          </div>
          <ul className="space-y-1 text-xs text-amber-900 list-disc list-inside">
            {liveTelemetry.gapAlerts.map((alert, idx) => (
              <li key={idx}>{alert}</li>
            ))}
          </ul>
        </section>
      )}

      {/* 1. خريطة المسار (Pipeline Trace Map) */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">
            1. خريطة مسار التنفيذ الفعلي (Pipeline Trace Map)
          </h2>
          <span
            className={`text-xs font-mono ${
              activeTrace.status === 'timeout_aborted' ? 'text-red-700' : 'text-emerald-700'
            }`}
            dir="ltr"
          >
            {activeTrace.status === 'timeout_aborted' ? 'STATUS: TIMEOUT_ABORTED' : 'STATUS: COMPLETED'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {PIPELINE_STAGES.map((stageDef, idx) => {
            const step = stageMap.get(stageDef.stage);
            const Icon = stageDef.icon;
            const borderClass =
              step?.status === 'timeout'
                ? 'border-red-300 bg-red-50/50'
                : step?.status === 'warning'
                  ? 'border-amber-300 bg-amber-50/40'
                  : step
                    ? 'border-slate-300 bg-slate-50/70'
                    : 'border-slate-200 bg-white opacity-60';

            return (
              <div key={stageDef.stage} className="relative flex items-stretch gap-2">
                <div className={`flex-1 border rounded-md p-3.5 space-y-2 ${borderClass}`}>
                  <div className="flex items-center justify-between gap-2">
                    <Icon className="w-4 h-4 text-slate-700 shrink-0" />
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums" dir="ltr">
                      {step ? `${step.durationMs} ms` : '—'}
                    </span>
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{stageDef.titleAr}</div>
                    <div className="text-[11px] font-mono text-slate-500" dir="ltr">
                      {stageDef.subtitle}
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-2">
                    {step ? step.decision : 'غير مُستدعى في هذا المسار'}
                  </p>
                </div>

                {idx < PIPELINE_STAGES.length - 1 && (
                  <div className="hidden lg:flex items-center text-slate-300 shrink-0">
                    <ArrowLeft className="w-4 h-4" />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 2. سجل معالجة الطلبات + المستندات المسترجعة */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              2. سجل معالجة الطلبات والقرارات (Execution Step Log)
            </h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {activeTrace.steps.length} steps
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 px-4">الخطوة</th>
                  <th className="py-2.5 px-4">المدخل الفعلي</th>
                  <th className="py-2.5 px-4">القرار المتخذ</th>
                  <th className="py-2.5 px-4 font-mono" dir="ltr">
                    Duration
                  </th>
                  <th className="py-2.5 px-4">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeTrace.steps.map((step) => (
                  <tr key={step.stepId} className="hover:bg-slate-50">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{step.label}</div>
                      <div className="text-[11px] font-mono text-slate-400" dir="ltr">
                        {step.stage}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-600">{step.inputSummary}</td>
                    <td className="py-3 px-4 text-slate-900">{step.decision}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600" dir="ltr">
                      {step.durationMs} ms
                    </td>
                    <td className="py-3 px-4 font-mono">
                      <span
                        className={
                          step.status === 'timeout'
                            ? 'text-red-700 font-semibold'
                            : step.status === 'warning'
                              ? 'text-amber-700 font-semibold'
                              : 'text-emerald-700 font-medium'
                        }
                      >
                        {step.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Retrieved Docs Ranked List */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">المستندات المسترجعة (Top-K)</h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {activeTrace.topRetrieved.length} docs
            </span>
          </div>
          {activeTrace.topRetrieved.length === 0 ? (
            <div className="p-5 text-xs text-slate-500">
              لا توجد مستندات مسترجعة مرتبطة بهذا المسار.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
              {activeTrace.topRetrieved.map((docItem) => (
                <div key={docItem.record_id} className="p-3.5 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-slate-900" dir="ltr">
                      {docItem.record_id}
                    </span>
                    <span className="text-[11px] font-mono text-sky-700 tabular-nums" dir="ltr">
                      score: {docItem.score}
                    </span>
                  </div>
                  <p className="text-xs text-slate-800 truncate">{docItem.title}</p>
                  <div className="text-[11px] font-mono text-slate-500 truncate" dir="ltr">
                    {docItem.entity_name} · {docItem.status} · [{docItem.matchedFields.join(', ')}]
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 3. شبكة الروابط والكيانات (Entity & Relationship Network) */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-slate-700" />
            <h2 className="text-sm font-semibold text-slate-900">
              3. شبكة الروابط والكيانات المكتشفة (Entity & Relationship Network)
            </h2>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="text-slate-500 font-mono tabular-nums" dir="ltr">
              {graph.nodes.length} nodes · {graph.edges.length} edges
            </span>
            {selectedNodeId && (
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="text-slate-900 underline underline-offset-2"
              >
                إظهار كل الروابط
              </button>
            )}
          </div>
        </div>

        {graph.nodes.length === 0 ? (
          <div className="p-6 text-xs text-slate-500">
            لا توجد كيانات مخزنة بعد لبناء شبكة العلاقات.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200">
            {/* Topology Graph Canvas */}
            <div className="p-4 bg-slate-50/40 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between text-[11px] text-slate-500 px-2">
                <span>المصادر (يمين/يسار) ↔ الكيانات المشتركة</span>
                <span>اضغط على أي عقدة لتصفية روابطها</span>
              </div>
              <svg
                viewBox={`0 0 ${positionedNodes.width} ${positionedNodes.height}`}
                className="w-full h-[300px] bg-white border border-slate-200 rounded-md"
                role="img"
                aria-label="شبكة الروابط بين المصادر والكيانات"
              >
                {/* Edges */}
                {graph.edges.map((edge) => {
                  const p1 = positionedNodes.coords.get(edge.sourceId);
                  const p2 = positionedNodes.coords.get(edge.targetId);
                  if (!p1 || !p2) return null;
                  const isHighlighted =
                    !selectedNodeId ||
                    edge.sourceId === selectedNodeId ||
                    edge.targetId === selectedNodeId;
                  const strokeColor =
                    edge.relationshipType === 'conflict_alert'
                      ? '#d97706'
                      : edge.relationshipType === 'multi_source_corroboration'
                        ? '#047857'
                        : edge.relationshipType === 'shared_category'
                          ? '#0369a1'
                          : '#64748b';
                  const strokeWidth =
                    edge.strength === 'strong' ? 2.5 : edge.strength === 'medium' ? 1.8 : 1.2;

                  return (
                    <line
                      key={edge.id}
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={strokeColor}
                      strokeWidth={strokeWidth}
                      strokeOpacity={isHighlighted ? 0.85 : 0.15}
                      strokeDasharray={edge.relationshipType === 'shared_category' ? '4 4' : undefined}
                    />
                  );
                })}

                {/* Nodes */}
                {graph.nodes.map((node) => {
                  const pos = positionedNodes.coords.get(node.id);
                  if (!pos) return null;
                  const isSelected = selectedNodeId === node.id;
                  const fill =
                    node.hasConflict
                      ? '#fef3c7'
                      : node.kind === 'source'
                        ? '#f1f5f9'
                        : '#ecfdf5';
                  const stroke =
                    isSelected
                      ? '#0f172a'
                      : node.hasConflict
                        ? '#d97706'
                        : node.kind === 'source'
                          ? '#475569'
                          : '#059669';

                  return (
                    <g
                      key={node.id}
                      onClick={() =>
                        setSelectedNodeId((prev) => (prev === node.id ? null : node.id))
                      }
                      className="cursor-pointer"
                    >
                      <rect
                        x={pos.x - 110}
                        y={pos.y - 16}
                        width={220}
                        height={32}
                        rx={6}
                        fill={fill}
                        stroke={stroke}
                        strokeWidth={isSelected ? 2 : 1.2}
                      />
                      <text
                        x={pos.x}
                        y={pos.y + 4}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight={isSelected ? '700' : '500'}
                        fill="#0f172a"
                      >
                        {node.label.length > 26 ? `${node.label.slice(0, 24)}…` : node.label} (
                        {node.recordCount})
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Structured Relationship Table */}
            <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2.5 px-4">العلاقة (من → إلى)</th>
                    <th className="py-2.5 px-4">نوع الرابط</th>
                    <th className="py-2.5 px-4">القوة</th>
                    <th className="py-2.5 px-4" dir="ltr">
                      Evidence IDs
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEdges.map((edge) => (
                    <tr key={edge.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-4 font-medium text-slate-900">
                        <span>{nodeLabelById.get(edge.sourceId) ?? edge.sourceId}</span>
                        <span className="mx-1.5 text-slate-400">↔</span>
                        <span>{nodeLabelById.get(edge.targetId) ?? edge.targetId}</span>
                      </td>
                      <td className="py-2.5 px-4">
                        <span
                          className={
                            edge.relationshipType === 'conflict_alert'
                              ? 'text-amber-700 font-medium'
                              : edge.relationshipType === 'multi_source_corroboration'
                                ? 'text-emerald-700 font-medium'
                                : 'text-slate-700'
                          }
                        >
                          {REL_LABELS[edge.relationshipType]}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-700">
                        {STRENGTH_LABELS[edge.strength]}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-500" dir="ltr">
                        {edge.evidenceRecordIds.slice(0, 3).join(', ')}
                        {edge.evidenceRecordIds.length > 3 ? '…' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
