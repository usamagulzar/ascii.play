/**
 * gif-encoder.js
 * Small, dependency-free animated GIF encoder.
 *
 * Credits:
 *  - LZW variable-width coding follows the classic jsgif (antimatter15, MIT) approach.
 *  - Median-cut palette idea inspired by gif.js (jnordberg, MIT).
 *
 * Design notes
 *  - Frames are stored as palette indices (1 byte per pixel), not RGBA,
 *    so memory use is a quarter of a raw capture.
 *  - Colours are quantised through a 15-bit histogram, so palette building
 *    cost depends on the number of distinct colours, not the frame size.
 */
class GifEncoder {
  constructor(width, height, opts = {}) {
    this.w = width;
    this.h = height;
    this.delay = Math.max(2, opts.delay || 4); // centiseconds per frame
    this.repeat = opts.repeat ?? 0;            // 0 = loop forever
    this.frames = [];                          // { indices, palette }
  }

  get frameCount() { return this.frames.length; }

  /** Capture a frame from a canvas 2D context of exactly width x height. */
  addFrame(ctx) {
    const { data } = ctx.getImageData(0, 0, this.w, this.h);
    this.frames.push(this._quantize(data));
  }

  // ---- colour quantisation -------------------------------------------------

  _quantize(rgba) {
    const n = this.w * this.h;
    const hist = new Map(); // 15-bit colour -> count
    const keys = new Uint16Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const k = ((rgba[p] >> 3) << 10) | ((rgba[p + 1] >> 3) << 5) | (rgba[p + 2] >> 3);
      keys[i] = k;
      hist.set(k, (hist.get(k) || 0) + 1);
    }

    const entries = [];
    for (const [k, c] of hist) entries.push({ k, c, r: (k >> 10) & 31, g: (k >> 5) & 31, b: k & 31 });

    const palette = this._medianCut(entries, 256); // array of [r,g,b] (0-255)

    // map every histogram colour to its nearest palette entry
    const lut = new Map();
    if (entries.length <= 256) {
      palette.forEach((_, i) => lut.set(entries[i].k, i));
    } else {
      for (const e of entries) lut.set(e.k, this._nearest(e.r, e.g, e.b, palette));
    }

    const indices = new Uint8Array(n);
    for (let i = 0; i < n; i++) indices[i] = lut.get(keys[i]);
    return { indices, palette };
  }

  _medianCut(entries, maxColors) {
    if (entries.length <= maxColors) {
      return entries.map(e => [expand(e.r), expand(e.g), expand(e.b)]);
    }
    let boxes = [entries];
    while (boxes.length < maxColors) {
      // pick the box with the largest weighted range that can still be split
      let bi = -1, best = 0, axis = 0;
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (b.length < 2) continue;
        let r0 = 31, r1 = 0, g0 = 31, g1 = 0, b0 = 31, b1 = 0;
        for (const e of b) {
          if (e.r < r0) r0 = e.r; if (e.r > r1) r1 = e.r;
          if (e.g < g0) g0 = e.g; if (e.g > g1) g1 = e.g;
          if (e.b < b0) b0 = e.b; if (e.b > b1) b1 = e.b;
        }
        const rr = r1 - r0, gr = g1 - g0, br = b1 - b0;
        const range = Math.max(rr, gr, br);
        if (range > best) { best = range; bi = i; axis = rr >= gr && rr >= br ? 0 : gr >= br ? 1 : 2; }
      }
      if (bi < 0) break;
      const box = boxes[bi];
      const key = axis === 0 ? 'r' : axis === 1 ? 'g' : 'b';
      box.sort((a, b) => a[key] - b[key]);
      let total = 0;
      for (const e of box) total += e.c;
      let acc = 0, cut = 1;
      for (let i = 0; i < box.length - 1; i++) { acc += box[i].c; cut = i + 1; if (acc >= total / 2) break; }
      boxes.splice(bi, 1, box.slice(0, cut), box.slice(cut));
    }
    return boxes.map(b => {
      let r = 0, g = 0, bl = 0, c = 0;
      for (const e of b) { r += e.r * e.c; g += e.g * e.c; bl += e.b * e.c; c += e.c; }
      return [expand(r / c), expand(g / c), expand(bl / c)];
    });
  }

  _nearest(r, g, b, palette) {
    r = expand(r); g = expand(g); b = expand(b);
    let best = 0, bestD = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const p = palette[i];
      const dr = r - p[0], dg = g - p[1], db = b - p[2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  // ---- LZW -----------------------------------------------------------------

  _lzw(indices, minCodeSize) {
    const clear = 1 << minCodeSize;
    const eof = clear + 1;
    const out = [];
    let cur = 0, curBits = 0;

    const emit = (code, size) => {
      cur |= code << curBits;
      curBits += size;
      while (curBits >= 8) { out.push(cur & 255); cur >>>= 8; curBits -= 8; }
    };

    // dictionary: (prefixCode << 8 | byte) -> code
    let dict = new Map();
    let codeSize = minCodeSize + 1;
    let next = eof + 1;

    emit(clear, codeSize);
    let prefix = indices[0];

    for (let i = 1; i < indices.length; i++) {
      const c = indices[i];
      const key = (prefix << 8) | c;
      const found = dict.get(key);
      if (found !== undefined) { prefix = found; continue; }

      emit(prefix, codeSize);
      if (next < 4096) {
        dict.set(key, next++);
        // the code width grows once the table needs one more bit
        if (next - 1 === (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clear, codeSize);
        dict = new Map();
        codeSize = minCodeSize + 1;
        next = eof + 1;
      }
      prefix = c;
    }

    emit(prefix, codeSize);
    emit(eof, codeSize);
    if (curBits > 0) out.push(cur & 255);
    return out;
  }

  // ---- file assembly -------------------------------------------------------

  /** Builds the file. Yields to the UI between frames; onProgress(done, total). */
  async encode(onProgress) {
    if (!this.frames.length) throw new Error('No frames captured');
    const parts = [];
    const bytes = a => parts.push(Uint8Array.from(a));
    const word = n => [n & 255, (n >> 8) & 255];
    const str = s => Array.from(s, c => c.charCodeAt(0));

    bytes(str('GIF89a'));
    bytes([...word(this.w), ...word(this.h), 0x00, 0x00, 0x00]);
    if (this.repeat !== null) {
      bytes([0x21, 0xFF, 0x0B, ...str('NETSCAPE2.0'), 0x03, 0x01, ...word(this.repeat), 0x00]);
    }

    let done = 0;
    for (const { indices, palette } of this.frames) {
      const bits = Math.max(1, Math.ceil(Math.log2(Math.max(2, palette.length))));
      const size = 1 << bits;
      const table = new Uint8Array(size * 3);
      palette.forEach((c, i) => { table[i * 3] = c[0]; table[i * 3 + 1] = c[1]; table[i * 3 + 2] = c[2]; });

      bytes([0x21, 0xF9, 0x04, 0x00, ...word(this.delay), 0x00, 0x00]);
      bytes([0x2C, 0, 0, 0, 0, ...word(this.w), ...word(this.h), 0x80 | (bits - 1)]);
      parts.push(table);

      const minCode = Math.max(2, bits);
      const data = this._lzw(indices, minCode);
      bytes([minCode]);
      for (let off = 0; off < data.length; off += 255) {
        const chunk = data.slice(off, off + 255);
        bytes([chunk.length]);
        bytes(chunk);
      }
      bytes([0x00]);
      done++;
      if (onProgress) onProgress(done, this.frames.length);
      await new Promise(r => setTimeout(r, 0));
    }
    bytes([0x3B]);
    return new Blob(parts, { type: 'image/gif' });
  }
}

function expand(v) { return Math.round((v * 255) / 31); }
