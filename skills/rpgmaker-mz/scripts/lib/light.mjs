/**
 * Baked lighting: two pictures of a whole map computed from its light sources and
 * the walls that stop them.
 *
 *   light  multiplied over the map: the darkness of the place, the pools of light in
 *          it, window light on the floor, shadows of a canopy, shadows where walls
 *          meet the floor
 *   glow   added on top: halos around the sources, shafts of light, haze
 *
 * In game a small helper plugin shows both; `rmmz map render` applies them the same way.
 */
import { RmmzError } from "./project.mjs";
import { TILE, autotileKind, autotileType, getTile } from "./maps.mjs";
import { Image } from "./png.mjs";

export const LIGHT_PLUGIN = "RMMZ_LightLayer";
export const LIGHT_SCALE = 2; // the baked pictures have 1/2 of the map's resolution (1/4 for very large maps)

// Light colours follow what emits them. The warm ones sit on the black-body curve:
// a flame near 1900 K, a filament lamp near 2700-3000 K, a street lamp's sodium orange.
const PRESETS = {
  // flames and filaments
  candle: [255, 156, 60], fire: [255, 140, 48], torch: [255, 140, 48], lantern: [255, 170, 84],
  warm: [255, 184, 112], lamp: [255, 184, 112], tungsten: [255, 184, 112], sodium: [255, 164, 66], halogen: [255, 214, 170],
  // cold electric light
  white: [255, 250, 244], cold: [214, 228, 255], fluorescent: [222, 240, 232], mercury: [196, 232, 226], led: [226, 236, 255], screen: [150, 190, 255],
  // sky
  sun: [255, 238, 200], golden_sun: [255, 206, 140], moon: [176, 204, 255],
  // neon and signs: saturated at the edge of the pool, the core goes towards white by itself
  neon_pink: [255, 84, 196], pink: [255, 84, 196], magenta: [236, 70, 220], purple: [176, 110, 255], neon_blue: [84, 150, 255], blue: [84, 150, 255],
  cyan: [70, 226, 240], teal: [70, 214, 200], green: [120, 244, 150], lime: [200, 255, 80], red: [255, 76, 66], amber: [255, 176, 48], yellow: [255, 226, 110],
};
// Ambient: what the map is multiplied by where no light reaches. Night on film is about
// two stops under day, not black: the unlit parts of a map must stay readable.
const AMBIENT = {
  day: [255, 255, 255], overcast: [226, 232, 240], golden: [255, 232, 188], sunset: [255, 196, 156], forest: [205, 228, 190],
  dusk: [200, 170, 190], evening: [165, 150, 186], blue_hour: [140, 156, 210],
  moonlight: [135, 158, 205], night: [120, 140, 191], neon_night: [118, 120, 176],
  interior: [176, 172, 176], dim: [128, 128, 150], interior_night: [112, 116, 148], candlelit: [140, 114, 92], tavern: [150, 120, 96], clinic: [170, 184, 190],
  cave: [98, 104, 124], cellar: [92, 92, 108], underwater: [84, 150, 168], snow_night: [150, 168, 208],
  dark: [70, 76, 120], horror: [62, 70, 96],
};
const lum = c => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

function color(value, what, table) {
  if (Array.isArray(value) && value.length >= 3 && value.every(n => Number.isFinite(n))) return value.slice(0, 3).map(n => Math.max(0, Math.min(255, n)));
  if (typeof value === "string" && table[value]) return table[value];
  throw new RmmzError(`${what}: give [r, g, b] (0-255) or one of ${Object.keys(table).join(", ")}.`);
}

/** 0 = light passes, 1 = wall face (takes light, stops it), 2 = roof or ceiling (stays dark). */
export function lightGrid(map, extraBlock = null) {
  const grid = new Uint8Array(map.width * map.height);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const id = getTile(map, x, y, 0);
      let v = 0;
      if (id >= TILE.A3) v = autotileType(autotileKind(id)) === "wall" ? 1 : 2; // A3 and A4: buildings, walls, ceilings
      if (!id) v = 2;
      if (extraBlock && extraBlock(x, y)) v = v || 1;
      grid[y * map.width + x] = v;
    }
  }
  return grid;
}

/** A light colour (preset name or [r, g, b]) as #rrggbb, for the plugin's note tags. */
export function lightHex(value, what = "light colour") {
  return "#" + color(value ?? "warm", what, PRESETS).map(n => Math.round(n).toString(16).padStart(2, "0")).join("");
}

// ---- small numeric helpers ----------------------------------------------------------

function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** Smooth value noise, 0..1, two octaves. */
function noise(x, y, seed) {
  let total = 0, amp = 0.65, norm = 0;
  for (let o = 0; o < 2; o++) {
    const xi = Math.floor(x), yi = Math.floor(y);
    const fx = smooth(x - xi), fy = smooth(y - yi);
    const a = hash2(xi, yi, seed + o), b = hash2(xi + 1, yi, seed + o), c = hash2(xi, yi + 1, seed + o), d = hash2(xi + 1, yi + 1, seed + o);
    total += amp * ((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy);
    norm += amp;
    amp *= 0.5; x = x * 2 + 17.3; y = y * 2 + 9.1;
  }
  return total / norm;
}
/** Separable box blur of a float buffer with `ch` channels. */
function blur(buf, W, H, ch, radius, passes) {
  if (radius < 1) return buf;
  let src = buf;
  for (let p = 0; p < passes; p++) {
    for (const horizontal of [true, false]) {
      const out = new Float32Array(src.length);
      const n = horizontal ? W : H, m = horizontal ? H : W;
      for (let j = 0; j < m; j++) {
        for (let c = 0; c < ch; c++) {
          let sum = 0, count = 0;
          const at = i => (horizontal ? (j * W + i) * ch + c : (i * W + j) * ch + c);
          for (let i = 0; i <= Math.min(radius, n - 1); i++) { sum += src[at(i)]; count++; }
          for (let i = 0; i < n; i++) {
            out[at(i)] = sum / count;
            const add = i + radius + 1, drop = i - radius;
            if (add < n) { sum += src[at(add)]; count++; }
            if (drop >= 0) { sum -= src[at(drop)]; count--; }
          }
        }
      }
      src = out;
    }
  }
  return src;
}

/**
 * spec: {
 *   ambient,
 *   lights:  [{ x, y, radius, color, intensity, glow, lift, source, cone: { angle, spread } }],
 *   windows: [{ x, y, width, length, skew, color, intensity, panes: [cols, rows] }],
 *   sun:     { angle, length, strength }   shadows that buildings throw on open ground
 *   shafts:  { angle, at: [[x, y], ...], count, length, width, color, intensity, seed, floorOnly },
 *   haze:    { color, strength, noise, scale, seed, everywhere },
 *   dapple:  { strength, scale, seed },
 *   occlusion: 0..1 (shadow where walls meet the floor; default 0.22, 0 turns it off)
 *   bounce: 0..1 (light spreading softly past each pool; default 0.3, 0 turns it off)
 * }
 * x, y are tile coordinates (a whole number is the centre of that tile).
 * Returns { image, glow (or null), lights, ambient, litShare, resolution }.
 */
export function bakeLight(map, spec, { tileSize = 48, block = null } = {}) {
  const big = map.width * map.height * (tileSize / LIGHT_SCALE) ** 2 > 2600000;
  const res = Math.max(4, Math.round(tileSize / (big ? LIGHT_SCALE * 2 : LIGHT_SCALE))); // pixels per tile in the baked pictures
  const W = map.width * res, H = map.height * res;
  const ambient = color(spec.ambient ?? "night", "ambient", AMBIENT);
  const grid = lightGrid(map, block);
  const cell = (x, y) => (x < 0 || y < 0 || x >= map.width || y >= map.height ? 2 : grid[y * map.width + x]);
  const acc = new Float32Array(W * H * 3);   // light added to the ambient level
  const glow = new Float32Array(W * H * 3);  // light added on top of the finished picture
  const emit = new Float32Array(W * H * 3);  // floor for the multiplied picture on the emitters themselves
  let hasGlow = false;

  // ---- point lights -------------------------------------------------------------
  const lights = (spec.lights || []).map((l, i) => {
    if (!Number.isFinite(l.x) || !Number.isFinite(l.y)) throw new RmmzError(`lights[${i}]: needs x and y in tiles.`);
    const cone = l.cone ? { angle: ((Number(l.cone.angle ?? 90) * Math.PI) / 180), spread: (Math.max(5, Number(l.cone.spread ?? 70)) * Math.PI) / 180 } : null;
    return {
      x: l.x + (!l.exact && Number.isInteger(l.x) ? 0.5 : 0), y: l.y + (!l.exact && Number.isInteger(l.y) ? 0.5 : 0),
      radius: Math.max(0.5, Number(l.radius) || 4), color: color(l.color ?? "warm", `lights[${i}].color`, PRESETS), intensity: Math.max(0, l.intensity ?? 1),
      // "lift": the lamp is drawn that many tiles above the spot of ground it lights
      // (a street lamp's head); the halo sits on the lamp, the pool on the ground.
      // "source": false is a light whose emitter is out of sight: a pool with no halo.
      glow: l.source === false ? 0 : Math.max(0, Math.min(1, l.glow ?? 0.4)), lift: Math.max(0, Number(l.lift) || 0), cone,
    };
  });
  for (const L of lights) {
    // a source placed inside a wall (a wall lamp, a neon sign) shines from the face outwards
    const own = cell(Math.floor(L.x), Math.floor(L.y));
    const x0 = Math.max(0, Math.floor((L.x - L.radius) * res)), x1 = Math.min(W - 1, Math.ceil((L.x + L.radius) * res));
    const y0 = Math.max(0, Math.floor((L.y - L.radius) * res)), y1 = Math.min(H - 1, Math.ceil((L.y + L.radius) * res));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const tx = (px + 0.5) / res, ty = (py + 0.5) / res;
        const dx = tx - L.x, dy = ty - L.y;
        const d = Math.hypot(dx, dy);
        if (d > L.radius) continue;
        const target = cell(Math.floor(tx), Math.floor(ty));
        if (target === 2) continue;
        let shape = 1;
        if (L.cone && d > 0.35) {
          let da = Math.abs(Math.atan2(dy, dx) - L.cone.angle);
          if (da > Math.PI) da = 2 * Math.PI - da;
          shape = smooth(1 - (da - L.cone.spread / 2) / (L.cone.spread * 0.35 + 0.05));
          if (shape <= 0) continue;
        }
        // walk the ray: open cells pass; a wall face may be entered and crossed only into
        // more wall face (the two or three rows of one wall); anything after that is dark
        let ok = true;
        let state = own === 1 ? "source-wall" : "open"; // source-wall -> open -> wall -> (dark)
        const steps = Math.max(1, Math.ceil(d * 4));
        for (let s = 1; s <= steps && ok; s++) {
          const c = cell(Math.floor(L.x + (dx * s) / steps), Math.floor(L.y + (dy * s) / steps));
          if (c === 2) ok = false;
          else if (state === "source-wall") state = c === 1 ? state : "open";
          else if (state === "open") state = c === 1 ? "wall" : state;
          else if (c === 0) ok = false;
        }
        if (!ok) continue;
        const f = 1 - (d / L.radius) ** 2;
        const k = f * f * L.intensity * shape;
        // close to the source a coloured light is nearly white; its colour shows in the falloff
        const wm = 0.38 * (1 - smooth(d / (L.radius * 0.55)));
        const o = (py * W + px) * 3;
        acc[o] += (L.color[0] + (255 - L.color[0]) * wm) * k;
        acc[o + 1] += (L.color[1] + (255 - L.color[1]) * wm) * k;
        acc[o + 2] += (L.color[2] + (255 - L.color[2]) * wm) * k;
      }
    }
    // the halo: what makes a lamp look lit instead of merely less dark
    if (L.glow > 0) {
      hasGlow = true;
      // a tight core on the emitter and a faint bloom around it: a wide saturated disc
      // reads as a blob lying on the ground, not as a lamp
      const hr = Math.max(0.4, Math.min(0.8, L.radius * 0.16)), hb = hr * 2.4;
      const hx = L.x, hy = L.y - L.lift;
      const gx0 = Math.max(0, Math.floor((hx - hb) * res)), gx1 = Math.min(W - 1, Math.ceil((hx + hb) * res));
      const gy0 = Math.max(0, Math.floor((hy - hb) * res)), gy1 = Math.min(H - 1, Math.ceil((hy + hb) * res));
      for (let py = gy0; py <= gy1; py++) {
        for (let px = gx0; px <= gx1; px++) {
          const dist = Math.hypot((px + 0.5) / res - hx, (py + 0.5) / res - hy);
          if (dist >= hb) continue;
          const d = dist / hr;
          const core = d < 1 ? (1 - d * d) ** 3 : 0;
          const k = (core * 0.75 + (1 - (dist / hb) ** 2) ** 2 * 0.2) * L.glow * Math.min(1.2, L.intensity);
          const o = (py * W + px) * 3;
          for (let c = 0; c < 3; c++) {
            glow[o + c] += (L.color[c] + (255 - L.color[c]) * 0.5 * core) * k;
            // the emitter is not darkened by the night around it: its art keeps its colours
            emit[o + c] = Math.max(emit[o + c], 255 * Math.min(1, core * 1.6 + (1 - (dist / hb) ** 2) * 0.35) * Math.min(1, L.glow * 2));
          }
        }
      }
    }
  }

  // ---- window light: the shape of a window thrown on the floor below it --------------
  const windows = (spec.windows || []).map((w, i) => {
    if (!Number.isFinite(w.x) || !Number.isFinite(w.y)) throw new RmmzError(`windows[${i}]: needs x and y (the window's tile on the wall).`);
    return {
      x: w.x, y: w.y, width: Math.max(0.5, Number(w.width) || 1), length: Math.max(1, Number(w.length) || 3), skew: Number(w.skew ?? 0.5),
      color: color(w.color ?? "sun", `windows[${i}].color`, PRESETS), intensity: Math.max(0, w.intensity ?? 0.9),
      panes: Array.isArray(w.panes) ? [Math.max(1, w.panes[0] | 0), Math.max(1, w.panes[1] | 0)] : [2, 2],
    };
  });
  for (const w of windows) {
    let top = Math.floor(w.y);
    while (top < map.height && cell(Math.floor(w.x), top) !== 0) top++; // first floor row under the wall
    if (top >= map.height || top - Math.floor(w.y) > 5) throw new RmmzError(`windows: the window at (${w.x},${w.y}) has no floor under it within 5 rows. x, y is the window's tile on a wall; its light falls on the floor below that wall.`);
    const y0 = top + 0.15;
    const cx = w.x + w.width / 2;
    const px0 = Math.max(0, Math.floor((w.x - Math.abs(w.skew) * w.length - w.width) * res)), px1 = Math.min(W - 1, Math.ceil((w.x + w.width * 2 + Math.abs(w.skew) * w.length) * res));
    for (let py = Math.floor(y0 * res); py <= Math.min(H - 1, Math.ceil((y0 + w.length) * res)); py++) {
      const ty = (py + 0.5) / res;
      const t = (ty - y0) / w.length;
      if (t < 0 || t > 1) continue;
      for (let px = px0; px <= px1; px++) {
        const tx = (px + 0.5) / res;
        if (cell(Math.floor(tx), Math.floor(ty)) !== 0) continue;
        const u = (tx - w.skew * (ty - y0) - cx) / (w.width * (1 + 0.3 * t)) + 0.5;
        if (u < 0 || u > 1) continue;
        // nothing solid between the wall and this spot, along the beam
        let clear = true;
        for (let yy = top; yy < Math.floor(ty) && clear; yy++) if (cell(Math.floor(tx - w.skew * (ty - (yy + 0.5))), yy) !== 0) clear = false;
        if (!clear) continue;
        const bar = v => { const f = v - Math.floor(v); return 0.12 + 0.88 * smooth((Math.min(f, 1 - f) - 0.05) / 0.06); };
        const frame = smooth(Math.min(u, 1 - u) / 0.05) * smooth(Math.min(t, 1 - t) / 0.04);
        const k = w.intensity * frame * bar(u * w.panes[0]) * bar(t * w.panes[1]) * (1 - 0.55 * t);
        const o = (py * W + px) * 3;
        for (let c = 0; c < 3; c++) { acc[o + c] += w.color[c] * k; glow[o + c] += w.color[c] * k * 0.22; }
        hasGlow = true;
      }
    }
  }

  // Shafts and haze hang in the air: they cross roofs and walls, but not the void
  // outside the map's tiles. "floorOnly" keeps them off ceilings (interiors).
  const voidAt = (px, py) => !getTile(map, Math.floor(px / res), Math.floor(py / res), 0);
  const skip = (o, px, py) => (o.floorOnly ? grid[Math.floor(py / res) * map.width + Math.floor(px / res)] === 2 : voidAt(px, py));

  const dapple = spec.dapple ? (spec.dapple === true ? {} : spec.dapple) : null;
  const dStrength = dapple ? Math.max(0, Math.min(0.9, dapple.strength ?? 0.35)) : 0;
  const dScale = dapple ? Math.max(0.4, Number(dapple.scale) || 1.7) : 1, dSeed = dapple ? dapple.seed ?? 3 : 0;

  // ---- shafts: a few short beams, each falling through an opening --------------------
  // A shaft of light only exists where something lets a little light through and stops
  // the rest: a gap in a canopy, a hole in a roof, a high window. Each one is a short
  // wedge that ends in a patch of light on the ground.
  let beamCount = 0;
  if (spec.shafts) {
    const s = spec.shafts === true ? {} : spec.shafts;
    const col = color(s.color ?? "sun", "shafts.color", PRESETS);
    const angle = ((Number(s.angle ?? 115)) * Math.PI) / 180; // the way the light travels: 90 = straight down
    const ax = Math.cos(angle), ay = Math.sin(angle), nx = -ay, ny = ax;
    const rand = rng(s.seed ?? map.width * 131 + map.height * 17 + 5);
    const length = Math.max(1.5, Number(s.length) || 4.5), width = Math.max(0.2, Number(s.width) || 0.7);
    const intensity = Math.max(0, s.intensity ?? 0.16);
    let anchors = [];
    if (Array.isArray(s.at) && s.at.length) {
      anchors = s.at.map((p, i) => {
        const [x, y] = Array.isArray(p) ? p : [p.x, p.y];
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RmmzError(`shafts.at[${i}]: give [x, y], the spot on the ground where the light lands.`);
        return { x: x + (Number.isInteger(x) ? 0.5 : 0), y: y + (Number.isInteger(y) ? 0.5 : 0), length: p.length, width: p.width };
      });
    } else if (dapple) {
      // through the gaps of the canopy: where the flecks of sun are
      const open = [];
      for (let ty = 0; ty < map.height; ty++) for (let tx = 0; tx < map.width; tx++) {
        if (grid[ty * map.width + tx] === 0 && noise((tx + 0.5) / dScale, (ty + 0.5) / dScale, dSeed) > 0.6) open.push([rand(), tx + 0.5, ty + 0.5]);
      }
      open.sort((a, b) => a[0] - b[0]);
      const count = Math.max(1, Math.round(s.count ?? Math.min(6, Math.max(2, open.length / 16))));
      for (const o of open) {
        if (anchors.length >= count) break;
        if (anchors.every(a => Math.hypot(a.x - o[1], a.y - o[2]) >= 5)) anchors.push({ x: o[1], y: o[2] });
      }
    } else {
      throw new RmmzError('light.shafts: a shaft of light needs an opening. Give "at": [[x, y], ...] (where the light lands: under a gap in the trees, a hole in the roof, a high window) or use it with "dapple" (the shafts then fall through the canopy). Open streets and fields have no shafts: "sun" gives daylight its direction there.');
    }
    const beams = [];
    for (const a of anchors) {
      const n = 2 + Math.floor(rand() * 2);
      const len = Math.max(1.5, Number(a.length) || length), w0 = Math.max(0.2, Number(a.width) || width);
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * w0 * 1.5 + (rand() - 0.5) * w0 * 0.6;
        beams.push({ ex: a.x + nx * off, ey: a.y + ny * off, len: len * (0.75 + rand() * 0.45), w: w0 * (0.6 + rand() * 0.6), s: 0.6 + rand() * 0.4 });
      }
    }
    beamCount = beams.length;
    for (const b of beams) {
      const sx = b.ex - ax * b.len, sy = b.ey - ay * b.len;
      const m = b.w * 1.4;
      const bx0 = Math.max(0, Math.floor((Math.min(sx, b.ex) - m) * res)), bx1 = Math.min(W - 1, Math.ceil((Math.max(sx, b.ex) + m) * res));
      const by0 = Math.max(0, Math.floor((Math.min(sy, b.ey) - m) * res)), by1 = Math.min(H - 1, Math.ceil((Math.max(sy, b.ey) + m) * res));
      for (let py = by0; py <= by1; py++) {
        for (let px = bx0; px <= bx1; px++) {
          if (skip(s, px, py)) continue;
          const tx = (px + 0.5) / res, ty = (py + 0.5) / res;
          const o = (py * W + px) * 3;
          // the beam: narrow and faint at the top, wider and brighter towards the ground
          const t = ((tx - sx) * ax + (ty - sy) * ay) / b.len;
          if (t > 0 && t < 1) {
            const d = Math.abs((tx - sx) * nx + (ty - sy) * ny) / (b.w * (0.45 + 0.55 * t));
            if (d < 1) {
              const k = (1 - d * d) ** 2 * smooth(t / 0.35) * smooth((1 - t) / 0.08) * (0.45 + 0.55 * t) * b.s * intensity;
              glow[o] += col[0] * k; glow[o + 1] += col[1] * k; glow[o + 2] += col[2] * k;
            }
          }
          // the patch of light where it lands
          const pd = Math.hypot(tx - b.ex, ty - b.ey) / (b.w * 1.3);
          if (pd < 1 && grid[Math.floor(ty) * map.width + Math.floor(tx)] === 0) {
            const k = (1 - pd * pd) ** 2 * b.s * intensity;
            acc[o] += col[0] * k * 1.2; acc[o + 1] += col[1] * k * 1.2; acc[o + 2] += col[2] * k * 1.2;
            glow[o] += col[0] * k * 0.45; glow[o + 1] += col[1] * k * 0.45; glow[o + 2] += col[2] * k * 0.45;
          }
        }
      }
    }
    hasGlow = hasGlow || beams.length > 0;
  }

  // ---- haze: mist, dust in the air, the tint of water -------------------------------
  if (spec.haze) {
    const h = spec.haze === true ? {} : spec.haze;
    const col = color(h.color ?? "cold", "haze.color", PRESETS);
    const strength = Math.max(0, Math.min(1, h.strength ?? 0.15)), scale = Math.max(0.5, Number(h.scale) || 5), seed = h.seed ?? 7;
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        if (skip(h, px, py)) continue;
        const n = h.noise === false ? 1 : 0.35 + 1.1 * noise((px + 0.5) / res / scale, (py + 0.5) / res / scale, seed) ** 1.6;
        const k = strength * n;
        const o = (py * W + px) * 3;
        glow[o] += col[0] * k; glow[o + 1] += col[1] * k; glow[o + 2] += col[2] * k;
      }
    }
    hasGlow = true;
  }

  // ---- shadows of a canopy, and where walls meet the floor ---------------------------
  if (dapple) {
    // the other half of a canopy's shadow: flecks of sun where the leaves let it through
    const col = color(dapple.color ?? "sun", "dapple.color", PRESETS);
    const sunny = Math.max(0, Math.min(1, dapple.sun ?? dStrength * 0.6));
    for (let py = 0; py < H && sunny > 0; py++) {
      for (let px = 0; px < W; px++) {
        if (grid[Math.floor(py / res) * map.width + Math.floor(px / res)] !== 0) continue;
        const k = sunny * smooth((noise((px + 0.5) / res / dScale, (py + 0.5) / res / dScale, dSeed) - 0.56) / 0.2);
        if (k <= 0) continue;
        const o = (py * W + px) * 3;
        glow[o] += col[0] * k; glow[o + 1] += col[1] * k; glow[o + 2] += col[2] * k;
      }
    }
    hasGlow = hasGlow || sunny > 0;
  }
  // soften the hard edges the cell grid leaves
  const soft = Math.max(1, Math.round(res / 12));
  let lit3 = blur(acc, W, H, 3, soft, 2);
  // Light does not end at the rim of its pool: it bounces off the ground and the walls
  // and lifts what is around it a little. Without this a dim patch next to a bright one
  // looks darker than it is and the pools read as separate discs.
  const bounce = Math.max(0, Math.min(1, spec.bounce ?? 0.3));
  if (bounce > 0 && lights.length + windows.length > 0) {
    const wide = blur(lit3, W, H, 3, Math.max(2, Math.round(res * 1.6)), 2);
    const out = new Float32Array(lit3.length);
    for (let py = 0; py < H; py++) {
      const row = Math.floor(py / res) * map.width;
      for (let px = 0; px < W; px++) {
        const o = (py * W + px) * 3;
        const open = grid[row + Math.floor(px / res)] !== 2;
        for (let c = 0; c < 3; c++) out[o + c] = lit3[o + c] + (open ? wide[o + c] * bounce : 0);
      }
    }
    lit3 = out;
  }
  const glow3 = hasGlow ? blur(glow, W, H, 3, soft, 1) : null;

  const occ = Math.max(0, Math.min(0.8, spec.occlusion ?? 0.22));
  let shade = null;
  if (occ > 0) {
    shade = new Float32Array(W * H);
    for (let ty = 0; ty < map.height; ty++) {
      for (let tx = 0; tx < map.width; tx++) {
        if (cell(tx, ty) !== 0) continue;
        const up = cell(tx, ty - 1) !== 0, left = cell(tx - 1, ty) !== 0, right = cell(tx + 1, ty) !== 0, down = cell(tx, ty + 1) !== 0;
        if (!up && !left && !right && !down) continue;
        for (let j = 0; j < res; j++) {
          for (let i = 0; i < res; i++) {
            const fx = (i + 0.5) / res, fy = (j + 0.5) / res;
            let s = 0;
            if (up) s = Math.max(s, (1 - fy / 0.6) * 1);          // the wall above throws the longest shadow
            if (left) s = Math.max(s, (1 - fx / 0.3) * 0.6);
            if (right) s = Math.max(s, (1 - (1 - fx) / 0.3) * 0.6);
            if (down) s = Math.max(s, (1 - (1 - fy) / 0.22) * 0.45);
            if (s > 0) shade[(ty * res + j) * W + tx * res + i] = s * s;
          }
        }
      }
    }
    shade = blur(shade, W, H, 1, soft, 1);
  }

  // ---- sun: what buildings throw on open ground --------------------------------------
  // Outdoors the direction of daylight is read from shadows, not from rays.
  let cast = null, castStrength = 0;
  if (spec.sun) {
    const s = spec.sun === true ? {} : spec.sun;
    const angle = ((Number(s.angle ?? 125)) * Math.PI) / 180; // the way the light travels
    const ax = Math.cos(angle), ay = Math.sin(angle);
    const len = Math.max(0.3, Math.min(6, Number(s.length) || 1.4));
    castStrength = Math.max(0, Math.min(0.8, s.strength ?? 0.32));
    cast = new Float32Array(W * H);
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const tx = (px + 0.5) / res, ty = (py + 0.5) / res;
        if (grid[Math.floor(ty) * map.width + Math.floor(tx)] !== 0) continue;
        for (let d = 0.1; d <= len; d += 0.1) {
          const cx = Math.floor(tx - ax * d), cy = Math.floor(ty - ay * d);
          if (cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) break;
          if (grid[cy * map.width + cx] !== 0) { cast[py * W + px] = smooth((1 - d / len) / 0.3); break; }
        }
      }
    }
    cast = blur(cast, W, H, 1, Math.max(1, Math.round(res / 10)), 2);
  }

  const img = new Image(W, H);
  const tileLight = new Float32Array(map.width * map.height); // light added per tile, 0..1 and over
  let lit = 0;
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      const r = lit3[i * 3], g = lit3[i * 3 + 1], b = lit3[i * 3 + 2];
      if (r + g + b > 24) lit++;
      let base = 1;
      if (dStrength && grid[Math.floor(py / res) * map.width + Math.floor(px / res)] === 0) {
        const n = noise((px + 0.5) / res / dScale, (py + 0.5) / res / dScale, dSeed);
        base = 1 - dStrength * smooth((0.5 - n) / 0.2);
      }
      // light adds to the ambient level; the brightest channel is kept at or under white so colour survives
      let R = ambient[0] * base + r, G = ambient[1] * base + g, B = ambient[2] * base + b;
      const m = Math.max(R, G, B);
      if (m > 255) { R = (R * 255) / m; G = (G * 255) / m; B = (B * 255) / m; }
      if (cast && cast[i] > 0) { const c = castStrength * cast[i]; R *= 1 - c; G *= 1 - c * 0.95; B *= 1 - c * 0.82; } // shade leans blue
      const k = shade ? 1 - occ * Math.min(1, shade[i]) : 1;
      R = Math.max(R * k, emit[i * 3]); G = Math.max(G * k, emit[i * 3 + 1]); B = Math.max(B * k, emit[i * 3 + 2]);
      img.data[i * 4] = R; img.data[i * 4 + 1] = G; img.data[i * 4 + 2] = B; img.data[i * 4 + 3] = 255;
      const t = Math.floor(py / res) * map.width + Math.floor(px / res);
      tileLight[t] += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 / (res * res);
    }
  }
  let glowImage = null;
  if (glow3) {
    glowImage = new Image(W, H);
    for (let i = 0; i < W * H; i++) {
      let R = glow3[i * 3], G = glow3[i * 3 + 1], B = glow3[i * 3 + 2];
      const m = Math.max(R, G, B);
      if (m > 255) { R = (R * 255) / m; G = (G * 255) / m; B = (B * 255) / m; }
      glowImage.data[i * 4] = R; glowImage.data[i * 4 + 1] = G; glowImage.data[i * 4 + 2] = B; glowImage.data[i * 4 + 3] = 255;
    }
  }
  const open = grid.reduce((n, v) => n + (v !== 2 ? 1 : 0), 0) * res * res;
  return { image: img, glow: glowImage, lights: lights.length + windows.length, shafts: beamCount, tileLight, grid, ambientLevel: lum(ambient), colors: lights.map(l => l.color), ambient, litShare: open ? lit / open : 0, resolution: res };
}

function eachSample(target, light, margin, width, height, fn) {
  const w = width ?? target.width - margin, h = height ?? target.height - margin;
  const sx = light.width / w, sy = light.height / h;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(light.height - 1.001, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy), wy = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(light.width - 1.001, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx), wx = fx - x0;
      const o = ((y + margin) * target.width + x + margin) * 4;
      const a = (y0 * light.width + x0) * 4, b = a + 4, c = a + light.width * 4, d = c + 4;
      for (let k = 0; k < 3; k++) {
        const v = (light.data[a + k] * (1 - wx) + light.data[b + k] * wx) * (1 - wy) + (light.data[c + k] * (1 - wx) + light.data[d + k] * wx) * wy;
        fn(o + k, v);
      }
    }
  }
}

/** Multiply a baked light picture over a rendered map (the render's top-left margin is skipped). */
export function applyLight(target, light, { margin = 0, width, height, strength = 1 } = {}) {
  eachSample(target, light, margin, width, height, (o, v) => {
    target.data[o] = (target.data[o] * (255 - (255 - v) * strength)) / 255;
  });
}

/** Add a baked glow picture on top of a rendered map. */
export function applyGlow(target, glow, { margin = 0, width, height, strength = 1 } = {}) {
  eachSample(target, glow, margin, width, height, (o, v) => {
    target.data[o] = Math.min(255, target.data[o] + v * strength);
  });
}

export const lightPresets = { colors: Object.keys(PRESETS), ambient: Object.keys(AMBIENT) };
