// EventBuilder: write event logic as nested calls and get a correct command list.
//
// The builder owns everything that is easy to get wrong by hand: indent levels,
// the code-0 terminator after every block, 401/405/408/655/505/605/657
// continuation lines, and the 404/412/413/604 closers.
//
//   const list = new EventBuilder()
//     .text("Hello!\nSecond line", { name: "Mira", face: ["Actor1", 0] })
//     .choices(["Yes", "No"], {
//       0: b => b.switch(12, true),
//       1: b => b.text("Maybe later."),
//     })
//     .build();

import { RmmzError } from "./project.mjs";

const cmd = (code, indent, parameters = []) => ({ code, indent, parameters });
const audio = (a, defaults = {}) => {
  if (typeof a === "string") return { name: a, volume: defaults.volume ?? 90, pitch: 100, pan: 0 };
  return { name: a?.name ?? "", volume: a?.volume ?? defaults.volume ?? 90, pitch: a?.pitch ?? 100, pan: a?.pan ?? 0 };
};
const DIR = { retain: 0, down: 2, left: 4, right: 6, up: 8 };
const dir = d => (typeof d === "number" ? d : DIR[String(d ?? "retain").toLowerCase()] ?? 0);
const OPS = { "=": 0, set: 0, "+=": 1, add: 1, "-=": 2, sub: 2, "*=": 3, mul: 3, "/=": 4, div: 4, "%=": 5, mod: 5 };
const CMP = { "==": 0, "=": 0, ">=": 1, "<=": 2, ">": 3, "<": 4, "!=": 5 };
const charId = c => (c === "player" ? -1 : c === "this" || c === undefined ? 0 : c);
const BG = { window: 0, dim: 1, transparent: 2 };
const POS = { top: 0, middle: 1, bottom: 2 };
const HPOS = { left: 0, middle: 1, right: 2 };
const pick = (table, v, fallback) => (typeof v === "number" ? v : table[v] ?? fallback);

/** Conditions for EventBuilder#if. Each returns the parameters of command 111. */
export const cond = {
  switch: (id, on = true) => [0, id, on ? 0 : 1],
  /** cond.variable(5, ">=", 10) or cond.variable(5, "==", { variable: 6 }) */
  variable: (id, op, value) => {
    if (!(op in CMP)) throw new RmmzError(`cond.variable: unknown operator "${op}". Use == >= <= > < !=`);
    const isVar = value && typeof value === "object";
    return [1, id, isVar ? 1 : 0, isVar ? value.variable : value, CMP[op]];
  },
  selfSwitch: (letter, on = true) => [2, String(letter).toUpperCase(), on ? 0 : 1],
  timer: (op, seconds) => [3, seconds, op === ">=" ? 0 : 1],
  actorInParty: actorId => [4, actorId, 0],
  actorName: (actorId, name) => [4, actorId, 1, name],
  actorClass: (actorId, classId) => [4, actorId, 2, classId],
  actorSkill: (actorId, skillId) => [4, actorId, 3, skillId],
  actorWeapon: (actorId, weaponId) => [4, actorId, 4, weaponId],
  actorArmor: (actorId, armorId) => [4, actorId, 5, armorId],
  actorState: (actorId, stateId) => [4, actorId, 6, stateId],
  enemyAppeared: index => [5, index, 0],
  enemyState: (index, stateId) => [5, index, 1, stateId],
  facing: (character, direction) => [6, charId(character), dir(direction)],
  gold: (op, amount) => [7, amount, { ">=": 0, "<=": 1, "<": 2 }[op] ?? 0],
  hasItem: itemId => [8, itemId],
  hasWeapon: (weaponId, includeEquip = false) => [9, weaponId, includeEquip],
  hasArmor: (armorId, includeEquip = false) => [10, armorId, includeEquip],
  /** button: "ok" | "cancel" | "shift" | "down" | "left" | "right" | "up" | "pageup" | "pagedown" */
  button: (name, how = "pressed") => [11, name, { pressed: 0, triggered: 1, repeated: 2 }[how] ?? 0],
  script: code => [12, code],
  inVehicle: vehicle => [13, { boat: 0, ship: 1, airship: 2 }[vehicle] ?? vehicle],
};

/** Movement route steps for EventBuilder#moveRoute and event pages. */
export const move = {
  down: () => ({ code: 1, parameters: [] }), left: () => ({ code: 2, parameters: [] }),
  right: () => ({ code: 3, parameters: [] }), up: () => ({ code: 4, parameters: [] }),
  lowerLeft: () => ({ code: 5, parameters: [] }), lowerRight: () => ({ code: 6, parameters: [] }),
  upperLeft: () => ({ code: 7, parameters: [] }), upperRight: () => ({ code: 8, parameters: [] }),
  random: () => ({ code: 9, parameters: [] }), towardPlayer: () => ({ code: 10, parameters: [] }),
  awayFromPlayer: () => ({ code: 11, parameters: [] }), forward: () => ({ code: 12, parameters: [] }),
  backward: () => ({ code: 13, parameters: [] }),
  jump: (dx, dy) => ({ code: 14, parameters: [dx, dy] }),
  wait: frames => ({ code: 15, parameters: [frames] }),
  turnDown: () => ({ code: 16, parameters: [] }), turnLeft: () => ({ code: 17, parameters: [] }),
  turnRight: () => ({ code: 18, parameters: [] }), turnUp: () => ({ code: 19, parameters: [] }),
  turn90Right: () => ({ code: 20, parameters: [] }), turn90Left: () => ({ code: 21, parameters: [] }),
  turn180: () => ({ code: 22, parameters: [] }), turnRandom: () => ({ code: 24, parameters: [] }),
  turnTowardPlayer: () => ({ code: 25, parameters: [] }), turnAwayFromPlayer: () => ({ code: 26, parameters: [] }),
  switchOn: id => ({ code: 27, parameters: [id] }), switchOff: id => ({ code: 28, parameters: [id] }),
  speed: n => ({ code: 29, parameters: [n] }), frequency: n => ({ code: 30, parameters: [n] }),
  walkAnime: on => ({ code: on ? 31 : 32, parameters: [] }), stepAnime: on => ({ code: on ? 33 : 34, parameters: [] }),
  directionFix: on => ({ code: on ? 35 : 36, parameters: [] }), through: on => ({ code: on ? 37 : 38, parameters: [] }),
  transparent: on => ({ code: on ? 39 : 40, parameters: [] }),
  image: (characterName, characterIndex = 0) => ({ code: 41, parameters: [characterName, characterIndex] }),
  opacity: n => ({ code: 42, parameters: [n] }), blendMode: n => ({ code: 43, parameters: [n] }),
  se: a => ({ code: 44, parameters: [audio(a)] }),
  script: code => ({ code: 45, parameters: [code] }),
  /** repeat a step n times: ...move.times(3, move.up()) */
  times: (n, step) => Array.from({ length: n }, () => ({ code: step.code, parameters: [...step.parameters] })),
};

/** Build the {list, repeat, skippable, wait} object used by routes. */
export function route(steps, { repeat = false, skippable = false, wait = true } = {}) {
  const list = steps.flat().map(s => ({ code: s.code, parameters: s.parameters || [] }));
  if (!list.length || list[list.length - 1].code !== 0) list.push({ code: 0, parameters: [] });
  return { list, repeat, skippable, wait };
}

export class EventBuilder {
  constructor(indent = 0) {
    this._indent = indent;
    this._list = [];
  }

  /** Finished list, terminated. Only call on the top-level builder. */
  build() {
    return [...this._list, cmd(0, this._indent)];
  }

  _push(code, parameters = []) {
    this._list.push(cmd(code, this._indent, parameters));
    return this;
  }

  _block(fn) {
    const child = new EventBuilder(this._indent + 1);
    if (fn) fn(child);
    this._list.push(...child._list, cmd(0, this._indent + 1));
    return this;
  }

  /** Append already-built commands (for example from another list), re-indented. */
  raw(commands) {
    const arr = Array.isArray(commands) ? commands : [commands];
    for (const c of arr) {
      if (c.code === 0 && c === arr[arr.length - 1] && (c.indent | 0) === 0) continue; // drop a trailing terminator
      this._list.push(cmd(c.code, this._indent + (c.indent | 0), c.parameters ?? []));
    }
    return this;
  }

  // ---- messages ----------------------------------------------------------

  /**
   * Show Text. `text` may contain newlines; each message window holds 4 lines, so
   * longer text is split into consecutive windows that share the same settings.
   * opts: { name, face: [faceName, faceIndex], background: "window"|"dim"|"transparent",
   *         position: "top"|"middle"|"bottom", linesPerWindow: 4 }
   */
  text(text, opts = {}) {
    const lines = Array.isArray(text) ? text : String(text).split("\n");
    const per = opts.linesPerWindow ?? 4;
    const face = opts.face || ["", 0];
    for (let i = 0; i < lines.length || i === 0; i += per) {
      this._push(101, [face[0] ?? "", face[1] ?? 0, pick(BG, opts.background, 0), pick(POS, opts.position, 2), opts.name ?? ""]);
      for (const line of lines.slice(i, i + per)) this._push(401, [line]);
    }
    return this;
  }

  /**
   * Show Choices. `branches` maps a choice index (or "cancel") to a function that
   * fills that branch; missing branches are left empty.
   * opts: { cancel: "branch" | "disallow" | index, default: index | "none",
   *         position: "left"|"middle"|"right", background }
   */
  choices(labels, branches = {}, opts = {}) {
    if (!Array.isArray(labels) || !labels.length) throw new RmmzError("choices(): give at least one label.");
    if (labels.length > 6) throw new RmmzError("choices(): the editor allows at most 6 choices.");
    const hasCancelBranch = typeof branches.cancel === "function";
    let cancel = opts.cancel ?? (hasCancelBranch ? "branch" : -1);
    cancel = cancel === "branch" ? -2 : cancel === "disallow" ? -1 : cancel;
    const def = opts.default === "none" ? -1 : opts.default ?? 0;
    this._push(102, [labels.slice(), cancel, def, pick(HPOS, opts.position, 2), pick(BG, opts.background, 0)]);
    labels.forEach((label, i) => {
      this._push(402, [i, label]);
      this._block(branches[i]);
    });
    if (cancel === -2) {
      this._push(403, [6, null]);
      this._block(branches.cancel);
    }
    return this._push(404);
  }

  inputNumber(variableId, digits = 1) { return this._push(103, [variableId, digits]); }
  /** itemType: 1 regular, 2 key, 3 hidden A, 4 hidden B */
  selectItem(variableId, itemType = 2) { return this._push(104, [variableId, itemType]); }

  scrollingText(text, { speed = 2, noFastForward = false } = {}) {
    this._push(105, [speed, noFastForward]);
    for (const line of String(text).split("\n")) this._push(405, [line]);
    return this;
  }

  comment(text) {
    const lines = String(text).split("\n");
    this._push(108, [lines[0]]);
    for (const line of lines.slice(1)) this._push(408, [line]);
    return this;
  }

  // ---- flow --------------------------------------------------------------

  /** if(cond.switch(3), b => ..., b => ...) — the else function is optional. */
  if(condition, thenFn, elseFn) {
    if (!Array.isArray(condition)) throw new RmmzError("if(): first argument must be a condition built with `cond.*`.");
    this._push(111, condition);
    this._block(thenFn);
    if (elseFn) {
      this._push(411);
      this._block(elseFn);
    }
    return this._push(412);
  }

  loop(fn) {
    this._push(112);
    this._block(fn);
    return this._push(413);
  }

  breakLoop() { return this._push(113); }
  exit() { return this._push(115); }
  commonEvent(id) { return this._push(117, [id]); }
  label(name) { return this._push(118, [name]); }
  jumpToLabel(name) { return this._push(119, [name]); }

  // ---- game progression --------------------------------------------------

  /** switch(5, true) or switch([5, 8], false) for a range */
  switch(id, on = true) {
    const [a, b] = Array.isArray(id) ? id : [id, id];
    return this._push(121, [a, b, on ? 0 : 1]);
  }

  /**
   * variable(5, "=", 10)               constant
   * variable(5, "+=", { variable: 6 }) another variable
   * variable(5, "=", { random: [1, 6] })
   * variable(5, "=", { script: "$gameParty.gold()" })
   * variable(5, "=", { gameData: [type, a, b] })   raw game-data operand
   * `id` may be [start, end].
   */
  variable(id, op, value) {
    const [a, b] = Array.isArray(id) ? id : [id, id];
    if (!(op in OPS)) throw new RmmzError(`variable(): unknown operation "${op}". Use = += -= *= /= %=`);
    const o = OPS[op];
    if (value && typeof value === "object") {
      if ("variable" in value) return this._push(122, [a, b, o, 1, value.variable]);
      if ("random" in value) return this._push(122, [a, b, o, 2, value.random[0], value.random[1]]);
      if ("gameData" in value) return this._push(122, [a, b, o, 3, ...value.gameData]);
      if ("script" in value) return this._push(122, [a, b, o, 4, value.script]);
      throw new RmmzError("variable(): value object must have one of variable, random, gameData, script.");
    }
    return this._push(122, [a, b, o, 0, value]);
  }

  selfSwitch(letter, on = true) { return this._push(123, [String(letter).toUpperCase(), on ? 0 : 1]); }
  /** Self switch of another event (the event command only reaches "this event"). */
  selfSwitchOf(mapId, eventId, letter, on = true) {
    return this.script(`$gameSelfSwitches.setValue([${Number(mapId)}, ${Number(eventId)}, "${String(letter).toUpperCase()}"], ${on ? "true" : "false"});`);
  }
  timerStart(seconds) { return this._push(124, [0, seconds]); }
  timerStop() { return this._push(124, [1, 0]); }

  _amount(n) {
    // number or {variable: id}; negative numbers mean "decrease"
    if (n && typeof n === "object") return [n.decrease ? 1 : 0, 1, n.variable];
    return [n < 0 ? 1 : 0, 0, Math.abs(n)];
  }
  gold(amount) { return this._push(125, this._amount(amount)); }
  item(itemId, amount = 1) { return this._push(126, [itemId, ...this._amount(amount)]); }
  weapon(weaponId, amount = 1, includeEquip = false) { return this._push(127, [weaponId, ...this._amount(amount), includeEquip]); }
  armor(armorId, amount = 1, includeEquip = false) { return this._push(128, [armorId, ...this._amount(amount), includeEquip]); }
  partyAdd(actorId, initialize = false) { return this._push(129, [actorId, 0, initialize]); }
  partyRemove(actorId) { return this._push(129, [actorId, 1, false]); }

  // ---- movement ----------------------------------------------------------

  /** transfer(mapId, x, y, { direction: "up", fade: "black"|"white"|"none" }) */
  transfer(mapId, x, y, { direction = "retain", fade = "black" } = {}) {
    return this._push(201, [0, mapId, x, y, dir(direction), { black: 0, white: 1, none: 2 }[fade] ?? 0]);
  }
  transferByVariables(mapVar, xVar, yVar, { direction = "retain", fade = "black" } = {}) {
    return this._push(201, [1, mapVar, xVar, yVar, dir(direction), { black: 0, white: 1, none: 2 }[fade] ?? 0]);
  }
  setEventLocation(character, x, y, direction = "retain") { return this._push(203, [charId(character), 0, x, y, dir(direction)]); }
  scrollMap(direction, distance, speed = 4, wait = false) { return this._push(204, [dir(direction), distance, speed, wait]); }

  /**
   * moveRoute("player" | "this" | eventId, [move.up(), move.wait(30)], { wait: true })
   */
  moveRoute(character, steps, opts = {}) {
    const r = route(steps, opts);
    this._push(205, [charId(character), r]);
    for (const step of r.list) if (step.code !== 0) this._push(505, [step]);
    return this;
  }

  transparency(on) { return this._push(211, [on ? 0 : 1]); }
  animation(character, animationId, wait = false) { return this._push(212, [charId(character), animationId, wait]); }
  balloon(character, balloonId, wait = false) { return this._push(213, [charId(character), balloonId, wait]); }
  eraseEvent() { return this._push(214); }
  followers(show) { return this._push(216, [show ? 0 : 1]); }
  gatherFollowers() { return this._push(217); }

  // ---- screen, timing, pictures -----------------------------------------

  fadeOut() { return this._push(221); }
  fadeIn() { return this._push(222); }
  tint(tone, duration = 60, wait = true) { return this._push(223, [tone, duration, wait]); }
  flash(color, duration = 60, wait = true) { return this._push(224, [color, duration, wait]); }
  shake(power = 5, speed = 5, duration = 60, wait = true) { return this._push(225, [power, speed, duration, wait]); }
  wait(frames) { return this._push(230, [frames]); }

  /** showPicture(1, "name", { x, y, origin: "center", scale: [100,100], opacity: 255, blend: 0 }) */
  showPicture(id, name, o = {}) {
    const s = o.scale ?? [100, 100];
    return this._push(231, [id, name, o.origin === "center" ? 1 : 0, 0, o.x ?? 0, o.y ?? 0, s[0], s[1], o.opacity ?? 255, o.blend ?? 0]);
  }
  movePicture(id, o = {}) {
    const s = o.scale ?? [100, 100];
    return this._push(232, [id, 0, o.origin === "center" ? 1 : 0, 0, o.x ?? 0, o.y ?? 0, s[0], s[1], o.opacity ?? 255, o.blend ?? 0, o.duration ?? 60, o.wait ?? true, o.easing ?? 0]);
  }
  rotatePicture(id, speed) { return this._push(233, [id, speed]); }
  tintPicture(id, tone, duration = 60, wait = true) { return this._push(234, [id, tone, duration, wait]); }
  erasePicture(id) { return this._push(235, [id]); }
  weather(type, power = 5, duration = 60, wait = false) { return this._push(236, [type, power, duration, wait]); }

  // ---- audio -------------------------------------------------------------

  bgm(a) { return this._push(241, [audio(a)]); }
  fadeOutBgm(seconds) { return this._push(242, [seconds]); }
  saveBgm() { return this._push(243); }
  replayBgm() { return this._push(244); }
  bgs(a) { return this._push(245, [audio(a)]); }
  fadeOutBgs(seconds) { return this._push(246, [seconds]); }
  me(a) { return this._push(249, [audio(a)]); }
  se(a) { return this._push(250, [audio(a)]); }
  stopSe() { return this._push(251); }
  movie(name) { return this._push(261, [name]); }

  // ---- scenes ------------------------------------------------------------

  /**
   * battle(troopId, { canEscape, canLose, win: b=>, escape: b=>, lose: b=> })
   * Result branches are generated when canEscape or canLose is set, as the editor does.
   */
  battle(troopId, o = {}) {
    const canEscape = !!(o.canEscape ?? o.escape);
    const canLose = !!(o.canLose ?? o.lose);
    const designation = troopId === "random" ? 2 : troopId && typeof troopId === "object" ? 1 : 0;
    const id = designation === 1 ? troopId.variable : designation === 2 ? 0 : troopId;
    this._push(301, [designation, id, canEscape, canLose]);
    if (canEscape || canLose) {
      this._push(601);
      this._block(o.win);
      if (canEscape) {
        this._push(602);
        this._block(o.escape);
      }
      if (canLose) {
        this._push(603);
        this._block(o.lose);
      }
      this._push(604);
    }
    return this;
  }

  /** shop([{item: 1}, {weapon: 2, price: 500}, {armor: 3}], { purchaseOnly }) */
  shop(goods, { purchaseOnly = false } = {}) {
    if (!goods.length) throw new RmmzError("shop(): give at least one good.");
    const rows = goods.map(g => {
      const type = "weapon" in g ? 1 : "armor" in g ? 2 : 0;
      const id = g.item ?? g.weapon ?? g.armor;
      return [type, id, g.price === undefined ? 0 : 1, g.price ?? 0];
    });
    this._push(302, [...rows[0], purchaseOnly]);
    for (const r of rows.slice(1)) this._push(605, r);
    return this;
  }

  nameInput(actorId, maxChars = 8) { return this._push(303, [actorId, maxChars]); }
  openMenu() { return this._push(351); }
  openSave() { return this._push(352); }
  gameOver() { return this._push(353); }
  returnToTitle() { return this._push(354); }

  // ---- actors ------------------------------------------------------------

  _actor(a) {
    // 0 or "party" = entire party; {variable: id} = actor id held in a variable
    if (a === "party") return [0, 0];
    if (a && typeof a === "object") return [1, a.variable];
    return [0, a];
  }
  changeHp(actor, amount, allowDeath = false) { return this._push(311, [...this._actor(actor), ...this._amount(amount), allowDeath]); }
  changeMp(actor, amount) { return this._push(312, [...this._actor(actor), ...this._amount(amount)]); }
  changeTp(actor, amount) { return this._push(326, [...this._actor(actor), ...this._amount(amount)]); }
  addState(actor, stateId) { return this._push(313, [...this._actor(actor), 0, stateId]); }
  removeState(actor, stateId) { return this._push(313, [...this._actor(actor), 1, stateId]); }
  recoverAll(actor = "party") { return this._push(314, this._actor(actor)); }
  changeExp(actor, amount, showLevelUp = false) { return this._push(315, [...this._actor(actor), ...this._amount(amount), showLevelUp]); }
  changeLevel(actor, amount, showLevelUp = false) { return this._push(316, [...this._actor(actor), ...this._amount(amount), showLevelUp]); }
  learnSkill(actor, skillId) { return this._push(318, [...this._actor(actor), 0, skillId]); }
  forgetSkill(actor, skillId) { return this._push(318, [...this._actor(actor), 1, skillId]); }
  changeEquipment(actorId, equipTypeId, itemId) { return this._push(319, [actorId, equipTypeId, itemId]); }
  changeName(actorId, name) { return this._push(320, [actorId, name]); }
  changeClass(actorId, classId, keepExp = false) { return this._push(321, [actorId, classId, keepExp]); }

  // ---- system ------------------------------------------------------------

  saveAccess(enabled) { return this._push(134, [enabled ? 1 : 0]); }
  menuAccess(enabled) { return this._push(135, [enabled ? 1 : 0]); }
  encounters(enabled) { return this._push(136, [enabled ? 1 : 0]); }
  formationAccess(enabled) { return this._push(137, [enabled ? 1 : 0]); }
  mapNameDisplay(on) { return this._push(281, [on ? 0 : 1]); }
  changeTileset(tilesetId) { return this._push(282, [tilesetId]); }

  // ---- advanced ----------------------------------------------------------

  /** Multi-line script; the first line goes in 355 and the rest in 655. */
  script(code) {
    const lines = String(code).split("\n");
    this._push(355, [lines[0]]);
    for (const line of lines.slice(1)) this._push(655, [line]);
    return this;
  }

  /**
   * MZ plugin command. `args` values are stored as strings, exactly as the editor
   * does (objects and arrays are JSON-encoded). `display` is the text the editor
   * shows for the command; pass the plugin's @text if you know it.
   */
  pluginCommand(plugin, command, args = {}, display) {
    const stored = {};
    for (const [k, v] of Object.entries(args)) stored[k] = typeof v === "string" ? v : typeof v === "object" && v !== null ? JSON.stringify(v) : String(v);
    this._push(357, [plugin, command, display ?? command, stored]);
    for (const [k, v] of Object.entries(stored)) this._push(657, [`${k} = ${v}`]);
    return this;
  }
}

// ---------------------------------------------------------------------------
// Events and pages
// ---------------------------------------------------------------------------

const TRIGGER = { action: 0, playerTouch: 1, eventTouch: 2, autorun: 3, parallel: 4 };
const PRIORITY = { below: 0, same: 1, above: 2 };
const MOVE_TYPE = { fixed: 0, random: 1, approach: 2, custom: 3 };

function toList(list) {
  if (!list) return new EventBuilder().build();
  if (list instanceof EventBuilder) return list.build();
  if (typeof list === "function") {
    const b = new EventBuilder();
    list(b);
    return b.build();
  }
  // a raw array: an empty one means "no commands", which still needs its terminator
  if (Array.isArray(list) && !list.length) return new EventBuilder().build();
  return list;
}

/**
 * A map event page with the editor's defaults.
 * opts: {
 *   list: EventBuilder | b => ... | raw array,
 *   trigger: "action"|"playerTouch"|"eventTouch"|"autorun"|"parallel",
 *   priority: "below"|"same"|"above",
 *   image: { characterName, characterIndex, direction, pattern } | { tileId },
 *   conditions: { switch1, switch2, variable: [id, minValue], selfSwitch: "A", item, actor },
 *   moveType, moveSpeed, moveFrequency, moveRoute, walkAnime, stepAnime, directionFix, through
 * }
 */
export function page(opts = {}) {
  const c = opts.conditions || {};
  const img = opts.image || {};
  return {
    conditions: {
      actorId: c.actor ?? 1, actorValid: c.actor !== undefined,
      itemId: c.item ?? 1, itemValid: c.item !== undefined,
      selfSwitchCh: c.selfSwitch ? String(c.selfSwitch).toUpperCase() : "A", selfSwitchValid: c.selfSwitch !== undefined,
      switch1Id: c.switch1 ?? 1, switch1Valid: c.switch1 !== undefined,
      switch2Id: c.switch2 ?? 1, switch2Valid: c.switch2 !== undefined,
      variableId: c.variable ? c.variable[0] : 1, variableValid: c.variable !== undefined,
      variableValue: c.variable ? c.variable[1] : 0,
    },
    directionFix: opts.directionFix ?? false,
    image: {
      tileId: img.tileId ?? 0,
      characterName: img.characterName ?? "",
      direction: dir(img.direction ?? 2) || 2,
      pattern: img.pattern ?? 1,
      characterIndex: img.characterIndex ?? 0,
    },
    list: toList(opts.list),
    moveFrequency: opts.moveFrequency ?? 3,
    moveRoute: opts.moveRoute ?? { list: [{ code: 0, parameters: [] }], repeat: true, skippable: false, wait: false },
    moveSpeed: opts.moveSpeed ?? 3,
    moveType: pick(MOVE_TYPE, opts.moveType, 0),
    priorityType: pick(PRIORITY, opts.priority, opts.image && (img.characterName || img.tileId) ? 1 : 0),
    stepAnime: opts.stepAnime ?? false,
    through: opts.through ?? false,
    trigger: pick(TRIGGER, opts.trigger, 0),
    walkAnime: opts.walkAnime ?? true,
  };
}

/** A map event object (without id; Project helpers assign it). */
export function event({ name = "", note = "", x, y, pages }) {
  if (!Number.isInteger(x) || !Number.isInteger(y)) throw new RmmzError("event(): x and y must be integers.");
  const pg = (pages && pages.length ? pages : [{}]).map(p => (p && p.conditions && "switch1Valid" in p.conditions ? p : page(p)));
  return { id: 0, name, note, pages: pg, x, y };
}

export { toList };
