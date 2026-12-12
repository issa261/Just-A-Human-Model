import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  isValidHttpUrl,
  synthesizeIntelligentArabicResponse,
  verifyClaimAlignment,
} from './citationAndValidation.ts';
import { runEnhanced15ScenarioSuite } from './evaluator.ts';
import { analyzeUserQuestion } from './questionUnderstanding.ts';
import { JustAHumanRuntime } from './registryAndCognitive.ts';

function validateUrlStrict(raw: string): URL {
  if (!isValidHttpUrl(raw)) {
    throw new Error(`Blocked invalid or private URL: ${raw}`);
  }
  return new URL(raw);
}

test('TrustedSourcesRegistry seeds authoritative URLs, supports CRUD, and rejects private URLs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jahm-sources-'));
  try {
    const runtime = new JustAHumanRuntime(tmpDir);
    const sources = runtime.trustedSources.listSources();
    assert.ok(sources.length >= 30, `Expected >= 30 seeded trusted sources, got ${sources.length}`);

    // Reject localhost SSRF URL
    assert.throws(() => {
      runtime.trustedSources.addSource(
        {
          siteName: 'Evil Local',
          publisher: 'Test',
          url: 'http://127.0.0.1:9000/admin',
          domain: 'Cybersecurity',
        },
        validateUrlStrict,
      );
    });

    // Create, toggle, delete
    const added = runtime.trustedSources.addSource(
      {
        siteName: 'W3C Web Standards',
        publisher: 'W3C',
        url: 'https://www.w3.org/standards/',
        domain: 'Software Engineering',
        trustTier: 'tier_1_official',
      },
      validateUrlStrict,
    );
    assert.equal(added.enabled, true);

    const toggled = runtime.trustedSources.updateSource(added.sourceId, { enabled: false });
    assert.equal(toggled.enabled, false);

    const removed = runtime.trustedSources.deleteSource(added.sourceId);
    assert.equal(removed, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('runEnhanced15ScenarioSuite passes all 15 practical evaluation scenarios with delta tracking', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jahm-suite15-'));
  try {
    const runtime = new JustAHumanRuntime(tmpDir);
    const first = await runEnhanced15ScenarioSuite({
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
    });

    assert.equal(first.totalCases, 15);
    assert.equal(first.passedCases, 15, `Failed cases: ${first.cases.filter((c) => !c.passed).map((c) => c.id).join(', ')}`);
    assert.equal(first.passRate, 100);

    const second = await runEnhanced15ScenarioSuite({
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
      previousReport: first,
    });
    assert.equal(second.previousPassRate, 100);
    assert.equal(second.deltaPassRate, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('JustAHumanRuntime.executeDirectChatAsync runs full causal trace, offline fallback, and quality telemetry', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jahm-chat-async-'));
  try {
    const runtime = new JustAHumanRuntime(tmpDir);

    // 1. Offline / web research fallback test
    const res1 = await runtime.executeDirectChatAsync({
      sessionId: 'sess_test_1',
      message: 'ما هي أحدث توصيات OWASP 2026 للأمن السيبراني؟',
      useKnowledge: true,
      useWebResearch: true,
      simulateOffline: true,
      validateUrlFn: validateUrlStrict,
    });

    assert.ok(res1.responseText.includes('###'));
    assert.ok(res1.causalTrace.stages.some((s) => s.stageKey === 'question_analysis'));
    assert.ok(res1.causalTrace.stages.some((s) => s.stageKey === 'transformer_processing'));
    assert.ok(res1.causalTrace.stages.some((s) => s.stageKey === 'web_research'));
    assert.equal(res1.sourceBreakdown.A_internal_model, true);

    // 2. Internal Knowledge RAG + Attached User File test (no web search)
    const res2 = await runtime.executeDirectChatAsync({
      sessionId: 'sess_test_1',
      message: 'حلل الملف المرفق بخصوص قاعدة البيانات intelligence-core',
      attachedFiles: [{ name: 'notes.txt', content: 'تخزين records داخل قاعدة البيانات intelligence-core مؤمّن ببصمة SHA-256.' }],
      useKnowledge: true,
      useWebResearch: false,
      validateUrlFn: validateUrlStrict,
    });

    assert.equal(res2.sourceBreakdown.C_user_files_count, 1);
    assert.ok(res2.sourceBreakdown.B_knowledge_base_count >= 1);
    assert.ok(!res2.causalTrace.stages.some((s) => s.stageKey === 'web_research'), 'Web stage must not appear when skipped');

    const qSnap = runtime.qualityTracker.getSnapshot();
    assert.equal(qSnap.responsePerformance.totalResponses, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
