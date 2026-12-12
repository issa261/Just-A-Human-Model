import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runArabicDataPipeline } from './arabicPipeline.ts';
import { createDefaultPrototypeConfig } from './config.ts';
import { runArabicEvaluationBenchmark } from './evaluator.ts';
import { PermanentKnowledgeAndMemoryEngine } from './knowledgeAndMemory.ts';
import { LocalDiskStorageAdapter } from './storageLayout.ts';
import { ArabicBpeTokenizer } from './tokenizer.ts';
import { NativeTrainingController } from './trainer.ts';
import { NativeTransformerModel } from './transformer.ts';
import { JustAHumanRuntime } from './registryAndCognitive.ts';

test('Fresh random initialization is not eligible for user-facing generation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jahm-runtime-test-'));
  try {
    const runtime = new JustAHumanRuntime(tmpDir);
    assert.equal(runtime.isGenerationQualified(), false);
    const active = runtime.registry.find((entry) => entry.version === runtime.activeModel.config.version);
    assert.ok(active);
    active.trainingQualified = true;
    active.evaluationReport = { recommendedApproval: true } as never;
    active.status = 'Evaluated';
    assert.equal(runtime.isGenerationQualified(), false, 'Evaluation recommendation alone must not expose raw model output.');
    active.status = 'Approved';
    assert.equal(runtime.isGenerationQualified(), true, 'Only explicitly approved, trained, evaluated weights may generate raw text.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Arabic BPE Tokenizer trains merges, encodes, and decodes accurately', () => {
  const tok = new ArabicBpeTokenizer();
  tok.train([
    'مرحبا بالعالم العربي ونماذج الذكاء الاصطناعي الأصيلة.',
    'البيانات النظيفة أساس المعرفة الموثقة.',
  ], 550);

  const sample = 'الذكاء الاصطناعي العربي';
  const ids = tok.encode(sample, true, true);
  assert.ok(ids.length >= 3, 'Expected encoded sequence to have >= 3 tokens');
  const decoded = tok.decode(ids, true);
  assert.ok(decoded.includes('الذكاء'), `Expected decoded text to retain Arabic root, got: ${decoded}`);
  const eff = tok.measureEfficiency(sample);
  assert.ok(eff.tokensPerWord > 0 && eff.arabicCharCount > 0);
});

test('Native Transformer forward pass, KV-cached generation, and AdamW training loss reduction', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jahm-test-'));
  try {
    const storage = new LocalDiskStorageAdapter(tmpDir);
    const tok = new ArabicBpeTokenizer();
    const cfg = createDefaultPrototypeConfig();
    cfg.numLayers = 4;
    cfg.hiddenDim = 64;
    cfg.numHeads = 4;
    cfg.ffnDim = 128;
    cfg.vocabSize = tok.vocab.length;

    const model = new NativeTransformerModel(cfg, tok.config.version, tok.vocabHash);
    const promptIds = tok.encode('نموذج عربي أصيل', true, false);
    const gen = model.generateAutoregressive(
      promptIds,
      new Set([2, 7]),
      { maxNewTokens: 6, temperature: 0.8, topK: 16, topP: 0.9, repetitionPenalty: 1.1 },
      'req_test_gen',
    );
    assert.ok(gen.generatedIds.length > 0 && gen.generatedIds.length <= 6);
    assert.equal(gen.layerTelemetry.length, 4);

    // Verify AdamW real training reduces Cross-Entropy loss on repeated sequence
    const trainer = new NativeTrainingController();
    const corpus = ['النظام العربي الأصيل يعمل بدقة وموثوقية عالية.'];
    const beforeStep = model.forwardAndBackwardTrainStep(
      tok.encode(corpus[0], true, true).slice(0, -1),
      tok.encode(corpus[0], true, true).slice(1),
    );
    model.zeroGradients();

    await new Promise<void>((resolve, reject) => {
      trainer.startTraining(
        model,
        tok,
        storage,
        corpus,
        [],
        {
          mode: 'instruction_tuning',
          epochs: 6,
          learningRate: 0.01,
          weightDecay: 0.001,
          gradClipNorm: 1.0,
          gradientAccumSteps: 1,
          checkpointEverySteps: 3,
          datasetVersion: 'test_ds',
        },
        undefined,
        (finalStatus) => {
          if (finalStatus.state === 'error') reject(new Error(finalStatus.error ?? 'error'));
          else resolve();
        },
      );
    });

    const afterStep = model.forwardAndBackwardTrainStep(
      tok.encode(corpus[0], true, true).slice(0, -1),
      tok.encode(corpus[0], true, true).slice(1),
    );
    assert.ok(
      afterStep.loss < beforeStep.loss,
      `Expected training loss to decrease (${beforeStep.loss} -> ${afterStep.loss})`,
    );

    // Verify checkpoint SHA-256 serialization roundtrip
    const serialized = model.serializeWeights();
    const restored = NativeTransformerModel.deserializeWeights(serialized);
    assert.equal(restored.computeWeightsSha256(), serialized.weightsSha256);

    // Verify Arabic Pipeline, Hybrid RAG, and Evaluation Benchmark
    const dataReport = runArabicDataPipeline(
      [{ text: 'قاعدة البيانات intelligence-core تدعم البحث الهجين.' }],
      tok,
    );
    assert.equal(dataReport.acceptedCount, 1);

    const knowledge = new PermanentKnowledgeAndMemoryEngine(storage);
    const hits = knowledge.hybridSearch('ما هي قاعدة البيانات الأساسية؟', 3);
    assert.ok(hits.length > 0);

    const evalReport = runArabicEvaluationBenchmark(model, tok, knowledge, storage, null);
    assert.equal(evalReport.cases.length, 6);
    assert.ok(evalReport.avgPerplexity > 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
