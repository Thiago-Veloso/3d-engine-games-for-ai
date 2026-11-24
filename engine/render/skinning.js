// Renderer skinning: the joint palette, one storage buffer of skin matrices (3 rows of vec4 per joint) shared by every
// skinned entity. Each entity owns a contiguous range (allocPalette); its instance matrix carries the range's start in
// m[0].w, so many characters of one mesh draw in one instanced call. Only changed ranges are uploaded each frame.
// Methods installed on Renderer (renderer.js); `this` is the renderer.
export const JOINT_FLOATS = 12; // affine rows per palette entry

export const skinning = {
  /**
   * Last frame's palette for motion vectors (TAA): the ranges that changed this frame or the last one get the values the
   * current buffer held, so a range that stops changing catches up one frame later. `uploaded` mirrors the GPU buffer.
   */
  uploadPrevPalette(d) {
    const n = this.paletteData.length;
    if (!this.prevPaletteBuffer || !this.paletteUploaded || this.paletteUploaded.length !== n) {
      this.prevPaletteBuffer?.destroy();
      this.prevPaletteBuffer = this.device.createBuffer({ size: n * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'previous joint palette' });
      this.paletteUploaded = this.paletteData.slice();
      this.gpu.write(this.prevPaletteBuffer, this.paletteUploaded);
      this.frameBindGroups = null; this.lastPaletteDirty = null;
      return;
    }
    const l = this.lastPaletteDirty, a = Math.min(d ? d[0] : Infinity, l ? l[0] : Infinity), b = Math.max(d ? d[1] : -Infinity, l ? l[1] : -Infinity);
    if (a < b) this.gpu.write(this.prevPaletteBuffer, this.paletteUploaded.subarray(a * JOINT_FLOATS, b * JOINT_FLOATS), a * JOINT_FLOATS * 4);
    if (d) this.paletteUploaded.set(this.paletteData.subarray(d[0] * JOINT_FLOATS, d[1] * JOINT_FLOATS), d[0] * JOINT_FLOATS);
    this.lastPaletteDirty = d ? [...d] : null;
  },
  initPalette() {
    this.paletteCapacity = 256;
    this.paletteData = new Float32Array(this.paletteCapacity * JOINT_FLOATS);
    this.paletteBuffer = this.device.createBuffer({ size: this.paletteData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'joint palette' });
    this.paletteFree = [[0, this.paletteCapacity]]; // [start, count] free ranges
    this.paletteDirty = null;
    this.paletteUsed = 0;
  },
  /** Reserves n palette entries; returns the first (entries are 12 floats in paletteData). */
  allocPalette(n) {
    n = Math.max(1, n);
    let i = this.paletteFree.findIndex(([, c]) => c >= n);
    if (i < 0) { // grow (doubles), keeping the data
      const old = this.paletteCapacity, cap = Math.max(old * 2, old + n * 2);
      const data = new Float32Array(cap * JOINT_FLOATS); data.set(this.paletteData);
      this.paletteData = data; this.paletteCapacity = cap;
      this.paletteBuffer.destroy();
      this.paletteBuffer = this.device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'joint palette' });
      const last = this.paletteFree[this.paletteFree.length - 1];
      if (last && last[0] + last[1] === old) last[1] += cap - old; else this.paletteFree.push([old, cap - old]);
      this.paletteDirty = [0, cap];
      this.frameBindGroups = null; // rebinds the new buffer
      i = this.paletteFree.findIndex(([, c]) => c >= n);
    }
    const r = this.paletteFree[i], base = r[0];
    r[0] += n; r[1] -= n; if (!r[1]) this.paletteFree.splice(i, 1);
    this.paletteUsed += n;
    return base;
  },
  freePalette(base, n) {
    if (base < 0) return;
    n = Math.max(1, n);
    this.paletteFree.push([base, n]); this.paletteFree.sort((a, b) => a[0] - b[0]);
    for (let k = this.paletteFree.length - 2; k >= 0; k--) { const a = this.paletteFree[k], b = this.paletteFree[k + 1]; if (a[0] + a[1] === b[0]) { a[1] += b[1]; this.paletteFree.splice(k + 1, 1); } }
    this.paletteUsed -= n;
  },
  /** Marks entries [base, base + n) as changed (uploaded before the frame's passes). */
  markPalette(base, n) {
    const d = this.paletteDirty;
    if (!d) this.paletteDirty = [base, base + n]; else { d[0] = Math.min(d[0], base); d[1] = Math.max(d[1], base + n); }
  },
  uploadPalette() {
    const d = this.paletteDirty;
    if (this.screen?.velocity) this.uploadPrevPalette(d);
    if (!d) return;
    this.gpu.write(this.paletteBuffer, this.paletteData.subarray(d[0] * JOINT_FLOATS, d[1] * JOINT_FLOATS), d[0] * JOINT_FLOATS * 4);
    this.paletteDirty = null;
  },
};
