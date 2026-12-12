export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

export function initNormalMatrix(rows: number, cols: number, std: number, rng: () => number): Float32Array {
  const arr = new Float32Array(rows * cols);
  for (let i = 0; i < arr.length; i += 2) {
    const u1 = Math.max(1e-7, rng());
    const u2 = rng();
    const mag = std * Math.sqrt(-2 * Math.log(u1));
    arr[i] = mag * Math.cos(2 * Math.PI * u2);
    if (i + 1 < arr.length) {
      arr[i + 1] = mag * Math.sin(2 * Math.PI * u2);
    }
  }
  return arr;
}

export function matVecMul(
  mat: Float32Array, // [outDim x inDim]
  vec: Float32Array, // [inDim]
  outDim: number,
  inDim: number,
  vecOffset = 0,
): Float32Array {
  const out = new Float32Array(outDim);
  for (let r = 0; r < outDim; r += 1) {
    let sum = 0;
    const rowBase = r * inDim;
    for (let c = 0; c < inDim; c += 1) {
      sum += mat[rowBase + c] * vec[vecOffset + c];
    }
    out[r] = sum;
  }
  return out;
}

export class SwiGLUFeedForward {
  public readonly hiddenDim: number;
  public readonly ffnDim: number;
  public readonly wGate: Float32Array;
  public readonly wUp: Float32Array;
  public readonly wDown: Float32Array;
  public readonly gradWGate: Float32Array;
  public readonly gradWUp: Float32Array;
  public readonly gradWDown: Float32Array;

  constructor(hiddenDim: number, ffnDim: number, rng: () => number) {
    this.hiddenDim = hiddenDim;
    this.ffnDim = ffnDim;
    const stdIn = Math.sqrt(2 / (hiddenDim + ffnDim));
    const stdOut = stdIn / Math.sqrt(2);
    this.wGate = initNormalMatrix(ffnDim, hiddenDim, stdIn, rng);
    this.wUp = initNormalMatrix(ffnDim, hiddenDim, stdIn, rng);
    this.wDown = initNormalMatrix(hiddenDim, ffnDim, stdOut, rng);
    this.gradWGate = new Float32Array(this.wGate.length);
    this.gradWUp = new Float32Array(this.wUp.length);
    this.gradWDown = new Float32Array(this.wDown.length);
  }

  public forwardToken(x: Float32Array, xOffset = 0): {
    out: Float32Array;
    gatePre: Float32Array;
    upVal: Float32Array;
    swigluAct: Float32Array;
  } {
    const gatePre = matVecMul(this.wGate, x, this.ffnDim, this.hiddenDim, xOffset);
    const upVal = matVecMul(this.wUp, x, this.ffnDim, this.hiddenDim, xOffset);
    const swigluAct = new Float32Array(this.ffnDim);
    for (let i = 0; i < this.ffnDim; i += 1) {
      const g = gatePre[i];
      const silu = g / (1 + Math.exp(-Math.max(-20, Math.min(20, g))));
      swigluAct[i] = silu * upVal[i];
    }
    const out = matVecMul(this.wDown, swigluAct, this.hiddenDim, this.ffnDim);
    return { out, gatePre, upVal, swigluAct };
  }

  public backwardToken(
    x: Float32Array,
    xOffset: number,
    dOut: Float32Array,
    cache: { gatePre: Float32Array; upVal: Float32Array; swigluAct: Float32Array },
  ): Float32Array {
    const dSwiglu = new Float32Array(this.ffnDim);
    for (let r = 0; r < this.hiddenDim; r += 1) {
      const d = dOut[r];
      const rowBase = r * this.ffnDim;
      for (let c = 0; c < this.ffnDim; c += 1) {
        this.gradWDown[rowBase + c] += d * cache.swigluAct[c];
        dSwiglu[c] += d * this.wDown[rowBase + c];
      }
    }

    const dGatePre = new Float32Array(this.ffnDim);
    const dUpVal = new Float32Array(this.ffnDim);
    for (let i = 0; i < this.ffnDim; i += 1) {
      const g = cache.gatePre[i];
      const sig = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, g))));
      const silu = g * sig;
      const dSilu = sig * (1 + g * (1 - sig));
      dUpVal[i] = dSwiglu[i] * silu;
      dGatePre[i] = dSwiglu[i] * cache.upVal[i] * dSilu;
    }

    const dX = new Float32Array(this.hiddenDim);
    for (let r = 0; r < this.ffnDim; r += 1) {
      const dg = dGatePre[r];
      const du = dUpVal[r];
      const rowBase = r * this.hiddenDim;
      for (let c = 0; c < this.hiddenDim; c += 1) {
        const xv = x[xOffset + c];
        this.gradWGate[rowBase + c] += dg * xv;
        this.gradWUp[rowBase + c] += du * xv;
        dX[c] += dg * this.wGate[rowBase + c] + du * this.wUp[rowBase + c];
      }
    }
    return dX;
  }
}
