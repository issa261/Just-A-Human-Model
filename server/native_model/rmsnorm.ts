export class RMSNormLayer {
  public readonly dim: number;
  public readonly eps: number;
  public readonly weight: Float32Array;
  public readonly gradWeight: Float32Array;

  constructor(dim: number, eps = 1e-5, weights?: Float32Array) {
    this.dim = dim;
    this.eps = eps;
    this.weight = weights ? new Float32Array(weights) : new Float32Array(dim).fill(1);
    this.gradWeight = new Float32Array(dim);
  }

  public forwardRow(x: Float32Array, offset = 0): { out: Float32Array; rmsInv: number } {
    let sumSq = 0;
    for (let i = 0; i < this.dim; i += 1) {
      const v = x[offset + i];
      sumSq += v * v;
    }
    const rmsInv = 1 / Math.sqrt(sumSq / this.dim + this.eps);
    const out = new Float32Array(this.dim);
    for (let i = 0; i < this.dim; i += 1) {
      out[i] = x[offset + i] * rmsInv * this.weight[i];
    }
    return { out, rmsInv };
  }

  public forwardSequence(x: Float32Array, seqLen: number): Float32Array {
    const out = new Float32Array(seqLen * this.dim);
    for (let t = 0; t < seqLen; t += 1) {
      const { out: row } = this.forwardRow(x, t * this.dim);
      out.set(row, t * this.dim);
    }
    return out;
  }

  public backwardRow(
    x: Float32Array,
    xOffset: number,
    dOut: Float32Array,
    rmsInv: number,
  ): Float32Array {
    const dX = new Float32Array(this.dim);
    let dot = 0;
    for (let i = 0; i < this.dim; i += 1) {
      const xNorm = x[xOffset + i] * rmsInv;
      this.gradWeight[i] += dOut[i] * xNorm;
      dot += dOut[i] * this.weight[i] * x[xOffset + i];
    }
    const scale = (dot * rmsInv * rmsInv) / this.dim;
    for (let i = 0; i < this.dim; i += 1) {
      dX[i] = rmsInv * (dOut[i] * this.weight[i] - x[xOffset + i] * scale);
    }
    return dX;
  }
}
