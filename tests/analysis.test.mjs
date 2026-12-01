import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { makeProject, cleanup, rmmz } from "./helpers.mjs";
import { Project } from "../skills/rpgmaker-mz/scripts/lib/project.mjs";
import { EventBuilder } from "../skills/rpgmaker-mz/scripts/lib/builder.mjs";
import * as analysis from "../skills/rpgmaker-mz/scripts/lib/analysis.mjs";
import * as ops from "../skills/rpgmaker-mz/scripts/lib/ops.mjs";
import * as design from "../skills/rpgmaker-mz/scripts/lib/design.mjs";
import * as maps from "../skills/rpgmaker-mz/scripts/lib/maps.mjs";

test("save refuses to overwrite a file that changed on disk after it was read", () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    p.table("item")[1].price = 77;
    // the editor (or anyone) saves in between
    const file = path.join(root, "data/Items.json");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('"price":50', '"price":51'));
    p.detectChanges();
    assert.throws(() => p.save(), /changed on disk after this command read it/);
    assert.match(fs.readFileSync(file, "utf8"), /"price":51/, "the other writer's change is still there");
    assert.ok(!fs.existsSync(path.join(root, ".rmmz-backups")));
    assert.deepEqual(p.save({ force: true }).written, ["data/Items.json"]);

    // same guard for js/plugins.js and for a file someone else created first
    const q = new Project(root);
    q.plugins[0].status = false;
    q.markPluginsDirty();
    fs.appendFileSync(path.join(root, "js/plugins.js"), "// touched\n");
    assert.throws(() => q.save(), /js\/plugins\.js/);
    const r = new Project(root);
    const id = maps.createMap(r, { name: "New" });
    fs.writeFileSync(path.join(root, `data/Map00${id}.json`), "{}");
    assert.throws(() => r.save(), /created by someone else/);
  } finally {
    cleanup(root);
  }
});

test("world graph: reachability by transfers, one-way and broken links", () => {
  const root = makeProject(s => {
    s.data.MapInfos.push({ id: 3, expanded: false, name: "Island", order: 3, parentId: 0, scrollX: 0, scrollY: 0 });
    s.maps[3] = structuredClone(s.maps[2]);
    s.maps[2].events = [null, { id: 1, name: "Trap", note: "", x: 0, y: 0, pages: [structuredClone(s.maps[1].events[2].pages[0])] }];
    s.maps[2].events[1].pages[0].list = new EventBuilder().transfer(9, 0, 0).build();
  });
  try {
    const g = analysis.worldGraph(new Project(root));
    assert.equal(g.start, 1);
    assert.deepEqual(g.unreachable, [3]);
    assert.deepEqual(g.oneWay.map(e => [e.from, e.to]), [[1, 2]]);
    assert.deepEqual(g.broken.map(e => e.to), [9]);
    assert.equal(g.edges.find(e => e.from === 1 && e.to === 2).count, 2);
    const out = rmmz(root, "world").stdout;
    assert.match(out, /Not reachable from the start by transfers: Map #3 "Island"/);
    assert.match(out, /BROKEN: Map002 event #1 "Trap" page 1 @0 transfers to map #9/);
  } finally {
    cleanup(root);
  }
});

test("plugin conflicts: an outright replacement after another plugin's change is reported", () => {
  const root = makeProject();
  try {
    fs.writeFileSync(path.join(root, "js/rmmz_objects.js"), "function Game_Party() {}\nGame_Party.prototype.gainGold = function(n) {};\nGame_Party.prototype.maxGold = function() { return 99999999; };\nGame_Interpreter.prototype.command101 = function() {};\nGame_Interpreter.prototype.command999 = function() {};\n");
    const w = (name, body) => fs.writeFileSync(path.join(root, "js/plugins", name + ".js"), `/*:\n * @target MZ\n */\n(() => {\n${body}\n})();\n`);
    w("Alpha", "const _g = Game_Party.prototype.gainGold;\nGame_Party.prototype.gainGold = function(n) { _g.call(this, n * 2); };");
    w("Beta", "Game_Party.prototype.gainGold = function(n) { this._gold += n; };\nGame_Party.prototype.maxGold = function() { return 1; };\nGame_Party.prototype.brandNew = function() {};");
    const p = new Project(root);
    p.plugins.push({ name: "Alpha", status: true, description: "", parameters: {} }, { name: "Beta", status: true, description: "", parameters: {} });
    let r = analysis.pluginConflicts(p);
    assert.deepEqual(r.conflicts.map(c => [c.method, c.by, c.discards]), [["Game_Party.prototype.gainGold", "Beta", ["Alpha (alias)"]]]);
    assert.deepEqual(r.overwrites.map(o => o.method).sort(), ["Game_Party.prototype.gainGold", "Game_Party.prototype.maxGold"]);
    // the other order is fine: Alpha wraps whatever Beta installed
    p.plugins.reverse();
    r = analysis.pluginConflicts(p);
    assert.deepEqual(r.conflicts.filter(c => c.method.endsWith("gainGold")), []);

    const drift = analysis.engineDrift(p);
    assert.deepEqual(drift.unknownToTool, [999]);
    assert.ok(drift.missingInEngine.includes(102) && !drift.missingInEngine.includes(101) && !drift.missingInEngine.includes(401));
  } finally {
    cleanup(root);
  }
});

test("diff: events, rows, tiles and settings against a backup and against git", () => {
  const root = makeProject();
  try {
    const script = path.join(root, "edit.mjs");
    fs.writeFileSync(script, `export default ({ project, list, insert, maps, ops }) => {
      insert(list({ mapId: 1, eventId: 2, page: 1 }), 0, b => b.se("Cursor"));
      list({ mapId: 1, eventId: 1, page: 1 })[1].parameters[0] = "Hi there!";
      maps.moveEvent(project.map(1), 2, 6, 0);
      maps.paintRect(project.map(1), 5, 0, 0, 1, 1, 4);
      project.map(1).displayName = "Town Square";
      ops.setPath(ops.dbRow(project, "item", 1), "price", 80);
      ops.dbAdd(project, "item", { fields: { name: "Elixir" } });
    };`);
    let git = true;
    try {
      execFileSync("git", ["init", "-q"], { cwd: root });
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "add", "-A"], { cwd: root });
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "commit", "-q", "-m", "base"], { cwd: root });
    } catch {
      git = false;
    }
    assert.equal(rmmz(root, "run", script).status, 0);
    const check = text => {
      assert.match(text, /data\/Map001\.json/);
      assert.match(text, /changed: event #2 "Door" page 1\n\s+\+ Play SE Cursor/);
      assert.match(text, /- │ Hello \\V\[1\]!\n\s+\+ │ Hi there!/);
      assert.match(text, /event #2 "Door" moved \(5,0\) -> \(6,0\)/);
      assert.match(text, /tiles: 4 changed/);
      assert.match(text, /setting displayName: "" -> "Town Square"/);
      assert.match(text, /#1 "Entry 1" price: 50 -> 80/);
      assert.match(text, /added #3 "Elixir"/);
    };
    check(rmmz(root, "diff", "--backup", "latest").stdout);
    if (git) {
      check(rmmz(root, "diff").stdout);
      assert.match(rmmz(root, "diff", "nope").stderr, /not a commit/);
    }
    assert.equal(rmmz(root, "restore", "latest").status, 0);
    assert.match(rmmz(root, "diff", "--backup", "latest").stdout, /No differences/);
  } finally {
    cleanup(root);
  }
});

test("fix repairs only what has one right answer", () => {
  const root = makeProject(s => {
    s.data.Items[2].id = 9;
    s.maps[1].events[2].id = 5;
    s.maps[1].events[1].pages[1].list.pop();
    s.system.switches[0] = "oops";
    s.data.Enemies[1].dropItems[0].dataId = 42; // needs a decision: must be left alone
  });
  try {
    let r = rmmz(root, "fix", "--dry-run");
    assert.match(r.stdout, /4 repair\(s\) would be made/);
    assert.equal(new Project(root).table("item")[2].id, 9);
    r = rmmz(root, "fix");
    assert.equal(r.status, 0, r.stderr);
    const p = new Project(root);
    assert.equal(p.table("item")[2].id, 2);
    assert.equal(p.map(1).events[2].id, 2);
    assert.deepEqual(p.map(1).events[1].pages[1].list.at(-1), { code: 0, indent: 0, parameters: [] });
    assert.equal(p.system.switches[0], "");
    const v = rmmz(root, "validate").stdout;
    assert.match(v, /1 error\(s\)/);
    assert.match(v, /ref-missing {2}Enemy #1/);
    assert.match(rmmz(root, "fix").stdout, /Nothing to repair automatically/);
  } finally {
    cleanup(root);
  }
});

test("database text round-trips through export/import", () => {
  const root = makeProject(s => { s.data.Items[1].description = "Restores HP."; s.maps[1].displayName = "Town"; });
  try {
    const p = new Project(root);
    const entries = ops.exportDatabaseText(p).map(e => ({ ...e, original: e.text }));
    const byId = Object.fromEntries(entries.map(e => [e.id, e]));
    assert.equal(byId["db:item:1:description"].text, "Restores HP.");
    assert.equal(byId["mapname:1"].text, "Town");
    assert.equal(byId["system:gameTitle"].text, "Fixture");
    byId["db:item:1:description"].text = "Recupera HP.";
    byId["mapname:1"].text = "Vila";
    byId["system:gameTitle"].text = "Jogo";
    const r = ops.importText(p, entries);
    assert.equal(r.changed, 3);
    assert.equal(p.table("item")[1].description, "Recupera HP.");
    assert.equal(p.map(1).displayName, "Vila");
    assert.equal(p.system.gameTitle, "Jogo");
    assert.equal(ops.importText(p, entries).conflicts.length, 3, "a stale export does not overwrite newer text");
    const cli = rmmz(root, "text", "export", "--database");
    assert.match(cli.stdout, /"id": "db:item:1:description"/);
  } finally {
    cleanup(root);
  }
});

test("field feedback: id ranges, diff --since, counters, unregistered maps, System access, icons", async () => {
  const root = makeProject(s => {
    // a map file that the map list does not know about, and a door leading to it
    s.maps[7] = structuredClone(s.maps[2]);
    s.maps[1].events[2].pages[0].list = new EventBuilder().transfer(7, 1, 1).build();
  });
  try {
    // allocation respects a minimum id
    let p = new Project(root);
    assert.equal(ops.allocate(p, "variable", "quest_stage", { min: 100 }), 100);
    assert.equal(p.system.variables.length, 101);
    assert.equal(ops.allocate(p, "variable", "low"), 3);
    assert.match(rmmz(root, "switch", "new", "far_flag", "--from", "50").stdout, /Switch #50 = "far_flag"/);

    // a file that exists but is not in MapInfos is named for what it is
    const v = rmmz(root, "validate").stdout;
    assert.match(v, /map-unregistered/);
    assert.doesNotMatch(v, /Refers to Map #7, which does not exist/);
    assert.match(rmmz(root, "world").stdout, /UNREGISTERED: .* transfers to map #7/);

    // diff --since shows everything from that backup on; --backup alone means the latest
    assert.equal(rmmz(root, "db", "set", "item", "1", "price=60").status, 0);
    assert.equal(rmmz(root, "db", "set", "item", "2", "price=7").status, 0);
    const sets = rmmz(root, "restore", "--json").json();
    const oldest = sets[sets.length - 1].name;
    const since = rmmz(root, "diff", "--since", oldest).stdout;
    assert.match(since, /#1 "Entry 1" price: 50 -> 60/);
    assert.match(since, /#2 "Entry 2" price: 0 -> 7/);
    assert.match(since, /Switch|switches|far_flag/);
    const last = rmmz(root, "diff", "--backup").stdout;
    assert.match(last, /#2 "Entry 2" price: 0 -> 7/);
    assert.doesNotMatch(last, /Entry 1/);

    // System.json is readable and writable through db
    assert.equal(rmmz(root, "db", "get", "system", "gameTitle").stdout.trim(), "Fixture");
    assert.equal(rmmz(root, "db", "set", "system", "gameTitle=Renamed").status, 0);
    assert.equal(new Project(root).system.gameTitle, "Renamed");
    assert.notEqual(rmmz(root, "db", "set", "system", "gameTitel=x").status, 0);

    // an NPC behind a counter is reachable across it; an imageless solid event still blocks
    p = new Project(root);
    const map = p.map(1);
    const flags = p.table("tileset")[1].flags;
    flags[20] = 0x0f | 0x80; // a counter tile: blocked, talk across
    for (let s = 0; s < 48; s++) flags[5888 + s] = 0x0f;
    maps.paintRect(map, 0, 0, 3, 7, 3, 5888); // wall across the map at y = 3 ...
    maps.setTile(map, 3, 3, 0, 2816); // ... with a counter gap at (3,3)
    maps.setTile(map, 3, 3, 2, 20);
    map.events[1].y = 4; // NPC stands behind the counter, player side is y <= 2
    map.events[1].x = 3;
    map.events[1].pages[0].image.characterName = ""; // even without a picture
    const r = design.reachability(p, 1, { from: [2, 2] });
    assert.equal(r.events.find(e => e.id === 1).reachable, true, "talk across the counter");
    assert.equal(r.events.find(e => e.id === 1).kind, "solid");
    flags[20] = 0x0f;
    assert.equal(design.reachability(p, 1, { from: [2, 2] }).events.find(e => e.id === 1).reachable, false, "a plain blocked tile is not a counter");

    // icon sheet
    const { Image, writePng, pngSize } = await import("../skills/rpgmaker-mz/scripts/lib/png.mjs");
    const icons = new Image(16 * 32, 3 * 32);
    icons.fill(32, 0, 32, 32, [255, 0, 0, 255]);
    icons.fill(0, 32, 32, 32, [0, 255, 0, 255]);
    writePng(path.join(root, "img/system/IconSet.png"), icons);
    const out = path.join(root, "icons.png");
    const res = rmmz(root, "tileset", "icons", "--out", out, "--json");
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual([res.json().total, res.json().shown], [48, 2]);
    assert.ok(pngSize(out).width > 500);
  } finally {
    cleanup(root);
  }
});

test("reachability can run on passability reported by the game", () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    const map = p.map(1); // 8x6, statically all open
    // the "game" says column 4 is a wall except at row 3, and the NPC stands at (3,2)
    const masks = [];
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const wall = (cx, cy) => cx === 4 && cy !== 3;
        const open = (dx, dy) => maps.inBounds(map, x + dx, y + dy) && !wall(x + dx, y + dy) && !(x + dx === 3 && y + dy === 2);
        masks.push(wall(x, y) ? 0 : (open(0, 1) ? 1 : 0) | (open(-1, 0) ? 2 : 0) | (open(1, 0) ? 4 : 0) | (open(0, -1) ? 8 : 0));
      }
    }
    const events = [{ id: 1, x: 3, y: 2, erased: false, page: 0, solid: true }, { id: 2, x: 5, y: 0, erased: false, page: 0, solid: false }];
    const r = design.reachability(p, 1, { runtime: { masks, events } });
    assert.equal(r.source, "runtime");
    assert.equal(r.grid[0], "....#...");
    assert.equal(r.grid[3][4], ".");
    assert.deepEqual(r.unreachable, []);
    // close the gap: the door on the far side is cut off
    masks[3 * map.width + 3] &= ~4;
    masks[3 * map.width + 5] &= ~2;
    masks[3 * map.width + 4] = 0;
    assert.deepEqual(design.reachability(p, 1, { runtime: { masks, events } }).unreachable.map(e => e.name), ["Door"]);
    // an event the game has erased is not expected to be reachable
    events[1].erased = true;
    assert.deepEqual(design.reachability(p, 1, { runtime: { masks, events } }).unreachable, []);

    // pixel-movement games hand back the set of tiles their own flood reached
    events[1].erased = false;
    const reached = ["2,2", "2,1", "3,1", "4,1", "5,1", "5,0"];
    const px = design.reachability(p, 1, { runtime: { reached, events, step: 3 } });
    assert.equal(px.source, "runtime-pixel");
    assert.equal(px.reached, 6);
    assert.equal(px.grid[1], "##....##");
    assert.deepEqual(px.unreachable, [], "the walk-on door tile was reached, and the solid NPC at (3,2) is next to (2,2)");
    assert.deepEqual(design.reachability(p, 1, { runtime: { reached: reached.slice(0, 5), events, step: 3 } }).unreachable.map(e => e.name), ["Door"], "standing next to a walk-on event is not enough");
    assert.deepEqual(design.reachability(p, 1, { runtime: { reached: ["0,5"], events, step: 3 } }).unreachable.map(e => e.name).sort(), ["Door", "NPC"]);
  } finally {
    cleanup(root);
  }
});
