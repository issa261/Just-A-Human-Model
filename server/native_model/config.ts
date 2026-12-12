import os from 'os';

export interface NativeModelConfig {
  modelId: string;
  version: string;
  architecture: 'decoder_only_transformer';
  numLayers: number;
  hiddenDim: number;
  numHeads: number;
  ffnDim: number;
  contextLength: number;
  vocabSize: number;
  ropeTheta: number;
  rmsNormEps: number;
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

export const MODEL_PRESETS: Record<string, Omit<NativeModelConfig, 'modelId' | 'version'>> = {
  prototype_12l_128d: {
    architecture: 'decoder_only_transformer',
    numLayers: 12,
    hiddenDim: 128,
    numHeads: 4,
    ffnDim: 344,
    contextLength: 256,
    vocabSize: 1024,
    ropeTheta: 10000,
    rmsNormEps: 1e-5,
    tieEmbeddings: false,
    initSeed: 20261211,
  },
  edge_nano_4l_64d: {
    architecture: 'decoder_only_transformer',
    numLayers: 4,
    hiddenDim: 64,
    numHeads: 4,
    ffnDim: 176,
    contextLength: 256,
    vocabSize: 1024,
    ropeTheta: 10000,
    rmsNormEps: 1e-5,
    tieEmbeddings: false,
    initSeed: 20261211,
  },
  blueprint_12l_768d: {
    architecture: 'decoder_only_transformer',
    numLayers: 12,
    hiddenDim: 768,
    numHeads: 12,
    ffnDim: 2048,
    contextLength: 2048,
    vocabSize: 32000,
    ropeTheta: 10000,
    rmsNormEps: 1e-5,
    tieEmbeddings: false,
    initSeed: 20261211,
  },
};

export function createDefaultPrototypeConfig(): NativeModelConfig {
  return {
    modelId: 'just-a-human-native-ar',
    version: 'v0.1.0-proto-12l',
    ...MODEL_PRESETS.prototype_12l_128d,
  };
}

export function validateModelConfig(cfg: NativeModelConfig): string[] {
  const errors: string[] = [];
  if (cfg.numLayers < 1 || cfg.numLayers > 48) errors.push('numLayers must be between 1 and 48.');
  if (cfg.hiddenDim < 32 || cfg.hiddenDim > 4096) errors.push('hiddenDim must be between 32 and 4096.');
  if (cfg.numHeads < 1 || cfg.hiddenDim % cfg.numHeads !== 0) {
    errors.push('hiddenDim must be evenly divisible by numHeads.');
  }
  if (cfg.contextLength < 32 || cfg.contextLength > 8192) {
    errors.push('contextLength must be between 32 and 8192.');
  }
  if (cfg.vocabSize < 256 || cfg.vocabSize > 128000) {
    errors.push('vocabSize must be between 256 and 128000.');
  }
  return errors;
}

export function calculateParameterCount(cfg: NativeModelConfig): number {
  const embedParams = cfg.vocabSize * cfg.hiddenDim;
  const lmHeadParams = cfg.tieEmbeddings ? 0 : cfg.vocabSize * cfg.hiddenDim;
  const attnPerLayer = 4 * cfg.hiddenDim * cfg.hiddenDim; // Wq, Wk, Wv, Wo
  const swigluPerLayer = 3 * cfg.hiddenDim * cfg.ffnDim; // Wgate, Wup, Wdown
  const normPerLayer = 2 * cfg.hiddenDim;
  const layersParams = cfg.numLayers * (attnPerLayer + swigluPerLayer + normPerLayer);
  const finalNormParams = cfg.hiddenDim;
  return embedParams + layersParams + finalNormParams + lmHeadParams;
}

export function checkResourceCompatibility(cfg: NativeModelConfig): ResourceCompatibilityReport {
  const parameterCount = calculateParameterCount(cfg);
  const bytesPerFloat = 4; // FP32 Float32Array
  const weightsMemoryMb = Math.round(((parameterCount * bytesPerFloat) / (1024 * 1024)) * 100) / 100;
  // KV cache: 2 * layers * ctx * hiddenDim * 4 bytes
  const kvCachePerReqMb =
    Math.round(((2 * cfg.numLayers * cfg.contextLength * cfg.hiddenDim * bytesPerFloat) / (1024 * 1024)) * 100) / 100;
  // AdamW training: weights + grads + 2 optimizer moments (~4x weights) + activations
  const trainingMemoryMb = Math.round((weightsMemoryMb * 4 + kvCachePerReqMb * 2) * 100) / 100;

  const hostTotalRamMb = Math.round(os.totalmem() / (1024 * 1024));
  const hostFreeRamMb = Math.round(os.freemem() / (1024 * 1024));
  const cpuCount = os.cpus().length;

  const safeHeadroomMb = Math.max(256, hostFreeRamMb - 512);
  const canRunInference = weightsMemoryMb + kvCachePerReqMb < safeHeadroomMb;
  const canRunTraining = trainingMemoryMb < safeHeadroomMb && parameterCount <= 15_000_000;

  let recommendation = 'متوافق للتشغيل والتدريب الفعلي على المعالج الحالي.';
  if (!canRunInference) {
    recommendation =
      'حجم النموذج يتجاوز الذاكرة المتاحة حالياً؛ يتطلب تشغيله خادماً بذاكرة أكبر أو مسرع GPU/Vertex AI.';
  } else if (!canRunTraining) {
    recommendation =
      'مناسب للاستدلال فقط على الموارد الحالية؛ التدريب الكامل لهذا الحجم يتطلب PyTorch + GPU أو تقليص الأبعاد.';
  }

  return {
    parameterCount,
    weightsMemoryMb,
    kvCachePerReqMb,
    trainingMemoryMb,
    hostTotalRamMb,
    hostFreeRamMb,
    cpuCount,
    canRunInference,
    canRunTraining,
    recommendation,
  };
}
