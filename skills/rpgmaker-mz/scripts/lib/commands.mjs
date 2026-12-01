// Event command knowledge for RPG Maker MZ.
//
// Every layout below was derived from Game_Interpreter.prototype.commandNNN in
// rmmz_objects.js (corescript 1.10.0). This table is the single source of truth:
// the decompiler, the reference scanner, the validator and the generated
// reference doc (`rmmz doc commands`) all read it.

/** code -> { name, params, opens, cont, parent } */
export const COMMANDS = {
  0: { name: "End of block", params: "[]" },
  101: { name: "Show Text", params: "[faceName, faceIndex, background(0 window|1 dim|2 transparent), position(0 top|1 middle|2 bottom), speakerName]", cont: 401 },
  401: { name: "Text line", params: "[text]", parent: [101] },
  102: { name: "Show Choices", params: "[choices[], cancelType(-2 branch|-1 disallow|n index), defaultType(-1 none|n index), position(0 left|1 middle|2 right), background(0|1|2)]", end: 404 },
  402: { name: "When [choice]", params: "[choiceIndex, choiceText]", opens: true },
  403: { name: "When Cancel", params: "[]", opens: true },
  404: { name: "End Choices", params: "[]" },
  103: { name: "Input Number", params: "[variableId, maxDigits]" },
  104: { name: "Select Item", params: "[variableId, itypeId(1 regular|2 key|3 hidden A|4 hidden B)]" },
  105: { name: "Show Scrolling Text", params: "[speed, noFastForward]", cont: 405 },
  405: { name: "Scrolling text line", params: "[text]", parent: [105] },
  108: { name: "Comment", params: "[text]", cont: 408 },
  408: { name: "Comment line", params: "[text]", parent: [108] },
  109: { name: "Skip", params: "[]" },
  111: { name: "Conditional Branch", params: "[type, ...] see conditional-branch table", opens: true, end: 412 },
  411: { name: "Else", params: "[]", opens: true },
  412: { name: "End Branch", params: "[]" },
  112: { name: "Loop", params: "[]", opens: true, end: 413 },
  413: { name: "Repeat Above", params: "[]" },
  113: { name: "Break Loop", params: "[]" },
  115: { name: "Exit Event Processing", params: "[]" },
  117: { name: "Common Event", params: "[commonEventId]" },
  118: { name: "Label", params: "[name]" },
  119: { name: "Jump to Label", params: "[name]" },
  121: { name: "Control Switches", params: "[startId, endId, value(0 ON|1 OFF)]" },
  122: { name: "Control Variables", params: "[startId, endId, operation(0 set|1 add|2 sub|3 mul|4 div|5 mod), operand(0 constant|1 variable|2 random|3 game data|4 script), a, b, c]" },
  123: { name: "Control Self Switch", params: "[letter('A'..'D'), value(0 ON|1 OFF)]" },
  124: { name: "Control Timer", params: "[0 start|1 stop, seconds]" },
  125: { name: "Change Gold", params: "[operation(0 +|1 -), operandType(0 constant|1 variable), operand]" },
  126: { name: "Change Items", params: "[itemId, operation, operandType, operand]" },
  127: { name: "Change Weapons", params: "[weaponId, operation, operandType, operand, includeEquip]" },
  128: { name: "Change Armors", params: "[armorId, operation, operandType, operand, includeEquip]" },
  129: { name: "Change Party Member", params: "[actorId, 0 add|1 remove, initialize]" },
  132: { name: "Change Battle BGM", params: "[{name, volume, pitch, pan}]" },
  133: { name: "Change Victory ME", params: "[{name, volume, pitch, pan}]" },
  134: { name: "Change Save Access", params: "[0 disable|1 enable]" },
  135: { name: "Change Menu Access", params: "[0 disable|1 enable]" },
  136: { name: "Change Encounter", params: "[0 disable|1 enable]" },
  137: { name: "Change Formation Access", params: "[0 disable|1 enable]" },
  138: { name: "Change Window Color", params: "[[r, g, b, gray]]" },
  139: { name: "Change Defeat ME", params: "[{name, volume, pitch, pan}]" },
  140: { name: "Change Vehicle BGM", params: "[vehicle(0 boat|1 ship|2 airship), {name, volume, pitch, pan}]" },
  201: { name: "Transfer Player", params: "[designation(0 direct|1 variables), mapId, x, y, direction(0 retain|2|4|6|8), fade(0 black|1 white|2 none)]" },
  202: { name: "Set Vehicle Location", params: "[vehicle, designation(0 direct|1 variables), mapId, x, y]" },
  203: { name: "Set Event Location", params: "[characterId, designation(0 direct|1 variables|2 exchange), x|eventId, y, direction]" },
  204: { name: "Scroll Map", params: "[direction, distance, speed, wait]" },
  205: { name: "Set Movement Route", params: "[characterId(-1 player|0 this event|n event), {list, repeat, skippable, wait}]", cont: 505 },
  505: { name: "Movement route line", params: "[moveCommand]", parent: [205] },
  206: { name: "Get on/off Vehicle", params: "[]" },
  211: { name: "Change Transparency", params: "[0 ON(transparent)|1 OFF]" },
  212: { name: "Show Animation", params: "[characterId, animationId, wait]" },
  213: { name: "Show Balloon Icon", params: "[characterId, balloonId, wait]" },
  214: { name: "Erase Event", params: "[]" },
  216: { name: "Change Player Followers", params: "[0 show|1 hide]" },
  217: { name: "Gather Followers", params: "[]" },
  221: { name: "Fadeout Screen", params: "[]" },
  222: { name: "Fadein Screen", params: "[]" },
  223: { name: "Tint Screen", params: "[[r, g, b, gray], duration, wait]" },
  224: { name: "Flash Screen", params: "[[r, g, b, intensity], duration, wait]" },
  225: { name: "Shake Screen", params: "[power, speed, duration, wait]" },
  230: { name: "Wait", params: "[frames]" },
  231: { name: "Show Picture", params: "[pictureId, name, origin(0 upper-left|1 center), designation(0 direct|1 variables), x, y, scaleX, scaleY, opacity, blendMode]" },
  232: { name: "Move Picture", params: "[pictureId, unused, origin, designation, x, y, scaleX, scaleY, opacity, blendMode, duration, wait, easing(0 constant|1 slow start|2 slow end|3 slow both)]" },
  233: { name: "Rotate Picture", params: "[pictureId, speed]" },
  234: { name: "Tint Picture", params: "[pictureId, [r, g, b, gray], duration, wait]" },
  235: { name: "Erase Picture", params: "[pictureId]" },
  236: { name: "Set Weather Effect", params: "[type('none'|'rain'|'storm'|'snow'), power, duration, wait]" },
  241: { name: "Play BGM", params: "[{name, volume, pitch, pan}]" },
  242: { name: "Fadeout BGM", params: "[seconds]" },
  243: { name: "Save BGM", params: "[]" },
  244: { name: "Replay BGM", params: "[]" },
  245: { name: "Play BGS", params: "[{name, volume, pitch, pan}]" },
  246: { name: "Fadeout BGS", params: "[seconds]" },
  249: { name: "Play ME", params: "[{name, volume, pitch, pan}]" },
  250: { name: "Play SE", params: "[{name, volume, pitch, pan}]" },
  251: { name: "Stop SE", params: "[]" },
  261: { name: "Play Movie", params: "[name]" },
  281: { name: "Change Map Name Display", params: "[0 ON|1 OFF]" },
  282: { name: "Change Tileset", params: "[tilesetId]" },
  283: { name: "Change Battle Background", params: "[battleback1Name, battleback2Name]" },
  284: { name: "Change Parallax", params: "[name, loopX, loopY, sx, sy]" },
  285: { name: "Get Location Info", params: "[variableId, infoType(0 terrain tag|1 event id|2-5 tile id layer 1-4|6 region id), designation(0 direct|1 variables|2 character), x|characterId, y]" },
  301: { name: "Battle Processing", params: "[designation(0 direct|1 variable|2 random encounter), troopId, canEscape, canLose]", end: 604, endOptional: true },
  601: { name: "If Win", params: "[]", opens: true },
  602: { name: "If Escape", params: "[]", opens: true },
  603: { name: "If Lose", params: "[]", opens: true },
  604: { name: "End Battle Result", params: "[]" },
  302: { name: "Shop Processing", params: "[goodsType(0 item|1 weapon|2 armor), goodsId, priceType(0 standard|1 specify), price, purchaseOnly]", cont: 605 },
  605: { name: "Shop goods line", params: "[goodsType, goodsId, priceType, price]", parent: [302] },
  303: { name: "Name Input Processing", params: "[actorId, maxCharacters]" },
  311: { name: "Change HP", params: "[0 fixed|1 variable, actorId(0 = entire party), operation, operandType, operand, allowDeath]" },
  312: { name: "Change MP", params: "[0 fixed|1 variable, actorId, operation, operandType, operand]" },
  326: { name: "Change TP", params: "[0 fixed|1 variable, actorId, operation, operandType, operand]" },
  313: { name: "Change State", params: "[0 fixed|1 variable, actorId, 0 add|1 remove, stateId]" },
  314: { name: "Recover All", params: "[0 fixed|1 variable, actorId]" },
  315: { name: "Change EXP", params: "[0 fixed|1 variable, actorId, operation, operandType, operand, showLevelUp]" },
  316: { name: "Change Level", params: "[0 fixed|1 variable, actorId, operation, operandType, operand, showLevelUp]" },
  317: { name: "Change Parameter", params: "[0 fixed|1 variable, actorId, paramId(0 MHP|1 MMP|2 ATK|3 DEF|4 MAT|5 MDF|6 AGI|7 LUK), operation, operandType, operand]" },
  318: { name: "Change Skill", params: "[0 fixed|1 variable, actorId, 0 learn|1 forget, skillId]" },
  319: { name: "Change Equipment", params: "[actorId, etypeId, itemId(0 = unequip)]" },
  320: { name: "Change Name", params: "[actorId, name]" },
  321: { name: "Change Class", params: "[actorId, classId, keepExp]" },
  322: { name: "Change Actor Images", params: "[actorId, characterName, characterIndex, faceName, faceIndex, battlerName]" },
  323: { name: "Change Vehicle Image", params: "[vehicle, characterName, characterIndex]" },
  324: { name: "Change Nickname", params: "[actorId, nickname]" },
  325: { name: "Change Profile", params: "[actorId, profile]" },
  331: { name: "Change Enemy HP", params: "[enemyIndex(-1 = entire troop), operation, operandType, operand, allowDeath]" },
  332: { name: "Change Enemy MP", params: "[enemyIndex, operation, operandType, operand]" },
  342: { name: "Change Enemy TP", params: "[enemyIndex, operation, operandType, operand]" },
  333: { name: "Change Enemy State", params: "[enemyIndex, 0 add|1 remove, stateId]" },
  334: { name: "Enemy Recover All", params: "[enemyIndex]" },
  335: { name: "Enemy Appear", params: "[enemyIndex]" },
  336: { name: "Enemy Transform", params: "[enemyIndex, enemyId]" },
  337: { name: "Show Battle Animation", params: "[enemyIndex, animationId, entireTroop]" },
  339: { name: "Force Action", params: "[0 enemy|1 actor, enemyIndex|actorId, skillId, targetIndex(-2 last|-1 random|n)]" },
  340: { name: "Abort Battle", params: "[]" },
  351: { name: "Open Menu Screen", params: "[]" },
  352: { name: "Open Save Screen", params: "[]" },
  353: { name: "Game Over", params: "[]" },
  354: { name: "Return to Title Screen", params: "[]" },
  355: { name: "Script", params: "[code]", cont: 655 },
  655: { name: "Script line", params: "[code]", parent: [355] },
  356: { name: "Plugin Command (MV style)", params: "[commandLine]" },
  357: { name: "Plugin Command", params: "[pluginName, commandName, displayText, args{}]", cont: 657 },
  657: { name: "Plugin command argument line (editor display only)", params: "[text]", parent: [357] },
};

/** Codes whose block body is indented one level deeper than the command itself. */
export const OPENERS = new Set([111, 411, 112, 402, 403, 601, 602, 603]);

export const MOVE_COMMANDS = {
  0: "End", 1: "Move Down", 2: "Move Left", 3: "Move Right", 4: "Move Up",
  5: "Move Lower Left", 6: "Move Lower Right", 7: "Move Upper Left", 8: "Move Upper Right",
  9: "Move at Random", 10: "Move toward Player", 11: "Move away from Player",
  12: "1 Step Forward", 13: "1 Step Backward", 14: "Jump [dx, dy]", 15: "Wait [frames]",
  16: "Turn Down", 17: "Turn Left", 18: "Turn Right", 19: "Turn Up",
  20: "Turn 90° Right", 21: "Turn 90° Left", 22: "Turn 180°", 23: "Turn 90° Right or Left",
  24: "Turn at Random", 25: "Turn toward Player", 26: "Turn away from Player",
  27: "Switch ON [switchId]", 28: "Switch OFF [switchId]", 29: "Change Speed [1-6]",
  30: "Change Frequency [1-5]", 31: "Walking Animation ON", 32: "Walking Animation OFF",
  33: "Stepping Animation ON", 34: "Stepping Animation OFF", 35: "Direction Fix ON",
  36: "Direction Fix OFF", 37: "Through ON", 38: "Through OFF", 39: "Transparent ON",
  40: "Transparent OFF", 41: "Change Image [characterName, characterIndex]",
  42: "Change Opacity [0-255]", 43: "Change Blend Mode [0-3]", 44: "Play SE [{name, volume, pitch, pan}]",
  45: "Script [code]",
};

const OPS = ["=", "+=", "-=", "*=", "/=", "%="];
const CMP = ["==", ">=", "<=", ">", "<", "!="];
const DIRS = { 0: "retain", 2: "down", 4: "left", 6: "right", 8: "up" };
const PARAM_NAMES = ["MHP", "MMP", "ATK", "DEF", "MAT", "MDF", "AGI", "LUK"];
const VEHICLES = ["boat", "ship", "airship"];
const ACTOR_DATA = ["level", "exp", "hp", "mp", "mhp", "mmp", "atk", "def", "mat", "mdf", "agi", "luk", "tp"];
const ENEMY_DATA = ["hp", "mp", "mhp", "mmp", "atk", "def", "mat", "mdf", "agi", "luk", "tp"];
const CHAR_DATA = ["map x", "map y", "direction", "screen x", "screen y"];
const OTHER_DATA = ["map id", "party size", "gold", "steps", "play time", "timer", "save count", "battle count", "win count", "escape count"];
const LAST_DATA = ["last used skill id", "last used item id", "last actor id to act", "last enemy index to act", "last target actor id", "last target enemy index"];

// ---------------------------------------------------------------------------
// Reference extraction
// ---------------------------------------------------------------------------

const SCRIPT_PATTERNS = [
  [/\$gameSwitches\.value\(\s*(\d+)/g, "switch", "read"],
  [/\$gameSwitches\.setValue\(\s*(\d+)/g, "switch", "write"],
  [/\$gameVariables\.value\(\s*(\d+)/g, "variable", "read"],
  [/\$gameVariables\.setValue\(\s*(\d+)/g, "variable", "write"],
  [/\$gameTemp\.reserveCommonEvent\(\s*(\d+)/g, "commonEvent", "read"],
  [/\$dataItems\[\s*(\d+)\s*\]/g, "item", "read"],
  [/\$dataWeapons\[\s*(\d+)\s*\]/g, "weapon", "read"],
  [/\$dataArmors\[\s*(\d+)\s*\]/g, "armor", "read"],
  [/\$dataSkills\[\s*(\d+)\s*\]/g, "skill", "read"],
  [/\$dataStates\[\s*(\d+)\s*\]/g, "state", "read"],
  [/\$gameActors\.actor\(\s*(\d+)/g, "actor", "read"],
];

/** Literal-id references inside a JavaScript snippet (Script command, damage formula, ...). */
export function scriptRefs(code) {
  const out = [];
  if (typeof code !== "string") return out;
  for (const [re, kind, access] of SCRIPT_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(code))) out.push({ kind, id: Number(m[1]), access, via: "script" });
  }
  return out;
}

/** References made by message control characters: \V[n], \N[n], \P[n]. */
export function textRefs(text) {
  const out = [];
  if (typeof text !== "string") return out;
  let m;
  const v = /\\V\[(\d+)\]/gi;
  while ((m = v.exec(text))) out.push({ kind: "variable", id: Number(m[1]), access: "read", via: "text" });
  const n = /\\N\[(\d+)\]/gi;
  while ((m = n.exec(text))) out.push({ kind: "actor", id: Number(m[1]), access: "read", via: "text" });
  return out;
}

const audio = (folder, o) => (o && o.name ? [{ kind: "asset", folder: "audio/" + folder, name: o.name }] : []);
const img = (folder, name) => (name ? [{ kind: "asset", folder: "img/" + folder, name }] : []);
const rd = (kind, id) => ({ kind, id, access: "read" });
const wr = (kind, id) => ({ kind, id, access: "write" });
const operandVar = (type, operand) => (type === 1 ? [rd("variable", operand)] : []);
const actorEx = (mode, id) => (mode === 0 ? (id > 0 ? [rd("actor", id)] : []) : [rd("variable", id)]);
const range = (kind, a, b, access) => {
  const out = [];
  for (let i = a; i <= b && i - a < 5000; i++) out.push({ kind, id: i, access });
  return out;
};

export function moveRouteRefs(route) {
  const out = [];
  for (const mc of (route && route.list) || []) {
    const p = mc.parameters || [];
    if (mc.code === 27) out.push(wr("switch", p[0]));
    else if (mc.code === 28) out.push(wr("switch", p[0]));
    else if (mc.code === 41) out.push(...img("characters", p[0]));
    else if (mc.code === 44) out.push(...audio("se", p[0]));
    else if (mc.code === 45) out.push(...scriptRefs(p[0]));
  }
  return out;
}

/**
 * Everything a single command refers to.
 * Returns [{kind, id, access}] for database ids and [{kind:"asset", folder, name}] for files.
 * kind: switch | variable | item | weapon | armor | actor | class | skill | state | enemy |
 *       troop | commonEvent | map | animation | tileset | plugin | asset
 */
export function commandRefs(cmd) {
  const p = cmd.parameters || [];
  switch (cmd.code) {
    case 101: return [...img("faces", p[0]), ...textRefs(p[4])];
    case 401: case 405: return textRefs(p[0]);
    case 102: return (p[0] || []).flatMap(textRefs);
    case 103: case 104: return [wr("variable", p[0])];
    case 111:
      switch (p[0]) {
        case 0: return [rd("switch", p[1])];
        case 1: return [rd("variable", p[1]), ...(p[2] !== 0 ? [rd("variable", p[3])] : [])];
        case 4: {
          const kinds = { 2: "class", 3: "skill", 4: "weapon", 5: "armor", 6: "state" };
          return [rd("actor", p[1]), ...(kinds[p[2]] ? [rd(kinds[p[2]], p[3])] : [])];
        }
        case 5: return p[2] === 1 ? [rd("state", p[3])] : [];
        case 8: return [rd("item", p[1])];
        case 9: return [rd("weapon", p[1])];
        case 10: return [rd("armor", p[1])];
        case 12: return scriptRefs(p[1]);
        default: return [];
      }
    case 117: return [rd("commonEvent", p[0])];
    case 121: return range("switch", p[0], p[1], "write");
    case 122: {
      const out = range("variable", p[0], p[1], "write");
      if (p[3] === 1) out.push(rd("variable", p[4]));
      else if (p[3] === 3) {
        const kinds = ["item", "weapon", "armor", "actor"];
        if (kinds[p[4]]) out.push(rd(kinds[p[4]], p[5]));
      } else if (p[3] === 4) out.push(...scriptRefs(p[4]));
      return out;
    }
    case 125: return operandVar(p[1], p[2]);
    case 126: return [rd("item", p[0]), ...operandVar(p[2], p[3])];
    case 127: return [rd("weapon", p[0]), ...operandVar(p[2], p[3])];
    case 128: return [rd("armor", p[0]), ...operandVar(p[2], p[3])];
    case 129: return [rd("actor", p[0])];
    case 132: return audio("bgm", p[0]);
    case 133: case 139: return audio("me", p[0]);
    case 140: return audio("bgm", p[1]);
    case 201: return p[0] === 0 ? [rd("map", p[1])] : [rd("variable", p[1]), rd("variable", p[2]), rd("variable", p[3])];
    case 202: return p[1] === 0 ? [rd("map", p[2])] : [rd("variable", p[2]), rd("variable", p[3]), rd("variable", p[4])];
    case 203: return p[1] === 1 ? [rd("variable", p[2]), rd("variable", p[3])] : [];
    case 205: return moveRouteRefs(p[1]);
    case 212: return [rd("animation", p[1])];
    case 231: return [...img("pictures", p[1]), ...(p[3] !== 0 ? [rd("variable", p[4]), rd("variable", p[5])] : [])];
    case 232: return p[3] !== 0 ? [rd("variable", p[4]), rd("variable", p[5])] : [];
    case 241: return audio("bgm", p[0]);
    case 245: return audio("bgs", p[0]);
    case 249: return audio("me", p[0]);
    case 250: return audio("se", p[0]);
    case 261: return p[0] ? [{ kind: "asset", folder: "movies", name: p[0] }] : [];
    case 282: return [rd("tileset", p[0])];
    case 283: return [...img("battlebacks1", p[0]), ...img("battlebacks2", p[1])];
    case 284: return img("parallaxes", p[0]);
    case 285: return [wr("variable", p[0]), ...(p[2] === 1 ? [rd("variable", p[3]), rd("variable", p[4])] : [])];
    case 301: return p[0] === 0 ? [rd("troop", p[1])] : p[0] === 1 ? [rd("variable", p[1])] : [];
    case 302: case 605: return [rd(["item", "weapon", "armor"][p[0]] || "item", p[1])];
    case 303: return [rd("actor", p[0])];
    case 311: case 312: case 326: case 315: case 316:
      return [...actorEx(p[0], p[1]), ...operandVar(p[3], p[4])];
    case 313: return [...actorEx(p[0], p[1]), rd("state", p[3])];
    case 314: return actorEx(p[0], p[1]);
    case 317: return [...actorEx(p[0], p[1]), ...operandVar(p[4], p[5])];
    case 318: return [...actorEx(p[0], p[1]), rd("skill", p[3])];
    case 319: return [rd("actor", p[0]), ...(p[2] > 0 ? [rd(p[1] === 1 ? "weapon" : "armor", p[2])] : [])];
    case 320: case 324: case 325: return [rd("actor", p[0])];
    case 321: return [rd("actor", p[0]), rd("class", p[1])];
    case 322: return [rd("actor", p[0]), ...img("characters", p[1]), ...img("faces", p[3]), ...img("sv_actors", p[5])];
    case 323: return img("characters", p[1]);
    case 331: case 332: case 342: return operandVar(p[2], p[3]);
    case 333: return [rd("state", p[2])];
    case 336: return [rd("enemy", p[1])];
    case 337: return [rd("animation", p[1])];
    case 339: return [rd("skill", p[2])];
    case 355: case 655: return scriptRefs(p[0]);
    case 357: return [{ kind: "plugin", name: p[0], command: p[1], args: p[3] || {} }];
    default: return [];
  }
}

// ---------------------------------------------------------------------------
// Human-readable rendering (decompiler)
// ---------------------------------------------------------------------------

const q = s => JSON.stringify(String(s ?? ""));
const onoff = v => (v === 0 ? "ON" : "OFF");
const aud = o => (o && o.name ? `${o.name} (vol ${o.volume}, pitch ${o.pitch}, pan ${o.pan})` : "(none)");
const charName = id => (id === -1 ? "Player" : id === 0 ? "This Event" : `Event #${id}`);
const sign = op => (op === 0 ? "+" : "-");

function operand(n, type, value) {
  return type === 0 ? String(value) : n("variable", value);
}
function actorExName(n, mode, id) {
  return mode === 0 ? (id === 0 ? "Entire Party" : n("actor", id)) : `actor id in ${n("variable", id)}`;
}
function enemyName(i) {
  return i < 0 ? "Entire Troop" : `Enemy slot ${i + 1}`;
}

export function describeMoveCommand(mc) {
  const p = mc.parameters || [];
  const base = (MOVE_COMMANDS[mc.code] || `Unknown(${mc.code})`).replace(/ \[.*$/, "");
  switch (mc.code) {
    case 14: return `Jump ${p[0] >= 0 ? "+" : ""}${p[0]},${p[1] >= 0 ? "+" : ""}${p[1]}`;
    case 15: return `Wait ${p[0]} frames`;
    case 27: return `Switch #${p[0]} ON`;
    case 28: return `Switch #${p[0]} OFF`;
    case 29: return `Change Speed ${p[0]}`;
    case 30: return `Change Frequency ${p[0]}`;
    case 41: return `Change Image ${p[0] || "(none)"}[${p[1]}]`;
    case 42: return `Change Opacity ${p[0]}`;
    case 43: return `Change Blend Mode ${p[0]}`;
    case 44: return `Play SE ${aud(p[0])}`;
    case 45: return `Script: ${p[0]}`;
    default: return base;
  }
}

function describeCondition(p, n) {
  switch (p[0]) {
    case 0: return `${n("switch", p[1])} is ${onoff(p[2])}`;
    case 1: return `${n("variable", p[1])} ${CMP[p[4]] ?? "?"} ${p[2] === 0 ? p[3] : n("variable", p[3])}`;
    case 2: return `Self Switch ${p[1]} is ${onoff(p[2])}`;
    case 3: return `Timer ${p[2] === 0 ? ">=" : "<="} ${p[1]} sec`;
    case 4: {
      const a = n("actor", p[1]);
      switch (p[2]) {
        case 0: return `${a} is in the party`;
        case 1: return `${a} name is ${q(p[3])}`;
        case 2: return `${a} is class ${n("class", p[3])}`;
        case 3: return `${a} knows ${n("skill", p[3])}`;
        case 4: return `${a} has equipped ${n("weapon", p[3])}`;
        case 5: return `${a} has equipped ${n("armor", p[3])}`;
        case 6: return `${a} is affected by ${n("state", p[3])}`;
      }
      return `${a} ?`;
    }
    case 5: return p[2] === 0 ? `${enemyName(p[1])} is appeared` : `${enemyName(p[1])} is affected by ${n("state", p[3])}`;
    case 6: return `${charName(p[1])} is facing ${DIRS[p[2]] ?? p[2]}`;
    case 7: return `Gold ${[">=", "<=", "<"][p[2]] ?? "?"} ${p[1]}`;
    case 8: return `Party has ${n("item", p[1])}`;
    case 9: return `Party has ${n("weapon", p[1])}${p[2] ? " (incl. equipped)" : ""}`;
    case 10: return `Party has ${n("armor", p[1])}${p[2] ? " (incl. equipped)" : ""}`;
    case 11: return `Button ${q(p[1])} is ${["pressed", "triggered", "repeated"][p[2] || 0]}`;
    case 12: return `Script: ${p[1]}`;
    case 13: return `Player is in ${VEHICLES[p[1]] ?? p[1]}`;
    default: return `Unknown condition type ${p[0]}`;
  }
}

function describeVarOperand(p, n) {
  switch (p[3]) {
    case 0: return String(p[4]);
    case 1: return n("variable", p[4]);
    case 2: return `random ${p[4]}..${p[5]}`;
    case 3:
      switch (p[4]) {
        case 0: return `count of ${n("item", p[5])}`;
        case 1: return `count of ${n("weapon", p[5])}`;
        case 2: return `count of ${n("armor", p[5])}`;
        case 3: return `${ACTOR_DATA[p[6]] ?? "?"} of ${n("actor", p[5])}`;
        case 4: return `${ENEMY_DATA[p[6]] ?? "?"} of ${enemyName(p[5])}`;
        case 5: return `${CHAR_DATA[p[6]] ?? "?"} of ${charName(p[5])}`;
        case 6: return `actor id of party member ${p[5] + 1}`;
        case 7: return OTHER_DATA[p[5]] ?? "?";
        case 8: return LAST_DATA[p[5]] ?? "?";
      }
      return "game data ?";
    case 4: return `script: ${p[4]}`;
    default: return "?";
  }
}

/**
 * One-line readable rendering of a command.
 * `n(kind, id)` resolves an id to a label such as `Switch #12 "door_open"`.
 */
export function describeCommand(cmd, n = (kind, id) => `${kind} #${id}`) {
  const p = cmd.parameters || [];
  const spec = COMMANDS[cmd.code];
  if (!spec) return `Unknown command ${cmd.code} ${JSON.stringify(p)}`;
  switch (cmd.code) {
    case 0: return "";
    case 101: {
      const bits = [];
      if (p[0]) bits.push(`face ${p[0]}[${p[1]}]`);
      bits.push(["window", "dim", "transparent"][p[2]] ?? `bg ${p[2]}`);
      bits.push(["top", "middle", "bottom"][p[3]] ?? `pos ${p[3]}`);
      return `Show Text${p[4] ? ` — ${p[4]}` : ""} (${bits.join(", ")})`;
    }
    case 401: case 405: return `│ ${p[0]}`;
    case 102: return `Show Choices ${JSON.stringify(p[0])} (cancel ${p[1] === -2 ? "branch" : p[1] === -1 ? "disallow" : "#" + p[1]}, default ${p[2] ?? 0})`;
    case 402: return `When ${q(p[1])}`;
    case 403: return "When Cancel";
    case 404: return "End Choices";
    case 103: return `Input Number -> ${n("variable", p[0])} (${p[1]} digits)`;
    case 104: return `Select Item -> ${n("variable", p[0])} (${["", "regular", "key", "hidden A", "hidden B"][p[1]] ?? p[1]} items)`;
    case 105: return `Show Scrolling Text (speed ${p[0]}${p[1] ? ", no fast forward" : ""})`;
    case 108: return `// ${p[0]}`;
    case 408: return `// ${p[0]}`;
    case 109: return "Skip";
    case 111: return `If ${describeCondition(p, n)}`;
    case 411: return "Else";
    case 412: return "End If";
    case 112: return "Loop";
    case 413: return "Repeat Above";
    case 113: return "Break Loop";
    case 115: return "Exit Event Processing";
    case 117: return `Common Event ${n("commonEvent", p[0])}`;
    case 118: return `Label ${q(p[0])}`;
    case 119: return `Jump to Label ${q(p[0])}`;
    case 121: return p[0] === p[1] ? `${n("switch", p[0])} = ${onoff(p[2])}` : `Switches #${p[0]}..#${p[1]} = ${onoff(p[2])}`;
    case 122: {
      const target = p[0] === p[1] ? n("variable", p[0]) : `Variables #${p[0]}..#${p[1]}`;
      return `${target} ${OPS[p[2]] ?? "?"} ${describeVarOperand(p, n)}`;
    }
    case 123: return `Self Switch ${p[0]} = ${onoff(p[1])}`;
    case 124: return p[0] === 0 ? `Start Timer ${p[1]} sec` : "Stop Timer";
    case 125: return `Gold ${sign(p[0])} ${operand(n, p[1], p[2])}`;
    case 126: return `${n("item", p[0])} ${sign(p[1])} ${operand(n, p[2], p[3])}`;
    case 127: return `${n("weapon", p[0])} ${sign(p[1])} ${operand(n, p[2], p[3])}${p[4] ? " (incl. equipped)" : ""}`;
    case 128: return `${n("armor", p[0])} ${sign(p[1])} ${operand(n, p[2], p[3])}${p[4] ? " (incl. equipped)" : ""}`;
    case 129: return `${p[1] === 0 ? "Add" : "Remove"} Party Member ${n("actor", p[0])}${p[1] === 0 && p[2] ? " (initialize)" : ""}`;
    case 132: return `Change Battle BGM: ${aud(p[0])}`;
    case 133: return `Change Victory ME: ${aud(p[0])}`;
    case 134: return `Save Access: ${p[0] === 0 ? "disable" : "enable"}`;
    case 135: return `Menu Access: ${p[0] === 0 ? "disable" : "enable"}`;
    case 136: return `Encounters: ${p[0] === 0 ? "disable" : "enable"}`;
    case 137: return `Formation Access: ${p[0] === 0 ? "disable" : "enable"}`;
    case 138: return `Change Window Color ${JSON.stringify(p[0])}`;
    case 139: return `Change Defeat ME: ${aud(p[0])}`;
    case 140: return `Change ${VEHICLES[p[0]]} BGM: ${aud(p[1])}`;
    case 201: {
      const fade = ["black", "white", "none"][p[5]] ?? p[5];
      return p[0] === 0
        ? `Transfer Player -> ${n("map", p[1])} (${p[2]},${p[3]}) dir ${DIRS[p[4]] ?? p[4]}, fade ${fade}`
        : `Transfer Player -> map in ${n("variable", p[1])}, x in ${n("variable", p[2])}, y in ${n("variable", p[3])}, dir ${DIRS[p[4]] ?? p[4]}, fade ${fade}`;
    }
    case 202:
      return p[1] === 0
        ? `Set ${VEHICLES[p[0]]} Location -> ${n("map", p[2])} (${p[3]},${p[4]})`
        : `Set ${VEHICLES[p[0]]} Location -> map/x/y in variables #${p[2]}/#${p[3]}/#${p[4]}`;
    case 203: {
      const dir = p[4] > 0 ? `, dir ${DIRS[p[4]] ?? p[4]}` : "";
      if (p[1] === 0) return `Set ${charName(p[0])} Location -> (${p[2]},${p[3]})${dir}`;
      if (p[1] === 1) return `Set ${charName(p[0])} Location -> x in ${n("variable", p[2])}, y in ${n("variable", p[3])}${dir}`;
      return `Exchange ${charName(p[0])} with ${charName(p[2])}${dir}`;
    }
    case 204: return `Scroll Map ${DIRS[p[0]] ?? p[0]} ${p[1]} tiles, speed ${p[2]}${p[3] ? ", wait" : ""}`;
    case 205: {
      const r = p[1] || {};
      const flags = [r.repeat && "repeat", r.skippable && "skippable", r.wait && "wait"].filter(Boolean).join(", ");
      return `Set Movement Route: ${charName(p[0])}${flags ? ` (${flags})` : ""}`;
    }
    case 505: return `│ ${describeMoveCommand(p[0] || {})}`;
    case 206: return "Get on/off Vehicle";
    case 211: return `Player Transparency ${onoff(p[0])}`;
    case 212: return `Show Animation ${n("animation", p[1])} on ${charName(p[0])}${p[2] ? " (wait)" : ""}`;
    case 213: return `Show Balloon #${p[1]} on ${charName(p[0])}${p[2] ? " (wait)" : ""}`;
    case 214: return "Erase Event";
    case 216: return `${p[0] === 0 ? "Show" : "Hide"} Followers`;
    case 217: return "Gather Followers";
    case 221: return "Fadeout Screen";
    case 222: return "Fadein Screen";
    case 223: return `Tint Screen ${JSON.stringify(p[0])}, ${p[1]} frames${p[2] ? " (wait)" : ""}`;
    case 224: return `Flash Screen ${JSON.stringify(p[0])}, ${p[1]} frames${p[2] ? " (wait)" : ""}`;
    case 225: return `Shake Screen power ${p[0]}, speed ${p[1]}, ${p[2]} frames${p[3] ? " (wait)" : ""}`;
    case 230: return `Wait ${p[0]} frames`;
    case 231: return `Show Picture #${p[0]} ${q(p[1])} origin ${p[2] === 0 ? "upper-left" : "center"} at ${p[3] === 0 ? `(${p[4]},${p[5]})` : `variables (#${p[4]},#${p[5]})`} scale ${p[6]}%x${p[7]}% opacity ${p[8]} blend ${p[9]}`;
    case 232: return `Move Picture #${p[0]} origin ${p[2] === 0 ? "upper-left" : "center"} to ${p[3] === 0 ? `(${p[4]},${p[5]})` : `variables (#${p[4]},#${p[5]})`} scale ${p[6]}%x${p[7]}% opacity ${p[8]} blend ${p[9]}, ${p[10]} frames${p[11] ? " (wait)" : ""}${p[12] ? `, easing ${p[12]}` : ""}`;
    case 233: return `Rotate Picture #${p[0]} speed ${p[1]}`;
    case 234: return `Tint Picture #${p[0]} ${JSON.stringify(p[1])}, ${p[2]} frames${p[3] ? " (wait)" : ""}`;
    case 235: return `Erase Picture #${p[0]}`;
    case 236: return `Weather ${p[0]} power ${p[1]}, ${p[2]} frames${p[3] ? " (wait)" : ""}`;
    case 241: return `Play BGM ${aud(p[0])}`;
    case 242: return `Fadeout BGM ${p[0]} sec`;
    case 243: return "Save BGM";
    case 244: return "Replay BGM";
    case 245: return `Play BGS ${aud(p[0])}`;
    case 246: return `Fadeout BGS ${p[0]} sec`;
    case 249: return `Play ME ${aud(p[0])}`;
    case 250: return `Play SE ${aud(p[0])}`;
    case 251: return "Stop SE";
    case 261: return `Play Movie ${q(p[0])}`;
    case 281: return `Map Name Display ${onoff(p[0])}`;
    case 282: return `Change Tileset ${n("tileset", p[0])}`;
    case 283: return `Change Battle Background ${q(p[0])} / ${q(p[1])}`;
    case 284: return `Change Parallax ${q(p[0])}${p[1] ? ` loopX ${p[3]}` : ""}${p[2] ? ` loopY ${p[4]}` : ""}`;
    case 285: {
      const info = ["terrain tag", "event id", "tile id L1", "tile id L2", "tile id L3", "tile id L4", "region id"][p[1]] ?? p[1];
      const where = p[2] === 0 ? `(${p[3]},${p[4]})` : p[2] === 1 ? `variables (#${p[3]},#${p[4]})` : charName(p[3]);
      return `${n("variable", p[0])} = ${info} at ${where}`;
    }
    case 301: {
      const who = p[0] === 0 ? n("troop", p[1]) : p[0] === 1 ? `troop id in ${n("variable", p[1])}` : "random encounter";
      return `Battle Processing: ${who}${p[2] ? ", can escape" : ""}${p[3] ? ", can lose" : ""}`;
    }
    case 601: return "If Win";
    case 602: return "If Escape";
    case 603: return "If Lose";
    case 604: return "End Battle Result";
    case 302: case 605: {
      const kind = ["item", "weapon", "armor"][p[0]] || "item";
      const price = p[2] === 0 ? "standard price" : `price ${p[3]}`;
      return cmd.code === 302
        ? `Shop Processing${p[4] ? " (purchase only)" : ""}: ${n(kind, p[1])} (${price})`
        : `│ ${n(kind, p[1])} (${price})`;
    }
    case 303: return `Name Input ${n("actor", p[0])} (${p[1]} chars)`;
    case 311: return `HP of ${actorExName(n, p[0], p[1])} ${sign(p[2])} ${operand(n, p[3], p[4])}${p[5] ? " (allow death)" : ""}`;
    case 312: return `MP of ${actorExName(n, p[0], p[1])} ${sign(p[2])} ${operand(n, p[3], p[4])}`;
    case 326: return `TP of ${actorExName(n, p[0], p[1])} ${sign(p[2])} ${operand(n, p[3], p[4])}`;
    case 313: return `${p[2] === 0 ? "Add" : "Remove"} ${n("state", p[3])} ${p[2] === 0 ? "to" : "from"} ${actorExName(n, p[0], p[1])}`;
    case 314: return `Recover All: ${actorExName(n, p[0], p[1])}`;
    case 315: return `EXP of ${actorExName(n, p[0], p[1])} ${sign(p[2])} ${operand(n, p[3], p[4])}${p[5] ? " (show level up)" : ""}`;
    case 316: return `Level of ${actorExName(n, p[0], p[1])} ${sign(p[2])} ${operand(n, p[3], p[4])}${p[5] ? " (show level up)" : ""}`;
    case 317: return `${PARAM_NAMES[p[2]] ?? "?"} of ${actorExName(n, p[0], p[1])} ${sign(p[3])} ${operand(n, p[4], p[5])}`;
    case 318: return `${actorExName(n, p[0], p[1])} ${p[2] === 0 ? "learns" : "forgets"} ${n("skill", p[3])}`;
    case 319: return `Change Equipment of ${n("actor", p[0])}: slot type ${p[1]} = ${p[2] === 0 ? "(none)" : n(p[1] === 1 ? "weapon" : "armor", p[2])}`;
    case 320: return `Change Name of ${n("actor", p[0])} to ${q(p[1])}`;
    case 321: return `Change Class of ${n("actor", p[0])} to ${n("class", p[1])}${p[2] ? " (keep EXP)" : ""}`;
    case 322: return `Change Images of ${n("actor", p[0])}: character ${p[1]}[${p[2]}], face ${p[3]}[${p[4]}], battler ${q(p[5])}`;
    case 323: return `Change ${VEHICLES[p[0]]} Image ${p[1]}[${p[2]}]`;
    case 324: return `Change Nickname of ${n("actor", p[0])} to ${q(p[1])}`;
    case 325: return `Change Profile of ${n("actor", p[0])} to ${q(p[1])}`;
    case 331: return `HP of ${enemyName(p[0])} ${sign(p[1])} ${operand(n, p[2], p[3])}${p[4] ? " (allow death)" : ""}`;
    case 332: return `MP of ${enemyName(p[0])} ${sign(p[1])} ${operand(n, p[2], p[3])}`;
    case 342: return `TP of ${enemyName(p[0])} ${sign(p[1])} ${operand(n, p[2], p[3])}`;
    case 333: return `${p[1] === 0 ? "Add" : "Remove"} ${n("state", p[2])} ${p[1] === 0 ? "to" : "from"} ${enemyName(p[0])}`;
    case 334: return `Recover All: ${enemyName(p[0])}`;
    case 335: return `Enemy Appear: ${enemyName(p[0])}`;
    case 336: return `Transform ${enemyName(p[0])} into ${n("enemy", p[1])}`;
    case 337: return `Show Battle Animation ${n("animation", p[1])} on ${p[2] ? "Entire Troop" : enemyName(p[0])}`;
    case 339: return `Force Action: ${p[0] === 0 ? enemyName(p[1]) : n("actor", p[1])} uses ${n("skill", p[2])} on target ${p[3] === -2 ? "last" : p[3] === -1 ? "random" : p[3] + 1}`;
    case 340: return "Abort Battle";
    case 351: return "Open Menu Screen";
    case 352: return "Open Save Screen";
    case 353: return "Game Over";
    case 354: return "Return to Title Screen";
    case 355: return `Script: ${p[0]}`;
    case 655: return `│ ${p[0]}`;
    case 356: return `Plugin Command (MV style): ${p[0]}`;
    case 357: {
      const args = p[3] && Object.keys(p[3]).length ? " " + JSON.stringify(p[3]) : "";
      return `Plugin Command ${p[0]}.${p[1]}${args}`;
    }
    case 657: return `│ ${p[0]}`;
    default: return `${spec.name} ${JSON.stringify(p)}`;
  }
}
