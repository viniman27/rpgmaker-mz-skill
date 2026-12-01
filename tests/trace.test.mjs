import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeProject, cleanup, rmmz } from "./helpers.mjs";
import { Project } from "../skills/rpgmaker-mz/scripts/lib/project.mjs";
import { EventBuilder, cond } from "../skills/rpgmaker-mz/scripts/lib/builder.mjs";
import { newState, runList, activePageIndex, diffState } from "../skills/rpgmaker-mz/scripts/lib/simulate.mjs";
import { collectRefs } from "../skills/rpgmaker-mz/scripts/lib/refs.mjs";
import { validateProject } from "../skills/rpgmaker-mz/scripts/lib/validate.mjs";
import * as ops from "../skills/rpgmaker-mz/scripts/lib/ops.mjs";
import { checkList } from "../skills/rpgmaker-mz/scripts/lib/validate.mjs";

test("simulate: branches, loops, labels, choices and common events follow the interpreter", () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    const list = new EventBuilder()
      .variable(2, "=", 40).variable(2, "+=", 2)
      .if(cond.variable(2, "==", 42), t => t.switch(3, true), e => e.switch(3, false))
      .loop(l => l.variable(2, "+=", 1).if(cond.variable(2, ">=", 45), x => x.breakLoop()))
      .choices(["A", "B"], { 0: c => c.variable(2, "+=", 100), 1: c => c.variable(2, "+=", 200), cancel: c => c.variable(2, "=", -1) })
      .commonEvent(1)                       // fixture: variable 1 += 1
      .if(cond.hasItem(1), t => t.item(1, -1).gold(50), e => e.text("no item"))
      .label("again").variable(1, "+=", 1).if(cond.variable(1, "<", 4), t => t.jumpToLabel("again"))
      .script("ignored()")
      .build();
    const run = choices => {
      const state = newState(p, { items: { 1: 1 } });
      const r = runList(p, list, state, { choices, mapId: 1, eventId: 1 });
      return { state, r };
    };
    let { state, r } = run([1]);
    assert.equal(state.variables[2], 245);
    assert.equal(state.switches[3], true);
    assert.equal(state.variables[1], 4);
    assert.equal(state.gold, 50);
    assert.equal(state.items[1], 0);
    assert.equal(r.unsimulated, 1);
    assert.equal(r.ended, "end");
    ({ state } = run(["cancel"]));
    assert.equal(state.variables[2], -1);
    ({ state } = run([]));
    assert.equal(state.variables[2], 145, "the default choice is used when none is given");

    const forever = new EventBuilder().loop(l => l.wait(1)).build();
    assert.equal(runList(p, forever, newState(p), { maxSteps: 500 }).ended, "limit");
  } finally {
    cleanup(root);
  }
});

test("simulate: page selection and the trace command", () => {
  const root = makeProject();
  try {
    const p = new Project(root);
    const npc = p.map(1).events[1];
    const state = newState(p);
    assert.equal(activePageIndex(npc, state, 1), 0);
    const before = structuredClone(state);
    runList(p, npc.pages[0].list, state, { choices: [0], mapId: 1, eventId: 1 });
    assert.equal(activePageIndex(npc, state, 1), 1);
    assert.deepEqual(diffState(p, before, state), ['Switch #2 "met_npc": OFF -> ON', "Self Switch A of map 1 event #1: OFF -> ON"]);

    let r = rmmz(root, "trace", "1", "1", "--choice", "0", "--times", "2", "--switch", "1=on", "--json");
    assert.equal(r.status, 0, r.stderr);
    const j = r.json();
    assert.deepEqual(j.runs.map(x => x.page), [1, 2]);
    assert.deepEqual(j.runs[1].transfers, [{ mapId: 2, x: 1, y: 1 }]);
    assert.equal(j.unsimulated, 1); // the plugin command
    r = rmmz(root, "trace", "1", "1", "--choice", "1");
    assert.match(r.stdout, /Choice \["Yes","No"\] -> #1 "No"/);
    assert.match(r.stdout, /Afterwards: page 1 is active/);
    assert.match(rmmz(root, "trace", "ce", "1", "--var", "1=5").stdout, /Variable #1 "counter": 5 -> 6/);
  } finally {
    cleanup(root);
  }
});

test("ops: moveCommands relocates whole blocks and re-indents them", () => {
  const list = new EventBuilder().text("hi").se("Cursor").if(cond.switch(1), b => b.wait(2)).wait(9).build();
  // 0 text 1 line 2 se 3 if 4 wait 5 end 6 endif 7 wait 8 term
  ops.moveCommands(list, 2, 2, 0); // sound before the message
  assert.deepEqual(list.map(c => c.code), [250, 101, 401, 111, 230, 0, 412, 230, 0]);
  ops.moveCommands(list, 0, 0, 4); // into the if-block
  assert.deepEqual(list.map(c => [c.code, c.indent]).slice(2, 6), [[111, 0], [250, 1], [230, 1], [0, 1]]);
  assert.deepEqual(checkList(list), []);
  assert.throws(() => ops.moveCommands(list, 2, 3, 7), /block/);
});

test("plugin commands are saved with the editor's labels, and typed plugin parameters count as references", () => {
  const root = makeProject(s => { s.plugins[0].parameters.speed = "4"; });
  try {
    const script = path.join(root, "pc.mjs");
    fs.writeFileSync(script, `export default ({ addEvent }) => { addEvent(2, { name: "Lever", x: 1, y: 1, pages: [{ list: b => b.pluginCommand("TestPlugin", "open", { doorId: 2 }) }] }); };`);
    const dry = rmmz(root, "run", script, "--dry-run");
    assert.match(dry.stdout, /--- new: Map002 event #1 "Lever" page 1/);
    assert.match(dry.stdout, /Plugin Command TestPlugin\.open \{"doorId":"2"\}/);
    assert.ok(!fs.existsSync(path.join(root, ".rmmz-backups")));
    assert.equal(rmmz(root, "run", script).status, 0);
    const cmd = new Project(root).map(2).events[1].pages[0].list[0];
    assert.equal(cmd.parameters[2], "Open Door", "@text of the command, as the editor stores it");

    // a plugin that owns a variable through a typed parameter
    const src = `/*:\n * @target MZ\n * @plugindesc x\n * @param counterVar\n * @type variable\n * @default 0\n */\n(() => { const p = PluginManager.parameters("Owner"); })();\n`;
    fs.writeFileSync(path.join(root, "js/plugins/Owner.js"), src);
    assert.equal(rmmz(root, "plugin", "add", "Owner").status, 0);
    assert.equal(rmmz(root, "plugin", "set", "Owner", "counterVar=3").status, 0);
    const p = new Project(root);
    assert.ok(collectRefs(p).some(r => r.kind === "variable" && r.id === 3 && r.access === "plugin"));
    assert.equal(ops.allocate(p, "variable", "fresh"), 4, "variable 3 belongs to the plugin and is skipped");
    assert.equal(rmmz(root, "plugin", "set", "Owner", "counterVar=40").status, 0);
    assert.ok(validateProject(new Project(root)).some(i => i.code === "ref-out-of-range" && /Owner/.test(i.site)));
  } finally {
    cleanup(root);
  }
});

test("cli: guard rails added from field feedback", () => {
  const root = makeProject(s => { s.files.push("img/pictures/Blank.png"); });
  try {
    fs.writeFileSync(path.join(root, "img/pictures/Blank.png"), "");
    let r = rmmz(root, "validate", "--only", "info");
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Unknown validation code/);
    assert.equal(rmmz(root, "validate", "--only", "ref-missing").status, 0);
    assert.match(rmmz(root, "event", "show", "1", "2", "--raw").stdout, /= \{"code":201,"parameters":\[0,2,1,4,0,0\]\}/);
    assert.match(rmmz(root, "refs", "item", "9").stdout, /DOES NOT EXIST/);
    assert.match(rmmz(root, "info").stdout, /cannot be playtested/);
    assert.match(rmmz(root, "playtest").stderr, /Cannot playtest/);
    // 0-byte asset that is actually referenced
    const p = new Project(root);
    p.map(1).events[2].pages[0].list.unshift({ code: 231, indent: 0, parameters: [1, "Blank", 0, 0, 0, 0, 100, 100, 255, 0] });
    p.detectChanges();
    p.save();
    assert.match(rmmz(root, "validate").stdout, /asset-empty/);
  } finally {
    cleanup(root);
  }
});
