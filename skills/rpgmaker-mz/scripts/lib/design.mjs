// Map design tooling: build a map from a text blueprint, automatic wall shadows,
// decoration objects, copying regions between maps, reachability analysis, and
// registering / flagging tilesets.

import fs from "node:fs";
import path from "node:path";
import { RmmzError, mapFileName } from "./project.mjs";
import {
  TILE, isAutotile, autotileKind, makeAutotileId, getTile, setTile, inBounds, reshapeAutotiles, resizeMap, blankMap, createMap,
  passableMask, checkPassage, addEvent,
} from "./maps.mjs";
import { page, route } from "./builder.mjs";
import { pngSize } from "./png.mjs";

const LAYERS = { ground: 0, overlay: 1, object: 2, upper: 2, top: 3, object2: 3 };
const DECOR_TAG = "<rmmz-decor>";

const isWallTile = id => id >= TILE.A3; // A3 and A4: building walls, wall tops and wall faces

/**
 * Editor-style automatic shadows: a non-wall ground tile gets a shadow on its left
 * half when the tiles to its left and upper-left are both walls.
 */
export function autoShadows(map) {
  let n = 0;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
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
export function buildBlueprint(project, bp, { baseDir = "." } = {}) {
  const rows = bp.rows;
  if (!Array.isArray(rows) || !rows.length) throw new RmmzError("Blueprint needs \"rows\": an array of equal-length strings.");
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
    mapId = createMap(project, { name: bp.new.name, parentId: bp.new.parent || 0, tilesetId: bp.new.tileset || 1, displayName: bp.new.displayName || "", width, height });
    created = true;
  }
  const map = project.map(mapId);
  if (bp.tileset) {
    if (!project.exists("tileset", bp.tileset)) throw new RmmzError(`Tileset #${bp.tileset} does not exist.`);
    map.tilesetId = bp.tileset;
  }
  const tileset = project.table("tileset")[map.tilesetId];
  if (map.width !== width || map.height !== height) resizeMap(map, width, height);
  const fresh = blankMap({ width, height });
  map.data = fresh.data;

  const warnings = [];
  const check = (t, layer, where) => {
    if (layer <= 1 && t.id && t.id < TILE.A5) warnings.push(`${where}: tile ${t.id} is a B-E tile on a ground layer; it will be hidden under nothing but cannot hold autotile borders. Use "object" for B-E tiles.`);
    if (layer >= 2 && t.id >= TILE.A5) warnings.push(`${where}: tile ${t.id} is an A tile on an upper layer; the editor only puts A tiles on the ground layers.`);
    if (t.id && tileset) {
      const slot = t.id >= TILE.A1 ? (autotileKind(t.id) < 16 ? 0 : autotileKind(t.id) < 48 ? 1 : autotileKind(t.id) < 80 ? 2 : 3) : t.id >= TILE.A5 ? 4 : 5 + Math.floor(t.id / 256);
      if (!tileset.tilesetNames[slot]) warnings.push(`${where}: tile ${t.id} belongs to sheet ${["A1", "A2", "A3", "A4", "A5", "B", "C", "D", "E"][slot]}, which tileset #${tileset.id} "${tileset.name}" does not have; it will be invisible.`);
    }
  };
  const seenWarn = new Set();
  const stamped = new Map(); // "x,y,z" -> symbol that put a multi-tile object there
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
    const wk = `obj.${t.id}.${z}`;
    if (!seenWarn.has(wk)) {
      seenWarn.add(wk);
      check(t, z, label);
    }
    for (let dy = 0; dy < t.h; dy++) {
      for (let dx = 0; dx < t.w; dx++) {
        const cx = o.x + dx;
        const cy = o.y + dy;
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
        for (const z of [3, 2]) {
          const id = getTile(map, x, y, z);
          if (!id || (f[id] | 0) & 0x10) continue;
          if (((f[id] | 0) & 0x0f) === 0) holes.push({ x, y, id });
          break;
        }
      }
    }
    if (holes.length) {
      const ids = [...new Set(holes.map(h => h.id))].sort((a, b) => a - b);
      warnings.push(`${holes.length} blocked cell(s) became walkable because a walkable object tile sits on top (e.g. at ${holes.slice(0, 4).map(h => `(${h.x},${h.y})`).join(", ")}). Wall-mounted things should be "star": rmmz tileset flag ${tileset.id} star ${ids.join(",")}`);
    }
  }

  for (const [region, rects] of Object.entries(bp.regions || {})) {
    for (const [x0, y0, x1, y1] of rects) {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) setTile(map, x, y, 5, Number(region));
    }
  }
  for (let z = 0; z < 4; z++) reshapeAutotiles(map, z);
  const shadows = bp.shadows === false ? 0 : autoShadows(map);

  // decoration events
  let removed = 0;
  for (let i = 1; i < map.events.length; i++) {
    if (map.events[i] && String(map.events[i].note || "").includes(DECOR_TAG)) {
      map.events[i] = null;
      removed++;
    }
  }
  while (map.events.length > 1 && map.events[map.events.length - 1] === null) map.events.pop();
  const decor = [];
  for (const d of bp.decor || []) {
    if (!Number.isInteger(d.x) || !Number.isInteger(d.y) || !inBounds(map, d.x, d.y)) throw new RmmzError(`decor "${d.name || d.sheet}": position (${d.x},${d.y}) is outside the ${width}x${height} map.`);
    if (!d.sheet && !d.tile) throw new RmmzError(`decor at (${d.x},${d.y}) needs "sheet" (a file in img/characters) or "tile" (a tile id).`);
    if (d.sheet && !fs.existsSync(project.path("img", "characters", d.sheet + ".png"))) warnings.push(`decor "${d.name || d.sheet}": img/characters/${d.sheet}.png does not exist.`);
    const tile = d.tile !== undefined ? resolveTile(d.tile, tiles, "decor.tile") : null;
    const ev = {
      id: 0, name: d.name || `decor_${d.sheet || d.tile}`, note: DECOR_TAG + (d.note ? " " + d.note : ""), x: d.x, y: d.y,
      pages: [page({
        image: tile ? { tileId: tile.id } : { characterName: d.sheet, characterIndex: d.index ?? 0, direction: d.direction ?? 2, pattern: d.pattern ?? 0 },
        priority: d.priority ?? "same", through: !!d.through, stepAnime: !!d.stepAnime, walkAnime: false,
        directionFix: d.directionFix ?? true,
        ...(d.moveRoute ? { moveType: "custom", moveRoute: route(d.moveRoute, { repeat: true }) } : {}),
      })],
    };
    decor.push({ id: addEvent(map, ev), name: ev.name, x: d.x, y: d.y });
  }
  return { mapId, created, width, height, shadows, decor, decorRemoved: removed, warnings };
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
    if (isSolid) {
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

export { mapFileName };
