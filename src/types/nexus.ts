export type RecordStatus = 'validated' | 'normalized' | 'flagged' | 'archived';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export const RECORD_STATUSES: RecordStatus[] = [
  'validated',
  'normalized',
  'flagged',
  'archived',
];

export const VALIDATION_LIMITS = {
  ID_MAX: 128,
  ID_REGEX: /^[a-zA-Z0-9_-]+$/,
  SOURCE_MAX: 100,
  CATEGORY_MAX: 60,
  TITLE_MAX: 200,
  ENTITY_MAX: 150,
  UNIT_MAX: 24,
  NOTES_MAX: 1000,
  REASON_MAX: 300,
  GEO_MAX: 64,
} as const;

export interface CleanedRecordPayload {
  record_id: string;
  source: string;
  category: string;
  title: string;
  entity_name: string;
  metric_value: number;
  currency_or_unit: string;
  status: RecordStatus;
  confidence_level: ConfidenceLevel;
  classification_reason: string;
  geo_coordinates: string;
  content_hash: string;
  ingested_at: string;
  raw_notes: string;
}

export interface NexusRecord extends CleanedRecordPayload {
  id: string;
  ownerId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PipelineStats {
  raw_count: number;
  cleaned_count: number;
  empty_removed: number;
  duplicates_removed: number;
}

export interface PipelineRunLog {
  id: string;
  run_id: string;
  source_label: string;
  raw_count: number;
  inserted_count: number;
  duplicates_removed: number;
  empty_removed: number;
  executed_at: string;
  ownerId: string;
}

export type OutputLevel =
  | 'quick_summary'
  | 'analytical_report'
  | 'comparison_table'
  | 'timeline';

export interface VerifiedFactItem {
  claim: string;
  record_id: string;
  source: string;
  ingested_at: string;
  status: string;
  content_hash: string;
}

export interface AnalyticalCorrelationItem {
  insight: string;
  related_record_ids: string[];
  confidence: ConfidenceLevel;
  pattern_type: string;
}

export interface DataGapItem {
  description: string;
  missing_requirement: string;
}

export interface ComparisonRowItem {
  dimension: string;
  sources: string;
  record_count: number;
  statuses: string;
  key_metrics: string;
  alignment_note: string;
}

export interface TimelineEventItem {
  timestamp_utc: string;
  record_id: string;
  source: string;
  entity_name: string;
  event_summary: string;
  status: string;
}

export interface IntelligenceAnalysisResponse {
  output_level: OutputLevel;
  executive_summary: string;
  verified_facts: VerifiedFactItem[];
  analytical_correlations: AnalyticalCorrelationItem[];
  gaps_and_hypotheses: DataGapItem[];
  comparison_rows: ComparisonRowItem[];
  timeline_events: TimelineEventItem[];
  extracted_entities: string[];
  timeline_highlights: string[];
}

export interface EntityCorrelation {
  entityName: string;
  recordCount: number;
  sources: string[];
  statuses: RecordStatus[];
  hasConflict: boolean;
  latestIngestedAt: string;
  recordIds: string[];
}

export type RelationshipType =
  | 'multi_source_corroboration'
  | 'conflict_alert'
  | 'temporal_sequence'
  | 'shared_category';

export type LinkStrength = 'strong' | 'medium' | 'weak';

export interface EntityGraphNode {
  id: string;
  label: string;
  kind: 'entity' | 'source';
  recordCount: number;
  hasConflict: boolean;
}

export interface EntityGraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relationshipType: RelationshipType;
  strength: LinkStrength;
  weight: number;
  evidenceRecordIds: string[];
}

export interface EntityRelationshipGraph {
  nodes: EntityGraphNode[];
  edges: EntityGraphEdge[];
}

export type NeuralStage =
  | 'ingestion'
  | 'sanitization'
  | 'sha256'
  | 'storage'
  | 'retrieval'
  | 'synthesis';

export interface NeuralTraceStep {
  stepId: string;
  stage: NeuralStage;
  label: string;
  inputSummary: string;
  decision: string;
  durationMs: number;
  status: 'success' | 'warning' | 'timeout';
  timestampUtc: string;
}

export interface NeuralTelemetry {
  completenessPercent: number;
  confidencePercent: number;
  correlationQualityPercent: number;
  retrievedCount: number;
  totalScopedCount: number;
  gapAlerts: string[];
}

export interface RetrievedRecordMatch {
  record_id: string;
  title: string;
  entity_name: string;
  source: string;
  status: RecordStatus;
  score: number;
  matchedFields: string[];
}

export interface NeuralTraceRun {
  traceId: string;
  kind: 'rag_query' | 'pipeline_ingestion' | 'scheduled_sync';
  title: string;
  createdAtUtc: string;
  totalDurationMs: number;
  status: 'completed' | 'timeout_aborted';
  steps: NeuralTraceStep[];
  telemetry: NeuralTelemetry;
  citedRecordIds: string[];
  topRetrieved: RetrievedRecordMatch[];
}

export type ScheduleIntervalMinutes = 5 | 60 | 1440;

export interface ScheduledSource {
  id: string;
  label: string;
  sourceType: 'api' | 'web_search' | 'sample_json' | 'sample_csv';
  target: string;
  intervalMinutes: ScheduleIntervalMinutes;
  enabled: boolean;
  lastRunAtUtc?: string;
  nextRunAtUtc?: string;
  lastStatus?: 'ok' | 'timeout' | 'error';
  lastMessage?: string;
}

