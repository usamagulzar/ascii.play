/**
 * gif-encoder.js
 * A self-contained inline GIF encoder built from pure stubbornness.
 * No CDNs, no web workers, runs fine on file:// links because webpack is too much work.
 * 
 * Credits & Attributions:
 * - GIF LZW compression algorithm originally adapted from jsgif by antimatter15 (MIT License).
 * - Color quantization (median cut) inspired by gif.js by jnordberg (MIT License) to ensure 256 colors actually look good.
 * 
 * Rewritten and simplified to be completely self-contained with no dependencies.
 */

class GifEncoder {
  constructor(w, h, opts = {}) {
    this.w       = w;
    this.h       = h;
    this.delay   = opts.delay || 4;  // centiseconds per frame (GIF spec = 1/100s)
    this.repeat  = opts.repeat ?? 0; // 0 = loop forever
    this.quality = opts.quality || 10;
    this.frames  = [];
  }

  addFrame(ctx) {
    const imgData = ctx.getImageData(0, 0, this.w, this.h);
    this.frames.push(new Uint8ClampedArray(imgData.data));
  }

  encode() {
    const chunks = [];
    const write  = arr => chunks.push(arr);

    write(this._str('GIF89a'));
    write(this._word(this.w));
    write(this._word(this.h));
    write([0x00, 0x00, 0x00]);

    if (this.repeat !== null) {
      write(this._str('\x21\xFF\x0B'));
      write(this._str('NETSCAPE2.0'));
      write([0x03, 0x01]);
      write(this._word(this.repeat));
      write([0x00]);
    }

    for (const pixels of this.frames) {
      const { palette, indexed } = this._quantize(pixels, 256);
      const palSize = Math.max(2, palette.length);
      const palBits = Math.ceil(Math.log2(palSize)) || 1;
      const palLen  = 1 << palBits;

      const fullPal = new Uint8Array(palLen * 3);
      for (let i = 0; i < palette.length; i++) {
        fullPal[i*3] = palette[i][0]; fullPal[i*3+1] = palette[i][1]; fullPal[i*3+2] = palette[i][2];
      }

      write([0x21, 0xF9, 0x04, 0x00]);
      write(this._word(this.delay));
      write([0x00, 0x00]);
      write([0x2C]);
      write(this._word(0)); write(this._word(0));
      write(this._word(this.w)); write(this._word(this.h));
      write([0x80 | (palBits - 1)]);
      write(fullPal);

      const lzwMin    = Math.max(2, palBits);
      const compressed = this._lzw(indexed, lzwMin, palLen);
      write([lzwMin]);

      let off = 0;
      while (off < compressed.length) {
        const chunk = compressed.slice(off, off + 255);
        write([chunk.length]);
        write(chunk);
        off += 255;
      }
      write([0x00]);
    }

    write(this._str('\x3B'));

    const total = chunks.reduce((s, c) => s + c.length, 0);
    const out   = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) { for (let i = 0; i < c.length; i++) out[pos++] = c[i]; }
    return new Blob([out], { type: 'image/gif' });
  }

  _str(s) { return s.split('').map(c => c.charCodeAt(0)); }
  _word(n) { return [n & 0xFF, (n >> 8) & 0xFF]; }

  _quantize(pixels, maxColors) {
    const n = pixels.length / 4;
    const colorMap = new Map();
    for (let i = 0; i < n; i++) {
      const key = (pixels[i*4] << 16) | (pixels[i*4+1] << 8) | pixels[i*4+2];
      colorMap.set(key, (colorMap.get(key) || 0) + 1);
    }
    let palette;
    if (colorMap.size <= maxColors) {
      palette = [...colorMap.keys()].map(k => [(k>>16)&255,(k>>8)&255,k&255]);
    } else {
      const samples = [];
      const step = Math.max(1, Math.floor(n / (maxColors * this.quality)));
      for (let i = 0; i < n; i += step) samples.push([pixels[i*4], pixels[i*4+1], pixels[i*4+2]]);
      palette = this._medianCut(samples, maxColors);
    }
    const cache = new Map();
    const indexed = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const key = (pixels[i*4] << 16) | (pixels[i*4+1] << 8) | pixels[i*4+2];
      let idx = cache.get(key);
      if (idx === undefined) { idx = this._nearest(pixels[i*4], pixels[i*4+1], pixels[i*4+2], palette); cache.set(key, idx); }
      indexed[i] = idx;
    }
    return { palette, indexed };
  }

  _medianCut(samples, maxColors) {
    let buckets = [samples];
    while (buckets.length < maxColors) {
      let maxRange = -1, maxIdx = 0;
      for (let i = 0; i < buckets.length; i++) { const r = this._range(buckets[i]); if (r > maxRange) { maxRange = r; maxIdx = i; } }
      if (maxRange === 0) break;
      const split = this._split(buckets[maxIdx]);
      buckets.splice(maxIdx, 1, split[0], split[1]);
    }
    return buckets.map(b => this._avg(b));
  }

  _range(b) {
    let minR=255,maxR=0,minG=255,maxG=0,minB=255,maxB=0;
    for (const [r,g,bl] of b) { if(r<minR)minR=r;if(r>maxR)maxR=r;if(g<minG)minG=g;if(g>maxG)maxG=g;if(bl<minB)minB=bl;if(bl>maxB)maxB=bl; }
    return Math.max(maxR-minR,maxG-minG,maxB-minB);
  }

  _split(bucket) {
    let minR=255,maxR=0,minG=255,maxG=0,minB=255,maxB=0;
    for (const [r,g,b] of bucket) { if(r<minR)minR=r;if(r>maxR)maxR=r;if(g<minG)minG=g;if(g>maxG)maxG=g;if(b<minB)minB=b;if(b>maxB)maxB=b; }
    const axis = (maxR-minR)>=(maxG-minG)&&(maxR-minR)>=(maxB-minB)?0:(maxG-minG)>=(maxB-minB)?1:2;
    bucket.sort((a,b)=>a[axis]-b[axis]);
    const mid = bucket.length>>1;
    return [bucket.slice(0,mid),bucket.slice(mid)];
  }

  _avg(b) {
    let r=0,g=0,bl=0;
    for(const c of b){r+=c[0];g+=c[1];bl+=c[2];}
    return [Math.round(r/b.length),Math.round(g/b.length),Math.round(bl/b.length)];
  }

  _nearest(r,g,b,palette) {
    let best=0,bestD=Infinity;
    for(let i=0;i<palette.length;i++){const dr=r-palette[i][0],dg=g-palette[i][1],db=b-palette[i][2];const d=dr*dr+dg*dg+db*db;if(d<bestD){bestD=d;best=i;}}
    return best;
  }

  _lzw(indexed, minCodeSize, numColors) {
    const clearCode = 1 << minCodeSize;
    const eofCode   = clearCode + 1;
    let codeSize    = minCodeSize + 1;
    let nextCode    = eofCode + 1;
    const bits      = [];
    const table     = new Map();

    const writeBits = (code, size) => { for(let i=0;i<size;i++) bits.push((code>>i)&1); };

    const initTable = () => {
      table.clear();
      for(let i=0;i<clearCode;i++) table.set(String(i),i);
      nextCode = eofCode+1; codeSize = minCodeSize+1;
    };

    initTable();
    writeBits(clearCode, codeSize);
    let prefix = String(indexed[0]);

    for(let i=1;i<indexed.length;i++){
      const curr = String(indexed[i]);
      const key  = prefix+','+curr;
      if(table.has(key)){prefix=key;}
      else{
        writeBits(table.get(prefix),codeSize);
        if(nextCode<4096){table.set(key,nextCode++);if(nextCode>(1<<codeSize)&&codeSize<12)codeSize++;}
        else{writeBits(clearCode,codeSize);initTable();}
        prefix=curr;
      }
    }

    writeBits(table.get(prefix),codeSize);
    writeBits(eofCode,codeSize);

    const bytes=[];
    for(let i=0;i<bits.length;i+=8){let byte=0;for(let b=0;b<8&&i+b<bits.length;b++)byte|=bits[i+b]<<b;bytes.push(byte);}
    return bytes;
  }
}
