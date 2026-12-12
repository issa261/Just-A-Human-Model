import { Express, Request, Response } from 'express';
import os from 'os';
import {
  buildPersistenceModuleAudit,
  runLocalDisk9TestSuite,
  runMongoWire9TestSuite,
  ServerDatabaseHealthSummary,
} from './dbDiagnostics.ts';
import { DataAcquisitionManager, EtlSourceKind } from './ingestionManager.ts';
import { runArabicDataPipeline } from './native_model/arabicPipeline.ts';
import {
  buildVerifiedCitations,
  isValidHttpUrl,
  synthesizeIntelligentArabicResponse,
  verifyClaimAlignment,
} from './native_model/citationAndValidation.ts';
import { checkResourceCompatibility, NativeModelConfig } from './native_model/config.ts';
import { runArabicEvaluationBenchmark, runEnhanced15ScenarioSuite } from './native_model/evaluator.ts';
import { BrainEvent, brainEventBus } from './native_model/eventBus.ts';
import { analyzeUserQuestion } from './native_model/questionUnderstanding.ts';
import { JustAHumanRuntime } from './native_model/registryAndCognitive.ts';
import { redactSensitiveText, telemetryCollector } from './native_model/telemetry.ts';
import { TrainingConfig } from './native_model/trainer.ts';
import { TRUSTED_SOURCE_DOMAINS, TrustedSourceDomain } from './native_model/trustedSources.ts';

export interface SystemLogEntry {
  id: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  component: string;
  requestId?: string;
  message: string;
  timestampUtc: string;
}

export function registerNativeOsRoutes(
  app: Express,
  runtime: JustAHumanRuntime,
  ingestion: DataAcquisitionManager,
  validateExternalUrl: (u: string) => URL,
  readFirebaseConfig: () => { projectId?: string; firestoreDatabaseId?: string },
): void {
  const savedLogs = runtime.storage.readJson<SystemLogEntry[]>('logs', 'system_logs.json');
  const systemLogs: SystemLogEntry[] = Array.isArray(savedLogs) ? savedLogs.slice(0, 300) : [];
  let lastDbHealthCache: ServerDatabaseHealthSummary | null = null;

  const logEvent = (
    level: SystemLogEntry['level'],
    component: string,
    message: string,
    requestId?: string,
  ) => {
    systemLogs.unshift({
      id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      level,
      component,
      requestId,
      message: redactSensitiveText(message),
      timestampUtc: new Date().toISOString(),
    });
    if (systemLogs.length > 300) systemLogs.length = 300;
    try {
      runtime.storage.writeJson('logs', 'system_logs.json', systemLogs);
    } catch {
      // ignore disk log persistence error during startup/emergency
    }
  };

  logEvent('INFO', 'NativeTransformer', `Initialized ${runtime.activeModel.config.version} (${runtime.activeModel.parameterCount} params)`);

  // --- 1. DIRECT AI CHAT (Native Transformer Only, Streaming SSE + JSON) ---
  app.get('/api/chat', (_req, res) => {
    res.json({ sessions: runtime.knowledgeAndMemory.listSessions() });
  });

  app.get('/api/chat/:sessionId', (req, res) => {
    const session = runtime.knowledgeAndMemory.getSession(req.params.sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    res.json({ session });
  });

  app.post('/api/chat/:sessionId/stop', (req, res) => {
    const stopped = runtime.stopGeneration(req.params.sessionId);
    logEvent('INFO', 'DirectChat', `Stop generation signal sent for ${req.params.sessionId}: ${stopped}`);
    res.json({ stopped, sessionId: req.params.sessionId });
  });

  app.post('/api/chat/:sessionId/feedback', (req, res) => {
    const { messageId, rating, correction, prompt, originalResponse } = req.body as {
      messageId?: string;
      rating?: 'positive' | 'negative';
      correction?: string;
      prompt?: string;
      originalResponse?: string;
    };
    if (!messageId || !rating) {
      res.status(400).json({ error: 'messageId and rating are required.' });
      return;
    }
    const updated = runtime.knowledgeAndMemory.rateOrCorrectMessage(
      req.params.sessionId,
      messageId,
      rating,
      correction,
    );
    const curated = runtime.trainer.addFeedbackToCurationQueue({
      prompt: prompt || '',
      originalResponse: originalResponse || '',
      correctedResponse: correction || originalResponse || '',
      rating,
      modelVersion: runtime.activeModel.config.version,
    });
    logEvent('INFO', 'ContinuousLearning', `Queued feedback ${curated.id} (${rating}) for review`);
    res.json({ updated, curated });
  });

  app.post('/api/chat', async (req: Request, res: Response) => {
    const { sessionId, message, stream, sampling, useKnowledge, useWebResearch, attachedFiles, simulateOffline } = req.body as {
      sessionId?: string;
      message?: string;
      stream?: boolean;
      sampling?: {
        maxNewTokens?: number;
        temperature?: number;
        topK?: number;
        topP?: number;
        repetitionPenalty?: number;
      };
      useKnowledge?: boolean;
      useWebResearch?: boolean;
      simulateOffline?: boolean;
      attachedFiles?: Array<{ name: string; content: string }>;
    };

    const cleanMsg = typeof message === 'string' ? message.trim().slice(0, 4000) : '';
    if (!cleanMsg) {
      res.status(400).json({ error: 'Message text is required.' });
      return;
    }
    const sid = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : `sess_${Date.now()}`;

    if (stream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders();

      try {
        const result = await runtime.executeDirectChatAsync({
          sessionId: sid,
          message: cleanMsg,
          attachedFiles,
          sampling,
          useKnowledge,
          useWebResearch,
          simulateOffline,
          validateUrlFn: validateExternalUrl,
          onToken: (tokenText) => {
            res.write(`event: token\ndata: ${JSON.stringify({ token: tokenText })}\n\n`);
          },
        });
        logEvent(
          'INFO',
          'DirectChat',
          `Generated ${result.tokenCount} tokens + ${result.citations.length} citations in ${result.latencyMs}ms`,
          result.requestId,
        );
        res.write(`event: complete\ndata: ${JSON.stringify(result)}\n\n`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Native generation failed.';
        logEvent('ERROR', 'DirectChat', msg);
        res.write(`event: error\ndata: ${JSON.stringify({ error: msg })}\n\n`);
      } finally {
        res.end();
      }
      return;
    }

    try {
      const result = await runtime.executeDirectChatAsync({
        sessionId: sid,
        message: cleanMsg,
        attachedFiles,
        sampling,
        useKnowledge,
        useWebResearch,
        simulateOffline,
        validateUrlFn: validateExternalUrl,
      });
      logEvent(
        'INFO',
        'DirectChat',
        `Generated ${result.tokenCount} tokens + ${result.citations.length} citations in ${result.latencyMs}ms`,
        result.requestId,
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Native generation failed.';
      logEvent('ERROR', 'DirectChat', msg);
      res.status(500).json({ error: msg });
    }
  });

  // --- 2. MODELS, ARCHITECTURE & REGISTRY ---
  app.get('/api/models', (_req, res) => {
    res.json({
      activeVersion: runtime.activeModel.config.version,
      models: runtime.registry,
    });
  });

  app.get('/api/models/active', (_req, res) => {
    const cfg = runtime.activeModel.config;
    res.json({
      modelId: cfg.modelId,
      version: cfg.version,
      config: cfg,
      parameterCount: runtime.activeModel.parameterCount,
      weightsSha256: runtime.activeModel.computeWeightsSha256(),
      tokenizerVersion: runtime.tokenizer.config.version,
      tokenizerVocabHash: runtime.tokenizer.vocabHash,
      compatibility: checkResourceCompatibility(cfg),
      trainingStatus: runtime.trainer.status,
    });
  });

  app.post('/api/models/estimate', (req, res) => {
    const cfg = req.body as NativeModelConfig;
    res.json(checkResourceCompatibility(cfg));
  });

  app.post('/api/models/initialize', (req, res) => {
    try {
      const result = runtime.initializeNewVersion(req.body as Partial<NativeModelConfig>);
      logEvent('INFO', 'ModelRegistry', `Initialized new version ${result.entry.version} (${result.entry.parameterCount} params)`);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to initialize model version.';
      logEvent('ERROR', 'ModelRegistry', msg);
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/models/approve', (req, res) => {
    try {
      const { version } = req.body as { version?: string };
      if (!version) throw new Error('Model version is required.');
      const entry = runtime.approveVersion(version);
      logEvent('INFO', 'ModelRegistry', `Approved model version ${version}`);
      res.json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed.' });
    }
  });

  app.post('/api/models/deploy', (req, res) => {
    try {
      const { version } = req.body as { version?: string };
      if (!version) throw new Error('Model version is required.');
      const entry = runtime.deployVersion(version);
      logEvent('INFO', 'ModelRegistry', `Deployed model version ${version}`);
      res.json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Deployment failed.' });
    }
  });

  app.post('/api/models/rollback', (_req, res) => {
    try {
      const entry = runtime.rollbackToPrevious();
      logEvent('WARN', 'ModelRegistry', `Rolled back active model to ${entry.version}`);
      res.json({ entry });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback failed.' });
    }
  });

  // --- 3. ARABIC TOKENIZER ---
  app.get('/api/tokenizer', (_req, res) => {
    res.json({
      config: runtime.tokenizer.config,
      vocabSize: runtime.tokenizer.vocab.length,
      vocabHash: runtime.tokenizer.vocabHash,
      sampleVocab: runtime.tokenizer.vocab.slice(0, 60),
      mergesCount: runtime.tokenizer.merges.length,
    });
  });

  app.post('/api/tokenizer/train', (req, res) => {
    // The active model's embedding rows are bound to this tokenizer fingerprint.
    // Mutating the vocabulary in place would silently remap token IDs to old weights.
    res.status(409).json({
      error: 'Tokenizer is immutable after model initialization. Create and train a new model version with a matching tokenizer instead.',
      activeTokenizerHash: runtime.tokenizer.vocabHash,
      activeModelVersion: runtime.activeModel.config.version,
    });
    return;

    const { corpusTexts, targetVocabSize, preserveDiacritics, normalizeAlef } = req.body as {
      corpusTexts?: string[];
      targetVocabSize?: number;
      preserveDiacritics?: boolean;
      normalizeAlef?: boolean;
    };
    const texts = Array.isArray(corpusTexts) && corpusTexts.length > 0
      ? corpusTexts
      : ['مرحبا بالعالم العربي ونماذج الذكاء الاصطناعي الأصيلة.'];
    if (preserveDiacritics !== undefined) runtime.tokenizer.config.preserveDiacritics = preserveDiacritics;
    if (normalizeAlef !== undefined) runtime.tokenizer.config.normalizeAlef = normalizeAlef;
    runtime.tokenizer.train(texts, targetVocabSize ?? runtime.tokenizer.config.targetVocabSize);
    runtime.storage.writeJson('tokenizers', 'active_tokenizer.json', runtime.tokenizer.serialize());
    logEvent('INFO', 'ArabicTokenizer', `Trained vocabulary (${runtime.tokenizer.vocab.length} tokens, hash=${runtime.tokenizer.vocabHash})`);
    res.json({
      vocabSize: runtime.tokenizer.vocab.length,
      vocabHash: runtime.tokenizer.vocabHash,
      mergesCount: runtime.tokenizer.merges.length,
    });
  });

  app.post('/api/tokenizer/test', (req, res) => {
    const { text } = req.body as { text?: string };
    const sample = typeof text === 'string' ? text : '';
    const ids = runtime.tokenizer.encode(sample, true, true);
    const decoded = runtime.tokenizer.decode(ids, false);
    const tokens = ids.map((id) => ({ id, token: runtime.tokenizer.vocab[id] ?? '<unk>' }));
    const efficiency = runtime.tokenizer.measureEfficiency(sample);
    res.json({ ids, decoded, tokens, efficiency });
  });

  // --- 4. NEURAL BRAIN EVENTS, OTEL TELEMETRY & LIVE SSE STREAM ---
  app.get('/api/brain/events', (req, res) => {
    const requestId = typeof req.query.request_id === 'string' ? req.query.request_id : undefined;
    const sinceSeq = Number(req.query.since_seq);
    if (Number.isFinite(sinceSeq) && sinceSeq > 0) {
      res.json({
        events: brainEventBus.getEventsSince(sinceSeq, requestId, 200),
        latestSeq: brainEventBus.getLatestSeq(),
      });
      return;
    }
    res.json({
      events: brainEventBus.getEvents(requestId, 200),
      latestSeq: brainEventBus.getLatestSeq(),
    });
  });

  app.get('/api/brain/telemetry', (req, res) => {
    const requestId = typeof req.query.request_id === 'string' ? req.query.request_id : undefined;
    const traces = telemetryCollector.getRecentTraces(25);
    res.json({
      traces: requestId ? traces.filter((t) => t.requestId === requestId) : traces,
      spansForRequest: requestId ? telemetryCollector.getSpansByRequest(requestId) : [],
    });
  });

  app.get('/api/brain/snapshot', (_req, res) => {
    const cfg = runtime.activeModel.config;
    const recentEvents = brainEventBus.getEvents(undefined, 300);
    const layerStats = runtime.activeModel.blocks.map((block) => {
      const lastEvt = recentEvents.find(
        (e) => e.type === 'transformer.layer.completed' && e.layer === block.layerIndex,
      );
      return {
        layerIndex: block.layerIndex,
        moduleName: `TransformerBlock_${block.layerIndex}`,
        type: 'CausalMultiHeadAttention + SwiGLU + RMSNorm + RoPE',
        hiddenDim: cfg.hiddenDim,
        numHeads: cfg.numHeads,
        headDim: Math.floor(cfg.hiddenDim / cfg.numHeads),
        ffnDim: cfg.ffnDim,
        status: lastEvt ? (lastEvt.status === 'error' ? 'error' : 'active') : 'ready',
        lastDurationMs: lastEvt?.duration_ms ?? null,
        attnNormMs: typeof lastEvt?.details?.attnNormMs === 'number' ? lastEvt.details.attnNormMs : null,
        attentionMs: typeof lastEvt?.details?.attentionMs === 'number' ? lastEvt.details.attentionMs : null,
        ffnMs: typeof lastEvt?.details?.ffnMs === 'number' ? lastEvt.details.ffnMs : null,
        lastTokens: lastEvt?.tokens_processed ?? null,
        kvCacheLen: typeof lastEvt?.details?.kvCacheLen === 'number' ? lastEvt.details.kvCacheLen : null,
        opCountEstimate:
          typeof lastEvt?.details?.opCountEstimate === 'number' ? lastEvt.details.opCountEstimate : null,
        tensorShapes:
          lastEvt?.details?.tensorShapes && typeof lastEvt.details.tensorShapes === 'object'
            ? (lastEvt.details.tensorShapes as Record<string, string>)
            : null,
        attentionEntropy:
          typeof lastEvt?.details?.attentionEntropy === 'number'
            ? lastEvt.details.attentionEntropy
            : null,
        residualNorm:
          typeof lastEvt?.details?.residualNorm === 'number'
            ? lastEvt.details.residualNorm
            : null,
        lastRequestId: lastEvt?.request_id ?? null,
        lastTraceId: lastEvt?.trace_id ?? null,
        lastTimestamp: lastEvt?.timestamp ?? null,
      };
    });

    const lastEmb = recentEvents.find((e) => e.type === 'embedding.completed');
    const lastGen = recentEvents.find((e) => e.type === 'generation.completed');
    const lastLmHead = recentEvents.find((e) => e.type === 'lm_head.completed');
    const lastSampling = recentEvents.find((e) => e.type === 'sampling.completed');
    const lastDetok = recentEvents.find((e) => e.type === 'detokenization.completed');
    const lastRet = recentEvents.find((e) => e.type === 'retrieval.completed');
    const lastMem = recentEvents.find((e) => e.type === 'memory.saved');
    const lastTok = recentEvents.find((e) => e.type === 'tokenizer.completed');
    const lastDbRead = recentEvents.find((e) => e.type === 'database.read_completed');
    const lastDbWrite = recentEvents.find((e) => e.type === 'database.write_completed');

    res.json({
      modelVersion: cfg.version,
      parameterCount: runtime.activeModel.parameterCount,
      tokenizerVersion: runtime.tokenizer.config.version,
      latestSeq: brainEventBus.getLatestSeq(),
      lastRequestId: runtime.causalTraces[0]?.requestId ?? lastGen?.request_id ?? null,
      lastTraceId: runtime.causalTraces[0]?.traceId ?? lastGen?.trace_id ?? null,
      embeddingNode: {
        moduleName: 'TokenEmbedding + RoPE',
        vocabSize: cfg.vocabSize,
        hiddenDim: cfg.hiddenDim,
        outputShape:
          typeof lastEmb?.details?.outputShape === 'string' ? lastEmb.details.outputShape : null,
        lastDurationMs: lastEmb?.duration_ms ?? null,
        lastTokens: lastEmb?.tokens_processed ?? null,
      },
      layers: layerStats,
      lmHeadNode: {
        moduleName: 'FinalRMSNorm + LMHead + Sampler + Detokenizer',
        vocabSize: cfg.vocabSize,
        tiedEmbeddings: cfg.tieEmbeddings,
        logitsShape:
          typeof lastLmHead?.details?.logitsShape === 'string' ? lastLmHead.details.logitsShape : null,
        samplingDurationMs: lastSampling?.duration_ms ?? null,
        detokDurationMs: lastDetok?.duration_ms ?? null,
        lastDurationMs: lastGen?.duration_ms ?? null,
        lastTokens: lastGen?.tokens_processed ?? null,
      },
      cognitiveStatus: {
        tokenizer: lastTok?.timestamp ?? null,
        retrieval: lastRet?.timestamp ?? null,
        memory: lastMem?.timestamp ?? null,
        generation: lastGen?.timestamp ?? null,
        databaseRead: lastDbRead?.timestamp ?? null,
        databaseWrite: lastDbWrite?.timestamp ?? null,
        databaseWriteOk: lastDbWrite ? lastDbWrite.status !== 'error' : null,
        knowledgeDocs: runtime.knowledgeAndMemory.getDocuments().length,
        knowledgeChunks: runtime.knowledgeAndMemory.getChunkCount(),
        memoriesCount: runtime.knowledgeAndMemory.listMemories().length,
        registryCount: runtime.registry.length,
        trainingState: runtime.trainer.status.state,
      },
      latestPlan: runtime.knowledgeAndMemory.listSessions()[0]?.messages.slice(-1)[0] ?? null,
    });
  });

  app.get('/api/brain/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const headerLastId = Number(req.headers['last-event-id']);
    const querySinceSeq = Number(req.query.since_seq);
    const sinceSeq =
      Number.isFinite(querySinceSeq) && querySinceSeq > 0
        ? querySinceSeq
        : Number.isFinite(headerLastId) && headerLastId > 0
          ? headerLastId
          : 0;

    if (sinceSeq > 0) {
      const missed = brainEventBus.getEventsSince(sinceSeq, undefined, 200);
      for (const evt of missed) {
        res.write(`id: ${evt.seq}\ndata: ${JSON.stringify(evt)}\n\n`);
      }
    }

    const listener = (evt: BrainEvent) => {
      res.write(`id: ${evt.seq}\ndata: ${JSON.stringify(evt)}\n\n`);
    };
    brainEventBus.on('brain_event', listener);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      brainEventBus.off('brain_event', listener);
    });
  });

  // --- 5. TRAINING STUDIO & CONTINUOUS LEARNING ---
  app.get('/api/training/status', (_req, res) => {
    res.json({
      status: runtime.trainer.status,
      checkpoints: runtime.storage.listFiles('checkpoints'),
    });
  });

  app.post('/api/training/start', (req, res) => {
    try {
      const body = req.body as {
        corpusTexts?: string[];
        config?: Partial<TrainingConfig>;
      };
      const defaultDocs = runtime.knowledgeAndMemory.getDocuments().map((d) => d.content);
      const texts =
        Array.isArray(body.corpusTexts) && body.corpusTexts.length > 0
          ? body.corpusTexts
          : defaultDocs.length > 0
            ? defaultDocs
            : ['نموذج جاست هيومان العربي الأصلي يعمل على معمارية ترانسفورمر.'];

      const report = runArabicDataPipeline(
        texts.map((t) => ({ text: t, source: 'training_studio' })),
        runtime.tokenizer,
      );

      const trainTexts = report.documents.filter((d) => d.split === 'train').map((d) => d.text);
      const valTexts = report.documents.filter((d) => d.split === 'validation').map((d) => d.text);

      const trainConfig: TrainingConfig = {
        mode: body.config?.mode ?? 'instruction_tuning',
        epochs: Math.min(20, Math.max(1, body.config?.epochs ?? 4)),
        learningRate: body.config?.learningRate ?? 0.002,
        weightDecay: body.config?.weightDecay ?? 0.01,
        gradClipNorm: body.config?.gradClipNorm ?? 1.0,
        gradientAccumSteps: Math.max(1, body.config?.gradientAccumSteps ?? 1),
        checkpointEverySteps: Math.max(1, body.config?.checkpointEverySteps ?? 5),
        datasetVersion: report.datasetVersion,
      };

      // Invalidate any previous approval before weights begin changing.
      const activeEntryBeforeTraining = runtime.registry.find(
        (r) => r.version === runtime.activeModel.config.version,
      );
      if (activeEntryBeforeTraining) {
        activeEntryBeforeTraining.trainingQualified = false;
        activeEntryBeforeTraining.trainingRunId = null;
        activeEntryBeforeTraining.evaluationReport = null;
        activeEntryBeforeTraining.status = 'Training';
        runtime.saveRegistry();
      }

      const job = runtime.trainer.startTraining(
        runtime.activeModel,
        runtime.tokenizer,
        runtime.storage,
        trainTexts.length > 0 ? trainTexts : texts,
        valTexts,
        trainConfig,
        undefined,
        (finalStatus) => {
          const activeEntry = runtime.registry.find(
            (r) => r.version === runtime.activeModel.config.version,
          );
          if (activeEntry) {
            const qualified =
              finalStatus.state === 'completed' &&
              report.acceptedCount >= 3 &&
              report.totalTokens >= 256 &&
              valTexts.length > 0 &&
              Number.isFinite(finalStatus.lastLoss) &&
              Number.isFinite(finalStatus.lastValLoss);
            activeEntry.trainingQualified = qualified;
            activeEntry.trainingRunId = qualified ? finalStatus.runId : null;
            activeEntry.evaluationReport = null;
            activeEntry.weightsSha256 = runtime.activeModel.computeWeightsSha256();
            activeEntry.datasetVersions = Array.from(
              new Set([...activeEntry.datasetVersions, trainConfig.datasetVersion]),
            );
            activeEntry.checkpointUri = runtime.storage.writeJson(
              'models',
              `${activeEntry.version}.json`,
              runtime.activeModel.serializeWeights(),
            );
            activeEntry.status = qualified ? 'Experimental' : 'Initialized';
            runtime.saveRegistry();
          }
          logEvent('INFO', 'TrainingEngine', `Training ${finalStatus.state} (loss=${finalStatus.lastLoss})`);
        },
      );

      logEvent('INFO', 'TrainingEngine', `Started ${trainConfig.mode} run ${job.runId} (${job.totalSteps} steps)`);
      res.json({ status: job, datasetReport: report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start training.' });
    }
  });

  app.post('/api/training/stop', (_req, res) => {
    const status = runtime.trainer.stopTraining();
    logEvent('WARN', 'TrainingEngine', `Training paused/stopped at step ${status.currentStep}`);
    res.json({ status });
  });

  app.post('/api/training/resume', (_req, res) => {
    try {
      const status = runtime.trainer.resumeTraining(
        runtime.activeModel,
        runtime.tokenizer,
        runtime.storage,
      );
      logEvent('INFO', 'TrainingEngine', `Resumed training run ${status.runId}`);
      res.json({ status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cannot resume training.' });
    }
  });

  app.get('/api/training/curation', (_req, res) => {
    res.json({ queue: runtime.trainer.curationQueue });
  });

  app.post('/api/training/curate', (req, res) => {
    const { id, action } = req.body as { id?: string; action?: 'approve' | 'reject' };
    const item = runtime.trainer.curationQueue.find((q) => q.id === id);
    if (!item) {
      res.status(404).json({ error: 'Curation item not found.' });
      return;
    }
    item.reviewStatus = action === 'approve' ? 'approved_for_dataset' : 'rejected';
    if (action === 'approve') {
      runtime.storage.writeJson('datasets/raw', `curated_${item.id}.json`, item);
    }
    res.json({ item });
  });

  // --- 6. DATASETS & ARABIC PIPELINE ---
  app.get('/api/datasets', (_req, res) => {
    res.json({
      raw: runtime.storage.listFiles('datasets/raw'),
      processed: runtime.storage.listFiles('datasets/processed'),
      evaluation: runtime.storage.listFiles('datasets/evaluation'),
    });
  });

  app.post('/api/datasets/upload', (req, res) => {
    const { name, texts, source, license } = req.body as {
      name?: string;
      texts?: string[];
      source?: string;
      license?: string;
    };
    if (!Array.isArray(texts) || texts.length === 0) {
      res.status(400).json({ error: 'texts array is required.' });
      return;
    }
    const report = runArabicDataPipeline(
      texts.map((t) => ({ text: t, source: source || name || 'uploaded', license: license || 'internal' })),
      runtime.tokenizer,
    );
    const uri = runtime.storage.writeJson('datasets/processed', `${report.datasetVersion}.json`, report);
    logEvent('INFO', 'ArabicDataPipeline', `Processed ${report.acceptedCount}/${report.totalInputCount} docs (${report.totalTokens} tokens)`);
    res.json({ uri, report });
  });

  app.post('/api/datasets/process-arabic', (req, res) => {
    const { rawTexts, policy } = req.body as {
      rawTexts?: string[];
      policy?: Record<string, unknown>;
    };
    if (!Array.isArray(rawTexts) || rawTexts.length === 0) {
      res.status(400).json({ error: 'rawTexts array is required.' });
      return;
    }
    const report = runArabicDataPipeline(
      rawTexts.map((t) => ({ text: t })),
      runtime.tokenizer,
      policy,
    );
    runtime.storage.writeJson('datasets/processed', `${report.datasetVersion}.json`, report);
    res.json({ report });
  });

  // --- 7. INGESTION WORKBENCH (12 SOURCES) ---
  app.get('/api/ingestion/status', (_req, res) => {
    res.json({
      current: ingestion.currentJob,
      history: ingestion.history,
    });
  });

  app.post('/api/ingestion/stop', (_req, res) => {
    res.json({ stopped: ingestion.stop() });
  });

  app.post('/api/ingestion/start', async (req, res) => {
    try {
      const { sourceKind, sourceLabel, payload, url, timeoutSec } = req.body as {
        sourceKind?: EtlSourceKind;
        sourceLabel?: string;
        payload?: unknown;
        url?: string;
        timeoutSec?: number;
      };
      if (!sourceKind) {
        res.status(400).json({ error: 'sourceKind is required.' });
        return;
      }
      const result = await ingestion.runPipeline({
        sourceKind,
        sourceLabel: sourceLabel || sourceKind,
        payload,
        url,
        timeoutSec,
        validateUrlFn: validateExternalUrl,
      });
      logEvent('INFO', 'ETLWorkbench', `Ingested ${result.cleanedRecords.length} records via ${sourceKind}`);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ingestion failed.';
      logEvent('ERROR', 'ETLWorkbench', msg);
      res.status(400).json({ error: msg, current: ingestion.currentJob });
    }
  });

  // --- 8. PERMANENT KNOWLEDGE & LONG-TERM MEMORY ---
  app.get('/api/knowledge/documents', (_req, res) => {
    res.json({
      documents: runtime.knowledgeAndMemory.getDocuments(),
      chunkCount: runtime.knowledgeAndMemory.getChunkCount(),
    });
  });

  app.post('/api/knowledge/documents', (req, res) => {
    const { title, source, sourceVersion, content } = req.body as {
      title?: string;
      source?: string;
      sourceVersion?: string;
      content?: string;
    };
    if (!title?.trim() || !content?.trim()) {
      res.status(400).json({ error: 'title and content are required.' });
      return;
    }
    const doc = runtime.knowledgeAndMemory.ingestKnowledgeDocument({
      title: title.trim(),
      source: source?.trim() || 'manual:knowledge',
      sourceVersion,
      content: content.trim(),
    });
    logEvent('INFO', 'KnowledgeEngine', `Indexed knowledge document ${doc.docId} (${doc.chunkCount} chunks)`);
    res.json({ document: doc });
  });

  app.post('/api/knowledge/search', (req, res) => {
    const { query, topK } = req.body as { query?: string; topK?: number };
    if (!query?.trim()) {
      res.status(400).json({ error: 'query is required.' });
      return;
    }
    const hits = runtime.knowledgeAndMemory.hybridSearch(
      query.trim(),
      Math.min(15, Math.max(1, topK ?? 5)),
      `rag_${Date.now()}`,
      runtime.activeModel.config.version,
    );
    res.json({ hits });
  });

  app.get('/api/memory', (req, res) => {
    const sessionId = typeof req.query.session_id === 'string' ? req.query.session_id : undefined;
    res.json({
      memories: runtime.knowledgeAndMemory.listMemories(sessionId),
      sessionsCount: runtime.knowledgeAndMemory.listSessions().length,
    });
  });

  app.delete('/api/memory/:memoryId', (req, res) => {
    const deleted = runtime.knowledgeAndMemory.deleteMemory(req.params.memoryId);
    res.json({ deleted });
  });

  // --- 9. EVALUATION LAB ---
  app.get('/api/evaluation/reports', (_req, res) => {
    res.json({ reports: runtime.evalReports });
  });

  app.post('/api/evaluation/run', (_req, res) => {
    const prev = runtime.evalReports[0] ?? null;
    const report = runArabicEvaluationBenchmark(
      runtime.activeModel,
      runtime.tokenizer,
      runtime.knowledgeAndMemory,
      runtime.storage,
      prev,
    );
    runtime.evalReports.unshift(report);
    runtime.storage.writeJson('reports', 'all_reports.json', runtime.evalReports);

    const activeEntry = runtime.registry.find((r) => r.version === runtime.activeModel.config.version);
    if (activeEntry) {
      activeEntry.evaluationReport = report;
      if (activeEntry.status === 'Initialized' || activeEntry.status === 'Experimental') {
        activeEntry.status = 'Evaluated';
      }
      runtime.saveRegistry();
    }

    logEvent('INFO', 'EvaluationLab', `Benchmark ${report.reportId}: score=${report.overallScore}%, PPL=${report.avgPerplexity}`);
    res.json({ report });
  });

  // --- 10. CLOUD, DATABASE INTEGRITY, SYSTEM HEALTH, METRICS, LOGS & SECURITY ---
  const buildServerDbHealth = async (): Promise<ServerDatabaseHealthSummary> => {
    const fb = readFirebaseConfig();
    const projectId = fb.projectId || process.env.FIRESTORE_PROJECT_ID || 'glowing-velocity-6v8b6';
    const firestoreDatabaseId = fb.firestoreDatabaseId || process.env.NEXUS_DB_NAME || 'intelligence-core';
    const localStorage = await runLocalDisk9TestSuite(runtime.storage, runtime.storage.rootDir);
    const mongoWire = await runMongoWire9TestSuite(process.env.MONGODB_URI, firestoreDatabaseId);

    let overallServerStatus = localStorage.status;
    if (mongoWire.configured && mongoWire.status !== 'Connected') {
      overallServerStatus = localStorage.status === 'Connected' ? 'Degraded' : localStorage.status;
    }

    const summary: ServerDatabaseHealthSummary = {
      overallServerStatus,
      localStorage,
      mongoWire,
      firebaseServerConfig: {
        projectId,
        firestoreDatabaseId,
        clientConfigPresent: Boolean(fb.projectId && fb.firestoreDatabaseId),
        adminCredentialsConfigured: Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS),
        firestoreMode: 'Firestore Enterprise (Native Client SDK + Optional MongoDB Wire)',
        note: process.env.GOOGLE_APPLICATION_CREDENTIALS
          ? 'بيانات اعتماد الخدمة مضبوطة على الخادم؛ يتم فحص Firestore Client SDK مباشرة من المتصفح عند تسجيل الدخول.'
          : 'GOOGLE_APPLICATION_CREDENTIALS غير مضبوط على الخادم؛ يعمل Firestore Enterprise عبر مصادقة المستخدم في الواجهة (Firebase Client SDK) مع مجموعة db_diagnostics المعزولة.',
      },
      generatedAtUtc: new Date().toISOString(),
    };
    lastDbHealthCache = summary;
    return summary;
  };

  app.get('/api/database/health', async (_req, res) => {
    const summary = lastDbHealthCache ?? (await buildServerDbHealth());
    res.json(summary);
  });

  app.post('/api/database/diagnostics/run', async (_req, res) => {
    const summary = await buildServerDbHealth();
    logEvent(
      summary.overallServerStatus === 'Connected' ? 'INFO' : 'WARN',
      'DatabaseDiagnostics',
      `9-Test Suite completed: Local=${summary.localStorage.status} (${summary.localStorage.passedCount}/${summary.localStorage.totalTests}), MongoWire=${summary.mongoWire.status}`,
    );
    res.json(summary);
  });

  app.get('/api/database/audit', (_req, res) => {
    const fb = readFirebaseConfig();
    const sessions = runtime.knowledgeAndMemory.listSessions();
    const memories = runtime.knowledgeAndMemory.listMemories();
    const docs = runtime.knowledgeAndMemory.getDocuments();
    const modules = buildPersistenceModuleAudit({
      storage: runtime.storage,
      sessionsCount: sessions.length,
      sessionsUpdatedAt: sessions[0]?.updatedAtUtc ?? null,
      memoriesCount: memories.length,
      memoriesUpdatedAt: memories[0]?.createdAtUtc ?? null,
      docsCount: docs.length,
      docsUpdatedAt: docs[0]?.acquiredAtUtc ?? null,
      chunksCount: runtime.knowledgeAndMemory.getChunkCount(),
      registryCount: runtime.registry.length,
      checkpointsCount: runtime.storage.listFiles('checkpoints').length,
      sourcesCount: runtime.trustedSources.listSources().length,
      evalReportsCount: runtime.evalReports.length + runtime.enhancedSuiteReports.length,
      logsCount: systemLogs.length,
      firestoreProjectId: fb.projectId || process.env.FIRESTORE_PROJECT_ID || 'glowing-velocity-6v8b6',
      firestoreDbId: fb.firestoreDatabaseId || process.env.NEXUS_DB_NAME || 'intelligence-core',
    });
    res.json({ modules, auditedAtUtc: new Date().toISOString() });
  });

  app.get('/api/cloud/status', (_req, res) => {
    const fb = readFirebaseConfig();
    res.json({
      projectId: fb.projectId || process.env.FIRESTORE_PROJECT_ID || 'glowing-velocity-6v8b6',
      targetBrandProject: 'justahumanmdel',
      firestoreDatabaseId: fb.firestoreDatabaseId || process.env.NEXUS_DB_NAME || 'intelligence-core',
      firestoreMode: 'Firestore Enterprise (Native + MongoDB Wire Protocol)',
      mongodbUriConfigured: Boolean(process.env.MONGODB_URI),
      gcpCredentialsConfigured: Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS),
      storageProvider: runtime.storage.providerName,
      storageBuckets: runtime.storage.getStats(),
      gpuAvailable: false,
      gpuNote: 'Host environment runs 2 x86_64 CPU cores without attached GPU/TPU; heavy pretraining jobs require Vertex AI / Compute Engine GPU.',
      timestampUtc: new Date().toISOString(),
    });
  });

  app.get('/api/system/health', (_req, res) => {
    res.json({
      status: 'healthy',
      modelVersion: runtime.activeModel.config.version,
      parameterCount: runtime.activeModel.parameterCount,
      uptimeSeconds: Math.round(process.uptime()),
      timestampUtc: new Date().toISOString(),
    });
  });

  app.get('/api/system/metrics', (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      hostTotalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
      hostFreeRamMb: Math.round(os.freemem() / (1024 * 1024)),
      processRssMb: Math.round((mem.rss / (1024 * 1024)) * 100) / 100,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 100) / 100,
      cpuCount: os.cpus().length,
      loadAvg: os.loadavg(),
      documentsCount: runtime.knowledgeAndMemory.getDocuments().length,
      chunksCount: runtime.knowledgeAndMemory.getChunkCount(),
      sessionsCount: runtime.knowledgeAndMemory.listSessions().length,
      memoriesCount: runtime.knowledgeAndMemory.listMemories().length,
      registryCount: runtime.registry.length,
      trainingState: runtime.trainer.status.state,
    });
  });

  app.get('/api/system/logs', (_req, res) => {
    res.json({ logs: systemLogs });
  });

  app.get('/api/security/status', (_req, res) => {
    res.json({
      roles: ['Administrator', 'Developer', 'Researcher', 'Data Manager', 'Viewer'],
      firestoreRulesEnforced: true,
      ssrfProtectionEnabled: true,
      operatorInjectionGuardEnabled: true,
      secretsExposedInClient: false,
      untrustedWebExecutionBlocked: true,
      rateLimitActive: true,
      auditLogEntries: systemLogs.length,
    });
  });

  // --- 11. OVERVIEW SUMMARY (12 BACKEND KPIS) ---
  app.get('/api/overview/summary', (_req, res) => {
    const activeEntry = runtime.registry.find((r) => r.deploymentStatus === 'active');
    const docs = runtime.knowledgeAndMemory.getDocuments();
    const sessions = runtime.knowledgeAndMemory.listSessions();
    const searchTelemetry = runtime.webResearch.getTelemetry();
    const sourceMetrics = runtime.trustedSources.getSourceMetrics();
    const fb = readFirebaseConfig();
    const latestDocTimestamp = docs.reduce<string | null>((latest, d) => {
      if (!latest || d.acquiredAtUtc > latest) return d.acquiredAtUtc;
      return latest;
    }, null);
    const recentAlerts = systemLogs.filter((l) => l.level === 'WARN' || l.level === 'ERROR').slice(0, 6);

    res.json({
      modelStatus: activeEntry?.status ?? 'Deployed',
      activeModelVersion: runtime.activeModel.config.version,
      modelTrained: Boolean(activeEntry?.trainingRunId),
      chatEngineStatus: 'operational',
      searchEngineStatus: searchTelemetry.lastStatus === 'offline' ? 'offline' : 'ready',
      searchApiKeyConfigured: searchTelemetry.apiKeySearchConfigured,
      knowledgeBaseStatus: docs.length > 0 ? 'indexed' : 'empty',
      indexedSourcesCount: sourceMetrics.totalSources,
      enabledSourcesCount: sourceMetrics.enabledSources,
      documentsCount: docs.length,
      chunksCount: runtime.knowledgeAndMemory.getChunkCount(),
      conversationsCount: sessions.length,
      lastKnowledgeUpdateUtc: latestDocTimestamp,
      lastSearchAtUtc: searchTelemetry.lastSearchAtUtc,
      lastSearchQuery: searchTelemetry.lastQuery,
      cloudStatus: {
        projectId: fb.projectId || process.env.FIRESTORE_PROJECT_ID || 'glowing-velocity-6v8b6',
        firestoreDatabaseId: fb.firestoreDatabaseId || process.env.NEXUS_DB_NAME || 'intelligence-core',
        gcpCredentialsConfigured: Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS),
        mongodbUriConfigured: Boolean(process.env.MONGODB_URI),
      },
      recentAlerts,
      recentAlertsCount: recentAlerts.length,
    });
  });

  // --- 12. CAUSAL EXECUTION TRACES (NEURAL BRAIN) ---
  app.get('/api/brain/traces', (_req, res) => {
    res.json({ traces: runtime.causalTraces.slice(0, 40) });
  });

  app.get('/api/brain/trace/:requestId', (req, res) => {
    const trace = runtime.causalTraces.find((t) => t.requestId === req.params.requestId);
    if (!trace) {
      res.status(404).json({ error: 'Causal trace not found for this requestId.' });
      return;
    }
    res.json({ trace });
  });

  // --- 13. TRUSTED KNOWLEDGE SOURCES REGISTRY ---
  app.get('/api/sources', (req, res) => {
    const domain = typeof req.query.domain === 'string' ? req.query.domain : undefined;
    res.json({
      domains: TRUSTED_SOURCE_DOMAINS,
      sources: runtime.trustedSources.listSources(domain),
      metrics: runtime.trustedSources.getSourceMetrics(),
    });
  });

  app.post('/api/sources', (req, res) => {
    try {
      const { siteName, publisher, url, domain, sourceType, language, trustTier, notes } = req.body as {
        siteName?: string;
        publisher?: string;
        url?: string;
        domain?: TrustedSourceDomain;
        sourceType?: 'official_docs' | 'research_archive' | 'standards_body' | 'repository' | 'statistical_portal';
        language?: 'en' | 'ar' | 'ar-en';
        trustTier?: 'tier_1_official' | 'tier_2_academic' | 'tier_3_community';
        notes?: string;
      };
      if (!siteName?.trim() || !publisher?.trim() || !url?.trim()) {
        res.status(400).json({ error: 'siteName, publisher, and url are required.' });
        return;
      }
      const created = runtime.trustedSources.addSource(
        {
          siteName,
          publisher,
          url,
          domain: domain ?? 'General Knowledge',
          sourceType,
          language,
          trustTier,
          notes,
        },
        validateExternalUrl,
      );
      logEvent('INFO', 'TrustedSources', `Added trusted source ${created.siteName} (${created.domain})`);
      res.json({ source: created });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to add trusted source.';
      logEvent('WARN', 'TrustedSources', msg);
      res.status(400).json({ error: msg });
    }
  });

  app.patch('/api/sources/:sourceId', (req, res) => {
    try {
      const patch = req.body as Record<string, unknown>;
      const updated = runtime.trustedSources.updateSource(req.params.sourceId, patch);
      logEvent('INFO', 'TrustedSources', `Updated source ${updated.siteName} (enabled=${updated.enabled})`);
      res.json({ source: updated });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Update failed.' });
    }
  });

  app.delete('/api/sources/:sourceId', (req, res) => {
    const deleted = runtime.trustedSources.deleteSource(req.params.sourceId);
    if (deleted) logEvent('WARN', 'TrustedSources', `Deleted trusted source ${req.params.sourceId}`);
    res.json({ deleted });
  });

  app.post('/api/sources/:sourceId/verify', async (req, res) => {
    try {
      const verified = await runtime.trustedSources.verifySourceReachability(
        req.params.sourceId,
        validateExternalUrl,
      );
      logEvent(
        verified.accessStatus === 'reachable' ? 'INFO' : 'WARN',
        'TrustedSources',
        `Verified ${verified.siteName}: ${verified.accessStatus} (${verified.verificationStatus})`,
      );
      res.json({ source: verified });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
    }
  });

  app.post('/api/sources/:sourceId/index', async (req, res) => {
    try {
      const result = await runtime.trustedSources.fetchAndIndexSourceContent(
        req.params.sourceId,
        validateExternalUrl,
        runtime.knowledgeAndMemory,
      );
      logEvent(
        result.indexedDocId ? 'INFO' : 'WARN',
        'TrustedSources',
        `Indexed ${result.source.siteName}: ${result.indexedChunks} chunks (${result.source.accessStatus})`,
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Indexing failed.' });
    }
  });

  // --- 14. WEB RESEARCH STANDALONE ENDPOINT ---
  app.post('/api/research/search', async (req, res) => {
    const { query, simulateOffline } = req.body as { query?: string; simulateOffline?: boolean };
    if (!query?.trim()) {
      res.status(400).json({ error: 'query is required.' });
      return;
    }
    const analysis = analyzeUserQuestion({
      query: query.trim(),
      hasPreviousTurns: false,
      hasAttachedFiles: false,
      forceWebResearch: true,
    });
    const webResult = await runtime.webResearch.research({
      analysis,
      validateUrlFn: validateExternalUrl,
      simulateOffline,
    });
    const { citations, failedCitationsCount } = buildVerifiedCitations({
      knowledgeHits: [],
      webResult,
      attachedFiles: [],
    });
    logEvent(
      webResult.connectionError ? 'WARN' : 'INFO',
      'WebResearch',
      `Research "${query.slice(0, 40)}" -> ${webResult.evidences.length} evidences via ${webResult.providerUsed}`,
    );
    res.json({ analysis, webResult, citations, failedCitationsCount });
  });

  // --- 15. RESPONSE & SOURCE QUALITY CENTER METRICS ---
  app.get('/api/quality/metrics', (_req, res) => {
    const qualitySnap = runtime.qualityTracker.getSnapshot();
    const sourceMetrics = runtime.trustedSources.getSourceMetrics();
    const searchTelemetry = runtime.webResearch.getTelemetry();
    const sessions = runtime.knowledgeAndMemory.listSessions();

    let positiveRatings = 0;
    let negativeRatings = 0;
    for (const sess of sessions) {
      for (const msg of sess.messages) {
        if (msg.rating === 'positive') positiveRatings += 1;
        if (msg.rating === 'negative') negativeRatings += 1;
      }
    }

    const curationQueue = runtime.trainer.curationQueue;
    const approvedFeedback = curationQueue.filter((c) => c.reviewStatus === 'approved_for_dataset').length;
    const pendingFeedback = curationQueue.filter((c) => c.reviewStatus === 'pending_review').length;

    res.json({
      responsePerformance: qualitySnap.responsePerformance,
      sourcePerformance: {
        totalTrustedSources: sourceMetrics.totalSources,
        enabledSources: sourceMetrics.enabledSources,
        verifiedSources: sourceMetrics.verifiedSources,
        unavailableSources: sourceMetrics.unavailableSources,
        staleSources: sourceMetrics.staleSources,
        byDomain: sourceMetrics.byDomain,
        topUsedSources: sourceMetrics.topUsedSources,
      },
      citationPerformance: qualitySnap.citationPerformance,
      searchPerformance: searchTelemetry,
      userFeedback: {
        positiveRatings,
        negativeRatings,
        totalFeedbackItems: curationQueue.length,
        approvedForTrainingCount: approvedFeedback,
        pendingReviewCount: pendingFeedback,
        satisfactionRate:
          positiveRatings + negativeRatings > 0
            ? Math.round((positiveRatings / (positiveRatings + negativeRatings)) * 1000) / 10
            : null,
      },
    });
  });

  // --- 16. ENHANCED 15-SCENARIO EVALUATION SUITE ---
  app.get('/api/evaluation/suite-v2', (_req, res) => {
    res.json({ reports: runtime.enhancedSuiteReports });
  });

  app.post('/api/evaluation/suite-v2', async (_req, res) => {
    const prev = runtime.enhancedSuiteReports[0] ?? null;
    const report = await runEnhanced15ScenarioSuite({
      model: runtime.activeModel,
      knowledge: runtime.knowledgeAndMemory,
      storage: runtime.storage,
      analyzeFn: analyzeUserQuestion,
      verifyUrlFn: isValidHttpUrl,
      verifyClaimFn: verifyClaimAlignment,
      synthesizeFn: (q: string) => {
        const analysis = analyzeUserQuestion({
          query: q,
          hasPreviousTurns: false,
          hasAttachedFiles: false,
        });
        const hits = runtime.knowledgeAndMemory.hybridSearch(q, 3);
        const answer = synthesizeIntelligentArabicResponse({
          analysis,
          nativeTransformerSample: '',
          isModelUntrained: true,
          knowledgeHits: hits,
          attachedFiles: [],
          webResult: null,
          citations: [],
        });
        return { answer, citationsCount: hits.length, webExecuted: false };
      },
      previousReport: prev,
    });
    runtime.enhancedSuiteReports.unshift(report);
    if (runtime.enhancedSuiteReports.length > 25) runtime.enhancedSuiteReports.length = 25;
    runtime.storage.writeJson('reports', 'suite15_history.json', runtime.enhancedSuiteReports);
    logEvent('INFO', 'EvaluationLab', `15-Scenario Suite ${report.suiteId}: ${report.passedCases}/${report.totalCases} passed (${report.passRate}%)`);
    res.json({ report });
  });
}
