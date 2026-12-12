import 'dotenv/config';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import { MongoClient } from 'mongodb';
import { GoogleGenAI, Type } from '@google/genai';
import {
  cleanAndNormalizeRecords,
  parseCsvText,
  parseGeoJsonFeatures,
  parseKmlText,
} from './src/lib/pipelineEngine.ts';
import { DataAcquisitionManager } from './server/ingestionManager.ts';
import { JustAHumanRuntime } from './server/native_model/registryAndCognitive.ts';
import { registerNativeOsRoutes } from './server/nativeRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const DB_NAME = process.env.NEXUS_DB_NAME?.trim() || 'intelligence-core';
const COLLECTION_NAME = process.env.NEXUS_COLLECTION?.trim() || 'records';
const NEXUS_TIMEOUT_MS = Math.min(
  60000,
  Math.max(3000, (Number(process.env.NEXUS_TIMEOUT) || 15) * 1000),
);

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface FirebaseConfigFile {
  apiKey?: string;
  projectId?: string;
  firestoreDatabaseId?: string;
}

function readFirebaseConfig(): FirebaseConfigFile {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseConfigFile;
  } catch {
    return {};
  }
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (!net.isIP(ip)) return false;
  if (ip === '127.0.0.1' || ip === '::1' || ip === '0.0.0.0') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.') || ip.startsWith('169.254.')) return true;
  if (ip.startsWith('172.')) {
    const second = Number(ip.split('.')[1]);
    if (second >= 16 && second <= 31) return true;
  }
  if (ip.toLowerCase().startsWith('fc') || ip.toLowerCase().startsWith('fd') || ip.toLowerCase().startsWith('fe80:')) {
    return true;
  }
  return false;
}

function validateExternalUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only HTTP and HTTPS protocols are permitted.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    isPrivateOrLoopbackIp(host)
  ) {
    throw new Error('Private, loopback, or metadata addresses are blocked.');
  }
  return parsed;
}

function containsMongoOperators(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(containsMongoOperators);
  return Object.entries(value as Record<string, unknown>).some(
    ([key, val]) => key.startsWith('$') || containsMongoOperators(val),
  );
}

interface AuthedRequest extends Request {
  authUid?: string;
  authEmail?: string;
}

async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  const fbConfig = readFirebaseConfig();
  if (!fbConfig.apiKey) {
    res.status(500).json({ error: 'Firebase client configuration unavailable.' });
    return;
  }

  try {
    const verifyResp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fbConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    );
    if (!verifyResp.ok) {
      res.status(401).json({ error: 'Invalid or expired authentication token.' });
      return;
    }
    const payload = (await verifyResp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = payload.users?.[0];
    if (!user?.localId || !user.emailVerified) {
      res.status(403).json({ error: 'Verified email account is required.' });
      return;
    }
    req.authUid = user.localId;
    req.authEmail = user.email;
    next();
  } catch {
    res.status(401).json({ error: 'Unable to verify authentication token.' });
  }
}

const ALLOWED_PYTHON_FILES: Record<string, string> = {
  'nexus_pipeline.py': path.resolve(__dirname, 'python', 'nexus_pipeline.py'),
  'requirements.txt': path.resolve(__dirname, 'python', 'requirements.txt'),
  'sample_data.json': path.resolve(__dirname, 'python', 'sample_data.json'),
  'sample_data.csv': path.resolve(__dirname, 'python', 'sample_data.csv'),
  'test_pipeline.py': path.resolve(__dirname, 'python', 'test_pipeline.py'),
  '.env.example': path.resolve(__dirname, '.env.example'),
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  const nativeRuntime = new JustAHumanRuntime(path.resolve(__dirname, 'storage'));
  const ingestionManager = new DataAcquisitionManager(nativeRuntime);
  registerNativeOsRoutes(app, nativeRuntime, ingestionManager, validateExternalUrl, readFirebaseConfig);

  app.get('/api/health', (_req, res) => {
    const fbConfig = readFirebaseConfig();
    res.json({
      service: 'nexus-intelligence-core',
      nativeModelVersion: nativeRuntime.activeModel.config.version,
      nativeParameterCount: nativeRuntime.activeModel.parameterCount,
      database: fbConfig.firestoreDatabaseId || DB_NAME,
      collection: COLLECTION_NAME,
      firestoreConfigured: Boolean(fbConfig.projectId),
      mongodbConfigured: Boolean(process.env.MONGODB_URI),
      timeoutSeconds: NEXUS_TIMEOUT_MS / 1000,
      timestampUtc: new Date().toISOString(),
    });
  });

  app.get('/api/python-files', (_req, res) => {
    const files: Record<string, string> = {};
    for (const [name, fullPath] of Object.entries(ALLOWED_PYTHON_FILES)) {
      if (fs.existsSync(fullPath)) {
        files[name] = fs.readFileSync(fullPath, 'utf-8');
      }
    }
    res.json({ files });
  });

  app.post('/api/pipeline/clean', async (req, res) => {
    const startedAt = Date.now();
    try {
      const body = req.body as {
        format?: 'json' | 'csv' | 'geojson' | 'kml' | 'excel_rows' | 'sample_json' | 'sample_csv';
        payload?: unknown;
        sourceLabel?: string;
      };

      let rawRows: Record<string, unknown>[] = [];
      let sourceLabel = typeof body.sourceLabel === 'string' && body.sourceLabel.trim()
        ? body.sourceLabel.trim().slice(0, 100)
        : 'pipeline:manual';

      if (body.format === 'sample_json') {
        const samplePath = ALLOWED_PYTHON_FILES['sample_data.json'];
        rawRows = JSON.parse(fs.readFileSync(samplePath, 'utf-8')) as Record<string, unknown>[];
        sourceLabel = 'json:sample_data.json';
      } else if (body.format === 'sample_csv') {
        const samplePath = ALLOWED_PYTHON_FILES['sample_data.csv'];
        rawRows = parseCsvText(fs.readFileSync(samplePath, 'utf-8'));
        sourceLabel = 'csv:sample_data.csv';
      } else if (body.format === 'excel_rows' && Array.isArray(body.payload)) {
        rawRows = body.payload as Record<string, unknown>[];
        sourceLabel = body.sourceLabel?.trim() || 'excel:upload';
      } else if (body.format === 'csv' && typeof body.payload === 'string') {
        rawRows = parseCsvText(body.payload);
        sourceLabel = body.sourceLabel?.trim() || 'csv:upload';
      } else if (body.format === 'kml' && typeof body.payload === 'string') {
        rawRows = parseKmlText(body.payload);
        sourceLabel = body.sourceLabel?.trim() || 'kml:upload';
      } else if (body.format === 'geojson') {
        const parsed =
          typeof body.payload === 'string' ? JSON.parse(body.payload) : body.payload;
        rawRows = parseGeoJsonFeatures(parsed);
        sourceLabel = body.sourceLabel?.trim() || 'geojson:upload';
      } else if (body.format === 'json') {
        const parsed =
          typeof body.payload === 'string' ? JSON.parse(body.payload) : body.payload;
        if (parsed && typeof parsed === 'object' && (parsed as { type?: string }).type === 'FeatureCollection') {
          rawRows = parseGeoJsonFeatures(parsed);
        } else if (Array.isArray(parsed)) {
          rawRows = parsed as Record<string, unknown>[];
        } else if (parsed && typeof parsed === 'object') {
          const obj = parsed as Record<string, unknown>;
          const arr = obj.records ?? obj.data ?? obj.items;
          if (Array.isArray(arr)) rawRows = arr as Record<string, unknown>[];
        }
      } else {
        res.status(400).json({ error: 'Unsupported format or empty payload.' });
        return;
      }

      if (rawRows.length > 200) {
        res.status(400).json({ error: 'Batch limit is 200 raw rows per request.' });
        return;
      }

      const result = await cleanAndNormalizeRecords(rawRows, sourceLabel);
      res.json({ ...result, durationMs: Date.now() - startedAt });
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Invalid input payload.',
      });
    }
  });

  app.post('/api/pipeline/fetch-url', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    try {
      const { url } = req.body as { url?: unknown };
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ error: 'A valid external URL is required.' });
        return;
      }

      const safeUrl = validateExternalUrl(url.trim());
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), NEXUS_TIMEOUT_MS);

      try {
        const externalRes = await fetch(safeUrl.toString(), {
          headers: { Accept: 'application/json, text/csv, text/plain' },
          signal: controller.signal,
        });
        if (!externalRes.ok) {
          res.status(502).json({ error: `Upstream source returned HTTP ${externalRes.status}` });
          return;
        }
        const contentType = externalRes.headers.get('content-type') || '';
        const textBody = await externalRes.text();
        let rows: unknown[] = [];

        if (contentType.includes('csv') || safeUrl.pathname.toLowerCase().endsWith('.csv')) {
          rows = parseCsvText(textBody);
        } else {
          const data = JSON.parse(textBody) as unknown;
          if (data && typeof data === 'object' && (data as { type?: string }).type === 'FeatureCollection') {
            rows = parseGeoJsonFeatures(data);
          } else if (Array.isArray(data)) {
            rows = data;
          } else if (data && typeof data === 'object') {
            const obj = data as Record<string, unknown>;
            const candidate = obj.records ?? obj.data ?? obj.items ?? [];
            rows = Array.isArray(candidate) ? candidate : [];
          }
        }

        if (!Array.isArray(rows) || rows.length === 0) {
          res.status(422).json({ error: 'External response did not yield valid structured records.' });
          return;
        }

        const result = await cleanAndNormalizeRecords(
          rows.slice(0, 100) as Record<string, unknown>[],
          `api:${safeUrl.hostname}`,
        );
        res.json({ ...result, durationMs: Date.now() - startedAt });
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        res.status(504).json({
          error: `NEXUS_TIMEOUT (${NEXUS_TIMEOUT_MS / 1000}s) exceeded while fetching external source.`,
          timeout: true,
          durationMs: Date.now() - startedAt,
        });
        return;
      }
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Unable to fetch external source.',
      });
    }
  });

  app.post('/api/pipeline/web-search', async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured for Open Web Search.',
      });
      return;
    }

    try {
      const { query, entityHint } = req.body as { query?: unknown; entityHint?: unknown };
      const cleanQuery = typeof query === 'string' ? query.trim().slice(0, 300) : '';
      if (!cleanQuery) {
        res.status(400).json({ error: 'Search topic or query is required.' });
        return;
      }

      const cleanHint = typeof entityHint === 'string' ? entityHint.trim().slice(0, 120) : '';
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error(`NEXUS_TIMEOUT (${NEXUS_TIMEOUT_MS / 1000}s) exceeded.`)), NEXUS_TIMEOUT_MS);
      });

      const searchResponse = await Promise.race([
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Search the open web for factual reports and verifiable metrics about: "${cleanQuery}". Summarize key factual findings concisely in Arabic.`,
          config: {
            tools: [{ googleSearch: {} }],
          },
        }),
        timeoutPromise,
      ]);

      const chunks = searchResponse.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const webSources = chunks
        .map((c) => c.web)
        .filter((w): w is { uri?: string; title?: string } => Boolean(w && w.uri));

      const summaryText = (searchResponse.text ?? '').trim();
      const nowUtc = new Date().toISOString();

      const rawRows: Record<string, unknown>[] =
        webSources.length > 0
          ? webSources.slice(0, 8).map((src, idx) => ({
              id: `WEB-${Date.now().toString().slice(-5)}-${idx + 1}`,
              title: src.title || `${cleanQuery.slice(0, 80)} #${idx + 1}`,
              entity_name: cleanHint || cleanQuery.slice(0, 80),
              source: 'web:google-search',
              category: 'open_web_report',
              metric_value: idx + 1,
              currency_or_unit: 'SRC',
              url: src.uri,
              ingested_at: nowUtc,
              raw_notes: idx === 0 ? summaryText.slice(0, 700) : `مرجع ويب موثق لبحث: ${cleanQuery}`,
            }))
          : summaryText
            ? [
                {
                  id: `WEB-${Date.now().toString().slice(-6)}`,
                  title: `تقرير بحث ويب: ${cleanQuery.slice(0, 100)}`,
                  entity_name: cleanHint || cleanQuery.slice(0, 80),
                  source: 'web:google-search',
                  category: 'open_web_report',
                  metric_value: 1,
                  currency_or_unit: 'DOC',
                  ingested_at: nowUtc,
                  raw_notes: summaryText.slice(0, 850),
                },
              ]
            : [];

      if (rawRows.length === 0) {
        res.status(404).json({ error: 'No grounded web sources were found for this query.' });
        return;
      }

      const cleaned = await cleanAndNormalizeRecords(rawRows, 'web:google-search');
      res.json({
        ...cleaned,
        groundingSources: webSources.slice(0, 8),
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Open web search failed.';
      const isTimeout = msg.includes('NEXUS_TIMEOUT');
      res.status(isTimeout ? 504 : 502).json({
        error: msg,
        timeout: isTimeout,
        durationMs: Date.now() - startedAt,
      });
    }
  });

  app.post('/api/intelligence/analyze', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured. Please check GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }

    try {
      const body = req.body as {
        query?: unknown;
        outputLevel?: unknown;
        records?: unknown;
        correlations?: unknown;
      };

      const userQuery = typeof body.query === 'string' ? body.query.trim().slice(0, 2000) : '';
      if (!userQuery) {
        res.status(400).json({ error: 'Analysis query is required.' });
        return;
      }

      const outputLevel =
        body.outputLevel === 'quick_summary' ||
        body.outputLevel === 'analytical_report' ||
        body.outputLevel === 'comparison_table' ||
        body.outputLevel === 'timeline'
          ? body.outputLevel
          : 'analytical_report';

      const rawRecords = Array.isArray(body.records) ? body.records.slice(0, 100) : [];
      const sanitizedRecords = rawRecords.map((item) => {
        const rec = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          record_id: String(rec.record_id ?? '').slice(0, 128),
          source: String(rec.source ?? '').slice(0, 100),
          category: String(rec.category ?? '').slice(0, 60),
          title: String(rec.title ?? '').slice(0, 200),
          entity_name: String(rec.entity_name ?? '').slice(0, 150),
          metric_value: typeof rec.metric_value === 'number' ? rec.metric_value : null,
          currency_or_unit: String(rec.currency_or_unit ?? '').slice(0, 24),
          status: String(rec.status ?? '').slice(0, 32),
          confidence_level: String(rec.confidence_level ?? '').slice(0, 16),
          classification_reason: String(rec.classification_reason ?? '').slice(0, 300),
          geo_coordinates: String(rec.geo_coordinates ?? '').slice(0, 64),
          ingested_at: String(rec.ingested_at ?? '').slice(0, 40),
          content_hash: String(rec.content_hash ?? '').slice(0, 64),
          raw_notes: String(rec.raw_notes ?? '').slice(0, 500),
        };
      });

      const correlations = Array.isArray(body.correlations) ? body.correlations.slice(0, 40) : [];

      const systemInstruction = `You are "Nexus Intelligence Core", an analytical data intelligence engine operating on verified records from intelligence-core / records in project justahumanmdel.
STRICT DISCIPLINE RULES:
1. Clearly separate: (a) Verified Facts directly present in the records, (b) Analytical Correlation & pattern synthesis across entities/sources/timelines, and (c) Data Gaps, Missing Info, or Hypotheses.
2. NEVER invent facts, numbers, URLs, record IDs, hashes, coordinates, or entity names not present in the provided records. If data is missing or empty, explicitly state the gap and what is needed to complete it.
3. NEVER expose secrets, passwords, API keys, or credentials.
4. Keep every cited fact auditable using exact record_id, source, ingested_at, status, and content_hash from the input records.
5. Respond in clear, structured Arabic (keeping technical IDs, statuses, and SHA-256 hashes in exact original form).
6. Match the requested output_level:
   - "quick_summary": concise executive bullets and key verified metrics.
   - "analytical_report": comprehensive intelligence brief covering patterns, cross-source alignments/conflicts, entities, and timeline.
   - "comparison_table": populate comparison_rows comparing sources, entities, statuses, metrics, and conflicts.
   - "timeline": populate timeline_events ordered chronologically by UTC timestamp.`;

      const promptPayload = JSON.stringify(
        {
          output_level: outputLevel,
          user_query: userQuery,
          total_records_in_scope: sanitizedRecords.length,
          records: sanitizedRecords,
          entity_correlations: correlations,
        },
        null,
        2,
      );

      const synthesisStarted = Date.now();
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptPayload,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              output_level: { type: Type.STRING },
              executive_summary: { type: Type.STRING },
              verified_facts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    claim: { type: Type.STRING },
                    record_id: { type: Type.STRING },
                    source: { type: Type.STRING },
                    ingested_at: { type: Type.STRING },
                    status: { type: Type.STRING },
                    content_hash: { type: Type.STRING },
                  },
                },
              },
              analytical_correlations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    insight: { type: Type.STRING },
                    related_record_ids: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    confidence: { type: Type.STRING },
                    pattern_type: { type: Type.STRING },
                  },
                },
              },
              gaps_and_hypotheses: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    description: { type: Type.STRING },
                    missing_requirement: { type: Type.STRING },
                  },
                },
              },
              comparison_rows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    dimension: { type: Type.STRING },
                    sources: { type: Type.STRING },
                    record_count: { type: Type.NUMBER },
                    statuses: { type: Type.STRING },
                    key_metrics: { type: Type.STRING },
                    alignment_note: { type: Type.STRING },
                  },
                },
              },
              timeline_events: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    timestamp_utc: { type: Type.STRING },
                    record_id: { type: Type.STRING },
                    source: { type: Type.STRING },
                    entity_name: { type: Type.STRING },
                    event_summary: { type: Type.STRING },
                    status: { type: Type.STRING },
                  },
                },
              },
              extracted_entities: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              timeline_highlights: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
          },
        },
      });

      const synthesisMs = Date.now() - synthesisStarted;
      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({ error: 'Empty response from intelligence engine.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      res.json({
        ...parsed,
        execution_meta: {
          model: 'gemini-4-hydrogen',
          synthesisMs,
          recordsSentCount: sanitizedRecords.length,
        },
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Intelligence analysis failed.';
      res.status(502).json({ error: msg });
    }
  });

  // Optional MongoDB Wire Protocol Bridge (activated only when MONGODB_URI is set)
  app.get('/api/mongo/records', requireFirebaseAuth, async (req: AuthedRequest, res) => {
    const mongoUri = process.env.MONGODB_URI?.trim();
    if (!mongoUri) {
      res.json({ configured: false, database: DB_NAME, collection: COLLECTION_NAME, records: [] });
      return;
    }

    const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000, retryWrites: false });
    try {
      await client.connect();
      const collection = client.db(DB_NAME).collection(COLLECTION_NAME);
      const docs = await collection
        .find({ ownerId: req.authUid })
        .sort({ ingested_at: -1 })
        .limit(100)
        .toArray();
      res.json({ configured: true, database: DB_NAME, collection: COLLECTION_NAME, records: docs });
    } catch (error) {
      res.status(502).json({
        configured: true,
        error: error instanceof Error ? error.message : 'MongoDB connection failed.',
      });
    } finally {
      await client.close();
    }
  });

  app.post('/api/mongo/records', requireFirebaseAuth, async (req: AuthedRequest, res) => {
    const mongoUri = process.env.MONGODB_URI?.trim();
    if (!mongoUri) {
      res.status(400).json({ configured: false, error: 'MONGODB_URI is not configured.' });
      return;
    }

    if (containsMongoOperators(req.body)) {
      res.status(400).json({ error: 'Invalid query operators in payload.' });
      return;
    }

    const inputRows = Array.isArray((req.body as { records?: unknown }).records)
      ? ((req.body as { records: Record<string, unknown>[] }).records)
      : [req.body as Record<string, unknown>];

    const { records, stats } = await cleanAndNormalizeRecords(inputRows, 'api:mongo-bridge');
    if (records.length === 0) {
      res.status(400).json({ error: 'No valid records remained after cleaning.', stats });
      return;
    }

    const client = new MongoClient(mongoUri, { serverSelectionTimeoutMS: 5000 });
    try {
      await client.connect();
      const collection = client.db(DB_NAME).collection(COLLECTION_NAME);
      const ops = records.map((rec) => ({
        updateOne: {
          filter: { content_hash: rec.content_hash, ownerId: req.authUid },
          update: { $set: { ...rec, ownerId: req.authUid } },
          upsert: true,
        },
      }));
      const writeRes = await collection.bulkWrite(ops, { ordered: false });
      res.json({
        configured: true,
        stats,
        upserted: writeRes.upsertedCount,
        modified: writeRes.modifiedCount,
      });
    } catch (error) {
      res.status(502).json({
        configured: true,
        error: error instanceof Error ? error.message : 'MongoDB write failed.',
      });
    } finally {
      await client.close();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Nexus server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
