import { RotaryPositionalEncoding } from './rope.ts';
import { initNormalMatrix, matVecMul } from './swiglu.ts';

export interface LayerKVCache {
  keys: Float32Array[];
  values: Float32Array[];
}

export interface AttentionCache {
  xTokens: Float32Array; // [seqLen * hiddenDim]
  qAll: Float32Array[];
  kAll: Float32Array[];
  vAll: Float32Array[];
  attnOutTokens: Float32Array;
  attnWeightsPerToken: Float32Array[]; // [seqLen][numHeads * kvLen]
}

export class CausalMultiHeadAttention {
  public readonly hiddenDim: number;
  public readonly numHeads: number;
  public readonly headDim: number;
  public readonly wQ: Float32Array;
  public readonly wK: Float32Array;
  public readonly wV: Float32Array;
  public readonly wO: Float32Array;

  public readonly gradWQ: Float32Array;
  public readonly gradWK: Float32Array;
  public readonly gradWV: Float32Array;
  public readonly gradWO: Float32Array;

  constructor(hiddenDim: number, numHeads: number, rng: () => number) {
    this.hiddenDim = hiddenDim;
    this.numHeads = numHeads;
    this.headDim = hiddenDim / numHeads;
    const std = Math.sqrt(2 / (2 * hiddenDim));
    const stdOut = std / Math.sqrt(2);
    this.wQ = initNormalMatrix(hiddenDim, hiddenDim, std, rng);
    this.wK = initNormalMatrix(hiddenDim, hiddenDim, std, rng);
    this.wV = initNormalMatrix(hiddenDim, hiddenDim, std, rng);
    this.wO = initNormalMatrix(hiddenDim, hiddenDim, stdOut, rng);

    this.gradWQ = new Float32Array(this.wQ.length);
    this.gradWK = new Float32Array(this.wK.length);
    this.gradWV = new Float32Array(this.wV.length);
    this.gradWO = new Float32Array(this.wO.length);
  }

  public forwardSequence(
    xNorm: Float32Array,
    seqLen: number,
    rope: RotaryPositionalEncoding,
    kvCache?: LayerKVCache,
    startPos = 0,
  ): { out: Float32Array; cache: AttentionCache; avgAttentionEntropy: number } {
    const qAll: Float32Array[] = [];
    const kAll: Float32Array[] = [];
    const vAll: Float32Array[] = [];

    for (let t = 0; t < seqLen; t += 1) {
      const pos = startPos + t;
      const offset = t * this.hiddenDim;
      const q = matVecMul(this.wQ, xNorm, this.hiddenDim, this.hiddenDim, offset);
      const k = matVecMul(this.wK, xNorm, this.hiddenDim, this.hiddenDim, offset);
      const v = matVecMul(this.wV, xNorm, this.hiddenDim, this.hiddenDim, offset);

      for (let h = 0; h < this.numHeads; h += 1) {
        const hOffset = h * this.headDim;
        rope.applyInPlace(q, hOffset, pos);
        rope.applyInPlace(k, hOffset, pos);
      }

      if (kvCache) {
        kvCache.keys.push(k);
        kvCache.values.push(v);
      }
      qAll.push(q);
      kAll.push(k);
      vAll.push(v);
    }

    const keyPool = kvCache ? kvCache.keys : kAll;
    const valPool = kvCache ? kvCache.values : vAll;
    const totalKeys = keyPool.length;
    const invSqrtD = 1 / Math.sqrt(this.headDim);

    const out = new Float32Array(seqLen * this.hiddenDim);
    const attnOutTokens = new Float32Array(seqLen * this.hiddenDim);
    const attnWeightsPerToken: Float32Array[] = [];
    let entropySum = 0;

    for (let t = 0; t < seqLen; t += 1) {
      const absPos = startPos + t;
      const q = qAll[t];
      const context = new Float32Array(this.hiddenDim);
      const tokenWeights = new Float32Array(this.numHeads * (absPos + 1));

      for (let h = 0; h < this.numHeads; h += 1) {
        const hOffset = h * this.headDim;
        const maxAttend = Math.min(absPos + 1, totalKeys);
        const scores = new Float32Array(maxAttend);
        let maxScore = -Infinity;

        for (let kPos = 0; kPos < maxAttend; kPos += 1) {
          const kVec = keyPool[kPos];
          let dot = 0;
          for (let d = 0; d < this.headDim; d += 1) {
            dot += q[hOffset + d] * kVec[hOffset + d];
          }
          const s = dot * invSqrtD;
          scores[kPos] = s;
          if (s > maxScore) maxScore = s;
        }

        let expSum = 0;
        for (let kPos = 0; kPos < maxAttend; kPos += 1) {
          const e = Math.exp(scores[kPos] - maxScore);
          scores[kPos] = e;
          expSum += e;
        }

        for (let kPos = 0; kPos < maxAttend; kPos += 1) {
          const prob = scores[kPos] / (expSum || 1);
          tokenWeights[h * (absPos + 1) + kPos] = prob;
          if (prob > 1e-8) entropySum -= prob * Math.log(prob);
          const vVec = valPool[kPos];
          for (let d = 0; d < this.headDim; d += 1) {
            context[hOffset + d] += prob * vVec[hOffset + d];
          }
        }
      }

      attnWeightsPerToken.push(tokenWeights);
      attnOutTokens.set(context, t * this.hiddenDim);
      const projected = matVecMul(this.wO, context, this.hiddenDim, this.hiddenDim);
      out.set(projected, t * this.hiddenDim);
    }

    const avgAttentionEntropy =
      seqLen > 0 ? Math.round((entropySum / (seqLen * this.numHeads)) * 1000) / 1000 : 0;

    return {
      out,
      cache: {
        xTokens: xNorm,
        qAll,
        kAll,
        vAll,
        attnOutTokens,
        attnWeightsPerToken,
      },
      avgAttentionEntropy,
    };
  }

  public backwardSequence(
    dOutSeq: Float32Array,
    seqLen: number,
    cache: AttentionCache,
  ): Float32Array {
    const dXSeq = new Float32Array(seqLen * this.hiddenDim);
    const dVAll: Float32Array[] = Array.from({ length: seqLen }, () => new Float32Array(this.hiddenDim));

    for (let t = 0; t < seqLen; t += 1) {
      const dOutOffset = t * this.hiddenDim;
      const ctxOffset = t * this.hiddenDim;
      const dContext = new Float32Array(this.hiddenDim);

      for (let r = 0; r < this.hiddenDim; r += 1) {
        const d = dOutSeq[dOutOffset + r];
        const rowBase = r * this.hiddenDim;
        for (let c = 0; c < this.hiddenDim; c += 1) {
          this.gradWO[rowBase + c] += d * cache.attnOutTokens[ctxOffset + c];
          dContext[c] += d * this.wO[rowBase + c];
        }
      }

      const weights = cache.attnWeightsPerToken[t];
      const maxAttend = t + 1;
      for (let h = 0; h < this.numHeads; h += 1) {
        const hOffset = h * this.headDim;
        for (let kPos = 0; kPos < maxAttend; kPos += 1) {
          const prob = weights[h * maxAttend + kPos];
          for (let d = 0; d < this.headDim; d += 1) {
            dVAll[kPos][hOffset + d] += prob * dContext[hOffset + d];
          }
        }
      }
    }

    for (let t = 0; t < seqLen; t += 1) {
      const xOffset = t * this.hiddenDim;
      const dV = dVAll[t];
      for (let r = 0; r < this.hiddenDim; r += 1) {
        const dv = dV[r];
        const rowBase = r * this.hiddenDim;
        for (let c = 0; c < this.hiddenDim; c += 1) {
          this.gradWV[rowBase + c] += dv * cache.xTokens[xOffset + c];
          dXSeq[xOffset + c] += dv * this.wV[rowBase + c];
        }
      }
    }

    return dXSeq;
  }
}
