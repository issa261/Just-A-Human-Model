import crypto from 'crypto';
import {
  cleanAndNormalizeRecords,
  parseCsvText,
  parseGeoJsonFeatures,
  parseKmlText,
} from '../src/lib/pipelineEngine.ts';
import { JustAHumanRuntime } from './native_model/registryAndCognitive.ts';

export type EtlSourceKind =
  | 'open_web'
  | 'search_api'
  | 'rest_api'
  | 'json'
  | 'csv'
  | 'xlsx'
  | 'geojson'
  | 'kml'
  | 'pdf'
  | 'txt'
  | 'html'
  | 'markdown';

export interface IngestionJobState {
  jobId: string;
  sourceKind: EtlSourceKind;
  sourceLabel: string;
  stage:
    | 'idle'
    | 'Source Discovery'
    | 'Fetch'
    | 'Parse'
    | 'Validate'
    | 'Normalize'
    | 'Deduplicate'
    | 'Hash'
    | 'Chunk'
    | 'Embed'
    | 'Index'
    | 'Quality Evaluation'
    | 'Store'
    | 'stopped'
    | 'failed'
    | 'completed';
  progressPercent: number;
  retriesUsed: number;
  timeoutSec: number;
  rawCount: number;
  cleanedCount: number;
  chunksIndexed: number;
  duplicatesRemoved: number;
  startedAtUtc: string;
  finishedAtUtc?: string;
  error?: string;
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripMarkdownToText(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractReadablePdfText(rawTextOrBase64: string): string {
  // Safe lightweight text extractor for UTF-8 text or simple PDF parenthesized text streams
  const text = rawTextOrBase64.startsWith('%PDF')
    ? (rawTextOrBase64.match(/\(([^()]{3,200})\)/g) ?? [])
        .map((m) => m.slice(1, -1))
        .join(' ')
    : rawTextOrBase64;
  return text.replace(/[^\p{L}\p{N}\s.,:;!?،؛؟\-_/()]/gu, ' ').replace(/\s+/g, ' ').trim();
}

export class DataAcquisitionManager {
  private readonly runtime: JustAHumanRuntime;
  private stopFlag = false;
  private lastRequestAt = 0;
  public currentJob: IngestionJobState | null = null;
  public history: IngestionJobState[] = [];

  constructor(runtime: JustAHumanRuntime) {
    this.runtime = runtime;
  }

  public stop(): IngestionJobState | null {
    this.stopFlag = true;
    if (this.currentJob && this.currentJob.stage !== 'completed' && this.currentJob.stage !== 'failed') {
      this.currentJob.stage = 'stopped';
      this.currentJob.finishedAtUtc = new Date().toISOString();
    }
    return this.currentJob;
  }

  private async fetchWithRetryAndBackoff(
    url: string,
    timeoutMs: number,
    maxRetries = 2,
  ): Promise<{ text: string; contentType: string; retriesUsed: number }> {
    // Simple rate limit: >= 500ms between outbound fetches
    const now = Date.now();
    const waitMs = Math.max(0, 500 - (now - this.lastRequestAt));
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
    this.lastRequestAt = Date.now();

    let lastErr: Error = new Error('Fetch failed');
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      if (this.stopFlag) throw new Error('Ingestion stopped by operator.');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(url, {
          headers: { Accept: 'application/json, text/plain, text/html, text/csv' },
          signal: controller.signal,
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const text = await resp.text();
        return {
          text,
          contentType: resp.headers.get('content-type') || '',
          retriesUsed: attempt,
        };
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxRetries) {
          const backoffMs = 400 * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr;
  }

  public async runPipeline(params: {
    sourceKind: EtlSourceKind;
    sourceLabel: string;
    payload?: unknown;
    url?: string;
    timeoutSec?: number;
    validateUrlFn: (u: string) => URL;
  }): Promise<{
    job: IngestionJobState;
    cleanedRecords: Awaited<ReturnType<typeof cleanAndNormalizeRecords>>['records'];
    knowledgeDocId: string | null;
  }> {
    this.stopFlag = false;
    const timeoutSec = Math.min(60, Math.max(3, params.timeoutSec ?? 15));
    const job: IngestionJobState = {
      jobId: `etl_${Date.now()}`,
      sourceKind: params.sourceKind,
      sourceLabel: params.sourceLabel || params.sourceKind,
      stage: 'Source Discovery',
      progressPercent: 10,
      retriesUsed: 0,
      timeoutSec,
      rawCount: 0,
      cleanedCount: 0,
      chunksIndexed: 0,
      duplicatesRemoved: 0,
      startedAtUtc: new Date().toISOString(),
    };
    this.currentJob = job;

    try {
      let rawText = typeof params.payload === 'string' ? params.payload : '';
      let structuredRows: Record<string, unknown>[] = [];

      // Fetch Stage
      job.stage = 'Fetch';
      job.progressPercent = 20;
      if ((params.sourceKind === 'rest_api' || params.sourceKind === 'open_web' || params.sourceKind === 'search_api') && params.url) {
        const safeUrl = params.validateUrlFn(params.url);
        const fetched = await this.fetchWithRetryAndBackoff(safeUrl.toString(), timeoutSec * 1000, 2);
        rawText = fetched.text;
        job.retriesUsed = fetched.retriesUsed;
      }

      if (this.stopFlag) throw new Error('Ingestion stopped.');

      // Parse Stage
      job.stage = 'Parse';
      job.progressPercent = 35;

      if (params.sourceKind === 'xlsx' && Array.isArray(params.payload)) {
        structuredRows = params.payload as Record<string, unknown>[];
      } else if (params.sourceKind === 'csv') {
        structuredRows = parseCsvText(rawText);
      } else if (params.sourceKind === 'geojson') {
        const parsed = typeof params.payload === 'string' ? JSON.parse(rawText) : params.payload;
        structuredRows = parseGeoJsonFeatures(parsed);
      } else if (params.sourceKind === 'kml') {
        structuredRows = parseKmlText(rawText);
      } else if (params.sourceKind === 'json' || params.sourceKind === 'rest_api') {
        const parsed = typeof params.payload === 'string' ? JSON.parse(rawText) : params.payload;
        if (parsed && typeof parsed === 'object' && (parsed as { type?: string }).type === 'FeatureCollection') {
          structuredRows = parseGeoJsonFeatures(parsed);
        } else if (Array.isArray(parsed)) {
          structuredRows = parsed as Record<string, unknown>[];
        } else if (parsed && typeof parsed === 'object') {
          const obj = parsed as Record<string, unknown>;
          const arr = obj.records ?? obj.data ?? obj.items;
          if (Array.isArray(arr)) structuredRows = arr as Record<string, unknown>[];
        }
      } else {
        // Unstructured / Semi-structured Web, HTML, Markdown, TXT, PDF -> sanitize untrusted web text safely
        const cleanDocText =
          params.sourceKind === 'html' || params.sourceKind === 'open_web'
            ? stripHtmlToText(rawText)
            : params.sourceKind === 'markdown'
              ? stripMarkdownToText(rawText)
              : params.sourceKind === 'pdf'
                ? extractReadablePdfText(rawText)
                : rawText.replace(/\s+/g, ' ').trim();

        if (cleanDocText.length > 0) {
          structuredRows = [
            {
              id: `DOC-${crypto.createHash('sha256').update(cleanDocText).digest('hex').slice(0, 8)}`,
              title: params.sourceLabel || `${params.sourceKind} Document`,
              entity_name: params.sourceLabel || params.sourceKind,
              source: `${params.sourceKind}:${params.sourceLabel}`,
              category: 'knowledge_document',
              metric_value: cleanDocText.length,
              currency_or_unit: 'CHARS',
              url: params.url,
              raw_notes: cleanDocText.slice(0, 950),
            },
          ];
        }
      }

      job.rawCount = structuredRows.length;

      // Validate, Normalize, Deduplicate, Hash
      job.stage = 'Normalize';
      job.progressPercent = 55;
      const cleaned = await cleanAndNormalizeRecords(
        structuredRows.slice(0, 200),
        `${params.sourceKind}:${params.sourceLabel}`,
      );
      job.stage = 'Hash';
      job.progressPercent = 70;
      job.cleanedCount = cleaned.records.length;
      job.duplicatesRemoved = cleaned.stats.duplicates_removed;

      // Chunk, Embed, Index into Permanent Knowledge Engine
      job.stage = 'Embed';
      job.progressPercent = 85;
      let knowledgeDocId: string | null = null;
      if (cleaned.records.length > 0) {
        const combinedKnowledge = cleaned.records
          .map((r) => `${r.title} (${r.entity_name}): ${r.metric_value} ${r.currency_or_unit}. ${r.raw_notes}`)
          .join(' | ');
        const doc = this.runtime.knowledgeAndMemory.ingestKnowledgeDocument({
          title: params.sourceLabel || `مستند ${params.sourceKind}`,
          source: `${params.sourceKind}:${params.sourceLabel}`,
          content: combinedKnowledge,
        });
        knowledgeDocId = doc.docId;
        job.chunksIndexed = doc.chunkCount;
      }

      // Store raw/processed trace in GCS-mirror storage layout
      job.stage = 'Store';
      job.progressPercent = 95;
      this.runtime.storage.writeJson('datasets/processed', `${job.jobId}.json`, {
        job,
        records: cleaned.records,
      });

      job.stage = 'completed';
      job.progressPercent = 100;
      job.finishedAtUtc = new Date().toISOString();
      this.history.unshift({ ...job });
      if (this.history.length > 40) this.history.length = 40;

      return { job, cleanedRecords: cleaned.records, knowledgeDocId };
    } catch (err) {
      job.stage = this.stopFlag ? 'stopped' : 'failed';
      job.error = err instanceof Error ? err.message : 'ETL pipeline failed.';
      job.finishedAtUtc = new Date().toISOString();
      this.history.unshift({ ...job });
      throw err;
    }
  }
}
