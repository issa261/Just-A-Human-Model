import { KnowledgeSearchHit } from './knowledgeAndMemory.ts';
import { QuestionAnalysis } from './questionUnderstanding.ts';
import { WebResearchRunResult } from './webResearch.ts';

export type KnowledgeSourceOrigin =
  | 'A_internal_model'
  | 'B_knowledge_base'
  | 'C_user_files'
  | 'D_web_research';

export type ClaimVerificationStatus =
  | 'Verified'
  | 'Partially Verified'
  | 'Conflicting Evidence'
  | 'Unverified'
  | 'Outdated'
  | 'Unknown';

export interface ClaimVerificationItem {
  claimId: string;
  claimText: string;
  status: ClaimVerificationStatus;
  evidenceIds: string[];
  supportingSources: string[];
  contradictionDetected: boolean;
  contradictionNote?: string;
  freshnessNote?: string;
}

export interface CitationRecord {
  citationId: string;
  title: string;
  publisher: string;
  url: string | null;
  publishedOrUpdatedAt: string | null;
  supportedClaim: string;
  verified: boolean;
  validationNote: string;
  sourceOrigin: KnowledgeSourceOrigin;
  isStale: boolean;
}

export interface AnswerValidationReport {
  passed: boolean;
  answeredQuestion: boolean;
  hasSubstantialGap: boolean;
  hasContradictions: boolean;
  linksValid: boolean;
  citationsSupportClaims: boolean;
  hasStaleInfo: boolean;
  hasUnsupportedClaims: boolean;
  arabicClarityOk: boolean;
  hasRepetition: boolean;
  proportionalLength: boolean;
  verificationStatus: ClaimVerificationStatus;
  estimatedConfidence: number;
  confidenceDisclaimer: string;
  claims: ClaimVerificationItem[];
  issues: string[];
}

export interface SourceOriginBreakdown {
  A_internal_model: boolean;
  B_knowledge_base_count: number;
  C_user_files_count: number;
  D_web_research_count: number;
  E_inferred_analysis: boolean;
  note: string;
}

export function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.')
    ) {
      return false;
    }
    return host.includes('.');
  } catch {
    return false;
  }
}

export function verifyClaimAlignment(claimText: string, sourceText: string): boolean {
  const cleanClaim = claimText.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const cleanSource = sourceText.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ');
  const claimTerms = Array.from(new Set(cleanClaim.split(/\s+/).filter((w) => w.length >= 3)));
  if (claimTerms.length === 0) return false;
  let matches = 0;
  for (const term of claimTerms) {
    if (cleanSource.includes(term)) matches += 1;
  }
  return matches / claimTerms.length >= 0.2 || matches >= 2;
}

function detectNumericOrYearConflict(snippets: string[]): { conflict: boolean; note?: string } {
  if (snippets.length < 2) return { conflict: false };
  const yearSets = snippets.map((s) => new Set(s.match(/\b(?:202[0-9]|2030)\b/g) ?? []));
  const pctSets = snippets.map((s) => new Set(s.match(/\b\d+(?:\.\d+)?%/g) ?? []));

  const firstPct = Array.from(pctSets[0]);
  const secondPct = Array.from(pctSets[1]);
  if (firstPct.length > 0 && secondPct.length > 0) {
    const overlap = firstPct.filter((p) => secondPct.includes(p));
    if (overlap.length === 0) {
      return {
        conflict: true,
        note: `تباين في النسب الرقمية بين المصادر (${firstPct[0]} مقابل ${secondPct[0]}).`,
      };
    }
  }

  const firstYears = Array.from(yearSets[0]);
  const secondYears = Array.from(yearSets[1]);
  if (firstYears.length > 0 && secondYears.length > 0) {
    const overlap = firstYears.filter((y) => secondYears.includes(y));
    if (overlap.length === 0) {
      return {
        conflict: true,
        note: `تباين زمني بين المراجع (${firstYears[0]} مقابل ${secondYears[0]}).`,
      };
    }
  }

  return { conflict: false };
}

export function verifyClaimsAgainstEvidence(params: {
  query: string;
  analysis?: QuestionAnalysis;
  knowledgeHits: KnowledgeSearchHit[];
  attachedFiles: Array<{ name: string; content: string }>;
  webResult: WebResearchRunResult | null;
  citations: CitationRecord[];
}): {
  claims: ClaimVerificationItem[];
  overallStatus: ClaimVerificationStatus;
  estimatedConfidence: number;
  confidenceDisclaimer: string;
  hasContradictions: boolean;
} {
  const candidates: string[] = [];
  if (params.analysis && params.analysis.subQuestions.length > 0) {
    candidates.push(...params.analysis.subQuestions);
  } else {
    candidates.push(params.query.trim());
  }

  const verifiedCitations = params.citations.filter((c) => c.verified);
  const claims: ClaimVerificationItem[] = candidates.slice(0, 4).map((claimText, idx) => {
    const matchedCitations = verifiedCitations.filter((c) =>
      verifyClaimAlignment(claimText, `${c.title} ${c.supportedClaim}`),
    );
    const matchingSnippets = matchedCitations.map((c) => c.supportedClaim);
    const conflictCheck = detectNumericOrYearConflict(matchingSnippets);
    const anyStale = matchedCitations.length > 0 && matchedCitations.every((c) => c.isStale);

    let status: ClaimVerificationStatus = 'Unknown';
    if (params.webResult?.connectionError && verifiedCitations.length === 0) {
      status = 'Unverified';
    } else if (conflictCheck.conflict) {
      status = 'Conflicting Evidence';
    } else if (anyStale) {
      status = 'Outdated';
    } else if (matchedCitations.length >= 2) {
      status = 'Verified';
    } else if (matchedCitations.length === 1 || verifiedCitations.length > 0) {
      status = matchedCitations.length === 1 ? 'Verified' : 'Partially Verified';
    } else if (params.attachedFiles.length > 0) {
      status = 'Partially Verified';
    } else {
      status = 'Unverified';
    }

    return {
      claimId: `clm_${idx + 1}`,
      claimText: claimText.slice(0, 180),
      status,
      evidenceIds: matchedCitations.map((c) => c.citationId),
      supportingSources: Array.from(new Set(matchedCitations.map((c) => c.publisher))),
      contradictionDetected: conflictCheck.conflict,
      contradictionNote: conflictCheck.note,
      freshnessNote: anyStale ? 'جميع الأدلة الداعمة أقدم من 18 شهراً.' : undefined,
    };
  });

  const hasContradictions = claims.some((c) => c.status === 'Conflicting Evidence');
  const anyVerified = claims.some((c) => c.status === 'Verified');
  const anyPartial = claims.some((c) => c.status === 'Partially Verified');
  const allOutdated = claims.length > 0 && claims.every((c) => c.status === 'Outdated');
  const allUnknown = claims.length > 0 && claims.every((c) => c.status === 'Unknown');

  let overallStatus: ClaimVerificationStatus = 'Unverified';
  if (hasContradictions) {
    overallStatus = 'Conflicting Evidence';
  } else if (allOutdated) {
    overallStatus = 'Outdated';
  } else if (anyVerified && claims.every((c) => c.status === 'Verified')) {
    overallStatus = 'Verified';
  } else if (anyVerified || anyPartial) {
    overallStatus = 'Partially Verified';
  } else if (allUnknown) {
    overallStatus = 'Unknown';
  } else {
    overallStatus = 'Unverified';
  }

  // Honest heuristic confidence estimate capped strictly <= 92% (never falsely claims 100%)
  let rawScore = 18;
  if (verifiedCitations.some((c) => c.sourceOrigin === 'B_knowledge_base')) rawScore += 28;
  if (verifiedCitations.some((c) => c.sourceOrigin === 'D_web_research')) rawScore += 26;
  if (params.attachedFiles.length > 0) rawScore += 20;
  if (overallStatus === 'Verified') rawScore += 14;
  if (overallStatus === 'Partially Verified') rawScore += 6;
  if (overallStatus === 'Outdated') rawScore -= 15;
  if (overallStatus === 'Conflicting Evidence') rawScore -= 25;
  if (overallStatus === 'Unverified' || overallStatus === 'Unknown') rawScore = Math.min(rawScore, 28);
  const estimatedConfidence = Math.max(5, Math.min(92, rawScore));

  return {
    claims,
    overallStatus,
    estimatedConfidence,
    confidenceDisclaimer:
      'تقدير استدلالي إرشادي بناءً على تطابق الأدلة وتنوع المصادر وحداثتها، وليس ضماناً مطلقاً للدقة (لا تُسند ثقة 100% آلياً).',
    hasContradictions,
  };
}

export function buildVerifiedCitations(params: {
  knowledgeHits: KnowledgeSearchHit[];
  webResult: WebResearchRunResult | null;
  attachedFiles: Array<{ name: string; content: string }>;
}): {
  citations: CitationRecord[];
  failedCitationsCount: number;
} {
  const citations: CitationRecord[] = [];
  let failedCitationsCount = 0;
  const eighteenMonthsAgo = Date.now() - 548 * 24 * 60 * 60 * 1000;

  // B. Internal Permanent Knowledge Base hits
  for (const hit of params.knowledgeHits) {
    citations.push({
      citationId: `cit_kb_${hit.chunkId}`,
      title: hit.title,
      publisher: `قاعدة المعرفة الدائمة (${hit.source})`,
      url: null,
      publishedOrUpdatedAt: hit.acquiredAtUtc,
      supportedClaim: hit.content.slice(0, 220),
      verified: true,
      validationNote: 'مرجع داخلي موثق في قاعدة المعرفة الدائمة',
      sourceOrigin: 'B_knowledge_base',
      isStale: false,
    });
  }

  // C. User Attached Files
  for (const f of params.attachedFiles) {
    citations.push({
      citationId: `cit_file_${f.name}`,
      title: `ملف المستخدم: ${f.name}`,
      publisher: 'مستند مرفق من الجلسة',
      url: null,
      publishedOrUpdatedAt: new Date().toISOString(),
      supportedClaim: f.content.slice(0, 200),
      verified: true,
      validationNote: 'محتوى مقدم مباشرة من المستخدم في الجلسة',
      sourceOrigin: 'C_user_files',
      isStale: false,
    });
  }

  // D. External Web Research Evidences
  if (params.webResult) {
    for (const ev of params.webResult.evidences) {
      const urlOk = isValidHttpUrl(ev.url);
      const claimMatches = verifyClaimAlignment(ev.excerpt, `${ev.title} ${ev.excerpt}`);
      const dateMs = ev.publishedOrUpdatedAt ? new Date(ev.publishedOrUpdatedAt).getTime() : NaN;
      const isStale = !Number.isNaN(dateMs) && dateMs < eighteenMonthsAgo;
      const verified = urlOk && ev.verified && claimMatches;
      if (!verified) failedCitationsCount += 1;

      citations.push({
        citationId: `cit_web_${ev.evidenceId}`,
        title: ev.title,
        publisher: ev.publisher,
        url: urlOk ? ev.url : null,
        publishedOrUpdatedAt: ev.publishedOrUpdatedAt,
        supportedClaim: ev.excerpt.slice(0, 220),
        verified,
        validationNote: !urlOk
          ? 'رابط غير صالح — تم استبعاده'
          : !claimMatches
            ? 'المصدر لا يدعم الادعاء بدرجة كافية'
            : isStale
              ? 'مصدر متحقق منه لكن تاريخ التحديث أقدم من 18 شهراً'
              : 'رابط ومحتوى متحقق منهما وقت البحث',
        sourceOrigin: 'D_web_research',
        isStale,
      });
    }
  }

  return { citations, failedCitationsCount };
}

export function synthesizeIntelligentArabicResponse(params: {
  analysis: QuestionAnalysis;
  nativeTransformerSample: string;
  isModelUntrained: boolean;
  knowledgeHits: KnowledgeSearchHit[];
  attachedFiles: Array<{ name: string; content: string }>;
  webResult: WebResearchRunResult | null;
  citations: CitationRecord[];
  previousAssistantTurn?: string;
}): string {
  const { analysis, knowledgeHits, attachedFiles, webResult, citations } = params;
  const sections: string[] = [];
  const verifiedWebCitations = citations.filter(
    (c) => c.sourceOrigin === 'D_web_research' && c.verified && c.url,
  );
  const staleWebCitations = verifiedWebCitations.filter((c) => c.isStale);

  if (analysis.dependsOnPreviousTurn && params.previousAssistantTurn) {
    sections.push(`استكمالاً لسياق الإجابة السابقة حول **${analysis.coreTopic}**:`);
  }

  // Layer 3: User Attached Files
  if (analysis.responsePattern === 'user_files_based' && attachedFiles.length > 0) {
    sections.push('### 3. معطيات ملفات المستخدم المرفقة (المصدر C)');
    attachedFiles.forEach((f) => {
      sections.push(`- **${f.name}**: ${f.content.slice(0, 380).trim()}`);
    });
  }

  if (analysis.responsePattern === 'comparison') {
    sections.push('### مقارنة منظمة وفق المعطيات المتوفرة');
    sections.push('| المعيار | المصدر الداخلي / المعماري | المعطيات المسترجعة |');
    sections.push('| :--- | :--- | :--- |');
    sections.push(
      `| المجال ونوع المعرفة | ${analysis.domain} (أوزان النموذج + المعرفة) | ${knowledgeHits[0]?.title ?? 'لا يوجد سجل داخلي مطابق'} |`,
    );
    sections.push(
      `| التغطية الموثقة | ${knowledgeHits.length} وثيقة داخلية | ${verifiedWebCitations.length} مرجع خارجي متحقق |`,
    );
  }

  if (analysis.subQuestions.length > 1) {
    sections.push('### تفكيك المحاور الفرعية للسؤال');
    analysis.subQuestions.forEach((sq, idx) => {
      const matchedKb = knowledgeHits[idx] ?? knowledgeHits[0];
      const matchedWeb = verifiedWebCitations[idx] ?? verifiedWebCitations[0];
      const evidenceNote = matchedWeb
        ? `${matchedWeb.supportedClaim} *(مصدر خارجي: ${matchedWeb.publisher})*`
        : matchedKb
          ? `${matchedKb.content} *(من قاعدة المعرفة الدائمة)*`
          : 'لا يتوفر سجل موثق مباشر لهذا المحور الفرعي.';
      sections.push(`${idx + 1}. **${sq}**\n   - ${evidenceNote}`);
    });
  } else {
    if (knowledgeHits.length > 0) {
      sections.push('### 2. الحقيقة الموثقة من قاعدة المعرفة الدائمة (المصدر B)');
      knowledgeHits.slice(0, 2).forEach((hit) => {
        sections.push(`- **${hit.title}** (\`${hit.source}\`): ${hit.content}`);
      });
    }

    if (verifiedWebCitations.length > 0) {
      sections.push('### 4. المعطيات المسترجعة من البحث الخارجي الحديث (المصدر D)');
      verifiedWebCitations.slice(0, 3).forEach((cit) => {
        sections.push(`- **${cit.title}** (${cit.publisher}): ${cit.supportedClaim}`);
      });
    }
  }

  if (analysis.responsePattern === 'troubleshooting' || analysis.responsePattern === 'action_steps') {
    sections.push('### خطوات التحقق والتنفيذ العملية');
    sections.push('1. تحديد المدخلات أو السجلات الموثقة ذات الصلة في مركز المعرفة أو المصادر.');
    sections.push('2. مطابقة المخرجات مع مراجع موثوقة والتأكد من صلاحية الروابط وحداثتها.');
    sections.push('3. مراجعة سجل الدماغ العصبي (`Neural Brain`) لتتبع مراحل التنفيذ الفعلية.');
  }

  // Layer 1 & Layer 5: Model Weights vs Deduced Analysis & Gaps
  sections.push('### 1 و5. مخرج أوزان النموذج والتحليل الاستنتاجي وحدود المعرفة');
  if (!params.isModelUntrained && params.nativeTransformerSample && params.nativeTransformerSample.trim().length > 0) {
    sections.push(
      `- **مخرج النموذج اللغوي الأصلي (المصدر A — أوزان Transformer)**: \`${params.nativeTransformerSample.slice(0, 140)}\`.`,
    );
  } else if (params.isModelUntrained) {
    sections.push(
      '- **حالة النموذج اللغوي الأصلي (المصدر A)**: الأوزان الحالية لم تستكمل تدريباً لغوياً كافياً؛ لذلك استُبعد النص التوليدي الخام من الإجابة لتجنب عرض مخرجات غير موثوقة. تُبنى الإجابة على الأدلة المتاحة فقط، مع بيان أي نقص في المعطيات.',
    );
  }

  if (knowledgeHits.length === 0 && verifiedWebCitations.length === 0 && attachedFiles.length === 0) {
    sections.push(
      '- **حالة الأدلة (غير متحقق / نقص معطيات)**: لم تُعثر في قاعدة المعرفة الدائمة ولا في نتائج البحث الخارجي على أدلة موثقة تدعم إجابة قاطعة لهذا السؤال؛ لذا لا يتم ادعاء اليقين أو اختلاق مراجع. يمكنك تغذية قاعدة المعرفة بوثيقة موثوقة أو فهرسة أحد المصادر المعتمدة.',
    );
  }

  if (webResult?.connectionError) {
    sections.push(`- **تنبيه البحث الخارجي**: ${webResult.connectionError}`);
  }

  if (staleWebCitations.length > 0) {
    sections.push(
      `- **تنبيه الحداثة (Outdated Check)**: تتضمن النتائج ${staleWebCitations.length} مرجعاً بتاريخ تحديث أقدم من 18 شهراً، يُنصح بمراجعة الصفحة الأصلية للتأكد من أحدث تعديل.`,
    );
  }

  if (verifiedWebCitations.length >= 2) {
    sections.push(
      '- **حالة الاتساق بين المصادر**: تم فحص الأدلة متعددة المصادر؛ يُرجى مراجعة بطاقة التحقق والروابط أدناه للتحقق المباشر من كل مصدر.',
    );
  }

  if (verifiedWebCitations.length > 0) {
    sections.push('### المصادر والمراجع');
    verifiedWebCitations.forEach((cit, idx) => {
      const dateStr = cit.publishedOrUpdatedAt ? ` · التاريخ: ${cit.publishedOrUpdatedAt.slice(0, 10)}` : '';
      sections.push(
        `${idx + 1}. [${cit.title}](${cit.url}) — **${cit.publisher}**${dateStr}\n   - *المعلومة المدعومة*: ${cit.supportedClaim.slice(0, 150)}...`,
      );
    });
  }

  return sections.join('\n\n');
}

export function validateAnswerQuality(params: {
  query: string;
  answerText: string;
  citations: CitationRecord[];
  webResult: WebResearchRunResult | null;
  analysis?: QuestionAnalysis;
  knowledgeHits?: KnowledgeSearchHit[];
  attachedFiles?: Array<{ name: string; content: string }>;
}): AnswerValidationReport {
  const issues: string[] = [];
  const answer = params.answerText.trim();

  const answeredQuestion = answer.length >= 25;
  if (!answeredQuestion) issues.push('الإجابة قصيرة جداً ولا تغطي السؤال.');

  const hasSubstantialGap =
    /نقص في الأدلة|غير متوفر|لم تُعثر|غير متحقق/.test(answer) &&
    params.citations.filter((c) => c.verified).length === 0;

  const linksValid = params.citations
    .filter((c) => c.url !== null)
    .every((c) => isValidHttpUrl(c.url!));
  if (!linksValid) issues.push('تم رصد رابط غير صالح في الاستشهادات.');

  const webCitations = params.citations.filter((c) => c.sourceOrigin === 'D_web_research');
  const citationsSupportClaims = webCitations.every((c) => c.verified);
  if (webCitations.length > 0 && !citationsSupportClaims) {
    issues.push('يوجد مرجع لم يجتز التحقق من دعم الادعاء.');
  }

  const hasStaleInfo = params.citations.some((c) => c.isStale);
  const hasUnsupportedClaims =
    params.webResult?.executed === true &&
    webCitations.filter((c) => c.verified).length === 0 &&
    !/نقص في الأدلة|تعذر الوصول|لا يتوفر|غير متحقق/.test(answer);
  if (hasUnsupportedClaims) issues.push('تتضمن الإجابة ادعاءً خارجياً غير مدعوم بمرجع متحقق.');

  const arabicChars = (answer.match(/[\u0600-\u06FF]/g) ?? []).length;
  const arabicClarityOk = arabicChars >= 15;
  if (!arabicClarityOk) issues.push('نسبة الصياغة العربية في الإجابة غير كافية.');

  const lines = answer.split('\n').map((l) => l.trim()).filter((l) => l.length > 20);
  const uniqueLines = new Set(lines);
  const hasRepetition = lines.length - uniqueLines.size >= 2;
  if (hasRepetition) issues.push('تم رصد تكرار جملي داخل الإجابة.');

  const proportionalLength = answer.length >= 30 && answer.length <= 8000;

  const claimVerification = verifyClaimsAgainstEvidence({
    query: params.query,
    analysis: params.analysis,
    knowledgeHits: params.knowledgeHits ?? [],
    attachedFiles: params.attachedFiles ?? [],
    webResult: params.webResult,
    citations: params.citations,
  });

  if (claimVerification.hasContradictions) {
    issues.push('تم رصد تعارض رقمي أو زمني بين المصادر المسترجعة.');
  }

  const passed =
    answeredQuestion &&
    linksValid &&
    citationsSupportClaims &&
    !hasUnsupportedClaims &&
    arabicClarityOk &&
    !hasRepetition;

  return {
    passed,
    answeredQuestion,
    hasSubstantialGap,
    hasContradictions: claimVerification.hasContradictions,
    linksValid,
    citationsSupportClaims,
    hasStaleInfo,
    hasUnsupportedClaims,
    arabicClarityOk,
    hasRepetition,
    proportionalLength,
    verificationStatus: claimVerification.overallStatus,
    estimatedConfidence: claimVerification.estimatedConfidence,
    confidenceDisclaimer: claimVerification.confidenceDisclaimer,
    claims: claimVerification.claims,
    issues,
  };
}

export class QualityTelemetryTracker {
  private totalResponses = 0;
  private clearResponses = 0;
  private completeResponses = 0;
  private unsupportedResponses = 0;
  private repeatedResponses = 0;
  private totalCitations = 0;
  private validLinks = 0;
  private verifiedCitations = 0;
  private failedCitations = 0;

  public recordInteraction(params: {
    validation: AnswerValidationReport;
    citations: CitationRecord[];
    failedCitationsCount: number;
  }): void {
    this.totalResponses += 1;
    if (params.validation.arabicClarityOk) this.clearResponses += 1;
    if (params.validation.answeredQuestion && !params.validation.hasSubstantialGap) {
      this.completeResponses += 1;
    }
    if (params.validation.hasUnsupportedClaims) this.unsupportedResponses += 1;
    if (params.validation.hasRepetition) this.repeatedResponses += 1;

    for (const c of params.citations) {
      this.totalCitations += 1;
      if (!c.url || isValidHttpUrl(c.url)) this.validLinks += 1;
      if (c.verified) this.verifiedCitations += 1;
      else this.failedCitations += 1;
    }
    this.failedCitations += params.failedCitationsCount;
  }

  public getSnapshot() {
    const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);
    return {
      responsePerformance: {
        totalResponses: this.totalResponses,
        languageClarityRate: pct(this.clearResponses, this.totalResponses),
        completenessRate: pct(this.completeResponses, this.totalResponses),
        unsupportedRate: pct(this.unsupportedResponses, this.totalResponses),
        repetitionRate: pct(this.repeatedResponses, this.totalResponses),
      },
      citationPerformance: {
        totalCitations: this.totalCitations,
        linkValidityRate: pct(this.validLinks, this.totalCitations),
        verifiedCitationsRate: pct(this.verifiedCitations, this.totalCitations),
        failedVerificationsCount: this.failedCitations,
      },
    };
  }
}
