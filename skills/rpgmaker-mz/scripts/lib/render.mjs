// Tile rendering without the engine: draws tiles, autotiles, shadows, events and
// whole maps into PNG images, and builds labelled catalog sheets of a tileset so
// an agent can look at the art and learn which id is what.
//
// The autotile assembly follows Tilemap._addAutotile / _addNormalTile in
// rmmz_core.js; the quarter-tile tables are derived from neighbour semantics and
// checked against the engine's own tables in the test suite.

import fs from "node:fs";
import { Image, readPng } from "./png.mjs";
import { RmmzError } from "./project.mjs";
import { applyLight, applyGlow } from "./light.mjs";
import { TILE, autotileKind, autotileShape, autotileType, makeAutotileId, floorShape, wallShape, waterfallShape, getTile, passableMask } from "./maps.mjs";

// ---- autotile quarter tables ----------------------------------------------

const pick = (edge, first) => (edge ? (first ? 0 : 3) : first ? 2 : 1);

function floorQuarters(n) {
  const q = (x, y) => {
    const edgeH = x === 0 ? n.l : n.r;
    const edgeV = y === 0 ? n.t : n.b;
    const corner = x === 0 ? (y === 0 ? n.tl : n.bl) : y === 0 ? n.tr : n.br;
    if (!edgeH && !edgeV) return corner ? [2 + x, y] : [x === 0 ? 2 : 1, y === 0 ? 4 : 3];
    return [pick(edgeH, x === 0), edgeV ? (y === 0 ? 2 : 5) : y === 0 ? 4 : 3];
  };
  return [q(0, 0), q(1, 0), q(0, 1), q(1, 1)];
}
function wallQuarters(n) {
  const q = (x, y) => [pick(x === 0 ? n.l : n.r, x === 0), pick(y === 0 ? n.t : n.b, y === 0)];
  return [q(0, 0), q(1, 0), q(0, 1), q(1, 1)];
}
function waterfallQuarters(n) {
  const q = (x, y) => [pick(x === 0 ? n.l : n.r, x === 0), y];
  return [q(0, 0), q(1, 0), q(0, 1), q(1, 1)];
}

function buildTables() {
  const floor = [];
  for (let bits = 0; bits < 256; bits++) {
    const n = { l: !!(bits & 1), t: !!(bits & 2), r: !!(bits & 4), b: !!(bits & 8) };
    n.tl = !n.l && !n.t && !!(bits & 16);
    n.tr = !n.r && !n.t && !!(bits & 32);
    n.br = !n.r && !n.b && !!(bits & 64);
    n.bl = !n.l && !n.b && !!(bits & 128);
    floor[floorShape(n)] = floorQuarters(n);
  }
  // Shape 47 is never produced by neighbours; the engine draws the sheet's thumbnail for it.
  floor[47] = [[0, 0], [1, 0], [0, 1], [1, 1]];
  const wall = [];
  for (let bits = 0; bits < 16; bits++) {
    const n = { l: !!(bits & 1), t: !!(bits & 2), r: !!(bits & 4), b: !!(bits & 8) };
    wall[wallShape(n)] = wallQuarters(n);
  }
  const waterfall = [];
  for (let bits = 0; bits < 4; bits++) {
    const n = { l: !!(bits & 1), r: !!(bits & 2) };
    waterfall[waterfallShape(n)] = waterfallQuarters(n);
  }
  return { floor, wall, waterfall };
}
export const AUTOTILE_TABLES = buildTables();

// ---- tileset images --------------------------------------------------------

export const SHEET_NAMES = ["A1", "A2", "A3", "A4", "A5", "B", "C", "D", "E"];

export class TilesetArt {
  constructor(project, tileset) {
    if (!tileset) throw new RmmzError("Tileset does not exist.");
    this.project = project;
    this.tileset = tileset;
    this.size = project.system.tileSize || 48;
    this._images = new Array(9).fill(undefined);
    this.missing = [];
  }
  image(slot) {
    if (this._images[slot] !== undefined) return this._images[slot];
    const name = this.tileset.tilesetNames[slot];
    let img = null;
    if (name) {
      const file = this.project.path("img", "tilesets", name + ".png");
      if (fs.existsSync(file)) img = readPng(file);
      else this.missing.push(`img/tilesets/${name}.png`);
    }
    this._images[slot] = img;
    return img;
  }
  flag(tileId) {
    return this.tileset.flags[tileId] | 0;
  }

  /** Draw one tile id at (dx, dy). Unknown or unavailable tiles are skipped. */
  draw(dst, tileId, dx, dy) {
    if (!tileId) return;
    const w = this.size;
    if (tileId >= TILE.A1) return this._autotile(dst, tileId, dx, dy);
    const slot = tileId >= TILE.A5 ? 4 : 5 + Math.floor(tileId / 256);
    const img = this.image(slot);
    if (!img) return;
    const sx = ((Math.floor(tileId / 128) % 2) * 8 + (tileId % 8)) * w;
    const sy = (Math.floor((tileId % 256) / 8) % 16) * w;
    dst.blit(img, sx, sy, w, w, dx, dy);
  }

  /** A counter or table (an A2 kind flagged counter) hangs half a tile over the cell below it. */
  isTable(tileId) {
    return tileId >= TILE.A2 && tileId < TILE.A3 && !!(this.flag(tileId) & 0x80);
  }

  /** The front edge of the table in the cell above, drawn on the top half of this cell (Tilemap._addTableEdge). */
  tableEdge(dst, tileId, dx, dy) {
    const kind = autotileKind(tileId), shape = autotileShape(tileId);
    const bx = (kind % 8) * 2, by = (Math.floor(kind / 8) - 2) * 3;
    const img = this.image(1), quarters = AUTOTILE_TABLES.floor[shape];
    if (!img || !quarters) return;
    const h = this.size / 2;
    for (let i = 0; i < 2; i++) {
      const [qsx, qsy] = quarters[2 + i];
      dst.blit(img, (bx * 2 + qsx) * h, (by * 2 + qsy) * h + h / 2, h, h / 2, dx + i * h, dy);
    }
  }

  _autotile(dst, tileId, dx, dy) {
    const kind = autotileKind(tileId);
    const shape = autotileShape(tileId);
    const tx = kind % 8;
    const ty = Math.floor(kind / 8);
    let slot = 0;
    let bx = 0;
    let by = 0;
    let table = AUTOTILE_TABLES.floor;
    let isTable = false;
    if (kind < 16) {
      if (kind === 0) [bx, by] = [0, 0];
      else if (kind === 1) [bx, by] = [0, 3];
      else if (kind === 2) [bx, by] = [6, 0];
      else if (kind === 3) [bx, by] = [6, 3];
      else {
        bx = Math.floor(tx / 4) * 8;
        by = ty * 6 + (Math.floor(tx / 2) % 2) * 3;
        if (kind % 2 === 1) {
          bx += 6;
          table = AUTOTILE_TABLES.waterfall;
        }
      }
    } else if (kind < 48) {
      slot = 1;
      bx = tx * 2;
      by = (ty - 2) * 3;
      isTable = !!(this.flag(tileId) & 0x80);
    } else if (kind < 80) {
      slot = 2;
      bx = tx * 2;
      by = (ty - 6) * 2;
      table = AUTOTILE_TABLES.wall;
    } else {
      slot = 3;
      bx = tx * 2;
      by = Math.floor((ty - 10) * 2.5 + (ty % 2 === 1 ? 0.5 : 0));
      if (ty % 2 === 1) table = AUTOTILE_TABLES.wall;
    }
    const img = this.image(slot);
    const quarters = table[shape];
    if (!img || !quarters) return;
    const h = this.size / 2;
    for (let i = 0; i < 4; i++) {
      const [qsx, qsy] = quarters[i];
      const sx = (bx * 2 + qsx) * h;
      const sy = (by * 2 + qsy) * h;
      const ox = dx + (i % 2) * h;
      const oy = dy + Math.floor(i / 2) * h;
      if (isTable && (qsy === 1 || qsy === 5)) {
        const qsx2 = qsy === 1 ? (4 - qsx) % 4 : qsx;
        dst.blit(img, (bx * 2 + qsx2) * h, (by * 2 + 3) * h, h, h, ox, oy);
        dst.blit(img, sx, sy, h, h / 2, ox, oy + h / 2);
      } else {
        dst.blit(img, sx, sy, h, h, ox, oy);
      }
    }
  }
}

// ---- catalog sheets --------------------------------------------------------

const BG = [58, 60, 78, 255];
const LINE = [92, 96, 120, 255];
const PASS_COLORS = { pass: [150, 255, 160, 255], block: [255, 130, 120, 255], star: [255, 230, 110, 255], partial: [255, 180, 90, 255] };

export function flagKind(flag) {
  if (flag & 0x10) return "star";
  const p = flag & 0x0f;
  return p === 0 ? "pass" : p === 0x0f ? "block" : "partial";
}

/**
 * Labelled pictures of every sheet of a tileset: [{ sheet, file name hint, image, tiles: [...] }].
 * Label colour tells the passability flag: green walkable, red blocked, yellow
 * "star" (drawn above characters), orange partly blocked.
 */
export function catalogSheets(project, tilesetId) {
  const tileset = project.table("tileset")[tilesetId];
  if (!tileset) throw new RmmzError(`Tileset #${tilesetId} does not exist.`);
  const art = new TilesetArt(project, tileset);
  const size = art.size;
  const sheets = [];
  const LABEL = 12;

  // B..E and A5: plain grids that mirror the source image layout
  const plain = (slot, base, cols, rows, idAt) => {
    const src = art.image(slot);
    if (!src) return;
    const cw = size + 1;
    const ch = size + LABEL + 1;
    const img = new Image(cols * cw + 1, rows * ch + 1);
    img.fill(0, 0, img.width, img.height, BG);
    const tiles = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const id = idAt(col, row);
        const x = col * cw + 1;
        const y = row * ch + 1;
        const sx = ((Math.floor(id / 128) % 2) * 8 + (id % 8)) * size;
        const sy = (Math.floor((id % 256) / 8) % 16) * size;
        if (src.isEmpty(sx, sy, size, size)) continue;
        art.draw(img, id, x, y);
        const kind = flagKind(art.flag(id));
        img.text(String(id), x + 1, y + size + 3, PASS_COLORS[kind], 1, null);
        tiles.push({ id, sheet: SHEET_NAMES[slot], col, row, flag: kind });
      }
    }
    for (let c = 0; c <= cols; c++) img.fill(c * cw, 0, 1, img.height, LINE);
    for (let r = 0; r <= rows; r++) img.fill(0, r * ch, img.width, 1, LINE);
    sheets.push({ sheet: SHEET_NAMES[slot], source: tileset.tilesetNames[slot], image: img, tiles, layout: `${cols} columns x ${rows} rows, laid out like the source image` });
    void base;
  };
  plain(4, TILE.A5, 8, 16, (col, row) => TILE.A5 + row * 8 + col);
  for (let s = 5; s <= 8; s++) {
    const base = (s - 5) * 256;
    plain(s, base, 16, 16, (col, row) => base + (col < 8 ? row * 8 + col : 128 + row * 8 + (col - 8)));
  }

  // Autotiles: one sample patch per kind, drawn with real borders
  const auto = (slot, firstKind, count) => {
    const src = art.image(slot);
    if (!src) return;
    const cols = 8;
    const rows = Math.ceil(count / cols);
    const patch = 3;
    const cw = patch * size + 8;
    const ch = patch * size + LABEL + 8;
    const img = new Image(cols * cw + 1, rows * ch + 1);
    img.fill(0, 0, img.width, img.height, BG);
    const tiles = [];
    for (let k = 0; k < count; k++) {
      const kind = firstKind + k;
      const type = autotileType(kind);
      const x0 = (k % cols) * cw + 4;
      const y0 = Math.floor(k / cols) * ch + 4;
      const probe = new Image(size, size);
      art.draw(probe, makeAutotileId(kind, 0), 0, 0);
      if (probe.isEmpty(0, 0, size, size)) continue;
      for (let py = 0; py < patch; py++) {
        for (let px = 0; px < patch; px++) {
          const n = { l: px === 0, r: px === patch - 1, t: py === 0, b: py === patch - 1, tl: false, tr: false, br: false, bl: false };
          const shape = type === "floor" ? floorShape(n) : type === "wall" ? wallShape(n) : waterfallShape(n);
          art.draw(img, makeAutotileId(kind, shape), x0 + px * size, y0 + py * size);
        }
      }
      const id = makeAutotileId(kind, 0);
      const fk = flagKind(art.flag(id));
      img.text(`${id} ${type === "floor" ? "" : type.toUpperCase()}`, x0, y0 + patch * size + 3, PASS_COLORS[fk], 1, null);
      tiles.push({ id, sheet: SHEET_NAMES[slot], kind, type, flag: fk });
    }
    for (let c = 0; c <= cols; c++) img.fill(c * cw, 0, 1, img.height, LINE);
    for (let r = 0; r <= rows; r++) img.fill(0, r * ch, img.width, 1, LINE);
    sheets.push({ sheet: SHEET_NAMES[slot], source: tileset.tilesetNames[slot], image: img, tiles, layout: "one 3x3 sample island per autotile kind; the number is the id to paint with" });
  };
  auto(0, 0, 16);
  auto(1, 16, 32);
  auto(2, 48, 32);
  auto(3, 80, 48);
  const order = ["A1", "A2", "A3", "A4", "A5", "B", "C", "D", "E"];
  sheets.sort((a, b) => order.indexOf(a.sheet) - order.indexOf(b.sheet));
  return { tileset, sheets, missing: art.missing, tileSize: size };
}

/**
 * Ground kinds laid next to each other, with their real borders: what two floors
 * look like where they meet. kinds: autotile ids (any shape).
 */
export function previewFloors(project, tilesetId, kinds, { scale = 2 } = {}) {
  const tileset = project.table("tileset")[tilesetId];
  if (!tileset) throw new RmmzError(`Tileset #${tilesetId} does not exist.`);
  const art = new TilesetArt(project, tileset);
  const size = art.size;
  const w = kinds.length * 3;
  const h = 4;
  const cell = (x, y) => (y === 0 ? -1 : kinds[Math.floor(x / 3)]);
  const img = new Image(w * size, h * size);
  img.fill(0, 0, img.width, img.height, BG);
  for (let y = 1; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const id = cell(x, y);
      const kind = autotileKind(id);
      const same = (dx, dy) => {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= w || ny >= h) return true; // the picture's edge continues the ground
        if (ny < 1) return false;
        return autotileKind(cell(nx, ny)) === kind;
      };
      const n = { l: !same(-1, 0), t: !same(0, -1), r: !same(1, 0), b: !same(0, 1) };
      n.tl = !n.l && !n.t && !same(-1, -1);
      n.tr = !n.r && !n.t && !same(1, -1);
      n.br = !n.r && !n.b && !same(1, 1);
      n.bl = !n.l && !n.b && !same(-1, 1);
      const type = autotileType(kind);
      const shape = type === "floor" ? floorShape(n) : type === "wall" ? wallShape(n) : waterfallShape(n);
      art.draw(img, makeAutotileId(kind, shape), x * size, y * size);
    }
  }
  const out = img.scaled(scale);
  kinds.forEach((id, i) => out.text(String(makeAutotileId(autotileKind(id), 0)), i * 3 * size * scale + 4, 4, [255, 255, 160, 255], 2));
  return { image: out, missing: art.missing };
}

/** Which tile ids the maps that use a tileset actually contain, most used first. */
export function usedTiles(project, tilesetId) {
  const use = new Map();
  for (const mapId of project.mapIds()) {
    let map;
    try {
      map = project.map(mapId);
    } catch {
      continue;
    }
    if (map.tilesetId !== tilesetId) continue;
    const n = map.width * map.height;
    for (let z = 0; z < 4; z++) {
      for (let i = 0; i < n; i++) {
        let id = map.data[z * n + i];
        if (!id) continue;
        if (id >= TILE.A1) id = makeAutotileId(autotileKind(id), 0);
        if (!use.has(id)) use.set(id, { id, count: 0, layers: new Set(), maps: new Set(), at: null });
        const u = use.get(id);
        u.count++;
        u.layers.add(z + 1);
        u.maps.add(mapId);
        if (!u.at) u.at = { mapId, x: i % map.width, y: Math.floor(i / map.width) };
      }
    }
  }
  return [...use.values()].map(u => ({ ...u, layers: [...u.layers], maps: [...u.maps] })).sort((a, b) => b.count - a.count);
}

/**
 * "Palette test": draw blocks of consecutive sheet tiles at 2x so it is obvious
 * which tiles form one object. specs: [{ id, w, h }].
 */
export function previewTiles(project, tilesetId, specs, { scale = 2 } = {}) {
  const tileset = project.table("tileset")[tilesetId];
  if (!tileset) throw new RmmzError(`Tileset #${tilesetId} does not exist.`);
  const art = new TilesetArt(project, tileset);
  const size = art.size;
  const gap = 10;
  const label = 14;
  const blocks = specs.map(s => ({ ...s, pw: s.w * size * scale, ph: s.h * size * scale }));
  const rowWidth = 1200;
  let x = gap;
  let y = gap;
  let rowH = 0;
  for (const b of blocks) {
    if (x + b.pw + gap > rowWidth && x > gap) {
      x = gap;
      y += rowH + label + gap;
      rowH = 0;
    }
    b.x = x;
    b.y = y;
    x += b.pw + gap;
    rowH = Math.max(rowH, b.ph);
  }
  const width = Math.max(...blocks.map(b => b.x + b.pw + gap));
  const img = new Image(width, y + rowH + label + gap);
  img.fill(0, 0, img.width, img.height, BG);
  for (const b of blocks) {
    const tile = new Image(b.w * size, b.h * size);
    for (let dy = 0; dy < b.h; dy++) {
      for (let dx = 0; dx < b.w; dx++) {
        const id = b.id >= TILE.A1 ? b.id : b.id + dx + dy * 8;
        art.draw(tile, id, dx * size, dy * size);
      }
    }
    img.blit(tile.scaled(scale), 0, 0, b.pw, b.ph, b.x, b.y);
    for (let dy = 0; dy < b.h; dy++) {
      for (let dx = 0; dx < b.w; dx++) {
        if (b.id >= TILE.A1) continue;
        const id = b.id + dx + dy * 8;
        const blank = tile.isEmpty(dx * size, dy * size, size, size);
        img.text(blank ? `${id} EMPTY` : String(id), b.x + dx * size * scale + 2, b.y + dy * size * scale + 2, blank ? [255, 150, 150, 255] : [255, 255, 160, 255], 1);
      }
    }
    for (let dx = 1; dx < b.w; dx++) img.fill(b.x + dx * size * scale, b.y, 1, b.ph, [255, 255, 255, 50]);
    for (let dy = 1; dy < b.h; dy++) img.fill(b.x, b.y + dy * size * scale, b.pw, 1, [255, 255, 255, 50]);
    img.outline(b.x - 1, b.y - 1, b.pw + 2, b.ph + 2, LINE);
    img.text(`${b.id} ${b.w}x${b.h}`, b.x, b.y + b.ph + 4, [255, 255, 255, 255], 2, null);
  }
  return { image: img, missing: art.missing };
}

// ---- character sheets ------------------------------------------------------

/** Frame geometry of a character sheet, by the engine's file-name rules. */
export function characterGeometry(name, img) {
  // The engine reads the leading run of ! and $: "$" = one big character per file,
  // "!" = object (not shifted up 6 px, ignores bush).
  const sign = (/^[!$]+/.exec(name.split("/").pop()) || [""])[0];
  const big = sign.includes("$");
  const cols = big ? 3 : 12;
  const rows = big ? 4 : 8;
  return { big, frameW: Math.floor(img.width / cols), frameH: Math.floor(img.height / rows), characters: big ? 1 : 8, object: sign.includes("!") };
}

/**
 * Contact sheet of a character file: every direction row and pattern, labelled
 * with the characterIndex / direction / pattern values an event page needs.
 */
export function characterSheet(project, name) {
  const file = project.path("img", "characters", name + ".png");
  if (!fs.existsSync(file)) throw new RmmzError(`img/characters/${name}.png does not exist.`);
  const src = readPng(file);
  const g = characterGeometry(name, src);
  const pad = 14;
  const img = new Image(src.width + 40, src.height + pad * (g.big ? 1 : 2) + 8);
  img.fill(0, 0, img.width, img.height, BG);
  img.blit(src, 0, 0, src.width, src.height, 36, pad);
  const dirs = [2, 4, 6, 8];
  const blocks = g.big ? [[0, 0]] : [[0, 0], [1, 0], [2, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1]];
  blocks.forEach(([bx, by], index) => {
    const x = 36 + bx * g.frameW * 3;
    const y = pad + by * g.frameH * 4;
    // Faint tile grid inside each frame, anchored like the engine anchors the sprite:
    // the frame's bottom centre is the middle of the event's tile.
    const ts = project.system.tileSize || 48;
    for (let f = 0; f < 12; f++) {
      const fx = x + (f % 3) * g.frameW;
      const fy = y + Math.floor(f / 3) * g.frameH;
      const cx = fx + Math.floor(g.frameW / 2);
      for (let vx = cx - ts / 2; vx > fx; vx -= ts) img.fill(Math.round(vx), fy, 1, g.frameH, [255, 255, 255, 40]);
      for (let vx = cx + ts / 2; vx < fx + g.frameW; vx += ts) img.fill(Math.round(vx), fy, 1, g.frameH, [255, 255, 255, 40]);
      for (let hy = fy + g.frameH - ts; hy > fy; hy -= ts) img.fill(fx, hy, g.frameW, 1, [255, 255, 255, 40]);
      img.outline(cx - ts / 2, fy + g.frameH - ts, ts, ts, [120, 255, 120, 110]);
      img.outline(fx, fy, g.frameW, g.frameH, [92, 96, 120, 160]);
    }
    img.outline(x, y, g.frameW * 3, g.frameH * 4, LINE);
    img.text(`INDEX ${index}`, x + 2, y + 2, [255, 255, 255, 255], 1);
    if (bx === 0) dirs.forEach((d, r) => img.text(`DIR ${d}`, 2, y + r * g.frameH + Math.floor(g.frameH / 2), [200, 220, 255, 255], 1));
  });
  for (let p = 0; p < 3; p++) img.text(`PAT ${p}`, 36 + p * g.frameW + 2, 3, [200, 220, 255, 255], 1);
  return { image: img, geometry: g, width: src.width, height: src.height };
}

/**
 * Facts about a character sheet that are hard to judge by eye: for every
 * direction row of every character, where the drawn pixels sit relative to the
 * event's tile, and whether the three patterns are an animation or three
 * different pictures.
 */
export function characterInfo(project, name) {
  const file = project.path("img", "characters", name + ".png");
  if (!fs.existsSync(file)) throw new RmmzError(`img/characters/${name}.png does not exist.`);
  const src = readPng(file);
  const g = characterGeometry(name, src);
  const ts = project.system.tileSize || 48;
  const rows = [];
  const blocks = g.big ? [[0, 0]] : [[0, 0], [1, 0], [2, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1]];
  blocks.forEach(([bx, by], index) => {
    [2, 4, 6, 8].forEach((direction, r) => {
      const frames = [0, 1, 2].map(p => ({ x: (bx * 3 + p) * g.frameW, y: (by * 4 + r) * g.frameH }));
      const boxes = frames.map(f => src.bounds(f.x, f.y, g.frameW, g.frameH));
      if (boxes.every(b => !b)) return;
      // difference between pattern 0 and the others, as a share of the drawn area
      const diff = other => {
        let changed = 0;
        let drawn = 0;
        for (let y = 0; y < g.frameH; y++) {
          for (let x = 0; x < g.frameW; x++) {
            const a = ((frames[0].y + y) * src.width + frames[0].x + x) * 4;
            const b = ((frames[other].y + y) * src.width + frames[other].x + x) * 4;
            const va = src.data[a + 3] > 16;
            const vb = src.data[b + 3] > 16;
            if (!va && !vb) continue;
            drawn++;
            if (va !== vb || Math.abs(src.data[a] - src.data[b]) + Math.abs(src.data[a + 1] - src.data[b + 1]) + Math.abs(src.data[a + 2] - src.data[b + 2]) > 48) changed++;
          }
        }
        return drawn ? changed / drawn : 0;
      };
      const d = Math.max(diff(1), diff(2));
      const kind = boxes.filter(Boolean).length < 3 ? "partly empty" : d < 0.01 ? "static (3 identical patterns)" : d < 0.2 ? "probably an animation (stepAnime) - confirm on the picture" : "3 different pictures (walk frames if this is a person; otherwise separate objects or poses: pick one pattern, no stepAnime)";
      const b = boxes.find(Boolean);
      // event tile: horizontally centred on the frame, bottom of the frame = bottom of the tile (minus 6px unless an object sheet)
      const shift = g.object ? 0 : 6;
      const left = (b.x - (g.frameW - ts) / 2) / ts;
      const top = (b.y - shift - (g.frameH - ts)) / ts; // characters are drawn 6px higher than objects
      rows.push({ index, direction, patterns: kind, widthTiles: +(b.w / ts).toFixed(2), heightTiles: +(b.h / ts).toFixed(2), left: +left.toFixed(2), top: +top.toFixed(2), right: +(left + b.w / ts).toFixed(2), bottom: +(top + b.h / ts).toFixed(2) });
    });
  });
  return { name, geometry: g, rows };
}

// ---- map rendering ---------------------------------------------------------

/**
 * Render a map to an image.
 * opts: { grid, labels, events, regions, passability, scale, parallax }
 */
const SHADOW = [0, 0, 0, 128];
const paintedTag = (map, key) => { const m = new RegExp(`<map-${key}:\\s*([^>]+?)\\s*>`, "i").exec(map.note || ""); return m ? m[1] : null; };

/**
 * The map's tiles as two pictures of the whole map, for painting over: "ground"
 * (everything the engine draws below characters, shadows included) and "overlay"
 * (the star tiles, which it draws above them), the latter on transparency.
 * The RMMZ_ParallaxMap helper shows such pictures in place of the tiles.
 */
export function renderLayers(project, mapId) {
  const map = project.map(mapId);
  const tileset = project.table("tileset")[map.tilesetId];
  if (!tileset) throw new RmmzError(`Map ${mapId} uses tileset #${map.tilesetId}, which does not exist.`);
  const art = new TilesetArt(project, tileset);
  const size = art.size;
  const ground = new Image(map.width * size, map.height * size);
  const overlay = new Image(map.width * size, map.height * size);
  ground.fill(0, 0, ground.width, ground.height, [0, 0, 0, 255]);
  if (map.parallaxName) {
    const file = project.path("img", "parallaxes", map.parallaxName + ".png");
    if (fs.existsSync(file)) {
      const px = readPng(file);
      for (let y = 0; y < ground.height; y += px.height) for (let x = 0; x < ground.width; x += px.width) ground.blit(px, 0, 0, Math.min(px.width, ground.width - x), Math.min(px.height, ground.height - y), x, y);
    }
  }
  let above = 0;
  for (let z = 0; z < 4; z++) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const id = getTile(map, x, y, z);
        if (!id) continue;
        if (art.flag(id) & 0x10 && z >= 2) { art.draw(overlay, id, x * size, y * size); above++; }
        else art.draw(ground, id, x * size, y * size);
      }
    }
    if (z === 1) {
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const bits = getTile(map, x, y, 4) & 0x0f;
          for (let i = 0; i < 4; i++) if (bits & (1 << i)) ground.fill(x * size + (i % 2) * (size / 2), y * size + Math.floor(i / 2) * (size / 2), size / 2, size / 2, SHADOW);
        }
      }
    }
  }
  return { ground, overlay, above, tileSize: size, width: map.width, height: map.height, missing: art.missing ? [...art.missing] : [] };
}

export function renderMap(project, mapId, opts = {}) {
  const map = project.map(mapId);
  const tileset = project.table("tileset")[map.tilesetId];
  if (!tileset) throw new RmmzError(`Map ${mapId} uses tileset #${map.tilesetId}, which does not exist.`);
  const art = new TilesetArt(project, tileset);
  const size = art.size;
  const margin = opts.grid ? 18 : 0;
  const img = new Image(map.width * size + margin, map.height * size + margin);
  img.fill(0, 0, img.width, img.height, [0, 0, 0, 255]);
  const notes = [];

  if (opts.parallax !== false && map.parallaxName) {
    const file = project.path("img", "parallaxes", map.parallaxName + ".png");
    if (fs.existsSync(file)) {
      const px = readPng(file);
      for (let y = 0; y < map.height * size; y += px.height) for (let x = 0; x < map.width * size; x += px.width) img.blit(px, 0, 0, Math.min(px.width, map.width * size - x), Math.min(px.height, map.height * size - y), margin + x, margin + y);
    } else notes.push(`parallax img/parallaxes/${map.parallaxName}.png not found`);
  }

  // painted maps (RMMZ_ParallaxMap): the pictures replace the tiles they were made from
  const painted = {};
  for (const key of ["ground", "overlay"]) {
    const name = paintedTag(map, key);
    if (!name) continue;
    const file = project.path("img", "parallaxes", name + ".png");
    if (fs.existsSync(file)) painted[key] = readPng(file);
    else notes.push(`The map's note names a painted ${key} (img/parallaxes/${name}.png) that does not exist.`);
  }
  if (painted.ground) img.blit(painted.ground, 0, 0, Math.min(painted.ground.width, map.width * size), Math.min(painted.ground.height, map.height * size), margin, margin);

  const stars = [];
  for (let z = 0; z < 4; z++) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const id = getTile(map, x, y, z);
        if (painted.ground) continue;
        // as the engine does: the counter in the cell above shows its front here
        if (z === 1 && y > 0 && !art.isTable(id)) {
          const up = getTile(map, x, y - 1, 1);
          if (art.isTable(up)) { if (id) art.draw(img, id, margin + x * size, margin + y * size); art.tableEdge(img, up, margin + x * size, margin + y * size); continue; }
        }
        if (!id) continue;
        if (art.flag(id) & 0x10 && z >= 2) stars.push([id, x, y]);
        else art.draw(img, id, margin + x * size, margin + y * size);
      }
    }
    if (z === 1 && !painted.ground) {
      // shadows sit between the ground layers and the upper tiles
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const bits = getTile(map, x, y, 4) & 0x0f;
          for (let i = 0; i < 4; i++) if (bits & (1 << i)) img.fill(margin + x * size + (i % 2) * (size / 2), margin + y * size + Math.floor(i / 2) * (size / 2), size / 2, size / 2, [0, 0, 0, 128]);
        }
      }
    }
  }

  function drawLight() {
    const tag = /<lightmap:\s*([^>]+?)\s*>/i.exec(map.note || "");
    if (!tag) return;
    const rel = `img/parallaxes/${tag[1]}.png`;
    const pending = project.pendingImages && project.pendingImages.get(rel);
    const file = project.path("img", "parallaxes", tag[1] + ".png");
    const light = pending || (fs.existsSync(file) ? readPng(file) : null);
    if (light) applyLight(img, withLive(light), { margin, width: map.width * size, height: map.height * size });
    else notes.push(`The map's note names a light picture (${rel}) that does not exist.`);
  }
  // Lights that move (flicker, pulse, blink) are shown fully on in the still picture. As in
  // the game, each one's own pool is added to the light picture, not to the finished map.
  // (and, as in the game, a share of each moving light's pool is added on top of the finished map)
  function liveOnTop() {
    for (const ev of map.events || []) {
      const live = ev && /<light-live:\s*([^,>]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)>/.exec(ev.note || "");
      if (!live) continue;
      const tagL = /<light:[^>]*?,(flicker|pulse|blink),([\d.]+)>/.exec(ev.note || "");
      const strength = (tagL ? Math.min(1, Number(tagL[2])) * (tagL[1] === "flicker" ? 0.55 : tagL[1] === "pulse" ? 0.8 : 1) : 0.4) * 0.4;
      const lrel = `img/parallaxes/${live[1]}.png`, lf = project.path("img", "parallaxes", live[1] + ".png");
      const pic = (project.pendingImages && project.pendingImages.get(lrel)) || (fs.existsSync(lf) ? readPng(lf) : null);
      if (!pic) continue;
      const x0 = Math.round(margin + Number(live[2]) * size), y0 = Math.round(margin + Number(live[3]) * size), w = Math.round(Number(live[4]) * size), h = Math.round(Number(live[5]) * size);
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const dx = x0 + xx, dy = y0 + yy;
        if (dx < 0 || dy < 0 || dx >= img.width || dy >= img.height) continue;
        const sp = (Math.min(pic.height - 1, Math.floor((yy / h) * pic.height)) * pic.width + Math.min(pic.width - 1, Math.floor((xx / w) * pic.width))) * 4, o = (dy * img.width + dx) * 4;
        for (let c = 0; c < 3; c++) img.data[o + c] = Math.min(255, img.data[o + c] + pic.data[sp + c] * strength);
      }
    }
  }
  function withLive(light) {
    let out = null;
    for (const ev of map.events || []) {
      const live = ev && /<light-live:\s*([^,>]+),([\d.]+),([\d.]+),([\d.]+),([\d.]+)>/.exec(ev.note || "");
      if (!live) continue;
      const tagL = /<light:[^>]*?,(flicker|pulse|blink),([\d.]+)>/.exec(ev.note || "");
      // a flame is drawn at its average, a pulse near its height, an alarm on
      const strength = tagL ? Math.min(1, Number(tagL[2])) * (tagL[1] === "flicker" ? 0.55 : tagL[1] === "pulse" ? 0.8 : 1) : 0.4;
      const lrel = `img/parallaxes/${live[1]}.png`, lf = project.path("img", "parallaxes", live[1] + ".png");
      const pic = (project.pendingImages && project.pendingImages.get(lrel)) || (fs.existsSync(lf) ? readPng(lf) : null);
      if (!pic) continue;
      if (!out) { out = new Image(light.width, light.height); out.data.set(light.data); }
      const sx = light.width / map.width, sy = light.height / map.height;
      const x0 = Math.round(Number(live[2]) * sx), y0 = Math.round(Number(live[3]) * sy), w = Math.max(1, Math.round(Number(live[4]) * sx)), h = Math.max(1, Math.round(Number(live[5]) * sy));
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const dx = x0 + xx, dy = y0 + yy;
        if (dx < 0 || dy < 0 || dx >= out.width || dy >= out.height) continue;
        const sp = (Math.min(pic.height - 1, Math.floor((yy / h) * pic.height)) * pic.width + Math.min(pic.width - 1, Math.floor((xx / w) * pic.width))) * 4, o = (dy * out.width + dx) * 4;
        for (let c = 0; c < 3; c++) out.data[o + c] = Math.min(255, out.data[o + c] + pic.data[sp + c] * strength);
      }
    }
    return out || light;
  }
  const eventMarks = [];
  let glows = 0;
  if (opts.events !== false) {
    const sheets = new Map();
    const evs = (map.events || []).filter(Boolean).sort((a, b) => a.y - b.y);
    for (const ev of evs) {
      const page = ev.pages[0];
      const g = page && page.image;
      const cx = margin + ev.x * size;
      const cy = margin + ev.y * size;
      let drawn = false;
      // additive glow sprites are light, not objects: drawn normally they would be an opaque haze
      const additive = page && page.moveType === 3 && (page.moveRoute?.list || []).some(c => c.code === 43 && c.parameters[0] === 1);
      if (additive && !opts.glow) {
        glows++;
        continue;
      }
      if (g && g.tileId > 0) {
        const off = /<offset:\s*(-?\d+)\s*,\s*(-?\d+)\s*>/i.exec(ev.note || "");
        art.draw(img, g.tileId, cx + (off ? Number(off[1]) : 0), cy + (off ? Number(off[2]) : 0));
        drawn = true;
      } else if (g && g.characterName) {
        if (!sheets.has(g.characterName)) {
          const f = project.path("img", "characters", g.characterName + ".png");
          let loaded = null;
          if (!fs.existsSync(f)) notes.push(`img/characters/${g.characterName}.png not found`);
          else {
            try {
              loaded = readPng(f);
            } catch (e) {
              notes.push(`img/characters/${g.characterName}.png could not be read (${e.message})`);
            }
          }
          sheets.set(g.characterName, loaded);
        }
        const sheet = sheets.get(g.characterName);
        if (sheet && sheet.width > 3) {
          const geo = characterGeometry(g.characterName, sheet);
          const bx = geo.big ? 0 : (g.characterIndex % 4) * 3;
          const by = geo.big ? 0 : Math.floor(g.characterIndex / 4) * 4;
          const sx = (bx + (g.pattern ?? 1)) * geo.frameW;
          const sy = (by + (g.direction - 2) / 2) * geo.frameH;
          const shift = geo.object ? 0 : 6;
          // <offset:dx,dy> in the note is what the optional event-offset helper plugin applies in game
          const off = /<offset:\s*(-?\d+)\s*,\s*(-?\d+)\s*>/i.exec(ev.note || "");
          img.blit(sheet, sx, sy, geo.frameW, geo.frameH, cx + Math.floor((size - geo.frameW) / 2) + (off ? Number(off[1]) : 0), cy + size - geo.frameH - shift + (off ? Number(off[2]) : 0));
          drawn = true;
        }
      }
      eventMarks.push({ ev, cx, cy, drawn });
    }
  }
  // <lightmap-upper:#rrggbb>: the light lies under the upper tiles, which take that one colour
  const upperTag = opts.light !== false && /<lightmap:/i.test(map.note || "") ? /<lightmap-upper:\s*([^,>]+?)\s*(?:,[^>]*)?>/i.exec(map.note || "") : null;
  const upperPic = upperTag ? (project.pendingImages && project.pendingImages.get(`img/parallaxes/${upperTag[1]}.png`)) || (fs.existsSync(project.path("img", "parallaxes", upperTag[1] + ".png")) ? readPng(project.path("img", "parallaxes", upperTag[1] + ".png")) : null) : null;
  if (upperPic) {
    drawLight();
    // the upper tiles on a sheet of their own, multiplied by their own picture, then laid over the lit ground
    const sheet = new Image(map.width * size, map.height * size);
    for (const [id, x, y] of stars) art.draw(sheet, id, x * size, y * size);
    applyLight(sheet, upperPic, { margin: 0, width: map.width * size, height: map.height * size });
    img.blit(sheet, 0, 0, sheet.width, sheet.height, margin, margin);
  } else for (const [id, x, y] of stars) art.draw(img, id, margin + x * size, margin + y * size);
  if (painted.overlay) img.blit(painted.overlay, 0, 0, Math.min(painted.overlay.width, map.width * size), Math.min(painted.overlay.height, map.height * size), margin, margin);

  // baked light (the helper plugin multiplies the same picture over the map in game)
  const lightTag = /<lightmap:\s*([^>]+?)\s*>/i.exec(map.note || "");
  if (lightTag && opts.light !== false) {
    if (!upperPic) drawLight();
    liveOnTop();
    const glowTag = /<lightmap-glow:\s*([^>]+?)\s*>/i.exec(map.note || "");
    if (glowTag) {
      const grel = `img/parallaxes/${glowTag[1]}.png`;
      const gfile = project.path("img", "parallaxes", glowTag[1] + ".png");
      const glow = (project.pendingImages && project.pendingImages.get(grel)) || (fs.existsSync(gfile) ? readPng(gfile) : null);
      if (glow) applyGlow(img, glow, { margin, width: map.width * size, height: map.height * size });
    }
  }

  if (opts.passability) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const mask = passableMask(map, tileset.flags, x, y);
        if (mask === 0) img.fill(margin + x * size, margin + y * size, size, size, [255, 40, 40, 90]);
        else if (mask !== 15) img.fill(margin + x * size, margin + y * size, size, size, [255, 170, 40, 80]);
      }
    }
  }
  if (opts.regions) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const r = getTile(map, x, y, 5);
        if (!r) continue;
        const hue = [(r * 67) % 256, (r * 131) % 256, (r * 199) % 256];
        img.fill(margin + x * size, margin + y * size, size, size, [...hue, 90]);
        img.text(String(r), margin + x * size + 3, margin + y * size + size - 9, [255, 255, 255, 255], 1);
      }
    }
  }
  if (opts.grid) {
    for (let x = 0; x <= map.width; x++) img.fill(margin + x * size, margin, 1, map.height * size, [255, 255, 255, 60]);
    for (let y = 0; y <= map.height; y++) img.fill(margin, margin + y * size, map.width * size, 1, [255, 255, 255, 60]);
    img.fill(0, 0, img.width, margin, [20, 20, 28, 255]);
    img.fill(0, 0, margin, img.height, [20, 20, 28, 255]);
    for (let x = 0; x < map.width; x++) img.text(String(x), margin + x * size + Math.floor(size / 2) - 4, 4, [255, 255, 255, 255], 2, null);
    for (let y = 0; y < map.height; y++) img.text(String(y), 1, margin + y * size + Math.floor(size / 2) - 5, [255, 255, 255, 255], 2, null);
  }
  if (opts.labels !== false && opts.events !== false) {
    for (const { ev, cx, cy, drawn } of eventMarks) {
      if (!drawn) img.outline(cx + 2, cy + 2, size - 4, size - 4, [90, 220, 255, 255]);
      img.text(`E${ev.id}`, cx + 3, cy + 3, [90, 235, 255, 255], 2);
    }
  }
  const start = project.system.startMapId === mapId ? { x: project.system.startX, y: project.system.startY } : null;
  if (start && opts.labels !== false) {
    img.outline(margin + start.x * size + 1, margin + start.y * size + 1, size - 2, size - 2, [120, 255, 120, 255]);
    img.text("START", margin + start.x * size + 3, margin + start.y * size + size - 9, [120, 255, 120, 255], 1);
  }
  if (glows) notes.push(`${glows} additive glow sprite(s) are not drawn in the static render; see them with rmmz playtest --map <id> --whole-map`);
  const out = opts.scale && opts.scale !== 1 ? img.scaled(opts.scale) : img;
  return { image: out, width: map.width, height: map.height, tileSize: size, missing: art.missing, notes };
}
