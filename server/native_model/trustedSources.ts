import crypto from 'crypto';
import { LocalDiskStorageAdapter } from './storageLayout.ts';

export const TRUSTED_SOURCE_DOMAINS = [
  'Artificial Intelligence',
  'Machine Learning',
  'Software Engineering',
  'Cybersecurity',
  'Science',
  'Medicine',
  'Agriculture',
  'Economics',
  'Geography',
  'Education',
  'Government',
  'International Organizations',
  'General Knowledge',
] as const;

export type TrustedSourceDomain = (typeof TRUSTED_SOURCE_DOMAINS)[number];

export type SourceVerificationStatus = 'verified' | 'pending_review' | 'unreachable' | 'stale';
export type SourceAccessStatus = 'reachable' | 'rate_limited' | 'unreachable' | 'untested';
export type SourceTrustTier = 'tier_1_official' | 'tier_2_academic' | 'tier_3_community';

export interface TrustedKnowledgeSource {
  sourceId: string;
  siteName: string;
  publisher: string;
  url: string;
  domain: TrustedSourceDomain;
  sourceType: 'official_docs' | 'research_archive' | 'standards_body' | 'repository' | 'statistical_portal';
  language: 'en' | 'ar' | 'ar-en';
  verificationStatus: SourceVerificationStatus;
  lastCheckedAtUtc: string | null;
  lastKnownUpdateUtc: string | null;
  lastFetchedAtUtc?: string | null;
  contentSha256?: string | null;
  indexedChunksCount?: number;
  extractedTitle?: string | null;
  extractedExcerpt?: string | null;
  accessStatus: SourceAccessStatus;
  trustTier: SourceTrustTier;
  indexedDocsCount: number;
  enabled: boolean;
  notes?: string;
}

const INITIAL_TRUSTED_SOURCES: Array<
  Omit<TrustedKnowledgeSource, 'sourceId' | 'lastCheckedAtUtc' | 'lastKnownUpdateUtc' | 'indexedDocsCount' | 'enabled'>
> = [
  // Observability & Telemetry
  {
    siteName: 'OpenTelemetry Documentation',
    publisher: 'Cloud Native Computing Foundation (CNCF)',
    url: 'https://opentelemetry.io/docs/',
    domain: 'Software Engineering',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  // Artificial Intelligence & ML
  {
    siteName: 'Hugging Face Documentation',
    publisher: 'Hugging Face',
    url: 'https://huggingface.co/docs',
    domain: 'Artificial Intelligence',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Hugging Face Prompt Engineering',
    publisher: 'Hugging Face',
    url: 'https://huggingface.co/docs/transformers/tasks/prompting',
    domain: 'Machine Learning',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'PyTorch Documentation',
    publisher: 'PyTorch Foundation / Linux Foundation',
    url: 'https://docs.pytorch.org/',
    domain: 'Machine Learning',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Google AI for Developers',
    publisher: 'Google',
    url: 'https://ai.google.dev/',
    domain: 'Artificial Intelligence',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Google Cloud Documentation',
    publisher: 'Google Cloud',
    url: 'https://cloud.google.com/docs',
    domain: 'Software Engineering',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'SentencePiece',
    publisher: 'Google Research',
    url: 'https://github.com/google/sentencepiece',
    domain: 'Machine Learning',
    sourceType: 'repository',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'arXiv',
    publisher: 'Cornell University',
    url: 'https://arxiv.org/',
    domain: 'Artificial Intelligence',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_2_academic',
  },
  {
    siteName: 'ACL Anthology',
    publisher: 'Association for Computational Linguistics',
    url: 'https://aclanthology.org/',
    domain: 'Artificial Intelligence',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_2_academic',
  },
  {
    siteName: 'Papers with Code',
    publisher: 'Meta AI / Community',
    url: 'https://paperswithcode.com/',
    domain: 'Machine Learning',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_2_academic',
  },
  // Search & Knowledge Retrieval (RAG)
  {
    siteName: 'Microsoft RAG Architecture',
    publisher: 'Microsoft Learn',
    url: 'https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/',
    domain: 'Artificial Intelligence',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Microsoft RAG Prompt Engineering',
    publisher: 'Microsoft Learn',
    url: 'https://learn.microsoft.com/en-us/azure/architecture/ai-ml/guide/rag/rag-prompt-engineering',
    domain: 'Artificial Intelligence',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  // Programming & Development
  {
    siteName: 'Python Documentation',
    publisher: 'Python Software Foundation',
    url: 'https://docs.python.org/3/',
    domain: 'Software Engineering',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'FastAPI Documentation',
    publisher: 'Tiangolo / FastAPI',
    url: 'https://fastapi.tiangolo.com/',
    domain: 'Software Engineering',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'MDN Web Docs',
    publisher: 'Mozilla',
    url: 'https://developer.mozilla.org/',
    domain: 'Software Engineering',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Docker Documentation',
    publisher: 'Docker Inc.',
    url: 'https://docs.docker.com/',
    domain: 'Software Engineering',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Git Reference Documentation',
    publisher: 'Git Project',
    url: 'https://git-scm.com/doc',
    domain: 'Software Engineering',
    sourceType: 'official_docs',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  // Cybersecurity & AI Safety
  {
    siteName: 'OWASP Foundation',
    publisher: 'OWASP',
    url: 'https://owasp.org/',
    domain: 'Cybersecurity',
    sourceType: 'standards_body',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'OWASP LLM Top 10',
    publisher: 'OWASP',
    url: 'https://owasp.org/www-project-top-10-for-large-language-model-applications/',
    domain: 'Cybersecurity',
    sourceType: 'standards_body',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'NIST Portal',
    publisher: 'National Institute of Standards and Technology',
    url: 'https://www.nist.gov/',
    domain: 'Government',
    sourceType: 'standards_body',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'NIST AI Risk Management Framework',
    publisher: 'NIST',
    url: 'https://www.nist.gov/itl/ai-risk-management-framework',
    domain: 'Cybersecurity',
    sourceType: 'standards_body',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'MITRE ATT&CK',
    publisher: 'MITRE Corporation',
    url: 'https://attack.mitre.org/',
    domain: 'Cybersecurity',
    sourceType: 'standards_body',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'CISA Cybersecurity Advisories',
    publisher: 'Cybersecurity and Infrastructure Security Agency',
    url: 'https://www.cisa.gov/',
    domain: 'Government',
    sourceType: 'standards_body',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  // Science & Health
  {
    siteName: 'PubMed',
    publisher: 'U.S. National Library of Medicine (NIH)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/',
    domain: 'Medicine',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'NCBI',
    publisher: 'National Center for Biotechnology Information',
    url: 'https://www.ncbi.nlm.nih.gov/',
    domain: 'Science',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'World Health Organization (WHO)',
    publisher: 'World Health Organization',
    url: 'https://www.who.int/',
    domain: 'Medicine',
    sourceType: 'international_org' as never, // mapped safely below
    language: 'ar-en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Nature Portfolio',
    publisher: 'Springer Nature',
    url: 'https://www.nature.com/',
    domain: 'Science',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_2_academic',
  },
  {
    siteName: 'Science (AAAS)',
    publisher: 'American Association for the Advancement of Science',
    url: 'https://www.science.org/',
    domain: 'Science',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_2_academic',
  },
  {
    siteName: 'Cochrane Library',
    publisher: 'Cochrane Collaboration',
    url: 'https://www.cochranelibrary.com/',
    domain: 'Medicine',
    sourceType: 'research_archive',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_2_academic',
  },
  // Economics & Global Data
  {
    siteName: 'World Bank',
    publisher: 'World Bank Group',
    url: 'https://www.worldbank.org/',
    domain: 'Economics',
    sourceType: 'statistical_portal',
    language: 'ar-en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'World Bank Open Data',
    publisher: 'World Bank Group',
    url: 'https://data.worldbank.org/',
    domain: 'Economics',
    sourceType: 'statistical_portal',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'International Monetary Fund (IMF)',
    publisher: 'IMF',
    url: 'https://www.imf.org/',
    domain: 'Economics',
    sourceType: 'statistical_portal',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'UN Data',
    publisher: 'United Nations',
    url: 'https://data.un.org/',
    domain: 'International Organizations',
    sourceType: 'statistical_portal',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'FAO (Food and Agriculture Organization)',
    publisher: 'United Nations FAO',
    url: 'https://www.fao.org/',
    domain: 'Agriculture',
    sourceType: 'statistical_portal',
    language: 'ar-en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_1_official',
  },
  {
    siteName: 'Our World in Data',
    publisher: 'Global Change Data Lab / Oxford',
    url: 'https://ourworldindata.org/',
    domain: 'Economics',
    sourceType: 'statistical_portal',
    language: 'en',
    verificationStatus: 'verified',
    accessStatus: 'untested',
    trustTier: 'tier_2_academic',
  },
];

function makeSourceId(url: string): string {
  return `src_${crypto.createHash('sha256').update(url.toLowerCase()).digest('hex').slice(0, 10)}`;
}

export class TrustedSourcesRegistry {
  private readonly storage: LocalDiskStorageAdapter;
  private sources: TrustedKnowledgeSource[] = [];
  private usageCounts: Map<string, number> = new Map();

  constructor(storage: LocalDiskStorageAdapter) {
    this.storage = storage;
    this.load();
  }

  private load(): void {
    const saved = this.storage.readJson<{
      sources: TrustedKnowledgeSource[];
      usageCounts?: Record<string, number>;
    }>('sources', 'trusted_sources.json');

    if (saved && Array.isArray(saved.sources) && saved.sources.length > 0) {
      this.sources = saved.sources;
      const existingUrls = new Set(this.sources.map((s) => s.url.toLowerCase()));
      let addedMissing = false;
      for (const item of INITIAL_TRUSTED_SOURCES) {
        if (!existingUrls.has(item.url.toLowerCase())) {
          this.sources.unshift({
            ...item,
            sourceType:
              item.sourceType === ('international_org' as unknown)
                ? 'standards_body'
                : item.sourceType,
            sourceId: makeSourceId(item.url),
            lastCheckedAtUtc: null,
            lastKnownUpdateUtc: null,
            lastFetchedAtUtc: null,
            contentSha256: null,
            indexedChunksCount: 0,
            extractedTitle: null,
            extractedExcerpt: null,
            indexedDocsCount: 0,
            enabled: true,
            notes: 'مصدر مرجعي معتمد ضمن القائمة التأسيسية — لم تُفهرس صفحاته بعد حتى يُطلب الجلب الفعلي.',
          });
          addedMissing = true;
        }
      }
      if (saved.usageCounts) {
        Object.entries(saved.usageCounts).forEach(([k, v]) => this.usageCounts.set(k, v));
      }
      if (addedMissing) this.persist();
      return;
    }

    this.sources = INITIAL_TRUSTED_SOURCES.map((item) => ({
      ...item,
      sourceType:
        item.sourceType === ('international_org' as unknown)
          ? 'standards_body'
          : item.sourceType,
      sourceId: makeSourceId(item.url),
      lastCheckedAtUtc: null,
      lastKnownUpdateUtc: null,
      lastFetchedAtUtc: null,
      contentSha256: null,
      indexedChunksCount: 0,
      extractedTitle: null,
      extractedExcerpt: null,
      indexedDocsCount: 0,
      enabled: true,
      notes: 'مصدر مرجعي معتمد ضمن القائمة التأسيسية — يخضع لفحص كل وثيقة وتاريخها عند الاسترجاع.',
    }));
    this.persist();
  }

  private persist(): void {
    const usageObj: Record<string, number> = {};
    this.usageCounts.forEach((v, k) => {
      usageObj[k] = v;
    });
    this.storage.writeJson('sources', 'trusted_sources.json', {
      sources: this.sources,
      usageCounts: usageObj,
    });
  }

  public listSources(domain?: string): TrustedKnowledgeSource[] {
    if (!domain || domain === 'all') return this.sources;
    return this.sources.filter((s) => s.domain === domain);
  }

  public getSourceById(sourceId: string): TrustedKnowledgeSource | undefined {
    return this.sources.find((s) => s.sourceId === sourceId);
  }

  public addSource(
    input: {
      siteName: string;
      publisher: string;
      url: string;
      domain: TrustedSourceDomain;
      sourceType?: TrustedKnowledgeSource['sourceType'];
      language?: TrustedKnowledgeSource['language'];
      trustTier?: SourceTrustTier;
      notes?: string;
    },
    validateUrlFn: (u: string) => URL,
  ): TrustedKnowledgeSource {
    const safeUrl = validateUrlFn(input.url.trim());
    const normalizedUrl = safeUrl.toString();
    const existing = this.sources.find((s) => s.url.toLowerCase() === normalizedUrl.toLowerCase());
    if (existing) throw new Error('هذا الرابط مسجل بالفعل في مكتبة المصادر الموثوقة.');

    const created: TrustedKnowledgeSource = {
      sourceId: makeSourceId(normalizedUrl),
      siteName: input.siteName.trim().slice(0, 120),
      publisher: input.publisher.trim().slice(0, 120),
      url: normalizedUrl,
      domain: TRUSTED_SOURCE_DOMAINS.includes(input.domain) ? input.domain : 'General Knowledge',
      sourceType: input.sourceType ?? 'official_docs',
      language: input.language ?? 'en',
      verificationStatus: 'pending_review',
      lastCheckedAtUtc: null,
      lastKnownUpdateUtc: null,
      lastFetchedAtUtc: null,
      contentSha256: null,
      indexedChunksCount: 0,
      extractedTitle: null,
      extractedExcerpt: null,
      accessStatus: 'untested',
      trustTier: input.trustTier ?? 'tier_2_academic',
      indexedDocsCount: 0,
      enabled: true,
      notes: input.notes?.trim().slice(0, 300),
    };
    this.sources.unshift(created);
    this.persist();
    return created;
  }

  public updateSource(
    sourceId: string,
    patch: Partial<
      Pick<
        TrustedKnowledgeSource,
        'siteName' | 'publisher' | 'domain' | 'sourceType' | 'language' | 'trustTier' | 'verificationStatus' | 'enabled' | 'notes'
      >
    >,
  ): TrustedKnowledgeSource {
    const target = this.sources.find((s) => s.sourceId === sourceId);
    if (!target) throw new Error('Source not found.');
    Object.assign(target, patch);
    this.persist();
    return target;
  }

  public deleteSource(sourceId: string): boolean {
    const before = this.sources.length;
    this.sources = this.sources.filter((s) => s.sourceId !== sourceId);
    if (this.sources.length !== before) {
      this.persist();
      return true;
    }
    return false;
  }

  public recordSourceUsage(sourceId: string, indexedDelta = 0): void {
    this.usageCounts.set(sourceId, (this.usageCounts.get(sourceId) ?? 0) + 1);
    const target = this.sources.find((s) => s.sourceId === sourceId);
    if (target && indexedDelta > 0) {
      target.indexedDocsCount += indexedDelta;
    }
    this.persist();
  }

  public async verifySourceReachability(
    sourceId: string,
    validateUrlFn: (u: string) => URL,
  ): Promise<TrustedKnowledgeSource> {
    const target = this.sources.find((s) => s.sourceId === sourceId);
    if (!target) throw new Error('Source not found.');
    const safeUrl = validateUrlFn(target.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    target.lastCheckedAtUtc = new Date().toISOString();

    try {
      const resp = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers: { 'User-Agent': 'JustAHumanModel-Verifier/1.0' },
        signal: controller.signal,
      });
      if (resp.status === 429) {
        target.accessStatus = 'rate_limited';
      } else if (resp.ok) {
        target.accessStatus = 'reachable';
        target.verificationStatus = 'verified';
        const lastMod = resp.headers.get('last-modified');
        if (lastMod) {
          const parsedDate = new Date(lastMod);
          if (!Number.isNaN(parsedDate.getTime())) {
            target.lastKnownUpdateUtc = parsedDate.toISOString();
          }
        }
      } else {
        target.accessStatus = 'unreachable';
        target.verificationStatus = 'unreachable';
      }
    } catch {
      target.accessStatus = 'unreachable';
      target.verificationStatus = 'unreachable';
    } finally {
      clearTimeout(timer);
      this.persist();
    }
    return target;
  }

  public async fetchAndIndexSourceContent(
    sourceId: string,
    ingestDocFn: (doc: { title: string; source: string; sourceVersion?: string; content: string }) => {
      docId: string;
      chunkCount: number;
      sha256: string;
    },
    validateUrlFn: (u: string) => URL,
  ): Promise<{
    source: TrustedKnowledgeSource;
    indexed: boolean;
    docId?: string;
    chunkCount?: number;
    error?: string;
  }> {
    const target = this.sources.find((s) => s.sourceId === sourceId);
    if (!target) throw new Error('Source not found.');

    const safeUrl = validateUrlFn(target.url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const nowUtc = new Date().toISOString();
    target.lastCheckedAtUtc = nowUtc;

    try {
      const resp = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'text/html, application/json, text/plain',
          'User-Agent': 'JustAHumanModel-Crawler/1.0',
        },
        signal: controller.signal,
      });

      if (resp.status === 429) {
        target.accessStatus = 'rate_limited';
        this.persist();
        return { source: target, indexed: false, error: 'HTTP 429 Rate Limited by source.' };
      }
      if (!resp.ok) {
        target.accessStatus = 'unreachable';
        target.verificationStatus = 'unreachable';
        this.persist();
        return { source: target, indexed: false, error: `HTTP ${resp.status} while fetching source.` };
      }

      const rawBody = await resp.text();
      const titleMatch = rawBody.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const extractedTitle = (titleMatch?.[1] ?? target.siteName).replace(/\s+/g, ' ').trim().slice(0, 140);
      const metaDateMatch =
        rawBody.match(/<meta[^>]+(?:article:modified_time|article:published_time|last-modified|date)[^>]+content=["']([^"']+)["']/i) ??
        rawBody.match(/content=["']([^"']+)["'][^>]+(?:article:modified_time|article:published_time)/i);
      const lastModHeader = resp.headers.get('last-modified');
      const rawDate = metaDateMatch?.[1]?.trim() || lastModHeader;
      if (rawDate && !Number.isNaN(new Date(rawDate).getTime())) {
        target.lastKnownUpdateUtc = new Date(rawDate).toISOString();
      }

      const cleanText = rawBody
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim();

      if (cleanText.length < 40) {
        target.accessStatus = 'reachable';
        target.verificationStatus = 'pending_review';
        this.persist();
        return { source: target, indexed: false, error: 'Page returned insufficient readable text to index.' };
      }

      const contentSlice = cleanText.slice(0, 6000);
      const doc = ingestDocFn({
        title: `${target.siteName}: ${extractedTitle}`,
        source: `trusted_source:${target.url}`,
        sourceVersion: target.lastKnownUpdateUtc?.slice(0, 10) || nowUtc.slice(0, 10),
        content: contentSlice,
      });

      target.accessStatus = 'reachable';
      target.verificationStatus = 'verified';
      target.lastFetchedAtUtc = nowUtc;
      target.contentSha256 = doc.sha256;
      target.extractedTitle = extractedTitle;
      target.extractedExcerpt = contentSlice.slice(0, 260);
      target.indexedDocsCount += 1;
      target.indexedChunksCount = (target.indexedChunksCount ?? 0) + doc.chunkCount;
      this.persist();

      return {
        source: target,
        indexed: true,
        docId: doc.docId,
        chunkCount: doc.chunkCount,
      };
    } catch (err) {
      target.accessStatus = 'unreachable';
      target.verificationStatus = 'unreachable';
      this.persist();
      return {
        source: target,
        indexed: false,
        error: err instanceof Error ? err.message : 'Network error fetching source.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public selectCandidateSources(domain: TrustedSourceDomain, queryText: string, maxCount = 3): TrustedKnowledgeSource[] {
    const lower = queryText.toLowerCase();
    const enabled = this.sources.filter((s) => s.enabled);

    const scored = enabled.map((s) => {
      let score = 0;
      if (s.domain === domain) score += 10;
      if (s.trustTier === 'tier_1_official') score += 3;
      if (s.verificationStatus === 'verified') score += 2;
      if (s.accessStatus === 'unreachable') score -= 6;
      const keywords = `${s.siteName} ${s.publisher} ${s.url}`.toLowerCase().split(/[^a-z0-9]+/);
      for (const kw of keywords) {
        if (kw.length >= 3 && lower.includes(kw)) score += 6;
      }
      return { source: s, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, maxCount).map((x) => x.source);
  }

  public getSourceMetrics(): {
    totalSources: number;
    enabledSources: number;
    verifiedSources: number;
    unavailableSources: number;
    staleSources: number;
    byDomain: Record<string, number>;
    topUsedSources: Array<{ sourceId: string; siteName: string; domain: string; uses: number }>;
  } {
    const byDomain: Record<string, number> = {};
    let verifiedSources = 0;
    let unavailableSources = 0;
    let staleSources = 0;
    let enabledSources = 0;

    const sixMonthsAgo = Date.now() - 180 * 24 * 60 * 60 * 1000;

    for (const s of this.sources) {
      if (s.enabled) enabledSources += 1;
      if (s.verificationStatus === 'verified') verifiedSources += 1;
      if (s.verificationStatus === 'unreachable' || s.accessStatus === 'unreachable') unavailableSources += 1;
      if (s.lastKnownUpdateUtc && new Date(s.lastKnownUpdateUtc).getTime() < sixMonthsAgo) staleSources += 1;
      byDomain[s.domain] = (byDomain[s.domain] ?? 0) + 1;
    }

    const topUsedSources = Array.from(this.usageCounts.entries())
      .map(([sourceId, uses]) => {
        const s = this.getSourceById(sourceId);
        return {
          sourceId,
          siteName: s?.siteName ?? sourceId,
          domain: s?.domain ?? 'Unknown',
          uses,
        };
      })
      .sort((a, b) => b.uses - a.uses)
      .slice(0, 6);

    return {
      totalSources: this.sources.length,
      enabledSources,
      verifiedSources,
      unavailableSources,
      staleSources,
      byDomain,
      topUsedSources,
    };
  }
}
