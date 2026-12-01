import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProject, cleanup, rmmz } from "./helpers.mjs";

const read = (root, rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("cli: read-only commands leave the project byte-identical", () => {
  const root = makeProject();
  try {
    const snapshot = () => ["data/Map001.json", "data/Items.json", "data/System.json", "js/plugins.js"].map(f => read(root, f)).join("\u0000");
    const before = snapshot();
    for (const args of [
      ["info"], ["validate"], ["validate", "--json", "--info"], ["map", "list"], ["map", "show", "1"], ["map", "show", "1", "--regions"],
      ["map", "tile", "1", "3,2"], ["event", "list", "1"], ["event", "show", "1", "1"], ["ce", "list"], ["ce", "show", "1"],
      ["troop", "show", "1"], ["db", "list", "item"], ["db", "get", "item", "1", "price"], ["switch", "list"], ["variable", "list", "--all"],
      ["refs", "switch", "1"], ["refs", "asset", "img/faces/Hero"], ["refs", "plugin", "TestPlugin"], ["find", "hello"], ["assets"],
      ["plugin", "list"], ["plugin", "info", "TestPlugin"], ["plugin", "params", "TestPlugin"], ["plugin", "lint"], ["text", "export"], ["restore"],
    ]) {
      const r = rmmz(root, ...args);
      assert.equal(r.status, 0, `rmmz ${args.join(" ")} failed:\n${r.stdout}\n${r.stderr}`);
      assert.equal(r.stderr, "", `rmmz ${args.join(" ")} wrote to stderr`);
    }
    assert.equal(snapshot(), before);
    assert.ok(!fs.existsSync(path.join(root, ".rmmz-backups")));
    assert.match(rmmz(root, "event", "show", "1", "1").stdout, /Show Text — Guide \(face Hero\[0\], window, bottom\)/);
    assert.match(rmmz(root, "refs", "switch", "1").stdout, /2 reference\(s\)/);
  } finally {
    cleanup(root);
  }
});

test("cli: edits go through validation, are backed up, and can be undone", () => {
  const root = makeProject();
  try {
    const mapBefore = read(root, "data/Map001.json");
    let r = rmmz(root, "event", "add", "1", "--at", "6,4", "--name", "Sign", "--text", "Welcome\\nto town", "--json");
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.json().eventId, 3);
    assert.match(read(root, "data/Map001.json"), /"name":"Sign"/);

    r = rmmz(root, "switch", "new", "quest_started", "boss_dead", "--json");
    assert.deepEqual(r.json().allocated.map(a => a.id), [3, 4]);
    assert.equal(rmmz(root, "db", "set", "item", "1", "price=120").status, 0);
    assert.notEqual(rmmz(root, "db", "set", "item", "1", "prise=1").status, 0);
    assert.equal(rmmz(root, "db", "add", "item", "name=Elixir", "price=900", "--json").json().id, 3);
    assert.equal(rmmz(root, "event", "move", "1", "3", "7,5").status, 0);
    assert.notEqual(rmmz(root, "event", "move", "1", "3", "70,5").status, 0);
    assert.equal(rmmz(root, "map", "resize", "2", "6", "6").status, 0);
    assert.equal(rmmz(root, "map", "paint", "2", "region", "0,0", "2,2", "5").status, 0);
    assert.equal(rmmz(root, "map", "new", "--name", "Cave", "--width", "10", "--height", "8", "--parent", "1", "--json").json().id, 3);
    assert.equal(rmmz(root, "validate").status, 0, rmmz(root, "validate").stdout);

    // dry-run changes nothing
    const items = read(root, "data/Items.json");
    assert.match(rmmz(root, "db", "set", "item", "1", "price=1", "--dry-run").stdout, /Would write/);
    assert.equal(read(root, "data/Items.json"), items);

    // every write created a backup set; the oldest one holds the original map
    const sets = rmmz(root, "restore", "--json").json();
    assert.ok(sets.length >= 6);
    const oldest = sets[sets.length - 1].name;
    assert.equal(rmmz(root, "restore", oldest).status, 0);
    assert.equal(read(root, "data/Map001.json"), mapBefore);
  } finally {
    cleanup(root);
  }
});

test("cli: run executes an edit script and refuses to save a broken list", () => {
  const root = makeProject();
  try {
    const good = path.join(root, "edit.mjs");
    fs.writeFileSync(good, `
      export default async ({ project, addEvent, list, insert, cond, move, ops, log }) => {
        const sw = ops.allocate(project, "switch", "chest_opened");
        const id = addEvent(1, { name: "Chest", x: 6, y: 1, pages: [
          { image: { characterName: "Hero" }, list: b => b.se("Cursor").item(1, 3).text("Found 3 potions!").selfSwitch("A", true).switch(sw, true) },
          { conditions: { selfSwitch: "A" }, list: b => b.text("Empty.") },
        ] });
        insert(list({ mapId: 1, eventId: 1, page: 1 }), 0, b => b.if(cond.switch(sw), t => t.text("I heard you found the chest.")));
        log("chest", id, "switch", sw);
        return { id, sw };
      };`);
    let r = rmmz(root, "run", good, "--json");
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(r.json().result, { id: 3, sw: 3 });
    assert.deepEqual(r.json().written.sort(), ["data/Map001.json", "data/System.json"]);
    assert.equal(rmmz(root, "validate").status, 0, rmmz(root, "validate").stdout);
    assert.match(rmmz(root, "event", "show", "1", "1").stdout, /000 {2}If Switch #3 "chest_opened" is ON/);

    const bad = path.join(root, "bad.mjs");
    fs.writeFileSync(bad, `export default ({ list }) => { list({ mapId: 1, eventId: 2, page: 1 }).splice(0, 0, { code: 401, indent: 0, parameters: ["orphan"] }); };`);
    const before = read(root, "data/Map001.json");
    r = rmmz(root, "run", bad);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Refusing to save/);
    assert.equal(read(root, "data/Map001.json"), before);
  } finally {
    cleanup(root);
  }
});

test("cli: plugin workflow — scaffold, register, configure, lint", () => {
  const root = makeProject();
  try {
    let r = rmmz(root, "plugin", "new", "DayNight", "--desc", "Day and night cycle.", "--author", "me",
      "--param", "minutesPerDay:number=24", "--param", "tintSwitch:switch=0", "--command", "setHour(hour:number=12)", "--base", "TestPlugin", "--enable");
    assert.equal(r.status, 0, r.stderr);
    assert.match(read(root, "js/plugins.js"), /\{"name":"DayNight","status":true,"description":"Day and night cycle\.","parameters":\{"minutesPerDay":"24","tintSwitch":"0"\}\}/);
    assert.equal(rmmz(root, "plugin", "lint", "DayNight").status, 0, rmmz(root, "plugin", "lint", "DayNight").stdout);
    assert.equal(rmmz(root, "plugin", "set", "DayNight", "minutesPerDay=12").status, 0);
    assert.notEqual(rmmz(root, "plugin", "set", "DayNight", "minutsPerDay=12").status, 0);
    assert.equal(rmmz(root, "plugin", "set", "TestPlugin", 'doors=[{"id":1,"label":"North"}]').status, 0);
    assert.deepEqual(rmmz(root, "plugin", "params", "TestPlugin", "--json").json().doors, [{ id: 1, label: "North" }]);
    // moving it before its @base is reported by validate
    assert.equal(rmmz(root, "plugin", "move", "DayNight", "--first").status, 0);
    r = rmmz(root, "validate");
    assert.equal(r.status, 1);
    assert.match(r.stdout, /plugin-base-order/);
    assert.equal(rmmz(root, "plugin", "move", "DayNight", "--after", "TestPlugin").status, 0);
    assert.equal(rmmz(root, "plugin", "disable", "TestPlugin").status, 0);
    assert.match(rmmz(root, "validate").stdout, /plugin-base-disabled/);
  } finally {
    cleanup(root);
  }
});

test("cli: text export -> edit -> import", () => {
  const root = makeProject();
  try {
    const file = path.join(root, "text.json");
    assert.equal(rmmz(root, "text", "export", "--out", file).status, 0);
    const entries = JSON.parse(fs.readFileSync(file, "utf8"));
    entries.find(e => e.text === "Bye.").text = "Tchau.";
    fs.writeFileSync(file, JSON.stringify(entries));
    const r = rmmz(root, "text", "import", file);
    assert.match(r.stdout, /1 changed/);
    assert.match(read(root, "data/Map001.json"), /Tchau\./);
    assert.equal(rmmz(root, "validate").status, 0);
  } finally {
    cleanup(root);
  }
});

test("cli: usage errors are explained, not stack-traced", () => {
  const root = makeProject();
  try {
    for (const args of [["bogus"], ["db", "get", "gizmo", "1"], ["event", "show", "1", "99"], ["map", "show", "9"], ["refs", "switch"]]) {
      const r = rmmz(root, ...args);
      assert.notEqual(r.status, 0, args.join(" "));
      assert.doesNotMatch(r.stderr, /\n\s+at /, `stack trace for: ${args.join(" ")}\n${r.stderr}`);
    }
  } finally {
    cleanup(root);
  }
});
