#!/usr/bin/env node
// rmmz — command-line toolkit for RPG Maker MZ projects.
// Zero dependencies. Node.js 18+ (playtest needs 22+).

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Project, RmmzError, normalizeKind, editorIsRunning, DB_FILES, KIND_LABEL, mapFileName } from "./lib/project.mjs";
import { COMMANDS, MOVE_COMMANDS } from "./lib/commands.mjs";
import { renderMapEvent, renderCommonEvent, renderTroop, renderList, summarizeList, describePageConditions } from "./lib/decompile.mjs";
import { collectRefs } from "./lib/refs.mjs";
import { validateProject, summarize, checkList, AssetIndex } from "./lib/validate.mjs";
import * as plugins from "./lib/plugins.mjs";
import * as maps from "./lib/maps.mjs";
import * as ops from "./lib/ops.mjs";
import * as builder from "./lib/builder.mjs";

const BOOLEAN_FLAGS = new Set([
  "json", "dry-run", "force", "info", "no-assets", "no-plugins", "help", "enable", "first", "last", "create",
  "new-game", "tour", "advance", "headed", "all", "unused", "regions", "no-backup", "strict", "version", "allow-save", "regex", "raw",
]);

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      pos.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      let key = a.slice(2);
      let value;
      const eq = key.indexOf("=");
      if (eq >= 0) {
        value = key.slice(eq + 1);
        key = key.slice(0, eq);
      } else if (BOOLEAN_FLAGS.has(key)) {
        value = true;
      } else {
        value = argv[++i];
        if (value === undefined) throw new RmmzError(`Option --${key} needs a value.`);
      }
      if (key in flags) flags[key] = [].concat(flags[key], value);
      else flags[key] = value;
    } else pos.push(a);
  }
  return { pos, flags };
}

const out = (...a) => console.log(...a);
const int = (v, what) => {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new RmmzError(`${what} must be an integer, got "${v}".`);
  return n;
};
const xy = (v, what = "position") => {
  const m = /^(-?\d+)[,x](-?\d+)$/.exec(String(v ?? ""));
  if (!m) throw new RmmzError(`${what} must look like 12,8 — got "${v}".`);
  return [Number(m[1]), Number(m[2])];
};
const list = v => (v === undefined ? [] : [].concat(v));
const need = (v, what) => {
  if (v === undefined) throw new RmmzError(`Missing ${what}. Run \`rmmz help\`.`);
  return v;
};

/** Command lists that are new or different from what was loaded (for --dry-run previews). */
function changedLists(project, dirtyLists) {
  const original = new Map();
  for (const name of new Set(dirtyLists.map(e => e.file))) {
    const snap = project.snapshotOf(name);
    if (!snap) continue;
    const add = (key, list) => original.set(name + "|" + key, JSON.stringify(list));
    if (Array.isArray(snap)) {
      for (const row of snap) {
        if (!row) continue;
        if (row.list) add("ce" + row.id, row.list);
        (row.pages || []).forEach((p, i) => add("troop" + row.id + ":" + (i + 1), p.list));
      }
    } else {
      for (const ev of snap.events || []) if (ev) (ev.pages || []).forEach((p, i) => add("ev" + ev.id + ":" + (i + 1), p.list));
    }
  }
  const found = [];
  for (const e of dirtyLists) {
    const w = e.where;
    const key = e.file + "|" + (w.commonEventId !== undefined ? "ce" + w.commonEventId : w.troopId !== undefined ? "troop" + w.troopId + ":" + w.page : "ev" + w.eventId + ":" + w.page);
    const before = original.get(key);
    if (before === undefined) found.push({ label: e.label, status: "new", list: e.list });
    else if (before !== JSON.stringify(e.list)) found.push({ label: e.label, status: "changed", list: e.list });
  }
  return found;
}

/** Gate + save. Every command that writes goes through here. */
function commit(project, flags) {
  project.detectChanges();
  const dirty = new Set(project.dirtyNames);
  const problems = [];
  const dirtyLists = [...project.lists()].filter(e => dirty.has(e.file));
  ops.polishPluginCommands(project, dirtyLists.map(e => e.list), plugins.readPluginHeader);
  for (const entry of dirtyLists) {
    for (const issue of checkList(entry.list)) if (issue.level === "error") problems.push(`${entry.label} @${issue.index}: ${issue.message}`);
  }
  if (problems.length && !flags.force) {
    throw new RmmzError(
      `Refusing to save: the edit leaves ${problems.length} structurally invalid command list(s).\n  ` +
      problems.slice(0, 12).join("\n  ") + (problems.length > 12 ? `\n  ... ${problems.length - 12} more` : "") +
      `\nNothing was written. Fix the edit, or pass --force if these errors were already there before.`
    );
  }
  const preview = flags["dry-run"] ? changedLists(project, dirtyLists) : [];
  const res = project.save({ dryRun: !!flags["dry-run"], backup: !flags["no-backup"] });
  if (flags.json) return flags["dry-run"] ? { ...res, changedLists: preview.map(p => ({ label: p.label, status: p.status })) } : res;
  for (const p of preview) {
    out(`--- ${p.status}: ${p.label}`);
    out(renderList(p.list, project));
  }
  if (!res.written.length) out("No changes.");
  else {
    out(`${flags["dry-run"] ? "Would write" : "Wrote"}: ${res.written.join(", ")}`);
    if (res.backupDir) out(`Backup: ${path.relative(project.root, res.backupDir).replace(/\\/g, "/")}  (undo with \`rmmz restore\`)`);
    if (!flags["dry-run"] && editorIsRunning()) {
      out("WARNING: the RPG Maker editor is running. It holds the project in memory and will overwrite these files on its next Save. Close the project without saving and reopen it.");
    }
  }
  return res;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

function knownCodes() {
  const codes = new Set();
  for (const f of ["validate.mjs", "plugins.mjs"]) {
    const src = fs.readFileSync(new URL("./lib/" + f, import.meta.url), "utf8");
    for (const m of src.matchAll(/"([a-z]+(?:-[a-z0-9]+)+)"/g)) codes.add(m[1]);
  }
  return codes;
}

const commands = {};

commands.info = (project, { flags }) => {
  const sys = project.system;
  const infos = project.mapInfos();
  let events = 0;
  for (const id of project.mapIds()) {
    try {
      events += (project.map(id).events || []).filter(Boolean).length;
    } catch { /* validate reports it */ }
  }
  const db = {};
  for (const kind of Object.keys(DB_FILES)) {
    try {
      db[kind] = project.table(kind).filter(Boolean).length;
    } catch {
      db[kind] = null;
    }
  }
  const pl = project.plugins;
  const data = {
    root: project.root, engine: project.engine, coreVersion: project.coreVersion, title: sys.gameTitle, locale: sys.locale,
    screen: sys.advanced ? `${sys.advanced.screenWidth}x${sys.advanced.screenHeight}` : null,
    tileSize: sys.tileSize ?? 48, battleSystem: ["turn-based", "time progress (active)", "time progress (wait)"][sys.battleSystem] ?? sys.battleSystem,
    sideView: !!sys.optSideView,
    start: { mapId: sys.startMapId, x: sys.startX, y: sys.startY },
    maps: infos.filter(Boolean).length, mapEvents: events,
    switches: sys.switches.length - 1, variables: sys.variables.length - 1, database: db,
    plugins: { enabled: pl.filter(p => p.status).length, disabled: pl.filter(p => !p.status).length },
    editorRunning: editorIsRunning(),
    runnable: ["index.html", "js/main.js", "js/rmmz_core.js"].every(f => fs.existsSync(project.path(f))),
  };
  if (flags.json) return data;
  out(`${data.title || "(untitled)"} — RPG Maker ${data.engine}${data.coreVersion ? ` corescript ${data.coreVersion}` : ""}`);
  out(`Root: ${data.root}`);
  out(`Screen ${data.screen}, tile ${data.tileSize}px, battle: ${data.battleSystem}${data.sideView ? " (side view)" : " (front view)"}, locale ${data.locale}`);
  out(`Start: ${project.label("map", data.start.mapId)} (${data.start.x},${data.start.y})`);
  out(`Maps ${data.maps} (${data.mapEvents} events) | switches ${data.switches} | variables ${data.variables}`);
  out("Database: " + Object.entries(db).map(([k, v]) => `${k} ${v ?? "?"}`).join(", "));
  out(`Plugins: ${data.plugins.enabled} enabled, ${data.plugins.disabled} disabled`);
  if (!data.runnable) out("NOTE: index.html or the engine scripts (js/rmmz_*.js) are missing, so this copy cannot be playtested. Use `rmmz trace` to check event logic, and report runtime behaviour as unverified.");
  if (data.engine !== "MZ") out("NOTE: this is not an MZ project. Read-only commands mostly work on MV; plugin tooling and playtest assume MZ.");
  if (data.editorRunning) out("NOTE: the RPG Maker editor is running — see `rmmz help` on editing while it is open.");
};

commands.validate = (project, { flags }) => {
  let issues = validateProject(project, { assets: !flags["no-assets"], plugins: !flags["no-plugins"] });
  if (flags.only) {
    const only = new Set(list(flags.only).flatMap(s => s.split(",")));
    const known = knownCodes();
    const bad = [...only].filter(c => !known.has(c));
    if (bad.length) throw new RmmzError(`Unknown validation code(s): ${bad.join(", ")}. See references/validation-codes.md. (Info-level findings are shown with --info.)`);
    issues = issues.filter(i => only.has(i.code));
  }
  const count = summarize(issues);
  if (flags.json) {
    process.exitCode = count.error ? 1 : 0;
    return { ok: count.error === 0, count, issues: flags.info ? issues : issues.filter(i => i.level !== "info") };
  }
  const shown = issues.filter(i => flags.info || i.level !== "info");
  const tag = { error: "ERROR", warning: "WARN ", info: "INFO " };
  for (const i of shown) out(`${tag[i.level]} ${i.code}  ${i.site}\n      ${i.message}`);
  out(`${shown.length ? "\n" : ""}${count.error} error(s), ${count.warning} warning(s), ${count.info} info${!flags.info && count.info ? " (show with --info)" : ""}`);
  process.exitCode = count.error ? 1 : 0;
};

commands.refs = (project, { pos, flags }) => {
  const refs = collectRefs(project);
  let hits;
  let title;
  if (pos[0] === "asset") {
    const q = need(pos[1], "asset path such as img/pictures/Logo").replace(/\\/g, "/").replace(/\.\w+$/, "");
    hits = refs.filter(r => r.kind === "asset" && `${r.folder}/${r.name}` === q);
    title = q;
  } else if (pos[0] === "plugin") {
    const name = need(pos[1], "plugin name");
    hits = refs.filter(r => r.kind === "plugin" && r.name === name && (!pos[2] || r.command === pos[2]));
    title = `plugin ${name}${pos[2] ? "." + pos[2] : ""}`;
  } else {
    const kind = normalizeKind(need(pos[0], "kind"));
    const id = int(need(pos[1], "id"), "id");
    hits = refs.filter(r => r.kind === kind && r.id === id);
    title = project.label(kind, id) + (project.exists(kind, id) ? "" : "  [DOES NOT EXIST]");
  }
  if (flags.json) return { target: title, count: hits.length, refs: hits };
  out(`${title}: ${hits.length} reference(s)`);
  for (const r of hits) {
    const acc = r.access ? (r.access === "write" ? "write" : "read ") : "     ";
    out(`  ${acc} ${r.site}${r.index !== undefined ? ` @${r.index}` : ""}${r.via ? ` (via ${r.via})` : ""}${r.kind === "plugin" ? ` ${r.command} ${JSON.stringify(r.args)}` : ""}`);
  }
};

function namesCommand(kind) {
  return (project, { pos, flags }) => {
    const sub = pos[0] || "list";
    if (sub === "list") {
      const rows = ops.usage(project, kind);
      const shown = rows.filter(r => (flags.unused ? !r.reads && !r.writes && r.name : flags.all || r.name || r.reads || r.writes));
      if (flags.json) return shown;
      for (const r of shown) {
        const note = r.outOfRange ? "  OUT OF RANGE" : !r.reads && !r.writes ? "  (unused)" : r.reads && !r.writes ? "  (never written)" : "";
        out(`#${String(r.id).padStart(4, "0")} ${JSON.stringify(r.name).padEnd(34)} read ${r.reads} / write ${r.writes}${note}`);
      }
      out(`${shown.length} shown of ${rows.length} defined. Free ids are allocated with \`rmmz ${kind} new <name>\`.`);
      return;
    }
    if (sub === "name") {
      const id = int(need(pos[1], "id"), "id");
      ops.setName(project, kind, id, need(pos[2], "name"));
      const res = commit(project, flags);
      return flags.json ? { id, name: pos[2], ...res } : undefined;
    }
    if (sub === "new") {
      const ids = pos.slice(1).map(name => ({ name, id: ops.allocate(project, kind, name) }));
      if (!ids.length) throw new RmmzError(`Give at least one name: rmmz ${kind} new <name> [<name> ...]`);
      const res = commit(project, flags);
      if (flags.json) return { allocated: ids, ...res };
      for (const a of ids) out(`${KIND_LABEL[kind]} #${a.id} = "${a.name}"`);
      return;
    }
    throw new RmmzError(`Unknown subcommand "${sub}". Use: list, name <id> <name>, new <name>...`);
  };
}
commands.switch = namesCommand("switch");
commands.variable = namesCommand("variable");

commands.db = (project, { pos, flags }) => {
  const sub = need(pos[0], "subcommand (list, get, set, add)");
  const kind = normalizeKind(need(pos[1], "kind"));
  if (kind === "switch" || kind === "variable" || kind === "map") throw new RmmzError(`Use \`rmmz ${kind}\` for ${kind} operations.`);
  if (sub === "list") {
    const grep = flags.grep ? String(flags.grep).toLowerCase() : null;
    const rows = project.table(kind).filter(r => r && (!grep || JSON.stringify(r).toLowerCase().includes(grep))).map(r => {
      const index = project.table(kind).indexOf(r);
      return { id: index, name: r.name, ...(r.id !== index ? { storedId: r.id } : {}) };
    });
    if (flags.json) return rows;
    for (const r of rows) out(`#${String(r.id).padStart(4, "0")} ${r.name}${r.storedId !== undefined ? `  [row says id ${r.storedId}: db-id-mismatch]` : ""}`);
    out(`${rows.length} ${KIND_LABEL[kind]} entr${rows.length === 1 ? "y" : "ies"} (max id ${project.maxId(kind)})`);
    return;
  }
  if (sub === "get") {
    const row = ops.dbRow(project, kind, int(need(pos[2], "id"), "id"));
    const value = pos[3] ? ops.getPath(row, pos[3]) : row;
    if (flags.json) return value;
    out(typeof value === "object" ? JSON.stringify(value, null, 2) : String(value));
    return;
  }
  const assigns = args => {
    const fields = {};
    for (const a of args) {
      const eq = a.indexOf("=");
      if (eq < 1) throw new RmmzError(`Expected field=value, got "${a}".`);
      fields[a.slice(0, eq)] = ops.parseValue(a.slice(eq + 1));
    }
    return fields;
  };
  if (sub === "set") {
    const id = int(need(pos[2], "id"), "id");
    const row = ops.dbRow(project, kind, id);
    const fields = assigns(pos.slice(3));
    if (!Object.keys(fields).length) throw new RmmzError("Nothing to set. Usage: rmmz db set <kind> <id> field=value [field=value ...]");
    const changes = [];
    for (const [p, v] of Object.entries(fields)) changes.push({ field: p, before: ops.setPath(row, p, v, { create: !!flags.create }), after: v });
    const res = commit(project, flags);
    if (flags.json) return { id, changes, ...res };
    for (const c of changes) out(`  ${c.field}: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`);
    return;
  }
  if (sub === "add") {
    const id = ops.dbAdd(project, kind, { from: flags.from ? int(flags.from, "--from") : undefined, fields: assigns(pos.slice(2)) });
    const res = commit(project, flags);
    if (flags.json) return { id, ...res };
    out(`${project.label(kind, id)} created.`);
    return;
  }
  throw new RmmzError(`Unknown db subcommand "${sub}". Use: list, get, set, add.`);
};

commands.map = (project, { pos, flags }) => {
  const sub = pos[0] || "list";
  if (sub === "list") {
    const infos = project.mapInfos();
    const rows = infos.filter(Boolean).sort((a, b) => a.order - b.order).map(i => {
      let m = null;
      try {
        m = project.map(i.id);
      } catch { /* missing file */ }
      return { id: i.id, name: i.name, parentId: i.parentId, displayName: m?.displayName ?? null, width: m?.width ?? null, height: m?.height ?? null, tilesetId: m?.tilesetId ?? null, events: m ? m.events.filter(Boolean).length : null };
    });
    if (flags.json) return rows;
    const depth = id => {
      let d = 0;
      for (let p = infos[id]?.parentId; p && infos[p] && d < 20; p = infos[p].parentId) d++;
      return d;
    };
    for (const r of rows) {
      out(`${"  ".repeat(depth(r.id))}#${String(r.id).padStart(3, "0")} ${r.name}${r.displayName ? ` ("${r.displayName}")` : ""}  ${r.width === null ? "FILE MISSING" : `${r.width}x${r.height}, tileset ${r.tilesetId}, ${r.events} event(s)`}`);
    }
    return;
  }
  if (sub === "new") {
    const id = maps.createMap(project, {
      name: flags.name, parentId: flags.parent ? int(flags.parent, "--parent") : 0,
      width: flags.width ? int(flags.width, "--width") : 17, height: flags.height ? int(flags.height, "--height") : 13,
      tilesetId: flags.tileset ? int(flags.tileset, "--tileset") : 1, fill: flags.fill ? int(flags.fill, "--fill") : 0,
      displayName: flags["display-name"] || "",
    });
    const res = commit(project, flags);
    if (flags.json) return { id, ...res };
    out(`Map #${id} created.`);
    return;
  }
  const mapId = int(need(pos[1], "map id"), "map id");
  const map = project.map(mapId);
  const tileset = (() => {
    try {
      return project.table("tileset")[map.tilesetId];
    } catch {
      return null;
    }
  })();
  if (sub === "show") {
    const sys = project.system;
    const start = sys.startMapId === mapId ? { x: sys.startX, y: sys.startY } : null;
    const view = maps.renderAscii(map, { flags: tileset?.flags || [], mode: flags.regions ? "region" : flags.mode || "pass", start });
    const info = project.mapInfos()[mapId];
    if (flags.json) return { id: mapId, name: info?.name, width: map.width, height: map.height, tilesetId: map.tilesetId, ascii: view.text, events: view.legend };
    out(`Map #${mapId} "${info?.name ?? "?"}"${map.displayName ? ` (display "${map.displayName}")` : ""} — ${map.width}x${map.height}, ${project.label("tileset", map.tilesetId)}`);
    const extras = [];
    if (map.autoplayBgm) extras.push(`BGM ${map.bgm.name}`);
    if (map.autoplayBgs) extras.push(`BGS ${map.bgs.name}`);
    if (map.parallaxName) extras.push(`parallax ${map.parallaxName}`);
    if ((map.encounterList || []).length) extras.push(`${map.encounterList.length} encounter(s) every ~${map.encounterStep} steps`);
    if (map.note) extras.push(`note ${JSON.stringify(map.note)}`);
    if (extras.length) out(extras.join(" | "));
    out(view.text);
    out(flags.regions ? "Legend: region id 1-9 a-z, . none" : (flags.mode === "layer" ? "Legend: hex digit = layers holding a tile (1 L1, 2 L2, 4 L3, 8 L4)" : "Legend: . walkable  # blocked  : partly blocked  (blank) no tile  @ player start"));
    for (const e of view.legend) {
      const ev = map.events[e.id];
      const p = ev.pages[0];
      out(`  ${e.mark} #${e.id} "${e.name}" (${e.x},${e.y}) — ${ev.pages.length} page(s); page 1: ${summarizeList(p.list)}`);
    }
    return;
  }
  if (sub === "tile") {
    const [x, y] = xy(need(pos[2], "x,y"));
    if (!maps.inBounds(map, x, y)) throw new RmmzError(`(${x},${y}) is outside the ${map.width}x${map.height} map.`);
    const layers = [0, 1, 2, 3].map(z => maps.getTile(map, x, y, z));
    const fl = tileset?.flags || [];
    const data = {
      x, y, layers, shadow: maps.getTile(map, x, y, 4), region: maps.getTile(map, x, y, 5),
      passable: maps.passableMask(map, fl, x, y), ...maps.terrainFlags(map, fl, x, y),
      events: maps.eventAt(map, x, y).map(e => ({ id: e.id, name: e.name })),
    };
    if (flags.json) return data;
    layers.forEach((id, z) => out(`layer ${z + 1}: ${id} — ${maps.describeTile(id)}`));
    const dirs = [[1, "down"], [2, "left"], [4, "right"], [8, "up"]].filter(([b]) => data.passable & b).map(([, n]) => n);
    out(`region ${data.region}, shadow ${data.shadow}, terrain tag ${data.terrainTag}, passable: ${dirs.length === 4 ? "all directions" : dirs.join(", ") || "blocked"}${data.bush ? ", bush" : ""}${data.ladder ? ", ladder" : ""}${data.counter ? ", counter" : ""}${data.damage ? ", damage floor" : ""}`);
    for (const e of data.events) out(`event #${e.id} "${e.name}"`);
    return;
  }
  if (sub === "resize") {
    const w = int(need(pos[2], "width"), "width");
    const h = int(need(pos[3], "height"), "height");
    const [ox, oy] = flags.offset ? xy(flags.offset, "--offset") : [0, 0];
    maps.resizeMap(map, w, h, { offsetX: ox, offsetY: oy });
    const res = commit(project, flags);
    if (flags.json) return { id: mapId, width: w, height: h, ...res };
    out(`Map #${mapId} is now ${w}x${h}.`);
    return;
  }
  if (sub === "paint") {
    const layerArg = need(pos[2], "layer (1-4, shadow, region)");
    const z = layerArg === "region" ? 5 : layerArg === "shadow" ? 4 : int(layerArg, "layer") - 1;
    const [x0, y0] = xy(need(pos[3], "x0,y0"));
    const [x1, y1] = xy(need(pos[4], "x1,y1"));
    const tile = int(need(pos[5], "tile id"), "tile id");
    const n = maps.paintRect(map, z, x0, y0, x1, y1, tile);
    const res = commit(project, flags);
    if (flags.json) return { id: mapId, tiles: n, ...res };
    out(`Painted ${n} tile(s) on ${layerArg === "region" ? "the region layer" : "layer " + layerArg}.`);
    return;
  }
  throw new RmmzError(`Unknown map subcommand "${sub}". Use: list, show, tile, new, resize, paint.`);
};

commands.event = (project, { pos, flags }) => {
  const sub = need(pos[0], "subcommand (list, show, add, delete, move, copy)");
  const mapId = int(need(pos[1], "map id"), "map id");
  const map = project.map(mapId);
  if (sub === "list") {
    const rows = map.events.filter(Boolean).map(ev => ({
      id: ev.id, name: ev.name, x: ev.x, y: ev.y, note: ev.note,
      pages: ev.pages.map((p, i) => ({ page: i + 1, trigger: p.trigger, conditions: describePageConditions(p.conditions, project), summary: summarizeList(p.list) })),
    }));
    if (flags.json) return rows;
    const trig = ["action", "player touch", "event touch", "autorun", "parallel"];
    for (const r of rows) {
      out(`#${String(r.id).padStart(3, "0")} "${r.name}" (${r.x},${r.y})${r.note ? `  note ${JSON.stringify(r.note)}` : ""}`);
      for (const p of r.pages) out(`     p${p.page} [${trig[p.trigger] ?? p.trigger}] ${p.conditions.length ? "if " + p.conditions.join(" AND ") + " — " : ""}${p.summary}`);
    }
    out(`${rows.length} event(s) on map #${mapId}.`);
    return;
  }
  if (sub === "add") {
    const [x, y] = xy(need(flags.at, "--at x,y"));
    const img = flags.image ? String(flags.image).split(",") : null;
    const ev = builder.event({
      name: flags.name || "", note: flags.note || "", x, y,
      pages: [{
        trigger: flags.trigger || "action",
        priority: flags.priority,
        image: img ? { characterName: img[0], characterIndex: Number(img[1] || 0), direction: flags.direction || 2 } : undefined,
        list: b => {
          for (const t of list(flags.text)) b.text(String(t).replace(/\\n/g, "\n"), { name: flags.speaker || "" });
        },
      }],
    });
    const id = maps.addEvent(map, ev);
    const res = commit(project, flags);
    if (flags.json) return { mapId, eventId: id, ...res };
    out(`Event #${id} created on map #${mapId} at (${x},${y}).`);
    return;
  }
  const eventId = int(need(pos[2], "event id"), "event id");
  if (sub === "show") {
    const ev = maps.getEvent(map, eventId, mapId);
    if (flags.json) return flags.page ? ev.pages[int(flags.page, "--page") - 1] : ev;
    out(renderMapEvent(ev, mapId, project, { page: flags.page ? int(flags.page, "--page") : undefined, raw: !!flags.raw }));
    return;
  }
  if (sub === "delete") {
    const ev = maps.getEvent(map, eventId, mapId);
    maps.removeEvent(map, eventId);
    const res = commit(project, flags);
    if (flags.json) return { mapId, eventId, ...res };
    out(`Event #${eventId} "${ev.name}" deleted from map #${mapId}.`);
    return;
  }
  if (sub === "move") {
    const [x, y] = xy(need(pos[3], "x,y"));
    maps.moveEvent(map, eventId, x, y);
    const res = commit(project, flags);
    if (flags.json) return { mapId, eventId, x, y, ...res };
    out(`Event #${eventId} moved to (${x},${y}).`);
    return;
  }
  if (sub === "copy") {
    const [x, y] = xy(need(pos[3], "x,y"));
    const destId = flags["to-map"] ? int(flags["to-map"], "--to-map") : mapId;
    const dest = project.map(destId);
    const clone = structuredClone(maps.getEvent(map, eventId, mapId));
    clone.x = x;
    clone.y = y;
    if (flags.name) clone.name = flags.name;
    const id = maps.addEvent(dest, clone);
    const res = commit(project, flags);
    if (flags.json) return { mapId: destId, eventId: id, ...res };
    out(`Copied to map #${destId} as event #${id} at (${x},${y}). Self switches start OFF for the copy.`);
    return;
  }
  throw new RmmzError(`Unknown event subcommand "${sub}". Use: list, show, add, delete, move, copy.`);
};

commands.ce = (project, { pos, flags }) => {
  const sub = pos[0] || "list";
  const table = project.table("commonEvent");
  if (sub === "list") {
    const rows = table.filter(Boolean).filter(c => flags.all || c.name || c.list.length > 1).map(c => ({ id: c.id, name: c.name, trigger: c.trigger, switchId: c.switchId, summary: summarizeList(c.list) }));
    if (flags.json) return rows;
    for (const r of rows) out(`#${String(r.id).padStart(4, "0")} "${r.name}" ${r.trigger ? `[${["", "autorun", "parallel"][r.trigger]} while ${project.label("switch", r.switchId)}] ` : ""}— ${r.summary}`);
    out(`${rows.length} common event(s) in use (max id ${table.length - 1}).`);
    return;
  }
  if (sub === "show") {
    const ce = ops.dbRow(project, "commonEvent", int(need(pos[1], "id"), "id"));
    if (flags.json) return ce;
    out(renderCommonEvent(ce, project, { raw: !!flags.raw }));
    return;
  }
  throw new RmmzError(`Unknown ce subcommand "${sub}". Use: list, show <id>. Create one with \`rmmz db add commonEvent name=...\` and fill it with \`rmmz run\`.`);
};

commands.troop = (project, { pos, flags }) => {
  const sub = pos[0] || "list";
  if (sub === "list") return commands.db(project, { pos: ["list", "troop"], flags });
  if (sub === "show") {
    const t = ops.dbRow(project, "troop", int(need(pos[1], "id"), "id"));
    if (flags.json) return t;
    out(renderTroop(t, project, { page: flags.page ? int(flags.page, "--page") : undefined, raw: !!flags.raw }));
    return;
  }
  throw new RmmzError(`Unknown troop subcommand "${sub}". Use: list, show <id>.`);
};

commands.trace = async (project, { pos, flags }) => {
  const sim = await import("./lib/simulate.mjs");
  const pairs = (v, what, conv) => {
    const o = {};
    for (const part of list(v).flatMap(s => String(s).split(","))) {
      const m = /^(\w+)(?:=(.+))?$/.exec(part.trim());
      if (!m) throw new RmmzError(`Expected ${what} like 3=on,5=off — got "${part}".`);
      o[m[1]] = conv(m[2]);
    }
    return o;
  };
  const onoff = v => v === undefined || /^(on|true|1)$/i.test(v);
  const num = v => (v === undefined ? 1 : Number(v));
  const init = {
    switches: pairs(flags.switch, "--switch", onoff), variables: pairs(flags.var ?? flags.variable, "--var", num),
    items: pairs(flags.item, "--item", num), weapons: pairs(flags.weapon, "--weapon", num), armors: pairs(flags.armor, "--armor", num),
    gold: flags.gold ? int(flags.gold, "--gold") : 0,
    party: flags.party ? String(flags.party).split(",").map(n => int(n, "--party")) : undefined,
  };
  const run = {
    choices: flags.choice ? list(flags.choice).flatMap(s => String(s).split(",")).map(c => (c === "cancel" ? "cancel" : int(c, "--choice"))) : [],
    inputs: flags.input ? String(flags.input).split(",").map(Number) : [],
    battle: flags.battle || "win",
  };
  const times = flags.times ? int(flags.times, "--times") : 1;
  const state = sim.newState(project, init);
  const out_ = { target: null, runs: [], changes: [], unsimulated: 0 };
  const lines = [];
  const show = r => {
    for (const t of r.trace) lines.push(`  ${"  ".repeat(t.depth)}@${String(t.index).padStart(3, "0")} ${t.kind.padEnd(6)} ${t.text}`);
    if (r.ended !== "end") lines.push(`  ended: ${r.ended}`);
  };
  const before = structuredClone(state);

  if (pos[0] === "ce") {
    const ce = ops.dbRow(project, "commonEvent", int(need(pos[1], "common event id"), "id"));
    out_.target = `Common Event #${ce.id} "${ce.name}"`;
    lines.push(out_.target);
    for (let t = 0; t < times; t++) {
      if (times > 1) lines.push(`Run ${t + 1}:`);
      const r = sim.runList(project, ce.list, state, { ...run, mapId: 0, eventId: 0 });
      run.choices = run.choices.slice(run.choices.length - r.choicesLeft);
      out_.runs.push(r);
      out_.unsimulated += r.unsimulated;
      show(r);
    }
  } else {
    const mapId = int(need(pos[0], "map id (or `ce <id>`)"), "map id");
    const ev = maps.getEvent(project.map(mapId), int(need(pos[1], "event id"), "event id"), mapId);
    state.mapId = mapId;
    for (const ch of list(flags.self).flatMap(s => String(s).split(","))) state.selfSwitches[`${mapId},${ev.id},${ch.toUpperCase()}`] = true;
    Object.assign(before, structuredClone(state));
    out_.target = `Map ${mapId} event #${ev.id} "${ev.name}"`;
    lines.push(out_.target);
    const trig = ["Action Button", "Player Touch", "Event Touch", "Autorun", "Parallel"];
    for (let t = 0; t < times; t++) {
      const idx = flags.page ? int(flags.page, "--page") - 1 : sim.activePageIndex(ev, state, mapId);
      if (idx < 0 || !ev.pages[idx]) {
        lines.push(`Interaction ${t + 1}: no page's conditions are met — the event is not on the map.`);
        out_.runs.push({ page: null });
        break;
      }
      lines.push(`Interaction ${t + 1}: page ${idx + 1} (${trig[ev.pages[idx].trigger] ?? "?"})`);
      const r = sim.runList(project, ev.pages[idx].list, state, { ...run, mapId, eventId: ev.id });
      run.choices = run.choices.slice(run.choices.length - r.choicesLeft);
      out_.runs.push({ page: idx + 1, ...r });
      out_.unsimulated += r.unsimulated;
      show(r);
      if (r.erased || r.ended === "gameover" || r.ended === "title" || r.ended === "limit") break;
    }
    const next = sim.activePageIndex(ev, state, mapId);
    out_.nextPage = next + 1;
    lines.push(next < 0 ? "Afterwards: no page is active (the event disappears)." : `Afterwards: page ${next + 1} is active.`);
  }
  out_.changes = sim.diffState(project, before, state);
  if (flags.json) return out_;
  for (const l of lines) out(l);
  out(out_.changes.length ? "State changes:\n  " + out_.changes.join("\n  ") : "State changes: none");
  if (out_.unsimulated) out(`${out_.unsimulated} command(s) were not simulated (scripts, plugin commands, unsupported conditions); their effects are unknown.`);
  out("This is a static simulation of flow and state. Timing, movement, plugins and anything visual need a real playtest.");
};

commands.find = (project, { pos, flags }) => {
  const needle = need(pos[0], "text to search for");
  let re = null;
  if (flags.regex) {
    try {
      re = new RegExp(needle, "i");
    } catch (e) {
      throw new RmmzError(`Invalid regular expression: ${e.message}`);
    }
  }
  const test = s => typeof s === "string" && (re ? re.test(s) : s.toLowerCase().includes(needle.toLowerCase()));
  const hits = [];
  const TEXT_CODES = new Set([101, 401, 405, 108, 408, 355, 655, 356, 118, 119, 320, 324, 325, 402]);
  for (const entry of project.lists()) {
    (entry.list || []).forEach((c, index) => {
      let text = null;
      if (c.code === 101) text = test(c.parameters[4]) ? `(speaker name) ${c.parameters[4]}` : null;
      else if (TEXT_CODES.has(c.code)) text = c.parameters.filter(p => typeof p === "string").find(test) ?? null;
      else if (c.code === 102) text = (c.parameters[0] || []).find(test) ?? null;
      else if (c.code === 357) text = test(JSON.stringify(c.parameters)) ? `${c.parameters[0]}.${c.parameters[1]} ${JSON.stringify(c.parameters[3])}` : null;
      else if (c.code === 111 && c.parameters[0] === 12) text = test(c.parameters[1]) ? c.parameters[1] : null;
      else if (c.code === 122 && c.parameters[3] === 4) text = test(c.parameters[4]) ? c.parameters[4] : null;
      if (text !== null) hits.push({ site: entry.label, index, where: entry.where, code: c.code, text });
    });
  }
  for (const id of project.mapIds()) {
    let map;
    try {
      map = project.map(id);
    } catch {
      continue;
    }
    for (const ev of map.events || []) if (ev && (test(ev.name) || test(ev.note))) hits.push({ site: `${mapFileName(id)} event #${ev.id}`, where: { mapId: id, eventId: ev.id }, text: `name "${ev.name}"${ev.note ? ` note ${JSON.stringify(ev.note)}` : ""}` });
  }
  for (const [kind, file] of Object.entries(DB_FILES)) {
    let table;
    try {
      table = project.data(file);
    } catch {
      continue;
    }
    for (const row of table) {
      if (!row) continue;
      for (const key of ["name", "nickname", "profile", "description", "note", "message1", "message2", "message3", "message4"]) {
        if (test(row[key])) hits.push({ site: `${KIND_LABEL[kind]} #${row.id} ${key}`, text: row[key] });
      }
    }
  }
  if (flags.json) return hits;
  for (const h of hits) out(`${h.site}${h.index !== undefined ? ` @${h.index}` : ""}: ${String(h.text).replace(/\n/g, "\\n").slice(0, 160)}`);
  out(`${hits.length} match(es).`);
};

commands.text = (project, { pos, flags }) => {
  const sub = need(pos[0], "subcommand (export, import)");
  if (sub === "export") {
    const mapsFilter = flags.map ? list(flags.map).flatMap(s => String(s).split(",")).map(n => int(n, "--map")) : undefined;
    const entries = ops.exportText(project, { maps: mapsFilter }).map(e => ({ ...e, original: e.text }));
    const json = JSON.stringify(entries, null, 2);
    if (flags.out) {
      fs.writeFileSync(flags.out, json + "\n", "utf8");
      if (flags.json) return { file: flags.out, entries: entries.length };
      out(`${entries.length} entr${entries.length === 1 ? "y" : "ies"} written to ${flags.out}. Edit "text" (and "speaker"); leave "id" and "original" alone, then run \`rmmz text import ${flags.out}\`.`);
      return;
    }
    out(json);
    return;
  }
  if (sub === "import") {
    const file = need(pos[1], "file to import");
    let entries;
    try {
      entries = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (e) {
      throw new RmmzError(`Cannot read ${file}: ${e.message}`);
    }
    const r = ops.importText(project, entries, { force: !!flags.force });
    const res = commit(project, flags);
    if (flags.json) return { ...r, ...res };
    out(`${r.changed} changed, ${r.unchanged} unchanged, ${r.conflicts.length} conflict(s), ${r.missing.length} not found.`);
    if (r.conflicts.length) out(`Conflicts (text changed in the project since the export; re-export or pass --force):\n  ${r.conflicts.join("\n  ")}`);
    if (r.missing.length) out(`Not found (the list was edited since the export):\n  ${r.missing.join("\n  ")}`);
    return;
  }
  throw new RmmzError(`Unknown text subcommand "${sub}". Use: export, import.`);
};

commands.plugin = (project, { pos, flags, standalone }) => {
  const sub = pos[0] || "list";
  if (sub === "lint") {
    const targets = pos.slice(1);
    const files = [];
    if (targets.length) {
      for (const t of targets) {
        if (fs.existsSync(t) && fs.statSync(t).isFile()) files.push(path.resolve(t));
        else if (project) files.push(plugins.pluginFile(project, t.replace(/\.js$/i, "")));
        else throw new RmmzError(`"${t}" is not a file, and there is no project to look it up in.`);
      }
    } else {
      if (!project) throw new RmmzError("Give a plugin file to lint, or run inside a project.");
      for (const p of project.plugins) if (flags.all || p.status) files.push(plugins.pluginFile(project, p.name));
    }
    const results = files.map(f => ({ file: project ? path.relative(project.root, f).replace(/\\/g, "/") : f, issues: plugins.lintPlugin(f, project && path.resolve(f).startsWith(project.root) ? project : null) }));
    const errors = results.reduce((n, r) => n + r.issues.filter(i => i.level === "error").length, 0);
    process.exitCode = errors ? 1 : 0;
    if (flags.json) return { ok: errors === 0, results };
    const tag = { error: "ERROR", warning: "WARN ", info: "INFO " };
    for (const r of results) {
      const shown = r.issues.filter(i => flags.info || i.level !== "info" || targets.length);
      if (!shown.length) {
        if (targets.length) out(`${r.file}: OK`);
        continue;
      }
      out(r.file);
      for (const i of shown) out(`  ${tag[i.level]} ${i.code}${i.line ? ` (line ${i.line})` : ""}: ${i.message}`);
    }
    out(`${results.length} plugin(s) checked, ${errors} error(s).`);
    return;
  }
  if (sub === "new") {
    const name = need(pos[1], "plugin name");
    const source = plugins.scaffoldPlugin({
      name, desc: flags.desc, author: flags.author, help: flags["help-text"],
      params: list(flags.param), commands: list(flags.command), base: list(flags.base), orderAfter: list(flags["order-after"]),
    });
    const file = project ? plugins.pluginFile(project, name) : path.resolve(flags.out || name + ".js");
    if (fs.existsSync(file) && !flags.force) throw new RmmzError(`${file} already exists. Pass --force to overwrite.`);
    if (flags["dry-run"]) {
      out(source);
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source, "utf8");
    let registered = false;
    if (project && flags.enable && !project.plugins.some(p => p.name === name)) {
      project.plugins.push(plugins.defaultEntry(name, plugins.parseHeader(source)));
      project.markPluginsDirty();
      commit(project, { ...flags, json: true });
      registered = true;
    }
    if (flags.json) return { file, registered };
    out(`Created ${project ? path.relative(project.root, file).replace(/\\/g, "/") : file}${registered ? " and enabled it in js/plugins.js" : project ? " (not enabled yet: `rmmz plugin add " + name + "`)" : ""}.`);
    return;
  }
  if (standalone) throw new RmmzError("This plugin subcommand needs a project.");
  const pl = project.plugins;
  if (sub === "list") {
    const rows = pl.map((p, i) => {
      const exists = fs.existsSync(plugins.pluginFile(project, p.name));
      const header = exists ? plugins.readPluginHeader(project, p.name) : null;
      return { order: i + 1, name: p.name, status: p.status, fileExists: exists, target: header?.meta.target.join(" ") || null, commands: header?.meta.commands.length ?? 0, params: Object.keys(p.parameters || {}).length, description: p.description };
    });
    if (flags.json) return rows;
    for (const r of rows) out(`${String(r.order).padStart(3)}. ${r.status ? "ON " : "off"} ${r.name}${r.fileExists ? "" : "  [FILE MISSING]"}${r.target && r.target !== "MZ" ? `  [target ${r.target}]` : ""} — ${r.commands} command(s), ${r.params} param(s) — ${r.description}`);
    return;
  }
  const name = need(pos[1], "plugin name");
  if (sub === "info") {
    const header = plugins.readPluginHeader(project, name);
    if (!header) throw new RmmzError(`js/plugins/${name}.js does not exist.`);
    const entry = pl.find(p => p.name === name) || null;
    if (flags.json) return { name, entry, ...header };
    const m = header.meta;
    out(`${name} — ${m.plugindesc || "(no description)"}`);
    out(`target ${m.target.join(" ") || "(none)"} | author ${m.author || "?"} | ${entry ? (entry.status ? "enabled" : "disabled") + ` at position ${pl.indexOf(entry) + 1}` : "not in plugins.js"}`);
    if (m.base.length) out(`requires: ${m.base.join(", ")}`);
    if (m.orderAfter.length) out(`loads after: ${m.orderAfter.join(", ")}`);
    if (m.orderBefore.length) out(`loads before: ${m.orderBefore.join(", ")}`);
    if (m.commands.length) {
      out("commands:");
      for (const c of m.commands) out(`  ${c.name}(${c.args.map(a => `${a.name}: ${a.type}${a.default !== undefined ? " = " + a.default : ""}`).join(", ")})${c.text ? ` — ${c.text}` : ""}`);
    }
    if (m.params.length) {
      out("parameters:");
      for (const p of m.params) out(`  ${p.name}: ${p.type}${p.default !== undefined ? ` (default ${JSON.stringify(p.default)})` : ""}${entry && p.name in entry.parameters ? ` = ${JSON.stringify(entry.parameters[p.name])}` : ""}`);
    }
    if (flags.help && m.help) out("\n" + m.help);
    return;
  }
  if (sub === "params") {
    const entry = plugins.findPlugin(project, name);
    const header = plugins.readPluginHeader(project, entry.name);
    const decoded = {};
    for (const [k, v] of Object.entries(entry.parameters || {})) {
      const decl = header?.meta.params.find(p => p.name === k);
      decoded[k] = decl ? plugins.decodeParam(v, decl.type, header.structs) : v;
    }
    if (flags.json) return decoded;
    out(JSON.stringify(decoded, null, 2));
    return;
  }
  if (sub === "set") {
    const entry = plugins.findPlugin(project, name);
    const header = plugins.readPluginHeader(project, entry.name);
    const changes = [];
    for (const a of pos.slice(2)) {
      const eq = a.indexOf("=");
      if (eq < 1) throw new RmmzError(`Expected param=value, got "${a}".`);
      const key = a.slice(0, eq);
      const decl = header?.meta.params.find(p => p.name === key);
      if (header?.found && !decl && !flags.create) throw new RmmzError(`Plugin "${entry.name}" declares no @param "${key}" (declared: ${header.meta.params.map(p => p.name).join(", ") || "none"}). Pass --create to set it anyway.`);
      const raw = a.slice(eq + 1);
      const structured = decl && (/\[\]$/.test(decl.type) || /^struct</.test(decl.type));
      const value = structured ? plugins.encodeParam(ops.parseValue(raw), decl.type, header.structs) : raw;
      changes.push({ param: key, before: entry.parameters[key], after: value });
      entry.parameters[key] = value;
    }
    if (!changes.length) throw new RmmzError("Nothing to set. Usage: rmmz plugin set <name> param=value [...]");
    project.markPluginsDirty();
    const res = commit(project, flags);
    if (flags.json) return { name: entry.name, changes, ...res };
    for (const c of changes) out(`  ${c.param}: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`);
    return;
  }
  const place = entry => {
    const others = pl.filter(p => p !== entry);
    let at = others.length;
    if (flags.first) at = 0;
    else if (flags.before) at = others.indexOf(plugins.findPlugin(project, flags.before));
    else if (flags.after) at = others.indexOf(plugins.findPlugin(project, flags.after)) + 1;
    others.splice(at, 0, entry);
    pl.length = 0;
    pl.push(...others);
  };
  if (sub === "enable" || sub === "disable") {
    const entry = plugins.findPlugin(project, name);
    entry.status = sub === "enable";
    project.markPluginsDirty();
    const res = commit(project, flags);
    if (flags.json) return { name: entry.name, status: entry.status, ...res };
    out(`${entry.name} is now ${entry.status ? "ON" : "off"}.`);
    return;
  }
  if (sub === "add") {
    if (pl.some(p => p.name === name)) throw new RmmzError(`"${name}" is already in js/plugins.js (use enable/move).`);
    const header = plugins.readPluginHeader(project, name);
    if (!header) throw new RmmzError(`js/plugins/${name}.js does not exist. Put the file there first.`);
    const entry = plugins.defaultEntry(name, header);
    place(entry);
    project.markPluginsDirty();
    const res = commit(project, flags);
    const order = plugins.lintLoadOrder(name, header.meta, project);
    if (flags.json) return { name, position: pl.indexOf(entry) + 1, orderIssues: order, ...res };
    out(`${name} added at position ${pl.indexOf(entry) + 1} with ${Object.keys(entry.parameters).length} default parameter(s).`);
    for (const i of order) out(`  ${i.level.toUpperCase()}: ${i.message}`);
    return;
  }
  if (sub === "remove") {
    const entry = plugins.findPlugin(project, name);
    pl.splice(pl.indexOf(entry), 1);
    project.markPluginsDirty();
    const res = commit(project, flags);
    if (flags.json) return { name: entry.name, ...res };
    out(`${entry.name} removed from js/plugins.js (the .js file is untouched).`);
    return;
  }
  if (sub === "move") {
    const entry = plugins.findPlugin(project, name);
    if (!flags.first && !flags.last && !flags.before && !flags.after) throw new RmmzError("Say where: --first, --last, --before <plugin> or --after <plugin>.");
    place(entry);
    project.markPluginsDirty();
    const res = commit(project, flags);
    if (flags.json) return { name: entry.name, position: pl.indexOf(entry) + 1, ...res };
    out(`${entry.name} is now at position ${pl.indexOf(entry) + 1}.`);
    return;
  }
  throw new RmmzError(`Unknown plugin subcommand "${sub}". Use: list, info, lint, new, add, remove, enable, disable, move, params, set.`);
};

commands.assets = (project, { flags }) => {
  const refs = collectRefs(project).filter(r => r.kind === "asset");
  const index = new AssetIndex(project.root);
  const used = new Map();
  for (const r of refs) {
    const key = `${r.folder}/${r.name}`;
    if (!used.has(key)) used.set(key, { path: key, status: index.check(r.folder, r.name).status, uses: 0, firstUse: r.site });
    used.get(key).uses++;
  }
  const rows = [...used.values()].sort((a, b) => a.path.localeCompare(b.path));
  const missing = rows.filter(r => r.status !== "ok");
  if (flags.json) return { referenced: rows.length, missing };
  if (flags.all) for (const r of rows) out(`${r.status === "ok" ? "ok     " : r.status.padEnd(7)} ${r.path}  (${r.uses} use(s))`);
  else for (const r of missing) out(`${r.status.padEnd(7)} ${r.path}  — first used by ${r.firstUse}`);
  out(`${rows.length} asset(s) referenced by data files, ${missing.length} not found. (Assets used only from plugins or scripts are not tracked.)`);
  process.exitCode = missing.some(r => r.status === "missing") ? 1 : 0;
};

commands.run = async (project, { pos, flags }) => {
  const file = path.resolve(need(pos[0], "script file"));
  if (!fs.existsSync(file)) throw new RmmzError(`Script not found: ${file}`);
  const mod = await import(pathToFileURL(file).href + `?t=${Date.now()}`);
  if (typeof mod.default !== "function") throw new RmmzError(`${file} must \`export default async function (api) { ... }\`.`);
  const logs = [];
  const api = {
    project, args: pos.slice(1), flags,
    EventBuilder: builder.EventBuilder, cond: builder.cond, move: builder.move, route: builder.route, page: builder.page, event: builder.event,
    maps, ops, plugins,
    /** Command list at an address: {mapId,eventId,page} | {commonEventId} | {troopId,page} */
    list: where => ops.resolveList(project, where).list,
    insert: ops.insertCommands, append: ops.appendCommands, remove: ops.removeCommands, replace: ops.replaceCommands, move: ops.moveCommands,
    findEvent: (mapId, name) => ops.findEvent(project, mapId, name),
    /** Replace a whole list with freshly built commands. */
    setList: (where, content) => {
      const target = ops.resolveList(project, where);
      target.owner.list = builder.toList(content);
      return target.owner.list;
    },
    addEvent: (mapId, def) => maps.addEvent(project.map(mapId), builder.event(def)),
    log: (...a) => (flags.json ? logs.push(a.map(String).join(" ")) : out(...a)),
  };
  const result = await mod.default(api);
  const res = commit(project, flags);
  if (flags.json) return { result: result ?? null, logs, ...res };
};

commands.playtest = async (project, { flags }) => {
  const { runPlaytest } = await import("./lib/playtest.mjs");
  const opts = {
    runner: flags.runner, nwjs: flags.nwjs, browser: flags.browser, headed: !!flags.headed,
    timeout: flags.timeout ? int(flags.timeout, "--timeout") * 1000 : undefined,
    newGame: !!flags["new-game"],
    map: flags.map ? String(flags.map).split(",").map(n => int(n, "--map")) : undefined,
    tour: flags.tour ? (flags.maps ? String(flags.maps).split(",").map(n => int(n, "--maps")) : true) : undefined,
    commonEvent: flags["common-event"] ? int(flags["common-event"], "--common-event") : undefined,
    advance: !!flags.advance,
    wait: flags.wait ? int(flags.wait, "--wait") : undefined,
    settle: flags.settle ? int(flags.settle, "--settle") : undefined,
    eval: flags["eval-file"] ? fs.readFileSync(flags["eval-file"], "utf8") : flags.eval,
    screenshot: flags.screenshot, shotsDir: flags.shots, allowSave: !!flags["allow-save"],
  };
  for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
  const report = await runPlaytest(project, opts);
  process.exitCode = report.ok ? 0 : 1;
  if (flags.json) return report;
  out(`Runner: ${report.runner}. Booted in ${report.bootMs ?? "?"} ms. Ended on ${report.scene}${report.mapId ? ` (map ${report.mapId})` : ""}.`);
  for (const s of report.steps) {
    if (s.step === "tour") out(`  map #${String(s.mapId).padStart(3, "0")} ${s.name}: ${s.ok ? "ok" : s.landedOn !== s.mapId ? `FAILED (ended on map ${s.landedOn})` : "ERRORS"}`);
  }
  for (const e of report.errors) out(`ERROR [${e.type}]${e.context ? ` (${e.context})` : ""} ${e.message}`);
  for (const w of report.warnings) out(`WARN  [${w.type}]${w.context ? ` (${w.context})` : ""} ${w.message}`);
  if (report.result !== undefined) out(`Result: ${typeof report.result === "string" ? report.result : JSON.stringify(report.result, null, 2)}`);
  if (report.screenshot) out(`Screenshot: ${report.screenshot}`);
  if (report.savesBlocked) out(`Note: ${report.savesBlocked} write(s) to save storage were blocked (autosave or config). Pass --allow-save to let the game write saves.`);
  out(report.ok ? "PASS: no errors." : `FAIL: ${report.errors.length} error(s).`);
};

commands.restore = (project, { pos, flags }) => {
  const sets = project.backups();
  if (!pos[0]) {
    if (flags.json) return sets;
    if (!sets.length) out("No backups yet. They are created under .rmmz-backups/ whenever rmmz changes a file.");
    for (const s of sets) out(`${s.name}  ${s.files.join(", ")}`);
    if (sets.length) out("Restore one with `rmmz restore <name>` (or `rmmz restore latest`).");
    return;
  }
  const name = pos[0] === "latest" ? sets[0]?.name : pos[0];
  if (!name) throw new RmmzError("There are no backups to restore.");
  const files = project.restore(name);
  if (flags.json) return { restored: name, files };
  out(`Restored ${files.join(", ")} from backup ${name}.`);
  if (editorIsRunning()) out("WARNING: the RPG Maker editor is running; reopen the project so it reads the restored files.");
};

commands.doc = (_project, { pos }) => {
  if (pos[0] !== "commands") throw new RmmzError("Usage: rmmz doc commands");
  const L = [];
  L.push("# Event command reference");
  L.push("");
  L.push("Generated by `rmmz doc commands` from `scripts/lib/commands.mjs`, whose layouts were read off");
  L.push("`Game_Interpreter.prototype.commandNNN` in rmmz_objects.js (corescript 1.10.0). Do not edit by hand.");
  L.push("");
  L.push("Every command is `{\"code\": N, \"indent\": I, \"parameters\": [...]}`. Codes marked *block* open an");
  L.push("indented body that must end with a code-0 command at the body's indent; codes marked *cont.* are");
  L.push("continuation lines that must directly follow their parent.");
  L.push("");
  L.push("| Code | Command | Parameters | Notes |");
  L.push("|---|---|---|---|");
  for (const [code, spec] of Object.entries(COMMANDS).sort((a, b) => Number(a[0]) - Number(b[0]))) {
    const notes = [];
    if (spec.opens) notes.push("block");
    if (spec.cont) notes.push(`followed by ${spec.cont} lines`);
    if (spec.parent) notes.push(`cont. of ${spec.parent.join("/")}`);
    if (spec.end) notes.push(`closed by ${spec.end}${spec.endOptional ? " when result branches exist" : ""}`);
    L.push(`| ${code} | ${spec.name} | \`${spec.params.replace(/\|/g, "\\|")}\` | ${notes.join("; ")} |`);
  }
  L.push("");
  L.push("## Shared conventions");
  L.push("");
  L.push("- **operation / operandType / operand** (125-128, 311-317, 326, 331-332, 342): `operation` 0 increase, 1 decrease;");
  L.push("  `operandType` 0 constant, 1 variable; `operand` is the number or the variable id.");
  L.push("- **Actor selector** (311-318, 326): first parameter 0 = fixed actor id in the second (0 = entire party),");
  L.push("  1 = the second parameter is a variable holding the actor id.");
  L.push("- **characterId**: -1 player, 0 this event, n event id.");
  L.push("- **Audio objects**: `{name, volume 0-100, pitch 50-150, pan -100..100}`; an empty name means none.");
  L.push("- **Tones**: `[red, green, blue, gray]`, colours -255..255, gray 0..255. **Flash colours**: `[r, g, b, intensity]` 0..255.");
  L.push("- Booleans are stored as `true`/`false` except where a table says 0/1.");
  L.push("");
  L.push("## 111 Conditional Branch parameters");
  L.push("");
  L.push("| parameters[0] | Condition | Remaining parameters |");
  L.push("|---|---|---|");
  for (const row of [
    ["0", "Switch", "`[switchId, 0 ON\\|1 OFF]`"],
    ["1", "Variable", "`[variableId, operandType(0 constant\\|1 variable), value\\|variableId, comparison(0 ==\\|1 >=\\|2 <=\\|3 >\\|4 <\\|5 !=)]`"],
    ["2", "Self switch", "`[letter, 0 ON\\|1 OFF]`"],
    ["3", "Timer", "`[seconds, 0 >=\\|1 <=]`"],
    ["4", "Actor", "`[actorId, test, value]` — test 0 in party, 1 name (string), 2 class id, 3 skill id, 4 weapon id, 5 armor id, 6 state id"],
    ["5", "Enemy", "`[enemyIndex, test, stateId]` — test 0 appeared, 1 state"],
    ["6", "Character", "`[characterId, direction(2\\|4\\|6\\|8)]`"],
    ["7", "Gold", "`[amount, 0 >=\\|1 <=\\|2 <]`"],
    ["8", "Item", "`[itemId]` — party has it"],
    ["9", "Weapon", "`[weaponId, includeEquip]`"],
    ["10", "Armor", "`[armorId, includeEquip]`"],
    ["11", "Button", "`[buttonName, 0 pressed\\|1 triggered\\|2 repeated]` — ok, cancel, shift, down, left, right, up, pageup, pagedown"],
    ["12", "Script", "`[code]` — truthy result"],
    ["13", "Vehicle", "`[0 boat\\|1 ship\\|2 airship]` — player is riding it"],
  ]) L.push(`| ${row[0]} | ${row[1]} | ${row[2]} |`);
  L.push("");
  L.push("## 122 Control Variables operands");
  L.push("");
  L.push("`[startId, endId, operation, operand, a, b, c]`");
  L.push("");
  L.push("| operand | Meaning | a, b, c |");
  L.push("|---|---|---|");
  for (const row of [
    ["0", "Constant", "`a` = value"],
    ["1", "Variable", "`a` = variable id"],
    ["2", "Random", "`a` = min, `b` = max (inclusive; a new roll for each variable in the range)"],
    ["3", "Game data", "`a` = type, `b`, `c` as below"],
    ["4", "Script", "`a` = code"],
  ]) L.push(`| ${row[0]} | ${row[1]} | ${row[2]} |`);
  L.push("");
  L.push("| Game data type (`a`) | `b` | `c` |");
  L.push("|---|---|---|");
  for (const row of [
    ["0 item / 1 weapon / 2 armor", "id", "(unused) — number owned by the party"],
    ["3 actor", "actor id", "0 level, 1 EXP, 2 HP, 3 MP, 4 MHP, 5 MMP, 6 ATK, 7 DEF, 8 MAT, 9 MDF, 10 AGI, 11 LUK, 12 TP"],
    ["4 enemy", "troop slot index (0-7)", "0 HP, 1 MP, 2 MHP, 3 MMP, 4 ATK, 5 DEF, 6 MAT, 7 MDF, 8 AGI, 9 LUK, 10 TP"],
    ["5 character", "characterId", "0 map x, 1 map y, 2 direction, 3 screen x, 4 screen y"],
    ["6 party", "member index (0 = leader)", "(unused) — the actor id in that slot"],
    ["7 other", "0 map id, 1 party size, 2 gold, 3 steps, 4 play time, 5 timer, 6 save count, 7 battle count, 8 win count, 9 escape count", "(unused)"],
    ["8 last", "0 last used skill id, 1 last used item id, 2 last actor id to act, 3 last enemy index to act, 4 last target actor id, 5 last target enemy index", "(unused)"],
  ]) L.push(`| ${row[0]} | ${row[1]} | ${row[2]} |`);
  L.push("");
  L.push("## Movement route commands");
  L.push("");
  L.push("Used inside command 205's route object and in an event page's custom `moveRoute`:");
  L.push("`{\"code\": N, \"parameters\": [...]}`; every route list ends with `{\"code\": 0, \"parameters\": []}`.");
  L.push("");
  L.push("| Code | Step |");
  L.push("|---|---|");
  for (const [code, name] of Object.entries(MOVE_COMMANDS)) L.push(`| ${code} | ${name} |`);
  L.push("");
  out(L.join("\n"));
};

const HELP = `rmmz — RPG Maker MZ project toolkit

Usage: node rmmz.mjs <command> [args] [--project <dir>] [--json]      (options may go anywhere)

Inspect
  info                                   project summary
  validate [--info] [--no-assets] [--no-plugins] [--only code,...]
  map list | map show <id> [--regions|--mode layer] | map tile <id> <x,y>
  event list <mapId> | event show <mapId> <eventId> [--page n] [--raw]
  ce list [--all] | ce show <id>         common events
  troop list | troop show <id>
  db list <kind> [--grep text] | db get <kind> <id> [field.path]
  switch list [--all|--unused] | variable list [--all|--unused]
  refs <kind> <id> | refs asset <folder/name> | refs plugin <name> [command]
  trace <mapId> <eventId> | trace ce <id>   simulate an event: flow and state changes, no engine needed
        [--switch 3=on,4=off --var 7=2 --self A --item 2=1 --weapon 1=1 --armor 1=1 --gold 100
         --choice 0,1,cancel --input 5 --battle win|escape|lose --party 1,2 --page n --times 2]
  find <text> [--regex]                  search messages, comments, scripts, names, notes
  assets [--all]                         asset files referenced by data, and which are missing
  plugin list | plugin info <name> [--help] | plugin params <name>
  plugin lint [name|file ...] [--all] [--info]

Change (all accept --dry-run; every write is backed up under .rmmz-backups/)
  switch new <name>... | switch name <id> <name>      (same for variable)
  db add <kind> [--from id] [field=value ...] | db set <kind> <id> field=value ... [--create]
  map new --name N [--width 17 --height 13 --tileset 1 --parent id --fill tileId]
  map resize <id> <w> <h> [--offset dx,dy] | map paint <id> <1-4|shadow|region> <x0,y0> <x1,y1> <tileId>
  event add <mapId> --at x,y [--name N --image File,index --trigger action --text "..." --speaker S]
  event move <mapId> <eventId> <x,y> | event copy <mapId> <eventId> <x,y> [--to-map id] | event delete <mapId> <eventId>
  text export [--out file] [--map ids] | text import <file> [--force]
  plugin new <Name> [--desc D --author A --param name:type=default --command "name(arg:type,...)" --base P --enable]
  plugin add <name> [--first|--before P|--after P] | plugin remove|enable|disable <name>
  plugin move <name> --first|--last|--before P|--after P | plugin set <name> param=value ...
  run <script.mjs> [args]                run an edit script (EventBuilder API); see references/event-scripting.md
  restore [name|latest]                  list backups, or put one back

Test
  playtest [--new-game] [--map id[,x,y]] [--tour [--maps 1,2,3] [--shots dir]] [--common-event id]
           [--advance] [--wait frames] [--eval js | --eval-file f] [--screenshot file.png]
           [--runner auto|nwjs|browser] [--nwjs path] [--browser path] [--headed] [--timeout sec]
           [--allow-save]                 (by default the game cannot write save files during a playtest)

Other
  doc commands                           print the generated event-command reference
  help | --version

Kinds: switch variable actor class skill item weapon armor enemy troop state animation tileset commonEvent map
Exit status: 0 ok, 1 problems found (validate/lint/playtest/assets) or command failed, 2 usage error.`;

async function main() {
  const { pos, flags } = parseArgs(process.argv.slice(2));
  const name = pos.shift();
  if (flags.version) {
    out(JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")).version);
    return;
  }
  if (!name || name === "help" || flags.help === true && !name) {
    out(HELP);
    return;
  }
  const alias = { var: "variable", variables: "variable", switches: "switch", plugins: "plugin", maps: "map", events: "event", "common-event": "ce", check: "validate", test: "playtest" };
  const cmdName = alias[name] || name;
  const fn = commands[cmdName];
  if (!fn) {
    console.error(`Unknown command "${name}". Run \`rmmz help\`.`);
    process.exitCode = 2;
    return;
  }
  let project = null;
  let standalone = false;
  if (cmdName !== "doc") {
    const root = Project.locate(flags.project || process.cwd());
    if (root) project = new Project(root);
    else if (cmdName === "plugin" && ["lint", "new"].includes(pos[0])) standalone = true;
    else Project.open(flags.project || process.cwd()); // throws the explanatory error
  }
  const result = await fn(project, { pos, flags, standalone });
  if (flags.json && result !== undefined) out(JSON.stringify(result, null, 2));
}

main().catch(e => {
  if (e instanceof RmmzError) {
    if (process.argv.includes("--json")) console.log(JSON.stringify({ ok: false, error: e.message }, null, 2));
    else console.error("rmmz: " + e.message);
    process.exitCode = /^(Missing|Unknown|Option|Expected|Usage)/.test(e.message) ? 2 : 1;
  } else {
    console.error(e && e.stack ? e.stack : e);
    process.exitCode = 1;
  }
});
