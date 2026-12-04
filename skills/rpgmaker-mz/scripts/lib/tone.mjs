/**
 * Tone of a picture in numbers: how dark, how bright at the top, how much of it is lost
 * in black, how much large-scale light and dark it has, how saturated, and what colour
 * its shadows and its lights are. Used to judge a lit map against what good hand-lit
 * maps measure, instead of by the absence of errors.
 */

/** include(x, y) may leave pixels out (the void around a map). */
export function toneStats(image, include = null) {
  const { width, height, data } = image;
  const lum = [];
  const rgb = [];
  let sat = 0, dark = 0, bright = 0, sum = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (include && !include(x, y)) continue;
      const i = (y * width + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lum.push(l);
      rgb.push(r, g, b);
      sum += l;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      sat += mx ? (mx - mn) / mx : 0;
      if (l < 33) dark++;
      if (l > 217) bright++;
    }
  }
  const n = lum.length;
  if (!n) return null;
  const sorted = Float32Array.from(lum).sort();
  const at = p => sorted[Math.min(n - 1, Math.floor(n * p))] / 255;
  // large-scale contrast: the spread of the means of half-tile blocks
  const B = 24, means = [];
  for (let y = 0; y + B <= height; y += B) {
    for (let x = 0; x + B <= width; x += B) {
      if (include && !include(x + B / 2, y + B / 2)) continue;
      let s = 0;
      for (let j = 0; j < B; j += 2) for (let i = 0; i < B; i += 2) { const o = ((y + j) * width + x + i) * 4; s += 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]; }
      means.push(s / ((B * B) / 4));
    }
  }
  const mm = means.reduce((a, b) => a + b, 0) / (means.length || 1);
  const sd = Math.sqrt(means.reduce((a, b) => a + (b - mm) ** 2, 0) / (means.length || 1));
  const p25 = sorted[Math.floor(n * 0.25)], p75 = sorted[Math.floor(n * 0.75)];
  const tone = low => {
    let R = 0, G = 0, Bl = 0, c = 0;
    for (let i = 0; i < n; i++) if (low ? lum[i] <= p25 : lum[i] >= p75) { R += rgb[i * 3]; G += rgb[i * 3 + 1]; Bl += rgb[i * 3 + 2]; c++; }
    if (!c) return { hue: 0, saturation: 0 };
    R /= c; G /= c; Bl /= c;
    const mx = Math.max(R, G, Bl), mn = Math.min(R, G, Bl);
    let h = mx === mn ? 0 : mx === R ? ((G - Bl) / (mx - mn)) % 6 : mx === G ? (Bl - R) / (mx - mn) + 2 : (R - G) / (mx - mn) + 4;
    return { hue: Math.round((h * 60 + 360) % 360), saturation: mx ? (mx - mn) / mx : 0 };
  };
  return {
    p05: at(0.05), p25: at(0.25), p50: at(0.5), p75: at(0.75), p95: at(0.95), mean: sum / n / 255,
    nearBlack: dark / n, nearWhite: bright / n, saturation: sat / n, contrast: mm ? sd / mm : 0,
    shadows: tone(true), lights: tone(false),
  };
}

const pc = v => Math.round(v * 100);

export function toneLine(t) {
  return `levels ${pc(t.p05)}/${pc(t.p50)}/${pc(t.p95)}% (darkest 5%, middle, brightest 5%), ${pc(t.nearBlack)}% near black, large-scale contrast ${t.contrast.toFixed(2)}, saturation ${t.saturation.toFixed(2)}, shadows hue ${t.shadows.hue} sat ${t.shadows.saturation.toFixed(2)}, lights hue ${t.lights.hue} sat ${t.lights.saturation.toFixed(2)}`;
}

/**
 * What the numbers say, against hand-lit maps of the same kind. The targets come from
 * measuring painted reference maps: a forest by day sits at 24/55/87 with 0% near black
 * and nearly white lights; a cave at 15/33/57 with 2% near black and saturated shadows;
 * a dark interior with a window at 0/13/54, half of it black but with strong highlights.
 * kind: "day", "dark" (night, cave, interior at night) or "black" (dark on purpose).
 */
export function toneReview(t, kind) {
  const out = [];
  if (kind === "day") {
    if (t.p95 < 0.78) out.push(`tone: the brightest part of the picture is at ${pc(t.p95)}% of white. A sunlit map reaches about 85%: as it is, it is as flat as its tiles. Give it "sun" (its "shine" lifts the sunlit ground) or raise the ambient.`);
    if (t.contrast < 0.2) out.push(`tone: large-scale contrast ${t.contrast.toFixed(2)}. A day map that reads as lit has about 0.3: shade under trees and beside buildings ("sun", "dapple"), and brighter open ground.`);
    if (t.lights.saturation > 0.6 && t.p95 < 0.85) out.push(`tone: the bright parts are as saturated as the rest (${t.lights.saturation.toFixed(2)}). Sunlit surfaces go towards white; here the light is only the art's own colour.`);
  } else {
    const black = kind === "black";
    if (t.nearBlack > (black ? 0.6 : 0.14)) out.push(`tone: ${pc(t.nearBlack)}% of the picture is near black. ${black ? "Even a blackout keeps under about 60%: something has to be seen." : "A night or a cave that still reads keeps this under about 10%: raise the ambient (the room's, if rooms have their own), or \"ceiling\" if the mass between rooms is what is black. If the dark is the point, say so with the ambient: \"dark\", \"horror\" or \"blackout\"."}`);
    if (!black && t.p50 < 0.2) out.push(`tone: the middle of the picture is at ${pc(t.p50)}% of white. Painted night and cave maps sit near 30-35%; under 20% the place itself is not seen, only its lamps.`);
    if (t.p95 < 0.42) out.push(`tone: the brightest part of the picture is at ${pc(t.p95)}%. A dark map needs something bright for the dark to be dark against: the lit spots should reach 50% or more (a stronger main light, a halo, a window).`);
    if (!black && t.shadows.saturation < 0.16 && t.saturation < 0.3) out.push(`tone: the dark parts are grey (saturation ${t.shadows.saturation.toFixed(2)}). Darkness with a colour (blue night, teal cave, violet deck) reads as a place; grey reads as a dimmed screen. Tint the ambient.`);
  }
  return out;
}
