// Map design tooling: build a map from a text blueprint, automatic wall shadows,
// decoration objects, copying regions between maps, reachability analysis, and
// registering / flagging tilesets.

import fs from "node:fs";
import path from "node:path";
import { RmmzError, mapFileName } from "./project.mjs";
import {
  TILE, isAutotile, autotileKind, autotileType, makeAutotileId, getTile, setTile, inBounds, reshapeAutotiles, resizeMap, blankMap, createMap,
  passableMask, checkPassage, addEvent,
} from "./maps.mjs";
import { page, route, EventBuilder } from "./builder.mjs";
import { pngSize } from "./png.mjs";
import { TilesetArt, characterInfo } from "./render.mjs";
import { Image } from "./png.mjs";
import { bakeLight, lightGrid, lightHex, LIGHT_PLUGIN } from "./light.mjs";

const LAYERS = { ground: 0, overlay: 1, object: 2, upper: 2, top: 3, object2: 3 };
const BLEND = { normal: 0, add: 1, additive: 1, multiply: 2, screen: 3 };
const DECOR_TAG = "<rmmz-decor>";
const EVENT_TAG = "<rmmz-bp>"; // interactive events declared by a blueprint
export const OFFSET_PLUGIN = "RMMZ_EventOffset";

const isWallTile = id => id >= TILE.A3; // A3 and A4: building walls, wall tops and wall faces

/**
 * Editor-style automatic shadows: a non-wall ground tile gets a shadow on its left
 * half when the tiles to its left and upper-left are both walls.
 */
export function autoShadows(map, keep = null) {
  let n = 0;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (keep && keep.has(`${x},${y}`)) continue; // set explicitly by the blueprint
      const self = getTile(map, x, y, 0);
      const left = x > 0 ? getTile(map, x - 1, y, 0) : 0;
      const upLeft = x > 0 && y > 0 ? getTile(map, x - 1, y - 1, 0) : 0;
      const want = !isWallTile(self) && isWallTile(left) && isWallTile(upLeft) ? 5 : 0;
      if (getTile(map, x, y, 4) !== want) {
        setTile(map, x, y, 4, want);
        n++;
      }
    }
  }
  return n;
}

function resolveTile(value, tiles, what) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") {
    if (/^\d+$/.test(value)) return { id: Number(value), w: 1, h: 1 };
    if (!(value in tiles)) throw new RmmzError(`${what}: tile name "${value}" is not defined in "tiles". Defined: ${Object.keys(tiles).join(", ") || "(none)"}.`);
    return resolveTile(tiles[value], tiles, `tiles.${value}`);
  }
  if (typeof value === "number") return { id: value, w: 1, h: 1 };
  if (typeof value === "object" && Number.isInteger(value.id)) return { id: value.id, w: value.w ?? 1, h: value.h ?? 1 };
  throw new RmmzError(`${what}: expected a tile id, a tile name, or {id, w, h}.`);
}

/**
 * Build or rebuild a map from a blueprint object.
 *
 * {
 *   "map": 24                                      existing map id  -- or --
 *   "new": { "name": "Bar", "tileset": 9, "parent": 0, "displayName": "" },
 *   "use": "tiles-cp.json",                        optional shared name -> tile file
 *   "tiles": { "floor": 2816, "desk": { "id": 40, "w": 2, "h": 2 } },
 *   "legend": { ".": { "ground": "floor" }, "D": { "ground": "floor", "object": "desk" } },
 *   "rows": ["#####", "#.D.#", "#####"],
 *   "shadows": true,
 *   "regions": { "5": [[x0, y0, x1, y1], ...] },
 *   "decor": [{ "name": "neon", "x": 3, "y": 1, "sheet": "!$Neon_Sign", "index": 0,
 *               "direction": 2, "pattern": 0, "priority": "same", "through": false, "stepAnime": true }]
 * }
 *
 * Legend entries name what goes on each layer of a cell: ground (A tiles),
 * overlay (second A tile on top), object and top (B-E tiles), region.
 * A multi-tile object is placed with its top-left corner on the cell.
 * Tiles are replaced wholesale; events stay, except decoration events made by a
 * previous build, which are recreated.
 */
/**
 * "repeat": { "to": [x, y], "every": n } or { "to": [x, y], "count": n } on an objects or
 * decor entry lays copies at even steps from its own position to "to", both ends
 * included: a row of lamps along a road, torches down a hall, columns.
 */
function expandRepeats(list, what) {
  const out = [];
  (list || []).forEach((item, i) => {
    if (!item || item.repeat === undefined) return out.push(item);
    const r = item.repeat;
    const label = `${what}[${i}].repeat`;
    if (!r || !Array.isArray(r.to) || !Number.isInteger(r.to[0]) || !Number.isInteger(r.to[1]) || !Number.isInteger(item.x) || !Number.isInteger(item.y)) throw new RmmzError(`${label}: give { "to": [x, y], "every": n } or { "to": [x, y], "count": n }; the entry needs whole x and y.`);
    const dx = r.to[0] - item.x, dy = r.to[1] - item.y;
    const span = Math.max(Math.abs(dx), Math.abs(dy));
    let n = r.count !== undefined ? Math.round(r.count) : r.every > 0 ? Math.floor(span / r.every) + 1 : 0;
    if (!(n >= 2)) throw new RmmzError(`${label}: needs "every" (a step in tiles no longer than the distance of ${span}) or "count" of 2 or more.`);
    const { repeat, ...base } = item;
    // A strip tile laid cell after cell with a light on it is one line of light, not a light
    // per tile: the run gets a single strip as long as itself, on its middle tile.
    const step = n > 1 ? span / (n - 1) : 0;
    const lit = base.light && typeof base.light === "object" ? base.light : base.light === true ? {} : typeof base.light === "string" ? { color: base.light } : null;
    const asStrip = lit && n >= 3 && step === 1 && (dx === 0 || dy === 0) && !lit.flicker && !lit.pulse && !lit.blink && !lit.cone && lit.aim === undefined && (lit.strip === undefined || lit.strip === 1 || lit.strip === true);
    for (let k = 0; k < n; k++) {
      if (asStrip) {
        const mid = Math.floor((n - 1) / 2), even = n % 2 === 0 ? 0.5 : 0;
        const one = { ...base, x: item.x + Math.sign(dx) * k, y: item.y + Math.sign(dy) * k, ...(base.name && k ? { name: `${base.name}_${k + 1}` } : {}) };
        if (k === mid) one.light = { ...lit, strip: dx !== 0 ? n : [0, n], dx: (lit.dx || 0) + (dx !== 0 ? even * Math.sign(dx) : 0), dy: (lit.dy || 0) + (dy !== 0 ? even * Math.sign(dy) : 0) };
        else delete one.light;
        out.push(one);
        continue;
      }
      // with "every" the step is exact and the row may stop short of "to"; with "count" the copies are spread evenly
      const t = r.count !== undefined ? k / (n - 1) : span ? (k * r.every) / span : 0;
      out.push({ ...base, x: item.x + Math.round(dx * t), y: item.y + Math.round(dy * t), ...(base.name && k ? { name: `${base.name}_${k + 1}` } : {}) });
    }
  });
  return out;
}

/**
 * "states": { "alert": { ... } } describes the same place in another condition (night, red
 * alert, abandoned) as changes to the plan. `rmmz map build plan.json --state alert` builds
 * it. In a state, "rooms", "objects", "decor" and "events" are patches by name
 * ({ "bridge": { "ambient": "red_alert" } }; objects by tile name; null removes; an array
 * adds entries); everything else is merged over the plan ("light", "new", "mood").
 */
function applyState(bp, name) {
  const st = bp.states && bp.states[name];
  if (!st) throw new RmmzError(`The blueprint has no state "${name}". States: ${Object.keys(bp.states || {}).join(", ") || "none"}.`);
  const merge = (to, from) => {
    for (const [k, v] of Object.entries(from)) {
      if (v === null) delete to[k];
      else if (v && typeof v === "object" && !Array.isArray(v) && to[k] && typeof to[k] === "object" && !Array.isArray(to[k])) merge(to[k], v);
      else to[k] = v;
    }
  };
  const out = structuredClone(bp);
  delete out.states;
  for (const [key, value] of Object.entries(st)) {
    if (["rooms", "objects", "decor", "events", "doors"].includes(key)) {
      if (Array.isArray(value)) { out[key] = [...(out[key] || []), ...structuredClone(value)]; continue; }
      const gone = new Set();
      for (const [who, patch] of Object.entries(value)) {
        // "add": [ ... ] beside the changes by name: new entries for this state
        if (who === "add" && Array.isArray(patch)) { out[key] = [...(out[key] || []), ...structuredClone(patch)]; continue; }
        const hits = (out[key] || []).filter(e => e && (e.name === who || (key === "objects" && e.tile === who) || (key === "decor" && !e.name && (e.tile === who || e.sheet === who))));
        if (!hits.length) throw new RmmzError(`states.${name}.${key}: nothing in the plan is called "${who}" (${key === "objects" ? "objects are matched by tile name or name" : "by name"}).`);
        for (const e of hits) { if (patch === null) gone.add(e); else merge(e, structuredClone(patch)); }
      }
      if (gone.size) out[key] = out[key].filter(e => !gone.has(e));
    } else if (value && typeof value === "object" && !Array.isArray(value) && out[key] && typeof out[key] === "object" && !Array.isArray(out[key])) merge(out[key], structuredClone(value));
    else out[key] = structuredClone(value);
  }
  return out;
}

export function buildBlueprint(project, bp, { baseDir = ".", state = null } = {}) {
  if (state) bp = applyState(bp, state);
  else if (bp.states) bp = (({ states, ...rest }) => rest)(bp);
  if ((bp.objects || []).some(o => o && o.repeat !== undefined) || (bp.decor || []).some(o => o && o.repeat !== undefined)) {
    bp = { ...bp, objects: expandRepeats(bp.objects, "objects"), decor: expandRepeats(bp.decor, "decor") };
  }
  let rows = bp.rows;
  if ((!Array.isArray(rows) || !rows.length) && Array.isArray(bp.size)) rows = Array.from({ length: bp.size[1] }, () => " ".repeat(bp.size[0]));
  if (!Array.isArray(rows) || !rows.length) throw new RmmzError("Blueprint needs \"rows\" (an array of equal-length strings), or \"size\": [width, height] together with \"rooms\".");
  if (Array.isArray(bp.size) && (rows[0].length !== bp.size[0] || rows.length !== bp.size[1])) throw new RmmzError(`"size" is ${bp.size[0]}x${bp.size[1]} but "rows" are ${[...rows[0]].length}x${rows.length}.`);
  const cells = rows.map(r => [...r]);
  const width = cells[0].length;
  const height = cells.length;
  cells.forEach((r, y) => {
    if (r.length !== width) throw new RmmzError(`Blueprint row ${y} has ${r.length} cells; row 0 has ${width}. All rows must be the same length.`);
  });
  let tiles = {};
  if (bp.use) {
    const file = path.resolve(baseDir, bp.use);
    try {
      const shared = JSON.parse(fs.readFileSync(file, "utf8"));
      tiles = { ...(shared.tiles || shared) };
    } catch (e) {
      throw new RmmzError(`Cannot read tile names from ${file}: ${e.message}`);
    }
  }
  tiles = { ...tiles, ...(bp.tiles || {}) };
  const legend = bp.legend || {};
  const used = new Set(cells.flat());
  const undefinedSymbols = [...used].filter(s => !(s in legend) && s !== " ");
  if (undefinedSymbols.length) throw new RmmzError(`Blueprint uses symbol(s) with no legend entry: ${undefinedSymbols.map(s => JSON.stringify(s)).join(", ")}. (A space means an empty cell.)`);

  let mapId = bp.map;
  let created = false;
  if (mapId === undefined) {
    if (!bp.new) throw new RmmzError("Blueprint needs \"map\": <existing id> or \"new\": { name, tileset }.");
    // Re-running a blueprint with "new" rebuilds the map it created instead of adding another.
    const existing = bp.new.name ? project.mapInfos().find(i => i && i.name === bp.new.name) : null;
    if (existing && project.mapIds().includes(existing.id)) mapId = existing.id;
    else {
      mapId = createMap(project, { name: bp.new.name, parentId: bp.new.parent || 0, tilesetId: bp.new.tileset || 1, displayName: bp.new.displayName || "", width, height });
      created = true;
    }
  }
  const map = project.map(mapId);
  if (!created && bp.new && bp.new.tileset && bp.tileset === undefined) map.tilesetId = bp.new.tileset;
  if (bp.new && bp.new.displayName !== undefined) map.displayName = bp.new.displayName;
  if (bp.tileset) {
    if (!project.exists("tileset", bp.tileset)) throw new RmmzError(`Tileset #${bp.tileset} does not exist.`);
    map.tilesetId = bp.tileset;
  }
  const tileset = project.table("tileset")[map.tilesetId];
  if (map.width !== width || map.height !== height) resizeMap(map, width, height);
  const fresh = blankMap({ width, height });
  map.data = fresh.data;

  const warnings = [];
  // Fully transparent sheet tiles: skipped inside multi-tile objects (so they do not
  // sit on top of something and change its passability) and usable as invisible blockers.
  const art = tileset ? new TilesetArt(project, tileset) : null;
  const blankCache = new Map();
  const isBlank = id => {
    if (!art || !id || id >= TILE.A5) return false;
    if (blankCache.has(id)) return blankCache.get(id);
    let blank = false;
    try {
      const img = art.image(5 + Math.floor(id / 256));
      if (img) {
        const s = art.size;
        blank = img.isEmpty(((Math.floor(id / 128) % 2) * 8 + (id % 8)) * s, (Math.floor((id % 256) / 8) % 16) * s, s, s);
      }
    } catch {
      blank = false;
    }
    blankCache.set(id, blank);
    return blank;
  };
  void Image;
  const check = (t, layer, where) => {
    if (layer <= 1 && t.id && t.id < TILE.A5) warnings.push(`${where}: tile ${t.id} is a B-E tile on a ground layer; it will be hidden under nothing but cannot hold autotile borders. Use "object" for B-E tiles.`);
    if (layer >= 2 && t.id >= TILE.A5) warnings.push(`${where}: tile ${t.id} is an A tile on an upper layer; the editor only puts A tiles on the ground layers.`);
    if (t.id && tileset) {
      const slot = t.id >= TILE.A1 ? (autotileKind(t.id) < 16 ? 0 : autotileKind(t.id) < 48 ? 1 : autotileKind(t.id) < 80 ? 2 : 3) : t.id >= TILE.A5 ? 4 : 5 + Math.floor(t.id / 256);
      if (!tileset.tilesetNames[slot]) warnings.push(`${where}: tile ${t.id} belongs to sheet ${["A1", "A2", "A3", "A4", "A5", "B", "C", "D", "E"][slot]}, which tileset #${tileset.id} "${tileset.name}" does not have; it will be invisible.`);
    }
  };
  const seenWarn = new Set();
  const explicitShadow = new Set();
  const stamped = new Map(); // "x,y,z" -> symbol that put a multi-tile object there
  const notesEarly = [];
  const doorDecor = [];
  let doorEntry = null;

  // ---- passability declared by the blueprint -----------------------------
  if (bp.flags && tileset) {
    // The tileset is shared: remember how the other maps that use it walk now, to say
    // afterwards exactly what these flags changed for them.
    const walk = id => {
      const m = project.map(id);
      const cells = new Set();
      for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) if (passableMask(m, tileset.flags, x, y) !== 0) cells.add(`${x},${y}`);
      let cut = [];
      try {
        cut = reachability(project, id).unreachable.map(e => e.name || `#${e.id}`);
      } catch {
        /* a map that cannot be analysed is reported by validate */
      }
      return { cells, cut };
    };
    const sharing = project.mapIds().filter(id => id !== mapId && (() => { try { return project.map(id).tilesetId === tileset.id; } catch { return false; } })());
    const before = new Map(sharing.map(id => [id, walk(id)]));
    let anyChange = 0;
    for (const [what, list] of Object.entries(bp.flags)) {
      const ids = new Set();
      for (const item of [].concat(list)) {
        if (typeof item === "string" && /^\d+(\s*-\s*\d+)?$/.test(item)) parseTileList(item).forEach(id => ids.add(id));
        else {
          const t = resolveTile(item, tiles, `flags.${what}`);
          if (isAutotile(t.id)) parseTileList(String(t.id)).forEach(id => ids.add(id));
          else for (let dy = 0; dy < t.h; dy++) for (let dx = 0; dx < t.w; dx++) if (!isBlank(t.id + dx + dy * 8)) ids.add(t.id + dx + dy * 8);
        }
      }
      const changed = setTileFlags(project, tileset.id, [...ids], what);
      anyChange += changed;
      if (changed) {
        const others = flagImpact(project, tileset.id, [...ids]).filter(m => m.mapId !== mapId && m.tiles.length);
        notesEarly.push(`flags: ${changed} tile(s) set to "${what}" on tileset #${tileset.id}${others.length ? `; also affects ${others.map(m => `map #${m.mapId}`).join(", ")}` : ""}.`);
      }
    }
    if (anyChange) {
      for (const id of sharing) {
        const a = before.get(id);
        const b = walk(id);
        const closed = [...a.cells].filter(c => !b.cells.has(c));
        const opened = [...b.cells].filter(c => !a.cells.has(c));
        const lost = b.cut.filter(n => !a.cut.includes(n));
        if (!closed.length && !opened.length && !lost.length) continue;
        const some = l => l.slice(0, 6).map(c => `(${c})`).join(" ") + (l.length > 6 ? " ..." : "");
        const text = `flags changed how map #${id} "${project.nameOf("map", id)}" walks:${closed.length ? ` ${closed.length} tile(s) became blocked ${some(closed)};` : ""}${opened.length ? ` ${opened.length} became walkable ${some(opened)};` : ""}${lost.length ? ` now unreachable there: ${lost.join(", ")};` : ""} look at it with rmmz map check ${id}.`;
        (lost.length ? warnings : notesEarly).push(text);
      }
    }
  }

  // ---- rooms: ceiling everywhere, then wall face + floor per rectangle -----
  const putGround = (x, y, value, what, z = 0) => {
    const t = resolveTile(value, tiles, what);
    if (t) setTile(map, x, y, z, isAutotile(t.id) ? makeAutotileId(autotileKind(t.id), 0) : t.id);
  };
  if (bp.ceiling !== undefined) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) putGround(x, y, bp.ceiling, "ceiling");
  (bp.rooms || []).forEach((room, n) => {
    const label = `rooms[${n}]${room.name ? ` "${room.name}"` : ""}`;
    for (const k of ["x", "y", "w", "h"]) if (!Number.isInteger(room[k])) throw new RmmzError(`${label}: needs integer x, y, w, h (x,y = top-left of the wall face; h = wall rows + floor rows).`);
    if (room.floor === undefined) throw new RmmzError(`${label}: needs "floor".`);
    const wallHeight = room.wall === undefined ? 0 : room.wallHeight ?? 2;
    if (room.h <= wallHeight) throw new RmmzError(`${label}: h (${room.h}) must be larger than the wall height (${wallHeight}) to leave floor rows.`);
    if (!inBounds(map, room.x, room.y) || !inBounds(map, room.x + room.w - 1, room.y + room.h - 1)) throw new RmmzError(`${label}: (${room.x},${room.y}) ${room.w}x${room.h} does not fit inside the ${width}x${height} map.`);
    for (let y = room.y; y < room.y + room.h; y++) {
      for (let x = room.x; x < room.x + room.w; x++) {
        const face = y - room.y < wallHeight;
        putGround(x, y, face ? room.wall : room.floor, `${label}.${face ? "wall" : "floor"}`);
        setTile(map, x, y, 1, 0);
        if (!face && room.overlay !== undefined) putGround(x, y, room.overlay, `${label}.overlay`, 1);
        if (room.region !== undefined) setTile(map, x, y, 5, Number(room.region));
      }
    }
  });

  // ---- doors: carve the opening the way each kind of doorway is built ------
  const isWallFace = id => isAutotile(id) && autotileKind(id) >= 48 && autotileType(autotileKind(id)) === "wall";
  (bp.doors || []).forEach((door, n) => {
    const label = `doors[${n}]${door.name ? ` "${door.name}"` : ""}`;
    if (!Number.isInteger(door.x) || !Number.isInteger(door.y) || !inBounds(map, door.x, door.y)) throw new RmmzError(`${label}: needs x and y inside the map.`);
    const type = door.type || "bottom";
    if (type === "bottom") {
      // gap in the bottom wall, continued as a corridor to the map edge
      const w = door.width ?? 1;
      const floor = door.floor ?? (door.y > 0 ? getTile(map, door.x, door.y - 1, 0) : 0);
      if (!floor) throw new RmmzError(`${label}: give "floor", or put the door directly below a room's floor.`);
      for (let y = door.y; y < height; y++) for (let x = door.x; x < door.x + w && x < width; x++) putGround(x, y, floor, `${label}.floor`);
      if (door.mat !== undefined && door.y > 0) for (let x = door.x; x < door.x + w && x < width; x++) putGround(x, door.y - 1, door.mat, `${label}.mat`, 1);
      if (!doorEntry && door.y > 0) doorEntry = [door.x, door.y - 1];
    } else if (type === "side") {
      // opening in the divider between two rooms; the divider above it becomes a wall stub
      const h = door.height ?? 1;
      const floor = door.floor ?? (getTile(map, door.x - 1, door.y, 0) || getTile(map, door.x + 1, door.y, 0));
      if (!floor) throw new RmmzError(`${label}: give "floor", or put the door between two rooms.`);
      for (let y = door.y; y < door.y + h && y < height; y++) putGround(x0(door), y, floor, `${label}.floor`);
      for (let y = door.y - 1; y >= 0; y--) {
        const left = getTile(map, door.x - 1, y, 0);
        const right = getTile(map, door.x + 1, y, 0);
        const face = isWallFace(left) ? left : isWallFace(right) ? right : 0;
        if (!face) {
          if ((left && left < TILE.A3) || (right && right < TILE.A3)) continue; // beside floor rows the divider keeps its top
          break;
        }
        // Rooms that start at different rows: where one side is still floor, a wall face
        // in the divider would stand in that room's light and show it to the other room.
        const isFloor = t => t && t < TILE.A3;
        if (isFloor(left) || isFloor(right)) continue;
        setTile(map, door.x, y, 0, makeAutotileId(autotileKind(face), 0));
      }
    } else if (type === "back") {
      // door in a back wall into the room behind: the wall rows and the ceiling row become a dark passage
      if (door.floor === undefined) throw new RmmzError(`${label}: a back door needs "floor" (a dark walkable ground tile for the passage).`);
      let carved = 0;
      for (let k = 0; k < Math.max(1, door.width | 0 || 1); k++) {
        let col = 0;
        for (let y = door.y; y >= 0 && col < 8; y--) {
          if (getTile(map, door.x + k, y, 0) < TILE.A3) break; // reached the floor of the room behind
          putGround(door.x + k, y, door.floor, `${label}.floor`);
          col++;
        }
        carved = Math.max(carved, col);
      }
      if (!carved) throw new RmmzError(`${label}: (${door.x},${door.y}) is not a wall cell. Put a back door on the lower wall-face row of the front room.`);
    } else throw new RmmzError(`${label}: unknown type "${type}". Use bottom, side or back.`);
    if (door.sheet) {
      doorDecor.push({
        name: door.name || `door_${door.x}_${door.y}`, x: door.x, y: door.y, sheet: door.sheet, index: door.index ?? 0, direction: door.direction ?? 2,
        pattern: door.pattern ?? 0, priority: door.priority ?? (type === "back" ? "below" : "same"), through: door.through ?? type === "back", block: false,
      });
    }
  });
  function x0(door) {
    return door.x;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sym = cells[y][x];
      if (sym === " ") continue;
      const def = legend[sym];
      if (typeof def !== "object" || def === null) throw new RmmzError(`Legend entry ${JSON.stringify(sym)} must be an object such as { "ground": 2816 }.`);
      for (const [key, value] of Object.entries(def)) {
        if (key === "region") {
          setTile(map, x, y, 5, Number(value));
          continue;
        }
        if (key === "shadow") {
          setTile(map, x, y, 4, Number(value));
          explicitShadow.add(`${x},${y}`);
          continue;
        }
        if (!(key in LAYERS)) throw new RmmzError(`Legend entry ${JSON.stringify(sym)}: unknown layer "${key}". Use ground, overlay, object, top, region.`);
        const z = LAYERS[key];
        const t = resolveTile(value, tiles, `legend ${JSON.stringify(sym)}.${key}`);
        if (!t) continue;
        const wk = `${sym}.${key}`;
        if (!seenWarn.has(wk)) {
          seenWarn.add(wk);
          check(t, z, `legend ${JSON.stringify(sym)}.${key}`);
        }
        if (t.w > 1 || t.h > 1) {
          if (isAutotile(t.id)) throw new RmmzError(`Legend ${JSON.stringify(sym)}: autotiles cannot be multi-tile objects.`);
          if ((t.id % 8) + t.w > 8) throw new RmmzError(`Legend ${JSON.stringify(sym)}: object ${t.id} is ${t.w} wide but starts in column ${t.id % 8} of its 8-column sheet half; it would wrap. Check the id on the catalog sheet.`);
        }
        for (let dy = 0; dy < t.h; dy++) {
          for (let dx = 0; dx < t.w; dx++) {
            if (!inBounds(map, x + dx, y + dy)) throw new RmmzError(`Object from ${JSON.stringify(sym)} at (${x},${y}) is ${t.w}x${t.h} and runs off the map.`);
            const id = isAutotile(t.id) ? makeAutotileId(autotileKind(t.id), 0) : t.id + dx + dy * 8;
            if ((dx || dy) && isBlank(id)) continue;
            const key2 = `${x + dx},${y + dy},${z}`;
            if ((dx || dy) && stamped.has(key2)) throw new RmmzError(`Objects from ${JSON.stringify(stamped.get(key2))} and ${JSON.stringify(sym)} overlap at (${x + dx},${y + dy}) on the same layer.`);
            if (dx || dy) stamped.set(key2, sym);
            else if (stamped.has(key2)) throw new RmmzError(`Cell (${x},${y}) is covered by a multi-tile object from ${JSON.stringify(stamped.get(key2))} and also defines "${key}". Put one of them on "top".`);
            setTile(map, x + dx, y + dy, z, id);
          }
        }
      }
    }
  }
  // Objects by coordinate: the readable way to furnish a room. Each entry is
  // { tile, x, y, layer } with layer "object" (default), "top" or "overlay".
  const problems = [];
  const carriers = [];      // invisible events that carry the moving light of an object tile
  const decorLights = [];   // lights and windows declared on the thing that emits them
  const decorWindows = [];
  const occupied = new Map(); // "x,y,z" -> description of what is there
  for (const [key, sym] of stamped) occupied.set(key, `legend ${JSON.stringify(sym)}`);
  (bp.objects || []).forEach((o, n) => {
    const label = `objects[${n}] ${JSON.stringify(o.tile)} at (${o.x},${o.y})`;
    let t;
    try {
      t = resolveTile(o.tile, tiles, `objects[${n}].tile`);
    } catch (e) {
      problems.push(e.message);
      return;
    }
    const layerName = o.layer || "object";
    if (!(layerName in LAYERS)) return problems.push(`${label}: unknown layer "${layerName}". Use object, top or overlay.`);
    const z = LAYERS[layerName];
    if (!t || !Number.isInteger(o.x) || !Number.isInteger(o.y)) return problems.push(`${label}: needs integer x and y and a tile.`);
    if ((t.w > 1 || t.h > 1) && (t.id % 8) + t.w > 8) return problems.push(`${label}: ${t.w} wide but starts in column ${t.id % 8} of its 8-column sheet half; it would wrap.`);
    if (!inBounds(map, o.x, o.y) || !inBounds(map, o.x + t.w - 1, o.y + t.h - 1)) return problems.push(`${label}: a ${t.w}x${t.h} object does not fit inside the ${width}x${height} map there.`);
    if (o.light) {
      // a sign, a screen, a lit shop window: the light starts at the middle of the object
      const l = typeof o.light === "object" ? o.light : { color: o.light === true ? "warm" : o.light };
      // a screen, a sign, a tube two or more tiles long is a line of light, not a point
      const wide = l.strip === undefined && !l.cone && (t.w >= 2 || (t.h >= 3 && l.lift === undefined)) ? (t.w >= t.h ? [t.w - 1, 0] : [0, t.h - 1]) : l.strip;
      if (l.flicker || l.pulse || l.blink) {
        // the tile is baked and steady: the game needs an event to animate, so one with no picture stands on it
        const cx = o.x + t.w / 2, cy = o.y + t.h / 2, ix = Math.floor(cx), iy = Math.floor(cy);
        const off = [cx - ix - 0.5, cy - iy - 0.5];
        carriers.push({ name: `${typeof o.tile === "string" ? o.tile : "object"}_light_${o.x}_${o.y}`, x: ix, y: iy, carrier: true, through: true, priority: "below", kind: String(o.tile),
          light: { ...l, strip: wide, dx: (l.dx || 0) + off[0], dy: (l.dy || 0) + off[1], halo: l.lift !== undefined ? undefined : (l.halo ? [l.halo[0] + off[0], l.halo[1] + off[1]] : off) } });
      } else {
        const glass = /win|glass|pane/i.test(String(o.tile)) ? artLuminance(project, tileset, t) : 255;
        const pane = l.pane ?? (glass < 190 ? 0.4 + 0.4 * (1 - glass / 190) : 0);
        decorLights.push({ ...emitterLight({ ...l, strip: wide }, o.x + t.w / 2, o.y + t.h / 2), kind: String(o.tile), pane: pane === true ? 0.6 : Number(pane) || 0, paneBox: [o.x, o.y, t.w, t.h], paneMask: pane ? glassMask(project, tileset, t) : null });
      }
    }
    if (o.window) {
      const w = typeof o.window === "object" ? o.window : {};
      decorWindows.push({ ...w, x: o.x, y: o.y + t.h - 1, width: w.width ?? t.w, cells: [o.x, o.y, t.w, t.h] });
    }
    const wk = `obj.${t.id}.${z}`;
    if (!seenWarn.has(wk)) {
      seenWarn.add(wk);
      check(t, z, label);
    }
    for (let dy = 0; dy < t.h; dy++) {
      for (let dx = 0; dx < t.w; dx++) {
        const cx = o.x + dx;
        const cy = o.y + dy;
        if ((dx || dy) && !isAutotile(t.id) && isBlank(t.id + dx + dy * 8)) continue;
        const key = `${cx},${cy},${z}`;
        const there = occupied.get(key) || (getTile(map, cx, cy, z) ? "a legend tile" : null);
        if (there && z >= 2) {
          problems.push(`${label}: cell (${cx},${cy}) already holds ${there} on layer "${layerName}". Move it, or put this one on "${layerName === "top" ? "object" : "top"}".`);
          continue;
        }
        occupied.set(key, label);
        setTile(map, cx, cy, z, isAutotile(t.id) ? makeAutotileId(autotileKind(t.id), 0) : t.id + dx + dy * 8);
      }
    }
  });
  if (problems.length) throw new RmmzError(`Blueprint has ${problems.length} placement problem(s):\n  ` + problems.slice(0, 20).join("\n  ") + (problems.length > 20 ? `\n  ... ${problems.length - 20} more` : ""));

  // A walkable tile on top of a blocked one makes the cell walkable: passability is
  // decided by the topmost tile that is not "star".
  if (tileset) {
    const f = tileset.flags;
    const holes = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const ground = getTile(map, x, y, 0);
        if (!ground || ((f[ground] | 0) & 0x0f) !== 0x0f) continue;
        for (const z of [3, 2, 1]) {
          const id = getTile(map, x, y, z);
          if (!id || (f[id] | 0) & 0x10) continue;
          if (((f[id] | 0) & 0x0f) === 0) holes.push({ x, y, id });
          break;
        }
      }
    }
    if (holes.length) {
      const ids = [...new Set(holes.map(h => h.id))].sort((a, b) => a - b);
      warnings.push(`${holes.length} blocked cell(s) became walkable because a walkable object tile sits on top (e.g. at ${holes.slice(0, 4).map(h => `(${h.x},${h.y})`).join(", ")}). Tiles involved: ${ids.join(",")}. Flag the ones that are only ever wall-mounted "star" (rmmz tileset flag ${tileset.id} star <ids>), and anything that also stands on floors (furniture, machines, facade pieces) "block", which is just as good on a wall cell.`);
    }
  }

  for (const [region, rects] of Object.entries(bp.regions || {})) {
    for (const [x0, y0, x1, y1] of rects) {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) setTile(map, x, y, 5, Number(region));
    }
  }
  for (let z = 0; z < 4; z++) reshapeAutotiles(map, z);
  // the editor's wall shadows fall to the right of every wall whatever the hour: with a sun
  // direction they would put a second shadow on the wrong side
  const shadows = bp.shadows === false || (bp.shadows === undefined && bp.light) ? 0 : autoShadows(map, explicitShadow);

  const notes = [];
  let blockerUsed = null;
  const blockerTile = () => {
    if (blockerUsed) return blockerUsed;
    if (!art) return null;
    // the last fully transparent tile of the last B-E sheet: the least likely to be part of an object
    for (let slot = 8; slot >= 5 && !blockerUsed; slot--) {
      if (!tileset.tilesetNames[slot]) continue;
      const base = (slot - 5) * 256;
      for (let id = base + 255; id > base; id--) {
        if (isBlank(id)) {
          blockerUsed = id;
          break;
        }
      }
    }
    if (!blockerUsed) {
      // No blank tile in its sheets (the stock tilesets are packed full): give the tileset a
      // transparent sheet of our own in a free slot and block with a tile of that.
      const slot = [8, 7, 6, 5].find(k => !tileset.tilesetNames[k]);
      if (slot !== undefined) {
        const size = art.size * 16;
        const blank = new Image(size, size);
        project.pendingImages = project.pendingImages || new Map();
        project.pendingImages.set("img/tilesets/RMMZ_Blank.png", blank);
        tileset.tilesetNames[slot] = "RMMZ_Blank";
        art._images[slot] = blank;
        blockerUsed = (slot - 5) * 256 + 255;
        project.markDirty("Tilesets");
        notes.push(`Tileset #${tileset.id} had no transparent tile to put under solid decoration, so an empty sheet (img/tilesets/RMMZ_Blank.png) was added in its free slot ${"ABCDE"[slot - 4]}.`);
      }
    }
    if (blockerUsed && ((tileset.flags[blockerUsed] | 0) & 0x1f) !== 0x0f) {
      tileset.flags[blockerUsed] = ((tileset.flags[blockerUsed] | 0) & ~0x10) | 0x0f;
      project.markDirty("Tilesets");
      notes.push(`Tile ${blockerUsed} (fully transparent) is now flagged block on tileset #${tileset.id} and is used as the invisible blocker under solid decoration.`);
    }
    return blockerUsed;
  };
  // drop blockers left by a previous build (tiles were wiped above; this is for clarity)

  // decoration events
  let removed = 0;
  for (let i = 1; i < map.events.length; i++) {
    if (map.events[i] && (String(map.events[i].note || "").includes(DECOR_TAG) || String(map.events[i].note || "").includes(EVENT_TAG))) {
      map.events[i] = null;
      removed++;
    }
  }
  while (map.events.length > 1 && map.events[map.events.length - 1] === null) map.events.pop();
  const decor = [];
  const sheetInfo = new Map();
  const expanded = [];
  // ---- "on": rest a small object on the furniture in its cell ----------------
  // The furniture's drawn pixels in that cell give where its top surface is; the
  // object's own drawn pixels give where its base is. The difference is an offset.
  const ts = project.system.tileSize || 48;
  // tile id -> the multi-tile piece it belongs to (from "tiles"), so that a table two
  // tiles deep is measured as one table and not as two unrelated cells
  const pieceOf = new Map();
  for (const v of Object.values(tiles || {})) {
    if (!v || typeof v !== "object" || !Number.isInteger(v.id) || v.id >= TILE.A1) continue;
    const w = v.w ?? 1, h = v.h ?? 1;
    if (w === 1 && h === 1 && !Number.isFinite(v.surface)) continue;
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) {
      const key = v.id + dx + dy * 8;
      pieceOf.set(key, [...(pieceOf.get(key) || []), { id: v.id, w, h, dx, dy, surface: v.surface }]);
    }
  }
  let restArt = null;
  let rested = 0;
  const restOn = d => {
    const label = `decor "${d.name || d.sheet || d.tile}"`;
    if (!tileset) return null;
    restArt = restArt || new TilesetArt(project, tileset);
    const cell = new Image(ts, ts);
    let declared;
    let any = false;
    let piece = null;
    for (const z of [0, 1, 2, 3]) {
      const id = getTile(map, d.x, d.y, z);
      if (!id || isBlank(id)) continue;
      // ground does not count as furniture, except table autotiles (the counter flag)
      if (z < 2 && !((tileset.flags[id] | 0) & 0x80)) continue;
      restArt.draw(cell, id, 0, 0);
      any = true;
      // a tile id can sit inside several named pieces: the one meant is the one whose
      // other cells are really on the map around it
      for (const cand of pieceOf.get(id) || []) {
        let whole = true;
        for (let py = 0; py < cand.h && whole; py++) for (let px = 0; px < cand.w && whole; px++) {
          const want = cand.id + px + py * 8;
          if (isBlank(want)) continue;
          const cx = d.x - cand.dx + px, cy = d.y - cand.dy + py;
          whole = inBounds(map, cx, cy) && (getTile(map, cx, cy, 2) === want || getTile(map, cx, cy, 3) === want);
        }
        if (whole && (!piece || cand.w * cand.h > piece.w * piece.h)) piece = cand;
      }
    }
    const fb = any ? cell.bounds(0, 0, ts, ts) : null;
    if (fb && piece) {
      // vertical extent of the whole piece, expressed in this cell's coordinates
      const whole = new Image(piece.w * ts, piece.h * ts);
      for (let py = 0; py < piece.h; py++) for (let px = 0; px < piece.w; px++) restArt.draw(whole, piece.id + px + py * 8, px * ts, py * ts);
      const wb = whole.bounds(0, 0, whole.width, whole.height);
      if (wb) {
        const top = wb.y - piece.dy * ts;
        declared = Number.isFinite(piece.surface) ? piece.surface - piece.dy * ts : top + Math.round(wb.h * 0.45);
      }
    }
    if (!fb) {
      warnings.push(`${label}: "on" needs a piece of furniture (an object tile or a table autotile) in cell (${d.x},${d.y}); nothing is drawn there, so it was left on the grid.`);
      return null;
    }
    const opt = typeof d.on === "object" ? d.on : {};
    const at = typeof d.on === "string" ? ({ left: -1, center: 0, right: 1 }[d.on] ?? 0) : Number(opt.at) || 0;
    // where things rest, in pixels from the top of the cell: declared, or a little under
    // half-way down the drawn part (the top face of furniture seen from above and in front)
    const surface = Number.isFinite(opt.surface) ? opt.surface : declared !== undefined ? declared : fb.y + Math.round(fb.h * 0.45);
    let box; // the object's drawn pixels, in pixels relative to the cell
    if (d.sheet) {
      try {
        if (!sheetInfo.has(d.sheet)) sheetInfo.set(d.sheet, characterInfo(project, d.sheet));
      } catch (e) {
        warnings.push(`${label}: ${e.message}`);
        return null;
      }
      const dir = { down: 2, left: 4, right: 6, up: 8 }[d.direction] ?? d.direction ?? 2;
      const row = sheetInfo.get(d.sheet).rows.find(r => r.index === (d.index ?? 0) && r.direction === dir);
      if (!row) return null;
      box = { l: row.left * ts, r: row.right * ts, b: row.bottom * ts };
    } else {
      const t = resolveTile(d.tile, tiles, "decor.tile");
      const img = new Image(ts, ts);
      restArt.draw(img, t.id, 0, 0);
      const b = img.bounds(0, 0, ts, ts);
      if (!b) return null;
      box = { l: b.x, r: b.x + b.w, b: b.y + b.h };
    }
    const room = Math.max(0, (fb.w - (box.r - box.l)) / 2);
    rested++;
    return [Math.round(fb.x + fb.w / 2 - (box.l + box.r) / 2 + at * room), Math.round(surface - box.b)];
  };
  for (const raw of [...doorDecor, ...carriers, ...(bp.decor || [])]) {
    const d = { ...raw };
    // "center": [x, y] places the event so that the drawn art is centred on that cell
    if (Array.isArray(d.center) && d.sheet) {
      try {
        if (!sheetInfo.has(d.sheet)) sheetInfo.set(d.sheet, characterInfo(project, d.sheet));
        const dir = { down: 2, left: 4, right: 6, up: 8 }[d.direction] ?? d.direction ?? 2;
        const row = sheetInfo.get(d.sheet).rows.find(r => r.index === (d.index ?? 0) && r.direction === dir);
        if (row) {
          d.x = Math.round(d.center[0] + 0.5 - (row.left + row.right) / 2);
          d.y = Math.round(d.center[1] + 0.5 - (row.top + row.bottom) / 2);
        } else warnings.push(`decor "${d.name || d.sheet}": that row of the sheet is empty, "center" ignored.`);
      } catch (e) {
        warnings.push(`decor "${d.name || d.sheet}": ${e.message}`);
      }
      if (d.x === undefined) [d.x, d.y] = d.center;
    }
    if (d.on && Number.isInteger(d.x) && Number.isInteger(d.y) && inBounds(map, d.x, d.y)) {
      const o = restOn(d);
      if (o) {
        d.offset = [o[0] + (d.offset?.[0] ?? 0), o[1] + (d.offset?.[1] ?? 0)];
        // it is part of the furniture now: it must not block or open the cell by itself
        d.through = d.through ?? true;
        d.block = d.block ?? false;
      }
    }
    // "strength": n stacks n copies; one soft glow sprite is often too faint to read as light
    const copies = Math.max(1, Math.min(4, Number(d.strength) || 1));
    for (let k = 0; k < copies; k++) expanded.push(k ? { ...d, name: `${d.name || d.sheet}_${k + 1}`, light: undefined } : d);
  }
  for (const d of expanded) {
    if (!Number.isInteger(d.x) || !Number.isInteger(d.y) || !inBounds(map, d.x, d.y)) throw new RmmzError(`decor "${d.name || d.sheet}": position (${d.x},${d.y}) is outside the ${width}x${height} map.`);
    if (!d.sheet && !d.tile && !d.carrier) throw new RmmzError(`decor at (${d.x},${d.y}) needs "sheet" (a file in img/characters) or "tile" (a tile id).`);
    if (d.sheet && !fs.existsSync(project.path("img", "characters", d.sheet + ".png"))) warnings.push(`decor "${d.name || d.sheet}": img/characters/${d.sheet}.png does not exist.`);
    const tile = d.tile !== undefined ? resolveTile(d.tile, tiles, "decor.tile") : null;
    if (tile && (tile.w > 1 || tile.h > 1)) throw new RmmzError(`decor "${d.name || d.tile}": "${d.tile}" is ${tile.w}x${tile.h} tiles, and a decoration event shows a single tile. Place it under "objects", and give the decoration that carries its moving light one tile of it or a sheet.`);
    const ev = {
      id: 0, name: d.name || `decor_${d.sheet || d.tile}`, x: d.x, y: d.y,
      note: DECOR_TAG + (Array.isArray(d.offset) ? ` <offset:${Math.round(d.offset[0])},${Math.round(d.offset[1])}>` : "") + (d.note ? " " + d.note : ""),
      pages: [page({
        image: tile ? { tileId: tile.id } : { characterName: d.sheet || "", characterIndex: d.index ?? 0, direction: d.direction ?? 2, pattern: d.pattern ?? 0 },
        priority: d.priority ?? "same", through: !!d.through, stepAnime: !!d.stepAnime, walkAnime: false,
        // "animate": "directions" is for sheets whose animation runs down the four direction
        // rows instead of across the three patterns: the object keeps turning.
        directionFix: d.animate === "directions" ? false : d.directionFix ?? true,
        ...(d.moveRoute ? { moveType: "custom", moveRoute: route(d.moveRoute, { repeat: true }) } : {}),
        // Blend mode and opacity are character state, not page data: set by a route.
        ...(!d.moveRoute && (d.blend !== undefined || d.opacity !== undefined || d.animate === "directions")
          ? { moveType: "custom", moveFrequency: 5, moveRoute: route([
              ...(d.blend !== undefined ? [{ code: 43, parameters: [BLEND[d.blend] ?? Number(d.blend) ?? 0] }] : []),
              ...(d.opacity !== undefined ? [{ code: 42, parameters: [Number(d.opacity)] }] : []),
              ...(d.animate === "directions" ? [16, 17, 18, 19].flatMap(c => [{ code: c, parameters: [] }, { code: 15, parameters: [d.animateWait ?? 8] }]) : []),
            ], { repeat: d.animate === "directions", wait: false }) }
          : {}),
      })],
    };
    if (d.light) {
      const l = typeof d.light === "object" ? d.light : { color: d.light === true ? "warm" : d.light };
      const at = Array.isArray(d.center) ? d.center : [d.x, d.y];
      // a flame: most of it is baked (walls stop it), a small live glow on the event flickers on top
      // A light that moves (a flame, a beacon, an alarm) is partly baked and partly live: the
      // baked pool stays, a glow on the event trembles, breathes or goes on and off over it.
      const live = l.flicker ? "flicker" : l.pulse ? "pulse" : l.blink ? "blink" : null;
      if (!/<lit>/.test(ev.note || "")) ev.note = (ev.note ? ev.note + " " : "") + "<lit>";
      let bakedShare = 1;
      if (live) {
        const f = typeof l[live] === "object" ? l[live] : {};
        const strength = Math.max(0.05, Math.min(1, f.strength ?? (live === "flicker" ? 0.35 : live === "pulse" ? 0.55 : 0.9)));
        ev.note += ` <light:${Math.round((f.radius ?? (l.radius || 4) * (live === "flicker" ? 0.55 : live === "pulse" ? 1 : 1.3)) * 10) / 10},${lightHex(l.color, `decor "${d.name || ev.name}" light.color`)},${live},${strength}>`;
        // the more of the light is live, the less of it is baked: an alarm that is off is nearly dark
        // (an alarm that blinks is almost all live: its pool comes and goes in the game)
        bakedShare = live === "flicker" ? 0.9 : live === "pulse" ? 0.6 : 0.2;
      }
      const ex = at[0] + (Number.isInteger(at[0]) ? 0.5 : 0), ey = at[1] + (Number.isInteger(at[1]) ? 0.5 : 0);
      const made = emitterLight({ ...l, intensity: (l.intensity ?? 1) * bakedShare }, ex, ey);
      // The halo belongs on what is drawn, and sprites are often drawn above their cell (a
      // tank two tiles tall, a monitor stood on a bench, a lamp on a post): on the middle
      // of the art, or near the top of something tall and thin.
      if (l.halo) {
        if (!Array.isArray(l.halo)) throw new RmmzError(`decor "${d.name || ev.name}" light.halo: [dx, dy] in tiles from the middle of its cell.`);
        made.hx = ex + Number(l.halo[0] || 0); made.hy = ey + Number(l.halo[1] || 0);
      } else if (l.halo === undefined && l.lift === undefined && d.sheet) {
        try {
          if (!sheetInfo.has(d.sheet)) sheetInfo.set(d.sheet, characterInfo(project, d.sheet));
          const dir = { down: 2, left: 4, right: 6, up: 8 }[d.direction] ?? d.direction ?? 2;
          const row = sheetInfo.get(d.sheet).rows.find(r => r.index === (d.index ?? 0) && r.direction === dir);
          if (row) {
            const px = Array.isArray(d.offset) ? d.offset : [0, 0];
            const tall = row.bottom - row.top > 2.3 && row.right - row.left < 1.6;
            made.hx = d.x + (row.left + row.right) / 2 + px[0] / ts;
            made.hy = d.y + (tall ? row.top + 0.45 : (row.top + row.bottom) / 2) + px[1] / ts;
          }
        } catch { /* a missing sheet is reported elsewhere */ }
      }
      if (live) { made.live = true; made.liveGain = 1 / bakedShare; made.eventRef = ev; }
      decorLights.push({ ...made, kind: String(d.kind || (d.sheet ? d.sheet + ":" + (d.index ?? 0) : d.tile)) });
    }
    if (d.window) {
      // a window on a wall: its light falls on the floor below
      const w = typeof d.window === "object" ? d.window : {};
      const fw = d.footprint ? d.footprint[0] : 1;
      decorWindows.push({ ...w, x: d.x - Math.floor((fw - 1) / 2), y: d.y, width: w.width ?? fw });
    }
    ev.id = addEvent(map, ev); // (the map keeps a copy: the id is how to find it again)
    decor.push({ id: ev.id, name: ev.name, x: d.x, y: d.y });
    // A solid object should block. Events alone do not guarantee it: pixel-movement
    // plugins give them a collider smaller than the tile, and big objects cover several
    // tiles. An invisible blocked tile under the footprint works everywhere.
    const solid = d.block ?? ((d.priority ?? "same") === "same" && !d.through);
    if (solid && tileset) {
      const [fw, fh] = d.footprint || [1, 1];
      for (let fy = 0; fy < fh; fy++) {
        for (let fx = 0; fx < fw; fx++) {
          const cx = d.x - Math.floor((fw - 1) / 2) + fx;
          const cy = d.y - fy;
          if (!inBounds(map, cx, cy) || passableMask(map, tileset.flags, cx, cy) === 0) continue;
          const blocker = blockerTile();
          if (!blocker) {
            if (!warnings.some(w => /no fully transparent tile/.test(w))) warnings.push(`Solid decoration cannot be backed by a blocker: tileset #${tileset.id} has no fully transparent tile in its B-E sheets. Block the cells with a blocked tile yourself.`);
            continue;
          }
          const z = !getTile(map, cx, cy, 3) ? 3 : !getTile(map, cx, cy, 2) ? 2 : -1;
          if (z < 0) warnings.push(`decor "${ev.name}": cell (${cx},${cy}) has both object layers in use and stays walkable; move an object or mark one of them block.`);
          else setTile(map, cx, cy, z, blocker);
        }
      }
    }
  }
  // ---- simple interactive events declared in the blueprint ---------------
  for (const [n, e] of (bp.events || []).entries()) {
    const label = `events[${n}]${e.name ? ` "${e.name}"` : ""}`;
    if (!e.name) throw new RmmzError(`${label}: needs a "name" (it is how a rebuild finds it, and how a playtest script can refer to it).`);
    if (!Number.isInteger(e.x) || !Number.isInteger(e.y) || !inBounds(map, e.x, e.y)) throw new RmmzError(`${label}: position (${e.x},${e.y}) is outside the ${width}x${height} map.`);
    if (e.sheet && !fs.existsSync(project.path("img", "characters", e.sheet + ".png"))) warnings.push(`${label}: img/characters/${e.sheet}.png does not exist.`);
    const b = new EventBuilder();
    if (e.se) b.se(e.se);
    for (const m of [].concat(e.text ?? [])) b.text(String(m), { name: e.speaker || "" });
    // "switches" / "variables" / "commonEvent": by id or by name, run before the transfer.
    // This is how a door tells a project-wide system (a clock, a quest) what happened.
    const idOf = (kind, key, names) => {
      if (/^\d+$/.test(String(key))) return Number(key);
      const found = names.findIndex(n => n === key);
      if (found < 1) throw new RmmzError(`${label}: there is no ${kind} named ${JSON.stringify(key)}.`);
      return found;
    };
    for (const [k, v] of Object.entries(e.switches || {})) b.switch(idOf("switch", k, project.system.switches), !!v);
    for (const [k, v] of Object.entries(e.variables || {})) b.variable(idOf("variable", k, project.system.variables), "=", v);
    for (const ce of [].concat(e.commonEvent ?? [])) b.commonEvent(idOf("common event", ce, project.table("commonEvent").map(c => (c ? c.name : null))));
    if (Array.isArray(e.transferTo)) {
      // the map's mood (tint, weather) would follow the player out: undo it on the way
      if (bp.mood && e.resetMood !== false) {
        if (bp.mood.tint) b.tint([0, 0, 0, 0], 1, false);
        if (bp.mood.weather && bp.mood.weather !== "none") b.weather("none", 0, 1);
      }
      b.transfer(e.transferTo[0], e.transferTo[1], e.transferTo[2], { direction: e.transferTo[3] ?? "retain" });
    }
    if (Array.isArray(e.commands)) b.raw(e.commands);
    if (!e.text && !e.transferTo && !e.commands && !e.switches && !e.variables && e.commonEvent === undefined) warnings.push(`${label}: has no "text", "transferTo" or "commands"; it does nothing when used.`);
    const ev = {
      id: 0, name: e.name, x: e.x, y: e.y,
      note: EVENT_TAG + (Array.isArray(e.offset) ? ` <offset:${Math.round(e.offset[0])},${Math.round(e.offset[1])}>` : "") + (e.note ? " " + e.note : ""),
      pages: [page({
        image: e.sheet ? { characterName: e.sheet, characterIndex: e.index ?? 0, direction: e.direction ?? 2, pattern: e.pattern ?? 1 } : undefined,
        priority: e.priority ?? (e.sheet ? "same" : "below"), trigger: e.trigger ?? "action", through: !!e.through,
        directionFix: e.directionFix ?? /^[!$]*!/.test(String(e.sheet || "").split("/").pop()), stepAnime: !!e.stepAnime, list: b,
      })],
    };
    decor.push({ id: addEvent(map, ev), name: e.name, x: e.x, y: e.y, interactive: true });
  }
  notes.push(...notesEarly);
  if (rested) notes.push(`${rested} object(s) placed with "on" were aligned to the furniture under them. Check them on the render: if one floats or sinks, give the furniture a "surface" (pixels from the top of its cell to where things rest) in "tiles", or the object "on": { "surface": n }.`);
  if ((rested || [...(bp.decor || []), ...(bp.events || [])].some(d => Array.isArray(d.offset))) && !project.plugins.some(p => p.name === OFFSET_PLUGIN && p.status)) {
    warnings.push(`"offset" is written to the event notes, but the game only applies it with the helper plugin: rmmz plugin helper ${OFFSET_PLUGIN}. Until then those objects sit on the grid.`);
  }
  // ---- layout: a line of the same thing that stops and starts ----------------------------
  // A strip of light, a kerb, a row of tiles laid along a floor is one line. One- and
  // two-cell gaps in it, with nothing there that explains them, read as a mistake.
  {
    const lines = new Map(); // "tile|h|row" or "tile|v|col" -> positions along the line
    for (const o of bp.objects || []) {
      if (!o || !Number.isInteger(o.x) || !Number.isInteger(o.y)) continue;
      let t; try { t = resolveTile(o.tile, tiles, "objects.tile"); } catch { continue; }
      if (!t || t.w > 1 || t.h > 1) continue;
      for (const [dir, key, pos] of [["h", o.y, o.x], ["v", o.x, o.y]]) {
        const k = `${o.tile}|${dir}|${key}`;
        (lines.get(k) || lines.set(k, []).get(k)).push(pos);
      }
    }
    const broken = [];
    for (const [k, list] of lines) {
      const [tile, dir, key] = k.split("|");
      const at = [...new Set(list)].sort((a, b) => a - b);
      if (at.length < 5) continue;
      // only a line: most of its cells touch the next one
      let touching = 0;
      for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] === 1) touching++;
      if (touching < at.length * 0.5) continue;
      const gaps = [];
      for (let i = 1; i < at.length; i++) {
        const gap = at[i] - at[i - 1] - 1;
        if (gap < 1 || gap > 2) continue;
        // a gap is explained by something standing in it or by a way through beside it (a door, a crossing)
        let explained = false;
        for (let g = at[i - 1] + 1; g < at[i] && !explained; g++) {
          const x = dir === "h" ? g : Number(key), y = dir === "h" ? Number(key) : g;
          if (getTile(map, x, y, 2) || getTile(map, x, y, 3) || getTile(map, x, y, 1)) explained = true; // something else lies or stands there
          if (map.events.some(e => e && Math.abs(e.x - x) + Math.abs(e.y - y) <= 1 && /door|gate/i.test(e.name + " " + (e.pages[0] ? e.pages[0].image.characterName : "")))) explained = true;
        }
        if (!explained) gaps.push(dir === "h" ? `(${at[i - 1] + 1},${key})` : `(${key},${at[i - 1] + 1})`);
      }
      if (gaps.length >= 2) broken.push(`"${tile}" along ${dir === "h" ? "row" : "column"} ${key}: ${gaps.length} gaps, at ${gaps.slice(0, 4).join(", ")}${gaps.length > 4 ? ", ..." : ""}`);
    }
    // the same fault inside the art: a line tile whose drawing stops short of its cell's edges
    const dashed = [];
    if (tileset) {
      const seenTiles = new Set();
      for (const [k, list] of lines) {
        const [tile, dir] = k.split("|");
        const at = [...new Set(list)].sort((a, b) => a - b);
        let touching = 0;
        for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] === 1) touching++;
        if (touching < 4 || seenTiles.has(tile + dir)) continue;
        seenTiles.add(tile + dir);
        try {
          const t = resolveTile(tile, tiles, "objects.tile");
          const art = new TilesetArt(project, tileset), ts = art.size, cellImg = new Image(ts, ts);
          art.draw(cellImg, t.id, 0, 0);
          // how far the drawing reaches along the line, and whether it is a line at all (thin across it)
          let lo = ts, hi = -1, thick = 0;
          const across = new Uint8Array(ts);
          for (let y = 0; y < ts; y++) for (let x = 0; x < ts; x++) if (cellImg.data[(y * ts + x) * 4 + 3] > 96) { const a = dir === "h" ? x : y, c = dir === "h" ? y : x; if (a < lo) lo = a; if (a > hi) hi = a; across[c] = 1; }
          for (let c = 0; c < ts; c++) thick += across[c];
          if (hi >= 0 && thick <= ts * 0.5 && (lo > ts * 0.08 || hi < ts * 0.92 - 1)) dashed.push(`"${tile}" (its drawing covers ${Math.round(((hi - lo + 1) / ts) * 100)}% of the cell ${dir === "h" ? "from left to right" : "from top to bottom"})`);
        } catch { /* art that cannot be read is not judged */ }
      }
    }
    if (dashed.length) warnings.push(`A line laid with a tile that does not reach the edges of its cell: ${dashed.slice(0, 3).join("; ")}. Laid cell after cell it draws a dashed line, not a continuous one. Pick a tile whose line runs edge to edge (look at three of them side by side in the catalog picture), or accept the dashes as the design.`);
    if (broken.length) warnings.push(`A line that stops and starts for no visible reason: ${broken.slice(0, 4).join("; ")}${broken.length > 4 ? "; ..." : ""}. A floor strip, a kerb or a rail is one continuous run (lay it with "repeat": { "to": [x, y], "every": 1 }), broken only where something crosses it: a doorway, a junction, a piece of furniture.`);
  }
  // ---- layout: a ceiling people can walk on, doors that open on bare ground ---------------
  if (tileset && bp.ceiling !== undefined) {
    try {
      const c = resolveTile(bp.ceiling, tiles, "ceiling");
      if (c && ((tileset.flags[c.id] | 0) & 0x0f) !== 0x0f) warnings.push(`The ceiling kind (${typeof bp.ceiling === "string" ? '"' + bp.ceiling + '", ' : ""}tile ${c.id}) is walkable on tileset #${tileset.id}: the mass between rooms counts as floor nobody can reach, and hides real dead ends in the check. Add it to "flags": { "block": [...] }.`);
    } catch { /* an unknown name is reported where it is used */ }
  }
  if (tileset) {
    // outdoors, where one kind of ground covers most of the map: a door should open on a path
    const kinds = new Map();
    let open = 0;
    const groundKind = (x, y) => { const top = getTile(map, x, y, 1) || getTile(map, x, y, 0); return top >= TILE.A1 ? autotileKind(top) : -top; };
    const face = lightGrid(map);
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (face[y * map.width + x] === 0 && getTile(map, x, y, 0) >= TILE.A2) { open++; const k = groundKind(x, y); kinds.set(k, (kinds.get(k) || 0) + 1); }
    const main = [...kinds.entries()].sort((a, b) => b[1] - a[1])[0];
    if (main && open > 150 && main[1] / open > 0.4) {
      const bare = [];
      for (const e of map.events) {
        if (!e || !e.pages[0]) continue;
        const img = e.pages[0].image;
        if (!/door|gate/i.test(String(img.characterName) + " " + e.name)) continue;
        if (!inBounds(map, e.x, e.y + 1) || face[e.y * map.width + e.x] === 0 || face[(e.y + 1) * map.width + e.x] !== 0) continue; // not a door in a facade
        if (groundKind(e.x, e.y + 1) === main[0]) bare.push(`"${e.name}" (${e.x},${e.y})`);
      }
      if (bare.length) warnings.push(`${bare.length} door(s) open straight onto the same ground that covers most of the map: ${bare.slice(0, 6).join(", ")}${bare.length > 6 ? ", ..." : ""}. A door needs a step or a strip of paving in front of it and a path from there to the road (references/map-recipes.md, "Paths, squares and where things stand").`);
    }
  }
  // ---- baked light ---------------------------------------------------------
  map.note = String(map.note || "").replace(/\s*<(lightmap(-var|-glow|-shimmer|-upper)?|light-player(-switch)?|light-vignette)(:[^>]*)?>/g, "");
  let lightInfo = null;
  if (bp.light || decorLights.length || decorWindows.length) {
    const spec = bp.light || {};
    const lights = [...(spec.lights || []), ...decorLights];
    // Light has to come from something the player can see. A pool with no lamp, or a
    // window's light under a bare wall, reads as a mistake.
    const drawn = (x, y) => inBounds(map, x, y) && !!(getTile(map, x, y, 2) || getTile(map, x, y, 3) || map.events.some(e => e && e.x === x && e.y === y && e.pages[0] && (e.pages[0].image.tileId || e.pages[0].image.characterName)));
    (spec.lights || []).forEach((l, i) => {
      if (l.source === false || !Number.isFinite(l.x) || !Number.isFinite(l.y)) return;
      // on the thing itself or the cell above it (a lamp head over its foot); a wall face or a
      // pre-drawn facade tile may have its lamp or window painted in
      const fx = Math.floor(l.x), fy = Math.floor(l.y), top = Math.floor(l.y - (Number(l.lift) || 0)) - 1;
      for (let y = top; y <= fy; y++) if (drawn(fx, y)) return;
      if (inBounds(map, fx, fy) && (lightGrid(map)[fy * map.width + fx] === 1 || (getTile(map, fx, fy, 0) >= TILE.A5 && getTile(map, fx, fy, 0) < TILE.A1) || (getTile(map, fx, fy, 1) >= TILE.A5 && getTile(map, fx, fy, 1) < TILE.A1))) return;
      throw new RmmzError(`light.lights[${i}] at (${l.x},${l.y}): nothing is drawn there that could give off light (no object tile, decoration or event in that cell or above it, and it is not a wall face or a pre-drawn tile). Put "light" on the lamp, sign, screen or fire that emits it, or move it onto one. If the emitter really is out of sight (light coming through a doorway, from above), say "source": false: the pool stays, without a halo.`);
    });
    const wallGrid = lightGrid(map);
    (spec.windows || []).forEach((w, i) => {
      if (w.source === false || !Number.isFinite(w.x) || !Number.isFinite(w.y)) return;
      const x0 = Math.floor(w.x), x1 = Math.floor(w.x + Math.max(0.5, Number(w.width) || 1) - 0.01), y = Math.floor(w.y);
      if (!inBounds(map, x0, y) || wallGrid[y * map.width + x0] === 0) throw new RmmzError(`light.windows[${i}] at (${w.x},${w.y}): that cell is floor. x, y is the window's own tile on the wall; the light falls on the floor below it.`);
      for (let x = x0; x <= x1; x++) if (drawn(x, y)) return;
      throw new RmmzError(`light.windows[${i}] at (${w.x},${w.y}): no window is drawn on the wall there, so the light would come out of a bare wall. Place the window first (an object tile or a decoration; "window": {...} on the decoration adds its light), or say "source": false for an opening that is out of sight (a skylight).`);
    });
    // "glowing": ground that gives light itself (lava, molten metal, a glowing pool, a lit
    // floor): every cell of that tile is an emitter. The light is laid along the edge of
    // each patch and thinly inside it, so a river glows along its whole length.
    const emitCells = [];
    for (const w of decorWindows) if (w.cells) for (let j = 0; j < w.cells[3]; j++) for (let i = 0; i < w.cells[2]; i++) emitCells.push([w.cells[0] + i, w.cells[1] + j, Math.min(1, 0.6 + 0.4 * (w.intensity ?? 1))]);
    (spec.glowing || []).forEach((g, gi) => {
      if (!g || g.tile === undefined) throw new RmmzError(`light.glowing[${gi}]: needs "tile" (a name from "tiles" or a tile id).`);
      const t = resolveTile(g.tile, tiles, `light.glowing[${gi}].tile`);
      const same = id => !!id && (isAutotile(t.id) ? isAutotile(id) && autotileKind(id) === autotileKind(t.id) : id === t.id);
      const is = (x, y) => inBounds(map, x, y) && [0, 1, 2, 3].some(z => same(getTile(map, x, y, z)));
      const every = Math.max(1, Math.round(Number(g.every) || 2));
      let count = 0;
      for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
        if (!is(x, y)) continue;
        emitCells.push([x, y, g.self ?? 0.9]);
        const edge = !is(x + 1, y) || !is(x - 1, y) || !is(x, y + 1) || !is(x, y - 1);
        if (!(edge ? (x + y) % every === 0 : x % (every + 1) === 0 && y % (every + 1) === 0)) continue;
        lights.push({ x: x + 0.5, y: y + 0.5, exact: true, radius: g.radius ?? 4.4, color: g.color ?? "fire", intensity: g.intensity ?? 1.4, source: false, profile: g.profile ?? "lamp", rough: 0.2, squash: 1 });
        count++;
      }
      if (!count && !emitCells.length) throw new RmmzError(`light.glowing[${gi}]: no cell of the map has the tile "${g.tile}".`);
    });
    {
      const faint = decorLights.filter(l => !l.strip && !l.cone && (Number(l.radius) || 4) <= 1.7 && (l.intensity ?? 1) <= 0.7 && (l.glow ?? 0.4) < 0.6);
      if (faint.length >= 2) warnings.push(`light: ${faint.length} light(s) are too small and weak to show on the ground (radius 1.7 or less with intensity 0.7 or less: ${[...new Set(faint.map(l => l.kind))].slice(0, 4).join(", ")}). A crystal, a pod or a mushroom that is meant to light its surroundings needs about "radius": 2.5 and "intensity": 1; if it should only glow itself, say so with "glow": 0.8 and keep the pool small.`);
    }
    const windows = [...(spec.windows || []), ...decorWindows];
    // "doorLight": daylight (or any light) coming in through the doors of the plan. A door
    // in the bottom wall throws it up into the room, a door in a side wall across it.
    if (spec.doorLight) {
      const dl = typeof spec.doorLight === "object" ? spec.doorLight : {};
      for (const door of bp.doors || []) {
        const type = door.type || "bottom";
        // not a beam: the sky seen through a doorway, a soft fan that fades into the room
        if (type === "bottom") lights.push({ x: door.x + (door.width || 1) / 2, y: door.y - 0.08, exact: true, radius: (dl.length ?? 4) + 1, color: dl.color ?? [238, 242, 255], intensity: dl.intensity ?? 0.8, cone: { angle: 270, spread: dl.spread ?? 170 }, source: false, sky: true, rough: 0.05, squash: 1 });
      }
    }
    for (const key of Object.keys(spec)) if (!["ambient", "lights", "windows", "sun", "shafts", "haze", "dapple", "occlusion", "bounce", "ceiling", "zones", "dark", "exposure", "grade", "doorLight", "mass", "reflect", "albedo", "depth", "glowing", "layered", "fade", "vignette", "shimmer", "variable", "player"].includes(key)) throw new RmmzError(`light: unknown key "${key}". Known: ambient, lights, windows, sun, shafts, haze, dapple, zones, ceiling, occlusion, bounce, dark, exposure, vignette, shimmer, variable, player.`);
    // a room can have its own ambient level: "ambient" on the room
    const zones = [...(spec.zones || []), ...(bp.rooms || []).filter(r => r.ambient !== undefined).map(r => ({ x: r.x, y: r.y, w: r.w, h: r.h, ambient: r.ambient, name: r.name }))];
    // what stands on the ground besides walls: it throws a shadow in the sun (solid) and
    // marks where the trees are for the shade of a canopy (solid, or drawn above the player)
    const flagsOf = tileset ? tileset.flags : null;
    // the mean colour of the ground in each cell, from the tiles on the two ground layers
    let albedo = null, albedoHi = null;
    if (tileset && spec.albedo !== false) {
      try {
        const art = new TilesetArt(project, tileset), ts = art.size, memo = new Map(), cellImg = new Image(ts, ts);
        albedo = new Float32Array(map.width * map.height * 3);
        albedoHi = new Float32Array(map.width * map.height * 3);
        const memoHi = new Map();
        for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
          const a = getTile(map, x, y, 0), b = getTile(map, x, y, 1), key = a + "," + b;
          let c = memo.get(key);
          if (!c) {
            cellImg.fill(0, 0, ts, ts, [0, 0, 0, 255]);
            art.draw(cellImg, a, 0, 0); art.draw(cellImg, b, 0, 0);
            let r = 0, g = 0, bl = 0;
            for (let i = 0; i < ts * ts * 4; i += 4) { r += cellImg.data[i]; g += cellImg.data[i + 1]; bl += cellImg.data[i + 2]; }
            c = [r / (ts * ts), g / (ts * ts), bl / (ts * ts)];
            memo.set(key, c);
            // (a histogram per channel: where the top 5% of the cell's pixels begin)
            const hi = [0, 0, 0];
            for (let ch = 0; ch < 3; ch++) {
              const hist = new Uint32Array(256);
              for (let i = ch; i < ts * ts * 4; i += 4) hist[cellImg.data[i]]++;
              let left = ts * ts * 0.05, v = 255;
              while (v > 0 && (left -= hist[v]) > 0) v--;
              hi[ch] = v;
            }
            memoHi.set(key, hi);
          }
          albedo.set(c, (y * map.width + x) * 3);
          albedoHi.set(memoHi.get(key), (y * map.width + x) * 3);
        }
        // Under a sun, a darker variant of the ground laid over it in blocks (tall grass, damp
        // earth) reads as a shadow nothing casts: its straight edge is the edge of a shade.
        if (spec.sun && !(typeof spec.ambient === "string" && /night|moon|dusk|evening|blue_hour|dark|cave|horror|blackout/.test(spec.ambient))) {
          const lumOf = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
          const kinds = new Map();
          for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
            const a0 = getTile(map, x, y, 0), b0 = getTile(map, x, y, 1);
            if (!a0 || !b0 || !isAutotile(b0)) continue;
            const under = memo.get(a0 + ",0") || (() => {
              cellImg.fill(0, 0, ts, ts, [0, 0, 0, 255]); art.draw(cellImg, a0, 0, 0);
              let r = 0, g = 0, bl = 0;
              for (let i = 0; i < ts * ts * 4; i += 4) { r += cellImg.data[i]; g += cellImg.data[i + 1]; bl += cellImg.data[i + 2]; }
              const c = [r / (ts * ts), g / (ts * ts), bl / (ts * ts)]; memo.set(a0 + ",0", c); return c;
            })();
            const over = memo.get(a0 + "," + b0);
            // a full cell of it (shape 0 of the autotile), clearly darker and of much the same hue as what lies under it
            if (!over || lumOf(over) > 0.8 * lumOf(under)) continue;
            const mxU = Math.max(...under, 1), mxO = Math.max(...over, 1);
            if (Math.abs(under[0] / mxU - over[0] / mxO) > 0.1 || Math.abs(under[2] / mxU - over[2] / mxO) > 0.1 || Math.abs(under[1] / mxU - over[1] / mxO) > 0.1) continue;
            const k = autotileKind(b0);
            const e = kinds.get(k) || { n: 0, at: [x, y] };
            e.n++; kinds.set(k, e);
          }
          const dark = [...kinds.values()].filter(e => e.n >= 16);
          if (dark.length) warnings.push(`light: ${dark.reduce((n, e) => n + e.n, 0)} cell(s) of a darker variant of the ground (around (${dark[0].at[0]},${dark[0].at[1]})) lie in the open under a sun. Laid in blocks, a darker ground reads as a shadow that nothing casts. Keep it where something does cast (under the trees, against the north side of a wall), break it into small irregular patches, or use a variant of about the same brightness.`);
        }
      } catch { albedo = null; albedoHi = null; }
    }
    const objectAt = (x, y, test) => inBounds(map, x, y) && [2, 3].some(z => { const id = getTile(map, x, y, z); return id && flagsOf && test(flagsOf[id] || 0); });
    const solid = (x, y) => objectAt(x, y, f => (f & 0x10) === 0 && (f & 0x0f) === 0x0f);
    const canopy = (x, y) => objectAt(x, y, f => (f & 0x10) !== 0 || (f & 0x0f) === 0x0f);
    // drawn over the player (star): a crown, a roof edge, the head of a post
    const above = (x, y) => objectAt(x, y, f => (f & 0x10) !== 0);
    // ground nobody can stand on and nothing stands on: a hull, bedrock, the mass between rooms
    let outside = null;
    if ((bp.rooms || []).length && Array.isArray(bp.entry) && flagsOf) {
      const g0 = lightGrid(map), seen = new Uint8Array(map.width * map.height);
      const open = (x, y) => inBounds(map, x, y) && g0[y * map.width + x] === 0 && passableMask(map, flagsOf, x, y) !== 0;
      const queue = [[bp.entry[0], bp.entry[1]]];
      if (open(queue[0][0], queue[0][1])) seen[queue[0][1] * map.width + queue[0][0]] = 1; else queue.pop();
      while (queue.length) {
        const [x, y] = queue.pop();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const xx = x + dx, yy = y + dy; if (open(xx, yy) && !seen[yy * map.width + xx]) { seen[yy * map.width + xx] = 1; queue.push([xx, yy]); } }
      }
      if (seen.some(v => v)) {
        const inRoom = (x, y) => bp.rooms.some(r => x >= r.x && y >= r.y && x < r.x + r.w && y < r.y + r.h);
        outside = (x, y) => g0[y * map.width + x] === 0 && !seen[y * map.width + x] && !inRoom(x, y) && !getTile(map, x, y, 2) && !getTile(map, x, y, 3) && !map.events.some(e => e && e.x === x && e.y === y);
      }
    }
    const mass = (x, y) => {
      if (outside && outside(x, y)) return true;
      const id = getTile(map, x, y, 0);
      if (!flagsOf || !(id >= TILE.A2 && id < TILE.A3) && !(id >= TILE.A5 && id < TILE.A1)) return false;
      if (((flagsOf[id] || 0) & 0x0f) !== 0x0f) return false;
      return !getTile(map, x, y, 1) && !getTile(map, x, y, 2) && !getTile(map, x, y, 3);
    };
    // A lamp or a lit window on a wall face: it glows on its wall, and a soft, weaker patch
    // of its light lies on the ground at the foot of the wall when the wall is low enough
    // for it to reach. A full pool dropped on the ground rows below a window reads as a
    // light with no source.
    const spills = [];
    for (const l of decorLights) {
      const moved = !l.auto;
      if (moved && (l.strip !== undefined || l.cone || l.lift !== undefined || !Number.isFinite(l.x) || !Number.isFinite(l.y))) continue;
      const sx0 = moved ? l.x : l.hx, sy0 = moved ? l.y : l.hy;
      if (!Number.isFinite(sx0) || !Number.isFinite(sy0)) continue;
      const cx = Math.floor(sx0), cy = Math.floor(sy0);
      if (!inBounds(map, cx, cy) || wallGrid[cy * map.width + cx] !== 1) continue;
      if (moved) { l.hx = l.x; l.hy = l.y; } // (moved onto the wall: its halo is where the light was put)
      const radius = Number(l.radius) || 4;
      let foot = -1;
      for (let y = cy + 1; y <= cy + 3 && y < map.height; y++) if (wallGrid[y * map.width + cx] === 0) { foot = y; break; }
      if (foot < 0) { l.radius = Math.max(1.2, radius * 0.5); continue; } // high on a tall wall: it lights its wall only
      if (l.strip !== undefined) { l.y = foot + 0.3; continue; }           // a tube or a sign: its line of light lies at the foot of the wall
      // From the fixture down the wall and out onto the floor, as one elongated light that
      // weakens with the height of the wall. Its halo stays a point on the fixture.
      const rows = foot - cy;
      const end = foot + 0.55;
      l.y = (l.hy + end) / 2;
      l.strip = [0, end - l.hy];
      l.pointHalo = true;
      const glassy = (Number(l.pane) || 0) > 0 || /win|glass|pane/i.test(String(l.kind || ""));
      l.radius = Math.max(1.4, radius * (glassy ? 0.72 : 0.92));
      l.intensity = (l.intensity ?? 1) * (glassy ? (rows === 1 ? 0.9 : rows === 2 ? 0.75 : 0.6) : (rows === 1 ? 0.92 : rows === 2 ? 0.88 : 0.82));
    }
    lights.push(...spills);
    // a pool far from what emits it
    const adrift = decorLights.filter(l => l.hx !== undefined && l.strip === undefined && !l.pointHalo && Math.hypot(l.x - l.hx, l.y - l.hy) > 1.6);
    if (adrift.length) warnings.push(`light: ${adrift.length} light(s) have their pool more than a tile and a half from the thing that emits them (${adrift.slice(0, 5).map(l => `${l.kind} at (${Math.floor(l.hx)},${Math.floor(l.hy)})`).join(", ")}${adrift.length > 5 ? ", ..." : ""}). A pool on the ground with its lamp somewhere else reads as a light with no source. Leave "dx"/"dy" out for things on a wall (the light finds the foot of the wall by itself), and use "lift" only for a lamp on a pole.`);
    const baked = bakeLight(map, { ...spec, lights, windows, zones, emitCells, ceilingDay: (bp.rooms || []).length && !spec.sun ? 0.7 : 1 }, { tileSize: project.system.tileSize || 48, solid, canopy, mass, above, albedo, albedoHi });
    if (spec.shafts && typeof spec.shafts === "object" && spec.shafts.intensity > 0.4) warnings.push(`light.shafts.intensity ${spec.shafts.intensity}: over about 0.35 the patch where the beam lands burns out. A shaft is the faintest light on a map; to make the spot matter, clear other lamps away from it instead.`);
    const hot = lights.filter(l => l && l.intensity > 2.2).length;
    if (hot) warnings.push(`light: ${hot} light(s) with "intensity" over 2.2. Past about 1.8 a light only burns out the map under it; make it larger ("radius") or remove its neighbours instead.`);
    {
      const kinds = new Map();
      for (const l of decorLights) if (l.kind) kinds.set(l.kind, (kinds.get(l.kind) || 0) + 1);
      const top = [...kinds.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top && decorLights.length >= 8 && top[1] / decorLights.length > 0.6 && Math.max(...(baked.ambient)) < 215) warnings.push(`light: ${top[1]} of the ${decorLights.length} lights are the same thing ("${top[0]}"). A place lit by one kind of lamp looks built by a machine: let windows, doorways, signs, fires, screens, shop fronts or whatever this setting has carry part of the light, and keep the repeated lamp for the route. (references/map-light.md, "What gives light".)`);
    }
    if (spec.sun && baked.sunCast === 0) warnings.push("light.sun: nothing on this map throws a shadow (no building, wall, tree or rock that blocks the way), so the sun has no visible direction here.");
    const name = `light_map${String(mapId).padStart(3, "0")}`;
    project.pendingImages = project.pendingImages || new Map();
    project.pendingImages.set(`img/parallaxes/${name}.png`, baked.image);
    let variable = 0;
    if (spec.variable !== undefined) {
      variable = /^\d+$/.test(String(spec.variable)) ? Number(spec.variable) : project.system.variables.findIndex(n => n === spec.variable);
      if (variable < 1) throw new RmmzError(`light.variable: there is no variable named ${JSON.stringify(spec.variable)}.`);
    }
    map.note = (map.note ? map.note + " " : "") + `<lightmap:${name}>` + (variable ? ` <lightmap-var:${variable}>` : "");
    // layered: the light lies under what is drawn above the player, which takes the ambient alone
    if (spec.layered !== false && baked.upper) {
      project.pendingImages.set(`img/parallaxes/${name}_upper.png`, baked.upper);
      map.note += ` <lightmap-upper:${name}_upper,#${baked.ambient.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}>`;
    }
    if (baked.glow) {
      project.pendingImages.set(`img/parallaxes/${name}_glow.png`, baked.glow);
    }
    // the live part of each moving light: its own pool as a picture, named on its event
    for (const event of map.events) if (event) event.note = String(event.note || "").replace(/\s*<light-live:[^>]*>/g, "");
    (baked.live || []).forEach((lv, n) => {
      const src = lights[lv.index];
      if (!src || !src.eventRef) return;
      const file = `${name}_live${n + 1}`;
      project.pendingImages.set(`img/parallaxes/${file}.png`, lv.image);
      const r3 = v => Math.round(v * 1000) / 1000;
      const target = map.events[src.eventRef.id];
      if (target) target.note += ` <light-live:${file},${r3(lv.x)},${r3(lv.y)},${r3(lv.w)},${r3(lv.h)}>`;
    });
    if (baked.glow) {
      map.note += ` <lightmap-glow:${name}_glow>`;
      if (spec.shimmer ?? !!(spec.shafts || spec.haze)) map.note += " <lightmap-shimmer>";
    }
    if (spec.vignette) {
      const v = spec.vignette === true ? 0.35 : Number(spec.vignette);
      if (!(v > 0 && v <= 1)) throw new RmmzError("light.vignette: a strength from 0 to 1 (0.35 is a soft darkening of the screen's edges).");
      map.note += ` <light-vignette:${v}>`;
    }
    if (spec.player) {
      const p = typeof spec.player === "object" ? spec.player : { radius: spec.player === true ? 3 : Number(spec.player) };
      if (!(p.radius > 0)) throw new RmmzError("light.player: give a radius in tiles, or { radius, color, switch }.");
      map.note += ` <light-player:${p.radius},${lightHex(p.color, "light.player.color")}${p.strength !== undefined ? "," + Math.max(0.05, Math.min(1, Number(p.strength) || 0.8)) : ""}>`;
      if (p.switch !== undefined) {
        const sw = /^\d+$/.test(String(p.switch)) ? Number(p.switch) : project.system.switches.findIndex(n => n === p.switch);
        if (sw < 1) throw new RmmzError(`light.player.switch: there is no switch named ${JSON.stringify(p.switch)}.`);
        map.note += ` <light-player-switch:${sw}>`;
      }
      notes.push(`light: the player carries a light of ${p.radius} tile(s)${p.switch !== undefined ? " while that switch is ON" : ""}; it shows in the game, not in the static render.`);
    }
    lightInfo = { name, lights: baked.lights, litShare: baked.litShare, variable, level: baked.floorLevel ?? baked.ambientLevel, level0: (baked.floorLevel ?? baked.ambientLevel) / Math.max(0.5, Number(spec.exposure && spec.exposure.ambient) || 1),
      chosenDark: [spec.ambient, ...(bp.rooms || []).map(r => r && r.ambient)].some(a => typeof a === "string" && ["dark", "horror", "blackout", "red_alert"].includes(a)),
      sources: baked.sources.map((src, k) => ({ ...src, what: (lights[k] && lights[k].kind ? lights[k].kind + (lights[k].source === false ? " (spill)" : "") : `lights[${k}]`) })) };
    // per room: how dark it is and how much of it is lit
    const roomLines = baked.zones.map((z, k) => {
      let open = 0, lit = 0;
      for (let t = 0; t < baked.zoneOf.length; t++) if (baked.zoneOf[t] === k && baked.grid[t] === 0) { open++; if (baked.tileLight[t] >= 0.12) lit++; }
      return open ? `${z.name || "zone " + (k + 1)} ${Math.round(z.level * 100)}% ambient, ${Math.round((lit / open) * 100)}% lit` : null;
    }).filter(Boolean);
    if (roomLines.length) notes.push("light by room: " + roomLines.join("; ") + ".");
    const effects = [spec.sun ? `sun (${baked.sunCast} shaded spots)` : "", spec.dapple ? "canopy shade" : "", baked.shafts ? `${baked.shafts} shaft beam(s)` : "", spec.haze ? "haze" : "", zones.length ? `${zones.length} zone(s)` : ""].filter(Boolean);
    notes.push(`light: baked into img/parallaxes/${name}.png, ambient [${baked.ambient.map(Math.round).join(",")}] (${Math.round(baked.ambientLevel * 100)}% of daylight)${baked.lights ? `, ${baked.lights} source(s) lighting ${Math.round(baked.litShare * 100)}% of the open area` : ""}${effects.length ? ", " + effects.join(", ") : ""}.${variable ? ` Strength follows variable #${variable} (0-255).` : ""}`);
    if (!lights.length && !windows.length && !spec.shafts && !spec.sun && !spec.dapple) warnings.push("light: no sources, so the map is only darkened evenly. Add \"lights\" or put \"light\" on lamp decorations.");
    else {
      const review = lightReview(map, baked, tileset, { lowered: !!(spec.exposure && typeof spec.exposure === "object" && spec.exposure.ambient < 1), entry: Array.isArray(bp.entry) ? bp.entry : null, dark: spec.dark, exits: bp.exits, chosenDark: [spec.ambient, ...(bp.rooms || []).map(r => r && r.ambient)].some(a => typeof a === "string" && ["dark", "horror", "blackout", "red_alert"].includes(a)), rooms: zones.length > 0 });
      for (const w of review.warnings) warnings.push(w);
      for (const n of review.notes) notes.push(n);
    }
    if (bp.mood && bp.mood.tint) warnings.push("light and mood.tint both darken the map: the result is darker than either. Keep the light and drop the tint (weather can stay).");
    if (!project.plugins.some(p => p.name === LIGHT_PLUGIN && p.status)) warnings.push(`light: the game only shows the baked light with the helper plugin: rmmz plugin helper ${LIGHT_PLUGIN}. The static render shows it either way.`);
  }
  if (bp.entry === undefined && doorEntry) bp = { ...bp, entry: doorEntry };
  if (bp.mood) {
    const m = bp.mood;
    const list = [];
    if (m.tint) list.push({ code: 223, indent: 0, parameters: [m.tint, 1, false] });
    if (m.weather) list.push({ code: 236, indent: 0, parameters: [m.weather, m.power ?? 5, 1, false] });
    list.push({ code: 230, indent: 0, parameters: [120] }, { code: 0, indent: 0, parameters: [] });
    const ev = { id: 0, name: "mood", note: DECOR_TAG, x: 0, y: 0, pages: [page({ trigger: "parallel", priority: "below", through: true, list })] };
    decor.push({ id: addEvent(map, ev), name: "mood", x: 0, y: 0 });
    notes.push("mood: screen tint and weather persist when the player leaves. Blueprint events with transferTo reset them automatically (resetMood: false keeps them); every other transfer out of this map should reset them (b.tint([0,0,0,0], 1, false).weather(\"none\", 0, 1)), unless the destination sets its own.");
  }
  // remember where the player arrives, for `rmmz map check`
  map.note = String(map.note || "").replace(/\s*<rmmz-entry:[^>]*>/g, "");
  if (Array.isArray(bp.entry)) map.note = (map.note ? map.note + " " : "") + `<rmmz-entry:${bp.entry[0]},${bp.entry[1]}>`;

  if (tileset) {
    const f = tileset.flags;
    const loose = new Set();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (const z of [2, 3]) {
          const id = getTile(map, x, y, z);
          if (id && !isBlank(id) && ((f[id] | 0) & 0x1f) === 0 && passableMask(map, f, x, y) !== 0) loose.add(id);
        }
      }
    }
    // The top-most tile that is not a "star" decides a cell: a walkable item on a table opens the table.
    const opened = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let top = 0;
        for (const z of [3, 2, 1, 0]) {
          const id = getTile(map, x, y, z);
          if (!id || isBlank(id) || ((f[id] | 0) & 0x10)) continue;
          if (!top) {
            if (((f[id] | 0) & 0x0f) !== 0) break;
            top = id;
          } else if (((f[id] | 0) & 0x0f) === 0x0f) {
            opened.push(`${top} at (${x},${y})`);
            break;
          }
        }
      }
    }
    if (opened.length) warnings.push(`${opened.length} cell(s) are walkable although the furniture or wall under them is blocked, because the item on top is a plain walkable tile and the top tile decides: ${opened.slice(0, 8).join(", ")}${opened.length > 8 ? ", ..." : ""}. Flag those items "star" (drawn above, ignored for collision) or "block".`);
    if (loose.size) notes.push(`${loose.size} object tile(s) on floor cells are fully walkable: ${[...loose].sort((a, b) => a - b).join(",")}. Fine for rugs, decals and small litter; furniture and machines should be blocked: rmmz tileset flag ${tileset.id} block <ids>.`);
    const sys = project.system;
    const size = sys.tileSize || 48;
    const sw = Math.ceil(((sys.advanced && sys.advanced.screenWidth) || 816) / size);
    const sh = Math.ceil(((sys.advanced && sys.advanced.screenHeight) || 624) / size);
    if (width < sw || height < sh) warnings.push(`The map is ${width}x${height} but the screen shows ${sw}x${sh} tiles: the game draws a smaller map in the top-left corner with black bands. Pad the plan with ceiling/void rows and columns to at least ${sw}x${sh} so the room sits centred.`);
  }
  return { mapId, created, width, height, shadows, decor, decorRemoved: removed, warnings, notes, blocker: blockerUsed, light: lightInfo };
}

/** Copy a rectangle of tiles (all 6 layers by default) from one map object to another. */
export function copyRegion(src, x0, y0, x1, y1, dst, dx, dy, { layers = [0, 1, 2, 3, 4, 5] } = {}) {
  [x0, x1] = [Math.min(x0, x1), Math.max(x0, x1)];
  [y0, y1] = [Math.min(y0, y1), Math.max(y0, y1)];
  if (!inBounds(src, x0, y0) || !inBounds(src, x1, y1)) throw new RmmzError(`Source rectangle (${x0},${y0})-(${x1},${y1}) is outside the ${src.width}x${src.height} source map.`);
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (!inBounds(dst, dx, dy) || !inBounds(dst, dx + w - 1, dy + h - 1)) throw new RmmzError(`A ${w}x${h} block at (${dx},${dy}) does not fit the ${dst.width}x${dst.height} destination map.`);
  // read first: source and destination may be the same map and overlap
  const buf = [];
  for (const z of layers) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) buf.push([x, y, z, getTile(src, x0 + x, y0 + y, z)]);
  for (const [x, y, z, id] of buf) setTile(dst, dx + x, dy + y, z, id);
  for (const z of layers) if (z < 4) reshapeAutotiles(dst, z, dx, dy, dx + w - 1, dy + h - 1);
  return { width: w, height: h };
}

// ---- reachability ----------------------------------------------------------

const STEP = [[0, 1, 1, 8], [-1, 0, 2, 4], [1, 0, 4, 2], [0, -1, 8, 1]]; // dx, dy, bit to leave, bit to enter

/**
 * Flood fill over tile passability (the engine's rule: you must be able to leave
 * the tile in that direction and enter the next from the opposite one), with
 * solid events as obstacles.
 */
export function reachability(project, mapId, { from, runtime } = {}) {
  const map = project.map(mapId);
  const flags = project.table("tileset")[map.tilesetId]?.flags || [];
  const solid = new Set();
  // With `runtime` (from runtimePassability) the game itself answered canPass for
  // every tile and direction, events and plugin collision included.
  const live = runtime ? new Map(runtime.events.map(e => [e.id, e])) : null;
  for (const ev of map.events || []) {
    if (!ev) continue;
    if (live) {
      const l = live.get(ev.id);
      if (l && !l.erased && l.page >= 0 && l.solid) solid.add(`${l.x},${l.y}`);
      continue;
    }
    // Same-as-characters events block and are triggered from an adjacent tile whether
    // or not they have a picture (Game_CharacterBase.isCollidedWithEvents ignores the image).
    const p = ev.pages[0];
    if (p && p.priorityType === 1 && !p.through) solid.add(`${ev.x},${ev.y}`);
  }
  const pixelReached = runtime && runtime.reached ? new Set(runtime.reached) : null;
  const canStep = (x, y, nx, ny, leave, enter) => {
    if (pixelReached) return false; // the game already did the flood, in its own pixel steps
    if (runtime) return !!(runtime.masks[y * map.width + x] & leave);
    return checkPassage(map, flags, x, y, leave) && checkPassage(map, flags, nx, ny, enter) && !solid.has(`${nx},${ny}`);
  };
  const openMask = (x, y) => (pixelReached ? (pixelReached.has(`${x},${y}`) ? 15 : 0) : runtime ? runtime.masks[y * map.width + x] : passableMask(map, flags, x, y));
  const starts = [];
  if (from) starts.push({ x: from[0], y: from[1], why: "given start" });
  else {
    const sys = project.system;
    if (sys.startMapId === mapId) starts.push({ x: sys.startX, y: sys.startY, why: "player start" });
    for (const entry of project.lists({ commonEvents: true, troops: false })) {
      for (const c of entry.list || []) {
        if (c.code === 201 && c.parameters[0] === 0 && c.parameters[1] === mapId) starts.push({ x: c.parameters[2], y: c.parameters[3], why: `transfer from ${entry.label}` });
      }
    }
  }
  if (!from) {
    const m = /<rmmz-entry:(\d+),(\d+)>/.exec(String(map.note || ""));
    if (m && !starts.some(s => s.x === Number(m[1]) && s.y === Number(m[2]))) starts.push({ x: Number(m[1]), y: Number(m[2]), why: "entry recorded by map build" });
  }
  const valid = starts.filter(s => inBounds(map, s.x, s.y));
  const seen = new Uint8Array(map.width * map.height);
  const queue = [];
  for (const s of pixelReached ? [] : valid) { // the game's flood already started from these
    const i = s.y * map.width + s.x;
    if (!seen[i]) {
      seen[i] = 1;
      queue.push([s.x, s.y]);
    }
  }
  if (pixelReached) {
    for (const key of pixelReached) {
      const [x, y] = key.split(",").map(Number);
      if (inBounds(map, x, y)) seen[y * map.width + x] = 1;
    }
    queue.length = 0;
  }
  while (queue.length) {
    const [x, y] = queue.shift();
    for (const [dx, dy, leave, enter] of STEP) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(map, nx, ny) || seen[ny * map.width + nx]) continue;
      if (!canStep(x, y, nx, ny, leave, enter)) continue;
      seen[ny * map.width + nx] = 1;
      queue.push([nx, ny]);
    }
  }
  const reached = (x, y) => inBounds(map, x, y) && !!seen[y * map.width + x];
  const events = [];
  for (const ev of map.events || []) {
    if (!ev) continue;
    const l = live ? live.get(ev.id) : null;
    if (live && (!l || l.erased || l.page < 0)) continue; // not on the map right now
    const p = ev.pages[l ? l.page : 0];
    if (!p) continue;
    const interactive = (p.list || []).some(c => c.code !== 0);
    if (!interactive || p.trigger >= 3) continue; // decoration, autorun and parallel need no access
    const isSolid = solid.has(`${ev.x},${ev.y}`);
    let ok;
    if (isSolid || p.priorityType === 1) {
      // Same-as-characters events (through or not) are triggered by facing them:
      // talk to it from an adjacent reachable tile, or across a counter tile
      const counter = (x, y) => inBounds(map, x, y) && [3, 2, 1, 0].some(z => (flags[getTile(map, x, y, z)] | 0) & 0x80);
      ok = STEP.some(([dx, dy]) => reached(ev.x + dx, ev.y + dy) || (counter(ev.x + dx, ev.y + dy) && reached(ev.x + 2 * dx, ev.y + 2 * dy)));
    } else ok = reached(ev.x, ev.y);
    events.push({ id: ev.id, name: ev.name, x: ev.x, y: ev.y, reachable: ok, kind: isSolid ? "solid" : "walk-on" });
  }
  let walkable = 0;
  let reachedCount = 0;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      // (a tile the player can stand on but not leave still counts once it is reached)
      if ((openMask(x, y) !== 0 || seen[y * map.width + x]) && !solid.has(`${x},${y}`)) walkable++;
      if (seen[y * map.width + x]) reachedCount++;
    }
  }
  const grid = [];
  for (let y = 0; y < map.height; y++) {
    let row = "";
    for (let x = 0; x < map.width; x++) {
      const any = [0, 1, 2, 3].some(z => getTile(map, x, y, z));
      row += seen[y * map.width + x] ? "." : solid.has(`${x},${y}`) ? "E" : !any && !runtime ? " " : openMask(x, y) === 0 ? "#" : "?";
    }
    grid.push(row);
  }
  return {
    mapId, source: pixelReached ? "runtime-pixel" : runtime ? "runtime" : "static", starts, invalidStarts: starts.filter(s => !inBounds(map, s.x, s.y)), walkable, reached: reachedCount, isolated: Math.max(0, walkable - reachedCount),
    events, unreachable: events.filter(e => !e.reachable), grid,
  };
}

// ---- tilesets --------------------------------------------------------------

const SLOT = { A1: 0, A2: 1, A3: 2, A4: 3, A5: 4, B: 5, C: 6, D: 7, E: 8 };
const EXPECTED = { A1: [16, 12], A2: [16, 12], A3: [16, 8], A4: [16, 15], A5: [8, 16], B: [16, 16], C: [16, 16], D: [16, 16], E: [16, 16] };

/**
 * Register a tileset from image files. `images` maps sheet names (A1..A5, B..E) to
 * a file path or to a name already in img/tilesets. Files outside the project are
 * copied in. Flags start as "everything walkable" (the editor's default for a new
 * tileset); set real passability with setTileFlags after looking at the catalog.
 */
export function addTileset(project, { name, mode = "area", images, cloneFlagsFrom }) {
  const table = project.table("tileset");
  const names = new Array(9).fill("");
  const copied = [];
  const warnings = [];
  const size = project.system.tileSize || 48;
  for (const [sheet, value] of Object.entries(images || {})) {
    const slot = SLOT[sheet.toUpperCase()];
    if (slot === undefined) throw new RmmzError(`Unknown sheet "${sheet}". Use A1 A2 A3 A4 A5 B C D E.`);
    let base = String(value).replace(/\.png$/i, "");
    let file = project.path("img", "tilesets", path.basename(base) + ".png");
    if (/[\\/]/.test(base) || fs.existsSync(base + ".png")) {
      const src = path.resolve(base + ".png");
      if (!fs.existsSync(src)) throw new RmmzError(`Image not found: ${src}`);
      base = path.basename(base);
      file = project.path("img", "tilesets", base + ".png");
      if (path.resolve(file) !== src) {
        const already = fs.existsSync(file);
        if (already && !fs.readFileSync(file).equals(fs.readFileSync(src))) throw new RmmzError(`img/tilesets/${base}.png already exists with different content. Rename the new file first.`);
        if (!already) {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.copyFileSync(src, file);
          copied.push(`img/tilesets/${base}.png`);
        }
      }
    } else if (!fs.existsSync(file)) throw new RmmzError(`img/tilesets/${base}.png does not exist. Pass a path to the image to copy it in.`);
    const dim = pngSize(file);
    const [cols, rows] = EXPECTED[sheet.toUpperCase()];
    if (dim && (dim.width !== cols * size || dim.height !== rows * size)) {
      warnings.push(`${sheet} ${base}.png is ${dim.width}x${dim.height}px; a ${size}px ${sheet} sheet is ${cols * size}x${rows * size}px. ${dim.width / cols === dim.height / rows ? `It looks like a ${dim.width / cols}px tileset: scale the image or change the project's tile size.` : "It may be the wrong sheet type."}`);
    }
    names[slot] = base;
  }
  let flags;
  if (cloneFlagsFrom) {
    const src = table[cloneFlagsFrom];
    if (!src) throw new RmmzError(`Tileset #${cloneFlagsFrom} does not exist.`);
    flags = src.flags.slice();
  } else {
    flags = new Array(8192).fill(0x600);
    flags[0] = 0x10;
  }
  if (!table.length) table.push(null);
  const id = table.length;
  table.push({ id, flags, mode: mode === "world" ? 0 : 1, name: name || `Tileset ${id}`, note: "", tilesetNames: names });
  project.markDirty("Tilesets");
  return { id, names, copied, warnings };
}

/** "34-39,48,2816" -> list of tile ids; an autotile id covers all 48 shapes of its kind. */
export function parseTileList(spec) {
  const ids = new Set();
  for (const part of String(spec).split(",")) {
    const m = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);
    if (!m) throw new RmmzError(`Cannot read tile list "${part}". Use ids and ranges: 34-39,48,2816.`);
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let id = Math.min(a, b); id <= Math.max(a, b); id++) {
      if (id >= TILE.A1 && !m[2]) {
        const base = makeAutotileId(autotileKind(id), 0);
        for (let s = 0; s < 48; s++) ids.add(base + s);
      } else ids.add(id);
    }
  }
  return [...ids].filter(id => id >= 0 && id < 8192);
}

/**
 * Change passability / behaviour flags.
 * what: pass | block | star | bush | nobush | ladder | noladder | counter | nocounter |
 *       damage | nodamage | terrain=N | down|left|right|up=open|closed
 */
export function setTileFlags(project, tilesetId, ids, what) {
  const tileset = project.table("tileset")[tilesetId];
  if (!tileset) throw new RmmzError(`Tileset #${tilesetId} does not exist.`);
  const f = tileset.flags;
  const bit = { bush: 0x40, ladder: 0x20, counter: 0x80, damage: 0x100 };
  const dirBit = { down: 1, left: 2, right: 4, up: 8 };
  let changed = 0;
  for (const id of ids) {
    const before = f[id] | 0;
    let v = before;
    const dir = /^(down|left|right|up)=(open|closed)$/.exec(what);
    const terrain = /^terrain=(\d)$/.exec(what);
    if (what === "pass") v &= ~0x1f;
    else if (what === "block") v = (v & ~0x10) | 0x0f;
    else if (what === "star") v = (v & ~0x0f) | 0x10;
    else if (bit[what]) v |= bit[what];
    else if (what.startsWith("no") && bit[what.slice(2)]) v &= ~bit[what.slice(2)];
    else if (dir) v = dir[2] === "closed" ? (v & ~0x10) | dirBit[dir[1]] : v & ~dirBit[dir[1]];
    else if (terrain) v = (v & 0x0fff) | (Number(terrain[1]) << 12);
    else throw new RmmzError(`Unknown flag "${what}". Use pass, block, star, bush, ladder, counter, damage (prefix "no" to clear), terrain=0-7, or up|down|left|right=open|closed.`);
    if (v !== before) {
      f[id] = v;
      changed++;
    }
  }
  if (changed) project.markDirty("Tilesets");
  return changed;
}

/** Which other maps use tiles whose flags were just changed: flags belong to the tileset, not the map. */
export function flagImpact(project, tilesetId, ids) {
  const set = new Set(ids);
  const out = [];
  for (const mapId of project.mapIds()) {
    let map;
    try {
      map = project.map(mapId);
    } catch {
      continue;
    }
    if (map.tilesetId !== tilesetId) continue;
    const used = new Set();
    for (let i = 0; i < map.width * map.height * 4; i++) if (set.has(map.data[i])) used.add(map.data[i]);
    out.push({ mapId, name: project.nameOf("map", mapId), tiles: [...used].sort((a, b) => a - b) });
  }
  return out;
}

export { mapFileName };

// ---- several maps at once --------------------------------------------------

/**
 * Build a set of blueprints and connect their doors in pairs.
 * plan: { maps: { key: "file.json" | blueprint | existingMapId }, links: [[end, end], ...] }
 * An end is "key.eventName" (an entry of that blueprint's "events") or "key@x,y[,dir]"
 * (a bare arrival point: nothing there leads back, so the link is one-way).
 */
export function buildWorld(project, plan, { baseDir = "." } = {}) {
  if (!plan || typeof plan.maps !== "object" || !Object.keys(plan.maps).length) throw new RmmzError('A world plan needs "maps": { name: "blueprint.json", ... }.');
  const entries = {};
  for (const [key, value] of Object.entries(plan.maps)) {
    if (/[.@]/.test(key)) throw new RmmzError(`maps: the name ${JSON.stringify(key)} may not contain "." or "@".`);
    if (Number.isInteger(value)) {
      if (!project.mapInfos()[value]) throw new RmmzError(`maps.${key}: map #${value} does not exist.`);
      entries[key] = { key, mapId: value, bp: null };
    } else if (typeof value === "string") {
      const file = path.resolve(baseDir, value);
      let bp;
      try {
        bp = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
      } catch (e) {
        throw new RmmzError(`maps.${key}: cannot read ${file}: ${e.message}`);
      }
      entries[key] = { key, bp, dir: path.dirname(file) };
    } else if (value && typeof value === "object") entries[key] = { key, bp: structuredClone(value), dir: baseDir };
    else throw new RmmzError(`maps.${key}: give a blueprint file, a blueprint object or an existing map id.`);
  }
  const parseEnd = (text, where) => {
    const s = String(text);
    let m = /^([^.@]+)\.(.+)$/.exec(s);
    if (m) {
      const entry = entries[m[1]];
      if (!entry) throw new RmmzError(`${where}: there is no map named "${m[1]}" in this plan (have: ${Object.keys(entries).join(", ")}).`);
      if (!entry.bp) throw new RmmzError(`${where}: "${m[1]}" is an existing map, not a blueprint; point at it with "${m[1]}@x,y".`);
      const ev = (entry.bp.events || []).find(e => e.name === m[2]);
      if (!ev) throw new RmmzError(`${where}: blueprint "${m[1]}" has no entry named "${m[2]}" in "events" (has: ${(entry.bp.events || []).map(e => e.name).join(", ") || "none"}).`);
      return { entry, ev, text: s };
    }
    m = /^([^.@]+)@(\d+),(\d+)(?:,(\w+))?$/.exec(s);
    if (m) {
      const entry = entries[m[1]];
      if (!entry) throw new RmmzError(`${where}: there is no map named "${m[1]}" in this plan.`);
      return { entry, point: [Number(m[2]), Number(m[3]), m[4] || "retain"], text: s };
    }
    throw new RmmzError(`${where}: ${JSON.stringify(text)} is not "map.eventName" or "map@x,y".`);
  };
  const links = (plan.links || []).map((l, i) => {
    if (!Array.isArray(l) || l.length !== 2) throw new RmmzError(`links[${i}]: a link is a pair, e.g. ["street.bar_door", "bar.exit"].`);
    const a = parseEnd(l[0], `links[${i}][0]`);
    const b = parseEnd(l[1], `links[${i}][1]`);
    if (!a.ev && !b.ev) throw new RmmzError(`links[${i}]: at least one end must be an event ("map.eventName").`);
    return { a, b };
  });
  const usedEvents = new Map();
  for (const [i, l] of links.entries()) {
    for (const end of [l.a, l.b]) {
      if (!end.ev) continue;
      if (usedEvents.has(end.ev)) throw new RmmzError(`links[${i}]: ${end.text} is already linked by links[${usedEvents.get(end.ev)}]; a door leads to one place.`);
      usedEvents.set(end.ev, i);
    }
  }

  // Pass 1: build everything so that every map has an id and its final tiles.
  for (const ev of usedEvents.keys()) {
    delete ev.transferTo;
    if (!ev.commands) ev.commands = [];
  }
  const built = {};
  for (const e of Object.values(entries)) {
    if (e.bp) {
      try {
        built[e.key] = buildBlueprint(project, e.bp, { baseDir: e.dir });
      } catch (err) {
        if (err instanceof RmmzError) throw new RmmzError(`maps.${e.key}: ${err.message}`);
        throw err;
      }
    }
    e.mapId = e.bp ? built[e.key].mapId : e.mapId;
  }
  // Where does somebody coming through a door stand? Next to it, facing away from it.
  const warnings = [];
  const arrival = end => {
    if (end.point) return end.point;
    const ev = end.ev;
    if (Array.isArray(ev.arrive)) return [ev.arrive[0], ev.arrive[1], ev.arrive[2] || "retain"];
    const map = project.map(end.entry.mapId);
    const flags = project.table("tileset")[map.tilesetId]?.flags || [];
    const taken = new Set((map.events || []).filter(Boolean).filter(o => !(o.x === ev.x && o.y === ev.y)).map(o => `${o.x},${o.y}`));
    for (const [dx, dy, dir] of [[0, 1, "down"], [0, -1, "up"], [-1, 0, "left"], [1, 0, "right"]]) {
      const x = ev.x + dx, y = ev.y + dy;
      if (inBounds(map, x, y) && passableMask(map, flags, x, y) !== 0 && !taken.has(`${x},${y}`)) return [x, y, dir];
    }
    warnings.push(`${end.text}: no free walkable cell next to (${ev.x},${ev.y}); arrivals land on the door itself. Give the event "arrive": [x, y, "down"].`);
    return [ev.x, ev.y, "retain"];
  };
  const report = [];
  for (const l of links) {
    const atA = arrival(l.a);
    const atB = arrival(l.b);
    if (l.a.ev) l.a.ev.transferTo = [l.b.entry.mapId, atB[0], atB[1], atB[2]];
    if (l.b.ev) l.b.ev.transferTo = [l.a.entry.mapId, atA[0], atA[1], atA[2]];
    report.push({ a: l.a.text, b: l.b.text, twoWay: !!(l.a.ev && l.b.ev), arriveA: atA, arriveB: atB });
    if (!(l.a.ev && l.b.ev)) warnings.push(`${l.a.text} -> ${l.b.text} is one-way: the other end is a bare point. Fine for a drop or a cutscene exit; otherwise link two events.`);
  }
  for (const ev of usedEvents.keys()) if (Array.isArray(ev.commands) && !ev.commands.length) delete ev.commands;
  // Pass 2: the same blueprints again, now with every door knowing where it leads.
  for (const e of Object.values(entries)) {
    if (!e.bp) continue;
    const again = buildBlueprint(project, e.bp, { baseDir: e.dir });
    built[e.key] = { ...again, created: built[e.key].created };
  }
  // Doors of the plan that lead nowhere, and neighbours that will not look like neighbours.
  for (const e of Object.values(entries)) {
    if (!e.bp) continue;
    for (const ev of e.bp.events || []) {
      if (!usedEvents.has(ev) && !ev.text && !ev.transferTo && !ev.commands) warnings.push(`${e.key}.${ev.name} is not in "links" and does nothing.`);
    }
  }
  return {
    maps: Object.values(entries).map(e => ({ key: e.key, mapId: e.mapId, name: project.mapInfos()[e.mapId]?.name, built: !!e.bp, created: !!built[e.key]?.created, width: project.map(e.mapId).width, height: project.map(e.mapId).height, tilesetId: project.map(e.mapId).tilesetId, warnings: built[e.key]?.warnings || [], notes: built[e.key]?.notes || [], entry: e.bp?.entry })),
    links: report,
    warnings,
  };
}

/**
 * What a lighting artist would check on a dark map: is anything too dark to read, is
 * there a long walk with no light on the way to somewhere, are the ways in and out lit,
 * are there too many colours, is it lit so evenly that the dark does nothing.
 * Returns { warnings, notes }; the notes say what was checked, so a pass is not silence.
 * A map in daylight gets neither.
 */
function lightReview(map, baked, tileset, { entry = null, dark = null, exits: declared = null, chosenDark = false, rooms = false, lowered = false } = {}) {
  const out = [], notes = [];
  const done = () => ({ warnings: out, notes });
  const level = baked.floorLevel ?? baked.ambientLevel; // the darkest floor, when rooms have their own ambient
  if (level >= 0.62) return done(); // daylight, dusk, a bright interior
  const W = map.width, H = map.height, T = baked.tileLight;
  const walk = (x, y) => x >= 0 && y >= 0 && x < W && y < H && baked.grid[y * W + x] === 0 && (!tileset || passableMask(map, tileset.flags, x, y) !== 0);
  if (level < 0.33 && !lowered) { // (lowered: the build itself brought the ambient down over very bright art)
    const text = `the darkest floor on this map is at ${Math.round(level * 100)}% of daylight`;
    if (chosenDark) notes.push(`light: ${text}, as its ambient asks. Under about 30% the unlit parts are hard to read on many screens: the carried light ("player") and the lit route have to do the work.`);
    else out.push(`light: ${text}. Under about 30% the unlit parts of a map stop being readable on many screens; night usually sits at 40-55% ("night", "moonlight"). If the dark is the point, say so with the ambient: "dark", "horror" or "blackout".`);
  }
  const LIT = 0.12;
  const share = Math.round(baked.litShare * 100);
  // places left dark on purpose: "dark": [[x, y, w, h], ...]
  const onPurpose = (x, y) => Array.isArray(dark) && dark.some(r => x >= r[0] && y >= r[1] && x < r[0] + (r[2] || 1) && y < r[1] + (r[3] || 1));

  // Ways in and out: events that transfer the player, and the cells the plan names in
  // "exits" (a road that leaves by the edge of the map has no event on it).
  const exits = map.events.filter(e => e && e.pages.some(p => p.list.some(c => c.code === 201))).map(e => ({ name: e.name, x: e.x, y: e.y }));
  for (const p of Array.isArray(declared) ? declared : []) if (Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1])) exits.push({ name: `exit (${p[0]},${p[1]})`, x: p[0], y: p[1] });
  const start = entry && walk(entry[0], entry[1]) ? entry : exits.length > 1 ? [exits[0].x, exits[0].y] : null;
  const lightAt = (x, y) => Math.max(...[[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0]].map(([dx, dy]) => (x + dx >= 0 && y + dy >= 0 && x + dx < W && y + dy < H ? T[(y + dy) * W + x + dx] : 0)));

  // The ways people walk: from the entry to every way out. Corners and dead ends are meant
  // to be dark; a long unlit run on the way to somewhere is not.
  if (start && baked.lights >= 3) {
    // (people follow the light: the route checked is the one a player would take, along
    // the lit road, not the shortest line across a dark field)
    const prev = new Int32Array(W * H).fill(-2), dist = new Float64Array(W * H).fill(Infinity);
    const buckets = new Map();
    const put = (c, x, y) => { let b = buckets.get(c); if (!b) buckets.set(c, (b = [])); b.push(x, y); };
    dist[start[1] * W + start[0]] = 0; prev[start[1] * W + start[0]] = -1; put(0, start[0], start[1]);
    for (let c = 0, idle = 0; buckets.size && idle < 12; c++) {
      const b = buckets.get(c);
      if (!b) { idle++; continue; }
      idle = 0; buckets.delete(c);
      for (let i = 0; i < b.length; i += 2) {
        const x = b[i], y = b[i + 1];
        if (dist[y * W + x] < c) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          if (!walk(nx, ny) && !exits.some(e => e.x === nx && e.y === ny)) continue;
          const nc = c + (lightAt(nx, ny) >= 0.12 ? 2 : 5);
          if (nc >= dist[ny * W + nx]) continue;
          dist[ny * W + nx] = nc; prev[ny * W + nx] = y * W + x; put(nc, nx, ny);
        }
      }
    }
    let worst = null, routes = 0;
    for (const e of exits) {
      if (prev[e.y * W + e.x] === -2 || (e.x === start[0] && e.y === start[1])) continue;
      routes++;
      let run = 0, runCells = [];
      for (let at = e.y * W + e.x; at >= 0; at = prev[at]) {
        const x = at % W, y = Math.floor(at / W);
        if (T[at] < LIT && !onPurpose(x, y)) { run++; runCells.push([x, y]); }
        else { if (!worst || run > worst.run) worst = { run, cells: runCells, to: e }; run = 0; runCells = []; }
      }
      if (!worst || run > worst.run) worst = { run, cells: runCells, to: e };
    }
    // how long a dark run may be depends on how dark the map is: at night you see the next pool, in a blackout you do not
    const limit = level < 0.36 ? 6 : level < 0.5 ? 9 : 14;
    if (worst && worst.run >= limit) {
      const mid = worst.cells[Math.floor(worst.cells.length / 2)];
      out.push(`light: on the way from the entry to "${worst.to.name}" there are ${worst.run} tiles in a row with no light on them, around (${mid[0]},${mid[1]}). On a map this dark a run of ${limit} or more loses the way: put a light there (whatever the place has: a window, a sign, a strip, a fire), or mark the stretch as dark on purpose with "dark": [[x, y, w, h]].`);
    } else if (routes) notes.push(`light review: ${routes} route(s) from the entry checked, longest run without light ${worst ? worst.run : 0} tile(s) (limit ${limit}).`);
    // the way in
    if (lightAt(start[0], start[1]) < 0.1 && !onPurpose(start[0], start[1])) out.push(`light: the entry (${start[0]},${start[1]}) has no light on it. The first thing a player sees on arriving should be lit: it says where they are.`);
  } else if (baked.lights >= 3) notes.push('light review: no route checked (the plan has no "entry", or no way out: give "exits": [[x, y], ...] for roads that leave by the edge of the map).');
  if (baked.lights >= 4 && baked.litShare < 0.12 && level < 0.5) out.push(`light: ${share}% of the open area is lit. Even a village that is dark between its houses has about a fifth of its ground in someone's light; add sources where people walk or raise "ambient".`);
  // lit so evenly that the dark does nothing (rooms with their own light are judged by the line per room)
  if (!rooms && level < 0.44 && baked.litShare > 0.72) out.push(`light: ${share}% of the open area is lit on a map this dark, so the dark does nothing. Light the main route and what matters (a third to a half of the area) and let side rooms and passages fall back to the ambient level.`);

  // ways out that nothing lights
  const unlit = [];
  for (const e of exits) if (lightAt(e.x, e.y) < 0.1 && !onPurpose(e.x, e.y)) unlit.push(`"${e.name}" (${e.x},${e.y})`);
  if (unlit.length && baked.lights >= 3) out.push(`light: ${unlit.length} way(s) out with no light on them: ${unlit.slice(0, 5).join(", ")}${unlit.length > 5 ? ", ..." : ""}. Players walk towards light: a door or exit that matters gets a lamp, a lit window or a sign; leave only the ones meant to be found dark.`);

  // colour discipline, room by room when rooms have their own light
  const NAMES = [[15, "red"], [45, "orange"], [70, "yellow"], [160, "green"], [200, "cyan"], [255, "blue"], [290, "purple"], [335, "pink"], [361, "red"]];
  const byPlace = new Map();
  for (const src of baked.sources || []) {
    const t = Math.floor(src.y) * W + Math.floor(src.x);
    const place = baked.zoneOf && t >= 0 && t < baked.zoneOf.length ? baked.zoneOf[t] : -1;
    const c = src.color, mx = Math.max(...c), mn = Math.min(...c);
    if (mx - mn < 60) continue; // near white: no hue of its own
    let h = mx === c[0] ? ((c[1] - c[2]) / (mx - mn)) % 6 : mx === c[1] ? (c[2] - c[0]) / (mx - mn) + 2 : (c[0] - c[1]) / (mx - mn) + 4;
    h = (h * 60 + 360) % 360;
    const hues = byPlace.get(place) || byPlace.set(place, []).get(place);
    if (!hues.some(k => Math.min(Math.abs(k - h), 360 - Math.abs(k - h)) < 38)) hues.push(h);
  }
  for (const [place, hues] of byPlace) {
    if (hues.length <= 3) continue;
    const where = place >= 0 ? `in ${baked.zones[place].name ? '"' + baked.zones[place].name + '"' : "zone " + (place + 1)}` : baked.zones && baked.zones.length ? "outside the rooms that have their own ambient" : "on one map";
    const seen = hues.map(h => NAMES.find(n => h < n[0])[1]).join(", ");
    out.push(`light: ${hues.length} different light colours ${where} (${seen}; near-white lights and hues within about 40 degrees of each other are not counted apart). A place reads as a place with one dominant colour, one contrasting accent and at most a third for a single landmark; give the rest the dominant colour or a neutral ("warm", "cold", "panel").`);
  }
  return done();
}

/**
 * A light declared on the thing that emits it. The halo stays on the emitter; dx/dy move
 * only the pool (a shop window lights the pavement in front of it). "lift" is for a lamp
 * on a pole: the pool is at its foot and the halo that many tiles above the pool.
 */
/** Mean luminance (0-255) of an object tile's art, over its opaque pixels. */
const artLumCache = new Map();
function artLuminance(project, tileset, t) {
  if (!tileset) return 255;
  const key = `${tileset.id}:${t.id}:${t.w}x${t.h}`;
  if (artLumCache.has(key)) return artLumCache.get(key);
  let value = 255;
  try {
    const art = new TilesetArt(project, tileset), ts = art.size, cell = new Image(ts * t.w, ts * t.h);
    for (let j = 0; j < t.h; j++) for (let i = 0; i < t.w; i++) art.draw(cell, t.id + i + j * 8, i * ts, j * ts);
    let sum = 0, n = 0;
    // the middle of the tile: the glass, not the frame
    for (let y = Math.floor(cell.height * 0.3); y < cell.height * 0.7; y++) for (let x = Math.floor(cell.width * 0.3); x < cell.width * 0.7; x++) {
      const o = (y * cell.width + x) * 4;
      if (cell.data[o + 3] < 128) continue;
      sum += 0.2126 * cell.data[o] + 0.7152 * cell.data[o + 1] + 0.0722 * cell.data[o + 2]; n++;
    }
    if (n) value = sum / n;
  } catch { /* art that cannot be read is treated as bright */ }
  artLumCache.set(key, value);
  return value;
}

/** Where an object tile's art is glass: its darker part (0-1 per pixel), so a lit pane leaves frame and bars as drawn. */
const glassMaskCache = new Map();
function glassMask(project, tileset, t) {
  if (!tileset) return null;
  const key = `${tileset.id}:${t.id}:${t.w}x${t.h}`;
  if (glassMaskCache.has(key)) return glassMaskCache.get(key);
  let mask = null;
  try {
    const art = new TilesetArt(project, tileset), ts = art.size, w = ts * t.w, h = ts * t.h, cell = new Image(w, h);
    for (let j = 0; j < t.h; j++) for (let i = 0; i < t.w; i++) art.draw(cell, t.id + i + j * 8, i * ts, j * ts);
    const lum = new Float32Array(w * h), seen = [];
    for (let i = 0; i < w * h; i++) {
      if (cell.data[i * 4 + 3] < 128) { lum[i] = -1; continue; }
      lum[i] = 0.2126 * cell.data[i * 4] + 0.7152 * cell.data[i * 4 + 1] + 0.0722 * cell.data[i * 4 + 2];
      seen.push(lum[i]);
    }
    if (seen.length > 16) {
      seen.sort((a, b) => a - b);
      const lo = seen[Math.floor(seen.length * 0.2)], hi = seen[Math.floor(seen.length * 0.8)];
      // two tones (glass and frame): split between them; one tone: all of it is glass
      const split = hi - lo > 28 ? (lo + hi) / 2 : hi + 20, soft = Math.max(10, (hi - lo) / 4);
      const data = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) data[i] = lum[i] < 0 ? 0 : Math.max(0, Math.min(1, (split - lum[i]) / soft + 0.5));
      mask = { w, h, data };
    }
  } catch { /* unreadable art: the whole inset box is lit */ }
  glassMaskCache.set(key, mask);
  return mask;
}

function emitterLight(l, ex, ey) {
  if (l.aim !== undefined && l.cone === undefined) {
    const angle = { right: 0, down: 90, left: 180, up: 270 }[l.aim] ?? Number(l.aim);
    if (!Number.isFinite(angle)) throw new RmmzError('light.aim: "down", "up", "left", "right" or an angle in degrees (0 right, 90 down).');
    l = { ...l, cone: { angle, spread: l.spread ?? 100 } };
  }
  const moved = l.dx !== undefined || l.dy !== undefined;
  const lifted = l.lift !== undefined;
  // The kind of fixture, when the plan does not say: read from what the light is called.
  // A lamp on a post shades its own foot, a candle has little reach, a screen shines
  // forwards (down the screen), a crystal has no bright heart.
  let profile = l.profile;
  if (profile === undefined && l.strip === undefined && typeof l.color === "string") {
    const c = l.color;
    if (c === "candle") profile = "candle";
    else if (c === "fire" || c === "torch") profile = "fire";
    else if (c === "screen" || c === "console" || c === "holo") profile = "screen";
    else if (c === "flood" || c === "halogen") profile = l.cone ? "flood" : undefined;
    else if (["pod", "reactor", "grow", "lime", "teal", "purple", "cyan", "magenta", "green"].includes(c) && !l.cone) profile = "glow";
    else if (lifted && Number(l.lift) >= 0.8 && !l.cone) profile = "post";
  }
  if (profile === "screen" && l.cone === undefined) l = { ...l, cone: { angle: 90, spread: 170 } };
  return {
    x: ex + (l.dx || 0), y: ey + (l.dy || 0), exact: true, radius: l.radius, color: l.color, intensity: l.intensity, glow: l.glow, cone: l.cone, strip: l.strip, squash: l.squash, rough: l.rough, profile, high: l.high,
    // (a strip is the light itself: moved, its line of halo moves with it)
    lift: l.lift, hx: lifted || (l.strip !== undefined && moved) ? undefined : ex, hy: lifted || (l.strip !== undefined && moved) ? undefined : ey, auto: !moved && !lifted,
  };
}
