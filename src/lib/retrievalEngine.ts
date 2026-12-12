import {
  NeuralTelemetry,
  NexusRecord,
  RetrievedRecordMatch,
} from '../types/nexus';
import { computeEntityCorrelations } from './correlationEngine';

function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\-:/.\s]/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export interface RetrievalExecutionOutput {
  rankedRecords: NexusRecord[];
  matches: RetrievedRecordMatch[];
  telemetry: NeuralTelemetry;
  durationMs: number;
}

export function retrieveContextualRecords(
  query: string,
  scopedRecords: NexusRecord[],
  maxResults = 40,
): RetrievalExecutionOutput {
  const startedAt = performance.now();
  const tokens = tokenizeQuery(query);

  const scored = scopedRecords.map((rec) => {
    const matchedFields: string[] = [];
    let score = 0;

    const fieldPairs: Array<[string, string, number]> = [
      ['record_id', rec.record_id, 5],
      ['entity_name', rec.entity_name, 4],
      ['title', rec.title, 3.5],
      ['category', rec.category, 2.5],
      ['source', rec.source, 2.5],
      ['raw_notes', rec.raw_notes, 1.8],
      ['classification_reason', rec.classification_reason, 1.5],
      ['geo_coordinates', rec.geo_coordinates, 1.5],
    ];

    if (tokens.length === 0) {
      score += 1;
    } else {
      for (const [field, value, weight] of fieldPairs) {
        const lowerVal = (value || '').toLowerCase();
        if (!lowerVal) continue;
        let hit = false;
        for (const token of tokens) {
          if (lowerVal.includes(token)) {
            score += weight;
            hit = true;
          }
        }
        if (hit) matchedFields.push(field);
      }
    }

    // Verification & recency boost
    if (rec.status === 'validated') score += 0.8;
    else if (rec.status === 'normalized') score += 0.5;
    else if (rec.status === 'flagged') score += 0.35;

    return { rec, score: Math.round(score * 100) / 100, matchedFields };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.rec.ingested_at.localeCompare(a.rec.ingested_at);
  });

  const hasAnyLexicalMatch = scored.some((s) => s.matchedFields.length > 0);
  const selected = (hasAnyLexicalMatch
    ? scored.filter((s) => s.matchedFields.length > 0 || s.score >= 0.8)
    : scored
  ).slice(0, maxResults);

  const rankedRecords = selected.map((s) => s.rec);
  const matches: RetrievedRecordMatch[] = selected.map((s) => ({
    record_id: s.rec.record_id,
    title: s.rec.title,
    entity_name: s.rec.entity_name,
    source: s.rec.source,
    status: s.rec.status,
    score: s.score,
    matchedFields: s.matchedFields.length > 0 ? s.matchedFields : ['scope_fallback'],
  }));

  const telemetry = computeNeuralTelemetry(scopedRecords, rankedRecords);
  const durationMs = Math.max(1, Math.round((performance.now() - startedAt) * 100) / 100);

  return {
    rankedRecords,
    matches,
    telemetry,
    durationMs,
  };
}

export function computeNeuralTelemetry(
  scopedRecords: NexusRecord[],
  retrievedRecords: NexusRecord[],
): NeuralTelemetry {
  if (scopedRecords.length === 0) {
    return {
      completenessPercent: 0,
      confidencePercent: 0,
      correlationQualityPercent: 0,
      retrievedCount: 0,
      totalScopedCount: 0,
      gapAlerts: ['لا توجد سجلات متاحة في النطاق الحالي لإجراء الاسترجاع أو التقييم.'],
    };
  }

  let completenessSum = 0;
  let confidenceSum = 0;
  let flaggedCount = 0;
  let missingNotesCount = 0;
  let missingGeoCount = 0;

  for (const rec of scopedRecords) {
    let fieldsPresent = 0;
    if (rec.title) fieldsPresent += 1;
    if (rec.entity_name && rec.entity_name !== 'Unassigned') fieldsPresent += 1;
    if (rec.raw_notes && rec.raw_notes.trim().length > 0) fieldsPresent += 1;
    else missingNotesCount += 1;
    if (rec.geo_coordinates && rec.geo_coordinates.trim().length > 0) fieldsPresent += 1;
    else missingGeoCount += 1;
    if (rec.content_hash) fieldsPresent += 1;

    completenessSum += (fieldsPresent / 5) * 100;

    if (rec.status === 'validated') confidenceSum += 95;
    else if (rec.status === 'normalized') confidenceSum += 80;
    else if (rec.status === 'flagged') {
      confidenceSum += 42;
      flaggedCount += 1;
    } else {
      confidenceSum += 60;
    }
  }

  const correlations = computeEntityCorrelations(scopedRecords);
  const multiSourceCount = correlations.filter((c) => c.sources.length > 1).length;
  const conflictCount = correlations.filter((c) => c.hasConflict).length;
  const correlationQualityPercent = correlations.length
    ? Math.max(
        15,
        Math.min(
          100,
          Math.round(
            65 +
              (multiSourceCount / correlations.length) * 35 -
              (conflictCount / correlations.length) * 25,
          ),
        ),
      )
    : 0;

  const gapAlerts: string[] = [];
  if (flaggedCount > 0) {
    gapAlerts.push(`يوجد ${flaggedCount} سجل بحالة Flagged يتطلب تدقيقاً قبل الاعتماد النهائي.`);
  }
  if (conflictCount > 0) {
    gapAlerts.push(`رُصد تعارض بيانات عبر المصادر في ${conflictCount} كيان مشترك.`);
  }
  if (missingNotesCount > 0) {
    gapAlerts.push(`${missingNotesCount} سجل يفتقر إلى ملاحظات مصدرية تفصيلية (raw_notes).`);
  }
  if (missingGeoCount === scopedRecords.length) {
    gapAlerts.push('لا تتوفر إحداثيات جغرافية WGS84 في سجلات النطاق الحالي.');
  }

  return {
    completenessPercent: Math.round(completenessSum / scopedRecords.length),
    confidencePercent: Math.round(confidenceSum / scopedRecords.length),
    correlationQualityPercent,
    retrievedCount: retrievedRecords.length,
    totalScopedCount: scopedRecords.length,
    gapAlerts,
  };
}
