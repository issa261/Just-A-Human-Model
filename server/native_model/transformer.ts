import crypto from 'crypto';
import { LayerKVCache } from './attention.ts';
import { LayerTelemetry, TransformerBlock } from './block.ts';
import { calculateParameterCount, NativeModelConfig } from './config.ts';
import { brainEventBus } from './eventBus.ts';
import { RMSNormLayer } from './rmsnorm.ts';
import { RotaryPositionalEncoding } from './rope.ts';
import { createSeededRng, initNormalMatrix, matVecMul } from './swiglu.ts';

export interface SamplingControls {
  maxNewTokens: number;
  temperature: number;
  topK: number;
  topP: number;
  repetitionPenalty: number;
}

export interface ForwardTelemetry {
  seqLen: number;
  totalDurationMs: number;
  layerTelemetry: LayerTelemetry[];
}

export interface SerializedModelWeights {
  modelId: string;
  version: string;
  tokenizerVersion: string;
  tokenizerVocabHash: string;
  config: NativeModelConfig;
  parameterCount: number;
  weightsSha256: string;
  createdAtUtc: string;
  weightsBase64: string;
}

export class NativeTransformerModel {
  public readonly config: NativeModelConfig;
  public readonly tokenizerVersion: string;
  public readonly tokenizerVocabHash: string;
  public readonly parameterCount: number;

  public tokenEmbeddings: Float32Array; // [vocabSize x hiddenDim]
  public gradTokenEmbeddings: Float32Array;
  public readonly rope: RotaryPositionalEncoding;
  public readonly blocks: TransformerBlock[];
  public readonly finalNorm: RMSNormLayer;
  public lmHead: Float32Array; // [vocabSize x hiddenDim]
  public gradLmHead: Float32Array;

  constructor(
    config: NativeModelConfig,
    tokenizerVersion: string,
    tokenizerVocabHash: string,
  ) {
    this.config = { ...config };
    this.tokenizerVersion = tokenizerVersion;
    this.tokenizerVocabHash = tokenizerVocabHash;
    this.parameterCount = calculateParameterCount(config);

    const rng = createSeededRng(config.initSeed);
    const embedStd = 0.02;
    this.tokenEmbeddings = initNormalMatrix(config.vocabSize, config.hiddenDim, embedStd, rng);
    this.gradTokenEmbeddings = new Float32Array(this.tokenEmbeddings.length);

    this.rope = new RotaryPositionalEncoding(
      config.hiddenDim / config.numHeads,
      config.contextLength,
      config.ropeTheta,
    );

    this.blocks = Array.from(
      { length: config.numLayers },
      (_, idx) =>
        new TransformerBlock(
          idx,
          config.hiddenDim,
          config.numHeads,
          config.ffnDim,
          config.rmsNormEps,
          rng,
        ),
    );

    this.finalNorm = new RMSNormLayer(config.hiddenDim, config.rmsNormEps);
    this.lmHead = config.tieEmbeddings
      ? this.tokenEmbeddings
      : initNormalMatrix(config.vocabSize, config.hiddenDim, embedStd, rng);
    this.gradLmHead = new Float32Array(this.lmHead.length);
  }

  public zeroGradients(): void {
    this.gradTokenEmbeddings.fill(0);
    this.gradLmHead.fill(0);
    this.finalNorm.gradWeight.fill(0);
    for (const block of this.blocks) {
      block.attnNorm.gradWeight.fill(0);
      block.attention.gradWQ.fill(0);
      block.attention.gradWK.fill(0);
      block.attention.gradWV.fill(0);
      block.attention.gradWO.fill(0);
      block.ffnNorm.gradWeight.fill(0);
      block.ffn.gradWGate.fill(0);
      block.ffn.gradWUp.fill(0);
      block.ffn.gradWDown.fill(0);
    }
  }

  public getAllParameterGroups(): Array<{ name: string; weights: Float32Array; grads: Float32Array }> {
    const groups: Array<{ name: string; weights: Float32Array; grads: Float32Array }> = [
      { name: 'token_embeddings', weights: this.tokenEmbeddings, grads: this.gradTokenEmbeddings },
      { name: 'final_norm', weights: this.finalNorm.weight, grads: this.finalNorm.gradWeight },
    ];
    if (!this.config.tieEmbeddings) {
      groups.push({ name: 'lm_head', weights: this.lmHead, grads: this.gradLmHead });
    }
    for (const b of this.blocks) {
      const p = `block_${b.layerIndex}`;
      groups.push(
        { name: `${p}.attn_norm`, weights: b.attnNorm.weight, grads: b.attnNorm.gradWeight },
        { name: `${p}.wQ`, weights: b.attention.wQ, grads: b.attention.gradWQ },
        { name: `${p}.wK`, weights: b.attention.wK, grads: b.attention.gradWK },
        { name: `${p}.wV`, weights: b.attention.wV, grads: b.attention.gradWV },
        { name: `${p}.wO`, weights: b.attention.wO, grads: b.attention.gradWO },
        { name: `${p}.ffn_norm`, weights: b.ffnNorm.weight, grads: b.ffnNorm.gradWeight },
        { name: `${p}.wGate`, weights: b.ffn.wGate, grads: b.ffn.gradWGate },
        { name: `${p}.wUp`, weights: b.ffn.wUp, grads: b.ffn.gradWUp },
        { name: `${p}.wDown`, weights: b.ffn.wDown, grads: b.ffn.gradWDown },
      );
    }
    return groups;
  }

  public createKVCache(): LayerKVCache[] {
    return Array.from({ length: this.config.numLayers }, () => ({
      keys: [],
      values: [],
    }));
  }

  public embedTokens(tokenIds: number[]): Float32Array {
    const seqLen = tokenIds.length;
    const d = this.config.hiddenDim;
    const x = new Float32Array(seqLen * d);
    for (let t = 0; t < seqLen; t += 1) {
      const safeId = Math.max(0, Math.min(this.config.vocabSize - 1, tokenIds[t]));
      const srcBase = safeId * d;
      x.set(this.tokenEmbeddings.subarray(srcBase, srcBase + d), t * d);
    }
    return x;
  }

  public forwardLastLogits(
    tokenIds: number[],
    requestId?: string,
    kvCache?: LayerKVCache[],
    startPos = 0,
    traceId?: string,
  ): { logits: Float32Array; telemetry: ForwardTelemetry } {
    const started = performance.now();
    const seqLen = tokenIds.length;

    if (requestId) {
      brainEventBus.publish({
        type: 'embedding.started',
        request_id: requestId,
        trace_id: traceId,
        node_id: 'embedding',
        model_version: this.config.version,
        tokens_processed: seqLen,
        status: 'running',
        details: {
          inputShape: `[1, ${seqLen}]`,
          embeddingDim: this.config.hiddenDim,
        },
      });
    }

    const embStarted = performance.now();
    let hidden = this.embedTokens(tokenIds);
    const embMs = Math.max(0.05, Math.round((performance.now() - embStarted) * 100) / 100);

    if (requestId) {
      brainEventBus.publish({
        type: 'embedding.completed',
        request_id: requestId,
        trace_id: traceId,
        node_id: 'embedding',
        model_version: this.config.version,
        tokens_processed: seqLen,
        duration_ms: embMs,
        status: 'ok',
        details: {
          outputShape: `[1, ${seqLen}, ${this.config.hiddenDim}]`,
          vocabSize: this.config.vocabSize,
          hiddenDim: this.config.hiddenDim,
          ropeTheta: this.config.ropeTheta,
        },
      });
    }

    const layerTelemetry: LayerTelemetry[] = [];

    for (let i = 0; i < this.blocks.length; i += 1) {
      if (requestId) {
        brainEventBus.publish({
          type: 'transformer.layer.started',
          request_id: requestId,
          trace_id: traceId,
          node_id: `layer_${i}`,
          model_version: this.config.version,
          layer: i,
          tokens_processed: seqLen,
          status: 'running',
        });
        brainEventBus.publish({
          type: 'attention.started',
          request_id: requestId,
          trace_id: traceId,
          node_id: `layer_${i}_attn`,
          model_version: this.config.version,
          layer: i,
          tokens_processed: seqLen,
          status: 'running',
        });
      }

      const res = this.blocks[i].forwardSequence(
        hidden,
        seqLen,
        this.rope,
        kvCache ? kvCache[i] : undefined,
        startPos,
      );
      hidden = res.out;
      layerTelemetry.push(res.telemetry);

      if (requestId) {
        brainEventBus.publish({
          type: 'rmsnorm.completed',
          request_id: requestId,
          trace_id: traceId,
          node_id: `layer_${i}_norm`,
          model_version: this.config.version,
          layer: i,
          duration_ms: res.telemetry.attnNormMs,
          tokens_processed: seqLen,
          status: 'ok',
          details: { shape: res.telemetry.tensorShapes.hiddenIn },
        });
        brainEventBus.publish({
          type: 'attention.completed',
          request_id: requestId,
          trace_id: traceId,
          node_id: `layer_${i}_attn`,
          model_version: this.config.version,
          layer: i,
          duration_ms: res.telemetry.attentionMs,
          tokens_processed: seqLen,
          status: 'ok',
          details: {
            qShape: res.telemetry.tensorShapes.qkvProjection,
            kShape: res.telemetry.tensorShapes.qkvProjection,
            vShape: res.telemetry.tensorShapes.qkvProjection,
            scoresShape: res.telemetry.tensorShapes.attentionScores,
            kvCacheLen: res.telemetry.kvCacheLen,
            numHeads: res.telemetry.numHeads,
            headDim: res.telemetry.headDim,
            attentionEntropy: res.telemetry.attentionEntropy,
          },
        });
        brainEventBus.publish({
          type: 'feed_forward.completed',
          request_id: requestId,
          trace_id: traceId,
          node_id: `layer_${i}_ffn`,
          model_version: this.config.version,
          layer: i,
          duration_ms: res.telemetry.ffnMs,
          tokens_processed: seqLen,
          status: 'ok',
          details: {
            swigluShape: res.telemetry.tensorShapes.ffnIntermediate,
            ffnDim: res.telemetry.ffnDim,
          },
        });
        brainEventBus.publish({
          type: 'transformer.layer.completed',
          request_id: requestId,
          trace_id: traceId,
          node_id: `layer_${i}`,
          model_version: this.config.version,
          layer: i,
          duration_ms: res.telemetry.durationMs,
          tokens_processed: seqLen,
          status: 'ok',
          details: {
            attentionEntropy: res.telemetry.attentionEntropy,
            residualNorm: res.telemetry.residualNorm,
            opCountEstimate: res.telemetry.opCountEstimate,
            kvCacheLen: res.telemetry.kvCacheLen,
            tensorShapes: res.telemetry.tensorShapes,
            attnNormMs: res.telemetry.attnNormMs,
            attentionMs: res.telemetry.attentionMs,
            ffnMs: res.telemetry.ffnMs,
          },
        });
      }
    }

    const headStarted = performance.now();
    const lastOffset = (seqLen - 1) * this.config.hiddenDim;
    const { out: normedLast } = this.finalNorm.forwardRow(hidden, lastOffset);
    const logits = matVecMul(this.lmHead, normedLast, this.config.vocabSize, this.config.hiddenDim);
    const lmHeadMs = Math.max(0.05, Math.round((performance.now() - headStarted) * 100) / 100);
    const totalDurationMs = Math.max(0.1, Math.round((performance.now() - started) * 100) / 100);

    if (requestId) {
      brainEventBus.publish({
        type: 'lm_head.completed',
        request_id: requestId,
        trace_id: traceId,
        node_id: 'lm_head',
        model_version: this.config.version,
        tokens_processed: seqLen,
        duration_ms: lmHeadMs,
        status: 'ok',
        details: {
          finalNormShape: `[1, ${this.config.hiddenDim}]`,
          logitsShape: `[1, ${this.config.vocabSize}]`,
          tiedEmbeddings: this.config.tieEmbeddings,
        },
      });
    }

    return {
      logits,
      telemetry: {
        seqLen,
        totalDurationMs,
        layerTelemetry,
      },
    };
  }

  /**
   * Forward-only cross-entropy evaluation. This method never writes to gradient
   * buffers, so validation cannot erase or contaminate accumulated training gradients.
   */
  public evaluateLoss(inputIds: number[], targetIds: number[]): number {
    const seqLen = Math.min(inputIds.length, targetIds.length, this.config.contextLength);
    if (seqLen === 0) return 0;

    const activeInputs = inputIds.slice(0, seqLen);
    const activeTargets = targetIds.slice(0, seqLen);
    let hidden = this.embedTokens(activeInputs);

    for (let i = 0; i < this.blocks.length; i += 1) {
      hidden = this.blocks[i].forwardSequence(hidden, seqLen, this.rope).out;
    }

    let totalLoss = 0;
    for (let t = 0; t < seqLen; t += 1) {
      const offset = t * this.config.hiddenDim;
      const { out: normed } = this.finalNorm.forwardRow(hidden, offset);
      const logits = matVecMul(this.lmHead, normed, this.config.vocabSize, this.config.hiddenDim);

      let maxLogit = -Infinity;
      for (let v = 0; v < this.config.vocabSize; v += 1) {
        if (logits[v] > maxLogit) maxLogit = logits[v];
      }

      let expSum = 0;
      for (let v = 0; v < this.config.vocabSize; v += 1) {
        expSum += Math.exp(logits[v] - maxLogit);
      }

      const targetId = Math.max(0, Math.min(this.config.vocabSize - 1, activeTargets[t]));
      const targetProb = Math.max(1e-9, Math.exp(logits[targetId] - maxLogit) / (expSum || 1));
      totalLoss -= Math.log(targetProb);
    }

    return Math.round((totalLoss / seqLen) * 10000) / 10000;
  }

  public forwardAndBackwardTrainStep(inputIds: number[], targetIds: number[]): {
    loss: number;
    perplexity: number;
    durationMs: number;
  } {
    const started = performance.now();
    const seqLen = Math.min(inputIds.length, targetIds.length, this.config.contextLength);
    if (seqLen === 0) {
      return { loss: 0, perplexity: 1, durationMs: 0 };
    }

    const activeInputs = inputIds.slice(0, seqLen);
    const activeTargets = targetIds.slice(0, seqLen);
    let hidden = this.embedTokens(activeInputs);

    const blockCaches: Array<ReturnType<TransformerBlock['forwardSequence']>['cache']> = [];
    for (let i = 0; i < this.blocks.length; i += 1) {
      const res = this.blocks[i].forwardSequence(hidden, seqLen, this.rope);
      hidden = res.out;
      blockCaches.push(res.cache);
    }

    const dHidden = new Float32Array(seqLen * this.config.hiddenDim);
    let totalLoss = 0;

    for (let t = 0; t < seqLen; t += 1) {
      const offset = t * this.config.hiddenDim;
      const { out: normed, rmsInv } = this.finalNorm.forwardRow(hidden, offset);
      const logits = matVecMul(this.lmHead, normed, this.config.vocabSize, this.config.hiddenDim);

      let maxLogit = -Infinity;
      for (let v = 0; v < this.config.vocabSize; v += 1) {
        if (logits[v] > maxLogit) maxLogit = logits[v];
      }

      const probs = new Float32Array(this.config.vocabSize);
      let expSum = 0;
      for (let v = 0; v < this.config.vocabSize; v += 1) {
        const e = Math.exp(logits[v] - maxLogit);
        probs[v] = e;
        expSum += e;
      }

      const targetId = Math.max(0, Math.min(this.config.vocabSize - 1, activeTargets[t]));
      const targetProb = Math.max(1e-9, probs[targetId] / (expSum || 1));
      totalLoss -= Math.log(targetProb);

      const dNormed = new Float32Array(this.config.hiddenDim);
      const gradHeadTarget = this.config.tieEmbeddings ? this.gradTokenEmbeddings : this.gradLmHead;

      for (let v = 0; v < this.config.vocabSize; v += 1) {
        const p = probs[v] / (expSum || 1);
        const dLogit = (p - (v === targetId ? 1 : 0)) / seqLen;
        if (Math.abs(dLogit) < 1e-8) continue;
        const rowBase = v * this.config.hiddenDim;
        for (let d = 0; d < this.config.hiddenDim; d += 1) {
          gradHeadTarget[rowBase + d] += dLogit * normed[d];
          dNormed[d] += dLogit * this.lmHead[rowBase + d];
        }
      }

      const dPreNorm = this.finalNorm.backwardRow(hidden, offset, dNormed, rmsInv);
      dHidden.set(dPreNorm, offset);
    }

    let dGrad: Float32Array = dHidden;
    for (let i = this.blocks.length - 1; i >= 0; i -= 1) {
      dGrad = this.blocks[i].backwardSequence(dGrad, seqLen, blockCaches[i]);
    }

    for (let t = 0; t < seqLen; t += 1) {
      const tokId = Math.max(0, Math.min(this.config.vocabSize - 1, activeInputs[t]));
      const embBase = tokId * this.config.hiddenDim;
      const gBase = t * this.config.hiddenDim;
      for (let d = 0; d < this.config.hiddenDim; d += 1) {
        this.gradTokenEmbeddings[embBase + d] += dGrad[gBase + d];
      }
    }

    const avgLoss = Math.round((totalLoss / seqLen) * 10000) / 10000;
    const perplexity = Math.round(Math.exp(Math.min(15, avgLoss)) * 100) / 100;
    const durationMs = Math.max(1, Math.round((performance.now() - started) * 100) / 100);
    return { loss: avgLoss, perplexity, durationMs };
  }

  public sampleNextToken(
    logits: Float32Array,
    generatedIds: number[],
    controls: SamplingControls,
  ): number {
    const temp = Math.max(0.05, controls.temperature);
    const adjusted = new Float32Array(logits.length);
    const seen = new Set(generatedIds.slice(-32));

    for (let i = 0; i < logits.length; i += 1) {
      let l = logits[i];
      if (seen.has(i) && controls.repetitionPenalty > 1) {
        l = l > 0 ? l / controls.repetitionPenalty : l * controls.repetitionPenalty;
      }
      adjusted[i] = l / temp;
    }

    const indices = Array.from({ length: adjusted.length }, (_, i) => i);
    indices.sort((a, b) => adjusted[b] - adjusted[a]);

    const k = Math.max(1, Math.min(controls.topK, indices.length));
    const topIndices = indices.slice(0, k);
    const maxLogit = adjusted[topIndices[0]];
    const probs = topIndices.map((idx) => Math.exp(adjusted[idx] - maxLogit));
    const sum = probs.reduce((acc, v) => acc + v, 0) || 1;

    const normalized: Array<{ idx: number; p: number }> = [];
    let cum = 0;
    for (let i = 0; i < topIndices.length; i += 1) {
      const p = probs[i] / sum;
      normalized.push({ idx: topIndices[i], p });
      cum += p;
      if (cum >= controls.topP && normalized.length >= 1) break;
    }

    const normSum = normalized.reduce((acc, item) => acc + item.p, 0) || 1;
    let r = Math.random() * normSum;
    for (const item of normalized) {
      r -= item.p;
      if (r <= 0) return item.idx;
    }
    return normalized[0]?.idx ?? 0;
  }

  public generateAutoregressive(
    promptIds: number[],
    stopTokenIds: Set<number>,
    controls: SamplingControls,
    requestId: string,
    onToken?: (tokenId: number, stepTelemetry: ForwardTelemetry) => void,
    abortSignal?: AbortSignal,
    traceId?: string,
  ): {
    generatedIds: number[];
    layerTelemetry: LayerTelemetry[];
    totalDurationMs: number;
    stoppedEarly: boolean;
  } {
    const started = performance.now();
    const maxCtx = this.config.contextLength;
    const trimmedPrompt =
      promptIds.length > maxCtx - 8 ? promptIds.slice(-(maxCtx - 8)) : [...promptIds];

    brainEventBus.publish({
      type: 'generation.started',
      request_id: requestId,
      trace_id: traceId,
      node_id: 'generation',
      model_version: this.config.version,
      tokens_processed: trimmedPrompt.length,
      status: 'running',
      details: { sampling: controls, kvCacheEnabled: true },
    });

    const kvCache = this.createKVCache();
    const prefill = this.forwardLastLogits(trimmedPrompt, requestId, kvCache, 0, traceId);
    let currentLogits = prefill.logits;
    let lastLayerTelemetry = prefill.telemetry.layerTelemetry;
    const generatedIds: number[] = [];
    let stoppedEarly = false;

    const maxTokens = Math.max(1, Math.min(controls.maxNewTokens, maxCtx - trimmedPrompt.length));
    let curPos = trimmedPrompt.length;

    for (let step = 0; step < maxTokens; step += 1) {
      if (abortSignal?.aborted) {
        stoppedEarly = true;
        break;
      }
      const nextId = this.sampleNextToken(currentLogits, generatedIds, controls);
      if (stopTokenIds.has(nextId)) {
        break;
      }
      generatedIds.push(nextId);

      const stepRes = this.forwardLastLogits([nextId], undefined, kvCache, curPos, traceId);
      currentLogits = stepRes.logits;
      lastLayerTelemetry = stepRes.telemetry.layerTelemetry;
      curPos += 1;

      if (onToken) {
        onToken(nextId, stepRes.telemetry);
      }
    }

    const totalDurationMs = Math.max(1, Math.round((performance.now() - started) * 100) / 100);
    brainEventBus.publish({
      type: 'sampling.completed',
      request_id: requestId,
      trace_id: traceId,
      node_id: 'sampling',
      model_version: this.config.version,
      tokens_processed: generatedIds.length,
      duration_ms: totalDurationMs,
      status: 'ok',
      details: {
        temperature: controls.temperature,
        topK: controls.topK,
        topP: controls.topP,
        repetitionPenalty: controls.repetitionPenalty,
        sampledTokenCount: generatedIds.length,
        stoppedEarly,
      },
    });
    brainEventBus.publish({
      type: 'generation.completed',
      request_id: requestId,
      trace_id: traceId,
      node_id: 'generation',
      model_version: this.config.version,
      tokens_processed: trimmedPrompt.length + generatedIds.length,
      duration_ms: totalDurationMs,
      status: 'ok',
      details: { generatedTokens: generatedIds.length, stoppedEarly },
    });

    return {
      generatedIds,
      layerTelemetry: lastLayerTelemetry,
      totalDurationMs,
      stoppedEarly,
    };
  }

  public computeWeightsSha256(): string {
    const hash = crypto.createHash('sha256');
    for (const grp of this.getAllParameterGroups()) {
      hash.update(Buffer.from(grp.weights.buffer, grp.weights.byteOffset, grp.weights.byteLength));
    }
    return hash.digest('hex');
  }

  public serializeWeights(): SerializedModelWeights {
    const groups = this.getAllParameterGroups();
    const totalBytes = groups.reduce((sum, g) => sum + g.weights.byteLength, 0);
    const merged = Buffer.allocUnsafe(totalBytes);
    let offset = 0;
    for (const grp of groups) {
      const buf = Buffer.from(grp.weights.buffer, grp.weights.byteOffset, grp.weights.byteLength);
      buf.copy(merged, offset);
      offset += buf.length;
    }

    return {
      modelId: this.config.modelId,
      version: this.config.version,
      tokenizerVersion: this.tokenizerVersion,
      tokenizerVocabHash: this.tokenizerVocabHash,
      config: this.config,
      parameterCount: this.parameterCount,
      weightsSha256: this.computeWeightsSha256(),
      createdAtUtc: new Date().toISOString(),
      weightsBase64: merged.toString('base64'),
    };
  }

  public static deserializeWeights(payload: SerializedModelWeights): NativeTransformerModel {
    const model = new NativeTransformerModel(
      payload.config,
      payload.tokenizerVersion,
      payload.tokenizerVocabHash,
    );
    const buffer = Buffer.from(payload.weightsBase64, 'base64');
    let offset = 0;
    for (const grp of model.getAllParameterGroups()) {
      const byteLen = grp.weights.byteLength;
      if (offset + byteLen > buffer.length) {
        throw new Error('Corrupted checkpoint: weight buffer length mismatch.');
      }
      const slice = buffer.subarray(offset, offset + byteLen);
      new Uint8Array(grp.weights.buffer, grp.weights.byteOffset, byteLen).set(slice);
      offset += byteLen;
    }
    const actualSha = model.computeWeightsSha256();
    if (actualSha !== payload.weightsSha256) {
      throw new Error('Checkpoint SHA-256 integrity verification failed.');
    }
    return model;
  }
}
