import {
  AnswerValidationReport,
  buildVerifiedCitations,
  CitationRecord,
  QualityTelemetryTracker,
  SourceOriginBreakdown,
  synthesizeIntelligentArabicResponse,
  validateAnswerQuality,
} from './citationAndValidation.ts';
import {
  calculateParameterCount,
  checkResourceCompatibility,
  createDefaultPrototypeConfig,
  NativeModelConfig,
  validateModelConfig,
} from './config.ts';
import { EnhancedSuiteReport, EvaluationReport } from './evaluator.ts';
import { brainEventBus } from './eventBus.ts';
import { KnowledgeSearchHit, PermanentKnowledgeAndMemoryEngine } from './knowledgeAndMemory.ts';
import { analyzeUserQuestion, QuestionAnalysis } from './questionUnderstanding.ts';
import { LocalDiskStorageAdapter } from './storageLayout.ts';
import { telemetryCollector } from './telemetry.ts';
import { ArabicBpeTokenizer, SPECIAL_TOKENS } from './tokenizer.ts';
import { NativeTrainingController } from './trainer.ts';
import { NativeTransformerModel, SamplingControls } from './transformer.ts';
import { TrustedSourcesRegistry } from './trustedSources.ts';
import { WebResearchEngine, WebResearchRunResult } from './webResearch.ts';

export type ModelLifecycleStatus =
  | 'Initialized'
  | 'Training'
  | 'Experimental'
  | 'Evaluated'
  | 'Approved'
  | 'Deployed'
  | 'Archived'
  | 'Rejected';

export interface ModelRegistryEntry {
  modelId: string;
  version: string;
  architectureConfig: NativeModelConfig;
  parameterCount: number;
  tokenizerVersion: string;
  tokenizerVocabHash: string;
  datasetVersions: string[];
  trainingRunId: string | null;
  /** True only after a sufficiently sized training run completed with validation data. */
  trainingQualified?: boolean;
  checkpointUri: string | null;
  weightsSha256: string;
  evaluationReport: EvaluationReport | null;
  createdAtUtc: string;
  status: ModelLifecycleStatus;
  deploymentStatus: 'active' | 'standby' | 'inactive';
}

export interface CognitiveExecutionPlan {
  requestId: string;
  taskType: 'knowledge_qa' | 'arabic_generation' | 'system_status' | 'memory_recall';
  usedKnowledgeRetrieval: boolean;
  usedMemoryCount: number;
  orchestrationSteps: Array<{
    component:
      | 'Cognitive Orchestrator'
      | 'Memory Manager'
      | 'Retrieval Engine'
      | 'Context Builder'
      | 'Tool Router'
      | 'Native Transformer'
      | 'Model Registry';
    action: string;
    durationMs: number;
  }>;
}

export interface RequestCausalStage {
  stageKey:
    | 'user_query'
    | 'memory_and_db_read'
    | 'question_analysis'
    | 'internal_knowledge_search'
    | 'web_research'
    | 'source_retrieval'
    | 'transformer_processing'
    | 'detokenization'
    | 'response_synthesis'
    | 'citation_verification'
    | 'answer_validation'
    | 'database_write';
  category: 'orchestration' | 'transformer';
  titleAr: string;
  executed: boolean;
  durationMs: number;
  summary: string;
}

export interface PersistenceWriteStatus {
  saved: boolean;
  backend: string;
  error?: string;
}

export interface RequestCausalTrace {
  requestId: string;
  traceId: string;
  sessionId: string;
  timestampUtc: string;
  modelVersion: string;
  queryPreview: string;
  stages: RequestCausalStage[];
  questionAnalysis: QuestionAnalysis;
  sourceBreakdown: SourceOriginBreakdown;
  citationsCount: number;
  validationPassed: boolean;
  persistenceStatus: PersistenceWriteStatus;
  totalLatencyMs: number;
}

export class JustAHumanRuntime {
  public readonly storage: LocalDiskStorageAdapter;
  public tokenizer: ArabicBpeTokenizer;
  public activeModel: NativeTransformerModel;
  public readonly trainer: NativeTrainingController;
  public readonly knowledgeAndMemory: PermanentKnowledgeAndMemoryEngine;
  public readonly trustedSources: TrustedSourcesRegistry;
  public readonly webResearch: WebResearchEngine;
  public readonly qualityTracker: QualityTelemetryTracker;
  public registry: ModelRegistryEntry[] = [];
  public evalReports: EvaluationReport[] = [];
  public enhancedSuiteReports: EnhancedSuiteReport[] = [];
  public causalTraces: RequestCausalTrace[] = [];
  private activeAbortControllers: Map<string, AbortController> = new Map();

  constructor(storageRootDir: string) {
    this.storage = new LocalDiskStorageAdapter(storageRootDir);
    this.trainer = new NativeTrainingController();
    this.knowledgeAndMemory = new PermanentKnowledgeAndMemoryEngine(this.storage);
    this.trustedSources = new TrustedSourcesRegistry(this.storage);
    this.webResearch = new WebResearchEngine(this.trustedSources);
    this.qualityTracker = new QualityTelemetryTracker();

    // Load saved tokenizer or initialize a fresh Arabic BPE tokenizer
    const savedTok = this.storage.readJson<ReturnType<ArabicBpeTokenizer['serialize']>>(
      'tokenizers',
      'active_tokenizer.json',
    );
    this.tokenizer = savedTok ? ArabicBpeTokenizer.deserialize(savedTok) : new ArabicBpeTokenizer();
    if (!savedTok) {
      this.storage.writeJson('tokenizers', 'active_tokenizer.json', this.tokenizer.serialize());
    }

    // Load registry and preserve every existing model record. A tokenizer mismatch
    // must never overwrite an older checkpoint or silently erase the registry.
    const savedRegistry = this.storage.readJson<ModelRegistryEntry[]>('models', 'registry.json');
    if (Array.isArray(savedRegistry)) this.registry = savedRegistry;

    const activeEntry =
      this.registry.find((entry) => entry.deploymentStatus === 'active') ?? this.registry[0];
    const savedWeights = activeEntry?.checkpointUri
      ? this.storage.readJson<ReturnType<NativeTransformerModel['serializeWeights']>>(
          'models',
          `${activeEntry.version}.json`,
        )
      : null;

    let loadedModel: NativeTransformerModel | null = null;
    let loadFailure = 'No compatible saved checkpoint was found.';
    if (savedWeights) {
      try {
        if (savedWeights.tokenizerVocabHash !== this.tokenizer.vocabHash) {
          throw new Error('Tokenizer vocabulary/merge fingerprint does not match the saved model.');
        }
        if (savedWeights.tokenizerVersion !== this.tokenizer.config.version) {
          throw new Error('Tokenizer version does not match the saved model.');
        }
        loadedModel = NativeTransformerModel.deserializeWeights(savedWeights);
      } catch (error) {
        loadFailure = error instanceof Error ? error.message : 'Saved checkpoint validation failed.';
      }
    }

    if (loadedModel) {
      this.activeModel = loadedModel;
    } else {
      const cfg = createDefaultPrototypeConfig();
      cfg.vocabSize = this.tokenizer.vocab.length;
      // Never reuse a version/path that may contain incompatible or corrupt weights.
      const baseVersion = cfg.version;
      cfg.version = this.registry.some((entry) => entry.version === baseVersion)
        ? `${baseVersion}-reinit-${Date.now()}`
        : baseVersion;

      this.activeModel = new NativeTransformerModel(
        cfg,
        this.tokenizer.config.version,
        this.tokenizer.vocabHash,
      );
      const uri = this.storage.writeJson(
        'models',
        `${cfg.version}.json`,
        this.activeModel.serializeWeights(),
      );

      this.registry = this.registry.map((entry) =>
        entry.deploymentStatus === 'active'
          ? { ...entry, deploymentStatus: 'standby' as const }
          : entry,
      );
      const initialEntry: ModelRegistryEntry = {
        modelId: cfg.modelId,
        version: cfg.version,
        architectureConfig: cfg,
        parameterCount: this.activeModel.parameterCount,
        tokenizerVersion: this.tokenizer.config.version,
        tokenizerVocabHash: this.tokenizer.vocabHash,
        datasetVersions: [],
        trainingRunId: null,
        trainingQualified: false,
        checkpointUri: uri,
        weightsSha256: this.activeModel.computeWeightsSha256(),
        evaluationReport: null,
        createdAtUtc: new Date().toISOString(),
        status: 'Initialized',
        deploymentStatus: 'active',
      };
      this.registry.unshift(initialEntry);
      this.saveRegistry();
      brainEventBus.publish({
        type: 'model.checkpoint_reinitialized',
        model_version: cfg.version,
        status: 'warning',
        details: { reason: loadFailure, preservedRegistryEntries: this.registry.length - 1 },
      });
    }

    const savedReports = this.storage.readJson<EvaluationReport[]>('reports', 'all_reports.json');
    if (Array.isArray(savedReports)) this.evalReports = savedReports;

    const savedSuiteReports = this.storage.readJson<EnhancedSuiteReport[]>('reports', 'suite15_history.json');
    if (Array.isArray(savedSuiteReports)) this.enhancedSuiteReports = savedSuiteReports;
  }

  public saveRegistry(): void {
    this.storage.writeJson('models', 'registry.json', this.registry);
  }

  /** Raw Transformer text is exposed only after training and benchmark approval. */
  public isGenerationQualified(): boolean {
    const entry = this.registry.find((r) => r.version === this.activeModel.config.version);
    return (
      entry?.trainingQualified === true &&
      entry.evaluationReport?.recommendedApproval === true &&
      (entry.status === 'Approved' || entry.status === 'Deployed')
    );
  }

  public initializeNewVersion(
    partialCfg: Partial<NativeModelConfig>,
  ): { entry: ModelRegistryEntry; compatibility: ReturnType<typeof checkResourceCompatibility> } {
    const base = createDefaultPrototypeConfig();
    const cfg: NativeModelConfig = {
      ...base,
      ...partialCfg,
      version: partialCfg.version?.trim() || `v0.1.${this.registry.length + 1}-native`,
      vocabSize: this.tokenizer.vocab.length,
    };

    const errors = validateModelConfig(cfg);
    if (errors.length > 0) {
      throw new Error(errors.join(' '));
    }

    const compatibility = checkResourceCompatibility(cfg);
    if (!compatibility.canRunInference) {
      throw new Error(
        `Insufficient RAM (${compatibility.hostFreeRamMb} MB free vs ${compatibility.weightsMemoryMb} MB weights): ${compatibility.recommendation}`,
      );
    }

    const model = new NativeTransformerModel(
      cfg,
      this.tokenizer.config.version,
      this.tokenizer.vocabHash,
    );
    const uri = this.storage.writeJson('models', `${cfg.version}.json`, model.serializeWeights());

    const entry: ModelRegistryEntry = {
      modelId: cfg.modelId,
      version: cfg.version,
      architectureConfig: cfg,
      parameterCount: calculateParameterCount(cfg),
      tokenizerVersion: this.tokenizer.config.version,
      tokenizerVocabHash: this.tokenizer.vocabHash,
      datasetVersions: [],
      trainingRunId: null,
      trainingQualified: false,
      checkpointUri: uri,
      weightsSha256: model.computeWeightsSha256(),
      evaluationReport: null,
      createdAtUtc: new Date().toISOString(),
      status: 'Initialized',
      deploymentStatus: 'standby',
    };

    this.registry.unshift(entry);
    this.saveRegistry();
    return { entry, compatibility };
  }

  public approveVersion(version: string): ModelRegistryEntry {
    const entry = this.registry.find((r) => r.version === version);
    if (!entry) throw new Error(`Model version ${version} not found.`);
    if (!entry.evaluationReport) {
      throw new Error('Cannot approve an unevaluated model version. Run Evaluation Benchmark first.');
    }
    if (entry.trainingQualified !== true || !entry.evaluationReport.recommendedApproval) {
      throw new Error('Approval blocked: a qualified completed training run and a passing evaluation benchmark are required.');
    }
    entry.status = 'Approved';
    this.saveRegistry();
    return entry;
  }

  public deployVersion(version: string): ModelRegistryEntry {
    const entry = this.registry.find((r) => r.version === version);
    if (!entry) throw new Error(`Model version ${version} not found.`);
    if (entry.status !== 'Approved' && entry.status !== 'Deployed') {
      throw new Error(`Deployment blocked: version ${version} has status "${entry.status}". Approval is required.`);
    }
    if (entry.trainingQualified !== true || !entry.evaluationReport?.recommendedApproval) {
      throw new Error('Deployment blocked: training qualification and a passing evaluation benchmark are required.');
    }
    if (entry.tokenizerVocabHash !== this.tokenizer.vocabHash) {
      throw new Error('Incompatible Tokenizer: vocab hash mismatch with active tokenizer.');
    }

    const saved = this.storage.readJson<ReturnType<NativeTransformerModel['serializeWeights']>>(
      'models',
      `${entry.version}.json`,
    );
    if (!saved) throw new Error(`Weight file for ${version} not found on storage.`);

    this.activeModel = NativeTransformerModel.deserializeWeights(saved);
    this.registry.forEach((r) => {
      if (r.version === version) {
        r.status = 'Deployed';
        r.deploymentStatus = 'active';
      } else if (r.deploymentStatus === 'active') {
        r.deploymentStatus = 'standby';
      }
    });
    this.saveRegistry();
    return entry;
  }

  public rollbackToPrevious(): ModelRegistryEntry {
    const candidate = this.registry.find(
      (r) => r.deploymentStatus !== 'active' && (r.status === 'Approved' || r.status === 'Deployed' || r.status === 'Archived'),
    );
    if (!candidate) throw new Error('No approved previous version available for rollback.');
    candidate.status = 'Approved';
    return this.deployVersion(candidate.version);
  }

  public stopGeneration(sessionId: string): boolean {
    const controller = this.activeAbortControllers.get(sessionId);
    if (controller) {
      controller.abort();
      this.activeAbortControllers.delete(sessionId);
      return true;
    }
    return false;
  }

  /**
   * Neural Cognitive Engine: orchestrates task analysis, memory recall, hybrid RAG,
   * and Direct Native Transformer autoregressive generation (ZERO external LLM calls).
   */
  public executeDirectChat(params: {
    sessionId: string;
    message: string;
    sampling?: Partial<SamplingControls>;
    useKnowledge?: boolean;
    onToken?: (tokenText: string) => void;
  }): {
    requestId: string;
    sessionId: string;
    responseText: string;
    modelVersion: string;
    tokenizerVersion: string;
    tokenCount: number;
    promptTokenCount: number;
    latencyMs: number;
    attributions: KnowledgeSearchHit[];
    plan: CognitiveExecutionPlan;
    stoppedEarly: boolean;
  } {
    const reqStarted = performance.now();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const modelVer = this.activeModel.config.version;
    const orchestrationSteps: CognitiveExecutionPlan['orchestrationSteps'] = [];

    // 1. Cognitive Orchestrator — Task Analysis
    const orchStart = performance.now();
    const taskType: CognitiveExecutionPlan['taskType'] =
      /(حالة|مواصفات|معمارية|قاعدة|معرفة|سجل|بيانات|ما هو|كيف)/.test(params.message)
        ? 'knowledge_qa'
        : 'arabic_generation';
    orchestrationSteps.push({
      component: 'Cognitive Orchestrator',
      action: `تحليل نوع المهمة (${taskType}) وتجهيز مسار المعالجة`,
      durationMs: Math.max(0.1, Math.round((performance.now() - orchStart) * 100) / 100),
    });

    // 2. Memory Manager — Load Recent Conversational Memory
    const memStart = performance.now();
    const session = this.knowledgeAndMemory.getOrCreateSession(
      params.sessionId,
      modelVer,
      params.message.slice(0, 60),
    );
    const recentMemories = this.knowledgeAndMemory.listMemories(params.sessionId).slice(0, 4);
    orchestrationSteps.push({
      component: 'Memory Manager',
      action: `استرجاع ${recentMemories.length} سجل ذاكرة و${session.messages.length} رسالة سابقة`,
      durationMs: Math.max(0.1, Math.round((performance.now() - memStart) * 100) / 100),
    });

    // 3. Retrieval Engine — Hybrid RAG Search
    const retStart = performance.now();
    const attributions =
      params.useKnowledge !== false
        ? this.knowledgeAndMemory.hybridSearch(params.message, 3, requestId, modelVer)
        : [];
    orchestrationSteps.push({
      component: 'Retrieval Engine',
      action: `البحث الهجين في قاعدة المعرفة: ${attributions.length} وثيقة مطابقة`,
      durationMs: Math.max(0.1, Math.round((performance.now() - retStart) * 100) / 100),
    });

    // 4. Context Builder — Format Arabic Chat Prompt with Special Role Tokens
    const ctxStart = performance.now();
    const contextSnippets = attributions
      .map((a, idx) => `[مصدر ${idx + 1}: ${a.title}] ${a.content}`)
      .join('\n');
    const systemPrompt =
      `أنت نموذج JUST A HUMAN MODEL العربي الأصلي (${modelVer}).` +
      (contextSnippets ? `\nالسياق المسترجع من قاعدة المعرفة:\n${contextSnippets}` : '');

    const historyTurns = session.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));
    const formattedPrompt = this.tokenizer.formatChatPrompt(
      systemPrompt,
      historyTurns,
      params.message,
    );
    orchestrationSteps.push({
      component: 'Context Builder',
      action: 'تجميع موجه الحوار والوسوم الدلالية الخاصة بالنموذج',
      durationMs: Math.max(0.1, Math.round((performance.now() - ctxStart) * 100) / 100),
    });

    // 5. Arabic BPE Tokenizer
    const tokStart = performance.now();
    brainEventBus.publish({
      type: 'tokenizer.started',
      request_id: requestId,
      model_version: modelVer,
      details: { charLength: formattedPrompt.length },
    });
    const promptIds = this.tokenizer.encode(formattedPrompt, true, false);
    brainEventBus.publish({
      type: 'tokenizer.completed',
      request_id: requestId,
      model_version: modelVer,
      tokens_processed: promptIds.length,
      duration_ms: Math.max(0.1, Math.round((performance.now() - tokStart) * 100) / 100),
    });

    // 6. Direct Native Transformer Execution (NO external model fallback!)
    const abortController = new AbortController();
    this.activeAbortControllers.set(params.sessionId, abortController);
    const tfStart = performance.now();

    const stopIds = new Set<number>([
      this.tokenizer.tokenToId.get(SPECIAL_TOKENS.EOS) ?? 2,
      this.tokenizer.tokenToId.get(SPECIAL_TOKENS.END) ?? 7,
      this.tokenizer.tokenToId.get(SPECIAL_TOKENS.USER) ?? 5,
    ]);

    const sampling: SamplingControls = {
      maxNewTokens: Math.min(64, Math.max(8, params.sampling?.maxNewTokens ?? 28)),
      temperature: params.sampling?.temperature ?? 0.75,
      topK: params.sampling?.topK ?? 24,
      topP: params.sampling?.topP ?? 0.9,
      repetitionPenalty: params.sampling?.repetitionPenalty ?? 1.15,
    };

    const generationQualified = this.isGenerationQualified();
    const gen = this.activeModel.generateAutoregressive(
      promptIds,
      stopIds,
      sampling,
      requestId,
      (tokenId) => {
        if (generationQualified && params.onToken) {
          const piece = this.tokenizer.decode([tokenId], true);
          if (piece) params.onToken(piece);
        }
      },
      abortController.signal,
    );
    this.activeAbortControllers.delete(params.sessionId);

    const decodedNative = this.tokenizer.decode(gen.generatedIds, true).trim();

    // Do not expose untrained or unapproved model samples as user-facing language.
    const isFreshUntrained = !generationQualified;
    const previousAssistantTurn = [...session.messages].reverse().find((m) => m.role === 'assistant')?.content;
    const responseText = isFreshUntrained
      ? synthesizeIntelligentArabicResponse({
          analysis: analyzeUserQuestion({
            query: params.message,
            hasPreviousTurns: session.messages.length > 0,
            hasAttachedFiles: false,
          }),
          nativeTransformerSample: '',
          isModelUntrained: true,
          knowledgeHits: attributions,
          attachedFiles: [],
          webResult: null,
          citations: [],
          previousAssistantTurn,
        })
      : decodedNative.length > 0
        ? decodedNative
        : 'لم ينتج النموذج رموزاً كافية؛ راجع حالة التدريب ونتائج التقييم قبل إعادة المحاولة.';

    orchestrationSteps.push({
      component: 'Native Transformer',
      action: `توليد ذاتي عبر ${this.activeModel.config.numLayers} طبقة (${gen.generatedIds.length} رمز) باستخدام KV Cache`,
      durationMs: Math.max(0.5, Math.round((performance.now() - tfStart) * 100) / 100),
    });

    const totalLatencyMs = Math.max(1, Math.round((performance.now() - reqStarted) * 100) / 100);

    // 7. Save Session & Long-Term Conversational Memory
    this.knowledgeAndMemory.appendSessionMessage(
      params.sessionId,
      {
        messageId: `msg_u_${Date.now()}`,
        role: 'user',
        content: params.message,
        modelVersion: modelVer,
        timestampUtc: new Date().toISOString(),
        tokenCount: promptIds.length,
        requestId,
      },
      params.message.slice(0, 60),
    );
    this.knowledgeAndMemory.appendSessionMessage(params.sessionId, {
      messageId: `msg_a_${Date.now() + 1}`,
      role: 'assistant',
      content: responseText,
      modelVersion: modelVer,
      timestampUtc: new Date().toISOString(),
      latencyMs: totalLatencyMs,
      tokenCount: gen.generatedIds.length,
      attributions,
      requestId,
    });
    this.knowledgeAndMemory.saveMemory(
      {
        sessionId: params.sessionId,
        role: 'user',
        content: params.message,
        modelVersion: modelVer,
        importance: taskType === 'knowledge_qa' ? 'high' : 'medium',
      },
      requestId,
    );

    return {
      requestId,
      sessionId: params.sessionId,
      responseText,
      modelVersion: modelVer,
      tokenizerVersion: this.tokenizer.config.version,
      tokenCount: gen.generatedIds.length,
      promptTokenCount: promptIds.length,
      latencyMs: totalLatencyMs,
      attributions,
      plan: {
        requestId,
        taskType,
        usedKnowledgeRetrieval: attributions.length > 0,
        usedMemoryCount: recentMemories.length,
        orchestrationSteps,
      },
      stoppedEarly: gen.stoppedEarly,
    };
  }

  /**
   * Upgraded Neural + Research + Citation Pipeline (Async)
   * Executes: Question Analysis -> Memory & Internal KB -> Conditional Trusted Web Research
   * -> Native Transformer Generation (NEVER replaced by external LLM) -> Citation & Claim Verification
   * -> Quality Validation -> Verified Persistence.
   */
  public async executeDirectChatAsync(params: {
    sessionId: string;
    message: string;
    attachedFiles?: Array<{ name: string; content: string }>;
    sampling?: Partial<SamplingControls>;
    useKnowledge?: boolean;
    useWebResearch?: boolean;
    simulateOffline?: boolean;
    validateUrlFn: (u: string) => URL;
    onToken?: (tokenText: string) => void;
  }): Promise<{
    requestId: string;
    traceId: string;
    sessionId: string;
    responseText: string;
    modelVersion: string;
    tokenizerVersion: string;
    tokenCount: number;
    promptTokenCount: number;
    latencyMs: number;
    attributions: KnowledgeSearchHit[];
    citations: CitationRecord[];
    sourceBreakdown: SourceOriginBreakdown;
    questionAnalysis: QuestionAnalysis;
    validationReport: AnswerValidationReport;
    causalTrace: RequestCausalTrace;
    persistenceStatus: PersistenceWriteStatus;
    plan: CognitiveExecutionPlan;
    stoppedEarly: boolean;
  }> {
    const reqStarted = performance.now();
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const modelVer = this.activeModel?.config?.version ?? 'uninitialized';
    const rootSpan = telemetryCollector.startSpan({
      requestId,
      name: 'cognitive_chat_pipeline',
      kind: 'SERVER',
      attributes: {
        session_id: params.sessionId,
        model_version: modelVer,
        message_chars: params.message.length,
      },
    });
    const traceId = rootSpan.traceId;

    const attachedFiles = Array.isArray(params.attachedFiles)
      ? params.attachedFiles
          .filter((f) => f && typeof f.name === 'string' && typeof f.content === 'string')
          .slice(0, 4)
      : [];

    brainEventBus.publish({
      type: 'request.received',
      request_id: requestId,
      trace_id: traceId,
      span_id: rootSpan.spanId,
      node_id: 'orchestrator',
      model_version: modelVer,
      status: 'ok',
      details: {
        sessionId: params.sessionId,
        charLength: params.message.length,
        attachedFiles: attachedFiles.length,
      },
    });

    if (!this.activeModel || !Array.isArray(this.activeModel.blocks) || this.activeModel.blocks.length === 0) {
      const errMsg = 'Native Transformer model weights are not loaded or corrupted.';
      brainEventBus.publish({
        type: 'request.failed',
        request_id: requestId,
        trace_id: traceId,
        span_id: rootSpan.spanId,
        node_id: 'transformer',
        model_version: modelVer,
        status: 'error',
        details: { error: errMsg },
      });
      rootSpan.end('ERROR', errMsg);
      throw new Error(errMsg);
    }

    const causalStages: RequestCausalStage[] = [
      {
        stageKey: 'user_query',
        category: 'orchestration',
        titleAr: 'سؤال المستخدم',
        executed: true,
        durationMs: 0.1,
        summary: `استلام استفسار بطول ${params.message.length} حرف و${attachedFiles.length} ملف مرفق`,
      },
    ];
    const orchestrationSteps: CognitiveExecutionPlan['orchestrationSteps'] = [];

    try {
      // 1. Load Session & Memory (Database Read)
      const memSpan = telemetryCollector.startSpan({
        traceId,
        parentSpanId: rootSpan.spanId,
        requestId,
        name: 'memory_and_db_read',
        kind: 'CLIENT',
        attributes: { backend: this.storage.providerName },
      });
      brainEventBus.publish({
        type: 'memory.retrieval_started',
        request_id: requestId,
        trace_id: traceId,
        span_id: memSpan.spanId,
        node_id: 'memory',
        model_version: modelVer,
        status: 'running',
      });
      const memStart = performance.now();
      const session = this.knowledgeAndMemory.getOrCreateSession(
        params.sessionId,
        modelVer,
        params.message.slice(0, 60),
      );
      const recentMemories = this.knowledgeAndMemory.listMemories(params.sessionId).slice(0, 4);
      const previousAssistantTurn = [...session.messages]
        .reverse()
        .find((m) => m.role === 'assistant')?.content;
      const memMs = Math.max(0.1, Math.round((performance.now() - memStart) * 100) / 100);
      memSpan.setAttributes({ session_msgs: session.messages.length, memory_count: recentMemories.length });
      memSpan.end('OK');

      brainEventBus.publish({
        type: 'database.read_completed',
        request_id: requestId,
        trace_id: traceId,
        span_id: memSpan.spanId,
        node_id: 'database',
        model_version: modelVer,
        duration_ms: memMs,
        status: 'ok',
        details: {
          backend: this.storage.providerName,
          sessionMessages: session.messages.length,
          recentMemories: recentMemories.length,
        },
      });
      causalStages.push({
        stageKey: 'memory_and_db_read',
        category: 'orchestration',
        titleAr: 'استرجاع الذاكرة وقاعدة البيانات',
        executed: true,
        durationMs: memMs,
        summary: `قراءة ${session.messages.length} رسالة و${recentMemories.length} سجل ذاكرة من ${this.storage.providerName}`,
      });
      orchestrationSteps.push({
        component: 'Memory Manager',
        action: `استرجاع ${recentMemories.length} سجل ذاكرة و${session.messages.length} رسالة سابقة`,
        durationMs: memMs,
      });

      // 2. Question Understanding Engine
      const qaSpan = telemetryCollector.startSpan({
        traceId,
        parentSpanId: rootSpan.spanId,
        requestId,
        name: 'question_analysis',
      });
      const qaStart = performance.now();
      const questionAnalysis = analyzeUserQuestion({
        query: params.message,
        hasPreviousTurns: session.messages.length > 0,
        hasAttachedFiles: attachedFiles.length > 0,
        forceWebResearch: params.useWebResearch === true,
      });
      const qaMs = Math.max(0.1, Math.round((performance.now() - qaStart) * 100) / 100);
      qaSpan.setAttributes({
        language: questionAnalysis.language,
        domain: questionAnalysis.domain,
        pattern: questionAnalysis.responsePattern,
        risk_level: questionAnalysis.riskLevel,
        needs_web: questionAnalysis.needsWebResearch,
      });
      qaSpan.end('OK');
      brainEventBus.publish({
        type: 'question.analyzed',
        request_id: requestId,
        trace_id: traceId,
        span_id: qaSpan.spanId,
        node_id: 'question_analyzer',
        model_version: modelVer,
        duration_ms: qaMs,
        status: 'ok',
        details: {
          language: questionAnalysis.language,
          domain: questionAnalysis.domain,
          pattern: questionAnalysis.responsePattern,
          riskLevel: questionAnalysis.riskLevel,
          entities: questionAnalysis.entities,
          needsWebResearch: questionAnalysis.needsWebResearch,
        },
      });
      causalStages.push({
        stageKey: 'question_analysis',
        category: 'orchestration',
        titleAr: 'تحليل السؤال',
        executed: true,
        durationMs: qaMs,
        summary: `اللغة: ${questionAnalysis.language} · المجال: ${questionAnalysis.domain} · المخاطر: ${questionAnalysis.riskLevel} · بحث خارجي: ${
          questionAnalysis.needsWebResearch ? 'مطلوب' : 'غير مطلوب'
        }`,
      });
      orchestrationSteps.push({
        component: 'Cognitive Orchestrator',
        action: `تحليل النية (${questionAnalysis.intent}) والمجال (${questionAnalysis.domain}) وأسلوب الإجابة (${questionAnalysis.responsePattern})`,
        durationMs: qaMs,
      });

      // 3. Internal Permanent Knowledge Search (Source B)
      const kbSpan = telemetryCollector.startSpan({
        traceId,
        parentSpanId: rootSpan.spanId,
        requestId,
        name: 'knowledge_retrieval',
      });
      const kbStart = performance.now();
      const attributions =
        params.useKnowledge !== false
          ? this.knowledgeAndMemory.hybridSearch(params.message, 4, requestId, modelVer)
          : [];
      const kbMs = Math.max(0.1, Math.round((performance.now() - kbStart) * 100) / 100);
      kbSpan.setAttributes({ hits_count: attributions.length });
      kbSpan.end('OK');
      causalStages.push({
        stageKey: 'internal_knowledge_search',
        category: 'orchestration',
        titleAr: 'المعرفة الداخلية (RAG)',
        executed: true,
        durationMs: kbMs,
        summary: `استرجاع ${attributions.length} نتيجة من قاعدة المعرفة الدائمة (المصدر B)`,
      });
      orchestrationSteps.push({
        component: 'Retrieval Engine',
        action: `البحث الهجين في قاعدة المعرفة الدائمة: ${attributions.length} وثيقة مطابقة`,
        durationMs: kbMs,
      });

      // 4. Conditional Trusted Web Research (Source D)
      const shouldRunWeb =
        params.useWebResearch === true ||
        (params.useWebResearch !== false && questionAnalysis.needsWebResearch);
      let webResult: WebResearchRunResult | null = null;
      if (shouldRunWeb) {
        const webSpan = telemetryCollector.startSpan({
          traceId,
          parentSpanId: rootSpan.spanId,
          requestId,
          name: 'web_research',
          kind: 'CLIENT',
        });
        brainEventBus.publish({
          type: 'web_research.started',
          request_id: requestId,
          trace_id: traceId,
          span_id: webSpan.spanId,
          node_id: 'web_research',
          model_version: modelVer,
          status: 'running',
          details: { domain: questionAnalysis.domain },
        });
        webResult = await this.webResearch.research({
          analysis: questionAnalysis,
          validateUrlFn: params.validateUrlFn,
          simulateOffline: params.simulateOffline,
        });
        webSpan.setAttributes({
          provider: webResult.providerUsed,
          evidences_count: webResult.evidences.length,
          rejected_urls: webResult.rejectedUrls.length,
        });
        webSpan.end(webResult.connectionError ? 'ERROR' : 'OK', webResult.connectionError ?? undefined);
        brainEventBus.publish({
          type: 'web_research.completed',
          request_id: requestId,
          trace_id: traceId,
          span_id: webSpan.spanId,
          node_id: 'web_research',
          model_version: modelVer,
          duration_ms: webResult.durationMs,
          status: webResult.connectionError ? 'warning' : 'ok',
          details: {
            evidencesCount: webResult.evidences.length,
            rejectedUrlsCount: webResult.rejectedUrls.length,
            provider: webResult.providerUsed,
          },
        });
        if (webResult.evidences.length > 0) {
          brainEventBus.publish({
            type: 'source.verified',
            request_id: requestId,
            trace_id: traceId,
            span_id: webSpan.spanId,
            node_id: 'source_verifier',
            model_version: modelVer,
            duration_ms: webResult.durationMs,
            status: 'ok',
            details: {
              verifiedPublishers: webResult.evidences.map((e) => e.publisher),
              count: webResult.evidences.length,
            },
          });
        }
        causalStages.push({
          stageKey: 'web_research',
          category: 'orchestration',
          titleAr: 'البحث في الإنترنت',
          executed: true,
          durationMs: webResult.durationMs,
          summary: webResult.connectionError
            ? `تنبيه اتصال: ${webResult.connectionError}`
            : `تنفيذ استعلام موثوق (${webResult.providerUsed}) خلال ${webResult.durationMs}ms`,
        });
        causalStages.push({
          stageKey: 'source_retrieval',
          category: 'orchestration',
          titleAr: 'استرجاع وفحص المصادر',
          executed: true,
          durationMs: webResult.durationMs,
          summary: `استلام ${webResult.evidences.length} دليل ورفض ${webResult.rejectedUrls.length} رابط`,
        });
        orchestrationSteps.push({
          component: 'Tool Router',
          action: `البحث في المصادر الموثوقة (${webResult.providerUsed}): ${webResult.evidences.length} دليل متحقق`,
          durationMs: webResult.durationMs,
        });
      }

      // 5. Context Builder & Native Arabic BPE Tokenizer + Native Transformer (Source A)
      const ctxStart = performance.now();
      const contextParts: string[] = [];
      if (attributions.length > 0) {
        contextParts.push(
          attributions.map((a, idx) => `[معرفة ${idx + 1}: ${a.title}] ${a.content}`).join('\n'),
        );
      }
      if (webResult && webResult.evidences.length > 0) {
        contextParts.push(
          webResult.evidences
            .map((e, idx) => `[مرجع ويب ${idx + 1}: ${e.publisher}] ${e.excerpt}`)
            .join('\n'),
        );
      }
      if (attachedFiles.length > 0) {
        contextParts.push(
          attachedFiles.map((f) => `[ملف: ${f.name}] ${f.content.slice(0, 600)}`).join('\n'),
        );
      }

      const systemPrompt =
        `أنت نموذج JUST A HUMAN MODEL العربي الأصلي (${modelVer}).` +
        (contextParts.length > 0 ? `\nالسياق الموثق:\n${contextParts.join('\n')}` : '');

      const historyTurns = session.messages.slice(-6).map((m) => ({
        role: m.role,
        content: m.content,
      }));
      const formattedPrompt = this.tokenizer.formatChatPrompt(
        systemPrompt,
        historyTurns,
        params.message,
      );
      orchestrationSteps.push({
        component: 'Context Builder',
        action: 'بناء السياق الموثق ودمج المصادر الداخلية والخارجية والملفات',
        durationMs: Math.max(0.1, Math.round((performance.now() - ctxStart) * 100) / 100),
      });

      const tokSpan = telemetryCollector.startSpan({
        traceId,
        parentSpanId: rootSpan.spanId,
        requestId,
        name: 'tokenization',
      });
      const tokStart = performance.now();
      brainEventBus.publish({
        type: 'tokenizer.started',
        request_id: requestId,
        trace_id: traceId,
        span_id: tokSpan.spanId,
        node_id: 'tokenizer',
        model_version: modelVer,
        status: 'running',
        details: { charLength: formattedPrompt.length },
      });
      const promptIds = this.tokenizer.encode(formattedPrompt, true, false);
      const tokMs = Math.max(0.1, Math.round((performance.now() - tokStart) * 100) / 100);
      tokSpan.setAttributes({ prompt_tokens: promptIds.length });
      tokSpan.end('OK');
      brainEventBus.publish({
        type: 'tokenizer.completed',
        request_id: requestId,
        trace_id: traceId,
        span_id: tokSpan.spanId,
        node_id: 'tokenizer',
        model_version: modelVer,
        tokens_processed: promptIds.length,
        duration_ms: tokMs,
        status: 'ok',
      });

      const abortController = new AbortController();
      this.activeAbortControllers.set(params.sessionId, abortController);
      const tfSpan = telemetryCollector.startSpan({
        traceId,
        parentSpanId: rootSpan.spanId,
        requestId,
        name: 'transformer_forward',
        attributes: {
          num_layers: this.activeModel.config.numLayers,
          hidden_dim: this.activeModel.config.hiddenDim,
          num_heads: this.activeModel.config.numHeads,
        },
      });
      const tfStart = performance.now();

      const stopIds = new Set<number>([
        this.tokenizer.tokenToId.get(SPECIAL_TOKENS.EOS) ?? 2,
        this.tokenizer.tokenToId.get(SPECIAL_TOKENS.END) ?? 7,
        this.tokenizer.tokenToId.get(SPECIAL_TOKENS.USER) ?? 5,
      ]);

      const sampling: SamplingControls = {
        maxNewTokens: Math.min(64, Math.max(8, params.sampling?.maxNewTokens ?? 28)),
        temperature: params.sampling?.temperature ?? 0.75,
        topK: params.sampling?.topK ?? 24,
        topP: params.sampling?.topP ?? 0.9,
        repetitionPenalty: params.sampling?.repetitionPenalty ?? 1.15,
      };

      const gen = this.activeModel.generateAutoregressive(
        promptIds,
        stopIds,
        sampling,
        requestId,
        undefined,
        abortController.signal,
        traceId,
      );
      this.activeAbortControllers.delete(params.sessionId);

      const detokStart = performance.now();
      const decodedNative = this.tokenizer.decode(gen.generatedIds, true).trim();
      const detokMs = Math.max(0.05, Math.round((performance.now() - detokStart) * 100) / 100);
      const tfMs = Math.max(0.5, Math.round((performance.now() - tfStart) * 100) / 100);
      tfSpan.setAttributes({ generated_tokens: gen.generatedIds.length, stopped_early: gen.stoppedEarly });
      tfSpan.end('OK');

      brainEventBus.publish({
        type: 'detokenization.completed',
        request_id: requestId,
        trace_id: traceId,
        span_id: tfSpan.spanId,
        node_id: 'detokenizer',
        model_version: modelVer,
        tokens_processed: gen.generatedIds.length,
        duration_ms: detokMs,
        status: 'ok',
        details: { decodedCharLength: decodedNative.length },
      });

      causalStages.push({
        stageKey: 'transformer_processing',
        category: 'transformer',
        titleAr: 'معالجة Transformer',
        executed: true,
        durationMs: tfMs,
        summary: `تمرير ${promptIds.length} رمز وتوليد ${gen.generatedIds.length} رمز عبر ${this.activeModel.config.numLayers} طبقة فعلية`,
      });
      causalStages.push({
        stageKey: 'detokenization',
        category: 'transformer',
        titleAr: 'فك التشفير النصي (Detokenizer)',
        executed: true,
        durationMs: detokMs,
        summary: `تحويل ${gen.generatedIds.length} معرف رمز إلى نص أولي (${decodedNative.length} حرف)`,
      });
      orchestrationSteps.push({
        component: 'Native Transformer',
        action: `توليد ذاتي عبر ${this.activeModel.config.numLayers} طبقة (${gen.generatedIds.length} رمز) باستخدام KV Cache`,
        durationMs: tfMs,
      });

      // 6. Citation Verification
      const verSpan = telemetryCollector.startSpan({
        traceId,
        parentSpanId: rootSpan.spanId,
        requestId,
        name: 'citation_and_claim_verification',
      });
      brainEventBus.publish({
        type: 'verification.started',
        request_id: requestId,
        trace_id: traceId,
        span_id: verSpan.spanId,
        node_id: 'verifier',
        model_version: modelVer,
        status: 'running',
      });
      const citStart = performance.now();
      const { citations, failedCitationsCount } = buildVerifiedCitations({
        knowledgeHits: attributions,
        webResult,
        attachedFiles,
      });
      const citMs = Math.max(0.1, Math.round((performance.now() - citStart) * 100) / 100);
      brainEventBus.publish({
        type: 'citations.verified',
        request_id: requestId,
        trace_id: traceId,
        span_id: verSpan.spanId,
        node_id: 'verifier',
        model_version: modelVer,
        duration_ms: citMs,
        status: failedCitationsCount > 0 ? 'warning' : 'ok',
        details: {
          verifiedCount: citations.filter((c) => c.verified).length,
          failedCount: failedCitationsCount,
        },
      });
      causalStages.push({
        stageKey: 'citation_verification',
        category: 'orchestration',
        titleAr: 'التحقق من الاستشهادات',
        executed: true,
        durationMs: citMs,
        summary: `تحقق من ${citations.filter((c) => c.verified).length}/${citations.length} مرجعاً (مرفوض: ${failedCitationsCount})`,
      });

      // 7. Intelligent Arabic Response Synthesis
      const synStart = performance.now();
      const isFreshUntrained = !this.isGenerationQualified();
      const responseText = synthesizeIntelligentArabicResponse({
        analysis: questionAnalysis,
        nativeTransformerSample: decodedNative,
        isModelUntrained: isFreshUntrained,
        knowledgeHits: attributions,
        attachedFiles,
        webResult,
        citations,
        previousAssistantTurn,
      });
      const synMs = Math.max(0.1, Math.round((performance.now() - synStart) * 100) / 100);

      if (params.onToken && !abortController.signal.aborted) {
        const tokensOut = responseText.split(/(\s+)/);
        for (const piece of tokensOut) {
          if (piece) params.onToken(piece);
        }
      }

      causalStages.push({
        stageKey: 'response_synthesis',
        category: 'orchestration',
        titleAr: 'إنتاج الإجابة',
        executed: true,
        durationMs: synMs,
        summary: `تنسيق الإجابة بأسلوب (${questionAnalysis.responsePattern}) مع فصل طبقات المعرفة الخمس`,
      });

      // 8. Pre-Output Claim & Quality Validation
      const valStart = performance.now();
      const validationReport = validateAnswerQuality({
        query: params.message,
        answerText: responseText,
        citations,
        webResult,
        analysis: questionAnalysis,
        knowledgeHits: attributions,
        attachedFiles,
      });
      const valMs = Math.max(0.1, Math.round((performance.now() - valStart) * 100) / 100);
      verSpan.setAttributes({
        verification_status: validationReport.verificationStatus,
        estimated_confidence: validationReport.estimatedConfidence,
        claims_count: validationReport.claims.length,
        passed: validationReport.passed,
      });
      verSpan.end('OK');

      brainEventBus.publish({
        type: 'verification.completed',
        request_id: requestId,
        trace_id: traceId,
        span_id: verSpan.spanId,
        node_id: 'verifier',
        model_version: modelVer,
        duration_ms: valMs,
        status: validationReport.hasContradictions || !validationReport.passed ? 'warning' : 'ok',
        details: {
          verificationStatus: validationReport.verificationStatus,
          estimatedConfidence: validationReport.estimatedConfidence,
          claimsCount: validationReport.claims.length,
        },
      });
      brainEventBus.publish({
        type: 'answer.validated',
        request_id: requestId,
        trace_id: traceId,
        span_id: verSpan.spanId,
        node_id: 'verifier',
        model_version: modelVer,
        duration_ms: valMs,
        status: validationReport.passed ? 'ok' : 'warning',
        details: { passed: validationReport.passed, issuesCount: validationReport.issues.length },
      });
      causalStages.push({
        stageKey: 'answer_validation',
        category: 'orchestration',
        titleAr: 'فحص جودة الإجابة والادعاءات',
        executed: true,
        durationMs: valMs,
        summary: `${validationReport.verificationStatus} (${validationReport.estimatedConfidence}% ثقة تقديرية) · ${
          validationReport.passed ? 'اجتاز الفحص' : `${validationReport.issues.length} ملاحظة`
        }`,
      });

      this.qualityTracker.recordInteraction({
        validation: validationReport,
        citations,
        failedCitationsCount,
      });

      const sourceBreakdown: SourceOriginBreakdown = {
        A_internal_model: true,
        B_knowledge_base_count: attributions.length,
        C_user_files_count: attachedFiles.length,
        D_web_research_count: citations.filter((c) => c.sourceOrigin === 'D_web_research' && c.verified).length,
        E_inferred_analysis: true,
        note: 'يتم التمييز صراحة بين أوزان النموذج الداخلي (A) وقاعدة المعرفة الدائمة (B) وملفات المستخدم (C) والبحث الخارجي (D) والتحليل الاستنتاجي/نقص المعطيات (E).',
      };

      // 9. Persist Session & Memory (Database Write with explicit error reporting)
      const writeSpan = telemetryCollector.startSpan({
        traceId,
        parentSpanId: rootSpan.spanId,
        requestId,
        name: 'database_write',
        kind: 'CLIENT',
        attributes: { backend: this.storage.providerName },
      });
      const writeStart = performance.now();
      let persistenceStatus: PersistenceWriteStatus = {
        saved: true,
        backend: this.storage.providerName,
      };
      try {
        this.knowledgeAndMemory.appendSessionMessage(
          params.sessionId,
          {
            messageId: `msg_u_${Date.now()}`,
            role: 'user',
            content: params.message,
            modelVersion: modelVer,
            timestampUtc: new Date().toISOString(),
            tokenCount: promptIds.length,
            attachedFileNames: attachedFiles.map((f) => f.name),
            requestId,
          },
          params.message.slice(0, 60),
        );
        this.knowledgeAndMemory.appendSessionMessage(params.sessionId, {
          messageId: `msg_a_${Date.now() + 1}`,
          role: 'assistant',
          content: responseText,
          modelVersion: modelVer,
          timestampUtc: new Date().toISOString(),
          latencyMs: Math.max(1, Math.round((performance.now() - reqStarted) * 100) / 100),
          tokenCount: gen.generatedIds.length,
          attributions,
          citations,
          sourceBreakdown,
          questionAnalysis,
          validationReport,
          requestId,
        });
        this.knowledgeAndMemory.saveMemory(
          {
            sessionId: params.sessionId,
            role: 'user',
            content: params.message,
            modelVersion: modelVer,
            importance: attributions.length > 0 || shouldRunWeb ? 'high' : 'medium',
          },
          requestId,
        );
        const writeMs = Math.max(0.1, Math.round((performance.now() - writeStart) * 100) / 100);
        writeSpan.end('OK');
        brainEventBus.publish({
          type: 'database.write_completed',
          request_id: requestId,
          trace_id: traceId,
          span_id: writeSpan.spanId,
          node_id: 'database',
          model_version: modelVer,
          duration_ms: writeMs,
          status: 'ok',
          details: { backend: this.storage.providerName, saved: true },
        });
        causalStages.push({
          stageKey: 'database_write',
          category: 'orchestration',
          titleAr: 'الحفظ والتحقق في قاعدة البيانات',
          executed: true,
          durationMs: writeMs,
          summary: `تم حفظ الجلسة والذاكرة بنجاح في ${this.storage.providerName}`,
        });
      } catch (writeErr) {
        const writeMs = Math.max(0.1, Math.round((performance.now() - writeStart) * 100) / 100);
        const errMsg = writeErr instanceof Error ? writeErr.message : 'Database write failed';
        persistenceStatus = {
          saved: false,
          backend: this.storage.providerName,
          error: errMsg,
        };
        writeSpan.end('ERROR', errMsg);
        brainEventBus.publish({
          type: 'database.write_completed',
          request_id: requestId,
          trace_id: traceId,
          span_id: writeSpan.spanId,
          node_id: 'database',
          model_version: modelVer,
          duration_ms: writeMs,
          status: 'error',
          details: { backend: this.storage.providerName, saved: false, error: errMsg },
        });
        causalStages.push({
          stageKey: 'database_write',
          category: 'orchestration',
          titleAr: 'الحفظ والتحقق في قاعدة البيانات',
          executed: true,
          durationMs: writeMs,
          summary: `فشل الحفظ الفعلي: ${errMsg}`,
        });
      }

      const totalLatencyMs = Math.max(1, Math.round((performance.now() - reqStarted) * 100) / 100);
      const taskType: CognitiveExecutionPlan['taskType'] =
        attributions.length > 0 ? 'knowledge_qa' : 'arabic_generation';

      const causalTrace: RequestCausalTrace = {
        requestId,
        traceId,
        sessionId: params.sessionId,
        timestampUtc: new Date().toISOString(),
        modelVersion: modelVer,
        queryPreview: params.message.slice(0, 120),
        stages: causalStages,
        questionAnalysis,
        sourceBreakdown,
        citationsCount: citations.length,
        validationPassed: validationReport.passed,
        persistenceStatus,
        totalLatencyMs,
      };
      this.causalTraces.unshift(causalTrace);
      if (this.causalTraces.length > 100) this.causalTraces.length = 100;

      rootSpan.setAttributes({ total_latency_ms: totalLatencyMs, persisted: persistenceStatus.saved });
      rootSpan.end(persistenceStatus.saved ? 'OK' : 'ERROR', persistenceStatus.error);

      return {
        requestId,
        traceId,
        sessionId: params.sessionId,
        responseText,
        modelVersion: modelVer,
        tokenizerVersion: this.tokenizer.config.version,
        tokenCount: gen.generatedIds.length,
        promptTokenCount: promptIds.length,
        latencyMs: totalLatencyMs,
        attributions,
        citations,
        sourceBreakdown,
        questionAnalysis,
        validationReport,
        causalTrace,
        persistenceStatus,
        plan: {
          requestId,
          taskType,
          usedKnowledgeRetrieval: attributions.length > 0,
          usedMemoryCount: recentMemories.length,
          orchestrationSteps,
        },
        stoppedEarly: gen.stoppedEarly,
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Pipeline execution error';
      brainEventBus.publish({
        type: 'request.failed',
        request_id: requestId,
        trace_id: traceId,
        span_id: rootSpan.spanId,
        node_id: 'orchestrator',
        model_version: modelVer,
        status: 'error',
        details: { error: errMsg },
      });
      rootSpan.end('ERROR', errMsg);
      throw err;
    }
  }
}
