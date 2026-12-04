// Builds a small, fully synthetic RPG Maker MZ project in a temp folder.
// Nothing here is copied from the RPG Maker runtime package.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { stringifyArrayFile, stringifyMap, stringifyPlugins } from "../skills/rpgmaker-mz/scripts/lib/format.mjs";
import { EventBuilder, cond, page, event } from "../skills/rpgmaker-mz/scripts/lib/builder.mjs";
import { blankMap } from "../skills/rpgmaker-mz/scripts/lib/maps.mjs";

export const CLI = fileURLToPath(new URL("../skills/rpgmaker-mz/scripts/rmmz.mjs", import.meta.url));

const audio = name => ({ name, pan: 0, pitch: 100, volume: 90 });

export const TEST_PLUGIN = `/*:
 * @target MZ
 * @plugindesc Test plugin.
 * @author tests
 *
 * @help TestPlugin.js
 *
 * @param speed
 * @type number
 * @default 4
 *
 * @param doors
 * @type struct<Door>[]
 * @default []
 *
 * @command open
 * @text Open Door
 *
 * @arg doorId
 * @type number
 * @default 1
 */

/*~struct~Door:
 * @param id
 * @type number
 * @param label
 * @type string
 */

(() => {
    const pluginName = "TestPlugin";
    const parameters = PluginManager.parameters(pluginName);
    PluginManager.registerCommand(pluginName, "open", function(args) {
        return Number(args.doorId);
    });
})();
`;

export function makeProject(mutate) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rmmz-fixture-"));
  const w = (rel, text) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text, "utf8");
  };
  const row = (id, extra) => ({ id, name: `Entry ${id}`, note: "", ...extra });
  const data = {
    Actors: [null, row(1, { battlerName: "", characterIndex: 0, characterName: "Hero", classId: 1, equips: [1, 1, 0, 0, 0], faceIndex: 0, faceName: "Hero", traits: [], initialLevel: 1, maxLevel: 99, nickname: "", profile: "" })],
    Classes: [null, row(1, { expParams: [30, 20, 30, 30], traits: [], learnings: [{ level: 1, note: "", skillId: 1 }], params: [] })],
    Skills: [null, row(1, { animationId: 1, damage: { critical: false, elementId: 0, formula: "a.atk * 4 - b.def * 2", type: 1, variance: 20 }, description: "", effects: [{ code: 21, dataId: 1, value1: 1, value2: 0 }], hitType: 1, iconIndex: 0, message1: "", message2: "", mpCost: 0, occasion: 1, repeats: 1, requiredWtypeId1: 0, requiredWtypeId2: 0, scope: 1, speed: 0, stypeId: 1, successRate: 100, tpCost: 0, tpGain: 0, messageType: 1 })],
    Items: [null, row(1, { animationId: 0, consumable: true, damage: { critical: false, elementId: 0, formula: "0", type: 0, variance: 20 }, description: "", effects: [], hitType: 0, iconIndex: 0, itypeId: 1, occasion: 0, price: 50, repeats: 1, scope: 7, speed: 0, successRate: 100, tpGain: 0 }), row(2, { animationId: 0, consumable: false, damage: { critical: false, elementId: 0, formula: "0", type: 0, variance: 20 }, description: "", effects: [], hitType: 0, iconIndex: 0, itypeId: 2, occasion: 3, price: 0, repeats: 1, scope: 0, speed: 0, successRate: 100, tpGain: 0 })],
    Weapons: [null, row(1, { animationId: 1, description: "", etypeId: 1, traits: [], iconIndex: 0, params: [0, 0, 5, 0, 0, 0, 0, 0], price: 100, wtypeId: 1 })],
    Armors: [null, row(1, { atypeId: 1, description: "", etypeId: 2, traits: [], iconIndex: 0, params: [0, 0, 0, 5, 0, 0, 0, 0], price: 100 })],
    Enemies: [null, row(1, { actions: [{ conditionParam1: 0, conditionParam2: 0, conditionType: 0, rating: 5, skillId: 1 }], battlerHue: 0, battlerName: "Slime", dropItems: [{ dataId: 1, denominator: 2, kind: 1 }], exp: 5, traits: [], gold: 3, params: [50, 0, 10, 10, 10, 10, 10, 10] })],
    Troops: [null, { id: 1, members: [{ enemyId: 1, x: 300, y: 300, hidden: false }], name: "Slime", pages: [{ conditions: { actorHp: 50, actorId: 1, actorValid: false, enemyHp: 50, enemyIndex: 0, enemyValid: false, switchId: 1, switchValid: false, turnA: 0, turnB: 0, turnEnding: false, turnValid: false }, list: [{ code: 0, indent: 0, parameters: [] }], span: 0 }] }],
    States: [null, row(1, { iconIndex: 1, traits: [], restriction: 4, priority: 100 })],
    Animations: [null, { id: 1, displayType: 0, effectName: "Hit", flashTimings: [], name: "Hit", offsetX: 0, offsetY: 0, rotation: { x: 0, y: 0, z: 0 }, scale: 100, soundTimings: [{ frame: 0, se: audio("Blow") }], speed: 100 }],
    Tilesets: [null, { id: 1, flags: (() => { const f = new Array(8192).fill(0); f[0] = 0x10; f[1] = 0x0f; return f; })(), mode: 1, name: "Test", note: "", tilesetNames: ["Tiles_A1", "", "", "", "", "Tiles_B", "", "", ""] }],
    CommonEvents: [null, { id: 1, list: new EventBuilder().variable(1, "+=", 1).build(), name: "Count", switchId: 1, trigger: 0 }],
    MapInfos: [null, { id: 1, expanded: false, name: "Town", order: 1, parentId: 0, scrollX: 0, scrollY: 0 }, { id: 2, expanded: false, name: "House", order: 2, parentId: 1, scrollX: 0, scrollY: 0 }],
  };
  const system = {
    advanced: { gameId: 1, screenWidth: 816, screenHeight: 624, uiAreaWidth: 816, uiAreaHeight: 624 },
    airship: { bgm: audio(""), characterIndex: 0, characterName: "", startMapId: 0, startX: 0, startY: 0 },
    boat: { bgm: audio(""), characterIndex: 0, characterName: "", startMapId: 0, startX: 0, startY: 0 },
    ship: { bgm: audio(""), characterIndex: 0, characterName: "", startMapId: 0, startX: 0, startY: 0 },
    battleBgm: audio("Battle"), titleBgm: audio(""), victoryMe: audio(""), defeatMe: audio(""), gameoverMe: audio(""),
    battleSystem: 0, gameTitle: "Fixture", locale: "en_US", optSideView: false, partyMembers: [1], sounds: [audio("Cursor")],
    startMapId: 1, startX: 2, startY: 2, tileSize: 48, title1Name: "", title2Name: "", versionId: 1,
    switches: ["", "door_open", "met_npc", ""], variables: ["", "counter", "gold_paid", ""],
  };
  const town = blankMap({ width: 8, height: 6, tilesetId: 1, fill: 2816 });
  town.events = [
    null,
    { ...event({ name: "NPC", x: 3, y: 2, pages: [
      { image: { characterName: "Hero" }, list: b => b
        .text("Hello \\V[1]!\nSecond line", { name: "Guide", face: ["Hero", 0] })
        .choices(["Yes", "No"], { 0: c => c.switch(2, true).selfSwitch("A", true), 1: c => c.text("Bye.") })
        .pluginCommand("TestPlugin", "open", { doorId: 1 }) },
      { conditions: { selfSwitch: "A" }, list: b => b.if(cond.switch(1), t => t.transfer(2, 1, 1), e => e.se("Cursor")) },
    ] }), id: 1 },
    { ...event({ name: "Door", x: 5, y: 0, pages: [{ trigger: "playerTouch", list: b => b.switch(1, true).commonEvent(1).transfer(2, 1, 4) }] }), id: 2 },
  ];
  const house = blankMap({ width: 4, height: 5, tilesetId: 1, fill: 2816 });
  house.events = [null];
  const state = { root, data, system, maps: { 1: town, 2: house }, plugins: [{ name: "TestPlugin", status: true, description: "Test plugin.", parameters: { speed: "4", doors: "[]" } }], pluginSource: TEST_PLUGIN, files: [
    "img/characters/Hero.png", "img/faces/Hero.png", "img/enemies/Slime.png", "img/tilesets/Tiles_A1.png", "img/tilesets/Tiles_B.png",
    "audio/bgm/Battle.ogg", "audio/se/Cursor.ogg", "audio/se/Blow.ogg", "effects/Hit.efkefc",
  ] };
  if (mutate) mutate(state);
  for (const [name, arr] of Object.entries(state.data)) w(`data/${name}.json`, stringifyArrayFile(arr));
  w("data/System.json", JSON.stringify(state.system));
  for (const [id, map] of Object.entries(state.maps)) w(`data/Map${String(id).padStart(3, "0")}.json`, stringifyMap(map));
  w("js/plugins.js", stringifyPlugins(state.plugins));
  if (state.pluginSource) w("js/plugins/TestPlugin.js", state.pluginSource);
  w("game.rmmzproject", "RPGMZ 1.10.0");
  w("package.json", JSON.stringify({ name: "rmmz-game", main: "index.html" }));
  for (const f of state.files) w(f, "x"); // content is irrelevant, but 0-byte assets are flagged
  return root;
}

export function cleanup(root) {
  fs.rmSync(root, { recursive: true, force: true });
}

export function rmmz(root, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args, "--project", root], { encoding: "utf8" });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout) };
}
