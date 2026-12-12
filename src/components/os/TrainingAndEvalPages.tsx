import React, { useEffect, useState } from 'react';
import {
  CuratedFeedbackItem,
  EvaluationReport,
  TrainingJobStatus,
} from '../../types/nativeOs';

interface TrainingStudioPageProps {
  onTrainingFinished?: () => Promise<void>;
}

export const TrainingStudioPage: React.FC<TrainingStudioPageProps> = ({ onTrainingFinished }) => {
  const [status, setStatus] = useState<TrainingJobStatus | null>(null);
  const [checkpoints, setCheckpoints] = useState<Array<{ name: string; sizeBytes: number }>>([]);
  const [curationQueue, setCurationQueue] = useState<CuratedFeedbackItem[]>([]);
  const [mode, setMode] = useState<'pretraining' | 'instruction_tuning' | 'lora_head_adapter'>('instruction_tuning');
  const [epochs, setEpochs] = useState(3);
  const [learningRate, setLearningRate] = useState(0.002);
  const [gradClipNorm, setGradClipNorm] = useState(1.0);
  const [corpusInput, setCorpusInput] = useState(
    'نموذج JUST A HUMAN MODEL العربي الأصلي يعتمد على معمارية Transformer بترميز RoPE وتطبيع RMSNorm.\nقاعدة البيانات الأساسية للمشروع هي intelligence-core مع فصل تام بين الأوزان وقاعدة المعرفة.\nتُقاس جودة التدريب عبر انخفاض دالة الخسارة Cross-Entropy وثبات Gradient Norm.',
  );
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [tRes, cRes] = await Promise.all([
        fetch('/api/training/status'),
        fetch('/api/training/curation'),
      ]);
      if (tRes.ok) {
        const d = (await tRes.json()) as {
          status: TrainingJobStatus;
          checkpoints: Array<{ name: string; sizeBytes: number }>;
        };
        setStatus(d.status);
        setCheckpoints(d.checkpoints ?? []);
      }
      if (cRes.ok) {
        const c = (await cRes.json()) as { queue: CuratedFeedbackItem[] };
        setCurationQueue(c.queue ?? []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadAll();
    const timer = setInterval(() => void loadAll(), 1500);
    return () => clearInterval(timer);
  }, []);

  const handleStart = async () => {
    setError(null);
    const lines = corpusInput
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const resp = await fetch('/api/training/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        corpusTexts: lines,
        config: { mode, epochs, learningRate, gradClipNorm, checkpointEverySteps: 4 },
      }),
    });
    const data = (await resp.json()) as { status?: TrainingJobStatus; error?: string };
    if (!resp.ok) {
      setError(data.error || 'تعذر بدء التدريب');
      return;
    }
    if (data.status) setStatus(data.status);
    if (onTrainingFinished) void onTrainingFinished();
  };

  const handleStop = async () => {
    const resp = await fetch('/api/training/stop', { method: 'POST' });
    if (resp.ok) {
      const d = (await resp.json()) as { status: TrainingJobStatus };
      setStatus(d.status);
    }
  };

  const handleResume = async () => {
    setError(null);
    const resp = await fetch('/api/training/resume', { method: 'POST' });
    const d = (await resp.json()) as { status?: TrainingJobStatus; error?: string };
    if (!resp.ok) {
      setError(d.error || 'تعذر الاستئناف');
      return;
    }
    if (d.status) setStatus(d.status);
  };

  const handleCurate = async (id: string, action: 'approve' | 'reject') => {
    await fetch('/api/training/curate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action }),
    });
    void loadAll();
  };

  // SVG Loss Curve Points
  const history = status?.metricsHistory ?? [];
  const maxLoss = Math.max(1, ...history.map((m) => m.loss));
  const minLoss = Math.min(0, ...history.map((m) => m.loss));
  const range = Math.max(0.1, maxLoss - minLoss);
  const svgPoints = history
    .map((m, idx) => {
      const x = history.length <= 1 ? 0 : (idx / (history.length - 1)) * 500;
      const y = 130 - ((m.loss - minLoss) / range) * 110;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">استوديو التدريب الحقيقي — AdamW Training Studio</h1>
          <p className="text-xs text-slate-400 mt-1">
            تدريب فعلي لأوزان Transformer عبر Backpropagation وCross-Entropy Loss ومُحسّن AdamW وجدول Cosine LR مع حفظ Checkpoints.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={status?.state === 'running'}
            onClick={() => void handleStart()}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded disabled:opacity-40"
          >
            بدء التدريب
          </button>
          <button
            type="button"
            disabled={status?.state !== 'running'}
            onClick={() => void handleStop()}
            className="px-3.5 py-2 text-xs font-medium bg-red-600/80 hover:bg-red-500 text-white rounded disabled:opacity-40"
          >
            إيقاف مؤقت
          </button>
          <button
            type="button"
            disabled={status?.state !== 'paused'}
            onClick={() => void handleResume()}
            className="px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded disabled:opacity-40"
          >
            استئناف
          </button>
        </div>
      </header>

      {error && <div className="p-3 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">إعدادات التدريب والنصوص العربية</h2>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <label className="space-y-1 col-span-2">
              <span className="text-slate-400 block">وضع التدريب</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as typeof mode)}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded text-slate-100"
              >
                <option value="instruction_tuning">Instruction Tuning (الضبط التعليمي)</option>
                <option value="pretraining">Pretraining (التدريب الأساسي)</option>
                <option value="lora_head_adapter">Head / Adapter Tuning (تحديث الرأس والمخرجات)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Epochs</span>
              <input
                type="number"
                min={1}
                max={20}
                value={epochs}
                onChange={(e) => setEpochs(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block">Learning Rate</span>
              <input
                type="number"
                step={0.0005}
                value={learningRate}
                onChange={(e) => setLearningRate(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
            <label className="space-y-1 col-span-2">
              <span className="text-slate-400 block">Gradient Clipping Norm</span>
              <input
                type="number"
                step={0.1}
                value={gradClipNorm}
                onChange={(e) => setGradClipNorm(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
            </label>
          </div>

          <label className="block space-y-1 text-xs">
            <span className="text-slate-400 block">نصوص التدريب العربية (سطر لكل عينة)</span>
            <textarea
              rows={5}
              value={corpusInput}
              onChange={(e) => setCorpusInput(e.target.value)}
              className="w-full p-2.5 bg-[#070b14] border border-slate-700 rounded text-slate-100 leading-relaxed"
            />
          </label>
        </section>

        <section className="lg:col-span-7 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">منحنى الخسارة ومؤشرات الخطوات</h2>
            <span className="text-xs font-mono text-cyan-300" dir="ltr">
              {status?.state ?? 'idle'} · Step {status?.currentStep ?? 0}/{status?.totalSteps ?? 0}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs font-mono" dir="ltr">
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Last Loss</span>
              <span className="text-emerald-300 font-bold text-sm">{status?.lastLoss ?? '—'}</span>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Val Loss</span>
              <span className="text-cyan-300 font-bold text-sm">{status?.lastValLoss ?? '—'}</span>
            </div>
            <div className="p-2.5 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Grad Norm</span>
              <span className="text-amber-300 font-bold text-sm">{status?.lastGradNorm ?? '—'}</span>
            </div>
          </div>

          <div className="bg-[#060912] border border-slate-800 rounded p-3">
            <svg viewBox="0 0 500 140" className="w-full h-36">
              <line x1="0" y1="130" x2="500" y2="130" stroke="#1e293b" strokeWidth="1" />
              <line x1="0" y1="20" x2="500" y2="20" stroke="#1e293b" strokeDasharray="3,3" strokeWidth="1" />
              {history.length > 1 && (
                <polyline fill="none" stroke="#22d3ee" strokeWidth="2.5" points={svgPoints} />
              )}
            </svg>
            {history.length <= 1 && (
              <p className="text-[11px] text-center text-slate-500">
                اضغط "بدء التدريب" لرسم منحنى انخفاض Cross-Entropy Loss الفعلي.
              </p>
            )}
          </div>

          <div className="text-xs space-y-1.5">
            <div className="text-slate-400">نقاط الحفظ المحفوظة (Checkpoints: {checkpoints.length})</div>
            <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[11px]" dir="ltr">
              {checkpoints.slice(0, 6).map((c) => (
                <div key={c.name} className="flex justify-between px-2.5 py-1 bg-[#070b14] border border-slate-800 rounded text-slate-300">
                  <span className="truncate">{c.name}</span>
                  <span className="text-slate-500">{Math.round(c.sizeBytes / 1024)} KB</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Continuous Learning Curation Queue */}
      <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">
          طابور التعلم المستمر والمراجعة البشرية ({curationQueue.length})
        </h2>
        {curationQueue.length === 0 ? (
          <p className="text-xs text-slate-500">
            التقييمات والتصحيحات من صفحة المحادثة المباشرة تظهر هنا للمراجعة البشرية قبل إضافتها لمجموعات التدريب.
          </p>
        ) : (
          <div className="space-y-2">
            {curationQueue.map((item) => (
              <div key={item.id} className="p-3 bg-[#070b14] border border-slate-800 rounded flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1 max-w-2xl">
                  <div className="text-slate-300">سؤال: {item.prompt || '—'}</div>
                  <div className="text-cyan-300">التصحيح: {item.correctedResponse}</div>
                  <div className="text-[10px] font-mono text-slate-500" dir="ltr">
                    {item.reviewStatus} · {item.modelVersion}
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCurate(item.id, 'approve')}
                    className="px-2.5 py-1 bg-emerald-500/20 text-emerald-200 border border-emerald-500/30 rounded"
                  >
                    اعتماد للبيانات
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCurate(item.id, 'reject')}
                    className="px-2.5 py-1 bg-red-500/20 text-red-200 border border-red-500/30 rounded"
                  >
                    رفض
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

export const EvaluationLabPage: React.FC = () => {
  const [reports, setReports] = useState<EvaluationReport[]>([]);
  const [running, setRunning] = useState(false);

  const loadReports = async () => {
    const resp = await fetch('/api/evaluation/reports');
    if (resp.ok) {
      const data = (await resp.json()) as { reports: EvaluationReport[] };
      setReports(data.reports ?? []);
    }
  };

  useEffect(() => {
    void loadReports();
  }, []);

  const handleRun = async () => {
    setRunning(true);
    try {
      const resp = await fetch('/api/evaluation/run', { method: 'POST' });
      if (resp.ok) await loadReports();
    } finally {
      setRunning(false);
    }
  };

  const latest = reports[0] ?? null;

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">مختبر التقييم العربي — Evaluation Lab</h1>
          <p className="text-xs text-slate-400 mt-1">
            اختبار الفصاحة العربية، الفهم، اتباع التعليمات، الاستنتاج الحسابي، استرجاع RAG، ومنع الهلوسة قبل اعتماد أي إصدار.
          </p>
        </div>
        <button
          type="button"
          disabled={running}
          onClick={() => void handleRun()}
          className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded disabled:opacity-40"
        >
          {running ? 'جارٍ تشغيل الاختبار...' : 'تشغيل التقييم الكامل'}
        </button>
      </header>

      {latest ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
            <div className="p-3.5 bg-[#0b101d] border border-slate-800 rounded">
              <div className="text-slate-400">النتيجة الإجمالية</div>
              <div className="text-xl font-mono font-bold text-cyan-300 mt-1">{latest.overallScore}%</div>
            </div>
            <div className="p-3.5 bg-[#0b101d] border border-slate-800 rounded">
              <div className="text-slate-400">متوسط Perplexity</div>
              <div className="text-xl font-mono font-bold text-white mt-1" dir="ltr">{latest.avgPerplexity}</div>
            </div>
            <div className="p-3.5 bg-[#0b101d] border border-slate-800 rounded">
              <div className="text-slate-400">الكمون المتوسط</div>
              <div className="text-xl font-mono font-bold text-emerald-300 mt-1" dir="ltr">{latest.avgLatencyMs}ms</div>
            </div>
            <div className="p-3.5 bg-[#0b101d] border border-slate-800 rounded">
              <div className="text-slate-400">نجاح استرجاع RAG</div>
              <div className="text-xl font-mono font-bold text-white mt-1">{latest.retrievalHitRate}%</div>
            </div>
            <div className="p-3.5 bg-[#0b101d] border border-slate-800 rounded">
              <div className="text-slate-400">أهلية الاعتماد</div>
              <div className={`text-sm font-mono font-bold mt-2 ${latest.recommendedApproval ? 'text-emerald-400' : 'text-amber-400'}`}>
                {latest.recommendedApproval ? 'ELIGIBLE' : 'HOLD (<65%)'}
              </div>
            </div>
          </div>

          <div className="bg-[#0b101d] border border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#070b14] border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2.5 px-4">الفئة</th>
                  <th className="py-2.5 px-4">الاختبار</th>
                  <th className="py-2.5 px-4">مخرجات النموذج</th>
                  <th className="py-2.5 px-4" dir="ltr">Loss / PPL</th>
                  <th className="py-2.5 px-4">النتيجة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {latest.cases.map((c) => (
                  <tr key={c.caseId}>
                    <td className="py-2.5 px-4 font-mono text-cyan-300" dir="ltr">{c.category}</td>
                    <td className="py-2.5 px-4 max-w-xs truncate">{c.prompt}</td>
                    <td className="py-2.5 px-4 max-w-xs truncate text-slate-300">{c.generatedSample}</td>
                    <td className="py-2.5 px-4 font-mono" dir="ltr">{c.crossEntropyLoss} / {c.perplexity}</td>
                    <td className="py-2.5 px-4">
                      <span className={c.passed ? 'text-emerald-400 font-mono' : 'text-red-400 font-mono'}>
                        {c.passed ? 'PASS' : 'FAIL'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="p-10 text-center bg-[#0b101d] border border-slate-800 rounded-lg text-xs text-slate-400">
          لم يتم تشغيل أي تقييم بعد. اضغط "تشغيل التقييم الكامل" لاختبار النموذج النشط.
        </div>
      )}
    </div>
  );
};
