import React, { useEffect, useState } from 'react';
import { Award, CheckCircle2, Play, RefreshCw, XCircle } from 'lucide-react';
import { EnhancedSuiteReport, QualityCenterSnapshot } from '../../types/nativeOs';

export const QualityCenterPage: React.FC = () => {
  const [metrics, setMetrics] = useState<QualityCenterSnapshot | null>(null);
  const [suiteReports, setSuiteReports] = useState<EnhancedSuiteReport[]>([]);
  const [runningSuite, setRunningSuite] = useState(false);

  const loadData = async () => {
    try {
      const [mRes, sRes] = await Promise.all([
        fetch('/api/quality/metrics'),
        fetch('/api/evaluation/suite-v2'),
      ]);
      if (mRes.ok) setMetrics((await mRes.json()) as QualityCenterSnapshot);
      if (sRes.ok) {
        const sData = (await sRes.json()) as { reports: EnhancedSuiteReport[] };
        setSuiteReports(sData.reports ?? []);
      }
    } catch {
      // ignore transient errors
    }
  };

  useEffect(() => {
    void loadData();
    const timer = setInterval(() => void loadData(), 6000);
    return () => clearInterval(timer);
  }, []);

  const handleRunSuite15 = async () => {
    setRunningSuite(true);
    try {
      const resp = await fetch('/api/evaluation/suite-v2', { method: 'POST' });
      if (resp.ok) await loadData();
    } finally {
      setRunningSuite(false);
    }
  };

  const fmtPct = (v: number | null | undefined) => (v !== null && v !== undefined ? `${v}%` : '—');
  const latestSuite = suiteReports[0] ?? null;

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-cyan-400" />
            <h1 className="text-lg font-bold text-white">
              مركز جودة الإجابات والمصادر — Quality & Citations Center
            </h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            مؤشرات قياس فعلية لأداء الإجابات، المصادر الموثوقة، الاستشهادات، البحث الخارجي، وتقييم المستخدمين (دون أرقام افتراضية).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          تحديث القياسات
        </button>
      </header>

      {/* 5 Core Quality Metric Groups */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. Response Performance */}
        <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">1. جودة الإجابات (Response Performance)</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs font-mono" dir="ltr">
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Evaluated Replies</span>
              <span className="text-white text-base font-bold tabular-nums">
                {metrics?.responsePerformance.totalResponses ?? 0}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Arabic Clarity Rate</span>
              <span className="text-emerald-300 text-base font-bold tabular-nums">
                {fmtPct(metrics?.responsePerformance.languageClarityRate)}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Completeness Rate</span>
              <span className="text-cyan-300 text-base font-bold tabular-nums">
                {fmtPct(metrics?.responsePerformance.completenessRate)}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Unsupported Rate</span>
              <span className="text-amber-300 text-base font-bold tabular-nums">
                {fmtPct(metrics?.responsePerformance.unsupportedRate)}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Repetition Rate</span>
              <span className="text-slate-200 text-base font-bold tabular-nums">
                {fmtPct(metrics?.responsePerformance.repetitionRate)}
              </span>
            </div>
          </div>
        </section>

        {/* 2. Source Performance */}
        <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">2. أداء المصادر الموثوقة (Source Performance)</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono" dir="ltr">
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Enabled / Total</span>
              <span className="text-cyan-300 text-base font-bold tabular-nums">
                {metrics?.sourcePerformance.enabledSources ?? 0} / {metrics?.sourcePerformance.totalTrustedSources ?? 0}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Verified</span>
              <span className="text-emerald-300 text-base font-bold tabular-nums">
                {metrics?.sourcePerformance.verifiedSources ?? 0}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Unavailable</span>
              <span className="text-red-300 text-base font-bold tabular-nums">
                {metrics?.sourcePerformance.unavailableSources ?? 0}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Stale (&gt;6m)</span>
              <span className="text-amber-300 text-base font-bold tabular-nums">
                {metrics?.sourcePerformance.staleSources ?? 0}
              </span>
            </div>
          </div>
          {metrics && metrics.sourcePerformance.topUsedSources.length > 0 && (
            <div className="text-[11px] text-slate-400">
              أكثر المصادر استخداماً:{' '}
              {metrics.sourcePerformance.topUsedSources.map((s) => `${s.siteName} (${s.uses})`).join(' · ')}
            </div>
          )}
        </section>

        {/* 3. Citation Performance */}
        <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">3. أداء الاستشهادات والتحقق (Citation Performance)</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono" dir="ltr">
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Total Citations</span>
              <span className="text-white text-base font-bold tabular-nums">
                {metrics?.citationPerformance.totalCitations ?? 0}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Valid Links</span>
              <span className="text-emerald-300 text-base font-bold tabular-nums">
                {fmtPct(metrics?.citationPerformance.linkValidityRate)}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Claim Verified</span>
              <span className="text-cyan-300 text-base font-bold tabular-nums">
                {fmtPct(metrics?.citationPerformance.verifiedCitationsRate)}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Failed Checks</span>
              <span className="text-red-300 text-base font-bold tabular-nums">
                {metrics?.citationPerformance.failedVerificationsCount ?? 0}
              </span>
            </div>
          </div>
        </section>

        {/* 4. Search Performance */}
        <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">4. أداء محرك البحث الخارجي (Search Performance)</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono" dir="ltr">
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Total Searches</span>
              <span className="text-white text-base font-bold tabular-nums">
                {metrics?.searchPerformance.totalSearches ?? 0}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Avg Time</span>
              <span className="text-cyan-300 text-base font-bold tabular-nums">
                {metrics?.searchPerformance.avgSearchTimeMs ?? 0}ms
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Accepted Hits</span>
              <span className="text-emerald-300 text-base font-bold tabular-nums">
                {metrics?.searchPerformance.acceptedResults ?? 0}
              </span>
            </div>
            <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
              <span className="text-slate-500 block">Conn Failures</span>
              <span className="text-amber-300 text-base font-bold tabular-nums">
                {metrics?.searchPerformance.connectionFailures ?? 0}
              </span>
            </div>
          </div>
          <div className="text-[11px] text-slate-400">
            حالة البحث الأخيرة: <span className="font-mono text-slate-200">{metrics?.searchPerformance.lastStatus ?? 'idle'}</span>
            {' · '}Google Search API Grounding: {metrics?.searchPerformance.apiKeySearchConfigured ? 'معدّ' : 'غير معدّ (يعتمد على جلب المصادر الرسمية + arXiv)'}
          </div>
        </section>
      </div>

      {/* 5. User Feedback */}
      <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
        <h2 className="text-sm font-semibold text-white">5. تقييم المستخدمين والتعلم المستمر (User Feedback)</h2>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono" dir="ltr">
          <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
            <span className="text-slate-500 block">Positive Ratings</span>
            <span className="text-emerald-300 text-base font-bold tabular-nums">
              {metrics?.userFeedback.positiveRatings ?? 0}
            </span>
          </div>
          <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
            <span className="text-slate-500 block">Negative / Corrected</span>
            <span className="text-amber-300 text-base font-bold tabular-nums">
              {metrics?.userFeedback.negativeRatings ?? 0}
            </span>
          </div>
          <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
            <span className="text-slate-500 block">Satisfaction Rate</span>
            <span className="text-cyan-300 text-base font-bold tabular-nums">
              {fmtPct(metrics?.userFeedback.satisfactionRate)}
            </span>
          </div>
          <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
            <span className="text-slate-500 block">Approved Curated</span>
            <span className="text-white text-base font-bold tabular-nums">
              {metrics?.userFeedback.approvedForTrainingCount ?? 0}
            </span>
          </div>
          <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
            <span className="text-slate-500 block">Pending Review</span>
            <span className="text-slate-300 text-base font-bold tabular-nums">
              {metrics?.userFeedback.pendingReviewCount ?? 0}
            </span>
          </div>
        </div>
      </section>

      {/* Practical 15-Scenario Test Suite & Version Comparison */}
      <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">
              اختبارات التحقق العملية الشاملة (15 سيناريو حقيقي) + مقارنة الإصدارات
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              تتحقق من: الأسئلة البسيطة، العلمية، التقنية الحديثة، المصادر الرسمية، المعلومات القديمة/المتعارضة، غياب المصادر، الروابط غير الصالحة، الادعاءات غير المدعومة، انقطاع الإنترنت، RAG، المتابعة، جودة العربية، عرض المراجع، ومنع الاختلاق.
            </p>
          </div>
          <button
            type="button"
            disabled={runningSuite}
            onClick={() => void handleRunSuite15()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5" />
            {runningSuite ? 'جارٍ تنفيذ 15 اختبار...' : 'تشغيل اختبارات الـ 15 سيناريو'}
          </button>
        </div>

        {latestSuite ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono" dir="ltr">
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
                <span className="text-slate-500 block">Pass Rate</span>
                <span className="text-emerald-300 text-lg font-bold tabular-nums">
                  {latestSuite.passedCases}/{latestSuite.totalCases} ({latestSuite.passRate}%)
                </span>
              </div>
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
                <span className="text-slate-500 block">Model Version</span>
                <span className="text-cyan-300 text-sm font-semibold">{latestSuite.modelVersion}</span>
              </div>
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
                <span className="text-slate-500 block">Previous Pass Rate</span>
                <span className="text-slate-200 text-sm font-semibold">
                  {latestSuite.previousPassRate !== null ? `${latestSuite.previousPassRate}%` : 'First run'}
                </span>
              </div>
              <div className="p-3 bg-[#070b14] border border-slate-800 rounded">
                <span className="text-slate-500 block">Delta Comparison</span>
                <span className="text-amber-300 text-sm font-semibold">
                  {latestSuite.deltaPassRate !== null ? `${latestSuite.deltaPassRate >= 0 ? '+' : ''}${latestSuite.deltaPassRate}%` : '—'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
              {latestSuite.cases.map((c) => (
                <div
                  key={c.id}
                  className={`p-3 rounded border space-y-1 ${
                    c.passed
                      ? 'bg-[#070b14] border-slate-800'
                      : 'bg-red-950/30 border-red-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-white">{c.label}</span>
                    {c.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate" dir="ltr">
                    {c.details} ({c.durationMs}ms)
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="p-6 text-center text-xs text-slate-500 bg-[#070b14] border border-slate-800 rounded">
            اضغط "تشغيل اختبارات الـ 15 سيناريو" لتشغيل حزمة التحقق الشاملة وتخزين التقرير للمقارنة.
          </div>
        )}
      </section>
    </div>
  );
};
