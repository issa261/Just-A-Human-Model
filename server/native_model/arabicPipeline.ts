import crypto from 'crypto';
import { ArabicBpeTokenizer } from './tokenizer.ts';

export interface ArabicDataPolicy {
  preserveDiacritics: boolean;
  normalizeAlef: boolean;
  minLengthChars: number;
  maxRepeatedCharRatio: number;
  requireArabicPresence: boolean;
  validationSplitRatio: number;
  testSplitRatio: number;
}

export interface ProcessedArabicDocument {
  docId: string;
  text: string;
  language: 'ar' | 'ar-en' | 'en' | 'other';
  domain: string;
  qualityScore: number;
  tokenCount: number;
  sha256: string;
  split: 'train' | 'validation' | 'test';
  source: string;
  license: string;
}

export interface ArabicPipelineReport {
  datasetVersion: string;
  createdAtUtc: string;
  policy: ArabicDataPolicy;
  totalInputCount: number;
  acceptedCount: number;
  rejectedCount: number;
  duplicatesRemoved: number;
  rejectionReasons: Record<string, number>;
  totalTokens: number;
  domainDistribution: Record<string, number>;
  splitCounts: { train: number; validation: number; test: number };
  documents: ProcessedArabicDocument[];
}

export const DEFAULT_ARABIC_POLICY: ArabicDataPolicy = {
  preserveDiacritics: true,
  normalizeAlef: false,
  minLengthChars: 12,
  maxRepeatedCharRatio: 0.45,
  requireArabicPresence: false,
  validationSplitRatio: 0.15,
  testSplitRatio: 0.1,
};

function detectLanguage(text: string): 'ar' | 'ar-en' | 'en' | 'other' {
  const arCount = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const enCount = (text.match(/[A-Za-z]/g) ?? []).length;
  if (arCount > 0 && enCount > 0) return arCount >= enCount * 0.25 ? 'ar-en' : 'en';
  if (arCount > 0) return 'ar';
  if (enCount > 0) return 'en';
  return 'other';
}

function classifyDomain(text: string): string {
  const lower = text.toLowerCase();
  if (/(بيانات|تحليل|سجل|قاعدة|مؤشر|إحصاء|شركة|مالية|ريال|دولار)/.test(lower)) return 'intelligence_analytics';
  if (/(ذكاء|نموذج|تدريب|شبكة|برمجة|خوارزمية|transformer|token)/.test(lower)) return 'ai_engineering';
  if (/(سحابة|خادم|أمان|تشفير|cloud|firestore|api)/.test(lower)) return 'cloud_security';
  return 'general_arabic';
}

function isGibberishOrLowQuality(text: string, policy: ArabicDataPolicy): string | null {
  if (text.length < policy.minLengthChars) return 'too_short';
  const chars = Array.from(text.replace(/\s+/g, ''));
  if (chars.length === 0) return 'empty';
  const freq = new Map<string, number>();
  let maxFreq = 0;
  for (const ch of chars) {
    const next = (freq.get(ch) ?? 0) + 1;
    freq.set(ch, next);
    if (next > maxFreq) maxFreq = next;
  }
  if (maxFreq / chars.length > policy.maxRepeatedCharRatio && chars.length > 15) {
    return 'repetitive_spam';
  }
  if (/\uFFFD/.test(text)) return 'corrupted_encoding';
  const lang = detectLanguage(text);
  if (policy.requireArabicPresence && lang !== 'ar' && lang !== 'ar-en') {
    return 'non_arabic';
  }
  return null;
}

export function runArabicDataPipeline(
  rawInputs: Array<{ text: string; source?: string; license?: string }>,
  tokenizer: ArabicBpeTokenizer,
  policyOverrides?: Partial<ArabicDataPolicy>,
): ArabicPipelineReport {
  const policy: ArabicDataPolicy = { ...DEFAULT_ARABIC_POLICY, ...policyOverrides };
  const seenHashes = new Set<string>();
  const accepted: Omit<ProcessedArabicDocument, 'split'>[] = [];
  const rejectionReasons: Record<string, number> = {};
  let duplicatesRemoved = 0;
  let rejectedCount = 0;

  for (const item of rawInputs) {
    let clean = (item.text || '').normalize('NFC').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!policy.preserveDiacritics) {
      clean = clean.replace(/[\u064B-\u065F\u0670]/g, '');
    }
    if (policy.normalizeAlef) {
      clean = clean.replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي');
    }

    const rejectReason = isGibberishOrLowQuality(clean, policy);
    if (rejectReason) {
      rejectedCount += 1;
      rejectionReasons[rejectReason] = (rejectionReasons[rejectReason] ?? 0) + 1;
      continue;
    }

    const sha256 = crypto.createHash('sha256').update(clean, 'utf8').digest('hex');
    if (seenHashes.has(sha256)) {
      duplicatesRemoved += 1;
      rejectionReasons.duplicate = (rejectionReasons.duplicate ?? 0) + 1;
      continue;
    }
    seenHashes.add(sha256);

    const lang = detectLanguage(clean);
    const domain = classifyDomain(clean);
    const tokens = tokenizer.encode(clean, false, false);
    const qualityScore = Math.min(
      100,
      Math.round(
        60 +
          (clean.length >= 40 ? 20 : 10) +
          (lang === 'ar' || lang === 'ar-en' ? 15 : 5) +
          (/[،.!؟]/.test(clean) ? 5 : 0),
      ),
    );

    accepted.push({
      docId: `ar_${sha256.slice(0, 12)}`,
      text: clean,
      language: lang,
      domain,
      qualityScore,
      tokenCount: tokens.length,
      sha256,
      source: item.source || 'manual_dataset',
      license: item.license || 'project-owned',
    });
  }

  // Deterministic split into train / validation / test
  const documents: ProcessedArabicDocument[] = accepted.map((doc, idx) => {
    const ratio = accepted.length > 0 ? idx / accepted.length : 0;
    const split: 'train' | 'validation' | 'test' =
      ratio >= 1 - policy.testSplitRatio && accepted.length >= 5
        ? 'test'
        : ratio >= 1 - policy.testSplitRatio - policy.validationSplitRatio && accepted.length >= 3
          ? 'validation'
          : 'train';
    return { ...doc, split };
  });

  const domainDistribution: Record<string, number> = {};
  let totalTokens = 0;
  const splitCounts = { train: 0, validation: 0, test: 0 };

  for (const d of documents) {
    totalTokens += d.tokenCount;
    domainDistribution[d.domain] = (domainDistribution[d.domain] ?? 0) + 1;
    splitCounts[d.split] += 1;
  }

  return {
    datasetVersion: `ds-ar-${Date.now()}`,
    createdAtUtc: new Date().toISOString(),
    policy,
    totalInputCount: rawInputs.length,
    acceptedCount: documents.length,
    rejectedCount,
    duplicatesRemoved,
    rejectionReasons,
    totalTokens,
    domainDistribution,
    splitCounts,
    documents,
  };
}
