import crypto from 'crypto';
import { brainEventBus } from './eventBus.ts';
import { LocalDiskStorageAdapter } from './storageLayout.ts';

export interface KnowledgeChunk {
  chunkId: string;
  docId: string;
  title: string;
  source: string;
  sourceVersion: string;
  acquiredAtUtc: string;
  content: string;
  sha256: string;
  vector: Record<string, number>; // sparse hashed n-gram embedding
}

export interface KnowledgeDocument {
  docId: string;
  title: string;
  source: string;
  sourceVersion: string;
  acquiredAtUtc: string;
  content: string;
  chunkCount: number;
  sha256: string;
}

export interface KnowledgeSearchHit {
  chunkId: string;
  docId: string;
  title: string;
  source: string;
  acquiredAtUtc: string;
  content: string;
  semanticScore: number;
  keywordScore: number;
  hybridScore: number;
  confidence: number;
}

export interface MemoryItem {
  memoryId: string;
  sessionId: string;
  role: 'user' | 'assistant' | 'episodic_fact';
  content: string;
  modelVersion: string;
  importance: 'high' | 'medium' | 'low';
  createdAtUtc: string;
}

import type {
  AnswerValidationReport,
  CitationRecord,
  SourceOriginBreakdown,
} from './citationAndValidation.ts';
import type { QuestionAnalysis } from './questionUnderstanding.ts';

export interface ChatSessionRecord {
  sessionId: string;
  title: string;
  modelVersion: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  messages: Array<{
    messageId: string;
    role: 'user' | 'assistant';
    content: string;
    modelVersion: string;
    timestampUtc: string;
    latencyMs?: number;
    tokenCount?: number;
    attributions?: KnowledgeSearchHit[];
    citations?: CitationRecord[];
    sourceBreakdown?: SourceOriginBreakdown;
    questionAnalysis?: QuestionAnalysis;
    validationReport?: AnswerValidationReport;
    attachedFileNames?: string[];
    rating?: 'positive' | 'negative';
    correction?: string;
    requestId?: string;
  }>;
}

function buildTextVector(text: string): Record<string, number> {
  const clean = text.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const words = clean.split(/\s+/).filter((w) => w.length >= 2);
  const vec: Record<string, number> = {};

  for (const w of words) {
    vec[w] = (vec[w] ?? 0) + 1;
    // Character 3-grams for Arabic root/stem similarity
    if (w.length >= 3) {
      for (let i = 0; i <= w.length - 3; i += 1) {
        const tri = `#${w.slice(i, i + 3)}`;
        vec[tri] = (vec[tri] ?? 0) + 0.35;
      }
    }
  }

  let norm = 0;
  for (const val of Object.values(vec)) norm += val * val;
  norm = Math.sqrt(norm) || 1;
  for (const k of Object.keys(vec)) vec[k] /= norm;
  return vec;
}

function cosineSim(a: Record<string, number>, b: Record<string, number>): number {
  let dot = 0;
  for (const [k, v] of Object.entries(a)) {
    const bv = b[k];
    if (bv !== undefined) dot += v * bv;
  }
  return dot;
}

export class PermanentKnowledgeAndMemoryEngine {
  private readonly storage: LocalDiskStorageAdapter;
  private documents: KnowledgeDocument[] = [];
  private chunks: KnowledgeChunk[] = [];
  private memories: MemoryItem[] = [];
  private sessions: Map<string, ChatSessionRecord> = new Map();

  constructor(storage: LocalDiskStorageAdapter) {
    this.storage = storage;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    const savedDocs = this.storage.readJson<KnowledgeDocument[]>('knowledge', 'documents.json');
    const savedChunks = this.storage.readJson<KnowledgeChunk[]>('knowledge', 'vector_index.json');
    const savedMem = this.storage.readJson<MemoryItem[]>('knowledge', 'long_term_memory.json');
    const savedSessions = this.storage.readJson<ChatSessionRecord[]>('knowledge', 'chat_sessions.json');

    if (Array.isArray(savedDocs)) this.documents = savedDocs;
    if (Array.isArray(savedChunks)) this.chunks = savedChunks;
    if (Array.isArray(savedMem)) this.memories = savedMem;
    if (Array.isArray(savedSessions)) {
      savedSessions.forEach((s) => this.sessions.set(s.sessionId, s));
    }

    if (this.documents.length === 0) {
      this.ingestKnowledgeDocument({
        title: 'وثيقة معمارية JUST A HUMAN MODEL',
        source: 'system:architecture-spec',
        sourceVersion: '1.0',
        content:
          'JUST A HUMAN MODEL هو نموذج لغوي عربي أصلي مبني على معمارية Decoder-only Transformer باستخدام Token Embedding وRoPE وRMSNorm وSwiGLU وCausal Multi-Head Attention. يتم الفصل التام بين أوزان النموذج في checkpoints وبين قاعدة المعرفة الدائمة Structured Knowledge والذاكرة طويلة الأمد Conversational Memory.',
      });
      this.ingestKnowledgeDocument({
        title: 'دليل قاعدة بيانات intelligence-core وGoogle Cloud',
        source: 'system:cloud-spec',
        sourceVersion: '1.0',
        content:
          'تعتمد البنية السحابية على قاعدة بيانات Firestore Enterprise المسماة intelligence-core والمجموعة records، مع التخزين المنظم للملفات والأوزان في مسارات models وtokenizers وcheckpoints وdatasets وknowledge وreports.',
      });
    }
  }

  private persistKnowledge(): void {
    this.storage.writeJson('knowledge', 'documents.json', this.documents);
    this.storage.writeJson('knowledge', 'vector_index.json', this.chunks);
  }

  private persistMemory(): void {
    this.storage.writeJson('knowledge', 'long_term_memory.json', this.memories);
    this.storage.writeJson('knowledge', 'chat_sessions.json', Array.from(this.sessions.values()));
  }

  public ingestKnowledgeDocument(input: {
    title: string;
    source: string;
    sourceVersion?: string;
    content: string;
  }): KnowledgeDocument {
    const cleanContent = input.content.normalize('NFC').replace(/\s+/g, ' ').trim();
    const sha256 = crypto.createHash('sha256').update(cleanContent, 'utf8').digest('hex');
    const existing = this.documents.find((d) => d.sha256 === sha256);
    if (existing) return existing;

    const docId = `kdoc_${sha256.slice(0, 12)}`;
    const acquiredAtUtc = new Date().toISOString();
    const sourceVersion = input.sourceVersion || 'v1';

    // Chunking (380 chars with 60 char overlap)
    const rawChunks: string[] = [];
    let cursor = 0;
    while (cursor < cleanContent.length) {
      rawChunks.push(cleanContent.slice(cursor, cursor + 380));
      if (cursor + 380 >= cleanContent.length) break;
      cursor += 320;
    }

    rawChunks.forEach((chunkText, idx) => {
      const chunkHash = crypto.createHash('sha256').update(`${docId}:${idx}:${chunkText}`).digest('hex').slice(0, 16);
      this.chunks.push({
        chunkId: `${docId}_c${idx}`,
        docId,
        title: input.title,
        source: input.source,
        sourceVersion,
        acquiredAtUtc,
        content: chunkText,
        sha256: chunkHash,
        vector: buildTextVector(`${input.title} ${chunkText}`),
      });
    });

    const doc: KnowledgeDocument = {
      docId,
      title: input.title,
      source: input.source,
      sourceVersion,
      acquiredAtUtc,
      content: cleanContent,
      chunkCount: rawChunks.length,
      sha256,
    };
    this.documents.unshift(doc);
    this.persistKnowledge();
    return doc;
  }

  public hybridSearch(
    query: string,
    topK = 5,
    requestId?: string,
    modelVersion = 'v0.1.0',
  ): KnowledgeSearchHit[] {
    const started = performance.now();
    if (requestId) {
      brainEventBus.publish({
        type: 'retrieval.started',
        request_id: requestId,
        model_version: modelVersion,
        details: { query: query.slice(0, 120), indexedChunks: this.chunks.length },
      });
    }

    const qVec = buildTextVector(query);
    const terms = query
      .toLowerCase()
      .normalize('NFC')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const hits: KnowledgeSearchHit[] = this.chunks.map((chunk) => {
      const semanticScore = Math.round(cosineSim(qVec, chunk.vector) * 1000) / 1000;
      const lowerText = `${chunk.title} ${chunk.content}`.toLowerCase();
      let kwHits = 0;
      for (const term of terms) {
        if (lowerText.includes(term)) kwHits += 1;
      }
      const keywordScore = terms.length > 0 ? Math.round((kwHits / terms.length) * 1000) / 1000 : 0;
      const hybridScore = Math.round((semanticScore * 0.65 + keywordScore * 0.35) * 1000) / 1000;
      const confidence = Math.min(99, Math.round(hybridScore * 100));

      return {
        chunkId: chunk.chunkId,
        docId: chunk.docId,
        title: chunk.title,
        source: chunk.source,
        acquiredAtUtc: chunk.acquiredAtUtc,
        content: chunk.content,
        semanticScore,
        keywordScore,
        hybridScore,
        confidence,
      };
    });

    hits.sort((a, b) => b.hybridScore - a.hybridScore);
    const top = hits
      .filter((h) => h.hybridScore >= 0.16 || h.keywordScore >= 0.25)
      .slice(0, topK);

    if (requestId) {
      brainEventBus.publish({
        type: 'retrieval.completed',
        request_id: requestId,
        model_version: modelVersion,
        duration_ms: Math.max(0.2, Math.round((performance.now() - started) * 100) / 100),
        details: { hitsCount: top.length, topScore: top[0]?.hybridScore ?? 0 },
      });
    }
    return top;
  }

  public getDocuments(): KnowledgeDocument[] {
    return this.documents;
  }

  public getChunkCount(): number {
    return this.chunks.length;
  }

  public saveMemory(item: Omit<MemoryItem, 'memoryId' | 'createdAtUtc'>, requestId?: string): MemoryItem {
    const entry: MemoryItem = {
      ...item,
      memoryId: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAtUtc: new Date().toISOString(),
    };
    this.memories.unshift(entry);
    if (this.memories.length > 500) this.memories.length = 500;
    this.persistMemory();

    if (requestId) {
      brainEventBus.publish({
        type: 'memory.saved',
        request_id: requestId,
        model_version: item.modelVersion,
        details: { memoryId: entry.memoryId, sessionId: entry.sessionId, role: entry.role },
      });
    }
    return entry;
  }

  public listMemories(sessionId?: string): MemoryItem[] {
    return sessionId ? this.memories.filter((m) => m.sessionId === sessionId) : this.memories;
  }

  public deleteMemory(memoryId: string): boolean {
    const before = this.memories.length;
    this.memories = this.memories.filter((m) => m.memoryId !== memoryId);
    if (this.memories.length !== before) {
      this.persistMemory();
      return true;
    }
    return false;
  }

  public getOrCreateSession(sessionId: string, modelVersion: string, title?: string): ChatSessionRecord {
    const existing = this.sessions.get(sessionId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const created: ChatSessionRecord = {
      sessionId,
      title: title || 'جلسة محادثة جديدة',
      modelVersion,
      createdAtUtc: now,
      updatedAtUtc: now,
      messages: [],
    };
    this.sessions.set(sessionId, created);
    this.persistMemory();
    return created;
  }

  public appendSessionMessage(
    sessionId: string,
    msg: ChatSessionRecord['messages'][number],
    sessionTitle?: string,
  ): ChatSessionRecord {
    const sess = this.getOrCreateSession(sessionId, msg.modelVersion, sessionTitle);
    sess.messages.push(msg);
    sess.updatedAtUtc = new Date().toISOString();
    this.persistMemory();
    return sess;
  }

  public listSessions(): ChatSessionRecord[] {
    return Array.from(this.sessions.values()).sort((a, b) =>
      b.updatedAtUtc.localeCompare(a.updatedAtUtc),
    );
  }

  public getSession(sessionId: string): ChatSessionRecord | null {
    return this.sessions.get(sessionId) ?? null;
  }

  public rateOrCorrectMessage(
    sessionId: string,
    messageId: string,
    rating: 'positive' | 'negative',
    correction?: string,
  ): ChatSessionRecord['messages'][number] | null {
    const sess = this.sessions.get(sessionId);
    if (!sess) return null;
    const target = sess.messages.find((m) => m.messageId === messageId);
    if (!target) return null;
    target.rating = rating;
    if (correction !== undefined) target.correction = correction;
    this.persistMemory();
    return target;
  }
}
