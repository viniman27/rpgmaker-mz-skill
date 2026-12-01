// Map tooling: tile addressing, passability, ASCII rendering, creation, resizing,
// painting (with autotile shapes) and event placement.
//
// Tile storage: map.data is a flat array of width*height*6 numbers,
//   index = (z * height + y) * width + x
//   z 0-3  tile layers (0 = ground autotiles, 1 = ground overlay, 2-3 = upper B-E tiles)
//   z 4    shadow bits (1 top-left, 2 top-right, 4 bottom-left, 8 bottom-right quarter)
//   z 5    region id (0-255)

import { RmmzError, mapFileName } from "./project.mjs";

export const TILE = { B: 0, C: 256, D: 512, E: 768, A5: 1536, A1: 2048, A2: 2816, A3: 4352, A4: 5888, MAX: 8192 };

export const isAutotile = id => id >= TILE.A1;
export const autotileKind = id => Math.floor((id - TILE.A1) / 48);
export const autotileShape = id => (id - TILE.A1) % 48;
export const makeAutotileId = (kind, shape) => TILE.A1 + kind * 48 + shape;

/** "floor" (47 shapes) | "wall" (16) | "waterfall" (4) — mirrors Tilemap._addAutotile. */
export function autotileType(kind) {
  if (kind < 16) return kind >= 4 && kind % 2 === 1 ? "waterfall" : "floor"; // A1
  if (kind < 48) return "floor"; // A2
  if (kind < 80) return "wall"; // A3
  return Math.floor((kind - 80) / 8) % 2 === 1 ? "wall" : "floor"; // A4: roof rows / wall rows
}

export function describeTile(id) {
  if (id === 0) return "empty";
  if (id >= TILE.A1) {
    const kind = autotileKind(id);
    const sheet = kind < 16 ? "A1" : kind < 48 ? "A2" : kind < 80 ? "A3" : "A4";
    const base = { A1: 0, A2: 16, A3: 48, A4: 80 }[sheet];
    return `${sheet} autotile #${kind - base} (kind ${kind}, shape ${autotileShape(id)}, ${autotileType(kind)})`;
  }
  if (id >= TILE.A5) return `A5 tile ${id - TILE.A5}`;
  const sheet = ["B", "C", "D", "E"][Math.floor(id / 256)];
  return sheet ? `${sheet} tile ${id % 256}` : `tile ${id}`;
}

export const tileIndex = (map, x, y, z) => (z * map.height + y) * map.width + x;
export const inBounds = (map, x, y) => x >= 0 && y >= 0 && x < map.width && y < map.height;
export const getTile = (map, x, y, z) => (inBounds(map, x, y) ? map.data[tileIndex(map, x, y, z)] || 0 : 0);
export function setTile(map, x, y, z, id) {
  if (!inBounds(map, x, y)) throw new RmmzError(`(${x},${y}) is outside the ${map.width}x${map.height} map.`);
  map.data[tileIndex(map, x, y, z)] = id;
}

// ---- autotile shapes -------------------------------------------------------

/**
 * Floor autotile shape (0-46) from which of the 8 neighbours belong to the same
 * autotile. l/t/r/b are edges (true = neighbour is different, an edge is drawn);
 * tl/tr/br/bl are the diagonal neighbours.
 */
export function floorShape({ l, t, r, b, tl, tr, br, bl }) {
  const edges = (l ? 1 : 0) + (t ? 1 : 0) + (r ? 1 : 0) + (b ? 1 : 0);
  if (edges === 0) return (tl ? 1 : 0) | (tr ? 2 : 0) | (br ? 4 : 0) | (bl ? 8 : 0);
  if (edges === 1) {
    if (l) return 16 + ((tr ? 1 : 0) | (br ? 2 : 0));
    if (t) return 20 + ((br ? 1 : 0) | (bl ? 2 : 0));
    if (r) return 24 + ((bl ? 1 : 0) | (tl ? 2 : 0));
    return 28 + ((tl ? 1 : 0) | (tr ? 2 : 0));
  }
  if (edges === 2) {
    if (l && r) return 32;
    if (t && b) return 33;
    if (l && t) return 34 + (br ? 1 : 0);
    if (t && r) return 36 + (bl ? 1 : 0);
    if (r && b) return 38 + (tl ? 1 : 0);
    return 40 + (tr ? 1 : 0); // b && l
  }
  if (edges === 3) {
    if (!b) return 42;
    if (!r) return 43;
    if (!t) return 44;
    return 45;
  }
  return 46;
}
export const wallShape = ({ l, t, r, b }) => (l ? 1 : 0) | (t ? 2 : 0) | (r ? 4 : 0) | (b ? 8 : 0);
export const waterfallShape = ({ l, r }) => (l ? 1 : 0) | (r ? 2 : 0);

/**
 * Recompute the shape of every autotile on layer z inside the rectangle (grown by
 * one tile so neighbours of an edit are fixed too). Tiles past the map border count
 * as "same", which is what the editor does.
 */
export function reshapeAutotiles(map, z, x0 = 0, y0 = 0, x1 = map.width - 1, y1 = map.height - 1) {
  let changed = 0;
  const kindAt = (x, y) => {
    if (!inBounds(map, x, y)) return -1; // border
    const id = getTile(map, x, y, z);
    return isAutotile(id) ? autotileKind(id) : -2;
  };
  for (let y = Math.max(0, y0 - 1); y <= Math.min(map.height - 1, y1 + 1); y++) {
    for (let x = Math.max(0, x0 - 1); x <= Math.min(map.width - 1, x1 + 1); x++) {
      const id = getTile(map, x, y, z);
      if (!isAutotile(id)) continue;
      const kind = autotileKind(id);
      const diff = (dx, dy) => {
        const k = kindAt(x + dx, y + dy);
        return k !== -1 && k !== kind;
      };
      const n = { l: diff(-1, 0), t: diff(0, -1), r: diff(1, 0), b: diff(0, 1) };
      // a diagonal only matters when both adjacent edges are open
      n.tl = !n.l && !n.t && diff(-1, -1);
      n.tr = !n.r && !n.t && diff(1, -1);
      n.br = !n.r && !n.b && diff(1, 1);
      n.bl = !n.l && !n.b && diff(-1, 1);
      const type = autotileType(kind);
      const shape = type === "floor" ? floorShape(n) : type === "wall" ? wallShape(n) : waterfallShape(n);
      const next = makeAutotileId(kind, shape);
      if (next !== id) {
        setTile(map, x, y, z, next);
        changed++;
      }
    }
  }
  return changed;
}

/**
 * Fill a rectangle on one layer.
 * `tile` is a tile id; pass an autotile's base id (any shape) and the shapes are
 * recomputed for the rectangle and its border. z = 5 writes region ids.
 */
export function paintRect(map, z, x0, y0, x1, y1, tile) {
  if (z < 0 || z > 5) throw new RmmzError("Layer must be 0-5 (0-3 tiles, 4 shadows, 5 regions).");
  [x0, x1] = [Math.min(x0, x1), Math.max(x0, x1)];
  [y0, y1] = [Math.min(y0, y1), Math.max(y0, y1)];
  if (!inBounds(map, x0, y0) || !inBounds(map, x1, y1)) throw new RmmzError(`Rectangle (${x0},${y0})-(${x1},${y1}) is outside the ${map.width}x${map.height} map.`);
  if (z === 5 && (tile < 0 || tile > 255)) throw new RmmzError("Region ids are 0-255.");
  const id = z < 4 && isAutotile(tile) ? makeAutotileId(autotileKind(tile), 0) : tile;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) setTile(map, x, y, z, id);
  if (z < 4) reshapeAutotiles(map, z, x0, y0, x1, y1);
  return (x1 - x0 + 1) * (y1 - y0 + 1);
}

// ---- passability ----------------------------------------------------------

/** Same algorithm as Game_Map.prototype.checkPassage, without tile events. */
export function checkPassage(map, flags, x, y, bit) {
  for (let z = 3; z >= 0; z--) {
    const flag = flags[getTile(map, x, y, z)] | 0;
    if (flag & 0x10) continue; // star: drawn above characters, does not affect passage
    if ((flag & bit) === 0) return true;
    if ((flag & bit) === bit) return false;
  }
  return false;
}

/** 0 = blocked in all directions, 15 = open in all. Bits: 1 down, 2 left, 4 right, 8 up. */
export function passableMask(map, flags, x, y) {
  let mask = 0;
  for (const bit of [1, 2, 4, 8]) if (checkPassage(map, flags, x, y, bit)) mask |= bit;
  return mask;
}

export function terrainFlags(map, flags, x, y) {
  const out = { bush: false, ladder: false, counter: false, damage: false, terrainTag: 0 };
  for (let z = 3; z >= 0; z--) {
    const flag = flags[getTile(map, x, y, z)] | 0;
    if (flag & 0x20) out.ladder = true;
    if (flag & 0x40) out.bush = true;
    if (flag & 0x80) out.counter = true;
    if (flag & 0x100) out.damage = true;
    const tag = flag >> 12;
    if (tag > 0 && !out.terrainTag) out.terrainTag = tag;
  }
  return out;
}

// ---- rendering ------------------------------------------------------------

/**
 * ASCII view of a map.
 *   mode "pass"    . walkable   # blocked   : partly blocked   (space) nothing drawn
 *   mode "region"  region id as 0-9 a-z (. = none)
 *   mode "layer"   which layers hold a tile, as a hex digit of bits 1,2,4,8 for z 0-3
 * Events are overlaid as letters (legend returned separately); @ is the player start.
 */
export function renderAscii(map, { flags = [], mode = "pass", start = null, events = true } = {}) {
  const grid = [];
  for (let y = 0; y < map.height; y++) {
    const row = [];
    for (let x = 0; x < map.width; x++) {
      if (mode === "region") {
        const r = getTile(map, x, y, 5);
        row.push(r === 0 ? "." : r < 36 ? r.toString(36) : "+");
      } else if (mode === "layer") {
        let bits = 0;
        for (let z = 0; z < 4; z++) if (getTile(map, x, y, z)) bits |= 1 << z;
        row.push(bits.toString(16));
      } else {
        const any = [0, 1, 2, 3].some(z => getTile(map, x, y, z));
        const mask = passableMask(map, flags, x, y);
        row.push(!any ? " " : mask === 15 ? "." : mask === 0 ? "#" : ":");
      }
    }
    grid.push(row);
  }
  const legend = [];
  if (events) {
    const marks = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let n = 0;
    for (const ev of map.events || []) {
      if (!ev || !inBounds(map, ev.x, ev.y)) continue;
      const mark = n < marks.length ? marks[n] : "*";
      n++;
      grid[ev.y][ev.x] = mark;
      legend.push({ mark, id: ev.id, name: ev.name, x: ev.x, y: ev.y });
    }
  }
  if (start && inBounds(map, start.x, start.y)) grid[start.y][start.x] = "@";
  const w = String(map.height - 1).length;
  const lines = [];
  // column ruler: tens then units
  if (map.width > 10) lines.push(" ".repeat(w + 1) + Array.from({ length: map.width }, (_, x) => (x % 10 === 0 ? String(Math.floor(x / 10) % 10) : " ")).join(""));
  lines.push(" ".repeat(w + 1) + Array.from({ length: map.width }, (_, x) => x % 10).join(""));
  grid.forEach((row, y) => lines.push(String(y).padStart(w) + " " + row.join("")));
  return { text: lines.join("\n"), legend };
}

// ---- creation and structure ----------------------------------------------

export function blankMap({ width = 17, height = 13, tilesetId = 1, fill = 0, displayName = "" } = {}) {
  if (width < 1 || height < 1 || width > 256 || height > 256) throw new RmmzError("Map size must be between 1x1 and 256x256.");
  const map = {
    autoplayBgm: false, autoplayBgs: false, battleback1Name: "", battleback2Name: "",
    bgm: { name: "", pan: 0, pitch: 100, volume: 90 }, bgs: { name: "", pan: 0, pitch: 100, volume: 90 },
    disableDashing: false, displayName, encounterList: [], encounterStep: 30, height, note: "",
    parallaxLoopX: false, parallaxLoopY: false, parallaxName: "", parallaxShow: true, parallaxSx: 0, parallaxSy: 0,
    scrollType: 0, specifyBattleback: false, tilesetId, width,
    data: new Array(width * height * 6).fill(0),
    events: [],
  };
  if (fill) paintRect(map, 0, 0, 0, width - 1, height - 1, fill);
  return map;
}

/** Create MapNNN.json and its MapInfos entry. Returns the new map id. */
export function createMap(project, { name, parentId = 0, ...opts }) {
  const infos = project.mapInfos();
  if (parentId && !infos[parentId]) throw new RmmzError(`Parent map #${parentId} does not exist.`);
  if (opts.tilesetId && !project.exists("tileset", opts.tilesetId)) throw new RmmzError(`Tileset #${opts.tilesetId} does not exist.`);
  const used = new Set(project.mapIds());
  let id = 1;
  while (infos[id] || used.has(id)) id++;
  if (id > 999) throw new RmmzError("The editor supports at most 999 maps.");
  const order = infos.reduce((m, i) => (i ? Math.max(m, i.order || 0) : m), 0) + 1;
  while (infos.length < id) infos.push(null);
  infos[id] = { id, expanded: false, name: name || `MAP${String(id).padStart(3, "0")}`, order, parentId, scrollX: 0, scrollY: 0 };
  project.markDirty("MapInfos");
  project.create(mapFileName(id), blankMap(opts));
  return id;
}

/**
 * Resize keeping the tile at (0,0) fixed (or shifted by offsetX/offsetY).
 * Editing width/height alone corrupts the map: every layer's rows are addressed
 * through width, so the whole data array has to be rebuilt.
 */
export function resizeMap(map, width, height, { offsetX = 0, offsetY = 0 } = {}) {
  if (width < 1 || height < 1 || width > 256 || height > 256) throw new RmmzError("Map size must be between 1x1 and 256x256.");
  const out = (map.events || []).filter(ev => ev && (ev.x + offsetX < 0 || ev.y + offsetY < 0 || ev.x + offsetX >= width || ev.y + offsetY >= height));
  if (out.length) {
    throw new RmmzError(`Resizing would leave ${out.length} event(s) outside the map: ${out.map(e => `#${e.id} "${e.name}" (${e.x},${e.y})`).join(", ")}. Move or delete them first.`);
  }
  const data = new Array(width * height * 6).fill(0);
  for (let z = 0; z < 6; z++) {
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const nx = x + offsetX;
        const ny = y + offsetY;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        data[(z * height + ny) * width + nx] = map.data[(z * map.height + y) * map.width + x] || 0;
      }
    }
  }
  map.data = data;
  map.width = width;
  map.height = height;
  for (const ev of map.events || []) {
    if (!ev) continue;
    ev.x += offsetX;
    ev.y += offsetY;
  }
  for (let z = 0; z < 4; z++) reshapeAutotiles(map, z);
  return map;
}

// ---- events ---------------------------------------------------------------

export function eventAt(map, x, y) {
  return (map.events || []).filter(ev => ev && ev.x === x && ev.y === y);
}

export function getEvent(map, id, mapId) {
  const ev = (map.events || [])[id];
  if (!ev) throw new RmmzError(`Map ${mapId ?? ""} has no event #${id}.`.replace("  ", " "));
  return ev;
}

/** Insert an event, reusing the first free id like the editor does. Returns the id. */
export function addEvent(map, ev) {
  if (!inBounds(map, ev.x, ev.y)) throw new RmmzError(`Event position (${ev.x},${ev.y}) is outside the ${map.width}x${map.height} map.`);
  if (!map.events.length) map.events.push(null);
  let id = 1;
  while (map.events[id]) id++;
  const copy = { ...ev, id };
  if (!copy.name) copy.name = "EV" + String(id).padStart(3, "0");
  map.events[id] = copy;
  return id;
}

export function removeEvent(map, id) {
  getEvent(map, id);
  map.events[id] = null;
  // the editor trims trailing nulls
  while (map.events.length > 1 && map.events[map.events.length - 1] === null) map.events.pop();
}

export function moveEvent(map, id, x, y) {
  const ev = getEvent(map, id);
  if (!inBounds(map, x, y)) throw new RmmzError(`(${x},${y}) is outside the ${map.width}x${map.height} map.`);
  ev.x = x;
  ev.y = y;
}
