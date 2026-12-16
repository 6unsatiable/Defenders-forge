'use strict';
/**
 * LZO1X block decompressor (tuned: no closures in the loop, short copies done byte by byte because
 * Buffer.copy has a fixed cost that dominates for the 3 to 16 byte runs LZO mostly produces).
 * @param {Buffer} src compressed block
 * @param {Buffer} dst output buffer, large enough for the whole block
 * @returns {number} bytes written to dst
 */
module.exports = function lzo1x(src, dst) {
  let ip = 0, op = 0, t, m, state = 0, len, dist, n, i;
  if (src[ip] > 17) {
    t = src[ip++] - 17;
    for (i = 0; i < t; i++) dst[op++] = src[ip++];
    state = t < 4 ? t : 4;
  }
  for (;;) {
    t = src[ip++];
    if (t < 16) {
      if (state === 0) {
        len = t;
        if (len === 0) { len = 15; while (src[ip] === 0) { len += 255; ip++; } len += src[ip++]; }
        n = len + 3;
        if (n > 32) { src.copy(dst, op, ip, ip + n); ip += n; op += n; } else for (i = 0; i < n; i++) dst[op++] = src[ip++];
        state = 4;
        continue;
      }
      const h = src[ip++];
      if (state === 4) { dist = (h << 2) + (t >> 2) + 2049; len = 3; } else { dist = (h << 2) + (t >> 2) + 1; len = 2; }
      state = t & 3;
    } else if (t >= 64) {
      dist = (src[ip++] << 3) + ((t >> 2) & 7) + 1; len = (t >> 5) + 1; state = t & 3;
    } else if (t >= 32) {
      len = t & 31;
      if (!len) { len = 31; while (src[ip] === 0) { len += 255; ip++; } len += src[ip++]; }
      len += 2;
      const v = src[ip] | (src[ip + 1] << 8); ip += 2; dist = (v >> 2) + 1; state = v & 3;
    } else {
      len = t & 7;
      if (!len) { len = 7; while (src[ip] === 0) { len += 255; ip++; } len += src[ip++]; }
      len += 2;
      const v = src[ip] | (src[ip + 1] << 8); ip += 2; dist = ((t & 8) << 11) + (v >> 2); state = v & 3;
      if (dist === 0) break;
      dist += 16384;
    }
    m = op - dist;
    if (m < 0) throw new Error('lzo underrun');
    if (dist >= len && len > 32) { dst.copy(dst, op, m, m + len); op += len; } else for (i = 0; i < len; i++) dst[op++] = dst[m++];
    if (state) for (i = 0; i < state; i++) dst[op++] = src[ip++];
  }
  return op;
};
