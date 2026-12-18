/** Gather the cells touching ink, including a generous filtering border. A
 * summed-area table of small tiles keeps thin (even one-alpha) lines, unlike
 * downsampling the image. The original indices stay available for small
 * views, procedurally drawn shapes and inspection of the complete mesh. */
export function paintedCells(
  alpha: { w: number; h: number; data: Uint8Array },
  size: { w: number; h: number },
  uv: Float32Array,
  grid: Uint16Array
): Uint16Array | null {
  const { w, h, data } = alpha;
  const stride = Math.ceil(w / 8) + 1,
    rows = Math.ceil(h / 8) + 1;
  const table = new Uint32Array(rows * stride);
  for (let y = 0; y < h; y++) {
    const at = y * w,
      row = ((y >> 3) + 1) * stride + 1;
    for (let x = 0; x < w; x++) if (data[at + x]) table[row + (x >> 3)] = 1;
  }
  for (let y = 1; y < rows; y++) {
    let total = 0;
    for (let i = y * stride + 1; i < (y + 1) * stride; i++) {
      total += table[i];
      table[i] = total + table[i - stride];
    }
  }
  const mx = 14 / size.w,
    my = 14 / size.h;
  const live = new Uint16Array(grid.length);
  let n = 0;
  for (let i = 0; i < grid.length; i += 6) {
    const tl = 2 * grid[i],
      br = 2 * grid[i + 5];
    const x0 = Math.max(0, Math.floor(((uv[tl] - mx) * w) / 8));
    const y0 = Math.max(0, Math.floor(((uv[tl + 1] - my) * h) / 8)) * stride;
    const x1 = Math.min(stride - 1, Math.ceil(((uv[br] + mx) * w) / 8));
    const y1 = Math.min(rows - 1, Math.ceil(((uv[br + 1] + my) * h) / 8)) * stride;
    if (table[y1 + x1] + table[y0 + x0] > table[y1 + x0] + table[y0 + x1]) {
      for (let k = i; k < i + 6; k++) live[n++] = grid[k];
    }
  }
  return n >= grid.length * 0.95 ? null : live.subarray(0, n);
}
