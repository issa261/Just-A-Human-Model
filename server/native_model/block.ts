import { CausalMultiHeadAttention, LayerKVCache } from './attention.ts';
import { RMSNormLayer } from './rmsnorm.ts';
import { RotaryPositionalEncoding } from './rope.ts';
import { SwiGLUFeedForward } from './swiglu.ts';

export interface LayerTensorShapes {
  hiddenIn: string;
  qkvProjection: string;
  attentionScores: string;
  ffnIntermediate: string;
  layerOut: string;
}

export interface LayerTelemetry {
  layerIndex: number;
  durationMs: number;
  attnNormMs: number;
  attentionMs: number;
  ffnMs: number;
  tokensProcessed: number;
  kvCacheLen: number;
  numHeads: number;
  headDim: number;
  ffnDim: number;
  attentionEntropy: number;
  residualNorm: number;
  opCountEstimate: number;
  tensorShapes: LayerTensorShapes;
}

export class TransformerBlock {
  public readonly layerIndex: number;
  public readonly hiddenDim: number;
  public readonly attnNorm: RMSNormLayer;
  public readonly attention: CausalMultiHeadAttention;
  public readonly ffnNorm: RMSNormLayer;
  public readonly ffn: SwiGLUFeedForward;

  constructor(
    layerIndex: number,
    hiddenDim: number,
    numHeads: number,
    ffnDim: number,
    eps: number,
    rng: () => number,
  ) {
    this.layerIndex = layerIndex;
    this.hiddenDim = hiddenDim;
    this.attnNorm = new RMSNormLayer(hiddenDim, eps);
    this.attention = new CausalMultiHeadAttention(hiddenDim, numHeads, rng);
    this.ffnNorm = new RMSNormLayer(hiddenDim, eps);
    this.ffn = new SwiGLUFeedForward(hiddenDim, ffnDim, rng);
  }

  public forwardSequence(
    x: Float32Array,
    seqLen: number,
    rope: RotaryPositionalEncoding,
    kvCache?: LayerKVCache,
    startPos = 0,
  ): {
    out: Float32Array;
    telemetry: LayerTelemetry;
    cache: {
      xIn: Float32Array;
      attnCache: ReturnType<CausalMultiHeadAttention['forwardSequence']>['cache'];
      hMid: Float32Array;
      xFfnNorm: Float32Array;
      ffnTokenCaches: Array<ReturnType<SwiGLUFeedForward['forwardToken']>>;
    };
  } {
    const started = performance.now();

    const normStart = performance.now();
    const xAttnNorm = this.attnNorm.forwardSequence(x, seqLen);
    const attnNormMs = Math.max(0.02, Math.round((performance.now() - normStart) * 100) / 100);

    const attnStart = performance.now();
    const attnRes = this.attention.forwardSequence(xAttnNorm, seqLen, rope, kvCache, startPos);
    const attentionMs = Math.max(0.03, Math.round((performance.now() - attnStart) * 100) / 100);

    const hMid = new Float32Array(seqLen * this.hiddenDim);
    for (let i = 0; i < hMid.length; i += 1) {
      hMid[i] = x[i] + attnRes.out[i];
    }

    const ffnStart = performance.now();
    const xFfnNorm = this.ffnNorm.forwardSequence(hMid, seqLen);
    const out = new Float32Array(seqLen * this.hiddenDim);
    const ffnTokenCaches: Array<ReturnType<SwiGLUFeedForward['forwardToken']>> = [];
    let normSum = 0;

    for (let t = 0; t < seqLen; t += 1) {
      const offset = t * this.hiddenDim;
      const ffnRes = this.ffn.forwardToken(xFfnNorm, offset);
      ffnTokenCaches.push(ffnRes);
      for (let d = 0; d < this.hiddenDim; d += 1) {
        const val = hMid[offset + d] + ffnRes.out[d];
        out[offset + d] = val;
        normSum += val * val;
      }
    }
    const ffnMs = Math.max(0.03, Math.round((performance.now() - ffnStart) * 100) / 100);

    const durationMs = Math.max(0.05, Math.round((performance.now() - started) * 100) / 100);
    const residualNorm = Math.round(Math.sqrt(normSum / Math.max(1, out.length)) * 1000) / 1000;
    const kvCacheLen = kvCache ? kvCache.keys.length : seqLen;
    const ffnDim = this.ffn.ffnDim;

    // Deterministic MACs/Ops estimate for QKV+O projections + Attention scores + SwiGLU 3 projections
    const qkvOps = 4 * seqLen * this.hiddenDim * this.hiddenDim * 2;
    const attnScoreOps = this.attention.numHeads * seqLen * kvCacheLen * this.attention.headDim * 4;
    const swigluOps = 3 * seqLen * this.hiddenDim * ffnDim * 2;
    const opCountEstimate = qkvOps + attnScoreOps + swigluOps;

    return {
      out,
      telemetry: {
        layerIndex: this.layerIndex,
        durationMs,
        attnNormMs,
        attentionMs,
        ffnMs,
        tokensProcessed: seqLen,
        kvCacheLen,
        numHeads: this.attention.numHeads,
        headDim: this.attention.headDim,
        ffnDim,
        attentionEntropy: attnRes.avgAttentionEntropy,
        residualNorm,
        opCountEstimate,
        tensorShapes: {
          hiddenIn: `[1, ${seqLen}, ${this.hiddenDim}]`,
          qkvProjection: `[1, ${this.attention.numHeads}, ${seqLen}, ${this.attention.headDim}]`,
          attentionScores: `[1, ${this.attention.numHeads}, ${seqLen}, ${kvCacheLen}]`,
          ffnIntermediate: `[1, ${seqLen}, ${ffnDim}]`,
          layerOut: `[1, ${seqLen}, ${this.hiddenDim}]`,
        },
      },
      cache: {
        xIn: x,
        attnCache: attnRes.cache,
        hMid,
        xFfnNorm,
        ffnTokenCaches,
      },
    };
  }

  public backwardSequence(
    dOut: Float32Array,
    seqLen: number,
    cache: {
      xIn: Float32Array;
      attnCache: ReturnType<CausalMultiHeadAttention['forwardSequence']>['cache'];
      hMid: Float32Array;
      xFfnNorm: Float32Array;
      ffnTokenCaches: Array<ReturnType<SwiGLUFeedForward['forwardToken']>>;
    },
  ): Float32Array {
    const dHMid = new Float32Array(dOut);
    for (let t = 0; t < seqLen; t += 1) {
      const offset = t * this.hiddenDim;
      const dTokenOut = dOut.subarray(offset, offset + this.hiddenDim);
      const dFfnIn = this.ffn.backwardToken(cache.xFfnNorm, offset, dTokenOut, cache.ffnTokenCaches[t]);
      for (let d = 0; d < this.hiddenDim; d += 1) {
        dHMid[offset + d] += dFfnIn[d];
      }
    }

    const dAttnIn = this.attention.backwardSequence(dHMid, seqLen, cache.attnCache);
    const dX = new Float32Array(dHMid);
    for (let i = 0; i < dX.length; i += 1) {
      dX[i] += dAttnIn[i];
    }
    return dX;
  }
}
