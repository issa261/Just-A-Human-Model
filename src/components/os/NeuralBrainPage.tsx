import React, { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  BrainEvent,
  BrainSnapshot,
  RequestCausalTrace,
  TrainingJobStatus,
} from '../../types/nativeOs';
import { NeuralTraceRun, NexusRecord } from '../../types/nexus';
import { NeuralOperationsView } from '../NeuralOperationsView';

interface NeuralBrainPageProps {
  liveEvents: BrainEvent[];
  sseConnected: boolean;
  initialRequestFilter?: string | null;
  legacyRecords: NexusRecord[];
  legacyTraces: NeuralTraceRun[];
  selectedTraceId: string | null;
  onSelectTrace: (id: string) => void;
}

const ALL_EVENT_TYPES = [
  'question.analyzed',
  'tokenizer.started',
  'tokenizer.completed',
  'embedding.completed',
  'attention.started',
  'attention.completed',
  'transformer.layer.started',
  'transformer.layer.completed',
  'generation.started',
  'generation.completed',
  'retrieval.started',
  'retrieval.completed',
  'web_research.started',
  'web_research.completed',
  'citations.verified',
  'answer.validated',
  'memory.saved',
  'training.step.completed',
  'checkpoint.saved',
  'evaluation.completed',
];

export const NeuralBrainPage: React.FC<NeuralBrainPageProps> = ({
  liveEvents,
  sseConnected,
  initialRequestFilter,
  legacyRecords,
  legacyTraces,
  selectedTraceId,
  onSelectTrace,
}) => {
  const [snapshot, setSnapshot] = useState<BrainSnapshot | null>(null);
  const [trainingStatus, setTrainingStatus] = useState<TrainingJobStatus | null>(null);
  const [causalTraces, setCausalTraces] = useState<RequestCausalTrace[]>([]);
  const [selectedCausalId, setSelectedCausalId] = useState<string>('');
  const [requestFilter, setRequestFilter] = useState<string>(initialRequestFilter ?? '');
  const [eventTypeFilter, setEventTypeFilter] = useState<string>('all');
  const [showLegacyTraces, setShowLegacyTraces] = useState(false);

  const loadSnapshot = async () => {
    try {
      const [snapRes, trainRes, traceRes] = await Promise.all([
        fetch('/api/brain/snapshot'),
        fetch('/api/training/status'),
        fetch('/api/brain/traces'),
      ]);
      if (snapRes.ok) setSnapshot((await snapRes.json()) as BrainSnapshot);
      if (trainRes.ok) {
        const tData = (await trainRes.json()) as { status: TrainingJobStatus };
        setTrainingStatus(tData.status);
      }
      if (traceRes.ok) {
        const trData = (await traceRes.json()) as { traces: RequestCausalTrace[] };
        const list = trData.traces ?? [];
        setCausalTraces(list);
        if (!selectedCausalId && list.length > 0) {
          setSelectedCausalId(list[0].requestId);
        }
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (initialRequestFilter) {
      setRequestFilter(initialRequestFilter);
      setSelectedCausalId(initialRequestFilter);
    }
  }, [initialRequestFilter]);

  useEffect(() => {
    void loadSnapshot();
    const timer = setInterval(() => void loadSnapshot(), 4000);
    return () => clearInterval(timer);
  }, []);

  const filteredEvents = useMemo(() => {
    return liveEvents.filter((evt) => {
      if (requestFilter.trim() && !evt.request_id.includes(requestFilter.trim())) return false;
      if (eventTypeFilter !== 'all' && evt.type !== eventTypeFilter) return false;
      return true;
    });
  }, [liveEvents, requestFilter, eventTypeFilter]);

  const observedTypes = useMemo(() => new Set(liveEvents.map((e) => e.type)), [liveEvents]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 bg-[#0b101d] border border-slate-800 rounded-lg p-5">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold text-white">الدماغ العصبي الحي — Neural Brain</h1>
            <span
              className={`px-2 py-0.5 text-[10px] font-mono rounded border ${
                sseConnected
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
              }`}
              dir="ltr"
            >
              {sseConnected ? 'SSE LIVE STREAM' : 'RECONNECTING'}
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            عرض حي لجميع الطبقات العصبية الـ {snapshot?.layers.length ?? 12}، محرك الإدراك، دماغ التدريب، وبث الأحداث الفعلي من الخادم.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowLegacyTraces((v) => !v)}
            className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200"
          >
            {showLegacyTraces ? 'إخفاء تتبع Firestore RAG' : 'عرض تتبع Firestore RAG'}
          </button>
          <button
            type="button"
            onClick={() => void loadSnapshot()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-200 rounded"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            تحديث الطبقات
          </button>
        </div>
      </header>

      {/* SECTION 0: Causal End-to-End Execution Pipeline per request_id */}
      <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              مسار التنفيذ السببي للطلب (Causal Request Pipeline)
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              يعرض فقط المراحل التي نُفذت فعلياً لهذا الطلب مع الفصل الواضح بين التنسيق/البحث الخارجي وطبقات Transformer الداخلية.
            </p>
          </div>
          {causalTraces.length > 0 && (
            <select
              value={selectedCausalId || causalTraces[0]?.requestId}
              onChange={(e) => {
                setSelectedCausalId(e.target.value);
                setRequestFilter(e.target.value);
              }}
              dir="ltr"
              className="px-3 py-1.5 text-xs font-mono bg-[#070b14] border border-slate-700 rounded text-cyan-300 max-w-xs"
            >
              {causalTraces.map((tr) => (
                <option key={tr.requestId} value={tr.requestId}>
                  {tr.requestId} · {tr.totalLatencyMs}ms ({tr.stages.length} stages)
                </option>
              ))}
            </select>
          )}
        </div>

        {causalTraces.length === 0 ? (
          <div className="p-4 text-xs text-slate-500 bg-[#070b14] border border-slate-800 rounded text-center">
            أرسل سؤالاً في صفحة المحادثة المباشرة لعرض التسلسل السببي الكامل لمراحل المعالجة والبحث والاستشهاد هنا.
          </div>
        ) : (
          (() => {
            const activeTrace =
              causalTraces.find((t) => t.requestId === selectedCausalId) ?? causalTraces[0];
            if (!activeTrace) return null;
            return (
              <div className="space-y-3">
                <div className="text-xs text-slate-300 bg-[#070b14] border border-slate-800 rounded p-3 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    الاستعلام: <strong className="text-white">{activeTrace.queryPreview}</strong>
                  </span>
                  <span className="font-mono text-[11px] text-slate-400" dir="ltr">
                    domain={activeTrace.questionAnalysis.domain} · pattern={activeTrace.questionAnalysis.responsePattern} · {activeTrace.totalLatencyMs}ms
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {activeTrace.stages
                    .filter((s) => s.executed)
                    .map((st, idx) => (
                      <div
                        key={st.stageKey}
                        className={`p-3 rounded border text-xs space-y-1 ${
                          st.category === 'transformer'
                            ? 'bg-[#081526] border-cyan-500/40'
                            : 'bg-[#070b14] border-slate-800'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-white">
                            {idx + 1}. {st.titleAr}
                          </span>
                          <span className="font-mono text-cyan-300 tabular-nums" dir="ltr">
                            {st.durationMs}ms
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-slate-500" dir="ltr">
                          {st.category === 'transformer' ? 'INTERNAL TRANSFORMER' : 'COGNITIVE / RESEARCH'}
                        </div>
                        <p className="text-[11px] text-slate-300 leading-relaxed">{st.summary}</p>
                      </div>
                    ))}
                </div>
              </div>
            );
          })()
        )}
      </section>

      {/* SECTION 1: Neural Network View (All Actual Transformer Layers) */}
      <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white">
            1. الشبكة العصبية الفعلية — Transformer Layers ({snapshot?.layers.length ?? 12} طبقات)
          </h2>
          <span className="text-xs font-mono text-slate-400" dir="ltr">
            {snapshot?.modelVersion} · {snapshot?.parameterCount.toLocaleString('en-US')} params
          </span>
        </div>

        {/* Input Embedding + Output LMHead Banner */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 bg-[#070b14] border border-slate-800 rounded flex items-center justify-between text-xs">
            <div>
              <div className="font-mono text-cyan-300 font-medium" dir="ltr">
                {snapshot?.embeddingNode.moduleName ?? 'TokenEmbedding + RoPE'}
              </div>
              <div className="text-slate-400 text-[11px] mt-0.5">
                Vocab {snapshot?.embeddingNode.vocabSize ?? '—'} × Dim {snapshot?.embeddingNode.hiddenDim ?? '—'}
              </div>
            </div>
            <div className="text-left font-mono text-[11px] text-slate-300" dir="ltr">
              <div>{snapshot?.embeddingNode.lastDurationMs ?? '—'} ms</div>
              <div className="text-slate-500">{snapshot?.embeddingNode.lastTokens ?? 0} tok</div>
            </div>
          </div>

          <div className="p-3 bg-[#070b14] border border-slate-800 rounded flex items-center justify-between text-xs">
            <div>
              <div className="font-mono text-emerald-300 font-medium" dir="ltr">
                {snapshot?.lmHeadNode.moduleName ?? 'FinalRMSNorm + LMHead'}
              </div>
              <div className="text-slate-400 text-[11px] mt-0.5">
                {snapshot?.lmHeadNode.tiedEmbeddings ? 'Weight-Tied Projections' : 'Independent LM Head'}
              </div>
            </div>
            <div className="text-left font-mono text-[11px] text-slate-300" dir="ltr">
              <div>{snapshot?.lmHeadNode.lastDurationMs ?? '—'} ms</div>
              <div className="text-slate-500">{snapshot?.lmHeadNode.lastTokens ?? 0} tok</div>
            </div>
          </div>
        </div>

        {/* All 12 Layers Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {(snapshot?.layers ?? []).map((layer) => (
            <div
              key={layer.layerIndex}
              className={`p-3 rounded-md border text-xs transition-colors ${
                layer.status === 'active'
                  ? 'bg-[#081322] border-cyan-500/40'
                  : 'bg-[#070b14] border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between font-mono" dir="ltr">
                <span className="text-white font-semibold">{layer.moduleName}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded ${
                    layer.status === 'active'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  L{layer.layerIndex} · {layer.status}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 mt-1 truncate" dir="ltr">
                {layer.type}
              </div>
              <div className="grid grid-cols-2 gap-1.5 mt-2 pt-2 border-t border-slate-800/80 font-mono text-[10px]" dir="ltr">
                <span className="text-slate-400">
                  Lat: <strong className="text-slate-200">{layer.lastDurationMs ?? '—'}ms</strong>
                </span>
                <span className="text-slate-400">
                  Tok: <strong className="text-slate-200">{layer.lastTokens ?? '—'}</strong>
                </span>
                <span className="text-slate-400">
                  AttnH: <strong className="text-cyan-300">{layer.attentionEntropy ?? '—'}</strong>
                </span>
                <span className="text-slate-400">
                  Norm: <strong className="text-emerald-300">{layer.residualNorm ?? '—'}</strong>
                </span>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 2: Cognitive Operations View */}
      <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
        <h2 className="text-sm font-semibold text-white">
          2. العمليات الإدراكية — Cognitive Operations Engine
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
          {[
            { name: 'Cognitive Orchestrator', sub: 'تحليل المهام والتوجيه', val: 'ACTIVE' },
            { name: 'Arabic BPE Tokenizer', sub: 'ترميز عربي هجين', val: snapshot?.cognitiveStatus.tokenizer ? 'USED' : 'READY' },
            { name: 'Retrieval & Knowledge RAG', sub: `${snapshot?.cognitiveStatus.knowledgeDocs ?? 0} وثيقة / ${snapshot?.cognitiveStatus.knowledgeChunks ?? 0} مقطع`, val: snapshot?.cognitiveStatus.retrieval ? 'ACTIVE' : 'INDEXED' },
            { name: 'Long-Term Memory', sub: `${snapshot?.cognitiveStatus.memoriesCount ?? 0} ذاكرة محفوظة`, val: snapshot?.cognitiveStatus.memory ? 'SYNCED' : 'READY' },
            { name: 'Model Registry & Trainer', sub: `${snapshot?.cognitiveStatus.registryCount ?? 1} إصدار · ${snapshot?.cognitiveStatus.trainingState ?? 'idle'}`, val: 'GOVERNED' },
          ].map((node) => (
            <div key={node.name} className="p-3 bg-[#070b14] border border-slate-800 rounded space-y-1">
              <div className="flex items-center justify-between font-mono text-[10px]" dir="ltr">
                <span className="text-cyan-300 font-semibold truncate">{node.name}</span>
                <span className="text-emerald-400">{node.val}</span>
              </div>
              <div className="text-[11px] text-slate-400">{node.sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 3 & 4: Training Brain + Live SSE Event Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-4 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">3. دماغ التدريب — Training Brain</h2>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <div className="text-[11px] text-slate-400">الحالة</div>
              <div className="font-mono text-cyan-300 mt-0.5" dir="ltr">
                {trainingStatus?.state ?? 'idle'}
              </div>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <div className="text-[11px] text-slate-400">الخطوات</div>
              <div className="font-mono text-white mt-0.5 tabular-nums" dir="ltr">
                {trainingStatus ? `${trainingStatus.currentStep}/${trainingStatus.totalSteps}` : '0/0'}
              </div>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <div className="text-[11px] text-slate-400">Loss / Val</div>
              <div className="font-mono text-emerald-300 mt-0.5 tabular-nums" dir="ltr">
                {trainingStatus?.lastLoss ?? '—'} / {trainingStatus?.lastValLoss ?? '—'}
              </div>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <div className="text-[11px] text-slate-400">Grad Norm</div>
              <div className="font-mono text-amber-300 mt-0.5 tabular-nums" dir="ltr">
                {trainingStatus?.lastGradNorm ?? '—'}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800">
            <div className="text-[11px] text-slate-400 mb-1.5">تغطية أنواع الأحداث ({ALL_EVENT_TYPES.length}):</div>
            <div className="grid grid-cols-1 gap-1 max-h-48 overflow-y-auto font-mono text-[10px]" dir="ltr">
              {ALL_EVENT_TYPES.map((evtType) => (
                <div
                  key={evtType}
                  className="flex items-center justify-between px-2 py-1 rounded bg-[#070b14] border border-slate-800/70"
                >
                  <span className="text-slate-300">{evtType}</span>
                  <span className={observedTypes.has(evtType) ? 'text-emerald-400' : 'text-slate-600'}>
                    {observedTypes.has(evtType) ? 'EMITTED' : 'IDLE'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="lg:col-span-8 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              4. بث الأحداث العصبي الحي — Live Event Stream ({filteredEvents.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={requestFilter}
                onChange={(e) => setRequestFilter(e.target.value)}
                placeholder="تصفية request_id..."
                dir="ltr"
                className="px-2.5 py-1 text-xs font-mono bg-[#070b14] border border-slate-700 rounded text-slate-200 w-40"
              />
              <select
                value={eventTypeFilter}
                onChange={(e) => setEventTypeFilter(e.target.value)}
                dir="ltr"
                className="px-2.5 py-1 text-xs font-mono bg-[#070b14] border border-slate-700 rounded text-slate-200"
              >
                <option value="all">all events</option>
                {ALL_EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-800 rounded bg-[#060912]">
            <table className="w-full text-left font-mono text-[11px]" dir="ltr">
              <thead className="bg-[#090d18] text-slate-400 sticky top-0 border-b border-slate-800">
                <tr>
                  <th className="py-2 px-3">timestamp</th>
                  <th className="py-2 px-3">event_type</th>
                  <th className="py-2 px-3">request_id</th>
                  <th className="py-2 px-3">layer</th>
                  <th className="py-2 px-3">tokens</th>
                  <th className="py-2 px-3">duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-300">
                {filteredEvents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      أرسل رسالة في المحادثة المباشرة أو شغّل التدريب/التقييم لرؤية بث الأحداث العصبي الحي هنا.
                    </td>
                  </tr>
                ) : (
                  filteredEvents.slice(0, 80).map((evt) => (
                    <tr key={evt.id} className="hover:bg-slate-800/30">
                      <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap">
                        {evt.timestamp.slice(11, 23)}
                      </td>
                      <td className="py-1.5 px-3 text-cyan-300 whitespace-nowrap">{evt.type}</td>
                      <td className="py-1.5 px-3 text-slate-400 whitespace-nowrap">{evt.request_id}</td>
                      <td className="py-1.5 px-3">{evt.layer ?? '—'}</td>
                      <td className="py-1.5 px-3">{evt.tokens_processed ?? '—'}</td>
                      <td className="py-1.5 px-3 text-emerald-300">
                        {evt.duration_ms !== undefined ? `${evt.duration_ms}ms` : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Preserved Legacy Firestore Neural Trace View */}
      {showLegacyTraces && (
        <div className="bg-white text-slate-900 rounded-lg p-4 border border-slate-700">
          <NeuralOperationsView
            records={legacyRecords}
            traces={legacyTraces}
            selectedTraceId={selectedTraceId}
            onSelectTrace={onSelectTrace}
          />
        </div>
      )}
    </div>
  );
};
