import crypto from 'crypto';

export interface TelemetrySpanEvent {
  name: string;
  timestampUtc: string;
  attributes?: Record<string, string | number | boolean>;
}

export interface TelemetrySpanRecord {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  requestId: string;
  name: string;
  kind: 'INTERNAL' | 'SERVER' | 'CLIENT';
  startTimeUtc: string;
  endTimeUtc: string;
  durationMs: number;
  status: 'OK' | 'ERROR' | 'UNSET';
  errorMessage?: string;
  attributes: Record<string, string | number | boolean>;
  events: TelemetrySpanEvent[];
}

export interface TraceSummary {
  traceId: string;
  requestId: string;
  rootOperation: string;
  startedAtUtc: string;
  totalDurationMs: number;
  status: 'OK' | 'ERROR';
  spansCount: number;
  spans: TelemetrySpanRecord[];
}

const SECRET_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk-[0-9A-Za-z]{16,}/g,
  /GOCSPX-[0-9A-Za-z\-_]{12,}/g,
  /ghp_[0-9A-Za-z]{20,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /(mongodb(?:\+srv)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi,
  /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
];

/**
 * Redacts API keys, passwords, private keys, auth headers, MongoDB credentials,
 * and email PII from telemetry attributes and operational logs.
 */
export function redactSensitiveText(input: string): string {
  let out = input;
  out = out.replace(/(mongodb(?:\+srv)?:\/\/[^:\s/]+:)([^@\s]+)(@)/gi, '$1[REDACTED_SECRET]$3');
  out = out.replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]');
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]');
  for (const pat of SECRET_PATTERNS.slice(0, 4)) {
    out = out.replace(pat, '[REDACTED_KEY]');
  }
  out = out.replace(/([a-zA-Z0-9._%+-]{2})[a-zA-Z0-9._%+-]*(@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, '$1***$2');
  return out;
}

export function sanitizeSpanAttributes(
  attrs?: Record<string, unknown>,
): Record<string, string | number | boolean> {
  if (!attrs) return {};
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(attrs)) {
    if (/password|secret|token|apikey|api_key|private_key|credential|prompt_raw|user_message/i.test(k)) {
      clean[k] = '[REDACTED]';
      continue;
    }
    if (typeof v === 'string') {
      clean[k] = redactSensitiveText(v.slice(0, 240));
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      clean[k] = v;
    } else if (typeof v === 'boolean') {
      clean[k] = v;
    } else if (Array.isArray(v)) {
      clean[k] = `[${v.join(',')}]`.slice(0, 120);
    }
  }
  return clean;
}

export function newTraceId(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function newSpanId(): string {
  return crypto.randomBytes(8).toString('hex');
}

export class ActiveSpan {
  public readonly traceId: string;
  public readonly spanId: string;
  public readonly parentSpanId?: string;
  public readonly requestId: string;
  public readonly name: string;
  public readonly kind: TelemetrySpanRecord['kind'];
  private readonly startPerf: number;
  private readonly startUtc: string;
  private readonly attributes: Record<string, string | number | boolean>;
  private readonly events: TelemetrySpanEvent[] = [];
  private ended = false;
  private readonly onEnd: (rec: TelemetrySpanRecord) => void;

  constructor(params: {
    traceId: string;
    parentSpanId?: string;
    requestId: string;
    name: string;
    kind?: TelemetrySpanRecord['kind'];
    attributes?: Record<string, unknown>;
    onEnd: (rec: TelemetrySpanRecord) => void;
  }) {
    this.traceId = params.traceId;
    this.spanId = newSpanId();
    this.parentSpanId = params.parentSpanId;
    this.requestId = params.requestId;
    this.name = params.name;
    this.kind = params.kind ?? 'INTERNAL';
    this.startPerf = performance.now();
    this.startUtc = new Date().toISOString();
    this.attributes = sanitizeSpanAttributes(params.attributes);
    this.onEnd = params.onEnd;
  }

  public setAttributes(attrs: Record<string, unknown>): void {
    Object.assign(this.attributes, sanitizeSpanAttributes(attrs));
  }

  public addEvent(name: string, attrs?: Record<string, unknown>): void {
    this.events.push({
      name,
      timestampUtc: new Date().toISOString(),
      attributes: sanitizeSpanAttributes(attrs),
    });
  }

  public end(status: TelemetrySpanRecord['status'] = 'OK', errorMessage?: string): TelemetrySpanRecord {
    if (this.ended) {
      return {
        traceId: this.traceId,
        spanId: this.spanId,
        parentSpanId: this.parentSpanId,
        requestId: this.requestId,
        name: this.name,
        kind: this.kind,
        startTimeUtc: this.startUtc,
        endTimeUtc: new Date().toISOString(),
        durationMs: Math.max(0.05, Math.round((performance.now() - this.startPerf) * 100) / 100),
        status,
        errorMessage: errorMessage ? redactSensitiveText(errorMessage.slice(0, 240)) : undefined,
        attributes: this.attributes,
        events: this.events,
      };
    }
    this.ended = true;
    const record: TelemetrySpanRecord = {
      traceId: this.traceId,
      spanId: this.spanId,
      parentSpanId: this.parentSpanId,
      requestId: this.requestId,
      name: this.name,
      kind: this.kind,
      startTimeUtc: this.startUtc,
      endTimeUtc: new Date().toISOString(),
      durationMs: Math.max(0.05, Math.round((performance.now() - this.startPerf) * 100) / 100),
      status,
      errorMessage: errorMessage ? redactSensitiveText(errorMessage.slice(0, 240)) : undefined,
      attributes: this.attributes,
      events: this.events,
    };
    this.onEnd(record);
    return record;
  }
}

class OTelTelemetryCollector {
  private readonly spans: TelemetrySpanRecord[] = [];
  private readonly maxSpans = 600;

  public startSpan(params: {
    traceId?: string;
    parentSpanId?: string;
    requestId: string;
    name: string;
    kind?: TelemetrySpanRecord['kind'];
    attributes?: Record<string, unknown>;
  }): ActiveSpan {
    const traceId = params.traceId || newTraceId();
    return new ActiveSpan({
      traceId,
      parentSpanId: params.parentSpanId,
      requestId: params.requestId,
      name: params.name,
      kind: params.kind,
      attributes: params.attributes,
      onEnd: (rec) => {
        this.spans.unshift(rec);
        if (this.spans.length > this.maxSpans) {
          this.spans.length = this.maxSpans;
        }
      },
    });
  }

  public getSpansByRequest(requestId: string): TelemetrySpanRecord[] {
    return this.spans.filter((s) => s.requestId === requestId);
  }

  public getRecentTraces(limitCount = 25): TraceSummary[] {
    const grouped = new Map<string, TelemetrySpanRecord[]>();
    for (const s of this.spans) {
      const arr = grouped.get(s.traceId) ?? [];
      arr.push(s);
      grouped.set(s.traceId, arr);
    }

    const summaries: TraceSummary[] = [];
    for (const [traceId, traceSpans] of grouped.entries()) {
      const sorted = [...traceSpans].sort((a, b) => a.startTimeUtc.localeCompare(b.startTimeUtc));
      const root = sorted.find((s) => !s.parentSpanId) ?? sorted[0];
      const hasErr = sorted.some((s) => s.status === 'ERROR');
      summaries.push({
        traceId,
        requestId: root.requestId,
        rootOperation: root.name,
        startedAtUtc: root.startTimeUtc,
        totalDurationMs: root.durationMs,
        status: hasErr ? 'ERROR' : 'OK',
        spansCount: sorted.length,
        spans: sorted,
      });
    }

    return summaries
      .sort((a, b) => b.startedAtUtc.localeCompare(a.startedAtUtc))
      .slice(0, limitCount);
  }
}

export const telemetryCollector = new OTelTelemetryCollector();
