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
  candle: [255, 178, 80], fire: [255, 124, 38], torch: [255, 136, 46], lantern: [255, 194, 108],
  warm: [255, 186, 118], lamp: [255, 186, 118], tungsten: [255, 186, 118], sodium: [255, 164, 66], halogen: [255, 214, 170],
  // cold electric light
  white: [255, 250, 244], cold: [214, 228, 255], fluorescent: [222, 240, 232], mercury: [196, 232, 226], led: [226, 236, 255], screen: [150, 190, 255],
  // sky
  sun: [255, 238, 200], golden_sun: [255, 206, 140], moon: [176, 204, 255],
  // neon and signs: saturated at the edge of the pool, the core goes towards white by itself
  neon_pink: [255, 84, 196], pink: [255, 84, 196], magenta: [236, 70, 220], purple: [176, 110, 255], neon_blue: [84, 150, 255], blue: [84, 150, 255],
  cyan: [70, 226, 240], teal: [70, 214, 200], green: [120, 244, 150], lime: [200, 255, 80], red: [255, 76, 66], amber: [255, 176, 48], yellow: [255, 226, 110],
  // sci-fi: light built into the set is tinted, never pure white
  panel: [207, 228, 255], holo: [120, 220, 255], console: [255, 153, 51], grow: [226, 75, 216], pod: [159, 243, 255], reactor: [255, 122, 26], alarm: [255, 70, 58],
  taxi_blue: [70, 120, 255], pad_green: [90, 240, 140], flood: [236, 240, 255],
};
// Ambient: what the map is multiplied by where no light reaches. Night on film is about
// two stops under day, not black: the unlit parts of a map must stay readable.
const AMBIENT = {
  day: [255, 255, 255], overcast: [226, 232, 240], golden: [255, 226, 172], sunset: [255, 196, 156], forest: [226, 236, 212],
  dusk: [226, 180, 164], evening: [165, 150, 186], blue_hour: [140, 156, 210],
  moonlight: [116, 138, 194], night: [104, 124, 180], forest_night: [92, 116, 174], neon_night: [110, 112, 172],
  interior: [176, 172, 176], interior_day: [234, 228, 220], dim: [136, 136, 158], interior_night: [112, 116, 152], candlelit: [140, 114, 92], tavern: [150, 120, 96], clinic: [170, 184, 190],
  cave: [100, 124, 142], cellar: [104, 104, 120], underwater: [84, 150, 168], snow_night: [118, 136, 192],
  dark: [70, 76, 120], horror: [62, 70, 96], blackout: [40, 46, 64],
  // ships, stations, labs: each room's light says what the room is for
  bridge: [110, 127, 168], corridor: [106, 118, 146], engine_room: [140, 104, 84], medbay: [200, 214, 216], lab: [190, 204, 214],
  cryo: [92, 128, 150], hydroponics: [124, 104, 140], hangar: [112, 110, 108], quarters: [158, 136, 108], server_room: [90, 110, 144],
  red_alert: [132, 76, 70], derelict: [70, 80, 100], outpost_night: [78, 92, 138],
};
const GLOW_MAX = 132; // the soft ceiling of the added picture
const LIT_WHITE = 0.32; // how far a light's colour goes towards white on the multiplied picture
export const PROFILES = ["lamp", "candle", "post", "fire", "spot", "glow", "flood", "screen"];
const LIT_LEVEL = 0.8; // a fully lit spot, as a share of the map's own colours
const SPOT1 = [[0, 0]];
const SPOTS = [[0, 0], [0.24, 0.1], [-0.24, -0.1], [0.1, -0.24], [-0.1, 0.24]];
const WINDOW_DIRS = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] };
const lum = c => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

function color(value, what, table) {
  if (Array.isArray(value) && value.length >= 3 && value.every(n => Number.isFinite(n))) return value.slice(0, 3).map(n => Math.max(0, Math.min(255, n)));
  if (typeof value === "string" && table[value]) return table[value];
  throw new RmmzError(`${what}: give [r, g, b] (0-255) or one of ${Object.keys(table).join(", ")}.`);
}

/** 0 = light passes, 1 = wall face (takes light, stops it), 2 = roof or ceiling (stays dark). */
export function lightGrid(map, extraBlock = null, mass = null) {
  const grid = new Uint8Array(map.width * map.height);
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const id = getTile(map, x, y, 0);
      let v = 0;
      if (id >= TILE.A3) v = autotileType(autotileKind(id)) === "wall" ? 1 : 2; // A3 and A4: buildings, walls, ceilings
      if (!id) v = 2;
      if (extraBlock && extraBlock(x, y)) v = v || 1;
      if (!v && mass && mass(x, y)) v = 2;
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
export function bakeLight(map, spec, { tileSize = 48, block = null, solid = null, canopy = null, mass = null, above = null, albedo = null, albedoHi = null } = {}) {
  const big = map.width * map.height * (tileSize / LIGHT_SCALE) ** 2 > 2600000;
  const res = Math.max(4, Math.round(tileSize / (big ? LIGHT_SCALE * 2 : LIGHT_SCALE))); // pixels per tile in the baked pictures
  const W = map.width * res, H = map.height * res;
  const expo = spec.exposure && typeof spec.exposure === "object" ? spec.exposure : {};
  const gainA = Math.max(0.5, Math.min(3, Number(expo.ambient) || 1)), gainG = Math.max(0.5, Math.min(2.5, Number(expo.glow) || 1));
  const exposed = c => { if (gainA === 1) return c; const v = c.map(n => n * gainA), m = Math.max(...v); return m > 244 ? v.map(n => (n * 244) / m) : v; };
  // On a dark map the multiplied picture is kept closer to neutral and the hue goes into the
  // veil (grade): a blue multiplied over grey stone turns it violet and kills what colour
  // the art has, while a veil tints everything alike and leaves the art's colours standing.
  const ambientHue = exposed(color(spec.ambient ?? "night", "ambient", AMBIENT));
  const gradeOn = spec.grade !== false && lum(ambientHue) < 0.62;
  // (a warm, low sun: golden hour, sunset, dusk)
  const warmDay = (() => { const mx = Math.max(...ambientHue, 1), sat = (mx - Math.min(...ambientHue)) / mx; return lum(ambientHue) >= 0.62 && sat > 0.2 && ambientHue[0] > ambientHue[2] ? smooth((sat - 0.2) / 0.15) : 0; })();
  const neutral = c => {
    if (!gradeOn) return c;
    const g = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], mx = Math.max(...c, 1), sat = (mx - Math.min(...c)) / mx;
    const mix = 0.45 * Math.max(0.25, Math.min(1, 1 - (sat - 0.3) / 0.25));
    return c.map(v => v + (g - v) * mix);
  };
  const ambient = neutral(ambientHue);
  const grid = lightGrid(map, block, spec.mass === false ? null : mass);
  const cell = (x, y) => (x < 0 || y < 0 || x >= map.width || y >= map.height ? 2 : grid[y * map.width + x]);
  // zones: rectangles of tiles with their own ambient (a storeroom darker than the hall)
  const zones = (spec.zones || []).map((z, i) => {
    if (![z.x, z.y, z.w, z.h].every(Number.isFinite)) throw new RmmzError(`zones[${i}]: needs x, y, w, h in tiles and an "ambient".`);
    return { x: z.x, y: z.y, w: z.w, h: z.h, name: z.name || null, ambient: neutral(exposed(color(z.ambient ?? "dim", `zones[${i}].ambient`, AMBIENT))) };
  });
  // (their borders are blurred below, so a darker part of a cave has no ruled edge)
  const zoneOf = new Int8Array(map.width * map.height).fill(-1);
  zones.forEach((z, i) => { for (let y = Math.max(0, z.y); y < Math.min(map.height, z.y + z.h); y++) for (let x = Math.max(0, z.x); x < Math.min(map.width, z.x + z.w); x++) zoneOf[y * map.width + x] = i; });
  const acc = new Float32Array(W * H * 3);   // light added to the ambient level
  const wsum = new Float32Array(W * H);      // how much light reaches each spot (1 = one lamp at full strength)
  const top = new Float32Array(W * H * 3);   // per channel, the most any single light gives a spot
  const over = new Float32Array(W * H * 3);  // what the multiplied picture cannot show (brighter than the map itself)
  let hasOver = false;
  const glow = new Float32Array(W * H * 3);  // light added on top of the finished picture
  const emit = new Float32Array(W * H * 3);  // floor for the multiplied picture on the emitters themselves
  let hasGlow = false;
  for (const e of spec.emitCells || []) {
    const [ex, ey, strength = 1] = e;
    if (!(ex >= 0 && ey >= 0 && ex < map.width && ey < map.height)) continue;
    for (let j = 0; j < res; j++) for (let i2 = 0; i2 < res; i2++) { const o = ((ey * res + j) * W + ex * res + i2) * 3; for (let c = 0; c < 3; c++) emit[o + c] = Math.max(emit[o + c], 196 * Math.min(1, strength)); }
  }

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
      // where the emitter itself is drawn, when the pool was moved away from it
      // A pool on the ground is seen from above and in front: a circle of light reads as an
      // ellipse wider than it is deep ("squash"), and no real pool has a compass-drawn rim
      // ("rough": how far its edge wanders; more for a flame).
      sky: l.sky ? 1.22 : 1, high: !!l.high,
      pane: Math.max(0, Math.min(1, Number(l.pane) || 0)), paneBox: Array.isArray(l.paneBox) ? l.paneBox : null, paneMask: l.paneMask || null,
      // "profile": how this kind of fixture spreads its light (see PROFILES)
      profile: (() => { if (l.profile === undefined || l.profile === null) return null; if (!PROFILES.includes(l.profile)) throw new RmmzError(`lights[${i}].profile: one of ${PROFILES.join(", ")}.`); return l.profile; })(),
      squash: Math.max(0.5, Math.min(1, Number(l.squash ?? (l.strip !== undefined && l.strip !== false ? 1 : 0.84)))),
      rough: Math.max(0, Math.min(0.5, Number(l.rough ?? (l.profile === "fire" ? 0.24 : l.profile === "spot" ? 0.03 : l.profile === "glow" ? 0.16 : l.live ? 0.2 : 0.11)))),
      hx: Number.isFinite(l.hx) ? l.hx : null, hy: Number.isFinite(l.hy) ? l.hy : null, pointHalo: !!l.pointHalo, live: !!l.live, liveGain: Number(l.liveGain) || 1,
      // "strip": the light is a line, not a point (half of its vector, from the middle)
      seg: (() => {
        if (l.strip === undefined || l.strip === false) return null;
        let vx, vy;
        if (Array.isArray(l.strip)) [vx, vy] = l.strip;
        else if (typeof l.strip === "object") { const a = ((Number(l.strip.angle) || 0) * Math.PI) / 180, n = Number(l.strip.length) || 2; vx = Math.cos(a) * n; vy = Math.sin(a) * n; }
        else { vx = Number(l.strip) || 2; vy = 0; }
        if (!Number.isFinite(vx) || !Number.isFinite(vy) || (!vx && !vy)) throw new RmmzError(`lights[${i}].strip: a length in tiles (horizontal), [dx, dy], or { length, angle }.`);
        return [vx / 2, vy / 2];
      })(),
    };
  });
  // A strip that ends just short of another one running across it is carried on to meet
  // it: a T or a corner of two lines is one fitting, not two with a dark notch between.
  {
    const strips = lights.filter(L => L.seg && !L.pointHalo);
    for (const A of strips) {
      const la = Math.hypot(A.seg[0], A.seg[1]), ux = A.seg[0] / la, uy = A.seg[1] / la;
      for (const side of [1, -1]) {
        const ex = A.x + A.seg[0] * side, ey = A.y + A.seg[1] * side;
        let grow = 0;
        for (const B of strips) {
          if (B === A) continue;
          const lb = Math.hypot(B.seg[0], B.seg[1]), vx = B.seg[0] / lb, vy = B.seg[1] / lb;
          const cross = ux * vy - uy * vx;
          if (Math.abs(cross) < 0.5) continue; // running the same way: they join end to end already
          // where A's line meets B's line: e + u*t = b + v*s
          const bx = B.x - ex, by = B.y - ey;
          const t = ((bx * vy - by * vx) / cross) * side, sB = (bx * uy - by * ux) / cross;
          if (t > 0.02 && t <= 0.8 && Math.abs(sB) <= lb + 0.55) grow = Math.max(grow, t);
        }
        if (grow > 0) { if (A.hx !== null) A.hx += (ux * side * grow) / 2; if (A.hy !== null) A.hy += (uy * side * grow) / 2; A.x += (ux * side * grow) / 2; A.y += (uy * side * grow) / 2; const n = la + grow / 2; A.seg = [ux * n, uy * n]; }
      }
    }
  }
  // Strips laid end to end are one light: where two meet, the brighter one counts, not
  // their sum (no bead at every joint).
  const stripK = new Float32Array(W * H), stripC = new Float32Array(W * H * 3), stripGlow = new Float32Array(W * H * 3);
  const dayRoom = lum(ambient) >= 0.62 && Number(spec.ceilingDay) > 0 && Number(spec.ceilingDay) < 1; // an interior in daylight
  const dayLights = lum(ambient) >= 0.62 ? (dayRoom ? 0.5 : 0.12) : 1;
  const skyW = new Float32Array(W * H);  // how much sky light (through doors) reaches each spot
  const daySources = [];                 // where daylight comes into a room: [x, y] in tiles
  const reflect = Math.max(0, Math.min(1, Number(spec.reflect === true ? 0.3 : spec.reflect) || 0)); // in daylight a lamp that is on barely shows
  const veil = new Float32Array(W * H * 3); // haze and the colour of the night: added, but not part of what "exposure" brightens
  let hasVeil = false;
  // Where one light reaches and how strongly: write(px, py, k, wm) for every lit pixel
  // (k = strength there, wm = how far its colour goes towards white near the source).
  // what a wall cell is made of: its autotile kind (or its tile, for a pre-drawn one)
  const matOf = (x, y) => { const id = x >= 0 && y >= 0 && x < map.width && y < map.height ? getTile(map, x, y, 0) : 0; return id >= TILE.A1 ? autotileKind(id) : -1; };
  const castPool = (L, write) => {
    // a source placed inside a wall (a wall lamp, a neon sign) shines from the face outwards
    const sgx = L.seg ? Math.abs(L.seg[0]) : 0, sgy = L.seg ? Math.abs(L.seg[1]) : 0, sg2 = sgx * sgx + sgy * sgy;
    const x0 = Math.max(0, Math.floor((L.x - L.radius - sgx) * res)), x1 = Math.min(W - 1, Math.ceil((L.x + L.radius + sgx) * res));
    const y0 = Math.max(0, Math.floor((L.y - L.radius - sgy) * res)), y1 = Math.min(H - 1, Math.ceil((L.y + L.radius + sgy) * res));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const tx = (px + 0.5) / res, ty = (py + 0.5) / res;
        // the nearest point of the light: the light itself, or the closest spot on its strip
        let lx = L.x, ly = L.y;
        if (L.seg) {
          const t = Math.max(-1, Math.min(1, ((tx - L.x) * L.seg[0] + (ty - L.y) * L.seg[1]) / sg2));
          lx += L.seg[0] * t; ly += L.seg[1] * t;
        }
        const own = cell(Math.floor(lx), Math.floor(ly));
        const dx = tx - lx, dy = ty - ly;
        const d = Math.hypot(dx, dy);
        if (d > L.radius) continue;
        const target = cell(Math.floor(tx), Math.floor(ty));
        if (target === 2) continue;
        // the distance the falloff goes by: deeper than wide on the ground, and uneven round the rim
        let de = target === 0 && L.squash < 1 ? Math.hypot(dx, dy / L.squash) : d;
        if (L.rough && d > 0.2) de *= 1 + L.rough * noise(L.x * 3.1 + (dx / d) * 1.3, L.y * 2.7 + (dy / d) * 1.3, 41) * smooth(d / (L.radius * 0.5));
        if (de > L.radius) continue;
        let shape = 1;
        if (L.cone && d > 0.35) {
          let da = Math.abs(Math.atan2(dy, dx) - L.cone.angle);
          if (da > Math.PI) da = 2 * Math.PI - da;
          shape = smooth(1 - (da - L.cone.spread / 2) / (L.cone.spread * 0.35 + 0.05));
          if (shape <= 0) continue;
        }
        // Walk the ray: open cells pass; a wall face may be entered and crossed only into
        // more wall face (the two or three rows of one wall); anything after that is dark.
        // A lamp is not a point: seen from a few spots across it, the edge of every shadow
        // becomes a soft band instead of a ruled line.
        let seen = 0, tried = 0;
        const steps = Math.max(1, Math.ceil(d * 4));
        for (const [jx, jy] of d < 1.2 || L.seg ? SPOT1 : SPOTS) { // (several spots of the lamp: soft edges for walls and for things alike)
          const sx = lx + jx, sy = ly + jy;
          const from = cell(Math.floor(sx), Math.floor(sy));
          if (from === 2 || (from !== own && (jx || jy))) continue; // that part of the lamp is inside something else
          tried++;
          let ok = true;
          let state = from === 1 ? "source-wall" : "open"; // source-wall -> open -> wall -> (dark)
          // A crate, a trunk, a post in the way does not stop the light as a wall does, but
          // the ground just behind it is dimmer, and the shade fades out a couple of tiles
          // on: that is what makes a pool look like light in a place and not a disc laid on
          // a picture.
          let hitAt = -1, inX = 0, inY = 0;
          const ownX = Math.floor(sx), ownY = Math.floor(sy), endX = Math.floor(tx), endY = Math.floor(ty);
          for (let s = 1; s <= steps && ok; s++) {
            const cx = Math.floor(sx + ((tx - sx) * s) / steps), cy = Math.floor(sy + ((ty - sy) * s) / steps);
            const c = cell(cx, cy);
            if (c === 2) ok = false;
            else if (state === "source-wall") { if (c !== 1) state = "open"; else if (matOf(cx, cy) !== matOf(ownX, ownY)) ok = false; }
            else if (state === "open") { if (c === 1) { state = "wall"; inX = cx; inY = cy; } }
            else if (c === 1 && matOf(cx, cy) !== matOf(inX, inY)) ok = false;
            else if (c === 0) ok = false;
            // inside a wall face the light only climbs it: up from where it met the wall, a cell to either side
            else if (cy > inY || Math.abs(cx - inX) > 1 || inY - cy > 3) ok = false;
            if (ok && hitAt < 0 && solid && c === 0 && !(cx === ownX && (cy === ownY || cy === ownY - 1)) && !(cx === endX && cy === endY) && solid(cx, cy)) hitAt = (d * s) / steps;
          }
          // (a short shade: the lamp is above the thing, so its shadow is not long)
          if (ok) seen += hitAt < 0 ? 1 : 1 - 0.45 * Math.max(0, 1 - (d - hitAt) / 1.4);
        }
        if (!seen) continue;
        // bright close to the lamp, then a long soft tail: not an even disc with a rim
        const f = 1 - (de / L.radius) ** 2;
        const near = 1 / (1 + (de / (L.radius * 0.55)) ** 2);
        // each kind of fixture spreads its light its own way
        const q = de / L.radius;
        let fall = f * f * (0.4 + 0.6 * near);
        if (L.profile === "candle") fall = f * f * (0.16 + 0.84 / (1 + (q / 0.26) ** 2));            // a bright heart, little reach
        else if (L.profile === "post") fall *= 0.7 + 0.3 * smooth(q / 0.28) + 0.12 * smooth(1 - Math.abs(q - 0.45) / 0.3); // the head shades its own foot: a ring
        else if (L.profile === "fire") fall = f ** 1.4 * (0.34 + 0.66 * near);                         // a long uneven tail
        else if (L.profile === "spot") fall = smooth((1 - q) / 0.16) * (0.72 + 0.28 * (1 - q));        // even inside, a firm edge
        else if (L.profile === "glow") fall = Math.exp(-((q * 1.5) ** 2)) * 0.96 * f;                      // no heart at all: a crystal, a mushroom, a rune
        else if (L.profile === "flood") fall = f * (0.55 + 0.45 * near);                               // wide and even
        const k = fall * L.intensity * shape * (seen / tried);
        // close to the source a coloured light is paler; its colour shows in the falloff
        const wm = 0.22 * (1 - smooth(d / (L.radius * 0.4)));
        write(px, py, k, wm);
      }
    }
  };
  for (const L of lights) {
    // no two lamps are quite alike
    if (!L.seg || L.pointHalo) { const jr = hash2(Math.round(L.x * 7), Math.round(L.y * 7), 5), ji = hash2(Math.round(L.y * 5), Math.round(L.x * 5), 9); if (!L.cone && !L.seg) L.radius *= 0.85 + 0.3 * jr; L.intensity *= 0.8 + 0.4 * ji; }
    const line = !!L.seg && !L.pointHalo; // a strip proper (a wall fixture's light also runs down its wall, but its halo is a point)
    castPool(L, (px, py, k, wm) => {
      const o = (py * W + px) * 3;
      if (line) {
        if (k > stripK[py * W + px]) { stripK[py * W + px] = k; for (let c = 0; c < 3; c++) stripC[o + c] = L.color[c] + (255 - L.color[c]) * wm; }
        return;
      }
      wsum[py * W + px] += k;
      const kk = Math.min(1, k);
      if (L.sky > 1) { const a = 0.26 * (1 - Math.exp(-1.6 * k)); for (let c = 0; c < 3; c++) glow[o + c] += L.color[c] * a; hasGlow = true; skyW[py * W + px] += k; }
      for (let c = 0; c < 3; c++) {
        const v = (L.color[c] + (255 - L.color[c]) * wm) * L.sky;
        acc[o + c] += v * k;
        if (v * kk > top[o + c]) top[o + c] = v * kk;
      }
    });
    // "reflect": a wet street or a polished deck throws each light back as a streak that
    // runs down the screen from under the emitter, broken up by the ground. Its own layer
    // of the added picture: it lies on open floor only and stops at the first thing in its way.
    if (reflect > 0 && !(line && Math.abs(L.seg[1]) > Math.abs(L.seg[0]))) {
      const sx = L.hx ?? L.x, sy = (L.hy ?? L.y - L.lift) + 0.3;
      const len = Math.max(1.2, Math.min(4, L.radius * 0.8)), wd = Math.max(0.14, Math.min(0.4, L.radius * 0.07)) * (L.seg ? 2.2 : 1);
      const half = line ? Math.abs(L.seg[0]) : 0; // a sign or a tube is thrown back as wide as it is
      const px0 = Math.max(0, Math.floor((sx - half - wd * 2.5) * res)), px1 = Math.min(W - 1, Math.ceil((sx + half + wd * 2.5) * res));
      const pyA = Math.max(0, Math.floor(sy * res)), pyB = Math.min(H - 1, Math.ceil((sy + len + 3) * res));
      let started = false, y0r = 0;
      for (let py = pyA; py <= pyB; py++) {
        const ty = (py + 0.5) / res, c = cell(Math.floor(sx), Math.floor(ty));
        const blocked = c !== 0 || (solid && solid(Math.floor(sx), Math.floor(ty)) && Math.floor(ty) !== Math.floor(sy - 0.3));
        if (blocked) { if (started) break; continue; }
        if (!started) { started = true; y0r = ty; if (ty - sy > 3.2) break; } // the foot of its wall, when it hangs on one
        const along = (ty - y0r) / len;
        if (along >= 1) break;
        for (let px = px0; px <= px1; px++) {
          const tx = (px + 0.5) / res, across = Math.max(0, Math.abs(tx - sx) - half) / (wd * (1 + along));
          // broken into short dashes, as on water or worn metal
          const br = 0.45 + 0.55 * smooth((noise(tx * 2.2, ty * 9, 57) - 0.3) / 0.3);
          const joint = (ty % 1) < 0.07 || (tx % 1) < 0.05 ? 0.45 : 1;
          const k = reflect * (0.55 * Math.exp(-across * across) + 0.9 * Math.exp(-across * across * 9)) * (1 - along) ** 1.3 * br * joint * 0.8 * Math.min(1.2, L.intensity) * dayLights;
          if (k < 0.004) continue;
          const o = (py * W + px) * 3;
          for (let ch = 0; ch < 3; ch++) over[o + ch] += (L.color[ch] + (255 - L.color[ch]) * 0.3) * k;
          hasOver = true;
        }
      }
    }
    // a lit window: the glass itself takes the colour of the light inside
    if (L.pane > 0 && L.paneBox) {
      const [bx, by, bw, bh] = L.paneBox;
      const inset = L.paneMask ? 0.08 : 0.24; // (with the glass read from the art, only a thin margin is needed)
      const x0p = Math.floor((bx + inset) * res), x1p = Math.ceil((bx + bw - inset) * res), y0p = Math.floor((by + inset + 0.04) * res), y1p = Math.ceil((by + bh - inset - 0.02) * res);
      for (let py = Math.max(0, y0p); py < Math.min(H, y1p); py++) for (let px = Math.max(0, x0p); px < Math.min(W, x1p); px++) {
        const ex = (Math.min(px - x0p, x1p - 1 - px) + 1) / (res * 0.2), ey = (Math.min(py - y0p, y1p - 1 - py) + 1) / (res * 0.2);
        // where the art has glass (its dark part): the bars of a grid and the frame are left as drawn
        let glassAt = 1;
        if (L.paneMask) {
          const m = L.paneMask, mx = Math.floor((((px + 0.5) / res - bx) / bw) * m.w), my = Math.floor((((py + 0.5) / res - by) / bh) * m.h);
          glassAt = mx >= 0 && my >= 0 && mx < m.w && my < m.h ? m.data[my * m.w + mx] : 0;
        }
        const a = L.pane * (L.paneMask ? 1.05 : 0.62) * smooth(ex) * smooth(ey) * Math.min(1.2, Math.max(0.7, L.intensity)) * dayLights * glassAt;
        const o = (py * W + px) * 3;
        for (let c = 0; c < 3; c++) { over[o + c] += (L.color[c] + (255 - L.color[c]) * 0.25) * a; emit[o + c] = Math.max(emit[o + c], 196 * Math.min(1, L.pane * 1.4) * smooth(ex) * smooth(ey) * glassAt); }
      }
      hasOver = true;
    }
    // the halo: what makes a lamp look lit instead of merely less dark
    if (L.glow > 0) {
      hasGlow = true;
      // a tight core on the emitter and a faint bloom around it: a wide saturated disc
      // reads as a blob lying on the ground, not as a lamp. A strip's core is a thin line.
      // (a firefly or a status light has a pinpoint of a halo, not a lamp's)
      const hr = line ? 0.14 : Math.max(0.16, Math.min(0.8, L.radius * 0.17)), hb = line ? 0.5 : hr * 2.4;
      const hx = L.hx ?? L.x, hy = L.hy ?? L.y - L.lift;
      const haloOpen = cell(Math.floor(hx), Math.floor(hy)) !== 2;
      const ex = line ? Math.abs(L.seg[0]) : 0, ey = line ? Math.abs(L.seg[1]) : 0;
      const gx0 = Math.max(0, Math.floor((hx - hb - ex) * res)), gx1 = Math.min(W - 1, Math.ceil((hx + hb + ex) * res));
      const gy0 = Math.max(0, Math.floor((hy - hb - ey) * res)), gy1 = Math.min(H - 1, Math.ceil((hy + hb + ey) * res));
      for (let py = gy0; py <= gy1; py++) {
        for (let px = gx0; px <= gx1; px++) {
          let qx = hx, qy = hy;
          if (line) {
            const t = Math.max(-1, Math.min(1, (((px + 0.5) / res - hx) * L.seg[0] + ((py + 0.5) / res - hy) * L.seg[1]) / (L.seg[0] ** 2 + L.seg[1] ** 2)));
            qx += L.seg[0] * t; qy += L.seg[1] * t;
          }
          const dist = Math.hypot((px + 0.5) / res - qx, (py + 0.5) / res - qy);
          if (dist >= hb) continue;
          // a halo does not climb over the ceiling into the next room
          if (haloOpen && grid[Math.floor(py / res) * map.width + Math.floor(px / res)] === 2) continue;
          const d = dist / hr;
          const core = d < 1 ? (1 - d * d) ** 3 : 0;
          const k = (core * 0.75 + (1 - (dist / hb) ** 2) ** 2 * 0.2) * L.glow * Math.min(1.2, L.intensity) * dayLights;
          const o = (py * W + px) * 3;
          for (let c = 0; c < 3; c++) {
            // the halo keeps the light's own hue: a red strip is red, a screen is not a white hole
            const v = (L.color[c] + (255 - L.color[c]) * (line ? 0.1 : 0.25) * core) * k * (line ? 0.6 : 1);
            if (line) { if (v > stripGlow[o + c]) stripGlow[o + c] = v; }
            else glow[o + c] += v;
            // the emitter is not darkened by the night around it: its art keeps its colours
            emit[o + c] = Math.max(emit[o + c], 196 * Math.min(1, core * 1.6 + (1 - (dist / hb) ** 2) * 0.35) * Math.min(1, L.glow * 2));
          }
        }
      }
    }
  }
  // A light that flickers, pulses or blinks is partly live. The live part is this light's
  // own pool as a small picture: the game adds it over the baked light and moves its
  // strength, so what trembles or goes on and off is stopped by the same walls.
  const live = [];
  lights.forEach((L, index) => {
    if (!L.live) return;
    const full = { ...L, intensity: L.intensity * L.liveGain };
    const sgx = L.seg ? Math.abs(L.seg[0]) : 0, sgy = L.seg ? Math.abs(L.seg[1]) : 0;
    const x0 = Math.max(0, Math.floor((L.x - L.radius - sgx) * res)), x1 = Math.min(W - 1, Math.ceil((L.x + L.radius + sgx) * res));
    const y0 = Math.max(0, Math.floor((L.y - L.radius - sgy) * res)), y1 = Math.min(H - 1, Math.ceil((L.y + L.radius + sgy) * res));
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    if (w < 2 || h < 2) return;
    const im = new Image(w, h);
    for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255;
    castPool(full, (px, py, k, wm) => {
      const o = ((py - y0) * w + (px - x0)) * 4;
      const cov = (1 - Math.exp(-1.35 * k)) * LIT_LEVEL;
      for (let c = 0; c < 3; c++) im.data[o + c] = Math.min(255, (L.color[c] + (255 - L.color[c]) * (wm + 0.2)) * cov);
    });
    live.push({ index, image: im, x: x0 / res, y: y0 / res, w: w / res, h: h / res });
  });
  for (let i = 0; i < W * H; i++) {
    const k = stripK[i];
    if (k > 0) {
      wsum[i] += k;
      const kk = Math.min(1, k);
      for (let c = 0; c < 3; c++) { const v = stripC[i * 3 + c]; acc[i * 3 + c] += v * k; if (v * kk > top[i * 3 + c]) top[i * 3 + c] = v * kk; }
    }
    for (let c = 0; c < 3; c++) glow[i * 3 + c] += stripGlow[i * 3 + c];
  }

  // ---- window light: the shape of a window thrown on the floor below it --------------
  const windows = (spec.windows || []).map((w, i) => {
    if (!Number.isFinite(w.x) || !Number.isFinite(w.y)) throw new RmmzError(`windows[${i}]: needs x and y (the window's tile on the wall).`);
    return {
      x: w.x, y: w.y, width: Math.max(0.5, Number(w.width) || 1), length: Math.max(1, Number(w.length) || 3), skew: Number(w.skew ?? 0.5),
      color: color(w.color ?? "sun", `windows[${i}].color`, PRESETS), intensity: Math.max(0, w.intensity ?? 0.9),
      panes: Array.isArray(w.panes) ? [Math.max(1, w.panes[0] | 0), Math.max(1, w.panes[1] | 0)] : [2, 2],
      dir: WINDOW_DIRS[w.dir ?? "down"] || (() => { throw new RmmzError(`windows[${i}].dir: one of down, up, left, right (the way the light falls into the room).`); })(),
    };
  });
  for (const w of windows) {
    const [dx, dy] = w.dir;
    const vertical = dx === 0;
    // the first floor cell in front of the wall the window is in
    let fx = Math.floor(w.x), fy = Math.floor(w.y), n = 0;
    while (cell(fx, fy) !== 0 && n <= 5) { fx += dx; fy += dy; n++; }
    daySources.push([fx + 0.5, fy + 0.5]);
    if (cell(fx, fy) !== 0) throw new RmmzError(`windows: the window at (${w.x},${w.y}) has no floor in front of it within 5 cells. x, y is the window's tile on a wall; its light falls on the floor in front of that wall ("dir": down, up, left or right; down by default).`);
    const foot = vertical ? (dy > 0 ? fy + 0.12 : fy + 0.88) : (dx > 0 ? fx + 0.12 : fx + 0.88);
    const c0 = (vertical ? w.x : w.y) + w.width / 2;
    const reach = w.width * 1.3 + Math.abs(w.skew) * w.length + 0.5;
    const along0 = foot, along1 = foot + (vertical ? dy : dx) * w.length;
    const a0 = Math.min(along0, along1), a1 = Math.max(along0, along1);
    const px0 = Math.max(0, Math.floor((vertical ? c0 - reach : a0) * res)), px1 = Math.min(W - 1, Math.ceil((vertical ? c0 + reach : a1) * res));
    const py0 = Math.max(0, Math.floor((vertical ? a0 : c0 - reach) * res)), py1 = Math.min(H - 1, Math.ceil((vertical ? a1 : c0 + reach) * res));
    const bar = v => { const f = v - Math.floor(v); return 0.12 + 0.88 * smooth((Math.min(f, 1 - f) - 0.05) / 0.06); };
    for (let py = py0; py <= py1; py++) {
      for (let px = px0; px <= px1; px++) {
        const tx = (px + 0.5) / res, ty = (py + 0.5) / res;
        const along = vertical ? (ty - foot) * dy : (tx - foot) * dx;
        const t = along / w.length;
        if (t < 0 || t > 1) continue;
        if (cell(Math.floor(tx), Math.floor(ty)) !== 0) continue;
        const across = vertical ? tx : ty;
        const u = (across - w.skew * along - c0) / (w.width * (1 + 0.3 * t)) + 0.5;
        if (u < 0 || u > 1) continue;
        // nothing solid between the wall and this spot, along the beam
        let clear = true, behind = 1;
        const steps = Math.ceil(along * 2);
        const ownX = Math.floor(tx), ownY = Math.floor(ty);
        for (let k = 1; k < steps && clear; k++) {
          const al = (along * k) / steps, ac = across - w.skew * (along - al);
          const cx = Math.floor(vertical ? ac : foot + dx * al), cy = Math.floor(vertical ? foot + dy * al : ac);
          if (cell(cx, cy) !== 0) clear = false;
          // a cupboard, a bed, a pillar in the beam: the patch lies on it, and the floor behind it is in its shadow
          else if (solid && !(cx === ownX && cy === ownY) && solid(cx, cy)) behind = 0.4;
        }
        if (!clear) continue;
        // the edge of the patch softens with distance from the window
        const frame = smooth(Math.min(u, 1 - u) / (0.05 + 0.13 * t)) * smooth(t / 0.03) * smooth((1 - t) / 0.14);
        const k = w.intensity * frame * bar(u * w.panes[0]) * bar(t * w.panes[1]) * (1 - 0.5 * t) * behind;
        const o = (py * W + px) * 3;
        wsum[py * W + px] += k;
        skyW[py * W + px] += k * 0.6;
        for (let c = 0; c < 3; c++) { acc[o + c] += w.color[c] * k; glow[o + c] += w.color[c] * (dayRoom ? Math.min(1, k) * 0.4 : k * 0.28); top[o + c] = Math.max(top[o + c], w.color[c] * Math.min(1, k)); }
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
  const dScale = dapple ? Math.max(0.4, Number(dapple.scale) || 1.25) : 1, dSeed = dapple ? dapple.seed ?? 3 : 0;
  // What counts as ground for shade and for the shadows of objects: 1 on open ground, 0 on
  // walls, roofs, water and inside a mass of trees, in between at its edge. Blurred, so
  // nothing ends at the border of a tile.
  const canopyAt = (x, y) => !!canopy && x >= 0 && y >= 0 && x < map.width && y < map.height && canopy(x, y);
  const groundW = (() => {
    const g = new Float32Array(W * H);
    for (let ty = 0; ty < map.height; ty++) for (let tx = 0; tx < map.width; tx++) {
      let v = 1;
      if (grid[ty * map.width + tx] !== 0 || getTile(map, tx, ty, 0) < TILE.A2) v = 0;
      else if (canopyAt(tx, ty)) v = canopyAt(tx - 1, ty) && canopyAt(tx + 1, ty) && canopyAt(tx, ty - 1) && canopyAt(tx, ty + 1) ? 0 : 0.6;
      if (v) for (let j = 0; j < res; j++) g.fill(v, (ty * res + j) * W + tx * res, (ty * res + j) * W + (tx + 1) * res);
    }
    return canopy ? blur(g, W, H, 1, Math.max(1, Math.round(res * 0.8)), 2) : g;
  })();
  // Shade of a canopy belongs near the trees: full beside them, a third of it in the
  // middle of a clearing.
  let dNear = null;
  if (dapple && canopy) {
    const far = new Int16Array(map.width * map.height).fill(-1), q = [];
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (canopy(x, y)) { far[y * map.width + x] = 0; q.push(x, y); }
    if (q.length) {
      for (let i = 0; i < q.length; i += 2) {
        const x = q[i], y = q[i + 1], d0 = far[y * map.width + x];
        if (d0 >= 6) continue;
        for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const X = x + ox, Y = y + oy;
          if (X >= 0 && Y >= 0 && X < map.width && Y < map.height && far[Y * map.width + X] < 0) { far[Y * map.width + X] = d0 + 1; q.push(X, Y); }
        }
      }
      const n = new Float32Array(W * H);
      for (let ty = 0; ty < map.height; ty++) for (let tx = 0; tx < map.width; tx++) {
        const f = far[ty * map.width + tx];
        const v = f < 0 ? 0 : 1 - smooth((f - 0.5) / 2.4);
        for (let j = 0; j < res; j++) n.fill(v, (ty * res + j) * W + tx * res, (ty * res + j) * W + (tx + 1) * res);
      }
      dNear = blur(n, W, H, 1, Math.max(1, Math.round(res * 0.7)), 2);
    }
  }
  const dAt = (px, py) => groundW[py * W + px] * (dNear ? dNear[py * W + px] : 1);
  const dNoise = (px, py) => 0.6 * noise((px + 0.5) / res / dScale, (py + 0.5) / res / dScale, dSeed) + 0.4 * noise((px + 0.5) / res / (dScale * 0.42), (py + 0.5) / res / (dScale * 0.42), dSeed + 9);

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
    const length = Math.max(1.5, Number(s.length) || 4.5), width = Math.max(0.2, Number(s.width) || 0.8);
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
      // one beam where the light lands, and a thinner one beside it
      const len = Math.max(1.5, Number(a.length) || length), w0 = Math.max(0.2, Number(a.width) || width);
      beams.push({ ex: a.x, ey: a.y, len, w: w0, s: 1 });
      const side = rand() < 0.5 ? -1 : 1, off = side * w0 * (1.5 + rand() * 0.5);
      beams.push({ ex: a.x + nx * off, ey: a.y + ny * off, len: len * (0.6 + rand() * 0.25), w: w0 * 0.5, s: 0.55 });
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
              const k = (1 - d * d) ** 2 * smooth(t / 0.18) * smooth((1 - t) / 0.06) * (0.7 + 0.3 * t) * b.s * intensity * 1.6;
              glow[o] += col[0] * k; glow[o + 1] += col[1] * k; glow[o + 2] += col[2] * k;
            }
          }
          // the patch of light where it lands
          // an ellipse stretched the way the light travels, with an uneven rim
          const ea = (tx - b.ex) * ax + (ty - b.ey) * ay, ec = (tx - b.ex) * nx + (ty - b.ey) * ny;
          const pd = Math.hypot(ea / (b.w * 1.9), ec / (b.w * 1.15)) * (0.88 + 0.24 * noise(tx * 2.3, ty * 2.3, 11));
          if (pd < 1 && grid[Math.floor(ty) * map.width + Math.floor(tx)] === 0) {
            const k = (1 - pd * pd) ** 2 * b.s * Math.min(0.7, intensity * 2.4);
            wsum[py * W + px] += k * 0.8;
            acc[o] += col[0] * k * 0.8; acc[o + 1] += col[1] * k * 0.8; acc[o + 2] += col[2] * k * 0.8;
            glow[o] += col[0] * k * 0.2; glow[o + 1] += col[1] * k * 0.2; glow[o + 2] += col[2] * k * 0.2;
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
        veil[o] += col[0] * k; veil[o + 1] += col[1] * k; veil[o + 2] += col[2] * k;
      }
    }
    hasVeil = true;
  }
  // The dark has a colour. Multiplying by a blue leaves black black and green grass green;
  // a thin veil of the ambient's own hue over everything is what makes a night read as
  // blue, a cave as teal, a deck as violet, and keeps the deepest shadows off pure black.
  let artSat = 0;
  if (albedo && albedo.length === map.width * map.height * 3) {
    let n = 0;
    for (let t = 0; t < map.width * map.height; t++) { if (grid[t] !== 0) continue; const mx = Math.max(albedo[t * 3], albedo[t * 3 + 1], albedo[t * 3 + 2], 1); artSat += (mx - Math.min(albedo[t * 3], albedo[t * 3 + 1], albedo[t * 3 + 2])) / mx; n++; }
    artSat = n ? artSat / n : 0;
  }
  const grade = spec.grade === false ? 0 : Math.max(0, Math.min(0.2, Number(spec.grade ?? (lum(ambient) < 0.62 ? 0.055 + 0.02 * smooth((artSat - 0.18) / 0.2) : 0))));
  if (grade > 0) {
    const mx = Math.max(...ambientHue, 1), mn = Math.min(...ambientHue);
    // push the hue: what the veil adds is the ambient with its grey taken out
    const hue = ambientHue.map(c => ((c - mn * 0.7) / (mx - mn * 0.7 || 1)) * 255);
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        if (voidAt(px, py)) continue;
        const o = (py * W + px) * 3;
        // ceilings and rock tops take little of it: tinted as much as the floor they would come forward
        const g = grid[Math.floor(py / res) * map.width + Math.floor(px / res)] === 2 ? grade * 0.3 : grade;
        veil[o] += hue[0] * g; veil[o + 1] += hue[1] * g; veil[o + 2] += hue[2] * g;
      }
    }
    hasVeil = true;
  }

  // ---- shadows of a canopy, and where walls meet the floor ---------------------------
  if (dapple) {
    // the other half of a canopy's shadow: flecks of sun where the leaves let it through
    const col = color(dapple.color ?? "sun", "dapple.color", PRESETS);
    const sunny = Math.max(0, Math.min(1, dapple.sun ?? dStrength * 1.1));
    for (let py = 0; py < H && sunny > 0; py++) {
      for (let px = 0; px < W; px++) {
        const near = dAt(px, py);
        if (near <= 0) continue;
        const k = sunny * near * smooth((dNoise(px, py) - 0.57) / 0.12);
        if (k <= 0) continue;
        const o = (py * W + px) * 3;
        glow[o] += col[0] * k; glow[o + 1] += col[1] * k; glow[o + 2] += col[2] * k;
      }
    }
    hasGlow = hasGlow || sunny > 0;
  }
  // soften the hard edges the cell grid leaves
  const soft = Math.max(1, Math.round(res / 9));
  let lit3 = blur(acc, W, H, 3, soft, 2);
  let w1 = blur(wsum, W, H, 1, soft, 2);
  const top3 = blur(top, W, H, 3, soft, 2);
  // Light does not end at the rim of its pool: it bounces off the ground and the walls
  // and lifts what is around it a little. Without this a dim patch next to a bright one
  // looks darker than it is and the pools read as separate discs.
  const bounce = Math.max(0, Math.min(1, spec.bounce ?? 0.3));
  if (bounce > 0 && lights.length + windows.length > 0) {
    // (a tile's worth: further than that it would cross a wall and light the room behind)
    const wide = blur(lit3, W, H, 3, Math.max(2, Math.round(res * 1.0)), 2);
    const wideW = blur(w1, W, H, 1, Math.max(2, Math.round(res * 1.0)), 2);
    const outW = new Float32Array(w1.length);
    const out = new Float32Array(lit3.length);
    for (let py = 0; py < H; py++) {
      const row = Math.floor(py / res) * map.width;
      for (let px = 0; px < W; px++) {
        const o = (py * W + px) * 3;
        // only where some light already falls nearby in the open: the spread is the rim of a pool, not a second pool
        const open = grid[row + Math.floor(px / res)] === 0;
        for (let c = 0; c < 3; c++) out[o + c] = lit3[o + c] + (open ? wide[o + c] * bounce : 0);
        outW[py * W + px] = w1[py * W + px] + (open ? wideW[py * W + px] * bounce : 0);
      }
    }
    lit3 = out;
    w1 = outW;
  }
  const glow3 = hasGlow ? blur(glow, W, H, 3, soft, 1) : null;
  if (glow3) {
    // (kept where the glow was put on purpose: a sign or a lamp drawn on a roof)
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      if (grid[Math.floor(py / res) * map.width + Math.floor(px / res)] !== 2) continue;
      const o = (py * W + px) * 3, own = Math.max(glow[o], glow[o + 1], glow[o + 2]) > 6 ? 1 : 0.25;
      glow3[o] *= own; glow3[o + 1] *= own; glow3[o + 2] *= own;
    }
  }

  const occ = Math.max(0, Math.min(0.8, spec.occlusion ?? 0.22));
  // the ambient of every pixel: the map's, or its zone's, eased across half a tile
  let ambField = null;
  if (zones.length) {
    const fld = new Float32Array(W * H * 3);
    for (let ty = 0; ty < map.height; ty++) for (let tx = 0; tx < map.width; tx++) {
      const z = zoneOf[ty * map.width + tx], a = z >= 0 ? zones[z].ambient : ambient;
      for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) { const o = ((ty * res + j) * W + tx * res + i) * 3; fld[o] = a[0]; fld[o + 1] = a[1]; fld[o + 2] = a[2]; }
    }
    ambField = blur(fld, W, H, 3, Math.max(1, Math.round(res * 1.0)), 2);
  }
  // Depth: the open floor is the readable plane. Near walls and in corners it is a little
  // darker over a tile or two (the wide shade every painted map has), on top of the thin
  // contact shadow at the foot of each wall.
  let wide = null;
  if (occ > 0) {
    const m = new Float32Array(W * H);
    for (let ty = 0; ty < map.height; ty++) for (let tx = 0; tx < map.width; tx++) if (grid[ty * map.width + tx] !== 0) for (let j = 0; j < res; j++) m.fill(1, (ty * res + j) * W + tx * res, (ty * res + j) * W + (tx + 1) * res);
    wide = blur(m, W, H, 1, Math.max(2, Math.round(res * 1.1)), 2);
  }
  // ceilings and the rock mass of a cave can sit under the ambient level, so floor and
  // mass are told apart in the dark ("ceiling": 0.75)
  const ceilingLevel = Math.max(0.3, Math.min(1, spec.ceiling ?? (lum(ambient) < 0.62 ? 0.62 : (Number(spec.ceilingDay) || 1))));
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
  let cast = null, castStrength = 0, sunCast = 0, shine = 0, shineColor = null, sunDir = [0, 1];
  // "sun.variation": broad, soft differences in how bright the sunlit ground is (thin cloud, the lie of the land)
  const dayVar = spec.sun && lum(ambientHue) >= 0.62 ? Math.max(0, Math.min(0.25, Number((spec.sun === true ? {} : spec.sun).variation ?? (spec.dapple ? 0 : 0.13)))) : 0;
  if (spec.sun) {
    const s = spec.sun === true ? {} : spec.sun;
    const angle = ((Number(s.angle ?? 125)) * Math.PI) / 180; // the way the light travels
    const ax = Math.cos(angle), ay = Math.sin(angle);
    const len = Math.max(0.3, Math.min(6, Number(s.length) || 1.4));
    sunDir = [ax, ay];
    const nightSun = lum(ambientHue) < 0.62;
    castStrength = Math.max(0, Math.min(0.8, s.strength ?? (nightSun ? 0.14 : 0.42 + 0.26 * warmDay)));
    if (nightSun) castStrength = Math.min(castStrength, 0.2); // a moon shadow never competes with a lamp
    shine = Math.max(0, Math.min(0.4, s.shine ?? (nightSun ? 0.04 : 0.2)));
    shineColor = color(s.color ?? (warmDay > 0.5 ? [255, 208, 128] : [255, 230, 176]), "sun.color", PRESETS);
    cast = new Float32Array(W * H);
    const far = new Float32Array(W * H); // how far along its shadow a spot lies: 0 at the foot of the caster, 1 at the tip
    // what stands on the ground besides walls, and how far each thing reaches: a tree with
    // its crown, a post, a rock, a fence
    const reachOf = new Float32Array(map.width * map.height), thin = new Uint8Array(map.width * map.height), mass = new Uint8Array(map.width * map.height);
    if (solid) {
      const solidAt = (x, y) => x >= 0 && y >= 0 && x < map.width && y < map.height && grid[y * map.width + x] === 0 && solid(x, y);
      const crownAt = (x, y) => canopyAt(x, y) && !solidAt(x, y);
      for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) {
        if (!solidAt(x, y)) continue;
        let h = 1;
        while (h < 4 && crownAt(x, y - h)) h++;
        if (h === 1) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= map.width || yy >= map.height || solidAt(xx, yy) || canopyAt(xx, yy)) n++;
          }
          if (n >= 5) { h = 3; mass[y * map.width + x] = 1; } // part of a mass of trees or rocks, not a thing on its own
        }
        let wide = 1;
        if (h > 1) { if (crownAt(x - 1, y - 1)) wide++; if (crownAt(x + 1, y - 1)) wide++; }
        // (a log or a low rock throws a short shadow, a tree a long one)
        reachOf[y * map.width + x] = Math.min(4.5, len * (h === 1 ? 0.4 : 0.28 + 0.34 * h));
        thin[y * map.width + x] = h > 1 && wide === 1 ? 1 : 0;
      }
    }
    const reachMax = Math.max(len * 2.2, 4.5);
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const tx = (px + 0.5) / res, ty = (py + 0.5) / res;
        const own = Math.floor(ty) * map.width + Math.floor(tx);
        if (grid[own] !== 0) continue;
        if (getTile(map, Math.floor(tx), Math.floor(ty), 0) < TILE.A2) continue; // not on water
        let best = 0, bestFar = 0;
        for (let d = 0.08; d <= reachMax; d += 0.08) {
          const sx = tx - ax * d, sy = ty - ay * d;
          const cx = Math.floor(sx), cy = Math.floor(sy);
          if (cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) break;
          const at = cy * map.width + cx;
          if (grid[at] !== 0) {
            // a building: as tall as its wall rows and roof rows, counted up the screen
            let rows = 1;
            while (rows < 7 && cy - rows >= 0 && grid[(cy - rows) * map.width + cx] !== 0) rows++;
            const reach = len * Math.min(2.2, 0.55 + 0.28 * rows);
            if (d <= reach) { const k = smooth((1 - d / reach) / 0.25); if (k > best) { best = k; bestFar = d / reach; } }
            break;
          }
          const reach = reachOf[at];
          if (reach > 0 && at !== own) {
            // a thing: its shadow leaves from its foot (the lower part of its cell), as wide
            // as the thing, thin for a post
            const fx = sx - cx, fy = sy - cy;
            if ((mass[at] || fy > 0.5) && (!thin[at] || (fx > 0.32 && fx < 0.68)) && d <= reach) {
              const round = mass[at] || thin[at] ? 1 : smooth((1 - Math.abs(fx - 0.5) * 2) / 0.45); // narrower towards its sides
              const k = (mass[at] ? 0.72 : 0.85) * smooth((1 - d / reach) / (mass[at] ? 0.45 : 0.3)) * groundW[py * W + px] * round;
              if (k > best) { best = k; bestFar = mass[at] ? Math.max(0.85, d / reach) : d / reach; }
            }
          }
        }
        if (best > 0) { cast[py * W + px] = best; far[py * W + px] = bestFar; sunCast++; }
      }
    }
    // crisp where a shadow leaves its caster, softer the further it lies: that is what
    // seats a thing on the ground
    {
      const sharp = blur(cast, W, H, 1, Math.max(1, Math.round(res / 16)), 1);
      const soft = blur(cast, W, H, 1, Math.max(2, Math.round(res / 3)), 2);
      const farB = blur(far, W, H, 1, Math.max(1, Math.round(res / 6)), 1);
      for (let i = 0; i < W * H; i++) { const t = smooth(farB[i] / 0.7); cast[i] = sharp[i] * (1 - t) + soft[i] * t; }
    }
  }

  // A pool lies on the ground. A tree crown, a roof edge, the top of a pylon are drawn over
  // that ground but stand above the lamp: they take a share of its light, not all of it.
  let aboveB = null;
  if (above && spec.layered === false) { // (layered, the game itself keeps the pool off what stands above it)
    const m = new Float32Array(W * H);
    let any = false;
    for (let ty = 0; ty < map.height; ty++) for (let tx = 0; tx < map.width; tx++) if (above(tx, ty)) { any = true; for (let j = 0; j < res; j++) m.fill(1, (ty * res + j) * W + tx * res, (ty * res + j) * W + (tx + 1) * res); }
    if (any) aboveB = blur(m, W, H, 1, Math.max(2, Math.round(res / 3)), 1);
  }
  // A room in daylight is brightest where the day comes in and falls off into its depth:
  // without that, every part of it away from a window patch is one value.
  let dayField = null;
  if (dayRoom && spec.depth !== false) {
    for (const L of lights) if (L.sky > 1) daySources.push([L.x, L.y]);
    if (daySources.length) {
      const m = new Float32Array(W * H);
      for (const [sx, sy] of daySources) {
        const cx = Math.floor(sx * res), cy = Math.floor(sy * res), r = Math.round(res * 1.5);
        for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) m[y * W + x] = 1;
      }
      dayField = blur(m, W, H, 1, Math.round(res * 3.5), 2);
      let mx = 0; for (let i = 0; i < W * H; i++) if (dayField[i] > mx) mx = dayField[i];
      if (mx > 0) for (let i = 0; i < W * H; i++) dayField[i] /= mx; else dayField = null;
    }
  }
  // "albedo": the mean colour of the ground in each cell (r, g, b per tile). Light that
  // knows what it falls on can do three things a blind one cannot:
  //  - a warm lamp on green grass lights it as grass (multiplied, it turns acid yellow);
  //  - a pool keeps going across a change of paving instead of stopping at the darker one;
  //  - the mass between rooms is set under the floor beside it, whatever its own art.
  let albLum = null, albRef = null, massLevel = null;
  if (albedo && albedo.length === map.width * map.height * 3) {
    const n = map.width * map.height;
    albLum = new Float32Array(n);
    for (let t = 0; t < n; t++) albLum[t] = Math.max(6, 0.2126 * albedo[t * 3] + 0.7152 * albedo[t * 3 + 1] + 0.0722 * albedo[t * 3 + 2]);
    // the level of the floor round each cell (floor cells only, five tiles across)
    albRef = new Float32Array(n);
    const floors = [];
    for (let ty = 0; ty < map.height; ty++) for (let tx = 0; tx < map.width; tx++) {
      let sum = 0, cnt = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const xx = tx + dx, yy = ty + dy;
        if (xx < 0 || yy < 0 || xx >= map.width || yy >= map.height || grid[yy * map.width + xx] !== 0) continue;
        sum += albLum[yy * map.width + xx]; cnt++;
      }
      albRef[ty * map.width + tx] = cnt ? sum / cnt : 0;
      if (grid[ty * map.width + tx] === 0) floors.push(albLum[ty * map.width + tx]);
    }
    if (floors.length && ceilingLevel < 1) {
      floors.sort((a, b) => a - b);
      const median = floors[floors.length >> 1];
      massLevel = new Float32Array(n);
      for (let t = 0; t < n; t++) {
        const near = median; // one level for the whole mass: a step in it would read as a shape
        // no brighter than two thirds of the map's typical floor
        massLevel[t] = Math.max(0.28, Math.min(ceilingLevel, (0.66 * near) / albLum[t]));
      }
    }
  }
  // what is drawn above the player gets its own picture: the ambient and the shade of the
  // place, with none of the pools that lie on the ground under it
  const upperImg = spec.layered === false ? null : new Image(W, H);
  let ownLight = null;
  if (upperImg) {
    ownLight = new Float32Array(W * H);
    const stamp = (cx, cy, r) => {
      const x0 = Math.max(0, Math.floor((cx - r) * res)), x1 = Math.min(W - 1, Math.ceil((cx + r) * res)), y0 = Math.max(0, Math.floor((cy - r) * res)), y1 = Math.min(H - 1, Math.ceil((cy + r) * res));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const v = smooth((1 - Math.hypot((x + 0.5) / res - cx, (y + 0.5) / res - cy) / r) / 0.45);
        if (v > ownLight[y * W + x]) ownLight[y * W + x] = v;
      }
    };
    for (const L of lights) {
      const hx = L.hx ?? L.x, hy = L.hy ?? L.y - L.lift;
      if (L.seg) { const n = Math.max(1, Math.ceil(Math.hypot(L.seg[0], L.seg[1]) * 2)); for (let j = -n; j <= n; j++) stamp(hx + (L.seg[0] * j) / n, hy + (L.seg[1] * j) / n, 1.0); }
      else stamp(hx, hy, L.lift >= 1 || L.high || L.radius >= 6 ? Math.max(1.15, Math.min(4.2, L.radius * 0.55)) : 0.95);
      if (L.paneBox) stamp(L.paneBox[0] + L.paneBox[2] / 2, L.paneBox[1] + L.paneBox[3] / 2, 1.2 + Math.max(L.paneBox[2], L.paneBox[3]) / 2);
    }
  }
  // "fade": how much of its own colour unlit ground loses on a dark map (0 for none)
  // (by default only under an open night sky, or a warm low sun: a cave, a tavern or a ship
  // keeps the colours of its own lamps and materials)
  const openNight = typeof spec.ambient === "string" && ["night", "moonlight", "forest_night", "snow_night", "neon_night", "outpost_night", "blue_hour", "evening"].includes(spec.ambient);
  const fade = spec.fade === false ? 0 : Math.max(0, Math.min(0.85, Number(spec.fade ?? (openNight ? 0.68 * smooth((0.66 - lum(ambient)) / 0.2) : 0))));
  // per cell: what each channel of the ambient is multiplied by, and what the veil makes up
  let fadeM = null, fadeA = null;
  if (fade > 0 && albedo && albedo.length === map.width * map.height * 3) {
    const n = map.width * map.height;
    fadeM = new Float32Array(n * 3); fadeA = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) {
      const Lg = Math.max(6, 0.2126 * albedo[t * 3] + 0.7152 * albedo[t * 3 + 1] + 0.0722 * albedo[t * 3 + 2]);
      for (let c = 0; c < 3; c++) {
        const a = Math.max(4, albedo[t * 3 + c]);
        if (a > Lg) fadeM[t * 3 + c] = 1 - fade + (fade * Lg) / a;
        else { fadeM[t * 3 + c] = 1 - fade; fadeA[t * 3 + c] = (fade * Lg) / 255; }
        if (c === 1) fadeM[t * 3 + c] *= 1 - 0.13 * fade;
        if (c === 0) fadeM[t * 3 + c] *= 1 - 0.06 * fade;
      }
    }
  }
  // "gild": under a warm low sun (golden hour, sunset) what the sun touches is short of green
  // and blue and a little richer in red; what lies in shadow keeps its colour and its depth.
  const gild = spec.sun && warmDay > 0 ? Math.max(0, Math.min(0.6, Number((spec.sun === true ? {} : spec.sun).gild ?? 0.46 * warmDay))) : 0;
  // (read between cell centres, so there is no step or rim where two kinds of ground meet)
  const between = (arr, px, py, c) => {
    const gx = Math.max(0, Math.min(map.width - 1.001, (px + 0.5) / res - 0.5)), gy = Math.max(0, Math.min(map.height - 1.001, (py + 0.5) / res - 0.5));
    const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0, x1 = Math.min(map.width - 1, x0 + 1), y1 = Math.min(map.height - 1, y0 + 1);
    const own = Math.floor(py / res) * map.width + Math.floor(px / res), kind = grid[own];
    if (grid[y0 * map.width + x0] !== kind || grid[y0 * map.width + x1] !== kind || grid[y1 * map.width + x0] !== kind || grid[y1 * map.width + x1] !== kind) return arr[own * 3 + c];
    return (arr[(y0 * map.width + x0) * 3 + c] * (1 - fx) + arr[(y0 * map.width + x1) * 3 + c] * fx) * (1 - fy) + (arr[(y1 * map.width + x0) * 3 + c] * (1 - fx) + arr[(y1 * map.width + x1) * 3 + c] * fx) * fy;
  };
  // the hue of a strongly coloured ambient, as a direction, and how strong it is (0-1)
  const ambTone = (() => {
    const m = (ambientHue[0] + ambientHue[1] + ambientHue[2]) / 3, v = [ambientHue[0] - m, ambientHue[1] - m, ambientHue[2] - m], n = Math.hypot(...v);
    const mx = Math.max(...ambientHue, 1), sat = (mx - Math.min(...ambientHue)) / mx;
    return n > 4 && sat > 0.3 ? [v[0] / n, v[1] / n, v[2] / n, smooth((sat - 0.3) / 0.15)] : null;
  })();
  // how much of an addition a channel can still take over this cell's ground at this light level (0-1)
  const hiArt = albedoHi && albedoHi.length === map.width * map.height * 3 ? albedoHi : albedo && albedo.length === map.width * map.height * 3 ? albedo : null;
  // what a channel gains from a share `amount` (0-1) of its room under white, over this cell's ground lit at `level`
  const shoulder = (px, py, c, level, amount) => {
    // (walls and roofs by their highlights: every cell of one plaster wall has the same ones, whatever
    // windows or beams lower its mean, so the wall comes out one tone; ground by its mean)
    const kindHere = grid[Math.floor(py / res) * map.width + Math.floor(px / res)];
    const art = hiArt || (albedo && albedo.length === map.width * map.height * 3 ? albedo : null); // (by the highlights of the art: its brightest pixels are what burns first)
    const cur = art ? (between(art, px, py, c) * Math.min(255, level)) / 255 : 150;
    const room = Math.max(1, 240 - cur); // (a little under white: at white the texture is gone)
    const a = Math.max(0, amount);
    return room * (1 - Math.exp(-(cur * a * 0.72 + room * a * 0.3) / room));
  };
  const roomAt = (px, py, levels) => {
    if (!hiArt) return 1;
    let room = 1;
    for (let c = 0; c < 3; c++) room = Math.min(room, smooth((244 - (between(hiArt, px, py, c) * Math.min(255, levels[c])) / 255) / 64));
    return room;
  };
  // how the full colour of the ambient differs from its neutralised form, per channel
  const hueBack = gradeOn && albedo && albedo.length === map.width * map.height * 3 ? [ambientHue[0] / Math.max(1, ambient[0]), ambientHue[1] / Math.max(1, ambient[1]), ambientHue[2] / Math.max(1, ambient[2])] : null;
  const img = new Image(W, H);
  const tileLight = new Float32Array(map.width * map.height); // light added per tile, 0..1 and over
  let lit = 0;
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      const i = py * W + px;
      // Where light reaches, the place takes the colour and level of the light instead of
      // the ambient: a lit square at night is warm and a little under daylight, with the
      // night still in it at the rim. Piling light on top of the ambient made every pool a
      // patch of noon.
      const amount = aboveB ? w1[i] * (1 - 0.45 * aboveB[i]) : w1[i];
      // (in a room by day a lamp shows at half strength beside a window and in full at the far end)
      const dayHere = dayField ? dayLights + (1 - dayLights) * (1 - smooth(dayField[i] / 0.3)) : dayLights;
      const cov = amount > 0.002 ? 1 - Math.exp(-1.35 * amount) : 0;
      // On the multiplied picture a lamp is a warm white, not its full colour: the pure
      // colour would stain the map's own colours (orange over grass is brown). The hue
      // reads from the contrast with the ambient and from the halo.
      let white = LIT_WHITE, mis = 0; // mis: how unlike the light's colour and the ground's are
      if (cov) {
        // Where lights of different colours meet, the mix is their average, but no channel
        // falls under what the strongest single light gives it: a blue screen beside a
        // warm lamp tints the lamp's pool, it does not darken it.
        const share = Math.max(0.05, Math.min(1, amount));
        for (let c = 0; c < 3; c++) { const most = top3[i * 3 + c] / share; if (most * amount > lit3[i * 3 + c]) lit3[i * 3 + c] = Math.min(255, most) * amount; }
        const c0 = lit3[i * 3] / amount, c1 = lit3[i * 3 + 1] / amount, c2 = lit3[i * 3 + 2] / amount;
        const mx = Math.max(c0, c1, c2, 1), sat = (mx - Math.min(c0, c1, c2)) / mx;
        white = 0.25 + 0.3 * sat * sat;
        if (ambTone) {
          const lm = (c0 + c1 + c2) / 3, lx = c0 - lm, ly = c1 - lm, lz = c2 - lm, ln = Math.hypot(lx, ly, lz);
          if (ln > 8) white *= 1 - 0.8 * ambTone[3] * smooth(((lx * ambTone[0] + ly * ambTone[1] + lz * ambTone[2]) / ln - 0.6) / 0.3);
        }
        if (albLum) {
          // A warm lamp on grass: multiplied, orange on green is an acid yellow no lawn turns
          // under a lantern. There more of the light counts as white, and what is added on
          // top carries its brightness with little of its hue. (Only this pair: a cyan
          // crystal on sand or a red alarm on steel should keep their colour.) The ground's
          // colour is read between cells, so the change has no tile edge.
          const gx = Math.max(0, Math.min(map.width - 1.001, (px + 0.5) / res - 0.5)), gy = Math.max(0, Math.min(map.height - 1.001, (py + 0.5) / res - 0.5));
          const x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
          const at = (c, xx, yy) => albedo[(Math.min(map.height - 1, yy) * map.width + Math.min(map.width - 1, xx)) * 3 + c];
          const mix = c => (at(c, x0, y0) * (1 - fx) + at(c, x0 + 1, y0) * fx) * (1 - fy) + (at(c, x0, y0 + 1) * (1 - fx) + at(c, x0 + 1, y0 + 1) * fx) * fy;
          const a0 = mix(0), a1 = mix(1), a2 = mix(2);
          const green = smooth((a1 - Math.max(a0, a2) * 1.12) / (a1 * 0.25 + 1));           // ground that is green before anything else
          const warm = smooth((c0 - c1 * 1.08) / (c0 * 0.2 + 1)) * smooth((c1 - c2 * 1.05) / (c1 * 0.2 + 1)); // light that runs red, then green, then blue
          mis = green * warm;
          white = Math.min(0.9, white + 0.06 * mis); // (hardly: white light would turn a fire-lit lawn lime)
        }
      }
      const lit1 = c => (cov ? ((lit3[i * 3 + c] / amount) * (1 - white) + 255 * white) * LIT_LEVEL : 0);
      const r = lit1(0), g = lit1(1), b = lit1(2);
      if (cov > 0.1) lit++;
      let base = 1;
      if (dStrength) {
        const near = dAt(px, py);
        if (near > 0) base = 1 - dStrength * near * smooth((0.52 - dNoise(px, py)) / 0.14);
      }
      if (dayVar && grid[Math.floor(py / res) * map.width + Math.floor(px / res)] === 0) base *= 1 - dayVar * smooth((noise((px + 0.5) / res / 12, (py + 0.5) / res / 12, 71) - 0.25) / 0.5);
      if (dayField) base *= 0.76 + 0.24 * smooth(dayField[i] / 0.3);
      if (albLum && shine > 0 && grid[Math.floor(py / res) * map.width + Math.floor(px / res)] !== 1) base *= 1 - 0.1 * smooth((albLum[Math.floor(py / res) * map.width + Math.floor(px / res)] - 190) / 55);
      // light adds to the ambient level; the brightest channel is kept at or under white so colour survives
      const tileIndex = Math.floor(py / res) * map.width + Math.floor(px / res);
      let amb = ambField ? [ambField[i * 3], ambField[i * 3 + 1], ambField[i * 3 + 2]] : ambient;
      // In the dark the eye loses colour: unlit grass is not green at night, it is a dark
      // blue-grey, and its green comes back under a lamp. Two pictures cannot desaturate what
      // they are laid over, but knowing the colour of the ground they can: each channel that
      // stands above the ground's own grey is multiplied down to it, each one under it is
      // made up by the veil. Where light falls (cov) the ground keeps its colour.
      let fadeAdd = null;
      if (fadeM) {
        fadeAdd = [amb[0] * between(fadeA, px, py, 0), amb[1] * between(fadeA, px, py, 1), amb[2] * between(fadeA, px, py, 2)];
        amb = [amb[0] * between(fadeM, px, py, 0), amb[1] * between(fadeM, px, py, 1), amb[2] * between(fadeM, px, py, 2)];
      }
      if (gild > 0) {
        const lit = 1 - (cast ? Math.min(1, cast[i]) : 0);
        if (lit > 0) {
          const kindHere = grid[Math.floor(py / res) * map.width + Math.floor(px / res)];
          const g = gild * lit * (kindHere === 0 ? 1 : 0.45), was = amb; // (a copy below: "amb" may be the map's own ambient)
          amb = [was[0], was[1] * (1 - 0.3 * g), was[2] * (1 - 0.42 * g)];
          fadeAdd = fadeAdd || [0, 0, 0];
          { fadeAdd[0] += shoulder(px, py, 0, was[0], 0.34 * g); fadeAdd[1] += shoulder(px, py, 1, was[1], 0.12 * g); } // (the brightness the hold takes away, given back warm)
        }
      }
      if (hueBack) {
        // (the ambient was kept near neutral so that grey stone does not turn violet; grass,
        // sand and earth have a colour of their own and take the full colour of the night)
        const t3 = (Math.floor(py / res) * map.width + Math.floor(px / res)) * 3;
        const amx = Math.max(albedo[t3], albedo[t3 + 1], albedo[t3 + 2], 1), aS = (amx - Math.min(albedo[t3], albedo[t3 + 1], albedo[t3 + 2])) / amx;
        const wv = smooth((aS - 0.18) / 0.3);
        if (wv > 0) amb = [amb[0] * (1 + (hueBack[0] - 1) * wv), amb[1] * (1 + (hueBack[1] - 1) * wv), amb[2] * (1 + (hueBack[2] - 1) * wv)];
      }
      const dim = grid[tileIndex] === 2 ? (massLevel ? massLevel[tileIndex] : ceilingLevel) : 1;
      if (fadeAdd) { const k = (1 - cov) * base * dim; veil[i * 3] += fadeAdd[0] * k; veil[i * 3 + 1] += fadeAdd[1] * k; veil[i * 3 + 2] += fadeAdd[2] * k; hasVeil = true; }
      // a pool does not stop where the paving gets darker: a little more of it there, a little less on the paler ground
      const even = albLum && cov && grid[tileIndex] === 0 && albRef[tileIndex] ? Math.max(0.8, Math.min(1.7, (albRef[tileIndex] / albLum[tileIndex]) ** 0.5)) : 1;
      // in daylight a lamp may only add: it must not grey a bright room
      const floor = lum(amb) >= 0.62 ? 1 : 0;
      let R = Math.max(amb[0] * base * dim * floor, amb[0] * base * dim * (1 - cov) + Math.min(255, r * even) * cov), G = Math.max(amb[1] * base * dim * floor, amb[1] * base * dim * (1 - cov) + Math.min(255, g * even) * cov), B = Math.max(amb[2] * base * dim * floor, amb[2] * base * dim * (1 - cov) + Math.min(255, b * even) * cov);
      // (for what stands above the ground: how much of this spot's level is the pool lying on it)
      const pool0 = [Math.min(1, (amb[0] * base * dim) / Math.max(1, R)), Math.min(1, (amb[1] * base * dim) / Math.max(1, G)), Math.min(1, (amb[2] * base * dim) / Math.max(1, B))];
      if (cov && grid[tileIndex] !== 2) {
        // the light's own colour, added: over a cool ambient a warm lamp is amber, not the
        // khaki that multiplying alone gives
        // (less is added on green ground: it is the added orange that makes the acid yellow)
        const wash = cov * (0.09 + (dayField ? 0.16 * (1 - smooth(dayField[i] / 0.3)) : 0)) * dayHere * (1 - 0.15 * mis);
        // (on ground of another colour what is added is the light's brightness with little of
        // its hue: orange added to green is the acid yellow no lamp gives a lawn)
        const lg = (lit3[i * 3] + lit3[i * 3 + 1] + lit3[i * 3 + 2]) / (3 * amount);
        const tint = c => { const v = lit3[i * 3 + c] / amount; return v + (lg - v) * 0.5 * mis; };
        over[i * 3] += tint(0) * wash; over[i * 3 + 1] += tint(1) * wash; over[i * 3 + 2] += tint(2) * wash;
        hasOver = true;
      }
      if (amount > 0.45 && grid[tileIndex] !== 2) {
        // more light than the map's own art can show goes to the added picture: the
        // bright heart of a pool, sun on the floor, "intensity" above 1
        // (eased in: a hard start would draw a ring where the bright heart begins)
        const extra = smooth((amount - 0.45) / 1.1) * 0.24 * dayHere * (1 - 0.15 * mis);
        const lg = (lit3[i * 3] + lit3[i * 3 + 1] + lit3[i * 3 + 2]) / (3 * amount);
        const tint = c => { const v = lit3[i * 3 + c] / amount; return v + (lg - v) * 0.5 * mis; };
        over[i * 3] += tint(0) * extra; over[i * 3 + 1] += tint(1) * extra; over[i * 3 + 2] += tint(2) * extra;
        hasOver = true;
      }
      const m = Math.max(R, G, B);
      if (m > 255) {
        R = (R * 255) / m; G = (G * 255) / m; B = (B * 255) / m;
      }
      let warmGround = 0.5;
      if (cast && cast[i] > 0 && albLum) { const a0 = between(albedo, px, py, 0), a1 = between(albedo, px, py, 1), a2 = between(albedo, px, py, 2); warmGround = smooth((a0 - a1 + 10) / 40) * smooth((a0 - a2 - 12) / 55); }
      if (cast && cast[i] > 0) { const c = castStrength * cast[i]; R *= 1 - c * (1 - 0.1 * warmGround); G *= 1 - c * (0.88 + 0.05 * warmGround); B *= 1 - c * (0.64 + 0.28 * warmGround); } // shade leans blue-violet, as open shade under a sky does
      // Daylight has to be brighter than the art in the sun and darker in the shade, or the
      // map stays as flat as its tiles. The sunlit part gets a warm lift, a little uneven
      // (thin cloud, haze), and none of it falls in the cast shadows.
      if (shine && getTile(map, tileIndex % map.width, Math.floor(tileIndex / map.width), 0)) {
        // brighter towards the side the sun is on, and none in the cast shadows
        const side = 0.5 - ((px / W - 0.5) * sunDir[0] + (py / H - 0.5) * sunDir[1]) * 0.5;
        const lit = (1 - (cast ? cast[i] : 0)) * (0.82 + 0.36 * side) * (0.92 + 0.16 * noise(px / res / 16, py / res / 16, 31)) * (dStrength ? base : 1);
        const pale = albLum ? smooth((albLum[tileIndex] - 170) / 70) : 0;
        const add = shine * lit * (1 - 0.8 * pale);
        { const lv = [R, G, B]; for (let c = 0; c < 3; c++) over[i * 3 + c] += shoulder(px, py, c, lv[c], (shineColor[c] / 255) * add * 1.6); }
        // the shade is lit by the sky: a little blue-violet light, where the sun gives none
        const sky = cast ? cast[i] * castStrength * (0.15 - 0.09 * warmGround) : 0;
        if (sky > 0) { over[i * 3] += 96 * sky; over[i * 3 + 1] += 112 * sky; over[i * 3 + 2] += 255 * sky; }
        hasOver = true;
      }
      const k = (shade ? 1 - occ * Math.min(1, shade[i]) * (1 - Math.min(1, skyW[i] * 1.5 + w1[i] * 0.85)) : 1) * (wide && grid[tileIndex] === 0 ? 1 - occ * 0.9 * smooth((wide[i] - 0.08) / 0.5) : 1);
      R *= k; G *= k; B *= k;
      const e = emit[i * 3] / 196;
      if (e > 0) { const w = smooth(e); R += (Math.max(R, 196) - R) * w; G += (Math.max(G, 196) - G) * w; B += (Math.max(B, 196) - B) * w; }
      const dth = hash2(px, py, 78) - 0.5;
      // (only where a value falls between two levels: flat areas keep their exact value)
      const q = v => Math.max(0, Math.min(255, Math.abs(v - Math.round(v)) > 0.02 ? v + dth : v));
      img.data[i * 4] = q(R); img.data[i * 4 + 1] = q(G); img.data[i * 4 + 2] = q(B); img.data[i * 4 + 3] = 255;
      // the same picture with the pools taken out: shade, shadows and the lit emitters themselves stay
      // (daylight through a window or a door falls on a pillar as it does on the floor: only lamp pools are taken out)
      if (upperImg) { const own = Math.max(ownLight[i], Math.min(1, skyW[i] * 2.5)); upperImg.data[i * 4] = q(R * (pool0[0] + (1 - pool0[0]) * own)); upperImg.data[i * 4 + 1] = q(G * (pool0[1] + (1 - pool0[1]) * own)); upperImg.data[i * 4 + 2] = q(B * (pool0[2] + (1 - pool0[2]) * own)); upperImg.data[i * 4 + 3] = 255; }
      const t = Math.floor(py / res) * map.width + Math.floor(px / res);
      tileLight[t] += cov / (res * res);
    }
  }
  let glowImage = null;
  if (glow3 || hasOver || hasVeil) {
    glowImage = new Image(W, H);
    for (let i = 0; i < W * H; i++) {
      let R = ((glow3 ? glow3[i * 3] : 0) + over[i * 3]) * gainG + veil[i * 3], G = ((glow3 ? glow3[i * 3 + 1] : 0) + over[i * 3 + 1]) * gainG + veil[i * 3 + 1], B = ((glow3 ? glow3[i * 3 + 2] : 0) + over[i * 3 + 2]) * gainG + veil[i * 3 + 2];
      // Added light has a soft ceiling: past it, stacked shafts, halos and pools would
      // wipe out the map under them. The texture has to survive in the brightest spot.
      const m = Math.max(R, G, B);
      if (m > 0.5) { const k = (GLOW_MAX * (1 - Math.exp(-m / GLOW_MAX))) / m; R *= k; G *= k; B *= k; }
      // (half a level of noise before rounding: a slow gradient in eight bits shows as rings)
      const dth = hash2(i % W, (i / W) | 0, 77) - 0.5;
      const q = v => (v < 0.02 || Math.abs(v - Math.round(v)) <= 0.02 ? v : Math.max(0, v + dth));
      glowImage.data[i * 4] = q(R); glowImage.data[i * 4 + 1] = q(G); glowImage.data[i * 4 + 2] = q(B); glowImage.data[i * 4 + 3] = 255;
    }
  }
  const open = grid.reduce((n, v) => n + (v !== 2 ? 1 : 0), 0) * res * res;
  return { image: img, upper: upperImg, glow: glowImage, lights: lights.length + windows.length, shafts: beamCount, sunCast: cast ? sunCast : null, live, tileLight, grid, ambientLevel: lum(ambient), colors: lights.map(l => l.color),
    zoneOf, zones: zones.map(z => ({ name: z.name, level: lum(z.ambient), ambient: z.ambient })), sources: lights.map(l => ({ x: l.x, y: l.y, hx: l.hx ?? l.x, hy: l.hy ?? l.y - l.lift, radius: l.radius, color: l.color, strip: l.seg ? [l.seg[0] * 2, l.seg[1] * 2] : null })),
    // the level of the darkest floor a player can stand on: what "how dark is this map" means when rooms differ
    floorLevel: (() => { let m = 2; for (let t = 0; t < grid.length; t++) if (grid[t] === 0) m = Math.min(m, zoneOf[t] >= 0 ? lum(zones[zoneOf[t]].ambient) : lum(ambient)); return m > 1 ? lum(ambient) : m; })(), ambient, litShare: open ? lit / open : 0, resolution: res };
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
