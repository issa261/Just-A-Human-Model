import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Globe,
  Paperclip,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import {
  ActiveModelSummary,
  AnswerValidationReport,
  ChatSessionMessage,
  ChatSessionRecord,
  CitationRecord,
  CognitiveExecutionPlan,
  KnowledgeSearchHit,
  QuestionAnalysis,
  SamplingControls,
  SourceOriginBreakdown,
} from '../../types/nativeOs';
import { ArabicMarkdownRenderer } from './ArabicMarkdownRenderer';

interface DirectChatPageProps {
  activeModel: ActiveModelSummary | null;
  defaultSampling: SamplingControls;
  onInspectBrainRequest: (requestId: string) => void;
}

export const DirectChatPage: React.FC<DirectChatPageProps> = ({
  activeModel,
  defaultSampling,
  onInspectBrainRequest,
}) => {
  const [sessions, setSessions] = useState<ChatSessionRecord[]>([]);
  const [sessionId, setSessionId] = useState<string>(() => `sess_${Date.now()}`);
  const [messages, setMessages] = useState<ChatSessionMessage[]>([]);
  const [input, setInput] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<Array<{ name: string; content: string }>>([]);
  const [useKnowledge, setUseKnowledge] = useState(true);
  const [useWebResearch, setUseWebResearch] = useState(true);
  const [sampling, setSampling] = useState<SamplingControls>(defaultSampling);
  const [showSampling, setShowSampling] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [streamTokens, setStreamTokens] = useState('');
  const [lastPlan, setLastPlan] = useState<CognitiveExecutionPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [correctingMsgId, setCorrectingMsgId] = useState<string | null>(null);
  const [correctionText, setCorrectionText] = useState('');
  const [expandedCitations, setExpandedCitations] = useState<Record<string, boolean>>({});

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadSessions = async () => {
    try {
      const resp = await fetch('/api/chat');
      if (resp.ok) {
        const data = (await resp.json()) as { sessions: ChatSessionRecord[] };
        setSessions(data.sessions ?? []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadSessions();
  }, []);

  const selectSession = async (sid: string) => {
    setSessionId(sid);
    try {
      const resp = await fetch(`/api/chat/${encodeURIComponent(sid)}`);
      if (resp.ok) {
        const data = (await resp.json()) as { session: ChatSessionRecord };
        setMessages(data.session.messages ?? []);
      }
    } catch {
      // ignore
    }
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setAttachedFiles((prev) => [...prev.slice(-2), { name: file.name, content: text.slice(0, 2500) }]);
    } catch {
      setError('تعذر قراءة الملف المرفق كنص.');
    } finally {
      e.target.value = '';
    }
  };

  const sendMessage = async (overridePrompt?: string) => {
    const rawPrompt = (overridePrompt ?? input).trim();
    if (!rawPrompt || streaming) return;

    const filesPayload = [...attachedFiles];
    setError(null);
    if (!overridePrompt) setInput('');
    setAttachedFiles([]);

    const optimisticUser: ChatSessionMessage = {
      messageId: `u_${Date.now()}`,
      role: 'user',
      content: rawPrompt,
      modelVersion: activeModel?.version ?? 'native',
      timestampUtc: new Date().toISOString(),
      attachedFileNames: filesPayload.map((f) => f.name),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    setStreaming(true);
    setStreamTokens('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          message: rawPrompt,
          attachedFiles: filesPayload,
          stream: true,
          sampling,
          useKnowledge,
          useWebResearch,
        }),
        signal: controller.signal,
      });

      if (!resp.ok || !resp.body) {
        const errBody = await resp.text();
        throw new Error(errBody || `HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      interface DirectChatFinalPayload {
        requestId: string;
        responseText: string;
        modelVersion: string;
        tokenCount: number;
        latencyMs: number;
        attributions: KnowledgeSearchHit[];
        citations?: CitationRecord[];
        sourceBreakdown?: SourceOriginBreakdown;
        questionAnalysis?: QuestionAnalysis;
        validationReport?: AnswerValidationReport;
        plan: CognitiveExecutionPlan;
      }

      let finalPayload: DirectChatFinalPayload | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const eventMatch = frame.match(/^event:\s*(.+)$/m);
          const dataMatch = frame.match(/^data:\s*(.+)$/m);
          if (!dataMatch) continue;
          const eventType = eventMatch?.[1]?.trim() ?? 'message';
          const parsed = JSON.parse(dataMatch[1]) as Record<string, unknown>;

          if (eventType === 'token' && typeof parsed.token === 'string') {
            setStreamTokens((prev) => prev + parsed.token);
          } else if (eventType === 'complete') {
            finalPayload = parsed as unknown as DirectChatFinalPayload;
          } else if (eventType === 'error') {
            throw new Error(String(parsed.error ?? 'Native generation failed'));
          }
        }
      }

      if (finalPayload) {
        setLastPlan(finalPayload.plan);
        const msgId = `a_${Date.now()}`;
        const assistantMsg: ChatSessionMessage = {
          messageId: msgId,
          role: 'assistant',
          content: finalPayload.responseText,
          modelVersion: finalPayload.modelVersion,
          timestampUtc: new Date().toISOString(),
          latencyMs: finalPayload.latencyMs,
          tokenCount: finalPayload.tokenCount,
          attributions: finalPayload.attributions,
          citations: finalPayload.citations,
          sourceBreakdown: finalPayload.sourceBreakdown,
          questionAnalysis: finalPayload.questionAnalysis,
          validationReport: finalPayload.validationReport,
          requestId: finalPayload.requestId,
        };
        setMessages((prev) => [...prev, assistantMsg]);
        void loadSessions();
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        setError(err instanceof Error ? err.message : 'فشل الاتصال بالنموذج الأصلي.');
      }
    } finally {
      setStreaming(false);
      setStreamTokens('');
      abortRef.current = null;
    }
  };

  const handleStop = async () => {
    abortRef.current?.abort();
    await fetch(`/api/chat/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' }).catch(() => undefined);
    setStreaming(false);
  };

  const handleFeedback = async (
    msg: ChatSessionMessage,
    rating: 'positive' | 'negative',
    correction?: string,
  ) => {
    const prevUser = [...messages].reverse().find((m) => m.role === 'user');
    await fetch(`/api/chat/${encodeURIComponent(sessionId)}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messageId: msg.messageId,
        rating,
        correction,
        prompt: prevUser?.content ?? '',
        originalResponse: msg.content,
      }),
    });
    setMessages((prev) =>
      prev.map((m) =>
        m.messageId === msg.messageId ? { ...m, rating, correction: correction ?? m.correction } : m,
      ),
    );
    setCorrectingMsgId(null);
    setCorrectionText('');
  };

  const lastUserPrompt = [...messages].reverse().find((m) => m.role === 'user')?.content;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 h-full">
      {/* Sessions Sidebar */}
      <aside className="xl:col-span-3 bg-[#0b101d] border border-slate-800 rounded-lg p-4 flex flex-col gap-3 max-h-[82vh]">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">جلسات المحادثة</h2>
          <button
            type="button"
            onClick={() => {
              setSessionId(`sess_${Date.now()}`);
              setMessages([]);
              setLastPlan(null);
            }}
            className="px-2.5 py-1 text-xs bg-cyan-500/20 text-cyan-200 border border-cyan-500/30 rounded hover:bg-cyan-500/30"
          >
            جلسة جديدة
          </button>
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5">
          {sessions.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">لا توجد جلسات محفوظة بعد.</p>
          ) : (
            sessions.map((s) => (
              <button
                key={s.sessionId}
                type="button"
                onClick={() => void selectSession(s.sessionId)}
                className={`w-full text-right p-2.5 rounded border text-xs transition-colors ${
                  sessionId === s.sessionId
                    ? 'bg-cyan-500/10 border-cyan-500/40 text-white'
                    : 'bg-[#080c17] border-slate-800/80 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="font-medium truncate">{s.title}</div>
                <div className="flex items-center justify-between text-[10px] text-slate-500 mt-1 font-mono" dir="ltr">
                  <span>{s.modelVersion}</span>
                  <span>{s.messages.length} msgs</span>
                </div>
              </button>
            ))
          )}
        </div>

        {lastPlan && (
          <div className="pt-3 border-t border-slate-800 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">خطة الإدراك الأخيرة</span>
              <button
                type="button"
                onClick={() => onInspectBrainRequest(lastPlan.requestId)}
                className="text-cyan-400 hover:underline font-mono text-[10px]"
                dir="ltr"
              >
                فحص في الدماغ ←
              </button>
            </div>
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {lastPlan.orchestrationSteps.map((st, idx) => (
                <div key={idx} className="text-[11px] bg-[#070b14] border border-slate-800/70 rounded p-2">
                  <div className="flex justify-between font-mono text-[10px] text-cyan-300" dir="ltr">
                    <span>{st.component}</span>
                    <span>{st.durationMs}ms</span>
                  </div>
                  <div className="text-slate-300 mt-0.5">{st.action}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* Direct Native Chat Main Column */}
      <section className="xl:col-span-9 bg-[#0b101d] border border-slate-800 rounded-lg flex flex-col min-h-[78vh] max-h-[82vh]">
        {/* Header Bar */}
        <header className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-semibold text-white">
              المحادثة المباشرة مع النموذج الأصلي (JUST A HUMAN MODEL)
            </h1>
            <p className="text-xs text-slate-400">
              <span className="font-mono text-cyan-300" dir="ltr">{activeModel?.version ?? 'native'}</span>
              {' · '}توليد ذاتي عبر Transformer + قاعدة المعرفة الدائمة + البحث في المصادر الموثوقة
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useKnowledge}
                onChange={(e) => setUseKnowledge(e.target.checked)}
                className="accent-cyan-500"
              />
              المعرفة الدائمة (RAG)
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useWebResearch}
                onChange={(e) => setUseWebResearch(e.target.checked)}
                className="accent-cyan-500"
              />
              <Globe className="w-3.5 h-3.5 text-cyan-400" />
              البحث الخارجي الموثوق
            </label>
            <button
              type="button"
              onClick={() => setShowSampling((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              البارامترات
            </button>
          </div>
        </header>

        {/* Sampling Controls Drawer */}
        {showSampling && (
          <div className="px-5 py-3 bg-[#070b14] border-b border-slate-800 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400 block font-mono" dir="ltr">maxNewTokens: {sampling.maxNewTokens}</span>
              <input
                type="range"
                min={8}
                max={64}
                value={sampling.maxNewTokens}
                onChange={(e) => setSampling((s) => ({ ...s, maxNewTokens: Number(e.target.value) }))}
                className="w-full accent-cyan-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block font-mono" dir="ltr">temperature: {sampling.temperature}</span>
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
            <label className="space-y-1">
              <span className="text-slate-400 block font-mono" dir="ltr">topK: {sampling.topK}</span>
              <input
                type="range"
                min={1}
                max={64}
                value={sampling.topK}
                onChange={(e) => setSampling((s) => ({ ...s, topK: Number(e.target.value) }))}
                className="w-full accent-cyan-500"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400 block font-mono" dir="ltr">topP: {sampling.topP}</span>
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
            <label className="space-y-1">
              <span className="text-slate-400 block font-mono" dir="ltr">repPenalty: {sampling.repetitionPenalty}</span>
              <input
                type="range"
                min={1}
                max={1.8}
                step={0.05}
                value={sampling.repetitionPenalty}
                onChange={(e) => setSampling((s) => ({ ...s, repetitionPenalty: Number(e.target.value) }))}
                className="w-full accent-cyan-500"
              />
            </label>
          </div>
        )}

        {/* Messages Thread */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.length === 0 && !streaming && (
            <div className="py-12 text-center space-y-3 max-w-lg mx-auto">
              <p className="text-sm text-slate-300 font-medium">
                النموذج الأصلي جاهز للاستقبال وتوليد الرموز عبر 12 طبقة Transformer
              </p>
              <p className="text-xs text-slate-500">
                كل رسالة تمر فعلياً عبر Tokenizer العربي، Embedding، طبقات Attention + SwiGLU مع KV Cache، وقاعدة المعرفة الدائمة، وتُبث لحظياً إلى واجهة الدماغ العصبي.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-2">
                {[
                  'ما هي مواصفات معمارية JUST A HUMAN MODEL الحالية؟',
                  'اشرح الفرق بين قاعدة المعرفة الدائمة والذاكرة طويلة الأمد',
                  'لخص حالة قاعدة البيانات intelligence-core',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => void sendMessage(sample)}
                    className="px-3 py-1.5 text-xs bg-[#070b14] border border-slate-800 hover:border-cyan-500/40 rounded text-slate-300"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.messageId}
              className={`rounded-lg p-4 border ${
                msg.role === 'user'
                  ? 'bg-[#0f172a] border-slate-700/80 mr-8'
                  : 'bg-[#070b14] border-slate-800 ml-8'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[11px] text-slate-400">
                <span className="font-semibold text-cyan-300">
                  {msg.role === 'user' ? 'المشغّل' : 'JUST A HUMAN MODEL'}
                </span>
                <div className="flex items-center gap-2 font-mono tabular-nums" dir="ltr">
                  <span>{msg.modelVersion}</span>
                  {msg.tokenCount !== undefined && <span>· {msg.tokenCount} tok</span>}
                  {msg.latencyMs !== undefined && <span>· {msg.latencyMs}ms</span>}
                  {msg.requestId && (
                    <button
                      type="button"
                      onClick={() => onInspectBrainRequest(msg.requestId!)}
                      className="text-cyan-400 hover:underline"
                    >
                      [{msg.requestId.slice(0, 14)}]
                    </button>
                  )}
                </div>
              </div>

              {msg.attachedFileNames && msg.attachedFileNames.length > 0 && (
                <div className="mb-2 text-[11px] text-slate-400 font-mono" dir="ltr">
                  Attached: {msg.attachedFileNames.join(' · ')}
                </div>
              )}

              {msg.role === 'assistant' ? (
                <ArabicMarkdownRenderer content={msg.content} />
              ) : (
                <div className="text-sm text-slate-100 whitespace-pre-wrap leading-relaxed">
                  {msg.content}
                </div>
              )}

              {/* Source Origin Distinction (A/B/C/D) & Pre-output Validation Line */}
              {msg.role === 'assistant' && (msg.sourceBreakdown || msg.validationReport) && (
                <div className="mt-3 pt-2 border-t border-slate-800/70 text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2">
                  {msg.sourceBreakdown && (
                    <div>
                      مصادر الإجابة:{' '}
                      <span className="text-slate-200">
                        A أوزان النموذج الداخلي · B قاعدة المعرفة ({msg.sourceBreakdown.B_knowledge_base_count}) · C ملفات المستخدم ({msg.sourceBreakdown.C_user_files_count}) · D بحث الإنترنت ({msg.sourceBreakdown.D_web_research_count})
                      </span>
                    </div>
                  )}
                  {msg.validationReport && (
                    <span className={msg.validationReport.passed ? 'text-emerald-400' : 'text-amber-300'}>
                      {msg.validationReport.passed
                        ? 'فحص الجودة والاستشهاد: مجتاز'
                        : `تنبيه جودة: ${msg.validationReport.issues[0] ?? 'مراجعة مطلوبة'}`}
                    </span>
                  )}
                </div>
              )}

              {/* Expandable Citations & References Section */}
              {msg.role === 'assistant' && ((msg.citations && msg.citations.length > 0) || (msg.attributions && msg.attributions.length > 0)) && (
                <div className="mt-2.5 pt-2 border-t border-slate-800/60">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedCitations((prev) => ({ ...prev, [msg.messageId]: !prev[msg.messageId] }))
                    }
                    className="inline-flex items-center gap-1.5 text-xs text-cyan-300 hover:text-cyan-200"
                  >
                    {expandedCitations[msg.messageId] ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                    <span>
                      المصادر والمراجع ({msg.citations?.length ?? msg.attributions?.length ?? 0})
                    </span>
                  </button>

                  {expandedCitations[msg.messageId] && (
                    <div className="mt-2 space-y-2">
                      {(msg.citations ?? []).map((cit) => (
                        <div
                          key={cit.citationId}
                          className="text-xs bg-[#0b101d] border border-slate-800 rounded p-2.5 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-100">{cit.title}</span>
                            <span className={`text-[11px] ${cit.verified ? 'text-emerald-400' : 'text-amber-300'}`}>
                              {cit.sourceOrigin === 'D_web_research' ? 'مصدر D (ويب)' : cit.sourceOrigin === 'C_user_files' ? 'مصدر C (ملف)' : 'مصدر B (معرفة)'}
                              {' · '}
                              {cit.validationNote}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            الناشر: {cit.publisher}
                            {cit.publishedOrUpdatedAt ? ` · التاريخ: ${cit.publishedOrUpdatedAt.slice(0, 10)}` : ''}
                            {cit.isStale ? ' · تنبيه: مرجع أقدم من 18 شهراً' : ''}
                          </div>
                          <p className="text-[11px] text-slate-300 leading-relaxed">
                            المعلومة المدعومة: {cit.supportedClaim}
                          </p>
                          {cit.url && (
                            <a
                              href={cit.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              dir="ltr"
                              className="inline-flex items-center gap-1 text-[11px] font-mono text-cyan-300 hover:underline break-all"
                            >
                              <span>{cit.url}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          )}
                        </div>
                      ))}

                      {(!msg.citations || msg.citations.length === 0) &&
                        (msg.attributions ?? []).map((att) => (
                          <div key={att.chunkId} className="text-[11px] bg-[#0b101d] border border-slate-800 rounded p-2">
                            <div className="flex justify-between text-cyan-300 font-medium">
                              <span className="truncate">{att.title}</span>
                              <span className="font-mono text-[10px]" dir="ltr">score {att.hybridScore}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 font-mono truncate" dir="ltr">
                              {att.source}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {msg.role === 'assistant' && (
                <div className="mt-3 pt-2 border-t border-slate-800/60 flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(msg.content);
                      setCopiedId(msg.messageId);
                      setTimeout(() => setCopiedId(null), 1500);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-slate-400 hover:text-white rounded hover:bg-slate-800"
                  >
                    {copiedId === msg.messageId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    نسخ
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleFeedback(msg, 'positive')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 ${
                      msg.rating === 'positive' ? 'text-emerald-400' : 'text-slate-400'
                    }`}
                  >
                    <ThumbsUp className="w-3.5 h-3.5" />
                    مقبول
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCorrectingMsgId(msg.messageId);
                      setCorrectionText(msg.content);
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-slate-800 ${
                      msg.rating === 'negative' ? 'text-amber-400' : 'text-slate-400'
                    }`}
                  >
                    <ThumbsDown className="w-3.5 h-3.5" />
                    تصحيح للتعلم المستمر
                  </button>
                </div>
              )}

              {correctingMsgId === msg.messageId && (
                <div className="mt-2 space-y-2 p-2.5 bg-[#0b101d] border border-amber-500/30 rounded">
                  <textarea
                    rows={2}
                    value={correctionText}
                    onChange={(e) => setCorrectionText(e.target.value)}
                    placeholder="اكتب الإجابة النموذجية الصحيحة لإضافتها لقائمة مراجعة التدريب..."
                    className="w-full p-2 text-xs bg-[#060912] border border-slate-700 rounded text-slate-100"
                  />
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setCorrectingMsgId(null)}
                      className="px-2.5 py-1 text-xs text-slate-400"
                    >
                      إلغاء
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleFeedback(msg, 'negative', correctionText)}
                      className="px-3 py-1 text-xs bg-amber-500 text-slate-950 font-medium rounded"
                    >
                      إرسال لطابور التدريب المستمر
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}

          {streaming && (
            <div className="rounded-lg p-4 border border-cyan-500/40 bg-[#070b14] ml-8">
              <div className="text-[11px] font-mono text-cyan-300 mb-1" dir="ltr">
                Streaming autoregressive tokens...
              </div>
              <div className="text-sm text-slate-200 whitespace-pre-wrap">
                {streamTokens || '...'}
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 text-xs bg-red-950/50 border border-red-800 text-red-200 rounded">
              {error}
            </div>
          )}
        </div>

        {/* Input Composer */}
        <div className="p-4 border-t border-slate-800 bg-[#070b14] space-y-2">
          {attachedFiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {attachedFiles.map((f, idx) => (
                <div key={`${f.name}-${idx}`} className="flex items-center gap-2 text-xs bg-slate-800/70 px-3 py-1.5 rounded border border-slate-700">
                  <span>مرفق: {f.name} ({f.content.length} حرف)</span>
                  <button
                    type="button"
                    onClick={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-red-400 hover:text-red-300"
                  >
                    إزالة
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.json,.csv"
              className="hidden"
              onChange={handleAttachFile}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="إرفاق ملف نصي للسياق"
              className="p-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-300"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder="اكتب رسالتك إلى JUST A HUMAN MODEL..."
              className="flex-1 p-2.5 text-sm bg-[#0b101d] border border-slate-700 rounded text-slate-100 focus:outline-none focus:border-cyan-500 resize-none"
            />

            {lastUserPrompt && !streaming && (
              <button
                type="button"
                onClick={() => void sendMessage(lastUserPrompt)}
                title="إعادة التوليد"
                className="p-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-300"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}

            {streaming ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-red-600 hover:bg-red-500 text-white rounded"
              >
                <Square className="w-3.5 h-3.5" />
                إيقاف
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void sendMessage()}
                disabled={!input.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                إرسال
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
