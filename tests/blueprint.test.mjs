import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProject, cleanup, rmmz } from "./helpers.mjs";
import { Project } from "../skills/rpgmaker-mz/scripts/lib/project.mjs";
import { Image, writePng, pngSize } from "../skills/rpgmaker-mz/scripts/lib/png.mjs";
import * as design from "../skills/rpgmaker-mz/scripts/lib/design.mjs";
import * as maps from "../skills/rpgmaker-mz/scripts/lib/maps.mjs";
import * as analysis from "../skills/rpgmaker-mz/scripts/lib/analysis.mjs";
import { parseHeader } from "../skills/rpgmaker-mz/scripts/lib/plugins.mjs";
import { usedTiles, previewFloors } from "../skills/rpgmaker-mz/scripts/lib/render.mjs";
import { checkList } from "../skills/rpgmaker-mz/scripts/lib/validate.mjs";

function paint(root) {
  const sheet = (file, cols, rows) => writePng(path.join(root, "img/tilesets", file + ".png"), (() => {
    const img = new Image(cols * 48, rows * 48);
    img.fill(0, 0, img.width, img.height, [90, 90, 120, 255]);
    return img;
  })());
  sheet("Tiles_A2", 16, 12);
  sheet("Tiles_A4", 16, 15);
  sheet("Tiles_B", 16, 16);
  writePng(path.join(root, "img/characters/Hero.png"), new Image(576, 384));
  const p = new Project(root);
  const t = p.table("tileset")[1];
  t.tilesetNames = ["", "Tiles_A2", "", "Tiles_A4", "", "Tiles_B", "", "", ""];
  t.flags = new Array(8192).fill(0x600);
  t.flags[0] = 0x10;
  p.markDirty("Tilesets");
  p.save({ backup: false });
}

const ROOMS = {
  new: { name: "Clinic", tileset: 1 },
  size: [20, 15],
  ceiling: 5888,
  tiles: { wall_a: 6272, wall_b: 6320, floor_a: 2816, floor_b: 2864, void: 2912, rug: 2960, table: { id: 40, w: 2, h: 1 }, lamp: 9 },
  flags: { block: ["ceiling_kind", "wall_a", "wall_b", "table"], star: ["lamp"] },
  rooms: [
    { name: "front", x: 1, y: 8, w: 9, h: 6, wall: "wall_a", floor: "floor_a" },
    { name: "side", x: 11, y: 8, w: 8, h: 6, wall: "wall_b", floor: "floor_b", overlay: "rug", region: 4 },
    { name: "back", x: 1, y: 1, w: 9, h: 6, wall: "wall_b", floor: "floor_b" },
  ],
  doors: [
    { type: "bottom", x: 4, y: 14, width: 2, mat: "rug" },
    { type: "side", x: 10, y: 11, height: 2 },
    { type: "back", x: 6, y: 9, floor: "void", sheet: "Hero", name: "back_door" },
  ],
  objects: [{ tile: "table", x: 2, y: 11 }, { tile: "lamp", x: 3, y: 8 }],
  events: [
    { name: "greeter", x: 3, y: 12, sheet: "Hero", index: 1, text: ["Welcome.", "The back door is over there."], speaker: "Desk", note: "<npc>", offset: [0, 10] },
    { name: "exit", x: 4, y: 14, trigger: "playerTouch", transferTo: [1, 2, 2, "down"] },
  ],
  decor: [{ name: "smoke", x: 15, y: 11, sheet: "Hero", animate: "directions", priority: "above", through: true, offset: [12, -6] }],
};
ROOMS.tiles.ceiling_kind = 5888;

test("blueprint: rooms and the three kinds of doorway", () => {
  const root = makeProject();
  try {
    paint(root);
    const p = new Project(root);
    const r = design.buildBlueprint(p, structuredClone(ROOMS));
    const map = p.map(r.mapId);
    const kind = (x, y) => maps.autotileKind(maps.getTile(map, x, y, 0));
    assert.deepEqual([map.width, map.height], [20, 15]);
    assert.equal(kind(0, 0), 80, "ceiling everywhere else");
    assert.deepEqual([kind(1, 8), kind(1, 9), kind(1, 10)], [88, 88, 16], "two wall-face rows, then floor");
    assert.equal(kind(11, 10), 17);
    assert.equal(maps.autotileKind(maps.getTile(map, 12, 12, 1)), 19, "room overlay on floor cells");
    assert.equal(maps.getTile(map, 12, 12, 5), 4);
    assert.equal(maps.getTile(map, 12, 8, 1), 0, "no overlay on the wall face");

    // bottom door: gap and corridor to the edge, mat on the last floor row, entry remembered
    assert.deepEqual([kind(4, 14), kind(5, 14), kind(6, 14)], [16, 16, 80]);
    assert.equal(maps.autotileKind(maps.getTile(map, 4, 13, 1)), 19);
    assert.match(map.note, /<rmmz-entry:4,13>/);
    // side doorway: floor through the divider, wall stub above it
    assert.deepEqual([kind(10, 11), kind(10, 12)], [16, 16]);
    assert.equal(kind(10, 9), 88, "the divider above the opening becomes wall face");
    assert.equal(kind(10, 13), 80);
    // back door: the two face rows and the ceiling row become the passage, door event below the player
    assert.deepEqual([kind(6, 9), kind(6, 8), kind(6, 7), kind(6, 6)], [18, 18, 18, 17]);
    const door = map.events.find(e => e && e.name === "back_door");
    assert.deepEqual([door.x, door.y, door.pages[0].priorityType, door.pages[0].through], [6, 9, 0, true]);

    // flags from the blueprint, by tile name
    const flags = p.table("tileset")[1].flags;
    assert.equal(flags[5888] & 0x1f, 0x0f);
    assert.equal(flags[6272 + 5] & 0x1f, 0x0f, "an autotile name flags the whole kind");
    assert.deepEqual([flags[40] & 0x1f, flags[41] & 0x1f, flags[9] & 0x1f], [0x0f, 0x0f, 0x10]);
    assert.ok(r.notes.some(n => /flags: \d+ tile\(s\) set to "block"/.test(n)));

    // the plan is walkable end to end
    p.detectChanges();
    p.save({ backup: false });
    const reach = design.reachability(new Project(root), r.mapId);
    assert.deepEqual(reach.starts.map(s => [s.x, s.y]), [[4, 13]]);
    assert.equal(reach.grid[5][6], ".", "the back room is reached through the door passage");
    assert.equal(reach.grid[12][15], ".", "the side room is reached through the doorway");
    assert.deepEqual(reach.unreachable.map(e => e.name), []);
  } finally {
    cleanup(root);
  }
});

test("blueprint: interactive events, offsets and direction animation", () => {
  const root = makeProject();
  try {
    paint(root);
    let p = new Project(root);
    const r = design.buildBlueprint(p, structuredClone(ROOMS));
    const map = p.map(r.mapId);
    const greeter = map.events.find(e => e && e.name === "greeter");
    assert.match(greeter.note, /<rmmz-bp> <offset:0,10> <npc>/);
    assert.deepEqual(checkList(greeter.pages[0].list), []);
    assert.deepEqual(greeter.pages[0].list.filter(c => c.code === 401).map(c => c.parameters[0]), ["Welcome.", "The back door is over there."]);
    assert.equal(greeter.pages[0].list[0].parameters[4], "Desk");
    const exit = map.events.find(e => e && e.name === "exit");
    assert.deepEqual([exit.pages[0].trigger, exit.pages[0].priorityType], [1, 0]);
    assert.deepEqual(exit.pages[0].list[0], { code: 201, indent: 0, parameters: [0, 1, 2, 2, 2, 0] });
    const smoke = map.events.find(e => e && e.name === "smoke").pages[0];
    assert.equal(smoke.directionFix, false);
    assert.equal(smoke.moveRoute.repeat, true);
    assert.deepEqual(smoke.moveRoute.list.map(c => c.code), [16, 15, 17, 15, 18, 15, 19, 15, 0]);
    assert.ok(r.warnings.some(w => /rmmz plugin helper RMMZ_EventOffset/.test(w)), "offsets need the helper plugin");
    p.detectChanges();
    p.save({ backup: false });

    // a rebuild replaces its own events and leaves a hand-made one alone
    p = new Project(root);
    maps.addEvent(p.map(r.mapId), { id: 0, name: "handmade", note: "", x: 8, y: 12, pages: greeter.pages });
    const again = design.buildBlueprint(p, structuredClone(ROOMS));
    assert.equal(again.mapId, r.mapId);
    assert.deepEqual(p.map(r.mapId).events.filter(Boolean).map(e => e.name).sort(), ["back_door", "exit", "greeter", "handmade", "smoke"]);
    p.detectChanges();
    p.save({ backup: false });

    // installing the helper silences the warning, and it is a valid plugin
    let cli = rmmz(root, "plugin", "helper");
    assert.match(cli.stdout, /RMMZ_EventOffset: .*\[not installed\]/);
    cli = rmmz(root, "plugin", "helper", "RMMZ_EventOffset");
    assert.equal(cli.status, 0, cli.stderr);
    assert.ok(fs.existsSync(path.join(root, "js/plugins/RMMZ_EventOffset.js")));
    assert.equal(rmmz(root, "plugin", "lint", "RMMZ_EventOffset").status, 0);
    assert.match(rmmz(root, "plugin", "check", "RMMZ_EventOffset").stdout, /ran without throwing/);
    const third = design.buildBlueprint(new Project(root), structuredClone(ROOMS));
    assert.ok(!third.warnings.some(w => /helper/.test(w)));

    assert.throws(() => design.buildBlueprint(new Project(root), { ...structuredClone(ROOMS), rooms: [{ x: 1, y: 1, w: 30, h: 5, floor: "floor_a" }] }), /does not fit/);
    assert.throws(() => design.buildBlueprint(new Project(root), { ...structuredClone(ROOMS), doors: [{ type: "back", x: 3, y: 12, floor: "void" }] }), /not a wall cell/);
    assert.throws(() => design.buildBlueprint(new Project(root), { ...structuredClone(ROOMS), doors: [{ type: "spiral", x: 3, y: 12 }] }), /unknown type/);
  } finally {
    cleanup(root);
  }
});

test("plugin check: load errors, unregistered commands and misspelt parameters", async () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    const run = async (name, src) => {
      fs.writeFileSync(path.join(root, "js/plugins", name + ".js"), src);
      return analysis.pluginCheck(p, name, parseHeader(src));
    };
    const head = `/*:\n * @target MZ\n * @plugindesc x\n * @param speed\n * @type number\n * @default 4\n * @command open\n * @command close\n */\n`;
    let r = await run("Good", head + `(() => { const n = "Good"; const p = PluginManager.parameters(n); const s = Number(p["speed"] || 4);
      PluginManager.registerCommand(n, "open", () => {}); PluginManager.registerCommand(n, "close", () => {});
      const _a = Scene_Map.prototype.start; Scene_Map.prototype.start = function() { _a.apply(this, arguments); };
      class W extends Window_Base { initialize(rect) { super.initialize(rect); } } window.W = W; Input.keyMapper[81] = "q"; })();`);
    assert.equal(r.loaded, true);
    assert.deepEqual([r.undeclaredParams, r.unreadParams, r.unregisteredCommands, r.wrongPluginName], [[], [], [], []]);
    assert.ok(r.touched.includes("Scene_Map") && r.touched.includes("Window_Base"));

    r = await run("Typos", head + `(() => { const p = PluginManager.parameters("Typos"); const s = Number(p["sped"]); PluginManager.registerCommand("Typo", "open", () => {}); })();`);
    assert.deepEqual(r.undeclaredParams, ["sped"]);
    assert.deepEqual(r.unreadParams, ["speed"]);
    assert.deepEqual(r.unregisteredCommands, ["close"]);
    assert.deepEqual(r.wrongPluginName, ["Typo:open"]);

    r = await run("Crash", head + `(() => {\n  const x = null;\n  x.boom();\n})();`);
    assert.equal(r.loaded, false);
    assert.match(r.error.message, /null/);
    assert.equal(r.error.line, 12);

    const cli = rmmz(root, "plugin", "check", "Typos");
    assert.equal(cli.status, 1);
    assert.match(cli.stdout, /reads parameter "sped"/);
  } finally {
    cleanup(root);
  }
});

test("register an unlisted map, notetag inventory, deploy check", () => {
  const root = makeProject(s => {
    s.maps[7] = structuredClone(s.maps[2]);
    s.maps[7].displayName = "Cellar";
    s.maps[1].events[1].note = "<collider: box, 60, 48> <glow>";
    s.maps[1].events[2].note = "<glow>";
    s.data.Items[1].note = "<price:300>";
    s.plugins[0].parameters["Debug Mode"] = "true";
  });
  try {
    fs.writeFileSync(path.join(root, "data/Map001.json.bak"), "{}");
    fs.writeFileSync(path.join(root, "data/Items.backup_2026.json"), "[]");
    fs.writeFileSync(path.join(root, "js/plugins.backup_1.js"), "");
    fs.mkdirSync(path.join(root, "save"));
    fs.writeFileSync(path.join(root, "img/faces/Unused.png"), "x");

    const inv = analysis.noteInventory(new Project(root));
    assert.deepEqual(inv.tags.map(t => `${t.key}:${t.count}`).sort(), ["collider:1", "glow:2", "price:1"]);
    assert.equal(inv.tags[0].key, "glow", "most used first");
    assert.match(rmmz(root, "notes", "glow").stdout, /2 use\(s\) of <glow>/);

    let cli = rmmz(root, "deploy-check");
    assert.equal(cli.status, 1);
    assert.match(cli.stdout, /2 leftover file\(s\) in data\//);
    assert.match(cli.stdout, /leftover files in js\//);
    assert.match(cli.stdout, /map files missing from the map list[\s\S]*Map007/);
    assert.match(cli.stdout, /TestPlugin: "Debug Mode" = true/);
    assert.match(cli.stdout, /save\/ exists/);
    assert.match(cli.stdout, /img\/faces: 1/);

    cli = rmmz(root, "map", "register", "7", "--parent", "1");
    assert.equal(cli.status, 0, cli.stderr);
    const info = new Project(root).mapInfos()[7];
    assert.deepEqual([info.id, info.name, info.parentId, info.order], [7, "Cellar", 1, 3]);
    assert.doesNotMatch(rmmz(root, "validate").stdout, /map-orphan/);
    assert.notEqual(rmmz(root, "map", "register", "7").status, 0);
    assert.notEqual(rmmz(root, "map", "register", "9").status, 0);
  } finally {
    cleanup(root);
  }
});

test("tiles already used by the project, and floors side by side", () => {
  const root = makeProject();
  try {
    paint(root);
    const p = new Project(root);
    maps.setTile(p.map(1), 2, 2, 2, 34);
    maps.setTile(p.map(2), 1, 1, 2, 34);
    maps.setTile(p.map(2), 1, 2, 3, 35);
    const used = usedTiles(p, 1);
    assert.equal(used[0].id, 2816, "autotiles are counted per kind");
    assert.equal(used[0].count, 8 * 6 + 4 * 5);
    const t34 = used.find(u => u.id === 34);
    assert.deepEqual([t34.count, t34.layers, t34.maps], [2, [3], [1, 2]]);
    const floors = previewFloors(p, 1, [2816, 2864, 2912]);
    assert.deepEqual([floors.image.width, floors.image.height], [9 * 48 * 2, 4 * 48 * 2]);
    const out = path.join(root, "floors.png");
    assert.equal(rmmz(root, "tileset", "preview", "1", "--floors", "2816,2864", "--out", out).status, 0);
    assert.deepEqual(pngSize(out), { width: 6 * 96, height: 4 * 96 });
    assert.notEqual(rmmz(root, "tileset", "preview", "1", "--floors", "34", "--out", out).status, 0);
  } finally {
    cleanup(root);
  }
});

test("blueprint: transfers undo the mood, and a walkable item on blocked furniture is reported", () => {
  const root = makeProject();
  try {
    paint(root);
    const p = new Project(root);
    const bp = structuredClone(ROOMS);
    bp.mood = { tint: [-68, -68, 0, 68], weather: "rain", power: 3 };
    bp.objects.push({ tile: 12, x: 2, y: 11, layer: "top" });
    const r = design.buildBlueprint(p, bp);
    const exit = p.map(r.mapId).events.find(e => e && e.name === "exit");
    assert.deepEqual(exit.pages[0].list.map(c => c.code), [223, 236, 201, 0]);
    assert.deepEqual(exit.pages[0].list[0].parameters[0], [0, 0, 0, 0]);
    assert.ok(r.warnings.some(w => /walkable although the furniture or wall under them is blocked.*12 at \(2,11\)/.test(w)), r.warnings.join("\n"));
    const keep = structuredClone(bp);
    keep.events[1].resetMood = false;
    const again = design.buildBlueprint(p, keep);
    assert.deepEqual(p.map(again.mapId).events.find(e => e && e.name === "exit").pages[0].list.map(c => c.code), [201, 0]);
  } finally {
    cleanup(root);
  }
});

test("blueprint: \"on\" stands an object on the furniture in its cell", () => {
  const root = makeProject();
  try {
    paint(root);
    const p = new Project(root);
    const bp = structuredClone(ROOMS);
    bp.tiles.table.surface = 20;
    bp.decor = [
      { name: "mug", x: 2, y: 11, tile: "lamp", on: true },
      { name: "mug2", x: 3, y: 11, tile: "lamp", on: true, offset: [3, 1] },
      { name: "nowhere", x: 6, y: 12, tile: "lamp", on: true },
    ];
    const r = design.buildBlueprint(p, bp);
    const ev = n => p.map(r.mapId).events.find(e => e && e.name === n);
    // the test art fills every tile: the base of the mug is the bottom of its cell (48), the table top is at 20
    assert.match(ev("mug").note, /<offset:0,-28>/);
    assert.match(ev("mug2").note, /<offset:3,-27>/);
    assert.equal(ev("mug").pages[0].through, true);
    assert.doesNotMatch(ev("nowhere").note, /offset/);
    assert.ok(r.warnings.some(w => /"nowhere": "on" needs a piece of furniture/.test(w)));
    assert.ok(r.notes.some(n => /2 object\(s\) placed with "on"/.test(n)));
    // it is decoration on a blocked table: the cell stays blocked
    p.detectChanges();
    p.save({ backup: false });
    assert.equal(design.reachability(new Project(root), r.mapId).grid[11][2], "#");
  } finally {
    cleanup(root);
  }
});

test("world build: several blueprints with their doors linked in pairs", () => {
  const root = makeProject();
  try {
    paint(root);
    const shop = structuredClone(ROOMS);
    shop.new.name = "Shop";
    shop.events = [{ name: "exit", x: 4, y: 14, trigger: "playerTouch" }, { name: "hatch", x: 14, y: 12, sheet: "Hero" }];
    const yard = {
      new: { name: "Yard", tileset: 1 }, size: [12, 10], ceiling: 5888, tiles: ROOMS.tiles, flags: { block: ["ceiling_kind", "wall_a"] },
      rooms: [{ x: 1, y: 1, w: 10, h: 8, wall: "wall_a", floor: "floor_a" }],
      events: [{ name: "shop_door", x: 5, y: 2, sheet: "Hero", text: "Open." }, { name: "loose", x: 8, y: 6 }],
    };
    fs.writeFileSync(path.join(root, "yard.json"), JSON.stringify(yard));
    const plan = { maps: { shop, yard: "yard.json", old: 2 }, links: [["yard.shop_door", "shop.exit"], ["shop.hatch", "old@1,1,up"]] };
    fs.writeFileSync(path.join(root, "plan.json"), JSON.stringify(plan));
    const cli = rmmz(root, "world", "build", path.join(root, "plan.json"), "--render", path.join(root, "pics"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /yard\.shop_door <-> shop\.exit/);
    assert.match(cli.stdout, /shop\.hatch -> old@1,1,up/);
    assert.match(cli.stdout, /one-way/);
    assert.match(cli.stdout, /yard\.loose is not in "links" and does nothing/);
    assert.ok(fs.existsSync(path.join(root, "pics", "yard.png")) && fs.existsSync(path.join(root, "pics", "shop.png")));

    const p = new Project(root);
    const id = n => p.mapInfos().find(i => i && i.name === n).id;
    const ev = (m, n) => p.map(id(m)).events.find(e => e && e.name === n);
    const t = list => list.find(c => c.code === 201).parameters;
    // the yard door is on the wall face: people come out below it, facing down
    assert.deepEqual(t(ev("Shop", "exit").pages[0].list), [0, id("Yard"), 5, 3, 2, 0]);
    // the shop exit is on the bottom edge: people come in above it, facing up
    assert.deepEqual(t(ev("Yard", "shop_door").pages[0].list), [0, id("Shop"), 4, 13, 8, 0]);
    assert.deepEqual(ev("Yard", "shop_door").pages[0].list.map(c => c.code), [101, 401, 201, 0]);
    assert.deepEqual(t(ev("Shop", "hatch").pages[0].list), [0, 2, 1, 1, 8, 0]);
    // building again changes nothing and creates no extra maps
    const before = fs.readFileSync(path.join(root, "data", `Map${String(id("Shop")).padStart(3, "0")}.json`), "utf8");
    const count = p.mapIds().length;
    assert.equal(rmmz(root, "world", "build", path.join(root, "plan.json")).status, 0);
    assert.equal(new Project(root).mapIds().length, count);
    assert.equal(fs.readFileSync(path.join(root, "data", `Map${String(id("Shop")).padStart(3, "0")}.json`), "utf8"), before);

    fs.writeFileSync(path.join(root, "bad.json"), JSON.stringify({ maps: { shop }, links: [["shop.nope", "shop.exit"]] }));
    const bad = rmmz(root, "world", "build", path.join(root, "bad.json"));
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr + bad.stdout, /has no entry named "nope"/);
  } finally {
    cleanup(root);
  }
});

test("balance report and the move helpers inside run scripts", async () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    assert.match((await analysis.balanceReport(p, {})).problems.join(" "), /no parameter curve/);
    p.data("Classes")[1].params = [400, 50, 30, 20, 20, 20, 30, 30].map(v => [0, v, v + 10, v + 20]);
    p.data("Skills")[1].damage = { critical: false, elementId: -1, formula: "a.atk * 4 - b.def * 2", type: 1, variance: 20 };
    p.data("Enemies")[1].params = [200, 0, 25, 10, 10, 10, 10, 10];
    const r = await analysis.balanceReport(p, {});
    assert.equal(r.party[0].mhp, 400);
    const slime = r.troops.find(t => t.troopId === 1);
    assert.deepEqual([slime.enemyHp, slime.partyPerRound, slime.enemyPerRound, slime.roundsToWin, slime.verdict], [200, 120, 50, 1.7, "easy"]);
    p.markDirty("Classes"); p.markDirty("Skills"); p.markDirty("Enemies"); p.save({ backup: false });
    const cls = p.data("Classes")[1];
    assert.equal(analysis.expForLevel(cls, 1), 0);
    assert.ok(analysis.expForLevel(cls, 3) > analysis.expForLevel(cls, 2));
    const cli = rmmz(root, "balance");
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /^Party: /);

    const script = path.join(root, "s.mjs");
    fs.writeFileSync(script, `export default async ({ addEvent, move, list, log }) => {
      const id = addEvent(1, { name: "walker", x: 3, y: 3, pages: [{}, { conditions: { selfSwitch: "A" }, list: [] },
        { list: b => b.moveRoute("this", [move.awayFromPlayer(), ...move.times(2, move.up())]).text("a").text("b") }] });
      const l = list({ mapId: 1, eventId: id, page: 3 });
      move(l, l.findIndex(c => c.code === 101), l.findIndex(c => c.code === 101) + 1, l.length - 1);
      log(id);
    };`);
    const run = rmmz(root, "run", script);
    assert.equal(run.status, 0, run.stderr + run.stdout);
    const ev = new Project(root).map(1).events.find(e => e && e.name === "walker");
    assert.deepEqual(ev.pages[1].list, [{ code: 0, indent: 0, parameters: [] }]);
    assert.deepEqual(ev.pages[2].list.filter(c => c.code === 401).map(c => c.parameters[0]), ["b", "a"]);
  } finally {
    cleanup(root);
  }
});

test("blueprint flags report what they change on other maps that share the tileset", () => {
  const root = makeProject();
  try {
    paint(root);
    const p = new Project(root);
    maps.setTile(p.map(2), 2, 2, 2, 9);
    const bp = structuredClone(ROOMS);
    bp.flags = { block: ["ceiling_kind", "wall_a", "wall_b", "table", "lamp"] };
    const r = design.buildBlueprint(p, bp);
    const all = [...r.notes, ...r.warnings].join("\n");
    assert.match(all, /flags changed how map #2 "[^"]*" walks: 1 tile\(s\) became blocked \(2,2\)/);
    assert.doesNotMatch(all, /flags changed how map #1 /);
  } finally {
    cleanup(root);
  }
});

test("blueprint events: state hooks by name, object sheets keep their row", () => {
  const root = makeProject();
  try {
    paint(root);
    writePng(path.join(root, "img/characters/!Door.png"), new Image(576, 384));
    const p = new Project(root);
    p.system.switches[3] = "clock_indoors";
    p.data("CommonEvents")[1].name = "Clock: apply";
    const bp = structuredClone(ROOMS);
    bp.events = [{ name: "exit", x: 4, y: 14, sheet: "!Door", transferTo: [1, 2, 2], switches: { clock_indoors: false }, variables: { 4: 7 }, commonEvent: "Clock: apply" }];
    const r = design.buildBlueprint(p, bp);
    const page = p.map(r.mapId).events.find(e => e && e.name === "exit").pages[0];
    assert.deepEqual(page.list.map(c => c.code), [121, 122, 117, 201, 0]);
    assert.deepEqual(page.list[0].parameters, [3, 3, 1]);
    assert.equal(page.directionFix, true);
    bp.events[0].switches = { nope: true };
    assert.throws(() => design.buildBlueprint(p, bp), /no switch named "nope"/);
  } finally {
    cleanup(root);
  }
});

test("baked light: sources, walls that stop them, the picture and the map tag", async () => {
  const root = makeProject();
  try {
    paint(root);
    const { bakeLight, lightGrid } = await import("../skills/rpgmaker-mz/scripts/lib/light.mjs");
    const bp = structuredClone(ROOMS);
    bp.light = { ambient: "dark", lights: [{ x: 5, y: 12, radius: 6, color: "warm", source: false }] };
    bp.decor.push({ name: "lamp", x: 14, y: 12, tile: "lamp", light: { color: [0, 0, 255], radius: 3 } });
    fs.writeFileSync(path.join(root, "lit.json"), JSON.stringify(bp));
    const cli = rmmz(root, "map", "build", path.join(root, "lit.json"), "--render", path.join(root, "lit.png"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /light: baked into img\/parallaxes\/light_map003\.png.* 2 source\(s\)/);
    assert.match(cli.stdout, /rmmz plugin helper RMMZ_LightLayer/);
    const p = new Project(root);
    const map = p.map(3);
    assert.match(map.note, /<lightmap:light_map003>/);
    const file = path.join(root, "img/parallaxes/light_map003.png");
    assert.deepEqual(pngSize(file), { width: 20 * 24, height: 15 * 24 });

    const grid = lightGrid(map);
    const at = (x, y) => grid[y * map.width + x];
    assert.deepEqual([at(5, 12), at(5, 9), at(5, 7), at(0, 0)], [0, 1, 2, 2], "floor, wall face, ceiling, ceiling");
    const baked = bakeLight(map, { ambient: "dark", occlusion: 0, lights: [{ x: 5, y: 12, radius: 8, color: "white" }] });
    const px = (x, y) => baked.image.data[(Math.floor((y + 0.5) * baked.resolution) * baked.image.width + Math.floor((x + 0.5) * baked.resolution)) * 4];
    assert.ok(px(5, 12) > 175, "bright at the source");
    assert.ok(px(5, 9) > 60, "the wall face of the room takes light");
    assert.ok(Math.abs(px(5, 7) - 45) <= 2, "the ceiling gets no light and, on a dark map, sits under the ambient level");
    assert.ok(Math.abs(px(5, 4) - 72) <= 2, "the room behind the wall gets nothing");
    assert.ok(px(8, 12) > px(1, 12) - 200 && px(8, 12) < px(5, 12), "falls off with distance");
    assert.throws(() => bakeLight(map, { ambient: "nope" }), /ambient/);

    // building without light removes the tag; the helper is a valid plugin
    delete bp.light;
    bp.decor.pop();
    fs.writeFileSync(path.join(root, "lit.json"), JSON.stringify(bp));
    assert.equal(rmmz(root, "map", "build", path.join(root, "lit.json")).status, 0);
    assert.doesNotMatch(new Project(root).map(3).note, /lightmap/);
    assert.equal(rmmz(root, "plugin", "helper", "RMMZ_LightLayer").status, 0);
    assert.equal(rmmz(root, "plugin", "lint", "RMMZ_LightLayer").status, 0);
    assert.match(rmmz(root, "plugin", "check", "RMMZ_LightLayer").stdout, /ran without throwing/);
  } finally {
    cleanup(root);
  }
});

test("flow diagram and stages of a variable", async () => {
  const root = makeProject();
  try {
    const flow = await import("../skills/rpgmaker-mz/scripts/lib/flow.mjs");
    const { EventBuilder, cond } = await import("../skills/rpgmaker-mz/scripts/lib/builder.mjs");
    const list = new EventBuilder()
      .text("Will you help?", { name: "Mira" }).text("Please.", { name: "Mira" })
      .choices(["Yes", "No"], { 0: c => c.variable(5, "=", 10).text("Thanks."), 1: c => c.text("Oh.").exit() })
      .if(cond.variable(5, ">=", 10), t => t.battle(1, { canEscape: true, canLose: true, win: w => w.variable(5, "=", 20), lose: l => l.gameOver() }))
      .loop(l => l.wait(1).breakLoop())
      .build();
    const p = new Project(root);
    const seq = flow.parseFlow(list, p);
    assert.deepEqual(seq.map(n => n.type), ["say", "branch", "branch", "loop"]);
    assert.deepEqual(seq[0].lines, ["Will you help?", "", "Please."]);
    assert.deepEqual(seq[1].options.map(o => [o.label, o.body.map(n => n.type)]), [["Yes", ["act", "say"]], ["No", ["say", "end"]]]);
    assert.equal(seq[2].kind, "if");
    assert.deepEqual(seq[2].options[0].body[0].options.map(o => o.label), ["win", "escape", "lose"]);
    assert.deepEqual(flow.flowStats(seq), { messages: 3, choices: 1, conditions: 1, battles: 1, endings: 2, depth: 2 });
    assert.match(flow.flowOutline(seq), /CHOICE\n  \[Yes\]\n {6}- .*Variable/);
    assert.match(flow.flowMermaid(seq), /^flowchart TD\n/);
    const svg = flow.flowSvg(seq);
    assert.ok(svg.startsWith("<svg") && svg.includes("Will you help?") && svg.includes('class="label choice"'));

    p.map(1).events[1].pages[0].list = list;
    p.map(1).events[1].pages[0].conditions.variableValid = true;
    p.map(1).events[1].pages[0].conditions.variableId = 5;
    p.map(1).events[1].pages[0].conditions.variableValue = 30;
    p.markDirty("Map001");
    p.save({ backup: false });
    const out = path.join(root, "flow.html");
    const cli = rmmz(root, "flow", "1", "1", "--out", out);
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(fs.readFileSync(out, "utf8"), /<!doctype html>[\s\S]*when: Variable #5[\s\S]*<svg/);
    assert.match(rmmz(root, "flow", "1", "1", "--page", "1").stdout, /Mira: "Will you help\?/);
    const st = rmmz(root, "stages", "variable", "5");
    assert.match(st.stdout, /\n  10\n    set   = 10[\s\S]*test  if >= 10/);
    assert.match(st.stdout, /WARNING value 30 is tested but nothing sets it/);
    assert.notEqual(rmmz(root, "flow", "1", "99").status, 0);
  } finally {
    cleanup(root);
  }
});

test("moving lights: flicker on a decoration and a light the player carries", () => {
  const root = makeProject();
  try {
    paint(root);
    const bp = structuredClone(ROOMS);
    bp.light = { ambient: "dark", player: { radius: 2.5, color: "cold", switch: 2 } };
    bp.decor.push({ name: "brazier", x: 14, y: 12, tile: "lamp", light: { color: "fire", radius: 4, flicker: true } });
    fs.writeFileSync(path.join(root, "lit.json"), JSON.stringify(bp));
    const cli = rmmz(root, "map", "build", path.join(root, "lit.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    const map = new Project(root).map(3);
    assert.match(map.note, /<lightmap:light_map003> <lightmap-upper:light_map003_upper,#[0-9a-f]{6}> <lightmap-glow:light_map003_glow> <light-player:2\.5,#d6e4ff> <light-player-switch:2>/);
    assert.match(map.events.find(e => e && e.name === "brazier").note, /<light:2\.2,#ff7c26,flicker,0\.35>/);
    bp.light.player = { radius: 0 };
    fs.writeFileSync(path.join(root, "lit.json"), JSON.stringify(bp));
    assert.notEqual(rmmz(root, "map", "build", path.join(root, "lit.json")).status, 0);
  } finally {
    cleanup(root);
  }
});

test("painted maps: export layers, use pictures, back to tiles", () => {
  const root = makeProject();
  try {
    paint(root);
    fs.writeFileSync(path.join(root, "p.json"), JSON.stringify(ROOMS));
    assert.equal(rmmz(root, "map", "build", path.join(root, "p.json")).status, 0);
    const out = path.join(root, "work");
    const ex = rmmz(root, "map", "layers", "3", "--out", out);
    assert.equal(ex.status, 0, ex.stderr + ex.stdout);
    assert.deepEqual(pngSize(path.join(out, "map003_ground.png")), { width: 20 * 48, height: 15 * 48 });
    // nothing to use yet
    assert.notEqual(rmmz(root, "map", "layers", "3", "--use").status, 0);
    fs.mkdirSync(path.join(root, "img/parallaxes"), { recursive: true });
    fs.copyFileSync(path.join(out, "map003_ground.png"), path.join(root, "img/parallaxes/map003_ground.png"));
    const use = rmmz(root, "map", "layers", "3", "--use");
    assert.equal(use.status, 0, use.stderr + use.stdout);
    assert.match(use.stdout, /rmmz plugin helper RMMZ_ParallaxMap/);
    assert.match(new Project(root).map(3).note, /<map-ground:map003_ground>/);
    assert.equal(rmmz(root, "map", "render", "3", "--out", path.join(root, "r.png")).status, 0);
    // a picture of the wrong size is refused
    assert.equal(rmmz(root, "map", "render", "3", "--scale", "2", "--out", path.join(root, "img/parallaxes/wrong.png")).status, 0);
    assert.match(rmmz(root, "map", "layers", "3", "--use", "--ground", "wrong").stderr, /needs 960x720px/);
    assert.equal(rmmz(root, "map", "layers", "3", "--clear").status, 0);
    assert.doesNotMatch(new Project(root).map(3).note, /map-ground/);
    assert.equal(rmmz(root, "plugin", "helper", "RMMZ_ParallaxMap").status, 0);
    assert.equal(rmmz(root, "plugin", "lint", "RMMZ_ParallaxMap").status, 0);
  } finally {
    cleanup(root);
  }
});

test("baked light: glow picture, window light, shafts, haze, canopy shadow, wall shadow", async () => {
  const root = makeProject();
  try {
    paint(root);
    const { bakeLight } = await import("../skills/rpgmaker-mz/scripts/lib/light.mjs");
    const bp = structuredClone(ROOMS);
    bp.light = { ambient: "golden", vignette: 0.3, sun: { angle: 120 }, shafts: { angle: 110 }, haze: { strength: 0.1 }, dapple: true, lights: [{ x: 5, y: 12, radius: 3, glow: 0.8 }] };
    // light must come from something drawn: a bare spot and a bare wall are refused
    const refuse = light => rmmz(root, "map", "build", (fs.writeFileSync(path.join(root, "no.json"), JSON.stringify({ ...bp, light })), path.join(root, "no.json"))).stderr;
    assert.match(refuse(bp.light), /lights\[0\] at \(5,12\): nothing is drawn there/);
    assert.match(refuse({ windows: [{ x: 7, y: 9 }] }), /windows\[0\] at \(7,9\): no window is drawn on the wall/);
    assert.match(refuse({ windows: [{ x: 5, y: 12 }] }), /that cell is floor/);
    assert.match(refuse({ ambient: "day", shafts: { angle: 110 } }), /a shaft of light needs an opening/);
    bp.decor.push({ name: "floorlamp", x: 5, y: 12, tile: "lamp" }, { name: "pane", x: 5, y: 9, tile: "lamp", footprint: [2, 1], window: { length: 3 } });
    fs.writeFileSync(path.join(root, "lit.json"), JSON.stringify(bp));
    const cli = rmmz(root, "map", "build", path.join(root, "lit.json"), "--render", path.join(root, "lit.png"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    const map = new Project(root).map(3);
    assert.match(map.note, /<lightmap:light_map003> <lightmap-upper:light_map003_upper,#[0-9a-f]{6}> <lightmap-glow:light_map003_glow> <lightmap-shimmer> <light-vignette:0.3>/);
    assert.deepEqual(pngSize(path.join(root, "img/parallaxes/light_map003_glow.png")), { width: 20 * 24, height: 15 * 24 });

    const at = (im, r, x, y) => im.data[(Math.floor(y * r) * im.width + Math.floor(x * r)) * 4];
    // a lamp alone: a halo in the glow picture at the source, none far away
    const lamp = bakeLight(map, { ambient: "dark", lights: [{ x: 5, y: 12, radius: 4 }] });
    assert.ok(at(lamp.glow, lamp.resolution, 5.5, 12.5) > 60 && at(lamp.glow, lamp.resolution, 9.5, 12.5) < 25, "a halo at the lamp, only the colour of the dark far from it");
    assert.ok(at(lamp.glow, lamp.resolution, 5.5, 14.2) < 30, "the halo is tight: little two tiles away");
    // "lift" puts the halo on the lamp's head, above the ground it lights; no visible source, no halo
    const tall = bakeLight(map, { ambient: "dark", lights: [{ x: 5, y: 13, radius: 4, lift: 2 }] });
    assert.ok(at(tall.glow, tall.resolution, 5.5, 11.5) > 60 && at(tall.glow, tall.resolution, 5.5, 13.5) < at(tall.glow, tall.resolution, 5.5, 11.5), "the halo is on the lamp's head, not at its foot");
    const noHalo = spec => { const g = bakeLight(map, spec).glow; return !g || at(g, lamp.resolution, 5.5, 12.5) < at(lamp.glow, lamp.resolution, 5.5, 12.5) * 0.85; };
    assert.ok(noHalo({ ambient: "dark", lights: [{ x: 5, y: 12, source: false }] }), "no visible source, no halo");
    assert.ok(noHalo({ ambient: "dark", lights: [{ x: 5, y: 12, glow: 0 }] }), "glow 0, no halo");
    // light takes the place of the ambient: a lit spot is under daylight and coloured, not white
    const pool = bakeLight(map, { ambient: "night", occlusion: 0, lights: [{ x: 5, y: 12, radius: 4, color: "sodium" }] }).image;
    const o = (Math.floor(12.5 * lamp.resolution) * pool.width + Math.floor(5.5 * lamp.resolution)) * 4;
    const o1 = o + lamp.resolution * 4; // a tile to the right of the lamp
    assert.ok(pool.data[o1] > 160 && pool.data[o1] < 230 && pool.data[o1 + 2] < pool.data[o1] - 25, "a sodium pool is warm and below white");
    // wall shadow: the floor right under a wall is darker than the middle of the room
    const plain = bakeLight(map, { ambient: "interior" });
    assert.ok(at(plain.image, plain.resolution, 5.5, 10.1) < at(plain.image, plain.resolution, 5.5, 12.6));
    assert.equal(at(bakeLight(map, { ambient: "interior", occlusion: 0 }).image, plain.resolution, 5.5, 10.1), 176);
    // window light lands on the floor under the window, not behind the wall
    const win = bakeLight(map, { ambient: "dark", occlusion: 0, windows: [{ x: 5, y: 9, width: 2, length: 3, skew: 0 }] });
    assert.ok(at(win.image, win.resolution, 5.75, 11.2) > 100, "lit patch below the window");
    assert.ok(at(win.image, win.resolution, 5.75, 8.5) < 80, "nothing above the window");
    // shafts and haze only add to the glow picture; a canopy darkens patches of open ground
    // shafts are a few short beams that land at a spot, not bands across the map
    const sh = bakeLight(map, { ambient: "day", occlusion: 0, shafts: { at: [[5, 12]], angle: 90, intensity: 0.5 } });
    assert.ok(sh.shafts >= 2 && sh.shafts <= 3);
    assert.ok(at(sh.glow, sh.resolution, 5.5, 12.4) > 20, "light where the beam lands");
    assert.equal(at(sh.glow, sh.resolution, 14.5, 12.5), 0, "nothing in the next room");
    assert.throws(() => bakeLight(map, { ambient: "day", shafts: true }), /needs an opening/);
    // the sun gives direction with shadows: the floor below a wall is shaded, the middle of the room is not
    const sun = bakeLight(map, { ambient: "day", occlusion: 0, sun: { angle: 90, length: 1.5, strength: 0.4 } });
    assert.ok(at(sun.image, sun.resolution, 5.5, 10.3) < 200, "shadow under the wall");
    assert.ok(at(sun.image, sun.resolution, 5.5, 12.8) >= 230, "open floor stays lit (it varies a little from place to place)");
    const dp = bakeLight(map, { ambient: "day", occlusion: 0, dapple: { strength: 0.5 } });
    let dark = 0, light = 0;
    for (let i = 0; i < dp.image.data.length; i += 4) { if (dp.image.data[i] < 200) dark++; else light++; }
    assert.ok(dark > 100 && light > dark, "some shade, mostly light");
    assert.match(rmmz(root, "map", "build", (fs.writeFileSync(path.join(root, "bad.json"), JSON.stringify({ ...bp, light: { ambiant: "day" } })), path.join(root, "bad.json"))).stderr, /unknown key "ambiant"/);
  } finally {
    cleanup(root);
  }
});

test("light: zones, windows in any wall, shadows of objects, emitters on walls, the route review", async () => {
  const root = makeProject();
  try {
    paint(root);
    const { bakeLight } = await import("../skills/rpgmaker-mz/scripts/lib/light.mjs");
    const bp = structuredClone(ROOMS);
    bp.entry = [4, 13];
    // a lamp declared on a wall object lights the floor in front of the wall
    bp.objects[1].light = { color: "warm", radius: 3 };
    bp.rooms[1].ambient = "cellar";
    bp.light = { ambient: "interior_night" };
    fs.writeFileSync(path.join(root, "z.json"), JSON.stringify(bp));
    let cli = rmmz(root, "map", "build", path.join(root, "z.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /1 source\(s\).*1 zone\(s\)/);
    assert.match(cli.stdout, /tone \(dark map\): levels \d+\/\d+\/\d+%/);
    const map = new Project(root).map(3);
    const at = (im, r, x, y, c = 0) => im.data[(Math.floor(y * r) * im.width + Math.floor(x * r)) * 4 + c];

    // a zone has its own ambient
    const z = bakeLight(map, { ambient: "interior", occlusion: 0, zones: [{ x: 11, y: 8, w: 8, h: 6, ambient: "cellar" }] });
    assert.equal(at(z.image, z.resolution, 5.5, 12.5), 176);
    assert.ok(Math.abs(at(z.image, z.resolution, 14.5, 11.5) - 104) <= 3, "the zone's own ambient in its middle");
    // daylight through the door in the bottom wall falls up into the room
    const door = bakeLight(map, { ambient: "dark", occlusion: 0, bounce: 0, windows: [{ x: 4, y: 14, width: 2, dir: "up", length: 3, skew: 0, source: false }] });
    assert.ok(at(door.image, door.resolution, 4.5, 12.5) > 105, "lit in front of the door");
    assert.ok(Math.abs(at(door.image, door.resolution, 4.5, 10.2) - 72) <= 2, "not beyond its length");
    assert.throws(() => bakeLight(map, { windows: [{ x: 5, y: 9, dir: "sideways" }] }), /down, up, left, right/);
    // a solid object throws a shorter shadow than a wall, and only on the ground
    const sun = bakeLight(map, { ambient: "day", occlusion: 0, sun: { angle: 90, length: 2, strength: 0.4 } }, { solid: (x, y) => x === 15 && y === 11 });
    assert.ok(at(sun.image, sun.resolution, 15.5, 12.3) < 235 && at(sun.image, sun.resolution, 15.5, 14.6) === 255);
    assert.ok(sun.sunCast > 0);
    // strong light is brighter than the map's own colours: the rest goes to the added picture
    const strong = bakeLight(map, { ambient: "night", lights: [{ x: 5, y: 12, radius: 4, intensity: 1.8, glow: 0 }] });
    assert.ok(strong.glow && at(strong.glow, strong.resolution, 6.5, 12.5) > 20, "intensity above 1 shows");

    // the review follows the way from the entry to a way out, and "dark" marks what is meant
    bp.events.push({ name: "far_door", x: 14, y: 12, trigger: "playerTouch", transferTo: [1, 2, 2, "down"] });
    bp.decor.push(...[[2, 10], [3, 10], [2, 11], [3, 11]].map(([x, y], i) => ({ name: "candle" + i, x, y, tile: "lamp", through: true, light: { color: "candle", radius: 1.2 } })));
    bp.light = { ambient: "interior_night", exposure: false }; // the plan's own levels, not ones set from the picture
    delete bp.rooms[1].ambient;
    fs.writeFileSync(path.join(root, "z.json"), JSON.stringify(bp));
    cli = rmmz(root, "map", "build", path.join(root, "z.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /on the way from the entry to "far_door" there are \d+ tiles in a row with no light/);
    assert.match(cli.stdout, /way\(s\) out with no light on them: .*"far_door"/);
    bp.light.dark = [[0, 0, 20, 15]];
    fs.writeFileSync(path.join(root, "z.json"), JSON.stringify(bp));
    cli = rmmz(root, "map", "build", path.join(root, "z.json"));
    assert.doesNotMatch(cli.stdout, /no light on the|with no light/);
  } finally {
    cleanup(root);
  }
});

test("light: strips, lights that move, rows by repeat, shadows of objects, one kind of lamp", async () => {
  const root = makeProject();
  try {
    paint(root);
    const { bakeLight } = await import("../skills/rpgmaker-mz/scripts/lib/light.mjs");
    const bp = structuredClone(ROOMS);
    const at = (im, r, x, y, c = 0) => im.data[(Math.floor(y * r) * im.width + Math.floor(x * r)) * 4 + c];

    // a row laid out by "repeat": even steps, both ends, names numbered
    bp.decor.push({ name: "tube", x: 2, y: 12, tile: "lamp", through: true, repeat: { to: [8, 12], every: 3 }, light: { color: "cold", radius: 1.5, strip: 2 } });
    bp.decor.push({ name: "beacon", x: 14, y: 12, tile: "lamp", through: true, light: { color: "red", radius: 3, blink: true } });
    bp.decor.push({ name: "core", x: 16, y: 11, tile: "lamp", through: true, light: { color: "cyan", radius: 3, pulse: { strength: 0.6 } } });
    bp.light = { ambient: "interior_night" };
    fs.writeFileSync(path.join(root, "s.json"), JSON.stringify(bp));
    let cli = rmmz(root, "map", "build", path.join(root, "s.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    const map = new Project(root).map(3);
    const names = map.events.filter(Boolean).map(e => e.name);
    for (const n of ["tube", "tube_2", "tube_3"]) assert.ok(names.includes(n), n);
    assert.deepEqual(map.events.filter(e => e && /^tube/.test(e.name)).map(e => e.x), [2, 5, 8]);
    assert.match(map.events.find(e => e && e.name === "beacon").note, /<light:3\.9,#ff4c42,blink,0\.9>/);
    assert.match(map.events.find(e => e && e.name === "core").note, /<light:3,#46e2f0,pulse,0\.6>/);
    assert.match(rmmz(root, "map", "build", (fs.writeFileSync(path.join(root, "r.json"), JSON.stringify({ ...bp, decor: [{ name: "x", x: 2, y: 12, tile: "lamp", repeat: { to: [8, 12] } }] })), path.join(root, "r.json"))).stderr, /repeat: needs "every"/);
    // a moving light on an object tile: an event with no picture carries the live part
    fs.writeFileSync(path.join(root, "r.json"), JSON.stringify({ ...bp, new: { name: "Carrier", tileset: 1 }, decor: [], objects: [{ tile: "lamp", x: 3, y: 8, light: { color: "alarm", blink: true } }] }));
    const car = rmmz(root, "map", "build", path.join(root, "r.json"));
    assert.equal(car.status, 0, car.stderr + car.stdout);
    {
      const p2 = new Project(root);
      const carrier = p2.map(p2.mapInfos().find(i => i && i.name === "Carrier").id).events.find(e => e && e.name === "lamp_light_3_8");
      assert.ok(carrier && carrier.pages[0].image.characterName === "" && !carrier.pages[0].image.tileId, "an event with no picture");
      assert.match(carrier.note, /#ff463a,blink/);
    }

    // a strip lights a band: as bright at its end as at its middle, where a point light has faded
    const strip = bakeLight(map, { ambient: "dark", occlusion: 0, bounce: 0, lights: [{ x: 5, y: 12, radius: 1.5, strip: 4, glow: 0.5 }] });
    const point = bakeLight(map, { ambient: "dark", occlusion: 0, bounce: 0, lights: [{ x: 5, y: 12, radius: 1.5, glow: 0.5 }] });
    assert.ok(at(strip.image, strip.resolution, 7.2, 12.5) > at(point.image, point.resolution, 7.2, 12.5) + 60, "lit along its length");
    assert.ok(Math.abs(at(strip.image, strip.resolution, 7.2, 12.5) - at(strip.image, strip.resolution, 5.5, 12.5)) < 25, "even along the strip");
    assert.ok(at(strip.glow, strip.resolution, 7.2, 12.5) > 40 && at(strip.glow, strip.resolution, 5.5, 13.4) < 15, "its halo is a thin line");
    assert.throws(() => bakeLight(map, { lights: [{ x: 5, y: 12, strip: [0, 0] }] }), /strip: a length in tiles/);

    // a tree: one shadow from its foot the way the light travels, longer with its crown
    const tall = (x, y) => (x === 5 && y === 12) || (x === 15 && y === 12);
    const crown = (x, y) => tall(x, y) || (x === 15 && (y === 11 || y === 10));
    const sun = bakeLight(map, { ambient: "day", occlusion: 0, sun: { angle: 90, length: 1.5, strength: 0.4, variation: 0 } }, { solid: tall, canopy: crown });
    assert.ok(at(sun.image, sun.resolution, 5.5, 13.2) < 235, "shadow below the object");
    assert.ok(at(sun.image, sun.resolution, 7.5, 12.5) >= 230, "none beside it");
    assert.ok(at(sun.image, sun.resolution, 15.5, 13.8) < at(sun.image, sun.resolution, 5.5, 13.8), "the taller one reaches further");

    // added light has a ceiling: a shaft pushed far past its range does not wipe the floor out
    const hot = bakeLight(map, { ambient: "cave", shafts: { at: [[5, 12]], intensity: 3 }, lights: [{ x: 5, y: 12, radius: 3, intensity: 3 }] });
    let peak = 0;
    for (let i = 0; i < hot.glow.data.length; i += 4) peak = Math.max(peak, hot.glow.data[i]);
    assert.ok(peak <= 170, "the added picture stays under its ceiling: " + peak);

    // nine lights on the same thing: the build says so
    bp.decor = bp.decor.filter(d => !/^(tube|beacon|core)/.test(d.name));
    bp.decor.push({ name: "post", x: 2, y: 10, tile: "lamp", through: true, repeat: { to: [8, 10], count: 4 }, light: { color: "warm", radius: 1.5 } });
    bp.decor.push({ name: "post_b", x: 2, y: 13, tile: "lamp", through: true, repeat: { to: [8, 13], count: 5 }, light: { color: "warm", radius: 1.5 } });
    fs.writeFileSync(path.join(root, "s.json"), JSON.stringify(bp));
    cli = rmmz(root, "map", "build", path.join(root, "s.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /9 of the 9 lights are the same thing/);
  } finally {
    cleanup(root);
  }
});

test("states: the same place in another condition, built from one plan", () => {
  const root = makeProject();
  try {
    paint(root);
    const bp = structuredClone(ROOMS);
    bp.entry = [4, 13];
    bp.decor.push({ name: "tube", x: 3, y: 11, tile: "lamp", through: true, light: { color: "panel", radius: 3 } });
    bp.light = { ambient: "lab" };
    bp.states = {
      alert: {
        new: { name: "Clinic alert" },
        light: { ambient: "red_alert", player: { radius: 2, strength: 0.6 } },
        rooms: { side: { ambient: "blackout" } },
        decor: { tube: { light: { color: "alarm", blink: true } }, smoke: null },
        objects: [{ tile: "lamp", x: 6, y: 8 }],
      },
    };
    fs.writeFileSync(path.join(root, "st.json"), JSON.stringify(bp));
    let cli = rmmz(root, "map", "build", path.join(root, "st.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    let p = new Project(root);
    assert.doesNotMatch(p.map(3).events.find(e => e && e.name === "tube").note, /blink/);
    cli = rmmz(root, "map", "build", path.join(root, "st.json"), "--state", "alert");
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    p = new Project(root);
    const id = p.mapInfos().find(i => i && i.name === "Clinic alert").id;
    assert.notEqual(id, 3, "the state is its own map");
    const m = p.map(id);
    assert.match(m.events.find(e => e && e.name === "tube").note, /#ff463a,blink/);
    assert.ok(!m.events.some(e => e && e.name === "smoke"), "null removes an entry");
    assert.match(m.note, /<light-player:2,#[0-9a-f]{6},0\.6>/);
    assert.match(cli.stdout, /light by room: side \d+% ambient/);
    assert.match(rmmz(root, "map", "build", path.join(root, "st.json"), "--state", "nope").stderr, /no state "nope". States: alert/);
    bp.states.alert.decor.ghost = { light: null };
    fs.writeFileSync(path.join(root, "st.json"), JSON.stringify(bp));
    assert.match(rmmz(root, "map", "build", path.join(root, "st.json"), "--state", "alert").stderr, /nothing in the plan is called "ghost"/);
  } finally {
    cleanup(root);
  }
});

test("light: what moves stops at walls, daylight through doors, a line with gaps", () => {
  const root = makeProject();
  try {
    paint(root);
    const bp = structuredClone(ROOMS);
    bp.entry = [4, 13];
    // a flame near the wall between the two rooms: its live part is its own pool, cut by that wall
    bp.decor.push({ name: "brazier", x: 8, y: 12, tile: "lamp", through: true, light: { color: "fire", radius: 4, flicker: true } });
    bp.light = { ambient: "interior_night" };
    fs.writeFileSync(path.join(root, "lv.json"), JSON.stringify(bp));
    let cli = rmmz(root, "map", "build", path.join(root, "lv.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    let map = new Project(root).map(3);
    const note = map.events.find(e => e && e.name === "brazier").note;
    const m = /<light-live:(light_map003_live1),([\d.]+),([\d.]+),([\d.]+),([\d.]+)>/.exec(note);
    assert.ok(m, note);
    const size = pngSize(path.join(root, "img/parallaxes", m[1] + ".png"));
    assert.ok(size.width > 48 && size.height > 48);
    assert.ok(Number(m[2]) + Number(m[4]) <= 20.01 && Number(m[2]) >= 3.9, "placed on the map where the light is");
    // building again without the flame takes the tag away
    bp.decor = bp.decor.filter(d => d.name !== "brazier");
    // daylight through the door of the plan
    bp.light = { ambient: "interior", doorLight: true };
    fs.writeFileSync(path.join(root, "lv.json"), JSON.stringify(bp));
    cli = rmmz(root, "map", "build", path.join(root, "lv.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    assert.match(cli.stdout, /1 source\(s\)/);
    map = new Project(root).map(3);
    assert.ok(!map.events.some(e => e && /light-live/.test(e.note)));
    // a strip laid with holes in it
    bp.light = { ambient: "interior" };
    bp.objects.push(...[2, 3, 4, 6, 7, 8].map(x => ({ tile: "lamp", x, y: 12, layer: "overlay" })));
    fs.writeFileSync(path.join(root, "lv.json"), JSON.stringify(bp));
    cli = rmmz(root, "map", "build", path.join(root, "lv.json"));
    assert.doesNotMatch(cli.stdout, /stops and starts/, "one gap alone is not a pattern");
    bp.objects = bp.objects.filter(o => !(o.y === 12 && o.x === 7));
    bp.objects.push({ tile: "lamp", x: 9, y: 12, layer: "overlay" });
    fs.writeFileSync(path.join(root, "lv.json"), JSON.stringify(bp));
    cli = rmmz(root, "map", "build", path.join(root, "lv.json"));
    assert.match(cli.stdout + cli.stderr, /stops and starts for no visible reason: "lamp" along row 12: 2 gaps/);
  } finally {
    cleanup(root);
  }
});

test("light: the shape of a pool, sky light, reflections, solid ground", async () => {
  const root = makeProject();
  try {
    paint(root);
    const { bakeLight, lightGrid } = await import("../skills/rpgmaker-mz/scripts/lib/light.mjs");
    const bp = structuredClone(ROOMS);
    fs.writeFileSync(path.join(root, "p.json"), JSON.stringify(bp));
    const cli = rmmz(root, "map", "build", path.join(root, "p.json"));
    assert.equal(cli.status, 0, cli.stderr + cli.stdout);
    const map = new Project(root).map(3);
    const at = (im, r, x, y, c = 0) => im.data[(Math.floor(y * r) * im.width + Math.floor(x * r)) * 4 + c];
    // a pool on the floor is wider than it is deep; "squash": 1 makes it a circle again
    const one = { x: 5, y: 11, radius: 2.4, color: "white", rough: 0 };
    const flat = bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [one] });
    const round = bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [{ ...one, squash: 1 }] });
    assert.ok(at(flat.image, flat.resolution, 7.2, 11.5) > at(flat.image, flat.resolution, 5.5, 13.2) + 8, "further to the side than down");
    assert.ok(Math.abs(at(round.image, round.resolution, 7.2, 11.5) - at(round.image, round.resolution, 5.5, 13.2)) < 8, "a circle when asked");
    // sky light adds to a bright room; a lamp of the same strength barely does
    const sky = bakeLight(map, { ambient: "interior_day", occlusion: 0, lights: [{ ...one, sky: true, source: false }] });
    const lamp = bakeLight(map, { ambient: "interior_day", occlusion: 0, lights: [{ ...one, source: false }] });
    assert.ok(sky.glow && at(sky.glow, sky.resolution, 5.5, 11.5) > (lamp.glow ? at(lamp.glow, lamp.resolution, 5.5, 11.5) : 0) + 20, "sky light is added");
    // a reflection runs down the floor from under the light, and only when asked for
    const wet = bakeLight(map, { ambient: "interior_night", occlusion: 0, reflect: 0.5, lights: [{ ...one, y: 10 }] });
    const dry = bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [{ ...one, y: 10 }] });
    assert.ok(at(wet.glow, wet.resolution, 5.5, 12.2) > at(dry.glow, dry.resolution, 5.5, 12.2) + 6, "a streak below the light");
    assert.ok(Math.abs(at(wet.glow, wet.resolution, 7.5, 12.2) - at(dry.glow, dry.resolution, 7.5, 12.2)) < 4, "not beside it");
    // ground marked as mass is ceiling to the light: it stops it and sits under the floor
    const mass = (x, y) => x === 7 && y >= 9 && y <= 13;
    assert.equal(lightGrid(map, null, mass)[11 * map.width + 7], 2);
    const big = { ...one, radius: 4.5 }, open = bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [big] });
    const walled = bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [big] }, { mass });
    assert.ok(at(walled.image, walled.resolution, 8.5, 11.5) < at(open.image, open.resolution, 8.5, 11.5) - 10, "no light behind the mass");
    assert.ok(at(walled.image, walled.resolution, 7.5, 11.5) < at(walled.image, walled.resolution, 8.5, 11.5), "the mass itself is darker than unlit floor");
    // kinds of fixture: a candle has less reach than a lamp of the same radius, a glow has no bright heart
    const kind = profile => bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [{ ...one, profile }] });
    const lampP = kind("lamp"), candle = kind("candle"), glowP = kind("glow");
    assert.ok(at(candle.image, candle.resolution, 6.9, 11.5) < at(lampP.image, lampP.resolution, 6.9, 11.5) - 6, "a candle falls off sooner");
    assert.ok(at(glowP.image, glowP.resolution, 5.6, 11.5) <= at(lampP.image, lampP.resolution, 5.6, 11.5), "a glow has no brighter heart than a lamp");
    assert.throws(() => kind("laser"), /profile: one of/);
    // ground that glows: every cell of the named tile is an emitter and keeps its own brightness
    const gp = structuredClone(ROOMS);
    gp.light = { ambient: "interior_night", glowing: [{ tile: "rug" }] };
    fs.writeFileSync(path.join(root, "g.json"), JSON.stringify(gp));
    const gcli = rmmz(root, "map", "build", path.join(root, "g.json"));
    assert.equal(gcli.status, 0, gcli.stderr + gcli.stdout);
    assert.match(gcli.stdout, /[1-9]\d* source\(s\)/);
    gp.light.glowing = [{ tile: "table" }, { tile: "nothing_like_it" }];
    fs.writeFileSync(path.join(root, "g.json"), JSON.stringify(gp));
    assert.match(rmmz(root, "map", "build", path.join(root, "g.json")).stderr, /tile name "nothing_like_it" is not defined/);
    // lights too small and weak to show are named; a light that is only meant to glow is not
    const wp = structuredClone(ROOMS);
    wp.light = { ambient: "interior_night" };
    wp.decor.push({ name: "shroom_a", x: 3, y: 12, tile: "lamp", through: true, light: { color: "cyan", radius: 1.4, intensity: 0.5 } });
    wp.decor.push({ name: "shroom_b", x: 6, y: 12, tile: "lamp", through: true, light: { color: "cyan", radius: 1.4, intensity: 0.5 } });
    fs.writeFileSync(path.join(root, "w.json"), JSON.stringify(wp));
    assert.match(rmmz(root, "map", "build", path.join(root, "w.json")).stdout, /2 light\(s\) are too small and weak to show/);
    for (const d of wp.decor) if (d.light && /shroom/.test(d.name)) d.light.glow = 0.8;
    fs.writeFileSync(path.join(root, "w.json"), JSON.stringify(wp));
    assert.doesNotMatch(rmmz(root, "map", "build", path.join(root, "w.json")).stdout, /too small and weak/);
    // the light knows the ground: an orange lamp on green ground is lit as green, not stained
    const n = map.width * map.height, green = new Float32Array(n * 3), grey = new Float32Array(n * 3);
    for (let t = 0; t < n; t++) { green.set([70, 150, 60], t * 3); grey.set([120, 120, 120], t * 3); }
    const warm = { ...one, color: [255, 150, 60] };
    const onGreen = bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [warm] }, { albedo: green });
    const onGrey = bakeLight(map, { ambient: "interior_night", occlusion: 0, lights: [warm] }, { albedo: grey });
    const ratio = im => at(im.image, im.resolution, 6.2, 11.5, 2) / at(im.image, im.resolution, 6.2, 11.5, 0);
    assert.ok(ratio(onGreen) > ratio(onGrey) + 0.02, "a little whiter where the ground is of another colour");
    // and less orange is added on top of it there (the added orange is what stains a lawn)
    const added = im => at(im.glow, im.resolution, 6.2, 11.5, 0) - at(im.glow, im.resolution, 6.2, 11.5, 2);
    assert.ok(added(onGreen) < added(onGrey) - 2, "less of the light's hue is added on green ground");
  } finally {
    cleanup(root);
  }
});
