// Project validator. Every finding has a stable `code`, a `level`
// (error | warning | info) and a `site` that says where to look.
//
//   error    the game will crash, soft-lock or silently do the wrong thing
//   warning  very likely a mistake, but the engine tolerates it
//   info     hygiene (unnamed switches, never-written variables, ...)

import fs from "node:fs";
import path from "node:path";
import { COMMANDS, OPENERS } from "./commands.mjs";
import { DB_FILES, KIND_LABEL, mapFileName } from "./project.mjs";
import { collectRefs, indexRefs } from "./refs.mjs";
import { lintPlugin, readPluginHeader } from "./plugins.mjs";

const ASSET_EXT = {
  "img": [".png"],
  "audio": [".ogg", ".m4a"],
  "movies": [".webm", ".mp4"],
  "effects": [".efkefc"],
};

const GAME_BREAKING = new Set(["plugin-syntax", "plugin-base-missing", "plugin-base-disabled", "plugin-base-order", "plugin-order", "plugin-command-name"]);

// ---------------------------------------------------------------------------
// Command list structure
// ---------------------------------------------------------------------------

/**
 * Structural check of one command list. Returns [{ level, code, message, index }].
 * These are the invariants the editor always produces and the interpreter relies
 * on (skipBranch walks by indent; 413 walks back to the matching indent).
 */
export function checkList(list) {
  const issues = [];
  const add = (level, code, message, index) => issues.push({ level, code, message, index });
  if (!Array.isArray(list)) {
    add("error", "list-missing", "Command list is not an array.", 0);
    return issues;
  }
  if (!list.length) {
    add("error", "list-empty", "Command list is empty. It must end with {code:0, indent:0, parameters:[]}.", 0);
    return issues;
  }
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || typeof c.code !== "number" || typeof c.indent !== "number" || !Array.isArray(c.parameters)) {
      add("error", "cmd-shape", "Command must be {code:number, indent:number, parameters:array}.", i);
      return issues;
    }
  }
  const last = list[list.length - 1];
  if (last.code !== 0 || last.indent !== 0) add("error", "list-terminator", "List must end with {code:0, indent:0, parameters:[]}.", list.length - 1);
  if (list[0].indent !== 0) add("error", "indent-start", "First command must have indent 0.", 0);

  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const spec = COMMANDS[c.code];
    if (!spec) add("warning", "cmd-unknown", `Unknown command code ${c.code} (ignored by the engine unless a plugin defines command${c.code}).`, i);
    const prev = list[i - 1];
    if (prev) {
      const d = c.indent - prev.indent;
      if (OPENERS.has(prev.code)) {
        if (d !== 1) add("error", "block-empty", `"${COMMANDS[prev.code].name}" must be followed by its body at indent ${prev.indent + 1} (an empty body is a single code-0 command at that indent).`, i);
      } else if (d > 0) {
        add("error", "indent-jump", `Indent rises from ${prev.indent} to ${c.indent} after "${COMMANDS[prev.code]?.name ?? prev.code}", which does not open a block.`, i);
      } else if (d < -1) {
        add("error", "indent-drop", `Indent drops from ${prev.indent} to ${c.indent}; each block must close one level at a time.`, i);
      } else if (d === -1 && prev.code !== 0) {
        add("error", "block-unterminated", `Block at indent ${prev.indent} must end with a code-0 command before returning to indent ${c.indent}.`, i);
      }
      if (prev.code === 0 && d >= 0 && i < list.length) {
        add("warning", "terminator-stray", "A code-0 terminator is followed by more commands at the same indent; the editor would truncate the block here.", i - 1);
      }
    }
    if (spec && spec.parent) {
      const ok = prev && (spec.parent.includes(prev.code) || prev.code === c.code) && prev.indent === c.indent;
      if (!ok) add("error", "cont-orphan", `"${spec.name}" (code ${c.code}) must directly follow code ${spec.parent.join("/")} at the same indent.`, i);
    }
    if (spec && spec.end) {
      const siblings = [];
      for (let j = i + 1; j < list.length && list[j].indent >= c.indent; j++) {
        if (list[j].indent === c.indent) siblings.push(list[j].code);
      }
      // drop continuation lines of this very command
      while (siblings.length && siblings[0] === spec.cont) siblings.shift();
      if (c.code === 111) {
        if (siblings[0] === 411) siblings.shift();
        if (siblings[0] !== 412) add("error", "branch-unclosed", "Conditional Branch (111) has no matching End (412) at the same indent.", i);
      } else if (c.code === 102) {
        const choices = Array.isArray(c.parameters[0]) ? c.parameters[0].length : 0;
        let whens = 0;
        let cancel = 0;
        while (siblings[0] === 402 || siblings[0] === 403) {
          if (siblings.shift() === 402) whens++;
          else cancel++;
        }
        if (siblings[0] !== 404) add("error", "choices-unclosed", "Show Choices (102) has no matching End (404) at the same indent.", i);
        if (whens !== choices) add("error", "choices-count", `Show Choices lists ${choices} choice(s) but has ${whens} "When" (402) branch(es).`, i);
        if (c.parameters[1] === -2 && !cancel) add("error", "choices-cancel", 'Cancel type is "branch" (-2) but there is no When Cancel (403) branch.', i);
      } else if (c.code === 112) {
        if (siblings[0] !== 413) add("error", "loop-unclosed", "Loop (112) has no matching Repeat Above (413) at the same indent, so it will not repeat.", i);
      } else if (c.code === 301) {
        let any = false;
        while ([601, 602, 603].includes(siblings[0])) {
          siblings.shift();
          any = true;
        }
        if (any && siblings[0] !== 604) add("error", "battle-unclosed", "Battle result branches (601-603) are not closed by 604.", i);
        if (!any && (c.parameters[2] || c.parameters[3])) add("warning", "battle-no-branches", "Battle allows escape/defeat but has no If Win/Escape/Lose branches; the editor always generates them.", i);
      }
    }
    if (c.code === 402) {
      // matching 102 must exist above at same indent
      let found = false;
      for (let j = i - 1; j >= 0 && list[j].indent >= c.indent; j--) {
        if (list[j].indent === c.indent && list[j].code === 102) {
          found = true;
          break;
        }
        if (list[j].indent === c.indent && ![402, 403].includes(list[j].code)) break;
      }
      if (!found) add("error", "when-orphan", "When (402) without a Show Choices (102) before it.", i);
    }
    if (c.code === 119) {
      const label = c.parameters[0];
      if (!list.some(o => o.code === 118 && o.parameters[0] === label)) add("warning", "label-missing", `Jump to Label "${label}" has no matching Label in this list (the jump does nothing).`, i);
    }
    if (c.code === 113) {
      let inLoop = false;
      for (let j = i - 1; j >= 0; j--) if (list[j].code === 112 && list[j].indent < c.indent) inLoop = true;
      if (!inLoop) add("warning", "break-outside-loop", "Break Loop outside of a Loop skips to the end of the list.", i);
    }
    if (c.code === 101) {
      const next = list[i + 1];
      if (!next || next.code !== 401) add("warning", "text-empty", "Show Text (101) has no text lines (401); the message window opens empty.", i);
      let lines = 0;
      for (let j = i + 1; j < list.length && list[j].code === 401; j++) lines++;
      if (lines > 4) add("warning", "text-overflow", `Show Text has ${lines} lines; the default window shows 4 at a time and the rest scrolls to a second page.`, i);
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

export class AssetIndex {
  constructor(root) {
    this.root = root;
    this._dirs = new Map();
  }
  _list(folder) {
    if (this._dirs.has(folder)) return this._dirs.get(folder);
    const abs = path.join(this.root, folder);
    let entry = null;
    if (fs.existsSync(abs)) {
      const exact = new Set();
      const lower = new Map();
      const walk = (dir, prefix) => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (e.isDirectory()) walk(path.join(dir, e.name), prefix + e.name + "/");
          else {
            exact.add(prefix + e.name);
            lower.set((prefix + e.name).toLowerCase(), prefix + e.name);
          }
        }
      };
      walk(abs, "");
      entry = { exact, lower };
    }
    this._dirs.set(folder, entry);
    return entry;
  }
  /** "ok" | "case" (exists with different capitalisation) | "missing" | "nofolder" */
  check(folder, name) {
    const dir = this._list(folder);
    if (!dir) return { status: "nofolder" };
    const top = folder.split("/")[0];
    const exts = ASSET_EXT[top] || [""];
    // Encrypted deployments use .png_ / .ogg_ / .m4a_
    const candidates = exts.flatMap(e => [name + e, name + e + "_"]);
    for (const c of candidates) {
      if (!dir.exact.has(c)) continue;
      let size = 1;
      try {
        size = fs.statSync(path.join(this.root, folder, c)).size;
      } catch {
        /* treat as present */
      }
      return { status: size === 0 ? "empty" : "ok", file: c };
    }
    for (const c of candidates) {
      const hit = dir.lower.get(c.toLowerCase());
      if (hit) return { status: "case", file: hit };
    }
    return { status: "missing" };
  }
}

// ---------------------------------------------------------------------------
// Whole project
// ---------------------------------------------------------------------------

/** The editor's defaults for the System.json fields that newer engine versions added. */
export const SYSTEM_ADVANCED_DEFAULTS = { windowOpacity: 192, picturesUpperLimit: 100, screenScale: 1 };

/** Names of the `advanced` fields the project's own engine files read. */
export function engineAdvancedKeys(project) {
  const keys = new Set();
  for (const f of ["rmmz_objects.js", "rmmz_managers.js", "rmmz_scenes.js", "rmmz_windows.js", "rmmz_sprites.js", "rmmz_core.js"]) {
    let src;
    try { src = fs.readFileSync(project.path("js", f), "utf8"); } catch { continue; }
    for (const m of src.matchAll(/\$dataSystem\.advanced\.(\w+)/g)) keys.add(m[1]);
  }
  return [...keys];
}

export function validateProject(project, { plugins = true, assets = true } = {}) {
  const issues = [];
  const add = (level, code, message, site, extra) => issues.push({ level, code, message, site, ...extra });

  // ---- files parse, array shape -----------------------------------------
  const required = ["System", "MapInfos", ...Object.values(DB_FILES)];
  const loaded = {};
  for (const name of required) {
    try {
      loaded[name] = project.data(name);
    } catch (e) {
      add("error", "file-unreadable", e.message, `data/${name}.json`);
    }
  }
  // ---- System.json older than the engine files ------------------------------
  // A project whose data was made by an older editor than its js/ folder lacks fields
  // the engine reads without a fallback, and stops at the title screen.
  if (loaded.System) {
    const adv = loaded.System.advanced || {};
    for (const key of engineAdvancedKeys(project)) {
      if (!(key in adv)) add("error", "system-field-missing", `System.json has no advanced.${key}, which this project's engine files read: the game stops with "Cannot read property ... of undefined" as soon as it is needed. The data is older than js/. \`rmmz fix\` adds the editor's default.`, "data/System.json");
    }
  }
  if (!fs.existsSync(project.path("package.json"))) add("warning", "no-package-json", "There is no package.json in the project folder: NW.js (the editor's playtest, rmmz playtest, a desktop build) cannot start the game without it. `rmmz fix` writes the standard one.", "package.json");

  for (const name of [...Object.values(DB_FILES), "MapInfos"]) {
    const arr = loaded[name];
    if (arr === undefined) continue;
    const site = `data/${name}.json`;
    if (!Array.isArray(arr)) {
      add("error", "db-not-array", "Top level must be an array.", site);
      continue;
    }
    if (arr.length && arr[0] !== null) add("error", "db-index0", "Element 0 must be null (ids are 1-based and equal the array index).", site);
    arr.forEach((row, i) => {
      if (i === 0) return;
      if (row === null) {
        if (name !== "MapInfos") add("error", "db-hole", `Entry ${i} is null. Only MapInfos may have holes; the editor crashes on null database rows.`, site);
        return;
      }
      if (row.id !== i) add("error", "db-id-mismatch", `Entry at index ${i} has id ${row.id}. The engine looks entries up by index, so id must equal the index.`, site);
    });
  }
  const sys = loaded.System;
  if (sys) {
    for (const key of ["switches", "variables"]) {
      if (!Array.isArray(sys[key])) add("error", "system-shape", `System.${key} must be an array of names.`, "data/System.json");
      else if (sys[key][0] !== "") add("warning", "system-index0", `System.${key}[0] should be "" (ids are 1-based).`, "data/System.json");
    }
  }

  // ---- maps --------------------------------------------------------------
  const infos = Array.isArray(loaded.MapInfos) ? loaded.MapInfos : [];
  const mapIds = project.mapIds();
  const maps = new Map();
  for (const id of mapIds) {
    const site = `data/${mapFileName(id)}.json`;
    let map;
    try {
      map = project.map(id);
    } catch (e) {
      add("error", "file-unreadable", e.message, site);
      continue;
    }
    maps.set(id, map);
    if (!infos[id]) add("warning", "map-orphan", "Map file exists but has no MapInfos entry; the editor will not list it and may overwrite it when a new map gets this id.", site);
    const expected = map.width * map.height * 6;
    if (!Array.isArray(map.data) || map.data.length !== expected) {
      add("error", "map-data-size", `data has ${map.data?.length} entries; width*height*6 = ${expected}. Never change width/height without rebuilding data (use \`rmmz map resize\`).`, site);
    }
    if (!Array.isArray(map.events)) {
      add("error", "map-events", "events must be an array.", site);
      continue;
    }
    if (map.events.length && map.events[0] !== null) add("error", "db-index0", "events[0] must be null.", site);
    const seen = new Map();
    map.events.forEach((ev, i) => {
      if (!ev) return;
      const esite = `${mapFileName(id)} event #${ev.id}${ev.name ? ` "${ev.name}"` : ""}`;
      if (ev.id !== i) add("error", "db-id-mismatch", `Event at index ${i} has id ${ev.id}.`, esite);
      if (ev.x < 0 || ev.y < 0 || ev.x >= map.width || ev.y >= map.height) add("error", "event-out-of-bounds", `Position (${ev.x},${ev.y}) is outside the ${map.width}x${map.height} map.`, esite);
      const key = ev.x + "," + ev.y;
      if (seen.has(key)) {
        const other = seen.get(key);
        const solid = e => (e.pages || []).some(p => p.priorityType === 1 && !p.through);
        if (solid(ev) && solid(other)) add("warning", "event-overlap", `Shares tile (${ev.x},${ev.y}) with event #${other.id}; both have a same-as-characters page.`, esite);
      } else seen.set(key, ev);
      if (!Array.isArray(ev.pages) || !ev.pages.length) add("error", "event-no-pages", "Event has no pages; the engine and editor both assume at least one.", esite);
    });
  }
  infos.forEach((info, id) => {
    if (!info) return;
    if (!maps.has(id) && !mapIds.includes(id)) add("error", "map-file-missing", `MapInfos lists map #${id} "${info.name}" but data/${mapFileName(id)}.json does not exist.`, "data/MapInfos.json");
    if (info.parentId && !infos[info.parentId]) add("warning", "map-parent", `Map #${id} has parentId ${info.parentId}, which does not exist.`, "data/MapInfos.json");
  });
  if (sys) {
    const start = maps.get(sys.startMapId);
    if (!sys.startMapId || !infos[sys.startMapId]) add("error", "start-map", `Player start map #${sys.startMapId} does not exist.`, "data/System.json");
    else if (start && (sys.startX >= start.width || sys.startY >= start.height)) add("error", "start-position", `Player start position (${sys.startX},${sys.startY}) is outside map #${sys.startMapId} (${start.width}x${start.height}).`, "data/System.json");
    if (!(sys.partyMembers || []).length) add("warning", "start-party", "The starting party is empty.", "data/System.json");
  }

  // ---- command list structure -------------------------------------------
  for (const entry of project.lists()) {
    for (const issue of checkList(entry.list)) {
      add(issue.level, issue.code, issue.message, `${entry.label} @${issue.index}`, { where: entry.where, index: issue.index });
    }
  }

  // ---- references --------------------------------------------------------
  const refs = collectRefs(project);
  const reported = new Set();
  const pluginHeaders = new Map();
  const assetIndex = new AssetIndex(project.root);
  for (const r of refs) {
    const site = r.index !== undefined ? `${r.site} @${r.index}` : r.site;
    if (r.kind === "asset") {
      if (!assets) continue;
      const res = assetIndex.check(r.folder, r.name);
      const key = `${r.folder}/${r.name}|${site}`;
      if (res.status === "ok" || reported.has(key)) continue;
      reported.add(key);
      if (res.status === "empty") add("warning", "asset-empty", `${r.folder}/${res.file} is a 0-byte file: it exists but cannot be decoded.`, site, { where: r.where });
      else if (res.status === "case") add("warning", "asset-case", `"${r.folder}/${r.name}" exists as "${res.file}". It loads on Windows but fails on web, macOS and Linux builds, which are case-sensitive.`, site, { where: r.where });
      else add("error", "asset-missing", `Missing file ${r.folder}/${r.name}${(ASSET_EXT[r.folder.split("/")[0]] || [""])[0]} — the game stops with "Failed to load" when it is needed.`, site, { where: r.where });
      continue;
    }
    if (r.kind === "plugin") {
      const name = r.name;
      const entry = project.plugins.find(p => p.name === name);
      if (!entry) {
        add("error", "plugin-command-missing-plugin", `Plugin command "${r.command}" targets plugin "${name}", which is not in js/plugins.js. The game throws "Method ${name}:${r.command} not found".`, site, { where: r.where });
        continue;
      }
      if (!entry.status) add("error", "plugin-command-disabled", `Plugin command "${r.command}" targets plugin "${name}", which is turned OFF.`, site, { where: r.where });
      if (!pluginHeaders.has(name)) pluginHeaders.set(name, readPluginHeader(project, name));
      const header = pluginHeaders.get(name);
      if (!header || !header.found) continue;
      const cmd = header.meta.commands.find(c => c.name === r.command);
      if (!cmd) {
        if (header.meta.commands.length) add("warning", "plugin-command-unknown", `Plugin "${name}" declares no @command "${r.command}" (declared: ${header.meta.commands.map(c => c.name).join(", ")}).`, site, { where: r.where });
        continue;
      }
      const declared = new Set(cmd.args.map(a => a.name));
      for (const key of Object.keys(r.args || {})) {
        if (!declared.has(key)) add("warning", "plugin-arg-unknown", `Argument "${key}" is not declared by ${name}.${r.command} (declared: ${[...declared].join(", ") || "none"}).`, site, { where: r.where });
      }
      for (const a of cmd.args) {
        if (!(a.name in (r.args || {}))) add("info", "plugin-arg-missing", `Argument "${a.name}" of ${name}.${r.command} is not set; the plugin receives undefined.`, site, { where: r.where });
      }
      continue;
    }
    if (r.kind === "map") {
      if (!infos[r.id]) {
        if (mapIds.includes(r.id)) add("error", "map-unregistered", `Refers to Map #${r.id}: data/${mapFileName(r.id)}.json exists (so this works in the game), but the map has no MapInfos entry. The editor does not list it and will overwrite the file when a new map gets that id.`, site, { where: r.where });
        else add("error", "ref-missing", `Refers to Map #${r.id}, which does not exist.`, site, { where: r.where });
      }
      continue;
    }
    if (r.kind === "switch" || r.kind === "variable") {
      const max = sys ? sys[r.kind === "switch" ? "switches" : "variables"].length - 1 : 0;
      if (r.id < 1 || r.id > max) {
        add("error", "ref-out-of-range", `${KIND_LABEL[r.kind]} #${r.id} is outside the defined range 1..${max}. It works at runtime but the editor cannot show or name it — raise the maximum (\`rmmz ${r.kind} name ${r.id} <name>\`).`, site, { where: r.where });
      }
      continue;
    }
    if (!DB_FILES[r.kind]) continue;
    const table = loaded[DB_FILES[r.kind]];
    if (!Array.isArray(table)) continue;
    if (r.id === 0) {
      // 0 means "none" in most optional slots; only command refs to 0 are suspicious
      if (r.index !== undefined && !(r.code === 319)) add("warning", "ref-zero", `Refers to ${KIND_LABEL[r.kind]} #0 (nothing selected).`, site, { where: r.where });
      continue;
    }
    if (!table[r.id]) add("error", "ref-missing", `Refers to ${KIND_LABEL[r.kind]} #${r.id}, which does not exist (max ${table.length - 1}).`, site, { where: r.where });
  }

  // transfer destinations in bounds
  for (const entry of project.lists()) {
    (entry.list || []).forEach((c, index) => {
      if (c.code === 201 && c.parameters[0] === 0) {
        const [, mapId, x, y] = c.parameters;
        const m = maps.get(mapId);
        if (m && (x < 0 || y < 0 || x >= m.width || y >= m.height)) {
          add("error", "transfer-out-of-bounds", `Transfer to Map #${mapId} (${x},${y}) is outside its ${m.width}x${m.height} bounds.`, `${entry.label} @${index}`, { where: entry.where, index });
        }
      }
      if (c.code === 356) {
        add("info", "plugin-command-mv", `MV-style plugin command "${c.parameters[0]}". In MZ this does nothing unless a plugin overrides Game_Interpreter.prototype.pluginCommand.`, `${entry.label} @${index}`, { where: entry.where, index });
      }
      if ((c.code === 123 || (c.code === 111 && c.parameters[0] === 2)) && entry.kind !== "map") {
        add("warning", "self-switch-outside-map", "Self switches only exist for map events; in a common event this acts on the calling event, and in a troop event it does nothing.", `${entry.label} @${index}`, { where: entry.where, index });
      }
    });
  }

  // ---- event logic lints -------------------------------------------------
  for (const [mapId, map] of maps) {
    for (const ev of map.events || []) {
      if (!ev) continue;
      const esite = `${mapFileName(mapId)} event #${ev.id}${ev.name ? ` "${ev.name}"` : ""}`;
      const set = new Set();
      for (const p of ev.pages || []) for (const c of p.list || []) if (c.code === 123 && c.parameters[1] === 0) set.add(c.parameters[0]);
      (ev.pages || []).forEach((p, i) => {
        const c = p.conditions || {};
        if (c.selfSwitchValid && !set.has(c.selfSwitchCh)) {
          add("warning", "self-switch-never-set", `Page ${i + 1} requires Self Switch ${c.selfSwitchCh}, but no command in this event turns it ON (only a script or another plugin could).`, esite, { where: { mapId, eventId: ev.id, page: i + 1 } });
        }
        if (p.trigger === 3) {
          const exits = (p.list || []).some(k => [123, 121, 122, 201, 214, 353, 354, 117, 355, 356, 357, 301].includes(k.code));
          if (!exits) add("warning", "autorun-lock", `Page ${i + 1} is Autorun and never changes a switch/variable, erases itself, transfers the player or calls other logic: it will repeat forever and freeze the game.`, esite, { where: { mapId, eventId: ev.id, page: i + 1 } });
        }
      });
    }
  }

  // ---- switch / variable hygiene ----------------------------------------
  if (sys) {
    const index = indexRefs(refs);
    for (const kind of ["switch", "variable"]) {
      const names = sys[kind === "switch" ? "switches" : "variables"];
      const byId = index.get(kind) || new Map();
      for (const [id, list] of byId) {
        if (id < 1 || id >= names.length) continue;
        // An id handed to a plugin through a typed parameter is read and written by that plugin.
        if (list.some(r => r.access === "plugin")) continue;
        const reads = list.filter(r => r.access === "read");
        const writes = list.filter(r => r.access === "write");
        const label = project.label(kind, id);
        if (reads.length && !writes.length) add("info", "never-written", `${label} is read in ${reads.length} place(s) but never written by an event command (it may be set by a plugin or script). First read: ${reads[0].site}.`, "data/System.json");
        if (writes.length && !reads.length) add("info", "never-read", `${label} is written in ${writes.length} place(s) but never read by an event command or page condition (dead state, unless a plugin or script reads it). First write: ${writes[0].site}.`, "data/System.json");
        if (!names[id]) add("info", "unnamed", `${KIND_LABEL[kind]} #${id} is used (${list.length} ref(s)) but has no name. First use: ${list[0].site}.`, "data/System.json");
      }
    }
  }

  // ---- plugins -----------------------------------------------------------
  if (plugins && project.engine !== "unknown") {
    let list = [];
    try {
      list = project.plugins;
    } catch (e) {
      add("error", "plugins-unreadable", e.message, "js/plugins.js");
    }
    const names = new Set();
    for (const entry of list) {
      const site = `js/plugins/${entry.name}.js`;
      if (names.has(entry.name)) add("warning", "plugin-duplicate", `"${entry.name}" is listed twice; PluginManager loads it only once.`, "js/plugins.js");
      names.add(entry.name);
      const file = project.path("js", "plugins", entry.name + ".js");
      if (!fs.existsSync(file)) {
        add(entry.status ? "error" : "warning", "plugin-file-missing", `Listed in plugins.js${entry.status ? " and enabled" : ""} but the file does not exist.`, site);
        continue;
      }
      if (!entry.status) continue;
      for (const issue of lintPlugin(file, project)) {
        // Most enabled plugins are third-party: surface only what breaks the game
        // at load or call time. `rmmz plugin lint <name>` gives the full review.
        if (!GAME_BREAKING.has(issue.code)) continue;
        add(issue.level, issue.code, issue.message, issue.line ? `${site}:${issue.line}` : site);
      }
    }
  }

  const order = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level]);
  return issues;
}

export function summarize(issues) {
  const count = { error: 0, warning: 0, info: 0 };
  for (const i of issues) count[i.level]++;
  return count;
}
