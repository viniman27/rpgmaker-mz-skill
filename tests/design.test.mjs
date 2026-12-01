import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { makeProject, cleanup, rmmz } from "./helpers.mjs";
import { Project } from "../skills/rpgmaker-mz/scripts/lib/project.mjs";
import { Image, encodePng, decodePng, writePng, pngSize } from "../skills/rpgmaker-mz/scripts/lib/png.mjs";
import { AUTOTILE_TABLES, TilesetArt, catalogSheets, renderMap, characterGeometry } from "../skills/rpgmaker-mz/scripts/lib/render.mjs";
import * as design from "../skills/rpgmaker-mz/scripts/lib/design.mjs";
import * as maps from "../skills/rpgmaker-mz/scripts/lib/maps.mjs";
import { validateProject } from "../skills/rpgmaker-mz/scripts/lib/validate.mjs";

const px = (img, x, y) => [...img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

/** Give the fixture real tileset images: every tile a flat colour derived from its position. */
function paintTilesets(root) {
  const sheet = (file, cols, rows, tint) => {
    const img = new Image(cols * 48, rows * 48);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) img.fill(c * 48, r * 48, 48, 48, [tint, 20 + c * 12, 20 + r * 12, 255]);
    writePng(path.join(root, "img/tilesets", file + ".png"), img);
  };
  sheet("Tiles_A2", 16, 12, 200);
  sheet("Tiles_A4", 16, 15, 120);
  sheet("Tiles_B", 16, 16, 60);
  const b = decodePng(fs.readFileSync(path.join(root, "img/tilesets/Tiles_B.png")));
  for (let y = 0; y < 48; y++) b.data.fill(0, y * b.width * 4, (y * b.width + 48) * 4); // tile 0 is the empty tile
  writePng(path.join(root, "img/tilesets/Tiles_B.png"), b);
  const p = new Project(root);
  const t = p.table("tileset")[1];
  t.tilesetNames = ["", "Tiles_A2", "", "Tiles_A4", "", "Tiles_B", "", "", ""];
  t.flags = new Array(8192).fill(0x600);
  t.flags[0] = 0x10;
  p.markDirty("Tilesets");
  p.save({ backup: false });
}

test("png: encode/decode round trip and filtered scanlines", () => {
  const img = new Image(5, 3);
  for (let i = 0; i < img.data.length; i++) img.data[i] = (i * 37) % 256;
  const back = decodePng(encodePng(img));
  assert.equal(back.width, 5);
  assert.deepEqual([...back.data], [...img.data]);

  // RGB (colour type 2) with one scanline per filter type 0-4
  const w = 4;
  const rows = [[10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120], [5, 5, 5, 9, 9, 9, 200, 100, 50, 0, 255, 128], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], [250, 240, 230, 3, 2, 1, 77, 88, 99, 123, 45, 67], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 254, 253]];
  const paeth = (a, b, c) => { const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  const raw = [];
  rows.forEach((row, y) => {
    raw.push(y);
    const prev = y ? rows[y - 1] : new Array(w * 3).fill(0);
    row.forEach((v, i) => {
      const a = i >= 3 ? row[i - 3] : 0, b = prev[i], c = i >= 3 ? prev[i - 3] : 0;
      raw.push((v - [0, a, b, (a + b) >> 1, paeth(a, b, c)][y]) & 255);
    });
  });
  const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const chunk = (type, body) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, "latin1"); body.copy(out, 8);
    let c = 0xffffffff; for (const byte of out.subarray(4, 8 + body.length)) c = crcTable[(c ^ byte) & 255] ^ (c >>> 8);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + body.length);
    return out;
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(rows.length, 4); ihdr[8] = 8; ihdr[9] = 2;
  const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.from(raw))), chunk("IEND", Buffer.alloc(0))]);
  const rgb = decodePng(file);
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) assert.deepEqual(px(rgb, x, y), [row[x * 3], row[x * 3 + 1], row[x * 3 + 2], 255], `row ${y} (filter ${y}) pixel ${x}`);
  });
  assert.throws(() => decodePng(Buffer.from("not a png at all")), /not a PNG/);
});

test("render: autotile tables are complete and character sheets follow the file-name rules", () => {
  assert.equal(AUTOTILE_TABLES.floor.filter(Boolean).length, 48);
  assert.equal(AUTOTILE_TABLES.wall.filter(Boolean).length, 16);
  assert.equal(AUTOTILE_TABLES.waterfall.filter(Boolean).length, 4);
  assert.deepEqual(AUTOTILE_TABLES.floor[0], [[2, 4], [1, 4], [2, 3], [1, 3]]);
  assert.deepEqual(AUTOTILE_TABLES.wall[0], [[2, 2], [1, 2], [2, 1], [1, 1]]);
  const sheet = { width: 576, height: 384 };
  assert.deepEqual(characterGeometry("People1", sheet), { big: false, frameW: 48, frameH: 48, characters: 8, object: false });
  assert.deepEqual(characterGeometry("!$Gate", { width: 432, height: 384 }), { big: true, frameW: 144, frameH: 96, characters: 1, object: true });
  assert.equal(characterGeometry("$Car", sheet).big, true);
  assert.equal(characterGeometry("!Door", sheet).object, true);
});

// Optional: compare all three tables with the engine's own. Set RMMZ_CORE to js/rmmz_core.js.
test("render: autotile tables equal the engine's", { skip: !process.env.RMMZ_CORE }, () => {
  const src = fs.readFileSync(process.env.RMMZ_CORE, "utf8");
  for (const [name, mine] of [["FLOOR", AUTOTILE_TABLES.floor], ["WALL", AUTOTILE_TABLES.wall], ["WATERFALL", AUTOTILE_TABLES.waterfall]]) {
    const m = new RegExp(`Tilemap\\.${name}_AUTOTILE_TABLE\\s*=\\s*(\\[[\\s\\S]*?\\]);`).exec(src);
    const table = eval(m[1].replace(/\/\/.*$/gm, ""));
    assert.deepEqual(mine, table, name);
  }
});

test("render: tiles land where the engine would draw them", () => {
  const root = makeProject();
  try {
    paintTilesets(root);
    const p = new Project(root);
    const map = p.map(2); // 4x5, filled with A2 kind 16 (id 2816)
    maps.setTile(map, 1, 1, 2, 10); // B tile 10 -> source column 2, row 1
    maps.setTile(map, 2, 2, 2, 130); // B tile 130 -> right half: column 10, row 0
    p.detectChanges();
    p.save({ backup: false });
    const r = renderMap(new Project(root), 2, { events: false, labels: false });
    assert.equal(r.image.width, 4 * 48);
    assert.deepEqual(px(r.image, 48 + 5, 48 + 5), [60, 20 + 2 * 12, 20 + 1 * 12, 255]);
    assert.deepEqual(px(r.image, 96 + 5, 96 + 5), [60, 20 + 10 * 12, 20, 255]);
    // interior of a fully surrounded A2 kind-16 tile comes from quarter (2,4) of block (0,0): column 1, row 2 of the sheet
    assert.deepEqual(px(r.image, 5, 5), [200, 20 + 1 * 12, 20 + 2 * 12, 255]);
    const grid = renderMap(new Project(root), 2, { grid: true });
    assert.equal(grid.image.width, 4 * 48 + 18);

    const cat = catalogSheets(new Project(root), 1);
    assert.deepEqual(cat.sheets.map(s => s.sheet), ["A2", "A4", "B"]);
    const b = cat.sheets.find(s => s.sheet === "B");
    assert.equal(b.tiles.length, 255, "the empty tile 0 is skipped");
    assert.ok(b.tiles.some(t => t.id === 130 && t.col === 10 && t.row === 0));
    assert.deepEqual(cat.sheets.find(s => s.sheet === "A4").tiles.slice(0, 9).map(t => t.type), [...new Array(8).fill("floor"), "wall"]);
  } finally {
    cleanup(root);
  }
});

const BLUEPRINT = {
  new: { name: "Room", tileset: 1 },
  entry: [2, 3],
  tiles: { ceiling: 5888, wall: 6272, floor: 2816, rug: 2864, table: { id: 40, w: 2, h: 2 }, lamp: 9 },
  legend: {
    "#": { ground: "ceiling" }, "W": { ground: "wall" }, ".": { ground: "floor" },
    "r": { ground: "floor", overlay: "rug", region: 3 }, "T": { ground: "floor", object: "table" }, "L": { ground: "wall", object: "lamp" },
  },
  rows: ["#######", "#WWLWW#", "#.T...#", "#..rr.#", "#######"],
  decor: [{ name: "sign", x: 5, y: 2, sheet: "Hero", index: 2, priority: "above", through: true }],
};

test("design: a blueprint becomes a map with shapes, objects, shadows, regions and decoration", () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    const r = design.buildBlueprint(p, structuredClone(BLUEPRINT));
    assert.equal(r.mapId, 3);
    const map = p.map(3);
    assert.equal(map.data.length, 7 * 5 * 6);
    const at = (x, y, z) => maps.getTile(map, x, y, z);
    assert.equal(maps.autotileKind(at(0, 0, 0)), 80);
    assert.equal(maps.autotileKind(at(1, 1, 0)), 88);
    assert.equal(maps.autotileShape(at(1, 1, 0)), 1 | 2 | 8, "wall strip one tile tall: left, top and bottom edges");
    assert.equal(maps.autotileShape(at(3, 1, 0)), 2 | 8);
    assert.equal(at(3, 1, 2), 9);
    assert.deepEqual([at(2, 2, 2), at(3, 2, 2), at(2, 3, 2), at(3, 3, 2)], [40, 41, 48, 49], "2x2 object uses consecutive sheet tiles");
    assert.equal(maps.autotileKind(at(3, 3, 1)), 17);
    assert.equal(at(3, 3, 5), 3);
    assert.equal(at(1, 2, 4), 5, "floor right of a wall column with a wall above-left gets the editor's shadow");
    assert.equal(at(2, 2, 4), 0);
    const ev = map.events[1];
    assert.match(ev.note, /<rmmz-decor>/);
    assert.equal(ev.pages[0].image.characterIndex, 2);
    assert.equal(ev.pages[0].priorityType, 2);

    // rebuilding replaces the decoration instead of piling it up, and keeps other events
    maps.addEvent(map, { id: 0, name: "NPC", note: "", x: 1, y: 3, pages: map.events[1].pages });
    const again = design.buildBlueprint(p, { ...structuredClone(BLUEPRINT), new: undefined, map: 3 });
    assert.equal(again.decorRemoved, 1);
    assert.deepEqual(map.events.filter(Boolean).map(e => e.name).sort(), ["NPC", "sign"]);
    p.detectChanges();
    p.save({ backup: false });
    assert.deepEqual(validateProject(new Project(root)).filter(i => i.level === "error").map(i => i.code), []);
  } finally {
    cleanup(root);
  }
});

test("design: blueprint mistakes are explained", () => {
  const root = makeProject();
  try {
    const bad = (change, re) => {
      const bp = structuredClone(BLUEPRINT);
      change(bp);
      assert.throws(() => design.buildBlueprint(new Project(root), bp), re);
    };
    bad(bp => (bp.rows[2] = "#.T..#"), /same length/);
    bad(bp => (bp.rows[2] = "#.T.?.#"), /no legend entry: "\?"/);
    bad(bp => (bp.legend["."].ground = "flor"), /"flor" is not defined/);
    bad(bp => (bp.legend["T"] = { ground: "ceiling", object: "table" }, bp.rows[4] = "#####T#"), /runs off the map/);
    bad(bp => (bp.rows[2] = "#.TT..#"), /overlap|covered by a multi-tile object/);
    bad(bp => (bp.tiles.table.id = 47), /would wrap/);
    bad(bp => (bp.legend["."].floor = 1), /unknown layer "floor"/);
    bad(bp => (bp.decor[0].x = 40), /outside/);
    const p = new Project(root);
    const r = design.buildBlueprint(p, { ...structuredClone(BLUEPRINT), legend: { ...BLUEPRINT.legend, ".": { ground: 4352 } } });
    assert.ok(r.warnings.some(w => /sheet A3/.test(w)), "tiles from a sheet the tileset lacks are flagged");
  } finally {
    cleanup(root);
  }
});

test("design: objects by coordinate, combined placement errors, and the wall-hole warning", () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    const flags = p.table("tileset")[1].flags;
    for (let s = 0; s < 48; s++) flags[6272 + s] = 0x0f; // wall faces block; tile 9 (lamp) is walkable by default
    const bp = {
      new: { name: "Coords", tileset: 1 },
      tiles: { ceiling: 5888, wall: 6272, floor: 2816, table: { id: 40, w: 2, h: 2 }, lamp: 9, vase: 3 },
      legend: { "#": { ground: "ceiling" }, "W": { ground: "wall" }, ".": { ground: "floor" } },
      rows: ["#######", "#WWWWW#", "#.....#", "#.....#", "#######"],
      objects: [{ tile: "table", x: 2, y: 2 }, { tile: "vase", x: 2, y: 2, layer: "top" }, { tile: "lamp", x: 3, y: 1 }],
    };
    const r = design.buildBlueprint(p, structuredClone(bp));
    const map = p.map(r.mapId);
    assert.deepEqual([maps.getTile(map, 2, 2, 2), maps.getTile(map, 3, 3, 2), maps.getTile(map, 2, 2, 3), maps.getTile(map, 3, 1, 2)], [40, 49, 3, 9]);
    const hole = r.warnings.find(w => /became walkable/.test(w));
    assert.ok(hole, "a walkable lamp on a blocked wall is reported");
    assert.match(hole, /Tiles involved: 9\./);
    assert.match(hole, /"block", which is just as good on a wall cell/);
    flags[9] = 0x10;
    assert.ok(!design.buildBlueprint(p, { ...structuredClone(bp), new: undefined, map: r.mapId }).warnings.some(w => /became walkable/.test(w)));

    const broken = structuredClone(bp);
    broken.objects.push({ tile: "table", x: 3, y: 3 }, { tile: "table", x: 6, y: 2 }, { tile: "sofa", x: 1, y: 1 }, { tile: "lamp", x: 2, y: 2, layer: "floor" });
    assert.throws(() => design.buildBlueprint(new Project(root), broken), e => {
      assert.match(e.message, /4 placement problem/);
      assert.match(e.message, /already holds/);
      assert.match(e.message, /does not fit/);
      assert.match(e.message, /"sofa" is not defined/);
      assert.match(e.message, /unknown layer "floor"/);
      return true;
    });
  } finally {
    cleanup(root);
  }
});

test("design: blockers, footprints, light, mood, remembered entry and rebuild by name", async () => {
  const root = makeProject();
  try {
    paintTilesets(root);
    // make B tiles 49 and 255 fully transparent: 49 is the corner of a 2x2 object, 255 the spare blocker
    const file = path.join(root, "img/tilesets/Tiles_B.png");
    const b = decodePng(fs.readFileSync(file));
    for (const id of [49, 255]) {
      const sx = ((Math.floor(id / 128) % 2) * 8 + (id % 8)) * 48;
      const sy = (Math.floor((id % 256) / 8) % 16) * 48;
      for (let y = 0; y < 48; y++) b.data.fill(0, ((sy + y) * b.width + sx) * 4, ((sy + y) * b.width + sx + 48) * 4);
    }
    writePng(file, b);
    writePng(path.join(root, "img/characters/Hero.png"), new Image(576, 384));

    const bp = {
      new: { name: "Yard", tileset: 1 }, entry: [1, 12],
      tiles: { floor: 2816, lshape: { id: 40, w: 2, h: 2 } },
      legend: { ".": { ground: "floor" } },
      rows: Array.from({ length: 13 }, () => ".".repeat(17)),
      objects: [{ tile: "lshape", x: 2, y: 2 }],
      mood: { tint: [-68, -68, 0, 68], weather: "rain", power: 4 },
      decor: [
        { name: "car", x: 8, y: 6, sheet: "Hero", footprint: [3, 2] },
        { name: "glow", x: 4, y: 9, sheet: "Hero", priority: "above", through: true, blend: "add", opacity: 150 },
      ],
    };
    let p = new Project(root);
    const r = design.buildBlueprint(p, structuredClone(bp));
    const map = p.map(r.mapId);
    assert.equal(maps.getTile(map, 3, 3, 2), 0, "the transparent corner of the 2x2 object is not written");
    assert.deepEqual([maps.getTile(map, 2, 2, 2), maps.getTile(map, 3, 2, 2), maps.getTile(map, 2, 3, 2)], [40, 41, 48]);
    assert.equal(r.blocker, 255);
    const flags = p.table("tileset")[1].flags;
    assert.equal(flags[255] & 0x1f, 0x0f, "the blocker tile is flagged block");
    const blocked = [];
    for (let y = 0; y < 13; y++) for (let x = 0; x < 17; x++) if (maps.getTile(map, x, y, 3) === 255) blocked.push(`${x},${y}`);
    assert.deepEqual(blocked.sort(), ["7,5", "7,6", "8,5", "8,6", "9,5", "9,6"], "3x2 footprint centred on the event, extending upward");
    assert.equal(maps.getTile(map, 4, 9, 3), 0, "a through glow is not solid");
    const glow = map.events.find(e => e && e.name === "glow").pages[0];
    assert.equal(glow.moveType, 3);
    assert.deepEqual(glow.moveRoute.list.map(c => [c.code, c.parameters[0]]), [[43, 1], [42, 150], [0, undefined]]);
    const mood = map.events.find(e => e && e.name === "mood").pages[0];
    assert.equal(mood.trigger, 4);
    assert.deepEqual(mood.list.map(c => c.code), [223, 236, 230, 0]);
    assert.match(map.note, /<rmmz-entry:1,12>/);
    assert.ok(r.notes.some(n => /tint and weather persist/.test(n)));
    assert.ok(r.notes.some(n => /fully walkable: 40,41,48/.test(n)), r.notes.join("\n"));
    p.detectChanges();
    p.save({ backup: false });

    // the remembered entry makes the check work without --from, and the car is in the way
    const check = design.reachability(new Project(root), r.mapId);
    assert.deepEqual(check.starts.map(s => [s.x, s.y]), [[1, 12]]);
    assert.equal(check.grid[6].slice(7, 10), "#E#");
    assert.equal(check.grid[5].slice(7, 10), "###");

    // "center" aims the art, "strength" stacks copies, an explicit shadow survives auto-shadows
    writePng(path.join(root, "img/characters/!$Glow.png"), (() => {
      const g = new Image(3 * 240, 4 * 240); // art in the top 3/5 of a 5x5-tile frame
      for (let pt = 0; pt < 3; pt++) g.fill(pt * 240 + 48, 0, 144, 144, [255, 255, 200, 120]);
      return g;
    })());
    p = new Project(root);
    const lit = design.buildBlueprint(p, {
      ...structuredClone(bp),
      legend: { ".": { ground: "floor" }, "s": { ground: "floor", shadow: 9 } },
      rows: [...bp.rows.slice(0, 12), "s" + ".".repeat(16)],
      decor: [{ name: "pool", center: [8, 6], sheet: "!$Glow", priority: "above", through: true, blend: "add", strength: 2 }],
    });
    // art spans x -1..2, y -4..-1 relative to the event tile, so its centre is 2 tiles above the event
    assert.deepEqual(lit.decor.filter(d => d.name.startsWith("pool")).map(d => [d.name, d.x, d.y]), [["pool", 8, 9], ["pool_2", 8, 9]]);
    assert.equal(maps.getTile(p.map(lit.mapId), 0, 12, 4), 9);
    const { renderMap } = await import("../skills/rpgmaker-mz/scripts/lib/render.mjs");
    p.detectChanges();
    p.save({ backup: false });
    assert.ok(renderMap(new Project(root), lit.mapId, {}).notes.some(n => /2 additive glow sprite/.test(n)));

    // building the same "new" blueprint again rebuilds that map
    p = new Project(root);
    const again = design.buildBlueprint(p, structuredClone(bp));
    assert.equal(again.mapId, r.mapId);
    assert.equal(again.created, false);
    assert.equal(p.mapInfos().filter(Boolean).length, 3);

    // too small for the screen
    const small = design.buildBlueprint(new Project(root), { new: { name: "Closet", tileset: 1 }, legend: { ".": { ground: 2816 } }, rows: ["....", "...."] });
    assert.ok(small.warnings.some(w => /black bands/.test(w)));

    // flags are per tileset: say who else is affected
    assert.deepEqual(design.flagImpact(new Project(root), 1, [40, 41, 9999]).find(m => m.mapId === r.mapId).tiles, [40, 41]);
  } finally {
    cleanup(root);
  }
});

test("render: character sheet facts and cropping", async () => {
  const root = makeProject();
  try {
    const { characterInfo } = await import("../skills/rpgmaker-mz/scripts/lib/render.mjs");
    // one big character, 96x144 frames: row 2 animated, row 4 three different pictures, row 6 static
    const sheet = new Image(288, 576);
    const frame = (p, r, x, y, w, h, c) => sheet.fill(p * 96 + x, r * 144 + y, w, h, c);
    for (let p = 0; p < 3; p++) frame(p, 0, 24, 48 + p, 48, 96 - p, [200, 50, 50, 255]);
    frame(0, 1, 0, 0, 96, 144, [10, 200, 10, 255]);
    frame(1, 1, 30, 100, 20, 20, [10, 10, 200, 255]);
    frame(2, 1, 0, 0, 40, 40, [200, 200, 10, 255]);
    for (let p = 0; p < 3; p++) frame(p, 2, 24, 96, 48, 48, [90, 90, 90, 255]);
    writePng(path.join(root, "img/characters/!$Lamp.png"), sheet);
    const info = characterInfo(new Project(root), "!$Lamp");
    const row = d => info.rows.find(r => r.direction === d);
    assert.match(row(2).patterns, /animation/);
    assert.match(row(4).patterns, /3 different pictures/);
    assert.match(row(6).patterns, /static/);
    assert.deepEqual([row(6).left, row(6).top, row(6).right, row(6).bottom], [0, 0, 1, 1], "a 48x48 picture at the bottom centre is exactly the event tile");
    assert.deepEqual([row(2).top, row(2).bottom], [-1, 1]);
    assert.equal(info.rows.some(r => r.direction === 8), false, "empty rows are left out");

    const img = new Image(100, 60);
    img.fill(10, 20, 5, 5, [1, 2, 3, 255]);
    const c = img.crop(10, 20, 30, 10);
    assert.deepEqual([c.width, c.height, ...c.data.slice(0, 4)], [30, 10, 1, 2, 3, 255]);
    assert.deepEqual(img.bounds(0, 0, 100, 60), { x: 10, y: 20, w: 5, h: 5 });
  } finally {
    cleanup(root);
  }
});

test("design: reachability follows passability and solid events", () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    const flags = p.table("tileset")[1].flags;
    for (let s = 0; s < 48; s++) flags[5888 + s] = 0x0f; // ceiling blocks
    const map = p.map(1); // 8x6 open field with NPC at (3,2) and Door at (5,0)
    maps.paintRect(map, 0, 4, 0, 4, 5, 5888); // a wall splitting the map; the door is on the far side
    let r = design.reachability(p, 1);
    assert.deepEqual(r.starts.map(s => [s.x, s.y]), [[2, 2]]);
    assert.deepEqual(r.unreachable.map(e => e.name), ["Door"]);
    assert.equal(r.grid[0], "....#???");
    assert.ok(r.isolated > 0);
    maps.paintRect(map, 0, 4, 3, 4, 3, 2816); // open a doorway
    r = design.reachability(p, 1);
    assert.deepEqual(r.unreachable, []);
    // the solid NPC is reached by standing next to it, not on it
    assert.equal(r.events.find(e => e.name === "NPC").kind, "solid");
    assert.equal(r.grid[2][3], "E");
  } finally {
    cleanup(root);
  }
});

test("design: copy, tileset registration and flags", () => {
  const root = makeProject();
  try {
    paintTilesets(root);
    const p = new Project(root);
    const town = p.map(1);
    maps.paintRect(town, 0, 1, 1, 2, 2, 2864);
    maps.setTile(town, 1, 1, 2, 7);
    maps.setTile(town, 2, 2, 5, 9);
    const house = p.map(2);
    design.copyRegion(town, 1, 1, 2, 2, house, 0, 3);
    assert.equal(maps.autotileKind(maps.getTile(house, 0, 3, 0)), 17);
    assert.equal(maps.getTile(house, 0, 3, 2), 7);
    assert.equal(maps.getTile(house, 1, 4, 5), 9);
    assert.throws(() => design.copyRegion(town, 0, 0, 7, 5, house, 0, 0), /does not fit/);

    const extra = path.join(root, "pack", "Neon_B.png");
    writePng(extra, new Image(768, 768));
    const small = path.join(root, "pack", "Tiny_B.png");
    writePng(small, new Image(256, 256));
    const added = design.addTileset(p, { name: "Neon", images: { A2: "Tiles_A2", B: extra } });
    assert.equal(added.id, 2);
    assert.deepEqual(added.copied, ["img/tilesets/Neon_B.png"]);
    assert.deepEqual(pngSize(path.join(root, "img/tilesets/Neon_B.png")), { width: 768, height: 768 });
    const t = p.table("tileset")[2];
    assert.deepEqual(t.tilesetNames, ["", "Tiles_A2", "", "", "", "Neon_B", "", "", ""]);
    assert.equal(t.flags[0], 0x10);
    assert.match(design.addTileset(p, { name: "Tiny", images: { B: small } }).warnings[0], /16px tileset/);
    assert.throws(() => design.addTileset(p, { name: "x", images: { B: "Nope" } }), /does not exist/);

    assert.equal(design.parseTileList("34-36,40").length, 4);
    assert.equal(design.parseTileList("2864").length, 48, "an autotile id means the whole kind");
    assert.equal(design.setTileFlags(p, 2, design.parseTileList("34-36"), "block"), 3);
    assert.equal(t.flags[34] & 0x1f, 0x0f);
    assert.equal(t.flags[34] & 0x600, 0x600, "unrelated bits survive");
    design.setTileFlags(p, 2, [34], "star");
    assert.equal(t.flags[34] & 0x1f, 0x10);
    design.setTileFlags(p, 2, [34], "pass");
    design.setTileFlags(p, 2, [34], "terrain=3");
    design.setTileFlags(p, 2, [34], "counter");
    assert.equal(t.flags[34], 0x600 | 0x80 | (3 << 12));
    assert.throws(() => design.setTileFlags(p, 2, [34], "sticky"), /Unknown flag/);
  } finally {
    cleanup(root);
  }
});

test("cli: tileset sheet, map build --render, map check", () => {
  const root = makeProject();
  try {
    paintTilesets(root);
    const out = path.join(root, "art");
    let r = rmmz(root, "tileset", "sheet", "1", "--out", out, "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(r.json().files.map(f => f.sheet), ["A2", "A4", "B"]);
    for (const f of r.json().files) assert.ok(pngSize(f.file).width > 300);

    const bp = path.join(root, "room.json");
    fs.writeFileSync(bp, JSON.stringify(BLUEPRINT));
    const shot = path.join(out, "room.png");
    r = rmmz(root, "map", "build", bp, "--render", shot, "--dry-run");
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.existsSync(shot), "a dry run still renders the preview");
    assert.ok(!fs.existsSync(path.join(root, "data/Map003.json")));
    r = rmmz(root, "map", "build", bp, "--render", shot);
    assert.match(r.stdout, /Map #3 created: 7x5/);
    assert.deepEqual(pngSize(shot), { width: 7 * 48 + 18, height: 5 * 48 + 18 });
    assert.equal(rmmz(root, "validate").status, 0, rmmz(root, "validate").stdout);
    r = rmmz(root, "map", "check", "3", "--from", "2,3");
    assert.equal(r.status, 0, r.stdout);
    assert.match(rmmz(root, "tileset", "list").stdout, /#001 "Test"/);
    r = rmmz(root, "tileset", "chars");
    assert.equal(r.status, 0, r.stderr);
  } finally {
    cleanup(root);
  }
});
