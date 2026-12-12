import {
  CleanedRecordPayload,
  ConfidenceLevel,
  PipelineStats,
  RECORD_STATUSES,
  RecordStatus,
  VALIDATION_LIMITS,
} from '../types/nexus';

const NULL_TOKENS = new Set(['null', 'none', 'n/a', 'na', 'undefined', '-']);

export function cleanText(value: unknown, maxLen = 200): string {
  if (value === null || value === undefined) return '';
  const text = String(value)
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text || NULL_TOKENS.has(text.toLowerCase())) return '';
  return text.slice(0, maxLen);
}

export function parseNumeric(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value * 10000) / 10000 : null;
  }
  const stripped = String(value).replace(/[,$\s€£¥]+|\b(SAR|USD|EUR|GBP|PCT|MS)\b/gi, '').trim();
  if (!stripped) return null;
  const parsed = Number(stripped);
  return Number.isFinite(parsed) ? Math.round(parsed * 10000) / 10000 : null;
}

export function normalizeCoordinates(raw: Record<string, unknown>): string {
  const lat = parseNumeric(raw.lat ?? raw.latitude);
  const lon = parseNumeric(raw.lon ?? raw.lng ?? raw.longitude);
  if (lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
    return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
  }

  const coords = raw.geo_coordinates ?? raw.coordinates;
  if (Array.isArray(coords) && coords.length >= 2) {
    const cLon = parseNumeric(coords[0]);
    const cLat = parseNumeric(coords[1]);
    if (
      cLat !== null &&
      cLon !== null &&
      cLat >= -90 &&
      cLat <= 90 &&
      cLon >= -180 &&
      cLon <= 180
    ) {
      return `${cLat.toFixed(6)}, ${cLon.toFixed(6)}`;
    }
  }
  if (typeof coords === 'string' && coords.includes(',')) {
    const parts = coords.split(',').map((p) => p.trim());
    if (parts.length === 2) {
      const pLat = parseNumeric(parts[0]);
      const pLon = parseNumeric(parts[1]);
      if (
        pLat !== null &&
        pLon !== null &&
        pLat >= -90 &&
        pLat <= 90 &&
        pLon >= -180 &&
        pLon <= 180
      ) {
        return `${pLat.toFixed(6)}, ${pLon.toFixed(6)}`;
      }
    }
  }
  return '';
}

export function normalizeTimestamp(value: unknown): string {
  if (typeof value === 'string' && value.trim()) {
    const raw = value.trim();
    const candidate = raw.includes('T') ? raw : raw.replace(' ', 'T') + (raw.endsWith('Z') ? '' : 'Z');
    const parsed = new Date(candidate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}

export function normalizeUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const paramsToDrop = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'];
    paramsToDrop.forEach((p) => parsed.searchParams.delete(p));
    parsed.hostname = parsed.hostname.toLowerCase();
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const data = new TextEncoder().encode(input);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  const nodeCrypto = await import('crypto');
  return nodeCrypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export async function computeContentHash(params: {
  source: string;
  title: string;
  entity_name: string;
  metric_value: number;
  currency_or_unit: string;
}): Promise<string> {
  const canonical = [
    params.source.toLowerCase(),
    params.title.toLowerCase(),
    params.entity_name.toLowerCase(),
    params.metric_value.toFixed(4),
    params.currency_or_unit.toUpperCase(),
  ].join('|');
  return sha256Hex(canonical);
}

export function parseCsvText(csvText: string): Record<string, string>[] {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];

  const splitRow = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current);
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current);
    return cells.map((cell) => cell.trim());
  };

  const headers = splitRow(lines[0]);
  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const values = splitRow(lines[i]);
    const row: Record<string, string> = {};
    headers.forEach((header, idx) => {
      if (header) row[header] = values[idx] ?? '';
    });
    rows.push(row);
  }
  return rows;
}

export function parseGeoJsonFeatures(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== 'object') return [];
  const obj = payload as { type?: string; features?: unknown[] };
  if (obj.type !== 'FeatureCollection' || !Array.isArray(obj.features)) return [];

  return obj.features
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
    .map((feat, idx) => {
      const props =
        feat.properties && typeof feat.properties === 'object'
          ? { ...(feat.properties as Record<string, unknown>) }
          : {};
      const geom =
        feat.geometry && typeof feat.geometry === 'object'
          ? (feat.geometry as { coordinates?: unknown })
          : {};
      if (props.id === undefined && feat.id !== undefined) props.id = feat.id;
      if (!props.title) props.title = props.name ?? `Geo Feature #${idx + 1}`;
      if (geom.coordinates !== undefined) props.coordinates = geom.coordinates;
      if (props.metric_value === undefined && props.amount === undefined && props.value === undefined) {
        props.metric_value = 1;
        props.currency_or_unit = props.currency_or_unit ?? 'GEO';
      }
      props.category = props.category ?? 'geospatial';
      return props;
    });
}

export function parseKmlText(kmlText: string): Record<string, unknown>[] {
  const placemarks = kmlText.match(/<Placemark[\s\S]*?<\/Placemark>/gi) ?? [];
  return placemarks.map((block, idx) => {
    const nameMatch = block.match(/<name[^>]*>([\s\S]*?)<\/name>/i);
    const descMatch = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
    const coordMatch = block.match(/<coordinates[^>]*>([\s\S]*?)<\/coordinates>/i);
    const name = nameMatch ? nameMatch[1].trim() : `KML Placemark #${idx + 1}`;
    const desc = descMatch ? descMatch[1].trim() : '';
    const firstCoord = coordMatch ? coordMatch[1].trim().split(/\s+/)[0] : '';
    const coordParts = firstCoord ? firstCoord.split(',').map((s) => s.trim()) : [];
    return {
      id: `KML-${idx + 1}`,
      title: name,
      entity_name: name,
      category: 'geospatial',
      metric_value: 1,
      currency_or_unit: 'GEO',
      coordinates: coordParts.length >= 2 ? [coordParts[0], coordParts[1]] : undefined,
      raw_notes: desc,
    };
  });
}

export async function cleanAndNormalizeRecords(
  rawRecords: Record<string, unknown>[],
  defaultSource = 'pipeline:batch',
): Promise<{ records: CleanedRecordPayload[]; stats: PipelineStats }> {
  const ingestedUtc = new Date().toISOString();
  const seenHashes = new Set<string>();
  const cleaned: CleanedRecordPayload[] = [];
  let emptyRemoved = 0;
  let duplicatesRemoved = 0;

  for (const raw of rawRecords) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      emptyRemoved += 1;
      continue;
    }

    const title = cleanText(
      raw.title ?? raw.name ?? raw.subject ?? raw.event,
      VALIDATION_LIMITS.TITLE_MAX,
    );
    const rawEntity = cleanText(
      raw.entity_name ?? raw.entity ?? raw.account ?? raw.customer ?? '',
      VALIDATION_LIMITS.ENTITY_MAX,
    );
    const entityName = rawEntity || 'Unassigned';
    const source = cleanText(raw.source ?? defaultSource, VALIDATION_LIMITS.SOURCE_MAX) || defaultSource;
    const category =
      cleanText(raw.category ?? raw.type ?? 'general', VALIDATION_LIMITS.CATEGORY_MAX).toLowerCase() ||
      'general';

    const metricRaw =
      raw.metric_value !== undefined
        ? raw.metric_value
        : raw.amount !== undefined
          ? raw.amount
          : raw.value !== undefined
            ? raw.value
            : raw.score;
    const metricValue = parseNumeric(metricRaw);

    if (!title || metricValue === null) {
      emptyRemoved += 1;
      continue;
    }

    const currencyOrUnit =
      cleanText(
        raw.currency_or_unit ?? raw.unit ?? raw.currency ?? 'USD',
        VALIDATION_LIMITS.UNIT_MAX,
      ).toUpperCase() || 'USD';

    const geoCoordinates = normalizeCoordinates(raw);
    const candidateStatus = cleanText(raw.status, 32).toLowerCase() as RecordStatus;
    const wasReformatted = typeof metricRaw === 'string' || !rawEntity;

    let status: RecordStatus;
    let classificationReason: string;

    if (RECORD_STATUSES.includes(candidateStatus)) {
      status = candidateStatus;
      classificationReason =
        cleanText(raw.classification_reason, VALIDATION_LIMITS.REASON_MAX) ||
        `تصنيف صريح من المصدر: ${status}`;
    } else if (metricValue < 0) {
      status = 'flagged';
      classificationReason = 'قيمة رقمية سالبة تتطلب مراجعة وتحقق.';
    } else if (!rawEntity) {
      status = 'flagged';
      classificationReason = 'نقص في اسم الكيان/المصدر الفرعي؛ تم التوسيم للمراجعة.';
    } else if (wasReformatted) {
      status = 'normalized';
      classificationReason = 'تم تطبيع وتوحيد الصيغ النصية والرقمية وفق المعيار.';
    } else {
      status = 'validated';
      classificationReason = 'سجل مكتمل الحقول ومتسق المصدر والنوع.';
    }

    const confidenceLevel: ConfidenceLevel =
      status === 'flagged' ? 'low' : status === 'normalized' ? 'medium' : 'high';

    const contentHash = await computeContentHash({
      source,
      title,
      entity_name: entityName,
      metric_value: metricValue,
      currency_or_unit: currencyOrUnit,
    });

    if (seenHashes.has(contentHash)) {
      duplicatesRemoved += 1;
      continue;
    }
    seenHashes.add(contentHash);

    const rawId = cleanText(raw.record_id ?? raw.id, 64);
    const sanitizedId = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').replace(/^-+|-+$/g, '');
    const recordId =
      sanitizedId && VALIDATION_LIMITS.ID_REGEX.test(sanitizedId)
        ? sanitizedId.slice(0, VALIDATION_LIMITS.ID_MAX)
        : `rec-${contentHash.slice(0, 16)}`;

    const normalizedUrl = normalizeUrl(raw.url ?? raw.source_url ?? raw.link);
    const baseNotes = cleanText(raw.raw_notes ?? raw.notes ?? '', VALIDATION_LIMITS.NOTES_MAX);
    const combinedNotes = normalizedUrl && !baseNotes.includes(normalizedUrl)
      ? cleanText(baseNotes ? `${baseNotes} | ${normalizedUrl}` : normalizedUrl, VALIDATION_LIMITS.NOTES_MAX)
      : baseNotes;

    cleaned.push({
      record_id: recordId,
      source,
      category,
      title,
      entity_name: entityName,
      metric_value: metricValue,
      currency_or_unit: currencyOrUnit,
      status,
      confidence_level: confidenceLevel,
      classification_reason: classificationReason,
      geo_coordinates: geoCoordinates,
      content_hash: contentHash,
      ingested_at: raw.ingested_at ? normalizeTimestamp(raw.ingested_at) : ingestedUtc,
      raw_notes: combinedNotes,
    });
  }

  return {
    records: cleaned,
    stats: {
      raw_count: rawRecords.length,
      cleaned_count: cleaned.length,
      empty_removed: emptyRemoved,
      duplicates_removed: duplicatesRemoved,
    },
  };
}
