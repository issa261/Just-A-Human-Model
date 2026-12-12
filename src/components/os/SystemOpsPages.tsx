import React, { useEffect, useState } from 'react';
import {
  CloudStatusReport,
  SamplingControls,
  SystemLogEntry,
} from '../../types/nativeOs';
import { DeploymentGuideView } from '../DeploymentGuideView';
import { PythonCodeView } from '../PythonCodeView';

export const CloudStatusPage: React.FC<{ cloud: CloudStatusReport | null }> = ({ cloud }) => {
  const [subTab, setSubTab] = useState<'status' | 'guide' | 'python'>('status');

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">حالة Google Cloud والتخزين السحابي</h1>
          <p className="text-xs text-slate-400 mt-1">
            توزيع مجلدات التخزين (Model Weights / Datasets / Knowledge / Reports)، حالة Firestore، والملفات الجاهزة للـ GPU وCloud Run.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSubTab('status')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'status'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            الحالة والحصص
          </button>
          <button
            type="button"
            onClick={() => setSubTab('python')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'python'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            أكواد Python وPyTorch
          </button>
          <button
            type="button"
            onClick={() => setSubTab('guide')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'guide'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            دليل النشر السحابي
          </button>
        </div>
      </header>

      {subTab === 'status' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-4 bg-[#0b101d] border border-slate-800 rounded-lg space-y-1">
              <div className="text-slate-400">مشروع السحابة / Firestore</div>
              <div className="font-mono text-cyan-300 font-semibold" dir="ltr">{cloud?.projectId ?? '—'}</div>
              <div className="font-mono text-[11px] text-slate-500" dir="ltr">
                DB: {cloud?.firestoreDatabaseId} · {cloud?.firestoreMode}
              </div>
            </div>
            <div className="p-4 bg-[#0b101d] border border-slate-800 rounded-lg space-y-1">
              <div className="text-slate-400">محول التخزين</div>
              <div className="font-mono text-emerald-300 font-semibold" dir="ltr">{cloud?.storageProvider ?? '—'}</div>
              <div className="text-[11px] text-slate-400">
                GCS Credentials: {cloud?.gcpCredentialsConfigured ? 'Configured' : 'Local GCS-Mirror Disk Active'}
              </div>
            </div>
            <div className="p-4 bg-[#0b101d] border border-slate-800 rounded-lg space-y-1">
              <div className="text-slate-400">مسرّع GPU / TPU</div>
              <div className="font-mono text-amber-300 font-semibold" dir="ltr">
                {cloud?.gpuAvailable ? 'AVAILABLE' : 'NOT ATTACHED (CPU HOST)'}
              </div>
              <div className="text-[11px] text-slate-400">{cloud?.gpuNote}</div>
            </div>
          </div>

          <div className="bg-[#0b101d] border border-slate-800 rounded-lg overflow-x-auto">
            <table className="w-full text-left font-mono text-xs" dir="ltr">
              <thead className="bg-[#070b14] border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2.5 px-4">Storage Bucket / Folder</th>
                  <th className="py-2.5 px-4">Files</th>
                  <th className="py-2.5 px-4">Total Size</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-slate-200">
                {(cloud?.storageBuckets ?? []).map((b) => (
                  <tr key={b.bucket}>
                    <td className="py-2.5 px-4 text-cyan-300">/storage/{b.bucket}</td>
                    <td className="py-2.5 px-4">{b.fileCount}</td>
                    <td className="py-2.5 px-4">{Math.round((b.totalBytes / 1024) * 100) / 100} KB</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'python' && (
        <div className="bg-white text-slate-900 rounded-lg p-4 border border-slate-700">
          <PythonCodeView />
        </div>
      )}

      {subTab === 'guide' && (
        <div className="bg-white text-slate-900 rounded-lg p-4 border border-slate-700">
          <DeploymentGuideView />
        </div>
      )}
    </div>
  );
};

export const SystemLogsPage: React.FC = () => {
  const [logs, setLogs] = useState<SystemLogEntry[]>([]);
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'INFO' | 'WARN' | 'ERROR'>('ALL');

  const loadLogs = async () => {
    const resp = await fetch('/api/system/logs');
    if (resp.ok) {
      const data = (await resp.json()) as { logs: SystemLogEntry[] };
      setLogs(data.logs ?? []);
    }
  };

  useEffect(() => {
    void loadLogs();
    const timer = setInterval(() => void loadLogs(), 4000);
    return () => clearInterval(timer);
  }, []);

  const visible = logs.filter((l) => levelFilter === 'ALL' || l.level === levelFilter);

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">السجلات والتشخيص — System Logs</h1>
          <p className="text-xs text-slate-400 mt-1">
            سجلات تشغيل حية خالية من الأسرار ومرتبطة بـ request_id للتدقيق والتشخيص.
          </p>
        </div>
        <select
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value as typeof levelFilter)}
          className="px-3 py-1.5 text-xs font-mono bg-[#070b14] border border-slate-700 rounded text-slate-200"
        >
          <option value="ALL">ALL</option>
          <option value="INFO">INFO</option>
          <option value="WARN">WARN</option>
          <option value="ERROR">ERROR</option>
        </select>
      </header>

      <div className="bg-[#0b101d] border border-slate-800 rounded-lg overflow-x-auto">
        <table className="w-full text-left font-mono text-[11px]" dir="ltr">
          <thead className="bg-[#070b14] border-b border-slate-800 text-slate-400">
            <tr>
              <th className="py-2.5 px-3">timestampUtc</th>
              <th className="py-2.5 px-3">level</th>
              <th className="py-2.5 px-3">component</th>
              <th className="py-2.5 px-3">requestId</th>
              <th className="py-2.5 px-3">message</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70 text-slate-300">
            {visible.map((l) => (
              <tr key={l.id}>
                <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{l.timestampUtc}</td>
                <td className={`py-2 px-3 font-semibold ${l.level === 'ERROR' ? 'text-red-400' : l.level === 'WARN' ? 'text-amber-300' : 'text-emerald-400'}`}>
                  {l.level}
                </td>
                <td className="py-2 px-3 text-cyan-300">{l.component}</td>
                <td className="py-2 px-3 text-slate-400">{l.requestId ?? '—'}</td>
                <td className="py-2 px-3">{l.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const SecurityCenterPage: React.FC = () => {
  const [sec, setSec] = useState<{
    roles: string[];
    firestoreRulesEnforced: boolean;
    ssrfProtectionEnabled: boolean;
    operatorInjectionGuardEnabled: boolean;
    secretsExposedInClient: boolean;
    untrustedWebExecutionBlocked: boolean;
    rateLimitActive: boolean;
    auditLogEntries: number;
  } | null>(null);

  useEffect(() => {
    fetch('/api/security/status')
      .then((r) => r.json())
      .then((d) => setSec(d as typeof sec))
      .catch(() => undefined);
  }, []);

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5">
        <h1 className="text-lg font-bold text-white">مركز الأمان والصلاحيات — Security Center</h1>
        <p className="text-xs text-slate-400 mt-1">
          سياسات العزل، منع SSRF، حماية قواعد Firestore، الصلاحيات الخمس، ومنع كشف أي مفاتيح سرية في الواجهة.
        </p>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">مصفوفة الحماية النشطة</h2>
          <div className="space-y-2 text-xs font-mono" dir="ltr">
            {[
              ['Firestore Security Rules', sec?.firestoreRulesEnforced],
              ['SSRF Private-IP Guard', sec?.ssrfProtectionEnabled],
              ['NoSQL $ Operator Sanitizer', sec?.operatorInjectionGuardEnabled],
              ['Untrusted Web Execution Block', sec?.untrustedWebExecutionBlocked],
              ['Outbound Rate Limiting', sec?.rateLimitActive],
              ['Zero Client-Exposed Secrets', sec ? !sec.secretsExposedInClient : undefined],
            ].map(([name, ok]) => (
              <div key={String(name)} className="flex justify-between p-2.5 bg-[#070b14] border border-slate-800 rounded">
                <span className="text-slate-300">{name}</span>
                <span className={ok ? 'text-emerald-400' : 'text-amber-400'}>
                  {ok ? 'ENFORCED' : 'CHECKING'}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">الأدوار المعتمدة (RBAC)</h2>
          <div className="space-y-2 text-xs">
            {(sec?.roles ?? ['Administrator', 'Developer', 'Researcher', 'Data Manager', 'Viewer']).map((role) => (
              <div key={role} className="p-2.5 bg-[#070b14] border border-slate-800 rounded flex justify-between">
                <span className="font-mono text-cyan-300" dir="ltr">{role}</span>
                <span className="text-slate-400">مُعرّف في النظام</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

interface SettingsTokenizerPageProps {
  defaultSampling: SamplingControls;
  onSaveDefaultSampling: (next: SamplingControls) => void;
  onModelUpdated: () => Promise<void>;
}

export const SettingsTokenizerPage: React.FC<SettingsTokenizerPageProps> = ({
  defaultSampling,
  onSaveDefaultSampling,
  onModelUpdated,
}) => {
  const [tokInfo, setTokInfo] = useState<{
    vocabSize: number;
    vocabHash: string;
    mergesCount: number;
    sampleVocab: string[];
  } | null>(null);
  const [testInput, setTestInput] = useState('مرحباً بك في JUST A HUMAN MODEL — الذكاء الاصطناعي العربي الأصيل 2026!');
  const [testResult, setTestResult] = useState<{
    ids: number[];
    decoded: string;
    tokens: Array<{ id: number; token: string }>;
    efficiency: { wordCount: number; tokenCount: number; tokensPerWord: number; unknownRate: number };
  } | null>(null);
  const [trainCorpus, setTrainCorpus] = useState(
    'التعاون العلمي العربي وبناء النماذج اللغوية الأصيلة.\nالاستخبارات البيانية والتوثيق الدقيق للمصادر والسجلات.',
  );
  const [targetVocabSize, setTargetVocabSize] = useState(1200);
  const [sampling, setSampling] = useState<SamplingControls>(defaultSampling);
  const [notice, setNotice] = useState<string | null>(null);

  const loadTok = async () => {
    const resp = await fetch('/api/tokenizer');
    if (resp.ok) setTokInfo((await resp.json()) as typeof tokInfo);
  };

  useEffect(() => {
    void loadTok();
  }, []);

  const handleTest = async () => {
    const resp = await fetch('/api/tokenizer/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: testInput }),
    });
    if (resp.ok) setTestResult((await resp.json()) as typeof testResult);
  };

  const handleTrainVocab = async () => {
    setNotice(null);
    const resp = await fetch('/api/tokenizer/train', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        corpusTexts: trainCorpus.split('\n').filter((l) => l.trim().length > 0),
        targetVocabSize,
      }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { vocabSize: number; vocabHash: string };
      setNotice(`تم تدريب Tokenizer العربي: ${data.vocabSize} رمز (Hash: ${data.vocabHash}).`);
      await loadTok();
      await onModelUpdated();
    }
  };

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5">
        <h1 className="text-lg font-bold text-white">الإعدادات والـ Tokenizer العربي (Arabic BPE)</h1>
        <p className="text-xs text-slate-400 mt-1">
          فحص تجزئة الرموز العربية، تدريب مفردات BPE مع قفل التوافق مع النموذج، وضبط إعدادات التوليد الافتراضية.
        </p>
      </header>

      {notice && <div className="p-3 text-xs bg-emerald-950/50 border border-emerald-800 text-emerald-200 rounded">{notice}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between text-xs">
            <h2 className="text-sm font-semibold text-white">مختبر Arabic BPE Tokenizer</h2>
            <span className="font-mono text-cyan-300" dir="ltr">
              Vocab {tokInfo?.vocabSize ?? '—'} · Merges {tokInfo?.mergesCount ?? '—'} · {tokInfo?.vocabHash ?? ''}
            </span>
          </div>

          <textarea
            rows={2}
            value={testInput}
            onChange={(e) => setTestInput(e.target.value)}
            className="w-full p-2.5 text-xs bg-[#070b14] border border-slate-700 rounded text-slate-100"
          />
          <button
            type="button"
            onClick={() => void handleTest()}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded"
          >
            اختبار الترميز وفك التشفير
          </button>

          {testResult && (
            <div className="space-y-2.5 text-xs bg-[#070b14] border border-slate-800 rounded p-3">
              <div className="font-mono text-emerald-300" dir="ltr">
                Words: {testResult.efficiency.wordCount} · Tokens: {testResult.efficiency.tokenCount} · Tokens/Word: {testResult.efficiency.tokensPerWord} · UNK: {testResult.efficiency.unknownRate}%
              </div>
              <div className="flex flex-wrap gap-1.5">
                {testResult.tokens.map((t, i) => (
                  <span key={i} className="px-2 py-0.5 bg-[#0b101d] border border-slate-700 rounded font-mono text-[11px]" dir="ltr">
                    {t.token} <span className="text-slate-500">#{t.id}</span>
                  </span>
                ))}
              </div>
              <div className="text-slate-300 pt-1 border-t border-slate-800">
                فك التشفير العكسي: {testResult.decoded}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-800 space-y-2 text-xs">
            <h3 className="font-semibold text-slate-200">توسيع/تدريب مفردات BPE</h3>
            <textarea
              rows={3}
              value={trainCorpus}
              onChange={(e) => setTrainCorpus(e.target.value)}
              className="w-full p-2.5 bg-[#070b14] border border-slate-700 rounded text-slate-100"
            />
            <div className="flex items-center gap-3">
              <input
                type="number"
                min={400}
                max={8000}
                value={targetVocabSize}
                onChange={(e) => setTargetVocabSize(Number(e.target.value))}
                className="w-28 px-2.5 py-1.5 bg-[#070b14] border border-slate-700 rounded font-mono"
              />
              <button
                type="button"
                onClick={() => void handleTrainVocab()}
                className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-100"
              >
                تدريب BPE وحفظ النسخة
              </button>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3 text-xs">
          <h2 className="text-sm font-semibold text-white">إعدادات التوليد الافتراضية</h2>
          <label className="block space-y-1">
            <span className="text-slate-400 font-mono" dir="ltr">maxNewTokens ({sampling.maxNewTokens})</span>
            <input
              type="range"
              min={8}
              max={64}
              value={sampling.maxNewTokens}
              onChange={(e) => setSampling((s) => ({ ...s, maxNewTokens: Number(e.target.value) }))}
              className="w-full accent-cyan-500"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-slate-400 font-mono" dir="ltr">temperature ({sampling.temperature})</span>
            <input
              type="range"
              min={0.1}
              max={1.5}
              step={0.05}
              value={sampling.temperature}
              onChange={(e) => setSampling((s) => ({ ...s, temperature: Number(e.target.value) }))}
              className="w-full accent-cyan-500"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-slate-400 font-mono" dir="ltr">topK ({sampling.topK})</span>
            <input
              type="range"
              min={1}
              max={64}
              value={sampling.topK}
              onChange={(e) => setSampling((s) => ({ ...s, topK: Number(e.target.value) }))}
              className="w-full accent-cyan-500"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-slate-400 font-mono" dir="ltr">topP ({sampling.topP})</span>
            <input
              type="range"
              min={0.1}
              max={1}
              step={0.05}
              value={sampling.topP}
              onChange={(e) => setSampling((s) => ({ ...s, topP: Number(e.target.value) }))}
              className="w-full accent-cyan-500"
            />
          </label>
          <button
            type="button"
            onClick={() => {
              onSaveDefaultSampling(sampling);
              setNotice('تم حفظ إعدادات التوليد الافتراضية.');
            }}
            className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold rounded"
          >
            حفظ الإعدادات
          </button>
        </section>
      </div>
    </div>
  );
};
