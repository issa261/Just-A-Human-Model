import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ExternalLink, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react';
import {
  KnowledgeSearchHit,
  TrustedKnowledgeSource,
  TrustedSourceDomain,
} from '../../types/nativeOs';
import {
  CleanedRecordPayload,
  NeuralTraceRun,
  NexusRecord,
  RecordStatus,
} from '../../types/nexus';
import { IntelligenceChatView } from '../IntelligenceChatView';
import { RecordsView } from '../RecordsView';

interface KnowledgeCenterPageProps {
  records: NexusRecord[];
  loadingRecords: boolean;
  onRefreshRecords: () => void;
  onOpenAddModal: () => void;
  onSeedSampleData: () => Promise<void>;
  onUpdateStatus: (recordId: string, nextStatus: RecordStatus) => Promise<void>;
  onDeleteRecord: (recordId: string) => Promise<void>;
  onSaveFindingAsRecord: (cleaned: CleanedRecordPayload) => Promise<void>;
  onRecordTrace: (trace: NeuralTraceRun) => void;
  onInspectTrace: (traceId: string) => void;
}

interface KnowledgeDocItem {
  docId: string;
  title: string;
  source: string;
  sourceVersion: string;
  sha256?: string;
  chunkCount: number;
  acquiredAtUtc?: string;
  content: string;
}

const DOMAINS_13: TrustedSourceDomain[] = [
  'Artificial Intelligence',
  'Machine Learning',
  'Software Engineering',
  'Cybersecurity',
  'Science',
  'Medicine',
  'Agriculture',
  'Economics',
  'Geography',
  'Education',
  'Government',
  'International Organizations',
  'General Knowledge',
];

export const KnowledgeCenterPage: React.FC<KnowledgeCenterPageProps> = ({
  records,
  loadingRecords,
  onRefreshRecords,
  onOpenAddModal,
  onSeedSampleData,
  onUpdateStatus,
  onDeleteRecord,
  onSaveFindingAsRecord,
  onRecordTrace,
  onInspectTrace,
}) => {
  const [subTab, setSubTab] = useState<'rag' | 'trusted_sources' | 'firestore_records' | 'record_analyst'>('rag');
  const [docs, setDocs] = useState<KnowledgeDocItem[]>([]);
  const [chunkCount, setChunkCount] = useState(0);
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('manual:knowledge');
  const [content, setContent] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [hits, setHits] = useState<KnowledgeSearchHit[]>([]);

  // Trusted Sources State
  const [trustedSources, setTrustedSources] = useState<TrustedKnowledgeSource[]>([]);
  const [domainFilter, setDomainFilter] = useState<string>('all');
  const [sourceSearch, setSourceSearch] = useState('');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [newSrcSiteName, setNewSrcSiteName] = useState('');
  const [newSrcPublisher, setNewSrcPublisher] = useState('');
  const [newSrcUrl, setNewSrcUrl] = useState('');
  const [newSrcDomain, setNewSrcDomain] = useState<TrustedSourceDomain>('Artificial Intelligence');
  const [newSrcTier, setNewSrcTier] = useState<'tier_1_official' | 'tier_2_academic' | 'tier_3_community'>('tier_1_official');

  const loadKnowledge = async () => {
    const resp = await fetch('/api/knowledge/documents');
    if (resp.ok) {
      const data = (await resp.json()) as { documents: KnowledgeDocItem[]; chunkCount: number };
      setDocs(data.documents ?? []);
      setChunkCount(data.chunkCount ?? 0);
    }
  };

  const loadTrustedSources = async () => {
    const resp = await fetch('/api/sources');
    if (resp.ok) {
      const data = (await resp.json()) as { sources: TrustedKnowledgeSource[] };
      setTrustedSources(data.sources ?? []);
    }
  };

  useEffect(() => {
    void loadKnowledge();
    void loadTrustedSources();
  }, []);

  const filteredSources = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    return trustedSources.filter((s) => {
      if (domainFilter !== 'all' && s.domain !== domainFilter) return false;
      if (!q) return true;
      return (
        s.siteName.toLowerCase().includes(q) ||
        s.publisher.toLowerCase().includes(q) ||
        s.url.toLowerCase().includes(q) ||
        s.domain.toLowerCase().includes(q)
      );
    });
  }, [trustedSources, domainFilter, sourceSearch]);

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setSourceError(null);
    const resp = await fetch('/api/sources', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteName: newSrcSiteName,
        publisher: newSrcPublisher,
        url: newSrcUrl,
        domain: newSrcDomain,
        trustTier: newSrcTier,
      }),
    });
    const data = (await resp.json()) as { error?: string };
    if (!resp.ok) {
      setSourceError(data.error || 'تعذر إضافة المصدر.');
      return;
    }
    setNewSrcSiteName('');
    setNewSrcPublisher('');
    setNewSrcUrl('');
    void loadTrustedSources();
  };

  const handleToggleSource = async (src: TrustedKnowledgeSource) => {
    await fetch(`/api/sources/${encodeURIComponent(src.sourceId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !src.enabled }),
    });
    void loadTrustedSources();
  };

  const handleDeleteSource = async (sourceId: string) => {
    await fetch(`/api/sources/${encodeURIComponent(sourceId)}`, { method: 'DELETE' });
    void loadTrustedSources();
  };

  const handleVerifySource = async (sourceId: string) => {
    setVerifyingId(sourceId);
    setSourceError(null);
    try {
      await fetch(`/api/sources/${encodeURIComponent(sourceId)}/verify`, { method: 'POST' });
      await loadTrustedSources();
    } catch {
      setSourceError('تعذر فحص حالة الرابط.');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleIngestDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    const resp = await fetch('/api/knowledge/documents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, source, content }),
    });
    if (resp.ok) {
      setTitle('');
      setContent('');
      void loadKnowledge();
    }
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const resp = await fetch('/api/knowledge/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: searchQuery, topK: 5 }),
    });
    if (resp.ok) {
      const data = (await resp.json()) as { hits: KnowledgeSearchHit[] };
      setHits(data.hits ?? []);
    }
  };

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">مركز المعرفة الدائمة — Knowledge Center & RAG</h1>
          <p className="text-xs text-slate-400 mt-1">
            تخزين معرفي منظم ومفصول عن أوزان النموذج ({docs.length} وثيقة، {chunkCount} مقطع مفهرس)، بالإضافة إلى سجلات Firestore ({records.length}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubTab('rag')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'rag'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            المعرفة الدائمة (Hybrid RAG)
          </button>
          <button
            type="button"
            onClick={() => setSubTab('trusted_sources')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'trusted_sources'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            المصادر الموثوقة ({trustedSources.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('firestore_records')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'firestore_records'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            سجلات intelligence-core ({records.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('record_analyst')}
            className={`px-3 py-1.5 text-xs rounded border ${
              subTab === 'record_analyst'
                ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            محلل سجلات Firestore
          </button>
        </div>
      </header>

      {subTab === 'rag' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-5 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-white">إضافة وثيقة معرفة دائمة</h2>
            <form onSubmit={handleIngestDoc} className="space-y-3 text-xs">
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="عنوان الوثيقة..."
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded text-slate-100"
              />
              <input
                type="text"
                dir="ltr"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="source:label"
                className="w-full px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono text-slate-200"
              />
              <textarea
                rows={4}
                required
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="النص المعرفي الموثق (يُقطع تلقائياً إلى Chunks وتُحسب بصمته SHA-256)..."
                className="w-full p-2.5 bg-[#070b14] border border-slate-700 rounded text-slate-100"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded"
              >
                فهرسة في قاعدة المعرفة
              </button>
            </form>

            <div className="pt-3 border-t border-slate-800 space-y-2">
              <h3 className="text-xs font-semibold text-slate-300">الوثائق المفهرسة ({docs.length})</h3>
              <div className="max-h-60 overflow-y-auto space-y-2">
                {docs.map((d) => (
                  <div key={d.docId} className="p-2.5 bg-[#070b14] border border-slate-800 rounded text-xs">
                    <div className="font-medium text-cyan-300">{d.title}</div>
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5" dir="ltr">
                      {d.source} · {d.chunkCount} chunks · sha:{(d.sha256 ?? '').slice(0, 10) || '—'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="lg:col-span-7 bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
            <h2 className="text-sm font-semibold text-white">اختبار الاسترجاع الهجين (Lexical + Sparse N-Gram Vector)</h2>
            <form onSubmit={handleSearch} className="flex gap-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ابحث في قاعدة المعرفة الدائمة..."
                className="flex-1 px-3 py-2 text-xs bg-[#070b14] border border-slate-700 rounded text-slate-100"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded"
              >
                استرجاع
              </button>
            </form>

            <div className="space-y-2.5">
              {hits.length === 0 ? (
                <p className="text-xs text-slate-500 py-8 text-center">
                  أدخل استعلاماً لاختبار محرك Hybrid RAG وإسناد المصادر.
                </p>
              ) : (
                hits.map((h) => (
                  <div key={h.chunkId} className="p-3 bg-[#070b14] border border-slate-800 rounded text-xs space-y-1">
                    <div className="flex justify-between items-center">
                      <span className="font-semibold text-cyan-300">{h.title}</span>
                      <span className="font-mono text-[11px] text-emerald-300" dir="ltr">
                        total {h.hybridScore} (kw {h.keywordScore} + vec {h.semanticScore})
                      </span>
                    </div>
                    <p className="text-slate-200 leading-relaxed">{h.content}</p>
                    <div className="text-[10px] font-mono text-slate-500" dir="ltr">
                      {h.source} · {h.chunkId}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      {subTab === 'trusted_sources' && (
        <div className="space-y-5">
          {/* Add Trusted Source Bar */}
          <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">مكتبة المصادر الموثوقة (Trusted Knowledge Sources)</h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  مصادر مرجعية مصنفة عبر 13 مجالاً؛ لا تدخل صفحات الويب في أوزان Transformer تلقائياً وتخضع لفحص الرابط والناشر قبل الاستشهاد.
                </p>
              </div>
              <span className="text-xs font-mono text-cyan-300 tabular-nums" dir="ltr">
                {trustedSources.filter((s) => s.enabled).length} enabled / {trustedSources.length} total
              </span>
            </div>

            {sourceError && (
              <div className="p-2.5 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded">
                {sourceError}
              </div>
            )}

            <form onSubmit={handleAddSource} className="grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs">
              <input
                type="text"
                required
                value={newSrcSiteName}
                onChange={(e) => setNewSrcSiteName(e.target.value)}
                placeholder="اسم الموقع (مثال: NIST AI)..."
                className="px-3 py-2 bg-[#070b14] border border-slate-700 rounded text-slate-100"
              />
              <input
                type="text"
                required
                value={newSrcPublisher}
                onChange={(e) => setNewSrcPublisher(e.target.value)}
                placeholder="الناشر / الجهة..."
                className="px-3 py-2 bg-[#070b14] border border-slate-700 rounded text-slate-100"
              />
              <input
                type="url"
                required
                dir="ltr"
                value={newSrcUrl}
                onChange={(e) => setNewSrcUrl(e.target.value)}
                placeholder="https://..."
                className="md:col-span-2 px-3 py-2 bg-[#070b14] border border-slate-700 rounded font-mono text-slate-100"
              />
              <select
                value={newSrcDomain}
                onChange={(e) => setNewSrcDomain(e.target.value as TrustedSourceDomain)}
                dir="ltr"
                className="px-2.5 py-2 bg-[#070b14] border border-slate-700 rounded text-slate-200"
              >
                {DOMAINS_13.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded"
              >
                <Plus className="w-3.5 h-3.5" />
                إضافة مصدر
              </button>
            </form>
          </section>

          {/* Filter & Table */}
          <section className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={domainFilter}
                  onChange={(e) => setDomainFilter(e.target.value)}
                  dir="ltr"
                  className="px-3 py-1.5 bg-[#070b14] border border-slate-700 rounded text-slate-200"
                >
                  <option value="all">All 13 Domains ({trustedSources.length})</option>
                  {DOMAINS_13.map((d) => (
                    <option key={d} value={d}>
                      {d} ({trustedSources.filter((s) => s.domain === d).length})
                    </option>
                  ))}
                </select>
                <select
                  value={newSrcTier}
                  onChange={(e) => setNewSrcTier(e.target.value as typeof newSrcTier)}
                  dir="ltr"
                  className="px-2.5 py-1.5 bg-[#070b14] border border-slate-700 rounded text-slate-300"
                  title="مستوى الموثوقية الافتراضي عند الإضافة"
                >
                  <option value="tier_1_official">Default Add: Tier 1 Official</option>
                  <option value="tier_2_academic">Default Add: Tier 2 Academic</option>
                  <option value="tier_3_community">Default Add: Tier 3 Community</option>
                </select>
              </div>
              <input
                type="text"
                value={sourceSearch}
                onChange={(e) => setSourceSearch(e.target.value)}
                placeholder="بحث باسم المصدر أو الرابط..."
                className="px-3 py-1.5 bg-[#070b14] border border-slate-700 rounded text-slate-100 w-64"
              />
            </div>

            <div className="overflow-x-auto border border-slate-800 rounded bg-[#060912]">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#090d18] border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3">المصدر والناشر</th>
                    <th className="py-2.5 px-3" dir="ltr">Domain / Tier</th>
                    <th className="py-2.5 px-3">حالة التحقق والوصول</th>
                    <th className="py-2.5 px-3">التفعيل</th>
                    <th className="py-2.5 px-3">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredSources.map((src) => (
                    <tr key={src.sourceId} className="hover:bg-slate-800/30">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-white">{src.siteName}</div>
                        <div className="text-[11px] text-slate-400">{src.publisher}</div>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          dir="ltr"
                          className="inline-flex items-center gap-1 text-[10px] font-mono text-cyan-300 hover:underline mt-0.5"
                        >
                          <span>{src.url}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">
                        <div className="text-slate-200">{src.domain}</div>
                        <div className="text-slate-500">{src.trustTier} · {src.language}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">
                        <div
                          className={`inline-flex items-center gap-1 ${
                            src.verificationStatus === 'verified'
                              ? 'text-emerald-400'
                              : src.verificationStatus === 'unreachable'
                                ? 'text-red-400'
                                : 'text-amber-300'
                          }`}
                        >
                          {src.verificationStatus === 'verified' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <ShieldAlert className="w-3.5 h-3.5" />
                          )}
                          <span>{src.verificationStatus} · {src.accessStatus}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {src.lastCheckedAtUtc ? `Checked ${src.lastCheckedAtUtc.slice(0, 10)}` : 'Not checked yet'}
                          {src.indexedDocsCount > 0 ? ` · ${src.indexedDocsCount} hits` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          onClick={() => void handleToggleSource(src)}
                          className={`px-2.5 py-1 text-[11px] rounded border ${
                            src.enabled
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              : 'bg-slate-800 border-slate-700 text-slate-400'
                          }`}
                        >
                          {src.enabled ? 'مفعّل' : 'معطّل'}
                        </button>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={verifyingId === src.sourceId}
                            onClick={() => void handleVerifySource(src.sourceId)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-cyan-200 disabled:opacity-40"
                            title="فحص الوصول الفعلي للرابط"
                          >
                            <RefreshCw className={`w-3 h-3 ${verifyingId === src.sourceId ? 'animate-spin' : ''}`} />
                            فحص
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteSource(src.sourceId)}
                            className="p-1.5 text-slate-400 hover:text-red-400 rounded hover:bg-slate-800"
                            title="حذف المصدر"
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
          </section>
        </div>
      )}

      {subTab === 'firestore_records' && (
        <div className="bg-white text-slate-900 rounded-lg p-4 border border-slate-700">
          <RecordsView
            records={records}
            loading={loadingRecords}
            onRefresh={onRefreshRecords}
            onOpenAddModal={onOpenAddModal}
            onSeedSampleData={onSeedSampleData}
            onUpdateStatus={onUpdateStatus}
            onDeleteRecord={onDeleteRecord}
          />
        </div>
      )}

      {subTab === 'record_analyst' && (
        <div className="bg-white text-slate-900 rounded-lg p-4 border border-slate-700">
          <IntelligenceChatView
            records={records}
            onSaveFindingAsRecord={onSaveFindingAsRecord}
            onRecordTrace={onRecordTrace}
            onInspectTrace={onInspectTrace}
          />
        </div>
      )}
    </div>
  );
};

interface MemoryItem {
  memoryId: string;
  sessionId: string;
  role: string;
  content: string;
  importance: string;
  modelVersion: string;
  createdAtUtc: string;
}

export const MemoryManagerPage: React.FC = () => {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [sessionsCount, setSessionsCount] = useState(0);

  const loadMemories = async () => {
    const resp = await fetch('/api/memory');
    if (resp.ok) {
      const data = (await resp.json()) as { memories: MemoryItem[]; sessionsCount: number };
      setMemories(data.memories ?? []);
      setSessionsCount(data.sessionsCount ?? 0);
    }
  };

  useEffect(() => {
    void loadMemories();
  }, []);

  const handleDelete = async (id: string) => {
    await fetch(`/api/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
    void loadMemories();
  };

  return (
    <div className="space-y-6">
      <header className="bg-[#0b101d] border border-slate-800 rounded-lg p-5 flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-white">الذاكرة طويلة الأمد — Memory Manager</h1>
          <p className="text-xs text-slate-400 mt-1">
            ذاكرة المحادثات والسياق المفصولة تماماً عن أوزان النموذج ({memories.length} سجل ذاكرة · {sessionsCount} جلسة).
          </p>
        </div>
      </header>

      <div className="bg-[#0b101d] border border-slate-800 rounded-lg divide-y divide-slate-800">
        {memories.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            لا توجد سجلات ذاكرة محادثات محفوظة بعد. أرسل رسالة في المحادثة المباشرة لتوليد ذاكرة سياقية.
          </div>
        ) : (
          memories.map((m) => (
            <div key={m.memoryId} className="p-4 flex items-start justify-between gap-4 text-xs">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]" dir="ltr">
                  <span className="text-cyan-300">{m.sessionId}</span>
                  <span className="text-amber-300">{m.importance}</span>
                  <span className="text-slate-500">{m.modelVersion}</span>
                  <span className="text-slate-500">{m.createdAtUtc}</span>
                </div>
                <p className="text-slate-200">{m.content}</p>
              </div>
              <button
                type="button"
                onClick={() => void handleDelete(m.memoryId)}
                className="p-1.5 text-slate-400 hover:text-red-400 rounded hover:bg-slate-800 shrink-0"
                title="حذف من الذاكرة"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
