import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import { QuestionAnalysis } from './questionUnderstanding.ts';
import { TrustedKnowledgeSource, TrustedSourcesRegistry } from './trustedSources.ts';

export interface WebEvidenceDocument {
  evidenceId: string;
  sourceId?: string;
  title: string;
  publisher: string;
  url: string;
  publishedOrUpdatedAt: string | null;
  excerpt: string;
  sha256: string;
  relevanceScore: number;
  verified: boolean;
  provider: 'trusted_source_fetch' | 'open_knowledge_api' | 'gemini_search_grounding';
}

export interface WebResearchRunResult {
  executed: boolean;
  providerUsed: string;
  queriesUsed: string[];
  evidences: WebEvidenceDocument[];
  rejectedUrls: Array<{ url: string; reason: string }>;
  durationMs: number;
  connectionError: string | null;
}

export interface SearchTelemetrySnapshot {
  totalSearches: number;
  avgSearchTimeMs: number;
  successfulFetches: number;
  acceptedResults: number;
  connectionFailures: number;
  lastSearchAtUtc: string | null;
  lastQuery: string | null;
  lastStatus: 'idle' | 'ok' | 'degraded' | 'offline';
  apiKeySearchConfigured: boolean;
}

function stripHtmlClean(html: string): { title: string; text: string; publishedDate: string | null } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);

  const metaDateMatch =
    html.match(/<meta[^>]+(?:article:modified_time|article:published_time|last-modified|date)[^>]+content=["']([^"']+)["']/i) ??
    html.match(/content=["']([^"']+)["'][^>]+(?:article:modified_time|article:published_time)/i);
  const publishedDate = metaDateMatch?.[1]?.trim() ?? null;

  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

  return { title, text, publishedDate };
}

function computeRelevance(text: string, queryTerms: string[]): number {
  if (queryTerms.length === 0) return 0.25;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const t of queryTerms) {
    if (lower.includes(t)) hits += 1;
  }
  return Math.round((hits / queryTerms.length) * 1000) / 1000;
}

export class WebResearchEngine {
  private readonly sourcesRegistry: TrustedSourcesRegistry;
  private totalSearches = 0;
  private totalSearchMs = 0;
  private successfulFetches = 0;
  private acceptedResults = 0;
  private connectionFailures = 0;
  private lastSearchAtUtc: string | null = null;
  private lastQuery: string | null = null;
  private lastStatus: SearchTelemetrySnapshot['lastStatus'] = 'idle';
  private lastOutboundAt = 0;

  constructor(sourcesRegistry: TrustedSourcesRegistry) {
    this.sourcesRegistry = sourcesRegistry;
  }

  private async rateLimitDelay(): Promise<void> {
    const wait = Math.max(0, 450 - (Date.now() - this.lastOutboundAt));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastOutboundAt = Date.now();
  }

  private async fetchTrustedPage(
    src: TrustedKnowledgeSource,
    queryTerms: string[],
    validateUrlFn: (u: string) => URL,
    timeoutMs: number,
  ): Promise<WebEvidenceDocument | null> {
    await this.rateLimitDelay();
    const safeUrl = validateUrlFn(src.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const resp = await fetch(safeUrl.toString(), {
        headers: {
          Accept: 'text/html, application/json, text/plain',
          'User-Agent': 'JustAHumanModel-ResearchBot/1.0',
        },
        signal: controller.signal,
      });
      if (!resp.ok) {
        this.connectionFailures += 1;
        return null;
      }
      this.successfulFetches += 1;
      const body = await resp.text();
      const lastModHeader = resp.headers.get('last-modified');
      const extracted = stripHtmlClean(body);
      const excerpt = extracted.text.slice(0, 520);
      if (excerpt.length < 40) return null;

      const relevance = computeRelevance(`${src.siteName} ${extracted.title} ${excerpt}`, queryTerms);
      const sha256 = crypto.createHash('sha256').update(excerpt).digest('hex');
      const publishedOrUpdatedAt =
        extracted.publishedDate ||
        (lastModHeader && !Number.isNaN(new Date(lastModHeader).getTime())
          ? new Date(lastModHeader).toISOString()
          : src.lastKnownUpdateUtc);

      this.sourcesRegistry.recordSourceUsage(src.sourceId, 1);

      return {
        evidenceId: `ev_${sha256.slice(0, 10)}`,
        sourceId: src.sourceId,
        title: extracted.title || src.siteName,
        publisher: src.publisher,
        url: safeUrl.toString(),
        publishedOrUpdatedAt,
        excerpt,
        sha256,
        relevanceScore: Math.max(0.2, relevance),
        verified: true,
        provider: 'trusted_source_fetch',
      };
    } catch {
      this.connectionFailures += 1;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchOpenArxivOrWikipedia(
    analysis: QuestionAnalysis,
    validateUrlFn: (u: string) => URL,
    timeoutMs: number,
  ): Promise<WebEvidenceDocument[]> {
    const results: WebEvidenceDocument[] = [];
    const enQuery = analysis.expandedQueries.english[0] || analysis.coreTopic;

    // 1. Keyless Public arXiv Atom Feed for AI/ML/Science queries
    if (
      analysis.domain === 'Artificial Intelligence' ||
      analysis.domain === 'Machine Learning' ||
      analysis.domain === 'Science'
    ) {
      const arxivUrl = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(enQuery.slice(0, 80))}&start=0&max_results=2`;
      try {
        await this.rateLimitDelay();
        validateUrlFn(arxivUrl);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const resp = await fetch(arxivUrl, { signal: controller.signal });
          if (resp.ok) {
            this.successfulFetches += 1;
            const xml = await resp.text();
            const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
            for (const entry of entries.slice(0, 2)) {
              const idUrl = entry.match(/<id>([\s\S]*?)<\/id>/)?.[1]?.trim() ?? '';
              const title = (entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();
              const summary = (entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();
              const updated = entry.match(/<updated>([\s\S]*?)<\/updated>/)?.[1]?.trim() ?? null;
              if (idUrl.startsWith('https://') || idUrl.startsWith('http://')) {
                const safeIdUrl = idUrl.replace(/^http:\/\//, 'https://');
                const sha = crypto.createHash('sha256').update(summary).digest('hex');
                results.push({
                  evidenceId: `ev_${sha.slice(0, 10)}`,
                  title: title || 'arXiv Preprint',
                  publisher: 'arXiv / Cornell University',
                  url: safeIdUrl,
                  publishedOrUpdatedAt: updated,
                  excerpt: summary.slice(0, 480),
                  sha256: sha,
                  relevanceScore: 0.72,
                  verified: true,
                  provider: 'open_knowledge_api',
                });
              }
            }
          }
        } finally {
          clearTimeout(timer);
        }
      } catch {
        this.connectionFailures += 1;
      }
    }
    return results;
  }

  private async tryGeminiGroundingIfConfigured(
    query: string,
    validateUrlFn: (u: string) => URL,
    timeoutMs: number,
  ): Promise<WebEvidenceDocument[]> {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return [];
    try {
      const ai = new GoogleGenAI({ apiKey });
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Search grounding timeout')), timeoutMs),
      );
      const resp = await Promise.race([
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Find factual authoritative references for: ${query}`,
          config: { tools: [{ googleSearch: {} }] },
        }),
        timeoutPromise,
      ]);
      const chunks = resp.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const summary = (resp.text ?? '').trim();
      const out: WebEvidenceDocument[] = [];
      for (const c of chunks.slice(0, 3)) {
        const uri = c.web?.uri;
        if (!uri) continue;
        try {
          const safe = validateUrlFn(uri);
          const excerpt = summary.slice(0, 420) || c.web?.title || safe.hostname;
          const sha = crypto.createHash('sha256').update(`${safe.toString()}:${excerpt}`).digest('hex');
          out.push({
            evidenceId: `ev_${sha.slice(0, 10)}`,
            title: c.web?.title || safe.hostname,
            publisher: safe.hostname,
            url: safe.toString(),
            publishedOrUpdatedAt: new Date().toISOString(),
            excerpt,
            sha256: sha,
            relevanceScore: 0.75,
            verified: true,
            provider: 'gemini_search_grounding',
          });
        } catch {
          // Skip invalid URLs
        }
      }
      return out;
    } catch {
      this.connectionFailures += 1;
      return [];
    }
  }

  public async research(params: {
    analysis: QuestionAnalysis;
    validateUrlFn: (u: string) => URL;
    timeoutMs?: number;
    simulateOffline?: boolean;
  }): Promise<WebResearchRunResult> {
    const started = performance.now();
    this.totalSearches += 1;
    this.lastSearchAtUtc = new Date().toISOString();
    this.lastQuery = params.analysis.originalQuery;

    const timeoutMs = Math.min(12000, Math.max(2500, params.timeoutMs ?? 6000));
    const queriesUsed = [
      ...params.analysis.expandedQueries.arabic,
      ...params.analysis.expandedQueries.english,
    ];

    if (params.simulateOffline) {
      this.connectionFailures += 1;
      this.lastStatus = 'offline';
      const durationMs = Math.round((performance.now() - started) * 100) / 100;
      this.totalSearchMs += durationMs;
      return {
        executed: true,
        providerUsed: 'offline_fallback',
        queriesUsed,
        evidences: [],
        rejectedUrls: [],
        durationMs,
        connectionError: 'تعذر الوصول إلى المصادر الخارجية (انقطاع الاتصال الشبكي أو انتهاء المهلة).',
      };
    }

    const candidates = this.sourcesRegistry.selectCandidateSources(
      params.analysis.domain,
      `${params.analysis.originalQuery} ${params.analysis.expandedQueries.english.join(' ')}`,
      2,
    );

    const queryTerms = `${params.analysis.originalQuery} ${params.analysis.expandedQueries.english.join(' ')}`
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3);

    const fetchedList: WebEvidenceDocument[] = [];
    const rejectedUrls: Array<{ url: string; reason: string }> = [];

    for (const src of candidates) {
      const doc = await this.fetchTrustedPage(src, queryTerms, params.validateUrlFn, timeoutMs);
      if (doc) fetchedList.push(doc);
      else rejectedUrls.push({ url: src.url, reason: 'تعذر جلب المحتوى أو عدم مطابقة شروط الاستخراج' });
    }

    const openDocs = await this.fetchOpenArxivOrWikipedia(params.analysis, params.validateUrlFn, timeoutMs);
    fetchedList.push(...openDocs);

    if (fetchedList.length === 0) {
      const grounded = await this.tryGeminiGroundingIfConfigured(
        params.analysis.expandedQueries.english[0] || params.analysis.originalQuery,
        params.validateUrlFn,
        timeoutMs,
      );
      fetchedList.push(...grounded);
    }

    // Deduplicate by URL & SHA-256
    const seen = new Set<string>();
    const deduped: WebEvidenceDocument[] = [];
    for (const ev of fetchedList) {
      const key = `${ev.url}|${ev.sha256}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(ev);
    }

    deduped.sort((a, b) => b.relevanceScore - a.relevanceScore);
    const accepted = deduped.slice(0, 4);
    this.acceptedResults += accepted.length;
    this.lastStatus = accepted.length > 0 ? 'ok' : 'degraded';

    const durationMs = Math.max(1, Math.round((performance.now() - started) * 100) / 100);
    this.totalSearchMs += durationMs;

    return {
      executed: true,
      providerUsed:
        accepted[0]?.provider ?? (candidates.length > 0 ? 'trusted_source_fetch' : 'no_external_hit'),
      queriesUsed,
      evidences: accepted,
      rejectedUrls,
      durationMs,
      connectionError:
        accepted.length === 0 && rejectedUrls.length > 0
          ? 'لم تنجح عمليات الجلب الخارجية أو تعذر استخراج أدلة مطابقة للسؤال.'
          : null,
    };
  }

  public getTelemetry(): SearchTelemetrySnapshot {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    return {
      totalSearches: this.totalSearches,
      avgSearchTimeMs:
        this.totalSearches > 0
          ? Math.round((this.totalSearchMs / this.totalSearches) * 100) / 100
          : 0,
      successfulFetches: this.successfulFetches,
      acceptedResults: this.acceptedResults,
      connectionFailures: this.connectionFailures,
      lastSearchAtUtc: this.lastSearchAtUtc,
      lastQuery: this.lastQuery,
      lastStatus: this.lastStatus,
      apiKeySearchConfigured: Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY'),
    };
  }
}
