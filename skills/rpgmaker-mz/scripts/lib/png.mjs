// Minimal PNG reader/writer and RGBA canvas. No dependencies (node:zlib only).
// Enough for tileset sheets, character sheets and rendered maps.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { RmmzError } from "./project.mjs";

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export class Image {
  constructor(width, height, data) {
    this.width = width;
    this.height = height;
    this.data = data || new Uint8Array(width * height * 4);
  }

  /** Alpha-blend a rectangle of `src` onto this image. */
  blit(src, sx, sy, w, h, dx, dy) {
    for (let y = 0; y < h; y++) {
      const yy = dy + y;
      const syy = sy + y;
      if (yy < 0 || yy >= this.height || syy < 0 || syy >= src.height) continue;
      for (let x = 0; x < w; x++) {
        const xx = dx + x;
        const sxx = sx + x;
        if (xx < 0 || xx >= this.width || sxx < 0 || sxx >= src.width) continue;
        const s = (syy * src.width + sxx) * 4;
        const a = src.data[s + 3];
        if (a === 0) continue;
        const d = (yy * this.width + xx) * 4;
        if (a === 255 || this.data[d + 3] === 0) {
          this.data[d] = src.data[s];
          this.data[d + 1] = src.data[s + 1];
          this.data[d + 2] = src.data[s + 2];
          this.data[d + 3] = a === 255 ? 255 : Math.max(a, this.data[d + 3]);
        } else {
          const ia = 255 - a;
          this.data[d] = (src.data[s] * a + this.data[d] * ia) / 255;
          this.data[d + 1] = (src.data[s + 1] * a + this.data[d + 1] * ia) / 255;
          this.data[d + 2] = (src.data[s + 2] * a + this.data[d + 2] * ia) / 255;
          this.data[d + 3] = Math.min(255, this.data[d + 3] + (a * (255 - this.data[d + 3])) / 255);
        }
      }
    }
    return this;
  }

  /** Fill a rectangle with [r, g, b, a], blending when a < 255. */
  fill(x0, y0, w, h, [r, g, b, a = 255]) {
    for (let y = Math.max(0, y0); y < Math.min(this.height, y0 + h); y++) {
      for (let x = Math.max(0, x0); x < Math.min(this.width, x0 + w); x++) {
        const d = (y * this.width + x) * 4;
        if (a === 255) {
          this.data[d] = r;
          this.data[d + 1] = g;
          this.data[d + 2] = b;
          this.data[d + 3] = 255;
        } else {
          const ia = 255 - a;
          this.data[d] = (r * a + this.data[d] * ia) / 255;
          this.data[d + 1] = (g * a + this.data[d + 1] * ia) / 255;
          this.data[d + 2] = (b * a + this.data[d + 2] * ia) / 255;
          this.data[d + 3] = Math.min(255, this.data[d + 3] + (a * (255 - this.data[d + 3])) / 255);
        }
      }
    }
    return this;
  }

  /** 1-pixel rectangle outline. */
  outline(x, y, w, h, color) {
    this.fill(x, y, w, 1, color);
    this.fill(x, y + h - 1, w, 1, color);
    this.fill(x, y, 1, h, color);
    this.fill(x + w - 1, y, 1, h, color);
    return this;
  }

  /** Copy of a rectangle (clamped to the image). */
  crop(x0, y0, w, h) {
    x0 = Math.max(0, Math.min(this.width - 1, x0));
    y0 = Math.max(0, Math.min(this.height - 1, y0));
    w = Math.max(1, Math.min(this.width - x0, w));
    h = Math.max(1, Math.min(this.height - y0, h));
    const out = new Image(w, h);
    for (let y = 0; y < h; y++) out.data.set(this.data.subarray(((y0 + y) * this.width + x0) * 4, ((y0 + y) * this.width + x0 + w) * 4), y * w * 4);
    return out;
  }

  /** Bounding box of non-transparent pixels inside a rectangle, or null. */
  bounds(x0, y0, w, h) {
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (this.data[((y0 + y) * this.width + x0 + x) * 4 + 3] > 16) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    return maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  /** True when every pixel of the rectangle is fully transparent. */
  isEmpty(x0, y0, w, h) {
    for (let y = y0; y < y0 + h && y < this.height; y++) {
      for (let x = x0; x < x0 + w && x < this.width; x++) {
        if (this.data[(y * this.width + x) * 4 + 3] !== 0) return false;
      }
    }
    return true;
  }

  /** Nearest-neighbour integer upscale (or 1/n downscale when factor < 1). */
  scaled(factor) {
    if (factor === 1) return this;
    const w = Math.max(1, Math.round(this.width * factor));
    const h = Math.max(1, Math.round(this.height * factor));
    const out = new Image(w, h);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(this.height - 1, Math.floor(y / factor));
      for (let x = 0; x < w; x++) {
        const sx = Math.min(this.width - 1, Math.floor(x / factor));
        const s = (sy * this.width + sx) * 4;
        const d = (y * w + x) * 4;
        out.data[d] = this.data[s];
        out.data[d + 1] = this.data[s + 1];
        out.data[d + 2] = this.data[s + 2];
        out.data[d + 3] = this.data[s + 3];
      }
    }
    return out;
  }

  /**
   * Draw text with the built-in 3x5 font. Supports 0-9, A-Z and a few symbols;
   * `size` is the pixel size of one font dot.
   */
  text(str, x, y, color = [255, 255, 255, 255], size = 1, shadow = [0, 0, 0, 255]) {
    const draw = (ox, oy, col) => {
      let cx = x + ox;
      for (const ch of String(str).toUpperCase()) {
        const glyph = FONT[ch] ?? FONT["?"];
        for (let r = 0; r < 5; r++) {
          for (let c = 0; c < 3; c++) {
            if (glyph[r] & (4 >> c)) this.fill(cx + c * size, y + oy + r * size, size, size, col);
          }
        }
        cx += 4 * size;
      }
    };
    if (shadow) for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) draw(ox * size, oy * size, shadow);
    draw(0, 0, color);
    return this;
  }

  static textWidth(str, size = 1) {
    return String(str).length * 4 * size - size;
  }
}

// 3x5 bitmap font, one number per row (3 bits).
const FONT = {
  "0": [7, 5, 5, 5, 7], "1": [2, 6, 2, 2, 7], "2": [7, 1, 7, 4, 7], "3": [7, 1, 7, 1, 7], "4": [5, 5, 7, 1, 1],
  "5": [7, 4, 7, 1, 7], "6": [7, 4, 7, 5, 7], "7": [7, 1, 2, 2, 2], "8": [7, 5, 7, 5, 7], "9": [7, 5, 7, 1, 7],
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [7, 4, 4, 4, 7], D: [6, 5, 5, 5, 6], E: [7, 4, 6, 4, 7], F: [7, 4, 6, 4, 4],
  G: [7, 4, 5, 5, 7], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7], J: [1, 1, 1, 5, 7], K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7],
  M: [5, 7, 7, 5, 5], N: [6, 5, 5, 5, 5], O: [7, 5, 5, 5, 7], P: [7, 5, 7, 4, 4], Q: [7, 5, 5, 7, 1], R: [7, 5, 6, 5, 5],
  S: [7, 4, 7, 1, 7], T: [7, 2, 2, 2, 2], U: [5, 5, 5, 5, 7], V: [5, 5, 5, 5, 2], W: [5, 5, 7, 7, 5], X: [5, 5, 2, 5, 5],
  Y: [5, 5, 2, 2, 2], Z: [7, 1, 2, 4, 7],
  " ": [0, 0, 0, 0, 0], "-": [0, 0, 7, 0, 0], "_": [0, 0, 0, 0, 7], ".": [0, 0, 0, 0, 2], ",": [0, 0, 0, 2, 4], ":": [0, 2, 0, 2, 0],
  "#": [5, 7, 5, 7, 5], "/": [1, 1, 2, 4, 4], "(": [1, 2, 2, 2, 1], ")": [4, 2, 2, 2, 4], "+": [0, 2, 7, 2, 0], "=": [0, 7, 0, 7, 0],
  "!": [2, 2, 2, 0, 2], "$": [3, 6, 2, 3, 6], "?": [7, 1, 2, 0, 2], "x": [0, 5, 2, 5, 0], "*": [5, 2, 7, 2, 5],
};

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export function decodePng(buffer, name = "image") {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) throw new RmmzError(`${name} is not a PNG file.`);
  let pos = 8;
  let ihdr = null;
  let palette = null;
  let trns = null;
  const idat = [];
  while (pos + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.toString("latin1", pos + 4, pos + 8);
    const body = buffer.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") ihdr = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), depth: body[8], color: body[9], interlace: body[12] };
    else if (type === "PLTE") palette = body;
    else if (type === "tRNS") trns = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (!ihdr) throw new RmmzError(`${name}: missing PNG header.`);
  if (ihdr.interlace) throw new RmmzError(`${name} is an interlaced PNG, which is not supported here. Re-save it without interlacing.`);
  const { width, height, depth, color } = ihdr;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color];
  if (!channels) throw new RmmzError(`${name}: unsupported PNG colour type ${color}.`);
  const bpp = Math.max(1, (channels * depth) / 8);
  const stride = Math.ceil((width * channels * depth) / 8);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      const x = line[i];
      out[i] = (filter === 0 ? x : filter === 1 ? x + a : filter === 2 ? x + b : filter === 3 ? x + ((a + b) >> 1) : x + paeth(a, b, c)) & 255;
    }
    prev = out;
  }
  const img = new Image(width, height);
  const d = img.data;
  const sample = (row, index) => {
    // value of the index-th sample in a row, scaled to 0-255 (palette indices are returned raw)
    if (depth === 8) return pixels[row * stride + index];
    if (depth === 16) return pixels[row * stride + index * 2];
    const bit = index * depth;
    const byte = pixels[row * stride + (bit >> 3)];
    const v = (byte >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
    return color === 3 ? v : Math.round((v * 255) / ((1 << depth) - 1));
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (color === 6) {
        d[o] = sample(y, x * 4); d[o + 1] = sample(y, x * 4 + 1); d[o + 2] = sample(y, x * 4 + 2); d[o + 3] = sample(y, x * 4 + 3);
      } else if (color === 2) {
        d[o] = sample(y, x * 3); d[o + 1] = sample(y, x * 3 + 1); d[o + 2] = sample(y, x * 3 + 2); d[o + 3] = 255;
        if (trns && depth === 8 && d[o] === trns[1] && d[o + 1] === trns[3] && d[o + 2] === trns[5]) d[o + 3] = 0;
      } else if (color === 3) {
        const i = sample(y, x);
        d[o] = palette[i * 3]; d[o + 1] = palette[i * 3 + 1]; d[o + 2] = palette[i * 3 + 2];
        d[o + 3] = trns && i < trns.length ? trns[i] : 255;
      } else if (color === 0) {
        const v = sample(y, x);
        d[o] = d[o + 1] = d[o + 2] = v;
        d[o + 3] = trns && depth === 8 && v === trns[1] ? 0 : 255;
      } else {
        const v = sample(y, x * 2);
        d[o] = d[o + 1] = d[o + 2] = v;
        d[o + 3] = sample(y, x * 2 + 1);
      }
    }
  }
  return img;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "latin1");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

export function encodePng(img) {
  const stride = img.width * 4;
  const raw = Buffer.alloc((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(img.data.buffer, img.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width, 0);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 6 })), chunk("IEND", Buffer.alloc(0))]);
}

export function readPng(file) {
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch (e) {
    throw new RmmzError(`Cannot read ${file}: ${e.message}`);
  }
  return decodePng(buf, file);
}

export function writePng(file, img) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, encodePng(img));
  return file;
}

/** Width and height of a PNG without decoding it. */
export function pngSize(file) {
  const fd = fs.openSync(file, "r");
  try {
    const head = Buffer.alloc(24);
    fs.readSync(fd, head, 0, 24, 0);
    if (!head.subarray(0, 8).equals(SIGNATURE)) return null;
    return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
  } finally {
    fs.closeSync(fd);
  }
}
