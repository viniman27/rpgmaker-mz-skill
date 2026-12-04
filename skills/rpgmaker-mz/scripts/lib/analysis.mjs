import { engineAdvancedKeys, SYSTEM_ADVANCED_DEFAULTS } from "./validate.mjs";
// Whole-project analyses: the map connection graph, plugin method conflicts,
// readable diffs against git or a backup, corescript drift, and safe auto-fixes.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { COMMANDS } from "./commands.mjs";
import { DB_FILES, KIND_LABEL, RmmzError, mapFileName } from "./project.mjs";
import { renderList } from "./decompile.mjs";

// ---- world graph -------------------------------------------------------------

/** Maps as nodes, direct Transfer Player commands as edges. */
export function worldGraph(project) {
  const infos = project.mapInfos();
  const edges = new Map(); // "from>to" -> { from, to, count, sites: [] }
  const dynamic = [];
  const add = (from, to, site, x, y) => {
    const key = `${from}>${to}`;
    if (!edges.has(key)) edges.set(key, { from, to, count: 0, sites: [] });
    const e = edges.get(key);
    e.count++;
    if (e.sites.length < 6) e.sites.push({ site, x, y });
  };
  const viaCommonEvent = [];
  for (const entry of project.lists({ troops: false })) {
    (entry.list || []).forEach((c, index) => {
      if (c.code !== 201) return;
      const from = entry.where.mapId;
      if (c.parameters[0] !== 0) {
        dynamic.push({ site: `${entry.label} @${index}`, from: from ?? null });
        return;
      }
      if (from === undefined) viaCommonEvent.push({ site: `${entry.label} @${index}`, to: c.parameters[1] });
      else add(from, c.parameters[1], `${entry.label} @${index}`, c.parameters[2], c.parameters[3]);
    });
  }
  const start = project.system.startMapId;
  const out = new Map();
  for (const e of edges.values()) {
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from).push(e.to);
  }
  const reached = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const m = queue.shift();
    for (const to of out.get(m) || []) {
      if (!reached.has(to) && infos[to]) {
        reached.add(to);
        queue.push(to);
      }
    }
  }
  const ids = infos.filter(Boolean).map(i => i.id);
  const list = [...edges.values()].sort((a, b) => a.from - b.from || a.to - b.to);
  const oneWay = list.filter(e => e.from !== e.to && !edges.has(`${e.to}>${e.from}`) && infos[e.to]);
  const fileIds = new Set(project.mapIds());
  const broken = list.filter(e => !infos[e.to]).map(e => ({ ...e, fileExists: fileIds.has(e.to) }));
  return {
    start, maps: ids.map(id => ({ id, name: infos[id].name, reachable: reached.has(id), exits: (out.get(id) || []).filter(t => t !== id).length, entrances: list.filter(e => e.to === id && e.from !== id).length })),
    edges: list, oneWay, broken, dynamic, viaCommonEvent,
    unreachable: ids.filter(id => !reached.has(id)),
    deadEnds: ids.filter(id => reached.has(id) && id !== start && !(out.get(id) || []).some(t => t !== id)),
  };
}

// ---- plugin conflicts ----------------------------------------------------------

function engineMethods(project) {
  const set = new Set();
  const dir = project.path("js");
  if (!fs.existsSync(dir)) return set;
  for (const f of fs.readdirSync(dir)) {
    if (!/^rmmz_.*\.js$/.test(f)) continue;
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of src.matchAll(/^([A-Z]\w*(?:\.prototype)?\.\w+)\s*=\s*function/gm)) set.add(m[1]);
  }
  return set;
}

/**
 * Which engine methods each enabled plugin replaces, and where a later plugin's
 * replacement discards an earlier plugin's change.
 *   alias     the plugin keeps the original (const _x = A.prototype.b) and can call it
 *   overwrite the plugin assigns the method without keeping the original
 */
export function pluginConflicts(project) {
  const engine = engineMethods(project);
  const touches = new Map(); // method -> [{ plugin, order, kind, line }]
  const skipped = [];
  project.plugins.forEach((entry, order) => {
    if (!entry.status) return;
    const file = project.path("js", "plugins", entry.name + ".js");
    if (!fs.existsSync(file)) return;
    const src = fs.readFileSync(file, "utf8");
    if ((src.match(/_0x[0-9a-f]{4,}/g) || []).length > 50) {
      skipped.push(entry.name);
      return;
    }
    const seen = new Set();
    for (const m of src.matchAll(/([A-Z]\w*(?:\.prototype)?\.\w+)\s*=\s*(?:async\s+)?function/g)) {
      const method = m[1];
      if (!engine.has(method) || seen.has(method)) continue;
      seen.add(method);
      const escaped = method.replace(/[.$]/g, "\\$&");
      // kept the original somewhere before reassigning it?
      const before = src.slice(0, m.index);
      const kept = new RegExp(`=\\s*${escaped}\\s*[;,\\n]`).test(before) || new RegExp(`${escaped}\\.(call|apply|bind)\\(`).test(before);
      const line = before.split("\n").length;
      if (!touches.has(method)) touches.set(method, []);
      touches.get(method).push({ plugin: entry.name, order: order + 1, kind: kept ? "alias" : "overwrite", line });
    }
  });
  const conflicts = [];
  const overwrites = [];
  for (const [method, list] of touches) {
    list.forEach((t, i) => {
      if (t.kind !== "overwrite") return;
      overwrites.push({ method, ...t });
      const lost = list.slice(0, i);
      if (lost.length) conflicts.push({ method, by: t.plugin, line: t.line, discards: lost.map(l => `${l.plugin} (${l.kind})`) });
    });
  }
  const shared = [...touches.entries()].filter(([, l]) => l.length > 1).map(([method, l]) => ({ method, plugins: l.map(t => `${t.plugin}${t.kind === "overwrite" ? " (overwrite)" : ""}`) }));
  return { conflicts, overwrites, shared, skipped, engineMethods: engine.size };
}

// ---- corescript drift ---------------------------------------------------------

/** Event command codes the project's own interpreter implements, against the table this tool knows. */
export function engineDrift(project) {
  const file = project.path("js", "rmmz_objects.js");
  if (!fs.existsSync(file)) return null;
  const src = fs.readFileSync(file, "utf8");
  const inEngine = new Set([...src.matchAll(/Game_Interpreter\.prototype\.command(\d+)\s*=/g)].map(m => Number(m[1])));
  const known = new Set(Object.keys(COMMANDS).map(Number));
  const structural = new Set([0, 401, 404, 405, 408, 412, 505, 604, 605, 655, 657]); // no commandNNN method by design
  return {
    version: project.coreVersion,
    unknownToTool: [...inEngine].filter(c => !known.has(c)).sort((a, b) => a - b),
    missingInEngine: [...known].filter(c => !inEngine.has(c) && !structural.has(c)).sort((a, b) => a - b),
  };
}

// ---- diff ---------------------------------------------------------------------

function lineDiff(a, b) {
  // classic LCS; lists are short (a few hundred lines at most)
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push("  " + a[i]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push("- " + a[i++]);
    else out.push("+ " + b[j++]);
  }
  while (i < n) out.push("- " + a[i++]);
  while (j < m) out.push("+ " + b[j++]);
  return out;
}

function compact(lines, context = 2) {
  const keep = new Set();
  lines.forEach((l, i) => {
    if (l[0] !== " ") for (let k = i - context; k <= i + context; k++) keep.add(k);
  });
  const out = [];
  let gap = false;
  lines.forEach((l, i) => {
    if (keep.has(i)) {
      if (gap) out.push("  ...");
      gap = false;
      out.push(l);
    } else gap = true;
  });
  return out;
}

const stripIndex = text => text.split("\n").map(l => l.replace(/^(\s*)\d{3}\s\s/, "$1"));

function listsOf(name, value) {
  const out = new Map();
  if (!value) return out;
  if (/^Map\d{3}$/.test(name)) {
    for (const ev of value.events || []) if (ev) (ev.pages || []).forEach((p, i) => out.set(`event #${ev.id} "${ev.name}" page ${i + 1}`, p.list));
  } else if (name === "CommonEvents") {
    for (const ce of value) if (ce) out.set(`Common Event #${ce.id} "${ce.name}"`, ce.list);
  } else if (name === "Troops") {
    for (const t of value) if (t) (t.pages || []).forEach((p, i) => out.set(`Troop #${t.id} "${t.name}" page ${i + 1}`, p.list));
  }
  return out;
}

function fieldDiff(a, b, prefix = "", out = []) {
  if (out.length > 40) return out;
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  const isObj = v => v && typeof v === "object";
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) {
    out.push(`${prefix || "(value)"}: ${JSON.stringify(a)?.slice(0, 80)} -> ${JSON.stringify(b)?.slice(0, 80)}`);
    return out;
  }
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key === "list" || key === "pages") continue; // shown as command diffs
    fieldDiff(a[key], b[key], Array.isArray(a) ? `${prefix}[${key}]` : prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

/**
 * What changed in data files between `old(name)` (returns parsed JSON or null) and the
 * project as it is now. Returns a list of text sections.
 */
export function diffData(project, names, old) {
  const sections = [];
  for (const name of names) {
    let now = null;
    try {
      now = project.hasData(name) ? project.data(name) : null;
    } catch {
      now = null;
    }
    const was = old(name);
    if (JSON.stringify(was) === JSON.stringify(now)) continue;
    const lines = [];
    if (!was) lines.push("(new file)");
    if (!now) lines.push("(deleted)");
    const a = listsOf(name, was);
    const b = listsOf(name, now);
    for (const key of new Set([...a.keys(), ...b.keys()])) {
      const la = a.has(key) ? stripIndex(renderList(a.get(key), project, { base: "" })) : [];
      const lb = b.has(key) ? stripIndex(renderList(b.get(key), project, { base: "" })) : [];
      if (la.join("\n") === lb.join("\n")) continue;
      lines.push(`${!a.has(key) ? "added" : !b.has(key) ? "removed" : "changed"}: ${key}`);
      for (const l of compact(lineDiff(la, lb))) lines.push("    " + l);
    }
    if (was && now) {
      if (/^Map\d{3}$/.test(name)) {
        if (was.width !== now.width || was.height !== now.height) lines.push(`size: ${was.width}x${was.height} -> ${now.width}x${now.height}`);
        else {
          let tiles = 0;
          for (let i = 0; i < now.data.length; i++) if (was.data[i] !== now.data[i]) tiles++;
          if (tiles) lines.push(`tiles: ${tiles} changed`);
        }
        const settings = fieldDiff({ ...was, data: 0, events: 0 }, { ...now, data: 0, events: 0 });
        for (const s of settings) lines.push("setting " + s);
        const evA = new Map((was.events || []).filter(Boolean).map(e => [e.id, e]));
        const evB = new Map((now.events || []).filter(Boolean).map(e => [e.id, e]));
        for (const id of new Set([...evA.keys(), ...evB.keys()])) {
          const ea = evA.get(id);
          const eb = evB.get(id);
          if (ea && eb) {
            if (ea.x !== eb.x || ea.y !== eb.y) lines.push(`event #${id} "${eb.name}" moved (${ea.x},${ea.y}) -> (${eb.x},${eb.y})`);
            const pa = (ea.pages || []).map(p => ({ ...p, list: 0 }));
            const pb = (eb.pages || []).map(p => ({ ...p, list: 0 }));
            for (const s of fieldDiff({ name: ea.name, note: ea.note, pages: undefined, p: pa }, { name: eb.name, note: eb.note, pages: undefined, p: pb }).slice(0, 8)) lines.push(`event #${id} ${s.replace(/^p\[(\d+)\]/, (_, i) => `page ${Number(i) + 1}`)}`);
          } else if (!ea && !listsOf(name, { events: [eb] }).size) lines.push(`event #${id} added`);
          else if (!eb) lines.push(`event #${id} "${ea.name}" removed`);
        }
      } else if (Array.isArray(was) && Array.isArray(now)) {
        const max = Math.max(was.length, now.length);
        for (let i = 1; i < max; i++) {
          if (JSON.stringify(was[i]) === JSON.stringify(now[i])) continue;
          const label = `#${i} "${(now[i] || was[i] || {}).name ?? ""}"`;
          if (!was[i]) lines.push(`added ${label}`);
          else if (!now[i]) lines.push(`removed ${label}`);
          else for (const s of fieldDiff(was[i], now[i]).slice(0, 12)) lines.push(`${label} ${s}`);
        }
      } else for (const s of fieldDiff(was, now).slice(0, 30)) lines.push(s);
    }
    if (lines.length) sections.push({ file: `data/${name}.json`, lines });
  }
  return sections;
}

/** Parsed content of a data file at a git revision, or null. */
export function gitReader(project, ref) {
  // Ask git for the project's path inside the repository. Computing it from two
  // absolute paths breaks when they are spelled differently (8.3 short names on
  // Windows, /var -> /private/var on macOS).
  let prefix;
  try {
    prefix = execFileSync("git", ["-C", project.root, "rev-parse", "--show-prefix"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch {
    const err = new RmmzError("not-git");
    err.notGit = true;
    throw err;
  }
  try {
    execFileSync("git", ["-C", project.root, "rev-parse", "--verify", ref + "^{commit}"], { stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    throw new RmmzError(`"${ref}" is not a commit in this repository.`);
  }
  return name => {
    try {
      const text = execFileSync("git", ["-C", project.root, "show", `${ref}:${prefix}data/${name}.json`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
      return JSON.parse(text.replace(/^﻿/, ""));
    } catch {
      return null;
    }
  };
}

/**
 * Reads files as they were before a backed-up write. With `since`, each file is
 * taken from the oldest backup set at or after the named one: the state before
 * everything rmmz has written from that point on.
 */
export function backupReader(project, backupName, { since = false } = {}) {
  const sets = project.backups(); // newest first
  const set = backupName === "latest" ? sets[0] : sets.find(s => s.name === backupName);
  if (!set) throw new RmmzError(`No backup "${backupName}". Run \`rmmz restore\` to list them.`);
  const used = since ? sets.filter(s => s.name >= set.name).reverse() : [set]; // oldest first
  const origin = new Map();
  for (const s of used) for (const f of s.files) if (/^data\/.+\.json$/.test(f) && !origin.has(f.slice(5, -5))) origin.set(f.slice(5, -5), s.name);
  const reader = name => {
    if (!origin.has(name)) return undefined; // not written since: unchanged
    const f = project.path(".rmmz-backups", origin.get(name), "data", name + ".json");
    return JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, ""));
  };
  return { reader, names: [...origin.keys()], name: set.name };
}

/** Enabled plugins that replace how characters move or collide. */
export function movementPlugins(project) {
  const out = [];
  let list = [];
  try {
    list = project.plugins;
  } catch {
    return out;
  }
  for (const entry of list) {
    if (!entry.status) continue;
    const file = project.path("js", "plugins", entry.name + ".js");
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    if (/Game_(CharacterBase|Player)\.prototype\.(canPass|canPixelPass|isMapPassable|isCollidedWithCharacters)\s*=\s*function/.test(src)) out.push(entry.name);
  }
  return out;
}

export function dataFileNames(project) {
  const names = new Set(["System", "MapInfos", ...Object.values(DB_FILES)]);
  for (const id of project.mapIds()) names.add(mapFileName(id));
  return [...names];
}

// ---- auto-fix -------------------------------------------------------------------

/**
 * Repairs with exactly one right answer. Returns a list of what was done; the
 * caller saves.
 */
export function autoFix(project) {
  const done = [];
  // fields a newer engine reads and an older System.json lacks: the editor's defaults
  try {
    const sys = project.data("System");
    const adv = (sys.advanced = sys.advanced || {});
    let touched = false;
    for (const key of engineAdvancedKeys(project)) {
      if (!(key in adv) && key in SYSTEM_ADVANCED_DEFAULTS) { adv[key] = SYSTEM_ADVANCED_DEFAULTS[key]; touched = true; done.push(`System: advanced.${key} = ${SYSTEM_ADVANCED_DEFAULTS[key]} (the engine files read it, the data did not have it)`); }
    }
    if (touched) project.markDirty("System");
  } catch { /* an unreadable System.json is validate's finding */ }
  for (const [kind, file] of Object.entries(DB_FILES)) {
    let table;
    try {
      table = project.data(file);
    } catch {
      continue;
    }
    if (!Array.isArray(table)) continue;
    if (table.length && table[0] !== null && table[0] && table[0].id === 1) {
      table.unshift(null);
      done.push(`${file}: inserted the missing null at index 0`);
    }
    table.forEach((row, i) => {
      if (row && row.id !== i) {
        done.push(`${file}: ${KIND_LABEL[kind]} at index ${i} had id ${row.id}, set to ${i}`);
        row.id = i;
      }
    });
  }
  const fixList = (list, label) => {
    if (!Array.isArray(list)) return;
    const last = list[list.length - 1];
    if (!last || last.code !== 0 || last.indent !== 0) {
      list.push({ code: 0, indent: 0, parameters: [] });
      done.push(`${label}: appended the missing end-of-list terminator`);
    }
  };
  for (const id of project.mapIds()) {
    let map;
    try {
      map = project.map(id);
    } catch {
      continue;
    }
    const file = mapFileName(id);
    if (Array.isArray(map.events)) {
      if (map.events.length && map.events[0] !== null) {
        map.events.unshift(null);
        done.push(`${file}: inserted the missing null at events[0]`);
      }
      map.events.forEach((ev, i) => {
        if (ev && ev.id !== i) {
          done.push(`${file}: event at index ${i} had id ${ev.id}, set to ${i}`);
          ev.id = i;
        }
      });
    }
  }
  for (const entry of project.lists()) fixList(entry.list, entry.label);
  try {
    const sys = project.system;
    for (const key of ["switches", "variables"]) {
      if (Array.isArray(sys[key]) && sys[key][0] !== "") {
        sys[key][0] = "";
        done.push(`System.${key}[0] reset to "" (ids start at 1)`);
      }
    }
  } catch {
    /* validate reports it */
  }
  return done;
}

// ---- unregistered maps ---------------------------------------------------------

/** Give a MapNNN.json that the map list does not know about its MapInfos entry. */
export function registerMap(project, id, { name, parentId = 0 } = {}) {
  const infos = project.mapInfos();
  if (infos[id]) throw new RmmzError(`Map #${id} is already in the map list as "${infos[id].name}".`);
  if (!project.mapIds().includes(id)) throw new RmmzError(`data/${mapFileName(id)}.json does not exist. Create a map with \`rmmz map new\` instead.`);
  if (parentId && !infos[parentId]) throw new RmmzError(`Parent map #${parentId} does not exist.`);
  let display = "";
  try {
    display = project.map(id).displayName || "";
  } catch {
    /* unreadable map: validate reports it */
  }
  const order = infos.reduce((m, i) => (i ? Math.max(m, i.order || 0) : m), 0) + 1;
  while (infos.length <= id) infos.push(null);
  infos[id] = { id, expanded: false, name: name || display || `MAP${String(id).padStart(3, "0")}`, order, parentId, scrollX: 0, scrollY: 0 };
  project.markDirty("MapInfos");
  return infos[id];
}

// ---- notetags ------------------------------------------------------------------

/**
 * Inventory of notetags: every <key> / <key:value> in the notes of database rows,
 * maps and events, with where it is used, plus the tags that enabled plugins
 * declare with @noteParam.
 */
export function noteInventory(project) {
  const tags = new Map();
  const add = (note, site) => {
    if (typeof note !== "string" || !note) return;
    const re = /<([^<>:\/][^<>:]*)(?::([^>]*))?>/g;
    let m;
    while ((m = re.exec(note))) {
      const key = m[1].trim();
      if (/^rmmz-/.test(key)) continue; // this toolkit's own bookkeeping
      if (!tags.has(key)) tags.set(key, { key, count: 0, sites: [], samples: new Set() });
      const t = tags.get(key);
      t.count++;
      if (t.sites.length < 5) t.sites.push(site);
      if (m[2] !== undefined && t.samples.size < 3) t.samples.add(m[2].trim().slice(0, 40));
    }
  };
  for (const [kind, file] of Object.entries(DB_FILES)) {
    let table;
    try {
      table = project.data(file);
    } catch {
      continue;
    }
    for (const row of table) if (row) add(row.note, `${KIND_LABEL[kind]} #${row.id}`);
  }
  for (const id of project.mapIds()) {
    let map;
    try {
      map = project.map(id);
    } catch {
      continue;
    }
    add(map.note, `Map #${id}`);
    for (const ev of map.events || []) if (ev) add(ev.note, `Map #${id} event #${ev.id}`);
  }
  const declared = [];
  let list = [];
  try {
    list = project.plugins;
  } catch {
    list = [];
  }
  for (const entry of list) {
    if (!entry.status) continue;
    const file = project.path("js", "plugins", entry.name + ".js");
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    for (const m of src.matchAll(/@noteParam\s+(\S+)/g)) declared.push({ plugin: entry.name, key: m[1] });
  }
  return { tags: [...tags.values()].map(t => ({ ...t, samples: [...t.samples] })).sort((a, b) => b.count - a.count), declared };
}

// ---- deployment check ---------------------------------------------------------

/**
 * Things that should not ship, or that will break a deployed build. Each finding
 * is { level: "problem" | "review", what, detail }.
 */
export function deployCheck(project, refs, assetStatus) {
  const out = [];
  const add = (level, what, detail) => out.push({ level, what, detail });
  const known = new Set(["System", "MapInfos", ...Object.values(DB_FILES)]);
  const stray = [];
  const tests = [];
  for (const f of fs.readdirSync(project.path("data"))) {
    const base = f.replace(/\.json$/, "");
    if (/^Test_/.test(f)) tests.push(f);
    else if (!/\.json$/.test(f) || /\.(bak|backup|old|orig)|backup|copy/i.test(f)) stray.push(f);
    else if (!/^Map\d{3}$/.test(base) && !known.has(base) && /^(Map\d|Actors|Classes|Skills|Items|Weapons|Armors|Enemies|Troops|States|Animations|Tilesets|CommonEvents|MapInfos|System)/.test(base)) stray.push(f);
  }
  if (stray.length) add("problem", `${stray.length} leftover file(s) in data/ would ship with the game`, stray.slice(0, 12).join(", ") + (stray.length > 12 ? ", ..." : ""));
  if (tests.length) add("review", "editor test files in data/", tests.join(", ") + " (written by Battle Test / Event Test; harmless but unnecessary)");
  const jsDir = project.path("js");
  const jsStray = fs.existsSync(jsDir) ? fs.readdirSync(jsDir).filter(f => /backup|\.bak|\.old|copy/i.test(f)) : [];
  if (jsStray.length) add("problem", "leftover files in js/", jsStray.join(", "));
  for (const dir of [".rmmz-backups", "save"]) {
    if (fs.existsSync(project.path(dir))) add("review", `${dir}/ exists`, dir === "save" ? "Development save files: do not ship them." : "Backups made by rmmz: exclude from the deployment (and from version control).");
  }
  const infos = project.mapInfos();
  const orphans = project.mapIds().filter(id => !infos[id]);
  if (orphans.length) add("problem", "map files missing from the map list", orphans.map(id => mapFileName(id)).join(", ") + ": the editor does not list them and may overwrite them. Register them with: rmmz map register <id>");

  let list = [];
  try {
    list = project.plugins;
  } catch {
    list = [];
  }
  const debug = [];
  for (const entry of list) {
    if (!entry.status) continue;
    for (const [k, v] of Object.entries(entry.parameters || {})) {
      if (/debug|show collider|quick ?test|dev(eloper)? ?mode|console|skip title|cheat/i.test(k) && /^(true|on|1|yes)$/i.test(String(v))) debug.push(`${entry.name}: "${k}" = ${v}`);
    }
    if (/debug|cheat|devtool/i.test(entry.name)) debug.push(`${entry.name} (the plugin itself looks like a development tool)`);
  }
  if (debug.length) add("review", "plugin settings that look like development aids", debug.join("; "));
  const disabled = list.filter(p => !p.status).map(p => p.name);
  if (disabled.length) add("review", `${disabled.length} disabled plugin(s) still in the list`, disabled.join(", ") + ". Their files ship too; remove what is not needed.");

  if (assetStatus) {
    const missing = assetStatus.filter(a => a.status === "missing");
    const wrongCase = assetStatus.filter(a => a.status === "case");
    if (missing.length) add("problem", `${missing.length} referenced asset(s) do not exist`, missing.slice(0, 8).map(a => a.path).join(", "));
    if (wrongCase.length) add("problem", `${wrongCase.length} asset reference(s) differ from the file name by capitalisation`, wrongCase.slice(0, 8).map(a => a.path).join(", ") + ". These fail on web, macOS, Linux and mobile.");
  }
  if (refs) {
    const used = new Set(refs.filter(r => r.kind === "asset").map(r => `${r.folder}/${r.name}`.toLowerCase()));
    const unused = [];
    let bytes = 0;
    for (const top of ["img", "audio"]) {
      const root = project.path(top);
      if (!fs.existsSync(root)) continue;
      for (const sub of fs.readdirSync(root, { withFileTypes: true })) {
        if (!sub.isDirectory() || sub.name === "system") continue;
        let n = 0;
        for (const f of fs.readdirSync(path.join(root, sub.name), { withFileTypes: true })) {
          if (!f.isFile()) continue;
          const key = `${top}/${sub.name}/${f.name.replace(/\.[^.]+$/, "")}`.toLowerCase();
          if (!used.has(key)) {
            n++;
            bytes += fs.statSync(path.join(root, sub.name, f.name)).size;
          }
        }
        if (n) unused.push(`${top}/${sub.name}: ${n}`);
      }
    }
    if (unused.length) add("review", `files not referenced by any data file (${(bytes / 1048576).toFixed(1)} MB)`, unused.join(", ") + ". Plugins and scripts may still use them, so check before deleting; the editor's \"exclude unused files\" option makes the same guess.");
  }
  try {
    if (!project.system.gameTitle) add("review", "the game has no title", "System.gameTitle is empty");
  } catch {
    /* validate reports it */
  }
  return out;
}

// ---- loading a plugin without the engine --------------------------------------

/**
 * Run a plugin's top-level code against stand-ins for the engine, to catch what
 * only shows at load time: an exception while loading, commands that are never
 * registered, parameters read under a name the header does not declare.
 * It proves nothing about behaviour at runtime.
 */
export async function pluginCheck(project, name, header) {
  const vm = await import("node:vm");
  const file = project.path("js", "plugins", name + ".js");
  if (!fs.existsSync(file)) throw new RmmzError(`js/plugins/${name}.js does not exist.`);
  const source = fs.readFileSync(file, "utf8");
  const entry = project.plugins.find(p => p.name === name);
  const result = { name, loaded: false, error: null, commands: [], paramsRead: [], undeclaredParams: [], unreadParams: [], unregisteredCommands: [], wrongPluginName: [], touched: [] };

  const read = new Set();
  const stored = entry ? entry.parameters || {} : {};
  const parameters = new Proxy({}, {
    get(_, key) {
      if (typeof key !== "string") return undefined;
      read.add(key);
      return stored[key];
    },
    has: () => true,
    ownKeys: () => Object.keys(stored),
    getOwnPropertyDescriptor: (_, key) => (key in stored ? { enumerable: true, configurable: true, value: stored[key] } : undefined),
  });

  // A stand-in that tolerates anything: property reads, calls, `new`, arithmetic.
  const touched = new Set();
  const makeStub = label => {
    const props = new Map();
    const proto = {};
    return new Proxy(function() {}, {
      get(_, key) {
        if (key === "prototype") return proto;
        if (key === Symbol.toPrimitive) return () => 0;
        if (typeof key === "symbol") return undefined;
        if (key === "toString" || key === "valueOf") return () => "";
        if (!props.has(key)) props.set(key, makeStub(`${label}.${key}`));
        return props.get(key);
      },
      set(_, key, value) {
        props.set(key, value);
        return true;
      },
      apply: () => makeStub(`${label}()`),
      construct: () => makeStub(`new ${label}`),
      has: () => true,
    });
  };
  const globals = new Map();
  const PluginManager = {
    parameters: n => (String(n).toLowerCase() === name.toLowerCase() ? parameters : {}),
    registerCommand: (plugin, command) => result.commands.push({ plugin, command }),
    callCommand() {},
  };
  const hidden = new Set(["process", "require", "module", "global", "fetch"]);
  const sandbox = new Proxy({}, {
    has: () => true,
    get(_, key) {
      if (typeof key === "symbol") return undefined;
      if (globals.has(key)) return globals.get(key);
      if (key === "PluginManager") return PluginManager;
      if (key === "console") return { log() {}, warn() {}, error() {}, info() {}, debug() {} };
      if (key === "window" || key === "globalThis" || key === "self") return sandbox;
      if (key === "require") return () => makeStub("require()");
      if (key in globalThis && !hidden.has(key)) return globalThis[key];
      globals.set(key, makeStub(key));
      if (/^[A-Z$]/.test(key)) touched.add(key);
      return globals.get(key);
    },
    set(_, key, value) {
      globals.set(key, value);
      return true;
    },
  });
  try {
    vm.runInContext(source, vm.createContext(sandbox), { filename: `${name}.js`, timeout: 3000 });
    result.loaded = true;
  } catch (e) {
    const frame = String(e.stack || "").split("\n").find(l => l.includes(`${name}.js:`)) || "";
    const line = /\.js:(\d+)/.exec(frame);
    result.error = { message: e.message, line: line ? Number(line[1]) : null };
  }
  result.touched = [...touched].sort();
  result.paramsRead = [...read];
  if (header && header.found) {
    const declared = new Set(header.meta.params.map(p => p.name));
    result.undeclaredParams = result.paramsRead.filter(k => !declared.has(k));
    result.unreadParams = result.loaded ? [...declared].filter(k => !read.has(k) && !header.meta.params.some(p => p.parent === k)) : [];
    const registered = new Set(result.commands.map(c => c.command));
    result.unregisteredCommands = result.loaded ? header.meta.commands.map(c => c.name).filter(c => !registered.has(c)) : [];
    result.wrongPluginName = result.commands.filter(c => c.plugin !== name).map(c => `${c.plugin}:${c.command}`);
  }
  return result;
}

// ---- battle balance, from the database --------------------------------------

const PARAM_KEYS = ["mhp", "mmp", "atk", "def", "mat", "mdf", "agi", "luk"];

/** Total EXP needed to reach a level, as Game_Actor.expForLevel computes it. */
export function expForLevel(cls, level) {
  const [basis, extra, accA, accB] = cls.expParams;
  return Math.round((basis * Math.pow(level - 1, 0.9 + accA / 250) * level * (level + 1)) / (6 + Math.pow(level, 2) / 50 / accB) + (level - 1) * extra);
}

/**
 * Arithmetic view of every troop against a party: expected damage both ways from
 * the damage formulas, rounds to win and to lose, rewards and levelling pace.
 * It ignores states, buffs, elements, misses, criticals, AI conditions and healing:
 * a first sieve for numbers that are plainly off, not a prediction.
 */
export async function balanceReport(project, { level, party, troops } = {}) {
  const vm = await import("node:vm");
  const actors = project.data("Actors");
  const classes = project.data("Classes");
  const skills = project.data("Skills");
  const enemies = project.data("Enemies");
  const weapons = project.data("Weapons");
  const armors = project.data("Armors");
  const sys = project.system;
  const ids = (party && party.length ? party : sys.partyMembers || []).filter(id => actors[id]);
  if (!ids.length) throw new RmmzError("No party: the starting party is empty. Pass --party 1,2,3.");
  const problems = [];
  const evalFormula = (formula, a, b, where) => {
    try {
      const v = new Proxy([], { get: (t, k) => (typeof k === "string" && /^\d+$/.test(k) ? 0 : t[k]) });
      const value = vm.runInNewContext(`(${formula})`, { a, b, v, Math }, { timeout: 200 });
      return Number.isFinite(value) ? Math.max(0, value) : 0;
    } catch (e) {
      const text = `${where}: formula ${JSON.stringify(formula)} cannot be evaluated here (${e.message.split("\n")[0]})`;
      if (!problems.includes(text)) problems.push(text);
      return 0;
    }
  };
  const battler = (params, extra) => ({ ...Object.fromEntries(PARAM_KEYS.map((k, i) => [k, params[i]])), hp: params[0], mp: params[1], tp: 0, ...extra });
  const partyStats = ids.map(id => {
    const actor = actors[id];
    const cls = classes[actor.classId];
    const lv = Math.max(1, Math.min(actor.maxLevel || 99, level || actor.initialLevel || 1));
    const params = PARAM_KEYS.map((_, i) => Number(cls.params?.[i]?.[lv]) || 0);
    if (!params[0]) problems.push(`Class #${cls.id} has no parameter curve for level ${lv}: ${actor.name} counts as 0 HP here.`);
    (actor.equips || []).forEach((itemId, slot) => {
      const item = slot === 0 ? weapons[itemId] : armors[itemId];
      if (item && item.params) item.params.forEach((v, i) => (params[i] += v));
    });
    const known = new Set([1, ...(cls.learnings || []).filter(l => l.level <= lv).map(l => l.skillId)]);
    for (const t of [...(actor.traits || []), ...(cls.traits || [])]) if (t.code === 43) known.add(t.dataId);
    return { id, name: actor.name, level: lv, cls, params, b: battler(params, { level: lv }), skills: [...known].map(s => skills[s]).filter(Boolean) };
  });
  const hpDamage = s => s.damage && (s.damage.type === 1 || s.damage.type === 5) && s.damage.formula;
  const rows = [];
  const allTroops = project.data("Troops");
  for (const troop of allTroops) {
    if (!troop || !troop.members.length) continue;
    if (troops && troops.length && !troops.includes(troop.id)) continue;
    const foes = troop.members.map(m => enemies[m.enemyId]).filter(Boolean);
    if (!foes.length) continue;
    const foeStats = foes.map(e => ({ e, b: battler(e.params || [], { level: 1 }) }));
    const avgFoe = foeStats.reduce((best, f) => (f.e.params[0] > best.e.params[0] ? f : best));
    // party damage per round: each member uses the best thing they can afford
    let partyPerRound = 0;
    const used = [];
    for (const p of partyStats) {
      let best = { dmg: 0, name: "-" };
      for (const s of p.skills) {
        if (!hpDamage(s) || s.mpCost > p.params[1]) continue;
        const targets = s.scope === 2 ? foes.length : 1;
        const dmg = targets === 1 ? evalFormula(s.damage.formula, p.b, avgFoe.b, `Skill #${s.id}`) : foeStats.reduce((sum, f) => sum + evalFormula(s.damage.formula, p.b, f.b, `Skill #${s.id}`), 0);
        const total = dmg * Math.max(1, s.repeats || 1);
        if (total > best.dmg) best = { dmg: total, name: s.name };
      }
      partyPerRound += best.dmg;
      used.push(`${p.name}: ${best.name} ${Math.round(best.dmg)}`);
    }
    // enemy damage per round: rating-weighted mean of each enemy's damaging actions
    let foesPerRound = 0;
    const avgActor = partyStats.reduce((best, p) => (p.params[3] < best.params[3] ? p : best));
    for (const f of foeStats) {
      const acts = (f.e.actions || []).map(a => ({ a, s: skills[a.skillId] })).filter(x => x.s);
      const weight = acts.reduce((sum, x) => sum + (x.a.rating || 1), 0) || 1;
      for (const x of acts) {
        if (!hpDamage(x.s)) continue;
        const one = evalFormula(x.s.damage.formula, f.b, avgActor.b, `Skill #${x.s.id}`) * Math.max(1, x.s.repeats || 1);
        foesPerRound += one * (x.s.scope === 8 ? partyStats.length : 1) * ((x.a.rating || 1) / weight);
      }
    }
    const foeHp = foes.reduce((s, e) => s + (e.params?.[0] || 0), 0);
    const partyHp = partyStats.reduce((s, p) => s + p.params[0], 0);
    const toWin = partyPerRound > 0 ? foeHp / partyPerRound : Infinity;
    const toLose = foesPerRound > 0 ? partyHp / foesPerRound : Infinity;
    const exp = foes.reduce((s, e) => s + e.exp, 0);
    const lead = partyStats[0];
    const need = lead.level < (actors[lead.id].maxLevel || 99) ? expForLevel(lead.cls, lead.level + 1) - expForLevel(lead.cls, lead.level) : 0;
    const hpLost = Number.isFinite(toWin) && partyHp > 0 ? Math.min(1, (foesPerRound * Math.max(0, Math.ceil(toWin) - 1)) / partyHp) : 1;
    const verdict = !Number.isFinite(toWin) ? "unwinnable: the party cannot damage it" : toWin >= toLose ? "the party loses a straight exchange" : hpLost > 0.6 ? "dangerous" : hpLost > 0.25 ? "a real fight" : toWin <= 1.2 ? "trivial (over in one round)" : "easy";
    rows.push({
      troopId: troop.id, name: troop.name, enemies: foes.map(e => e.name), enemyHp: foeHp, partyPerRound: Math.round(partyPerRound), enemyPerRound: Math.round(foesPerRound),
      roundsToWin: Number.isFinite(toWin) ? +toWin.toFixed(1) : null, roundsToLose: Number.isFinite(toLose) ? +toLose.toFixed(1) : null,
      hpLostShare: +hpLost.toFixed(2), verdict, exp, gold: foes.reduce((s, e) => s + e.gold, 0), battlesPerLevel: exp > 0 && need > 0 ? +(need / exp).toFixed(1) : null, best: used,
    });
  }
  return { party: partyStats.map(p => ({ id: p.id, name: p.name, level: p.level, ...Object.fromEntries(PARAM_KEYS.map((k, i) => [k, p.params[i]])) })), troops: rows, problems };
}
