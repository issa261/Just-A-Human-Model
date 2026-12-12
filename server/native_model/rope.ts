export class RotaryPositionalEncoding {
  public readonly headDim: number;
  public readonly maxSeqLen: number;
  public readonly theta: number;
  private readonly cosTable: Float32Array;
  private readonly sinTable: Float32Array;

  constructor(headDim: number, maxSeqLen: number, theta = 10000) {
    this.headDim = headDim;
    this.maxSeqLen = maxSeqLen;
    this.theta = theta;
    const halfDim = headDim / 2;
    this.cosTable = new Float32Array(maxSeqLen * halfDim);
    this.sinTable = new Float32Array(maxSeqLen * halfDim);

    for (let pos = 0; pos < maxSeqLen; pos += 1) {
      for (let i = 0; i < halfDim; i += 1) {
        const freq = 1 / Math.pow(theta, (2 * i) / headDim);
        const angle = pos * freq;
        const idx = pos * halfDim + i;
        this.cosTable[idx] = Math.cos(angle);
        this.sinTable[idx] = Math.sin(angle);
      }
    }
  }

  public applyInPlace(vec: Float32Array, headOffset: number, position: number): void {
    const safePos = position % this.maxSeqLen;
    const halfDim = this.headDim / 2;
    const tableBase = safePos * halfDim;

    for (let i = 0; i < halfDim; i += 1) {
      const idx0 = headOffset + 2 * i;
      const idx1 = idx0 + 1;
      const x0 = vec[idx0];
      const x1 = vec[idx1];
      const c = this.cosTable[tableBase + i];
      const s = this.sinTable[tableBase + i];
      vec[idx0] = x0 * c - x1 * s;
      vec[idx1] = x0 * s + x1 * c;
    }
  }
}
