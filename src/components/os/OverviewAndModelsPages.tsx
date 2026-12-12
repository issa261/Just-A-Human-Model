import React, { useEffect, useState } from 'react';
import {
  ActiveModelSummary,
  CloudStatusReport,
  ModelRegistryEntry,
  NativeModelConfig,
  OsPageId,
  OverviewSummary,
  ResourceCompatibilityReport,
  SystemMetrics,
} from '../../types/nativeOs';

interface OverviewPageProps {
  activeModel: ActiveModelSummary | null;
  metrics: SystemMetrics | null;
  cloud: CloudStatusReport | null;
  recordsCount: number;
  onNavigate: (page: OsPageId) => void;
}

export const OverviewPage: React.FC<OverviewPageProps> = ({
  activeModel,
  metrics,
  cloud,
  recordsCount,
  onNavigate,
}) => {
  const [summary, setSummary] = useState<OverviewSummary | null>(null);

  useEffect(() => {
    const loadSummary = async () => {
      try {
        const resp = await fetch('/api/overview/summary');
        if (resp.ok) setSummary((await resp.json()) as OverviewSummary);
      } catch {
        // ignore transient errors
      }
    };
    void loadSummary();
    const timer = setInterval(() => void loadSummary(), 8000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-white">
            JUST A HUMAN MODEL — Neural Intelligence OS
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            نموذج لغوي عربي أصلي بمعمارية Transformer ({activeModel?.config.numLayers ?? 12} طبقة، RoPE، RMSNorm، SwiGLU) مع قاعدة معرفة دائمة، مكتبة مصادر موثوقة، ومحرك استشهاد وتحقق.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('chat')}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded"
          >
            فتح المحادثة المباشرة
          </button>
          <button
            type="button"
            onClick={() => onNavigate('brain')}
            className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded"
          >
            الدماغ العصبي الحي
          </button>
          <button
            type="button"
            onClick={() => onNavigate('quality')}
            className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 rounded"
          >
            مركز الجودة والمصادر
          </button>
        </div>
      </header>

      {/* 12 Live Backend Status Indicators */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">1. حالة النموذج الفعلية</div>
          <div className="text-base font-mono font-bold text-emerald-300 mt-1" dir="ltr">
            {summary?.modelStatus ?? activeModel?.trainingStatus.state ?? 'Deployed'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {summary?.modelTrained ? 'مدرّب فعلياً' : 'في مرحلة التهيئة الأولية قبل التدريب الموسع'}
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">2. إصدار النموذج النشط</div>
          <div className="text-base font-mono font-bold text-cyan-300 mt-1" dir="ltr">
            {summary?.activeModelVersion ?? activeModel?.version ?? '—'}
          </div>
          <div className="text-[11px] text-slate-500 font-mono mt-1 tabular-nums" dir="ltr">
            {activeModel ? `${activeModel.parameterCount.toLocaleString('en-US')} params` : '—'}
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">3. حالة محرك المحادثة</div>
          <div className="text-base font-mono font-bold text-emerald-300 mt-1" dir="ltr">
            {summary?.chatEngineStatus ?? 'operational'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            التدفق الحي SSE + محلل الأسئلة العربي مفعّل
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">4. حالة محرك البحث الخارجي</div>
          <div
            className={`text-base font-mono font-bold mt-1 ${
              summary?.searchEngineStatus === 'offline' ? 'text-amber-300' : 'text-cyan-300'
            }`}
            dir="ltr"
          >
            {summary?.searchEngineStatus ?? 'ready'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            جلب المصادر + arXiv · مفتاح البحث: {summary?.searchApiKeyConfigured ? 'معدّ' : 'غير معدّ (بحث مباشر)'}
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">5. حالة قاعدة المعرفة</div>
          <div className="text-base font-mono font-bold text-emerald-300 mt-1" dir="ltr">
            {summary?.knowledgeBaseStatus ?? (metrics?.documentsCount ? 'indexed' : 'empty')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            فصل صارم عن أوزان النموذج · {recordsCount} سجل Firestore
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">6. المصادر الموثوقة المفهرسة</div>
          <div className="text-base font-mono font-bold text-white mt-1 tabular-nums" dir="ltr">
            {summary?.enabledSourcesCount ?? '—'} / {summary?.indexedSourcesCount ?? '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            مفعّل / إجمالي المصادر الرسمية والأكاديمية
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">7. الوثائق والمقاطع</div>
          <div className="text-base font-mono font-bold text-white mt-1 tabular-nums" dir="ltr">
            {summary?.documentsCount ?? metrics?.documentsCount ?? 0} docs · {summary?.chunksCount ?? metrics?.chunksCount ?? 0} chunks
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            فهرسة هجينة Lexical + Sparse N-Gram
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">8. عدد المحادثات المحفوظة</div>
          <div className="text-base font-mono font-bold text-cyan-300 mt-1 tabular-nums" dir="ltr">
            {summary?.conversationsCount ?? metrics?.sessionsCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {metrics?.memoriesCount ?? 0} سجل ذاكرة سياقية طويلة الأمد
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">9. آخر تحديث معرفي</div>
          <div className="text-xs font-mono font-semibold text-slate-200 mt-1.5 truncate" dir="ltr">
            {summary?.lastKnowledgeUpdateUtc ?? 'لا يوجد تحديث بعد'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">طابع زمني UTC لآخر وثيقة مفهرسة</div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">10. آخر عملية بحث خارجي</div>
          <div className="text-xs font-mono font-semibold text-slate-200 mt-1.5 truncate" dir="ltr">
            {summary?.lastSearchAtUtc ?? 'لم تُنفّذ عملية بحث بعد'}
          </div>
          <div className="text-[11px] text-slate-500 truncate mt-1">
            {summary?.lastSearchQuery ? `الاستعلام: ${summary.lastSearchQuery}` : 'تُحدث تلقائياً عند البحث'}
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">11. حالة Google Cloud</div>
          <div className="text-xs font-mono font-semibold text-cyan-300 mt-1.5 truncate" dir="ltr">
            {summary?.cloudStatus.projectId ?? cloud?.projectId ?? '—'} · {summary?.cloudStatus.firestoreDatabaseId ?? 'intelligence-core'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Service Account: {summary?.cloudStatus.gcpCredentialsConfigured ? 'متصل' : 'غير معدّ (تخزين محلي آمن)'}
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-4">
          <div className="text-[11px] text-slate-400">12. آخر الأخطاء أو التنبيهات</div>
          <div
            className={`text-base font-mono font-bold mt-1 tabular-nums ${
              (summary?.recentAlertsCount ?? 0) > 0 ? 'text-amber-300' : 'text-emerald-300'
            }`}
            dir="ltr"
          >
            {summary?.recentAlertsCount ?? 0} alerts
          </div>
          <div className="text-[11px] text-slate-500 truncate mt-1">
            {summary?.recentAlerts[0]?.message ?? 'لا توجد تنبيهات أو أخطاء مسجلة حالياً'}
          </div>
        </div>
      </section>

      {/* Architecture, Host Resources & Recent Alerts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">مواصفات النموذج النشط والموارد الفعلية</h2>
          <div className="grid grid-cols-2 gap-2.5 text-xs font-mono" dir="ltr">
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Layers / Heads</span>
              <span className="text-slate-100">
                {activeModel?.config.numLayers ?? '—'}L × {activeModel?.config.numHeads ?? '—'}H
              </span>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Hidden / FFN</span>
              <span className="text-slate-100">
                {activeModel?.config.hiddenDim ?? '—'}d / {activeModel?.config.ffnDim ?? '—'}
              </span>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Host RAM Free / Total</span>
              <span className="text-emerald-300 tabular-nums">
                {metrics ? `${metrics.hostFreeRamMb} / ${metrics.hostTotalRamMb} MB` : '—'}
              </span>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Tokenizer Hash</span>
              <span className="text-cyan-300 truncate block">
                {activeModel?.tokenizerVocabHash ?? '—'}
              </span>
            </div>
          </div>
          <div className="text-[11px] font-mono text-slate-400 bg-[#070b14] border border-slate-800 rounded p-2.5 truncate" dir="ltr">
            Weights SHA-256: {activeModel?.weightsSha256 ?? '—'}
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">التنبيهات الحديثة والتوصية المعمارية</h2>
          {summary && summary.recentAlerts.length > 0 ? (
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {summary.recentAlerts.map((al) => (
                <div key={al.id} className="p-2 bg-[#070b14] border border-amber-800/40 rounded text-[11px] flex justify-between gap-2">
                  <span className="text-amber-200 truncate">
                    [{al.component}] {al.message}
                  </span>
                  <span className="font-mono text-slate-500 shrink-0" dir="ltr">
                    {al.timestampUtc.slice(11, 19)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-300 leading-relaxed">
              {activeModel?.compatibility.recommendation ?? 'جارٍ فحص موارد الخادم...'}
            </p>
          )}
          <p className="text-xs text-amber-300/90 bg-amber-950/20 border border-amber-800/40 rounded p-3">
            {cloud?.gpuNote}
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('knowledge')}
              className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200"
            >
              إدارة المصادر الموثوقة
            </button>
            <button
              type="button"
              onClick={() => onNavigate('training')}
              className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200"
            >
              استوديو التدريب
            </button>
            <button
              type="button"
              onClick={() => onNavigate('evaluation')}
              className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200"
            >
              مختبر التقييم
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};

interface ModelArchitecturePageProps {
  activeModel: ActiveModelSummary | null;
  onModelUpdated: () => Promise<void>;
}

export const ModelArchitecturePage: React.FC<ModelArchitecturePageProps> = ({
  activeModel,
  onModelUpdated,
}) => {
  const [cfg, setCfg] = useState<NativeModelConfig>(() => ({
    modelId: 'just-a-human-native',
    version: 'v0.1.1-custom',
    numLayers: 12,
    hiddenDim: 128,
    numHeads: 4,
    ffnDim: 384,
    contextLength: 256,
    vocabSize: activeModel?.config.vocabSize ?? 1200,
    rmsNormEps: 1e-5,
    ropeTheta: 10000,
    tieEmbeddings: true,
    initSeed: 202604,
  }));
  const [estimate, setEstimate] = useState<ResourceCompatibilityReport | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const runEstimate = async (nextCfg: NativeModelConfig) => {
    try {
      const resp = await fetch('/api/models/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextCfg),
      });
      if (resp.ok) setEstimate((await resp.json()) as ResourceCompatibilityReport);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void runEstimate(cfg);
  }, [cfg]);

  const handleInitialize = async () => {
    setBusy(true);
    setError(null);
    setStatusMsg(null);
    try {
      const resp = await fetch('/api/models/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      const data = (await resp.json()) as { entry?: ModelRegistryEntry; error?: string };
      if (!resp.ok || !data.entry) throw new Error(data.error || 'Initialization failed');
      setStatusMsg(`تمت تهيئة الإصدار ${data.entry.version} وحفظ أوزانه بنجاح في Model Registry.`);
      await onModelUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'فشلت التهيئة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5">
        <h1 className="text-lg font-bold text-white">معمارية النموذج — Decoder-Only Transformer</h1>
        <p className="text-xs text-slate-400 mt-1">
          ضبط الأبعاد المعمارية (Layers, Hidden Dim, Heads, SwiGLU FFN, Context) والتحقق من ملاءمة الذاكرة الحقيقية قبل التهيئة.
        </p>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                setCfg((c) => ({ ...c, version: `v0.1.${Date.now().toString().slice(-3)}-proto`, numLayers: 12, hiddenDim: 128, numHeads: 4, ffnDim: 384, contextLength: 256 }))
              }
              className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded"
            >
              قالب Prototype CPU (12L · 128d)
            </button>
            <button
              type="button"
              onClick={() =>
                setCfg((c) => ({ ...c, version: `v0.1.${Date.now().toString().slice(-3)}-nano`, numLayers: 4, hiddenDim: 64, numHeads: 4, ffnDim: 192, contextLength: 128 }))
              }
              className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded"
            >
              قالب Edge Nano (4L · 64d)
            </button>
            <button
              type="button"
              onClick={() =>
                setCfg((c) => ({ ...c, version: 'v1.0.0-blueprint-768d', numLayers: 12, hiddenDim: 768, numHeads: 12, ffnDim: 3072, contextLength: 2048 }))
              }
              className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded"
            >
              مخطط Cloud GPU (12L · 768d)
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1 col-span-2 sm:col-span-3">
              <span className="text-slate-400 block">اسم الإصدار (Version Tag)</span>
              <input
                type="text"
                dir="ltr"
                value={cfg.version}
                onChange={(e) => setCfg((c) => ({ ...c, version: e.target.value }))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Layers</span>
              <input
                type="number"
                min={2}
                max={32}
                value={cfg.numLayers}
                onChange={(e) => setCfg((c) => ({ ...c, numLayers: Number(e.target.value) }))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Hidden Dim</span>
              <input
                type="number"
                step={32}
                min={32}
                max={2048}
                value={cfg.hiddenDim}
                onChange={(e) => setCfg((c) => ({ ...c, hiddenDim: Number(e.target.value) }))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Attention Heads</span>
              <input
                type="number"
                min={1}
                max={32}
                value={cfg.numHeads}
                onChange={(e) => setCfg((c) => ({ ...c, numHeads: Number(e.target.value) }))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">SwiGLU FFN Dim</span>
              <input
                type="number"
                step={64}
                min={64}
                max={8192}
                value={cfg.ffnDim}
                onChange={(e) => setCfg((c) => ({ ...c, ffnDim: Number(e.target.value) }))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Context Window</span>
              <input
                type="number"
                step={64}
                min={64}
                max={4096}
                value={cfg.contextLength}
                onChange={(e) => setCfg((c) => ({ ...c, contextLength: Number(e.target.value) }))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Init Seed</span>
              <input
                type="number"
                value={cfg.initSeed}
                onChange={(e) => setCfg((c) => ({ ...c, initSeed: Number(e.target.value) }))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
          </div>

          {error && <div className="p-3 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded">{error}</div>}
          {statusMsg && <div className="p-3 text-xs bg-emerald-950/50 border border-emerald-800 text-emerald-200 rounded">{statusMsg}</div>}

          <button
            type="button"
            disabled={busy || !(estimate?.canRunInference ?? true)}
            onClick={() => void handleInitialize()}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded disabled:opacity-40"
          >
            {busy ? 'جارٍ تهيئة الأوزان...' : 'تهيئة أوزان جديدة من الصفر'}
          </button>
        </section>

        <section className="lg:col-span-5 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">تقدير الموارد والتوافق الفعلي</h2>
          {estimate && (
            <div className="space-y-2.5 text-xs font-mono" dir="ltr">
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded flex justify-between">
                <span className="text-slate-400">Parameters</span>
                <span className="text-cyan-300 font-bold">{estimate.parameterCount.toLocaleString('en-US')}</span>
              </div>
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded flex justify-between">
                <span className="text-slate-400">Weights RAM (FP32)</span>
                <span className="text-white">{estimate.weightsMemoryMb} MB</span>
              </div>
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded flex justify-between">
                <span className="text-slate-400">Training Memory Est.</span>
                <span className="text-amber-300">{estimate.trainingMemoryMb} MB</span>
              </div>
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded flex justify-between">
                <span className="text-slate-400">Host Free / Total RAM</span>
                <span className="text-emerald-300">{estimate.hostFreeRamMb} / {estimate.hostTotalRamMb} MB</span>
              </div>
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded flex justify-between">
                <span className="text-slate-400">Local Inference / Train</span>
                <span className={estimate.canRunInference ? 'text-emerald-400' : 'text-red-400'}>
                  {estimate.canRunInference ? 'YES' : 'NO'} / {estimate.canRunTraining ? 'YES' : 'NEEDS GPU'}
                </span>
              </div>
              <p className="p-3 bg-[#070b14] border border-slate-800 rounded text-slate-300 font-sans text-right" dir="rtl">
                {estimate.recommendation}
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

interface ModelManagerPageProps {
  onModelUpdated: () => Promise<void>;
}

export const ModelManagerPage: React.FC<ModelManagerPageProps> = ({ onModelUpdated }) => {
  const [models, setModels] = useState<ModelRegistryEntry[]>([]);
  const [activeVersion, setActiveVersion] = useState<string>('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRegistry = async () => {
    const resp = await fetch('/api/models');
    if (resp.ok) {
      const data = (await resp.json()) as { activeVersion: string; models: ModelRegistryEntry[] };
      setActiveVersion(data.activeVersion);
      setModels(data.models);
    }
  };

  useEffect(() => {
    void loadRegistry();
  }, []);

  const act = async (endpoint: string, body?: unknown) => {
    setNotice(null);
    setError(null);
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const data = (await resp.json()) as { entry?: ModelRegistryEntry; error?: string };
    if (!resp.ok) {
      setError(data.error || 'Operation failed');
      return;
    }
    setNotice(`تم تنفيذ العملية بنجاح على الإصدار ${data.entry?.version ?? ''}.`);
    await loadRegistry();
    await onModelUpdated();
  };

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">إدارة الإصدارات — Model Registry</h1>
          <p className="text-xs text-slate-400 mt-1">
            تتبع دورة حياة النموذج (8 حالات)، التوافق مع Tokenizer، الاعتماد بعد التقييم، والنشر أو التراجع (Rollback).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void act('/api/models/rollback')}
          className="px-3.5 py-2 text-xs font-medium bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 rounded"
        >
          تراجع للإصدار السابق (Rollback)
        </button>
      </header>

      {error && <div className="p-3 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded">{error}</div>}
      {notice && <div className="p-3 text-xs bg-emerald-950/50 border border-emerald-800 text-emerald-200 rounded">{notice}</div>}

      <div className="bg-[#0b101d] border border-slate-800 rounded-lg overflow-x-auto">
        <table className="w-full text-right text-xs">
          <thead className="bg-[#070b14] border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-3 px-4">الإصدار</th>
              <th className="py-3 px-4">الحالة</th>
              <th className="py-3 px-4">المعاملات</th>
              <th className="py-3 px-4">تقييم PPL / Score</th>
              <th className="py-3 px-4">SHA-256 / Tokenizer</th>
              <th className="py-3 px-4">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {models.map((m) => (
              <tr key={m.version} className="hover:bg-slate-800/30">
                <td className="py-3 px-4 font-mono" dir="ltr">
                  <div className="text-white font-semibold">{m.version}</div>
                  <div className="text-[10px] text-cyan-400">
                    {m.version === activeVersion ? 'ACTIVE SERVING' : m.deploymentStatus}
                  </div>
                </td>
                <td className="py-3 px-4 font-mono" dir="ltr">
                  <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-200">
                    {m.status}
                  </span>
                </td>
                <td className="py-3 px-4 font-mono tabular-nums" dir="ltr">
                  {m.parameterCount.toLocaleString('en-US')} ({m.architectureConfig.numLayers}L×{m.architectureConfig.hiddenDim}d)
                </td>
                <td className="py-3 px-4 font-mono" dir="ltr">
                  {m.evaluationReport
                    ? `${m.evaluationReport.overallScore}% · PPL ${m.evaluationReport.avgPerplexity}`
                    : 'Not evaluated'}
                </td>
                <td className="py-3 px-4 font-mono text-[10px] text-slate-400" dir="ltr">
                  <div>W: {m.weightsSha256.slice(0, 14)}...</div>
                  <div>T: {m.tokenizerVocabHash}</div>
                </td>
                <td className="py-3 px-4">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => void act('/api/models/approve', { version: m.version })}
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200"
                    >
                      اعتماد
                    </button>
                    <button
                      type="button"
                      onClick={() => void act('/api/models/deploy', { version: m.version })}
                      className="px-2.5 py-1 bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/30 rounded text-cyan-200"
                    >
                      تفعيل
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
