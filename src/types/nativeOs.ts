export type OsPageId =
  | 'overview'
  | 'chat'
  | 'brain'
  | 'architecture'
  | 'registry'
  | 'training'
  | 'evaluation'
  | 'quality'
  | 'datasets'
  | 'etl'
  | 'knowledge'
  | 'memory'
  | 'cloud'
  | 'logs'
  | 'security'
  | 'settings';

export type TrustedSourceDomain =
  | 'Artificial Intelligence'
  | 'Machine Learning'
  | 'Software Engineering'
  | 'Cybersecurity'
  | 'Science'
  | 'Medicine'
  | 'Agriculture'
  | 'Economics'
  | 'Geography'
  | 'Education'
  | 'Government'
  | 'International Organizations'
  | 'General Knowledge';

export interface TrustedKnowledgeSource {
  sourceId: string;
  siteName: string;
  publisher: string;
  url: string;
  domain: TrustedSourceDomain;
  sourceType: 'official_docs' | 'research_archive' | 'standards_body' | 'repository' | 'statistical_portal';
  language: 'en' | 'ar' | 'ar-en';
  verificationStatus: 'verified' | 'pending_review' | 'unreachable' | 'stale';
  lastCheckedAtUtc: string | null;
  lastFetchedAtUtc?: string | null;
  lastKnownUpdateUtc: string | null;
  accessStatus: 'reachable' | 'rate_limited' | 'unreachable' | 'untested';
  trustTier: 'tier_1_official' | 'tier_2_academic' | 'tier_3_community';
  indexedDocsCount: number;
  indexedChunksCount?: number;
  contentSha256?: string | null;
  extractedTitle?: string | null;
  extractedExcerpt?: string | null;
  enabled: boolean;
  notes?: string;
}

export interface QuestionAnalysis {
  originalQuery: string;
  language?: 'ar' | 'en' | 'mixed';
  intent: string;
  coreTopic: string;
  domain: TrustedSourceDomain;
  responsePattern: string;
  detailLevel: 'brief' | 'balanced' | 'deep';
  entities?: string[];
  dates?: string[];
  numbers?: string[];
  isMutableFact?: boolean;
  riskLevel?: 'low' | 'medium' | 'high';
  needsWebResearch: boolean;
  needsComparison: boolean;
  dependsOnPreviousTurn: boolean;
  needsCitations: boolean;
  needsFileAnalysis: boolean;
  expandedQueries: { arabic: string[]; english: string[] };
  subQuestions: string[];
}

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
  sourceOrigin: 'A_internal_model' | 'B_knowledge_base' | 'C_user_files' | 'D_web_research';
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
  verificationStatus?: ClaimVerificationStatus;
  estimatedConfidence?: number;
  confidenceDisclaimer?: string;
  claims?: ClaimVerificationItem[];
  issues: string[];
}

export interface SourceOriginBreakdown {
  A_internal_model: boolean;
  B_knowledge_base_count: number;
  C_user_files_count: number;
  D_web_research_count: number;
  E_inferred_analysis?: boolean;
  note: string;
}

export interface PersistenceWriteStatus {
  saved: boolean;
  backend: string;
  error?: string;
}

export interface RequestCausalStage {
  stageKey: string;
  category: 'orchestration' | 'transformer';
  titleAr: string;
  executed: boolean;
  durationMs: number;
  summary: string;
}

export interface RequestCausalTrace {
  requestId: string;
  traceId?: string;
  sessionId: string;
  timestampUtc: string;
  modelVersion: string;
  queryPreview: string;
  stages: RequestCausalStage[];
  questionAnalysis: QuestionAnalysis;
  sourceBreakdown: SourceOriginBreakdown;
  citationsCount: number;
  validationPassed: boolean;
  persistenceStatus?: PersistenceWriteStatus;
  totalLatencyMs: number;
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
}

export interface TelemetryTraceSummary {
  traceId: string;
  requestId: string;
  rootOperation: string;
  startedAtUtc: string;
  totalDurationMs: number;
  status: 'OK' | 'ERROR';
  spansCount: number;
  spans: TelemetrySpanRecord[];
}

export type DiagnosticOverallStatus =
  | 'Connected'
  | 'Degraded'
  | 'Authentication Failed'
  | 'Connection Failed'
  | 'Read Failed'
  | 'Write Failed'
  | 'Not Configured'
  | 'Unknown';

export interface DbDiagnosticTestItem {
  id: string;
  name: string;
  nameAr: string;
  category: 'connection' | 'auth' | 'read' | 'write' | 'update' | 'query' | 'consistency' | 'delete';
  passed: boolean;
  skipped?: boolean;
  durationMs: number;
  detail: string;
}

export interface StorageSubsystemDiagnostic {
  engine: 'local_disk_storage' | 'mongodb_wire_protocol' | 'firebase_firestore_config';
  label: string;
  configured: boolean;
  status: DiagnosticOverallStatus;
  databaseName: string;
  endpointSummary: string;
  lastTestedAtUtc: string;
  totalDurationMs: number;
  passedCount: number;
  totalTests: number;
  tests: DbDiagnosticTestItem[];
  notes: string[];
}

export interface PersistenceModuleAuditRow {
  moduleId: string;
  moduleName: string;
  moduleNameAr: string;
  storageTarget: string;
  persistedAcrossRestart: boolean;
  verifiedReadable: boolean;
  recordCount: number;
  lastUpdatedUtc: string | null;
  integrityNote: string;
}

export interface ServerDatabaseHealthSummary {
  overallServerStatus: DiagnosticOverallStatus;
  localStorage: StorageSubsystemDiagnostic;
  mongoWire: StorageSubsystemDiagnostic;
  firebaseServerConfig: {
    projectId: string;
    firestoreDatabaseId: string;
    clientConfigPresent: boolean;
    adminCredentialsConfigured: boolean;
    firestoreMode: string;
    note: string;
  };
  generatedAtUtc: string;
}

export interface OverviewSummary {
  modelStatus: string;
  activeModelVersion: string;
  modelTrained: boolean;
  chatEngineStatus: string;
  searchEngineStatus: string;
  searchApiKeyConfigured: boolean;
  knowledgeBaseStatus: string;
  indexedSourcesCount: number;
  enabledSourcesCount: number;
  documentsCount: number;
  chunksCount: number;
  conversationsCount: number;
  lastKnowledgeUpdateUtc: string | null;
  lastSearchAtUtc: string | null;
  lastSearchQuery: string | null;
  cloudStatus: {
    projectId: string;
    firestoreDatabaseId: string;
    gcpCredentialsConfigured: boolean;
    mongodbUriConfigured: boolean;
  };
  recentAlerts: SystemLogEntry[];
  recentAlertsCount: number;
}

export interface QualityCenterSnapshot {
  responsePerformance: {
    totalResponses: number;
    languageClarityRate: number | null;
    completenessRate: number | null;
    unsupportedRate: number | null;
    repetitionRate: number | null;
  };
  sourcePerformance: {
    totalTrustedSources: number;
    enabledSources: number;
    verifiedSources: number;
    unavailableSources: number;
    staleSources: number;
    byDomain: Record<string, number>;
    topUsedSources: Array<{ sourceId: string; siteName: string; domain: string; uses: number }>;
  };
  citationPerformance: {
    totalCitations: number;
    linkValidityRate: number | null;
    verifiedCitationsRate: number | null;
    failedVerificationsCount: number;
  };
  searchPerformance: {
    totalSearches: number;
    avgSearchTimeMs: number;
    successfulFetches: number;
    acceptedResults: number;
    connectionFailures: number;
    lastSearchAtUtc: string | null;
    lastQuery: string | null;
    lastStatus: string;
    apiKeySearchConfigured: boolean;
  };
  userFeedback: {
    positiveRatings: number;
    negativeRatings: number;
    totalFeedbackItems: number;
    approvedForTrainingCount: number;
    pendingReviewCount: number;
    satisfactionRate: number | null;
  };
}

export interface EnhancedSuiteReport {
  suiteId: string;
  modelVersion: string;
  executedAtUtc: string;
  totalCases: number;
  passedCases: number;
  passRate: number;
  previousPassRate: number | null;
  deltaPassRate: number | null;
  cases: Array<{
    id: string;
    label: string;
    passed: boolean;
    details: string;
    durationMs: number;
  }>;
}

export interface NativeModelConfig {
  modelId: string;
  version: string;
  architecture?: 'decoder_only_transformer';
  numLayers: number;
  hiddenDim: number;
  numHeads: number;
  ffnDim: number;
  contextLength: number;
  vocabSize: number;
  rmsNormEps: number;
  ropeTheta: number;
  tieEmbeddings: boolean;
  initSeed: number;
}

export interface ResourceCompatibilityReport {
  parameterCount: number;
  weightsMemoryMb: number;
  kvCachePerReqMb: number;
  trainingMemoryMb: number;
  hostTotalRamMb: number;
  hostFreeRamMb: number;
  cpuCount: number;
  canRunInference: boolean;
  canRunTraining: boolean;
  recommendation: string;
}

export interface SamplingControls {
  maxNewTokens: number;
  temperature: number;
  topK: number;
  topP: number;
  repetitionPenalty: number;
}

export interface KnowledgeSearchHit {
  chunkId: string;
  docId: string;
  title: string;
  source: string;
  acquiredAtUtc: string;
  content: string;
  semanticScore: number;
  keywordScore: number;
  hybridScore: number;
  confidence: number;
}

export interface CognitiveExecutionPlan {
  requestId: string;
  taskType: string;
  usedKnowledgeRetrieval: boolean;
  usedMemoryCount: number;
  orchestrationSteps: Array<{
    component: string;
    action: string;
    durationMs: number;
  }>;
}

export interface ChatSessionMessage {
  messageId: string;
  role: 'user' | 'assistant';
  content: string;
  modelVersion: string;
  timestampUtc: string;
  latencyMs?: number;
  tokenCount?: number;
  attributions?: KnowledgeSearchHit[];
  citations?: CitationRecord[];
  sourceBreakdown?: SourceOriginBreakdown;
  questionAnalysis?: QuestionAnalysis;
  validationReport?: AnswerValidationReport;
  attachedFileNames?: string[];
  rating?: 'positive' | 'negative';
  correction?: string;
  requestId?: string;
}

export interface ChatSessionRecord {
  sessionId: string;
  title: string;
  modelVersion: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  messages: ChatSessionMessage[];
}

export interface ActiveModelSummary {
  modelId: string;
  version: string;
  config: NativeModelConfig;
  parameterCount: number;
  weightsSha256: string;
  tokenizerVersion: string;
  tokenizerVocabHash: string;
  compatibility: ResourceCompatibilityReport;
  trainingStatus: TrainingJobStatus;
}

export interface ModelRegistryEntry {
  modelId: string;
  version: string;
  architectureConfig: NativeModelConfig;
  parameterCount: number;
  tokenizerVersion: string;
  tokenizerVocabHash: string;
  datasetVersions: string[];
  trainingRunId: string | null;
  checkpointUri: string | null;
  weightsSha256: string;
  evaluationReport: EvaluationReport | null;
  createdAtUtc: string;
  status:
    | 'Initialized'
    | 'Training'
    | 'Experimental'
    | 'Evaluated'
    | 'Approved'
    | 'Deployed'
    | 'Archived'
    | 'Rejected';
  deploymentStatus: 'active' | 'standby' | 'inactive';
}

export interface BrainEvent {
  id: string;
  seq?: number;
  type: string;
  request_id: string;
  trace_id?: string;
  span_id?: string;
  node_id?: string;
  model_version: string;
  timestamp: string;
  layer?: number;
  duration_ms?: number;
  tokens_processed?: number;
  memory_mb?: number;
  status?: 'ok' | 'running' | 'warning' | 'error';
  details?: Record<string, unknown>;
}

export interface BrainSnapshot {
  modelVersion: string;
  parameterCount: number;
  tokenizerVersion: string;
  latestSeq?: number;
  lastRequestId?: string | null;
  lastTraceId?: string | null;
  embeddingNode: {
    moduleName: string;
    vocabSize: number;
    hiddenDim: number;
    outputShape?: string | null;
    lastDurationMs: number | null;
    lastTokens: number | null;
  };
  layers: Array<{
    layerIndex: number;
    moduleName: string;
    type: string;
    hiddenDim: number;
    numHeads: number;
    headDim?: number;
    ffnDim: number;
    status: string;
    lastDurationMs: number | null;
    attnNormMs?: number | null;
    attentionMs?: number | null;
    ffnMs?: number | null;
    lastTokens: number | null;
    kvCacheLen?: number | null;
    opCountEstimate?: number | null;
    tensorShapes?: Record<string, string> | null;
    attentionEntropy: number | null;
    residualNorm: number | null;
    lastRequestId?: string | null;
    lastTraceId?: string | null;
    lastTimestamp: string | null;
  }>;
  lmHeadNode: {
    moduleName: string;
    vocabSize: number;
    tiedEmbeddings: boolean;
    logitsShape?: string | null;
    samplingDurationMs?: number | null;
    detokDurationMs?: number | null;
    lastDurationMs: number | null;
    lastTokens: number | null;
  };
  cognitiveStatus: {
    tokenizer: string | null;
    retrieval: string | null;
    memory: string | null;
    generation: string | null;
    databaseRead?: string | null;
    databaseWrite?: string | null;
    databaseWriteOk?: boolean | null;
    knowledgeDocs: number;
    knowledgeChunks: number;
    memoriesCount: number;
    registryCount: number;
    trainingState: string;
  };
}

export interface TrainingStepMetric {
  step: number;
  epoch: number;
  loss: number;
  valLoss?: number;
  perplexity: number;
  learningRate: number;
  gradNorm: number;
  durationMs: number;
  timestampUtc: string;
}

export interface TrainingJobStatus {
  runId: string | null;
  state: 'idle' | 'running' | 'paused' | 'stopped' | 'completed' | 'error';
  config: {
    mode: 'pretraining' | 'instruction_tuning' | 'lora_head_adapter';
    epochs: number;
    learningRate: number;
    weightDecay: number;
    gradClipNorm: number;
    gradientAccumSteps: number;
    checkpointEverySteps: number;
    datasetVersion: string;
  } | null;
  currentStep: number;
  totalSteps: number;
  currentEpoch: number;
  lastLoss: number | null;
  lastValLoss: number | null;
  lastGradNorm: number | null;
  lastCheckpointUri: string | null;
  startedAtUtc: string | null;
  finishedAtUtc: string | null;
  error: string | null;
  metricsHistory: TrainingStepMetric[];
}

export interface CuratedFeedbackItem {
  id: string;
  prompt: string;
  originalResponse: string;
  correctedResponse: string;
  rating: 'positive' | 'negative';
  reviewStatus: 'pending_review' | 'approved_for_dataset' | 'rejected';
  modelVersion: string;
  createdAtUtc: string;
}

export interface EvaluationReport {
  reportId: string;
  modelVersion: string;
  tokenizerVersion: string;
  previousVersion?: string;
  executedAtUtc: string;
  avgPerplexity: number;
  avgLatencyMs: number;
  memoryFootprintMb: number;
  retrievalHitRate: number;
  overallScore: number;
  recommendedApproval: boolean;
  comparisonDeltaPerplexity: number | null;
  cases: Array<{
    caseId: string;
    category: string;
    prompt: string;
    generatedSample: string;
    crossEntropyLoss: number;
    perplexity: number;
    latencyMs: number;
    passed: boolean;
    notes: string;
  }>;
}

export interface SystemMetrics {
  hostTotalRamMb: number;
  hostFreeRamMb: number;
  processRssMb: number;
  heapUsedMb: number;
  cpuCount: number;
  loadAvg: number[];
  documentsCount: number;
  chunksCount: number;
  sessionsCount: number;
  memoriesCount: number;
  registryCount: number;
  trainingState: string;
}

export interface CloudStatusReport {
  projectId: string;
  targetBrandProject: string;
  firestoreDatabaseId: string;
  firestoreMode: string;
  mongodbUriConfigured: boolean;
  gcpCredentialsConfigured: boolean;
  storageProvider: string;
  storageBuckets: Array<{
    bucket: string;
    fileCount: number;
    totalBytes: number;
  }>;
  gpuAvailable: boolean;
  gpuNote: string;
  timestampUtc: string;
}

export interface SystemLogEntry {
  id: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  component: string;
  requestId?: string;
  message: string;
  timestampUtc: string;
}
