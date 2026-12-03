/**
 * Baked lighting: a picture of the light and darkness of a whole map, computed
 * from light sources and the walls that stop them. In game a small helper plugin
 * multiplies it over the map; `rmmz map render` applies it the same way.
 */
import { RmmzError } from "./project.mjs";
import { TILE, autotileKind, autotileType, getTile } from "./maps.mjs";
import { Image } from "./png.mjs";

export const LIGHT_PLUGIN = "RMMZ_LightLayer";
export const LIGHT_SCALE = 4; // the baked picture has 1/4 of the map's resolution

const PRESETS = {
  warm: [255, 214, 150], lamp: [255, 214, 150], neon_pink: [255, 90, 190], pink: [255, 90, 190], neon_blue: [90, 170, 255], blue: [90, 170, 255],
  cyan: [90, 240, 255], green: [120, 255, 150], red: [255, 80, 70], fire: [255, 150, 60], white: [255, 255, 255], cold: [200, 225, 255], purple: [190, 110, 255], yellow: [255, 235, 120],
};
const AMBIENT = { day: [255, 255, 255], dusk: [190, 150, 150], evening: [150, 130, 160], night: [70, 76, 120], dark: [38, 40, 62], interior: [150, 150, 165], dim: [110, 110, 130], cellar: [60, 60, 78] };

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

/**
 * spec: { ambient, lights: [{ x, y, radius, color, intensity, cone? }] }
 * x, y are tile coordinates of the source (a whole number is the centre of that tile).
 * Returns an Image of (width * tile / LIGHT_SCALE) x (height * tile / LIGHT_SCALE).
 */
export function bakeLight(map, spec, { tileSize = 48, block = null } = {}) {
  const res = Math.max(4, Math.round(tileSize / LIGHT_SCALE)); // pixels per tile in the baked picture
  const W = map.width * res, H = map.height * res;
  const ambient = color(spec.ambient ?? "night", "ambient", AMBIENT);
  const grid = lightGrid(map, block);
  const cell = (x, y) => (x < 0 || y < 0 || x >= map.width || y >= map.height ? 2 : grid[y * map.width + x]);
  const acc = new Float32Array(W * H * 3);
  const lights = (spec.lights || []).map((l, i) => {
    if (!Number.isFinite(l.x) || !Number.isFinite(l.y)) throw new RmmzError(`lights[${i}]: needs x and y in tiles.`);
    return {
      x: l.x + (Number.isInteger(l.x) ? 0.5 : 0), y: l.y + (Number.isInteger(l.y) ? 0.5 : 0),
      radius: Math.max(0.5, Number(l.radius) || 4), color: color(l.color ?? "warm", `lights[${i}].color`, PRESETS), intensity: Math.max(0, l.intensity ?? 1),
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
        const k = f * f * L.intensity;
        const o = (py * W + px) * 3;
        acc[o] += L.color[0] * k;
        acc[o + 1] += L.color[1] * k;
        acc[o + 2] += L.color[2] * k;
      }
    }
  }
  // soften the hard edges the cell grid leaves (two passes of a 3x3 box)
  let buf = acc;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(buf.length);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        for (let c = 0; c < 3; c++) {
          let sum = 0, n = 0;
          for (let j = -1; j <= 1; j++) {
            const yy = y + j;
            if (yy < 0 || yy >= H) continue;
            for (let i = -1; i <= 1; i++) {
              const xx = x + i;
              if (xx < 0 || xx >= W) continue;
              sum += buf[(yy * W + xx) * 3 + c];
              n++;
            }
          }
          out[(y * W + x) * 3 + c] = sum / n;
        }
      }
    }
    buf = out;
  }
  const img = new Image(W, H);
  let lit = 0;
  for (let i = 0; i < W * H; i++) {
    const r = buf[i * 3], g = buf[i * 3 + 1], b = buf[i * 3 + 2];
    if (r + g + b > 24) lit++;
    // light adds to the ambient level; the brightest channel is kept at or under white so colour survives
    let R = ambient[0] + r, G = ambient[1] + g, B = ambient[2] + b;
    const m = Math.max(R, G, B);
    if (m > 255) { R = (R * 255) / m; G = (G * 255) / m; B = (B * 255) / m; }
    img.data[i * 4] = R; img.data[i * 4 + 1] = G; img.data[i * 4 + 2] = B; img.data[i * 4 + 3] = 255;
  }
  const open = grid.reduce((n, v) => n + (v !== 2 ? 1 : 0), 0) * res * res;
  return { image: img, lights: lights.length, ambient, litShare: open ? lit / open : 0, resolution: res };
}

/** Multiply a baked light picture over a rendered map (the render's top-left margin is skipped). */
export function applyLight(target, light, { margin = 0, width, height, strength = 1 } = {}) {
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
        const m = 255 - (255 - v) * strength;
        target.data[o + k] = (target.data[o + k] * m) / 255;
      }
    }
  }
}

export const lightPresets = { colors: Object.keys(PRESETS), ambient: Object.keys(AMBIENT) };
