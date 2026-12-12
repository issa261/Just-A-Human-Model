import { brainEventBus } from './eventBus.ts';
import { LocalDiskStorageAdapter } from './storageLayout.ts';
import { ArabicBpeTokenizer } from './tokenizer.ts';
import { NativeTransformerModel, SerializedModelWeights } from './transformer.ts';

export type TrainingMode = 'pretraining' | 'instruction_tuning' | 'lora_head_adapter';

export interface TrainingConfig {
  mode: TrainingMode;
  epochs: number;
  learningRate: number;
  weightDecay: number;
  gradClipNorm: number;
  gradientAccumSteps: number;
  checkpointEverySteps: number;
  datasetVersion: string;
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
  config: TrainingConfig | null;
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

interface AdamWState {
  step: number;
  m: Map<string, Float32Array>;
  v: Map<string, Float32Array>;
}

export class NativeTrainingController {
  private adamState: AdamWState = { step: 0, m: new Map(), v: new Map() };
  private stopRequested = false;
  private activeTimer: NodeJS.Timeout | null = null;
  private microBatchesSinceUpdate = 0;

  public status: TrainingJobStatus = {
    runId: null,
    state: 'idle',
    config: null,
    currentStep: 0,
    totalSteps: 0,
    currentEpoch: 0,
    lastLoss: null,
    lastValLoss: null,
    lastGradNorm: null,
    lastCheckpointUri: null,
    startedAtUtc: null,
    finishedAtUtc: null,
    error: null,
    metricsHistory: [],
  };

  public curationQueue: CuratedFeedbackItem[] = [];
  private activeCorpus: { train: number[][]; val: number[][] } = { train: [], val: [] };

  public resetOptimizer(): void {
    this.adamState = { step: 0, m: new Map(), v: new Map() };
  }

  private computeGradNormAndClip(
    groups: Array<{ name: string; weights: Float32Array; grads: Float32Array }>,
    maxNorm: number,
    clip = true,
  ): number {
    let sqSum = 0;
    for (const grp of groups) {
      for (let i = 0; i < grp.grads.length; i += 1) {
        const g = grp.grads[i];
        if (g !== 0) sqSum += g * g;
      }
    }
    const norm = Math.sqrt(sqSum);
    if (clip && norm > maxNorm && norm > 0) {
      const scale = maxNorm / norm;
      for (const grp of groups) {
        for (let i = 0; i < grp.grads.length; i += 1) {
          if (grp.grads[i] !== 0) grp.grads[i] *= scale;
        }
      }
    }
    return Math.round(norm * 10000) / 10000;
  }

  private applyAdamW(
    groups: Array<{ name: string; weights: Float32Array; grads: Float32Array }>,
    lr: number,
    weightDecay: number,
    headOnly: boolean,
  ): void {
    const beta1 = 0.9;
    const beta2 = 0.999;
    const eps = 1e-8;
    this.adamState.step += 1;
    const t = this.adamState.step;
    const bc1 = 1 - Math.pow(beta1, t);
    const bc2 = 1 - Math.pow(beta2, t);

    for (const grp of groups) {
      if (headOnly && grp.name !== 'lm_head' && grp.name !== 'final_norm' && !grp.name.endsWith('.wO') && !grp.name.endsWith('.wDown')) {
        continue;
      }
      let m = this.adamState.m.get(grp.name);
      let v = this.adamState.v.get(grp.name);
      if (!m || !v || m.length !== grp.weights.length || v.length !== grp.weights.length) {
        m = new Float32Array(grp.weights.length);
        v = new Float32Array(grp.weights.length);
        this.adamState.m.set(grp.name, m);
        this.adamState.v.set(grp.name, v);
      }

      for (let i = 0; i < grp.weights.length; i += 1) {
        const g = grp.grads[i];
        if (g === 0 && m[i] === 0 && v[i] === 0) continue;

        const mNext = beta1 * m[i] + (1 - beta1) * g;
        const vNext = beta2 * v[i] + (1 - beta2) * g * g;
        m[i] = mNext;
        v[i] = vNext;

        const mHat = mNext / bc1;
        const vHat = vNext / bc2;
        const w = grp.weights[i];
        grp.weights[i] = w - lr * (mHat / (Math.sqrt(vHat) + eps) + weightDecay * w);
      }
    }
  }

  public saveCheckpoint(
    model: NativeTransformerModel,
    tokenizer: ArabicBpeTokenizer,
    storage: LocalDiskStorageAdapter,
    runId: string,
    step: number,
  ): string {
    const serialized: SerializedModelWeights = model.serializeWeights();
    const fileName = `ckpt_${model.config.version}_${runId}_step${step}.json`;
    const uri = storage.writeJson('checkpoints', fileName, {
      ...serialized,
      tokenizer: tokenizer.serialize(),
      step,
      runId,
    });
    this.status.lastCheckpointUri = uri;

    brainEventBus.publish({
      type: 'checkpoint.saved',
      request_id: runId,
      model_version: model.config.version,
      details: { checkpointUri: uri, sha256: serialized.weightsSha256, step },
    });
    return uri;
  }

  public startTraining(
    model: NativeTransformerModel,
    tokenizer: ArabicBpeTokenizer,
    storage: LocalDiskStorageAdapter,
    trainTexts: string[],
    valTexts: string[],
    config: TrainingConfig,
    onStepComplete?: (metric: TrainingStepMetric) => void,
    onJobFinish?: (status: TrainingJobStatus) => void,
  ): TrainingJobStatus {
    if (this.status.state === 'running') {
      throw new Error('Training job is already running.');
    }

    const encodeDoc = (txt: string): number[] => {
      const ids = tokenizer.encode(txt, true, true);
      return ids.slice(0, Math.min(ids.length, Math.min(96, model.config.contextLength)));
    };

    const trainSeqs = trainTexts.map(encodeDoc).filter((ids) => ids.length >= 3);
    const valSeqs = valTexts.map(encodeDoc).filter((ids) => ids.length >= 3);
    if (trainSeqs.length === 0) {
      throw new Error('Dataset contains no valid tokenized sequences (>= 3 tokens).');
    }

    this.activeCorpus = { train: trainSeqs, val: valSeqs };
    this.stopRequested = false;
    this.resetOptimizer();
    this.microBatchesSinceUpdate = 0;

    const runId = `train_${Date.now()}`;
    const totalSteps = Math.max(1, config.epochs * trainSeqs.length);

    this.status = {
      runId,
      state: 'running',
      config,
      currentStep: 0,
      totalSteps,
      currentEpoch: 1,
      lastLoss: null,
      lastValLoss: null,
      lastGradNorm: null,
      lastCheckpointUri: null,
      startedAtUtc: new Date().toISOString(),
      finishedAtUtc: null,
      error: null,
      metricsHistory: [],
    };

    const runNextBatch = () => {
      if (this.stopRequested) {
        // Flush a partial accumulation window before checkpointing so the
        // checkpoint contains every completed micro-batch update.
        const pendingMicroBatches = this.microBatchesSinceUpdate;
        if (pendingMicroBatches > 0) {
          const groups = model.getAllParameterGroups();
          const scale = 1 / pendingMicroBatches;
          for (const group of groups) {
            for (let i = 0; i < group.grads.length; i += 1) group.grads[i] *= scale;
          }
          this.computeGradNormAndClip(groups, config.gradClipNorm);
          const progress = this.status.currentStep / this.status.totalSteps;
          const minLr = config.learningRate * 0.1;
          const lr = minLr + 0.5 * (config.learningRate - minLr) * (1 + Math.cos(Math.PI * progress));
          this.applyAdamW(groups, lr, config.weightDecay, config.mode === 'lora_head_adapter');
          model.zeroGradients();
          this.microBatchesSinceUpdate = 0;
        }
        this.status.state = 'paused';
        this.saveCheckpoint(model, tokenizer, storage, runId, this.status.currentStep);
        if (onJobFinish) onJobFinish(this.status);
        return;
      }

      if (this.status.currentStep >= this.status.totalSteps) {
        this.status.state = 'completed';
        this.status.finishedAtUtc = new Date().toISOString();
        this.saveCheckpoint(model, tokenizer, storage, runId, this.status.currentStep);
        if (onJobFinish) onJobFinish(this.status);
        return;
      }

      try {
        const stepIdx = this.status.currentStep;
        const seq = this.activeCorpus.train[stepIdx % this.activeCorpus.train.length];
        const epoch = Math.floor(stepIdx / this.activeCorpus.train.length) + 1;

        if (stepIdx % Math.max(1, config.gradientAccumSteps) === 0) {
          model.zeroGradients();
        }

        const inputIds = seq.slice(0, -1);
        const targetIds = seq.slice(1);
        const stepRes = model.forwardAndBackwardTrainStep(inputIds, targetIds);

        // Cosine learning rate schedule
        const progress = (stepIdx + 1) / this.status.totalSteps;
        const minLr = config.learningRate * 0.1;
        const lr =
          minLr + 0.5 * (config.learningRate - minLr) * (1 + Math.cos(Math.PI * progress));

        const groups = model.getAllParameterGroups();
        const accumulationSteps = Math.max(1, Math.floor(config.gradientAccumSteps) || 1);
        this.microBatchesSinceUpdate += 1;
        const isAccumBoundary =
          this.microBatchesSinceUpdate >= accumulationSteps ||
          stepIdx + 1 === this.status.totalSteps;

        let gradNorm: number;
        if (isAccumBoundary) {
          // Average accumulated micro-batch gradients before clipping and updating.
          const accumulatedMicroBatches = this.microBatchesSinceUpdate;
          const gradientScale = 1 / accumulatedMicroBatches;
          for (const group of groups) {
            for (let i = 0; i < group.grads.length; i += 1) {
              group.grads[i] *= gradientScale;
            }
          }
          gradNorm = this.computeGradNormAndClip(groups, config.gradClipNorm);
          this.applyAdamW(
            groups,
            lr,
            config.weightDecay,
            config.mode === 'lora_head_adapter',
          );
          model.zeroGradients();
          this.microBatchesSinceUpdate = 0;
        } else {
          // Report the current accumulated norm without clipping individual micro-batches.
          gradNorm = this.computeGradNormAndClip(groups, config.gradClipNorm, false);
        }

        let valLoss: number | undefined;
        if (this.activeCorpus.val.length > 0 && ((stepIdx + 1) % 3 === 0 || stepIdx + 1 === this.status.totalSteps)) {
          const valSeq = this.activeCorpus.val[stepIdx % this.activeCorpus.val.length];
          valLoss = model.evaluateLoss(valSeq.slice(0, -1), valSeq.slice(1));
        }

        this.status.currentStep = stepIdx + 1;
        this.status.currentEpoch = epoch;
        this.status.lastLoss = stepRes.loss;
        if (valLoss !== undefined) this.status.lastValLoss = valLoss;
        this.status.lastGradNorm = gradNorm;

        const metric: TrainingStepMetric = {
          step: this.status.currentStep,
          epoch,
          loss: stepRes.loss,
          valLoss,
          perplexity: stepRes.perplexity,
          learningRate: Math.round(lr * 1000000) / 1000000,
          gradNorm,
          durationMs: stepRes.durationMs,
          timestampUtc: new Date().toISOString(),
        };
        this.status.metricsHistory.push(metric);
        if (this.status.metricsHistory.length > 200) {
          this.status.metricsHistory.shift();
        }

        brainEventBus.publish({
          type: 'training.step.completed',
          request_id: runId,
          model_version: model.config.version,
          duration_ms: stepRes.durationMs,
          tokens_processed: inputIds.length,
          details: { ...metric },
        });

        if (config.checkpointEverySteps > 0 && this.status.currentStep % config.checkpointEverySteps === 0) {
          this.saveCheckpoint(model, tokenizer, storage, runId, this.status.currentStep);
        }

        if (onStepComplete) onStepComplete(metric);
        this.activeTimer = setTimeout(runNextBatch, 10);
      } catch (err) {
        this.status.state = 'error';
        this.status.error = err instanceof Error ? err.message : 'Training step failed.';
        if (onJobFinish) onJobFinish(this.status);
      }
    };

    this.activeTimer = setTimeout(runNextBatch, 10);
    return this.status;
  }

  public stopTraining(): TrainingJobStatus {
    // Let the scheduled training loop observe the request, flush any partial
    // gradient accumulation window, and persist a checkpoint before pausing.
    this.stopRequested = true;
    return this.status;
  }

  public resumeTraining(
    model: NativeTransformerModel,
    tokenizer: ArabicBpeTokenizer,
    storage: LocalDiskStorageAdapter,
    onJobFinish?: (status: TrainingJobStatus) => void,
  ): TrainingJobStatus {
    if (this.status.state !== 'paused' || !this.status.config || this.activeCorpus.train.length === 0) {
      throw new Error('No paused training session available to resume.');
    }

    this.stopRequested = false;
    this.status.state = 'running';
    const config = this.status.config;
    const runId = this.status.runId || `train_${Date.now()}`;
    const accumulationSteps = Math.max(1, Math.floor(config.gradientAccumSteps) || 1);

    const stepLoop = () => {
      if (this.stopRequested) {
        const pending = this.microBatchesSinceUpdate;
        if (pending > 0) {
          const groups = model.getAllParameterGroups();
          for (const group of groups) {
            for (let i = 0; i < group.grads.length; i += 1) group.grads[i] /= pending;
          }
          this.computeGradNormAndClip(groups, config.gradClipNorm);
          const progress = this.status.currentStep / Math.max(1, this.status.totalSteps);
          const minLr = config.learningRate * 0.1;
          const lr = minLr + 0.5 * (config.learningRate - minLr) * (1 + Math.cos(Math.PI * progress));
          this.applyAdamW(groups, lr, config.weightDecay, config.mode === 'lora_head_adapter');
          model.zeroGradients();
          this.microBatchesSinceUpdate = 0;
        }
        this.status.state = 'paused';
        this.saveCheckpoint(model, tokenizer, storage, runId, this.status.currentStep);
        if (onJobFinish) onJobFinish(this.status);
        return;
      }

      if (this.status.currentStep >= this.status.totalSteps) {
        this.status.state = 'completed';
        this.status.finishedAtUtc = new Date().toISOString();
        this.saveCheckpoint(model, tokenizer, storage, runId, this.status.currentStep);
        if (onJobFinish) onJobFinish(this.status);
        return;
      }

      try {
        const stepIdx = this.status.currentStep;
        const seq = this.activeCorpus.train[stepIdx % this.activeCorpus.train.length];
        const epoch = Math.floor(stepIdx / this.activeCorpus.train.length) + 1;
        const inputIds = seq.slice(0, -1);
        const targetIds = seq.slice(1);
        const stepRes = model.forwardAndBackwardTrainStep(inputIds, targetIds);
        this.microBatchesSinceUpdate += 1;

        const progress = (stepIdx + 1) / Math.max(1, this.status.totalSteps);
        const minLr = config.learningRate * 0.1;
        const lr = minLr + 0.5 * (config.learningRate - minLr) * (1 + Math.cos(Math.PI * progress));
        const groups = model.getAllParameterGroups();
        const isAccumBoundary =
          this.microBatchesSinceUpdate >= accumulationSteps ||
          stepIdx + 1 === this.status.totalSteps;

        let gradNorm: number;
        if (isAccumBoundary) {
          const accumulated = this.microBatchesSinceUpdate;
          for (const group of groups) {
            for (let i = 0; i < group.grads.length; i += 1) group.grads[i] /= accumulated;
          }
          gradNorm = this.computeGradNormAndClip(groups, config.gradClipNorm);
          this.applyAdamW(groups, lr, config.weightDecay, config.mode === 'lora_head_adapter');
          model.zeroGradients();
          this.microBatchesSinceUpdate = 0;
        } else {
          gradNorm = this.computeGradNormAndClip(groups, config.gradClipNorm, false);
        }

        let valLoss: number | undefined;
        if (this.activeCorpus.val.length > 0 &&
            ((stepIdx + 1) % 3 === 0 || stepIdx + 1 === this.status.totalSteps)) {
          const valSeq = this.activeCorpus.val[stepIdx % this.activeCorpus.val.length];
          valLoss = model.evaluateLoss(valSeq.slice(0, -1), valSeq.slice(1));
          this.status.lastValLoss = valLoss;
        }

        this.status.currentStep = stepIdx + 1;
        this.status.currentEpoch = epoch;
        this.status.lastLoss = stepRes.loss;
        this.status.lastGradNorm = gradNorm;

        const metric: TrainingStepMetric = {
          step: this.status.currentStep,
          epoch,
          loss: stepRes.loss,
          valLoss,
          perplexity: stepRes.perplexity,
          learningRate: Math.round(lr * 1000000) / 1000000,
          gradNorm,
          durationMs: stepRes.durationMs,
          timestampUtc: new Date().toISOString(),
        };
        this.status.metricsHistory.push(metric);
        if (this.status.metricsHistory.length > 200) this.status.metricsHistory.shift();

        brainEventBus.publish({
          type: 'training.step.completed',
          request_id: runId,
          model_version: model.config.version,
          duration_ms: stepRes.durationMs,
          tokens_processed: inputIds.length,
          details: { ...metric },
        });

        if (config.checkpointEverySteps > 0 &&
            this.status.currentStep % config.checkpointEverySteps === 0) {
          this.saveCheckpoint(model, tokenizer, storage, runId, this.status.currentStep);
        }

        this.activeTimer = setTimeout(stepLoop, 10);
      } catch (err) {
        this.status.state = 'error';
        this.status.error = err instanceof Error ? err.message : 'Training resume failed.';
        this.status.finishedAtUtc = new Date().toISOString();
        if (onJobFinish) onJobFinish(this.status);
      }
    };

    this.activeTimer = setTimeout(stepLoop, 10);
    return this.status;
  }

  public addFeedbackToCurationQueue(item: Omit<CuratedFeedbackItem, 'id' | 'createdAtUtc' | 'reviewStatus'>): CuratedFeedbackItem {
    const entry: CuratedFeedbackItem = {
      ...item,
      id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      reviewStatus: 'pending_review',
      createdAtUtc: new Date().toISOString(),
    };
    this.curationQueue.unshift(entry);
    return entry;
  }
}
