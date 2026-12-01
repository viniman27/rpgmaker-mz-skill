// Higher-level operations shared by the CLI and by `rmmz run` scripts:
// database rows, switch/variable names, list surgery, text export/import.

import { DB_FILES, KIND_LABEL, RmmzError, mapFileName } from "./project.mjs";
import { EventBuilder } from "./builder.mjs";
import { collectRefs, indexRefs } from "./refs.mjs";
import { getEvent } from "./maps.mjs";

// ---- database -------------------------------------------------------------

const DAMAGE = () => ({ critical: false, elementId: 0, formula: "0", type: 0, variance: 20 });
const TEMPLATES = {
  actor: () => ({ id: 0, battlerName: "", characterIndex: 0, characterName: "", classId: 1, equips: [0, 0, 0, 0, 0], faceIndex: 0, faceName: "", traits: [], initialLevel: 1, maxLevel: 99, name: "", nickname: "", note: "", profile: "" }),
  skill: () => ({ id: 0, animationId: 0, damage: DAMAGE(), description: "", effects: [], hitType: 0, iconIndex: 0, message1: "", message2: "", mpCost: 0, name: "", note: "", occasion: 0, repeats: 1, requiredWtypeId1: 0, requiredWtypeId2: 0, scope: 1, speed: 0, stypeId: 1, successRate: 100, tpCost: 0, tpGain: 0, messageType: 1 }),
  item: () => ({ id: 0, animationId: 0, consumable: true, damage: DAMAGE(), description: "", effects: [], hitType: 0, iconIndex: 0, itypeId: 1, name: "", note: "", occasion: 0, price: 0, repeats: 1, scope: 7, speed: 0, successRate: 100, tpGain: 0 }),
  weapon: () => ({ id: 0, animationId: 0, description: "", etypeId: 1, traits: [{ code: 31, dataId: 1, value: 0 }, { code: 22, dataId: 0, value: 0 }], iconIndex: 0, name: "", note: "", params: [0, 0, 0, 0, 0, 0, 0, 0], price: 0, wtypeId: 0 }),
  armor: () => ({ id: 0, atypeId: 0, description: "", etypeId: 2, traits: [{ code: 22, dataId: 1, value: 0 }], iconIndex: 0, name: "", note: "", params: [0, 0, 0, 0, 0, 0, 0, 0], price: 0 }),
  enemy: () => ({ id: 0, actions: [{ conditionParam1: 0, conditionParam2: 0, conditionType: 0, rating: 5, skillId: 1 }], battlerHue: 0, battlerName: "", dropItems: [{ dataId: 1, denominator: 1, kind: 0 }, { dataId: 1, denominator: 1, kind: 0 }, { dataId: 1, denominator: 1, kind: 0 }], exp: 0, traits: [{ code: 22, dataId: 0, value: 0.95 }, { code: 22, dataId: 1, value: 0.05 }, { code: 31, dataId: 1, value: 0 }], gold: 0, name: "", note: "", params: [100, 0, 10, 10, 10, 10, 10, 10] }),
  troop: () => ({ id: 0, members: [], name: "", pages: [{ conditions: { actorHp: 50, actorId: 1, actorValid: false, enemyHp: 50, enemyIndex: 0, enemyValid: false, switchId: 1, switchValid: false, turnA: 0, turnB: 0, turnEnding: false, turnValid: false }, list: [{ code: 0, indent: 0, parameters: [] }], span: 0 }] }),
  state: () => ({ id: 0, autoRemovalTiming: 0, chanceByDamage: 100, iconIndex: 0, maxTurns: 1, message1: "", message2: "", message3: "", message4: "", minTurns: 1, motion: 0, name: "", note: "", overlay: 0, priority: 50, releaseByDamage: false, removeAtBattleEnd: false, removeByDamage: false, removeByRestriction: false, removeByWalking: false, restriction: 0, stepsToRemove: 100, traits: [], messageType: 1 }),
  commonEvent: () => ({ id: 0, list: [{ code: 0, indent: 0, parameters: [] }], name: "", switchId: 1, trigger: 0 }),
};

export function dbRow(project, kind, id) {
  const row = project.table(kind)[id];
  if (!row) throw new RmmzError(`${KIND_LABEL[kind]} #${id} does not exist (max ${project.maxId(kind)}).`);
  return row;
}

function parsePath(p) {
  const parts = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let m;
  while ((m = re.exec(p))) parts.push(m[1] !== undefined ? m[1] : Number(m[2]));
  if (!parts.length) throw new RmmzError(`Empty field path "${p}".`);
  return parts;
}

export function getPath(obj, p) {
  let cur = obj;
  for (const key of parsePath(p)) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[key];
  }
  return cur;
}

/**
 * Set a field by path ("price", "damage.formula", "params[2]", "traits[0].value").
 * The path must already exist unless `create` is set: typos in field names would
 * otherwise add junk keys that the engine silently ignores.
 */
export function setPath(obj, p, value, { create = false } = {}) {
  const parts = parsePath(p);
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (cur[parts[i]] === undefined || cur[parts[i]] === null) throw new RmmzError(`Path "${p}": "${parts[i]}" does not exist.`);
    cur = cur[parts[i]];
  }
  const last = parts[parts.length - 1];
  if (!create && !(last in Object(cur)) && !(Array.isArray(cur) && typeof last === "number" && last === cur.length)) {
    throw new RmmzError(`Field "${p}" does not exist on this entry (existing fields: ${Object.keys(cur).join(", ")}). Pass --create to add it anyway.`);
  }
  const before = cur[last];
  if (!create && before !== undefined && before !== null && typeof before !== typeof value && !(Array.isArray(before) && Array.isArray(value))) {
    throw new RmmzError(`Field "${p}" holds a ${Array.isArray(before) ? "array" : typeof before} (${JSON.stringify(before).slice(0, 60)}) but the new value is a ${typeof value}. Pass --create to override the type check.`);
  }
  cur[last] = value;
  return before;
}

/** Parse a CLI value: JSON when it parses, otherwise the raw string. */
export function parseValue(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Append a new row. `from` clones an existing row; otherwise the editor's blank
 * template is used. `fields` is {path: value}. Returns the new id.
 */
export function dbAdd(project, kind, { from, fields = {} } = {}) {
  const table = project.table(kind);
  let row;
  if (from) row = structuredClone(dbRow(project, kind, from));
  else if (TEMPLATES[kind]) row = TEMPLATES[kind]();
  else throw new RmmzError(`No blank template for ${KIND_LABEL[kind] || kind}: pass --from <id> to clone an existing entry.`);
  if (!table.length) table.push(null);
  row.id = table.length;
  for (const [p, v] of Object.entries(fields)) setPath(row, p, v);
  table.push(row);
  project.markDirty(DB_FILES[kind]);
  return row.id;
}

// ---- switches and variables ----------------------------------------------

function nameArray(project, kind) {
  if (kind !== "switch" && kind !== "variable") throw new RmmzError("Only switches and variables have a name table.");
  return project.system[kind === "switch" ? "switches" : "variables"];
}

/** Name an id, growing the table when the id is past the current maximum. */
export function setName(project, kind, id, name) {
  const names = nameArray(project, kind);
  if (!Number.isInteger(id) || id < 1) throw new RmmzError(`Invalid ${kind} id ${id}.`);
  if (id > 9999) throw new RmmzError("The editor supports ids up to 9999.");
  while (names.length <= id) names.push("");
  names[id] = name;
  project.markDirty("System");
}

/**
 * Reserve a free id: the lowest one that has no name and is not referenced
 * anywhere. Reusing a named or referenced id is the classic way to make two
 * unrelated events fight over the same switch.
 */
export function allocate(project, kind, name, { refs, min = 1 } = {}) {
  const names = nameArray(project, kind);
  const used = (indexRefs(refs || collectRefs(project)).get(kind)) || new Map();
  const taken = names.findIndex((n, i) => i > 0 && n === name);
  if (name && taken > 0) throw new RmmzError(`${KIND_LABEL[kind]} #${taken} is already named "${name}". Use it, or pick a different name.`);
  let id = Math.max(1, min);
  while ((id < names.length && names[id] !== "") || used.has(id)) id++;
  setName(project, kind, id, name);
  return id;
}

export function usage(project, kind, refs) {
  const names = nameArray(project, kind);
  const byId = indexRefs(refs || collectRefs(project)).get(kind) || new Map();
  const rows = [];
  for (let id = 1; id < Math.max(names.length, ...[...byId.keys()].map(k => k + 1)); id++) {
    const list = byId.get(id) || [];
    rows.push({
      id, name: names[id] ?? "",
      reads: list.filter(r => r.access === "read").length,
      writes: list.filter(r => r.access === "write").length,
      outOfRange: id >= names.length,
    });
  }
  return rows;
}

// ---- command lists --------------------------------------------------------

/**
 * Resolve a list address to its owner object and array.
 *   { mapId, eventId, page }   map event page (page is 1-based)
 *   { commonEventId }
 *   { troopId, page }
 */
export function resolveList(project, where) {
  if (where.commonEventId !== undefined) {
    const ce = dbRow(project, "commonEvent", where.commonEventId);
    return { file: "CommonEvents", owner: ce, list: ce.list, label: `Common Event #${ce.id} "${ce.name}"` };
  }
  if (where.troopId !== undefined) {
    const troop = dbRow(project, "troop", where.troopId);
    const page = troop.pages[(where.page ?? 1) - 1];
    if (!page) throw new RmmzError(`Troop #${troop.id} has no page ${where.page} (it has ${troop.pages.length}).`);
    return { file: "Troops", owner: page, list: page.list, label: `Troop #${troop.id} "${troop.name}" page ${where.page ?? 1}` };
  }
  if (where.mapId !== undefined) {
    const map = project.map(where.mapId);
    const ev = getEvent(map, where.eventId, where.mapId);
    const page = ev.pages[(where.page ?? 1) - 1];
    if (!page) throw new RmmzError(`Map ${where.mapId} event #${ev.id} has no page ${where.page} (it has ${ev.pages.length}).`);
    return { file: mapFileName(where.mapId), owner: page, list: page.list, label: `Map ${where.mapId} event #${ev.id} "${ev.name}" page ${where.page ?? 1}` };
  }
  throw new RmmzError("List address must have mapId+eventId, commonEventId or troopId.");
}

function buildAt(indent, content) {
  if (typeof content === "function") {
    const b = new EventBuilder(indent);
    content(b);
    return b._list;
  }
  if (content instanceof EventBuilder) return content._list.map(c => ({ ...c, indent: c.indent + indent - content._indent }));
  // raw commands, authored relative to indent 0
  const arr = content.filter((c, i) => !(i === content.length - 1 && c.code === 0 && (c.indent | 0) === 0));
  return arr.map(c => ({ code: c.code, indent: (c.indent | 0) + indent, parameters: c.parameters ?? [] }));
}

/**
 * Insert commands before `index`, at the indent of the command currently there.
 * `content` is a function receiving an EventBuilder, a builder, or raw commands.
 * Returns how many commands were inserted.
 */
export function insertCommands(list, index, content) {
  if (index < 0 || index >= list.length) throw new RmmzError(`Index ${index} is outside the list (0..${list.length - 1}). To append, insert at the index of the final terminator (${list.length - 1}).`);
  const built = buildAt(list[index].indent, content);
  list.splice(index, 0, ...built);
  return built.length;
}

/** Append before the final terminator. */
export function appendCommands(list, content) {
  return insertCommands(list, list.length - 1, content);
}

/**
 * Remove commands [from, to] inclusive. The range must cover whole blocks: it has
 * to start and end at the same indent and never dip below it, otherwise the list
 * would be left with a dangling branch.
 */
export function removeCommands(list, from, to = from) {
  if (from < 0 || to >= list.length - 1 || from > to) throw new RmmzError(`Range ${from}..${to} is invalid (list has commands 0..${list.length - 2} plus the terminator).`);
  const base = list[from].indent;
  for (let i = from; i <= to; i++) if (list[i].indent < base) throw new RmmzError(`Range ${from}..${to} leaves its block at index ${i}; select a whole block.`);
  const after = list[to + 1];
  if (after && after.indent > base) throw new RmmzError(`Range ${from}..${to} cuts a block in the middle (index ${to + 1} is still inside it); extend the range to the block's end.`);
  return list.splice(from, to - from + 1);
}

export function replaceCommands(list, from, to, content) {
  removeCommands(list, from, to);
  return insertCommands(list, from, content);
}

/**
 * Move commands [from, to] (whole blocks, like remove) so they end up before the
 * command that is currently at index `before`. The moved commands are re-indented
 * to their new position.
 */
export function moveCommands(list, from, to, before) {
  if (before >= from && before <= to + 1) return 0; // already there
  if (before < 0 || before >= list.length) throw new RmmzError(`Destination index ${before} is outside the list (0..${list.length - 1}).`);
  const target = list[before];
  const cut = removeCommands(list, from, to);
  const base = cut[0].indent;
  const at = list.indexOf(target);
  const moved = cut.map(c => ({ ...c, indent: c.indent - base + target.indent }));
  list.splice(at, 0, ...moved);
  return moved.length;
}

/** First event on a map with this exact name, or null. Handy for making scripts re-runnable. */
export function findEvent(project, mapId, name) {
  return (project.map(mapId).events || []).find(ev => ev && ev.name === name) || null;
}

/**
 * Make plugin commands look the way the editor writes them: parameters[2] holds
 * the command's @text label, and the 657 lines show "<arg @text> = <value>".
 * The engine ignores both; the editor's event list displays them.
 * `lists` is an iterable of command arrays. Returns how many commands were touched.
 */
export function polishPluginCommands(project, lists, readHeader) {
  let touched = 0;
  const headers = new Map();
  for (const list of lists) {
    for (let i = 0; i < (list || []).length; i++) {
      const c = list[i];
      if (c.code !== 357) continue;
      const [plugin, command, display, args] = c.parameters;
      if (!headers.has(plugin)) headers.set(plugin, readHeader(project, plugin));
      const header = headers.get(plugin);
      const decl = header && header.found ? header.meta.commands.find(k => k.name === command) : null;
      if (!decl) continue;
      let changed = false;
      if (decl.text && (display === command || display === undefined || display === "")) {
        c.parameters[2] = decl.text;
        changed = true;
      }
      for (let j = i + 1; j < list.length && list[j].code === 657; j++) {
        const m = /^(.+?) = ([\s\S]*)$/.exec(String(list[j].parameters[0] ?? ""));
        if (!m) continue;
        const arg = decl.args.find(a => a.name === m[1]);
        if (arg && arg.text && arg.text !== m[1] && args && String(args[arg.name]) === m[2]) {
          list[j].parameters[0] = `${arg.text} = ${m[2]}`;
          changed = true;
        }
      }
      if (changed) touched++;
    }
  }
  return touched;
}

// ---- text export / import -------------------------------------------------

const addr = w => (w.commonEventId !== undefined ? `ce:${w.commonEventId}` : w.troopId !== undefined ? `troop:${w.troopId}:${w.page}` : `map:${w.mapId}:${w.eventId}:${w.page}`);
function parseAddr(a) {
  const p = a.split(":");
  if (p[0] === "ce") return { where: { commonEventId: Number(p[1]) }, index: Number(p[2]), sub: p[3] };
  if (p[0] === "troop") return { where: { troopId: Number(p[1]), page: Number(p[2]) }, index: Number(p[3]), sub: p[4] };
  if (p[0] === "map") return { where: { mapId: Number(p[1]), eventId: Number(p[2]), page: Number(p[3]) }, index: Number(p[4]), sub: p[5] };
  throw new RmmzError(`Bad text address "${a}".`);
}

/**
 * Every player-visible string in event commands, as
 * [{ id, type: "message"|"choice"|"scroll", speaker?, text, context }].
 * `id` is stable until the list is edited.
 */
export function exportText(project, { maps } = {}) {
  const out = [];
  for (const entry of project.lists()) {
    if (maps && entry.where.mapId !== undefined && !maps.includes(entry.where.mapId)) continue;
    if (maps && entry.where.mapId === undefined) continue;
    const list = entry.list || [];
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.code === 101 || c.code === 105) {
        const cont = c.code === 101 ? 401 : 405;
        const lines = [];
        for (let j = i + 1; j < list.length && list[j].code === cont; j++) lines.push(list[j].parameters[0]);
        out.push({ id: `${addr(entry.where)}:${i}`, type: c.code === 101 ? "message" : "scroll", ...(c.code === 101 ? { speaker: c.parameters[4] ?? "" } : {}), text: lines.join("\n"), context: entry.label });
      } else if (c.code === 102) {
        (c.parameters[0] || []).forEach((label, k) => out.push({ id: `${addr(entry.where)}:${i}:${k}`, type: "choice", text: label, context: entry.label }));
      }
    }
  }
  return out;
}

const DB_TEXT_FIELDS = ["name", "nickname", "profile", "description", "message1", "message2", "message3", "message4"];

/**
 * Player-visible text outside event commands: database names and descriptions,
 * map display names, the game title and currency unit. Same entry shape as
 * exportText(), with ids like "db:item:3:description".
 */
export function exportDatabaseText(project) {
  const out = [];
  for (const kind of ["actor", "class", "skill", "item", "weapon", "armor", "enemy", "state"]) {
    let table;
    try {
      table = project.table(kind);
    } catch {
      continue;
    }
    for (const row of table) {
      if (!row) continue;
      for (const f of DB_TEXT_FIELDS) {
        if (typeof row[f] === "string" && row[f] !== "") out.push({ id: `db:${kind}:${row.id}:${f}`, type: "database", text: row[f], context: `${KIND_LABEL[kind]} #${row.id} ${f}` });
      }
    }
  }
  for (const id of project.mapIds()) {
    try {
      const m = project.map(id);
      if (m.displayName) out.push({ id: `mapname:${id}`, type: "database", text: m.displayName, context: `Map #${id} display name` });
    } catch {
      /* unreadable map */
    }
  }
  for (const f of ["gameTitle", "currencyUnit"]) {
    if (typeof project.system[f] === "string" && project.system[f]) out.push({ id: `system:${f}`, type: "database", text: project.system[f], context: `System ${f}` });
  }
  return out;
}

/**
 * Apply edited entries from exportText(). Each entry may carry `original`
 * (the text at export time); when present and different from what is in the
 * project now, the entry is skipped and reported instead of overwriting newer work.
 */
export function importText(project, entries, { force = false } = {}) {
  const result = { changed: 0, unchanged: 0, conflicts: [], missing: [] };
  const dbEntries = entries.filter(e => /^(db|mapname|system):/.test(e.id));
  for (const e of dbEntries) {
    const p = e.id.split(":");
    let owner;
    let field;
    let file;
    try {
      if (p[0] === "db") {
        owner = project.table(p[1])[Number(p[2])];
        field = p[3];
        file = DB_FILES[p[1]];
      } else if (p[0] === "mapname") {
        owner = project.map(Number(p[1]));
        field = "displayName";
        file = mapFileName(Number(p[1]));
      } else {
        owner = project.system;
        field = p[1];
        file = "System";
      }
    } catch {
      owner = null;
    }
    if (!owner || typeof owner[field] !== "string") {
      result.missing.push(e.id);
      continue;
    }
    if (!force && e.original !== undefined && e.original !== owner[field]) {
      result.conflicts.push(e.id);
      continue;
    }
    if (owner[field] === e.text) {
      result.unchanged++;
      continue;
    }
    owner[field] = e.text;
    project.markDirty(file);
    result.changed++;
  }
  const jobs = entries.filter(e => !/^(db|mapname|system):/.test(e.id)).map(e => ({ e, ...parseAddr(e.id) }));
  // Work bottom-up inside each list so earlier indexes stay valid when line counts change.
  jobs.sort((a, b) => (addr(a.where) === addr(b.where) ? b.index - a.index : addr(a.where) < addr(b.where) ? -1 : 1));
  for (const job of jobs) {
    let target;
    try {
      target = resolveList(project, job.where);
    } catch {
      result.missing.push(job.e.id);
      continue;
    }
    const list = target.list;
    const c = list[job.index];
    if (job.e.type === "choice") {
      const k = Number(job.sub);
      if (!c || c.code !== 102 || !(k in c.parameters[0])) {
        result.missing.push(job.e.id);
        continue;
      }
      const cur = c.parameters[0][k];
      if (!force && job.e.original !== undefined && job.e.original !== cur) {
        result.conflicts.push(job.e.id);
        continue;
      }
      if (cur === job.e.text) {
        result.unchanged++;
        continue;
      }
      c.parameters[0][k] = job.e.text;
      // keep the matching "When" label in sync; the editor displays it
      for (let j = job.index + 1; j < list.length && list[j].indent >= c.indent; j++) {
        if (list[j].indent === c.indent && list[j].code === 402 && list[j].parameters[0] === k) list[j].parameters[1] = job.e.text;
        if (list[j].indent === c.indent && list[j].code === 404) break;
      }
      result.changed++;
      project.markDirty(target.file);
      continue;
    }
    const head = job.e.type === "scroll" ? 105 : 101;
    const cont = head === 101 ? 401 : 405;
    if (!c || c.code !== head) {
      result.missing.push(job.e.id);
      continue;
    }
    let n = 0;
    while (list[job.index + 1 + n] && list[job.index + 1 + n].code === cont) n++;
    const cur = list.slice(job.index + 1, job.index + 1 + n).map(l => l.parameters[0]).join("\n");
    const curSpeaker = head === 101 ? c.parameters[4] ?? "" : undefined;
    if (!force && job.e.original !== undefined && job.e.original !== cur) {
      result.conflicts.push(job.e.id);
      continue;
    }
    const speakerChanged = head === 101 && job.e.speaker !== undefined && job.e.speaker !== curSpeaker;
    if (cur === job.e.text && !speakerChanged) {
      result.unchanged++;
      continue;
    }
    const lines = String(job.e.text).split("\n").map(t => ({ code: cont, indent: c.indent, parameters: [t] }));
    list.splice(job.index + 1, n, ...lines);
    if (speakerChanged) {
      while (c.parameters.length < 5) c.parameters.push(c.parameters.length === 0 ? "" : 0);
      c.parameters[4] = job.e.speaker;
    }
    result.changed++;
    project.markDirty(target.file);
  }
  return result;
}
