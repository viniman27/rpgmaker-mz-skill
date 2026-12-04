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
import { encodePng } from "./lib/png.mjs";

const BOOLEAN_FLAGS = new Set([
  "json", "dry-run", "force", "info", "no-assets", "no-plugins", "help", "enable", "first", "last", "create",
  "new-game", "use", "clear", "sound", "tour", "advance", "headed", "all", "unused", "regions", "no-backup", "strict", "version", "allow-save", "regex", "raw", "grid", "passability", "no-events", "no-labels", "no-grid", "overwrite-newer", "runtime", "database", "split", "echo", "detail",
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
      } else if (key === "backup" && (argv[i + 1] === undefined || argv[i + 1].startsWith("--"))) {
        value = true; // `diff --backup` alone means the latest backup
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
    if ((e.list || []).length <= 1 && (before === undefined || JSON.parse(before).length <= 1)) continue; // empty lists (decoration events) are noise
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
  const res = project.save({ dryRun: !!flags["dry-run"], backup: !flags["no-backup"], force: !!flags["overwrite-newer"] });
  // pictures generated by a build (baked light) are written with the data, never on a dry run
  if (project.pendingImages && project.pendingImages.size) {
    for (const [rel, image] of project.pendingImages) {
      if (!flags["dry-run"]) {
        const file = project.path(...rel.split("/"));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, encodePng(image));
      }
      res.written.push(rel);
    }
    project.pendingImages.clear();
  }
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

commands.info = async (project, { flags }) => {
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
  const { engineDrift, movementPlugins } = await import("./lib/analysis.mjs");
  data.engineCommands = engineDrift(project);
  data.movementPlugins = movementPlugins(project);
  if (flags.json) return data;
  out(`${data.title || "(untitled)"} — RPG Maker ${data.engine}${data.coreVersion ? ` corescript ${data.coreVersion}` : ""}`);
  out(`Root: ${data.root}`);
  out(`Screen ${data.screen}, tile ${data.tileSize}px, battle: ${data.battleSystem}${data.sideView ? " (side view)" : " (front view)"}, locale ${data.locale}`);
  out(`Start: ${project.label("map", data.start.mapId)} (${data.start.x},${data.start.y})`);
  out(`Maps ${data.maps} (${data.mapEvents} events) | switches ${data.switches} | variables ${data.variables}`);
  out("Database: " + Object.entries(db).map(([k, v]) => `${k} ${v ?? "?"}`).join(", "));
  out(`Plugins: ${data.plugins.enabled} enabled, ${data.plugins.disabled} disabled`);
  if (data.engineCommands && data.engineCommands.unknownToTool.length) out(`NOTE: this corescript implements event command code(s) ${data.engineCommands.unknownToTool.join(", ")} that this tool does not know. They are preserved untouched and shown as "Unknown command"; read Game_Interpreter.prototype.commandNNN in js/rmmz_objects.js for their parameters.`);
  if (data.engineCommands && data.engineCommands.missingInEngine.length) out(`NOTE: this corescript (${data.engineCommands.version}) does not implement event command code(s) ${data.engineCommands.missingInEngine.join(", ")}; they exist in newer versions and do nothing here.`);
  if (data.movementPlugins.length) out(`NOTE: ${data.movementPlugins.join(", ")} replace${data.movementPlugins.length === 1 ? "s" : ""} the engine's movement/collision. Tileset passability (\`map show\`, \`map check\`) is not what the player experiences: use \`map check --runtime\`, copy the notetags existing events use for colliders, and prove new events with a scripted \`interact\` step.`);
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
      out(`${shown.length} shown of ${rows.length} defined. Free ids are allocated with \`rmmz ${kind} new <name> [--from <minimum id>]\`; look at how the existing ids are grouped before picking a range.`);
      return;
    }
    if (sub === "name") {
      const id = int(need(pos[1], "id"), "id");
      ops.setName(project, kind, id, need(pos[2], "name"));
      const res = commit(project, flags);
      return flags.json ? { id, name: pos[2], ...res } : undefined;
    }
    if (sub === "new") {
      const min = flags.from ? int(flags.from, "--from") : 1;
      const ids = pos.slice(1).map(name => ({ name, id: ops.allocate(project, kind, name, { min }) }));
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
  if (String(pos[1]).toLowerCase() === "system") {
    const sys = project.system;
    if (sub === "get") {
      const value = pos[2] ? ops.getPath(sys, pos[2]) : Object.fromEntries(Object.entries(sys).map(([k, v]) => [k, Array.isArray(v) ? `[${v.length} entries]` : v && typeof v === "object" ? "{...}" : v]));
      if (flags.json) return value;
      out(typeof value === "object" ? JSON.stringify(value, null, 2) : String(value));
      return;
    }
    if (sub === "set") {
      const changes = [];
      for (const a of pos.slice(2)) {
        const eq = a.indexOf("=");
        if (eq < 1) throw new RmmzError(`Expected field=value, got "${a}".`);
        changes.push({ field: a.slice(0, eq), before: ops.setPath(sys, a.slice(0, eq), ops.parseValue(a.slice(eq + 1)), { create: !!flags.create }), after: ops.parseValue(a.slice(eq + 1)) });
      }
      if (!changes.length) throw new RmmzError("Nothing to set. Usage: rmmz db set system field=value ...");
      const res = commit(project, flags);
      if (flags.json) return { changes, ...res };
      for (const c of changes) out(`  ${c.field}: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`);
      return;
    }
    throw new RmmzError("System.json supports: rmmz db get system [field.path] and rmmz db set system field=value.");
  }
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

commands.map = async (project, { pos, flags }) => {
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
  const renderTo = async (id, file, opts = {}) => {
    const render = await import("./lib/render.mjs");
    const png = await import("./lib/png.mjs");
    const r = render.renderMap(project, id, opts);
    png.writePng(file, r.image);
    return r;
  };
  if (sub === "register") {
    const { registerMap } = await import("./lib/analysis.mjs");
    const id = int(need(pos[1], "map id"), "map id");
    const info = registerMap(project, id, { name: flags.name, parentId: flags.parent ? int(flags.parent, "--parent") : 0 });
    const res = commit(project, flags);
    if (flags.json) return { ...info, ...res };
    out(`Map #${id} is now in the map list as "${info.name}". The editor will show it the next time the project is opened.`);
    return;
  }
  if (sub === "build") {
    const design = await import("./lib/design.mjs");
    const file = path.resolve(need(pos[1], "blueprint file (.json)"));
    let bp;
    try {
      bp = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
    } catch (e) {
      throw new RmmzError(`Cannot read blueprint ${file}: ${e.message}`);
    }
    let r = design.buildBlueprint(project, bp, { baseDir: path.dirname(file), state: flags.state || null });
    let image = null;
    // A lit map is judged by its picture: its tone in numbers against hand-lit maps. The
    // same ambient gives a readable night over bright art and a black screen over dark
    // art, so the exposure is set from the result, the way a painter looks at the canvas.
    let tone = null;
    if (r.light) {
      const render = await import("./lib/render.mjs");
      const { toneStats, toneLine, toneReview } = await import("./lib/tone.mjs");
      const { lightGrid } = await import("./lib/light.mjs");
      const size = project.system.tileSize || 48;
      const measure = () => {
        const clean = render.renderMap(project, r.mapId, { grid: false, labels: false });
        const map = project.map(r.mapId);
        // judged on what the player looks at: floors and wall faces. On a dark map the ceiling between rooms is black by its own art and says nothing about the light.
        const grid = lightGrid(map), dark = r.light.level < 0.62;
        const stats = toneStats(clean.image, (x, y) => { const tx = Math.floor(x / size), ty = Math.floor(y / size); return tx < map.width && ty < map.height && !!map.data[ty * map.width + tx] && !(dark && grid[ty * map.width + tx] === 2); });
        return { clean, stats };
      };
      let { clean, stats } = measure();
      const kind = r.light.level >= 0.62 ? "day" : r.light.chosenDark ? "black" : "dark";
      const given = bp.light && bp.light.exposure;
      const stateLight = flags.state && bp.states && bp.states[flags.state] && bp.states[flags.state].light;
      if (stats && given === undefined && !(stateLight && stateLight.exposure !== undefined)) {
        let gA = 1, gG = 1;
        for (let pass = 0; pass < 3; pass++) {
          let a = 1, g = 1;
          if (kind === "dark") {
            if (stats.p50 < 0.25) a = Math.min(1.35, 0.29 / Math.max(0.05, stats.p50));
            else if (stats.p50 > 0.42) a = Math.max(0.72, 0.36 / stats.p50);
            else if (stats.nearBlack > 0.14) a = 1.2;
            if (stats.p95 < 0.46) g = Math.min(1.5, 0.52 / Math.max(0.1, stats.p95));
          } else if (kind === "black") {
            if (stats.nearBlack > 0.6) a = 1.25;
            if (stats.p95 < 0.4) g = Math.min(1.5, 0.46 / Math.max(0.08, stats.p95));
          } else if (stats.p95 < 0.8 && bp.light.sun) g = Math.min(1.4, 0.86 / Math.max(0.3, stats.p95));
          if (a < 1.04 && a > 0.96 && g < 1.04) break;
          gA = Math.max(0.55, gA * a); gG = Math.min(2, gG * g);
          // never so far that the night becomes day: the lamps must stay brighter than the place
          const cap = Math.max(1, Math.min(1.9, 0.56 / Math.max(0.05, r.light.level0 ?? r.light.level)));
          if (gA > cap) { if (a > 1.04 && gA / a >= cap - 0.001 && g < 1.04) break; gA = cap; }
          const exposure = { ambient: Math.round(gA * 100) / 100, glow: Math.round(gG * 100) / 100 };
          const again = flags.state && bp.states ? { ...bp, states: { ...bp.states, [flags.state]: { ...bp.states[flags.state], light: { ...(bp.states[flags.state].light || {}), exposure } } } } : { ...bp, light: { ...bp.light, exposure } };
          r = design.buildBlueprint(project, again, { baseDir: path.dirname(file), state: flags.state || null });
          ({ clean, stats } = measure());
        }
        if (gA < 0.96) r.notes.push(`exposure: set from the picture. The ambient was lowered to ${gA.toFixed(2)} of the plan's, because over art this bright (snow, white tile) the plan's own level did not read as dark. To keep it as written: "exposure": false in "light".`);
        if (gA > 1.04 || gG > 1.04) r.notes.push(`exposure: set from the picture. ${[gA > 1.04 ? `the ambient was raised ${gA.toFixed(2)} times` : "", gG > 1.04 ? `the added light was raised ${gG.toFixed(2)} times` : ""].filter(Boolean).join(" and ").replace(/^t/, "T")}, because over this art the plan's own levels came out too dark. To keep them as written, say "exposure": false in "light"; to fix these, "exposure": { "ambient": ${gA.toFixed(2)}, "glow": ${gG.toFixed(2)} }.`);
      }
      if (stats) {
        tone = { ...stats, kind, line: toneLine(stats), warnings: toneReview(stats, kind) };
        r.notes.push(`tone (${kind === "day" ? "day" : kind === "black" ? "dark on purpose" : "dark"} map): ${tone.line}.`);
        for (const w of tone.warnings) r.warnings.push(w);
      }
      if (flags["light-debug"]) {
        const png = await import("./lib/png.mjs");
        const im = clean.image;
        r.light.sources.forEach((src, k) => {
          const col = [255, 255, 0, 255];
          const px = Math.round(src.x * size), py = Math.round(src.y * size), hx = Math.round(src.hx * size), hy = Math.round(src.hy * size), rad = Math.round(src.radius * size);
          // the pool: a ring of dots; the emitter: a small box; a line between them when they differ
          for (let a = 0; a < 360; a += 6) im.fill(px + Math.round(Math.cos((a * Math.PI) / 180) * rad), py + Math.round(Math.sin((a * Math.PI) / 180) * rad), 2, 2, col);
          im.outline(hx - 5, hy - 5, 10, 10, [255, 60, 60, 255]);
          const steps = Math.max(1, Math.round(Math.hypot(px - hx, py - hy) / 4));
          for (let t = 0; t <= steps; t++) im.fill(Math.round(hx + ((px - hx) * t) / steps), Math.round(hy + ((py - hy) * t) / steps), 2, 2, [255, 60, 60, 255]);
          im.text(String(k + 1), px + 4, py + 4, [255, 255, 0, 255]);
        });
        png.writePng(path.resolve(String(flags["light-debug"])), im);
        r.notes.push(`light debug picture: ${flags["light-debug"]} (yellow ring = how far each light reaches, red box = where its halo sits, numbered as below).`);
        r.notes.push("lights: " + r.light.sources.map((src, k) => `${k + 1} ${src.what} at (${src.x.toFixed(1)},${src.y.toFixed(1)}) r${src.radius.toFixed(1)}`).join("; "));
      }
    }
    if (flags.render) image = (await renderTo(r.mapId, flags.render, { grid: !flags["no-grid"], labels: !flags["no-labels"] })) && flags.render;
    const check = design.reachability(project, r.mapId, bp.entry ? { from: bp.entry } : {});
    const res = commit(project, flags);
    if (flags.json) return { ...r, tone, render: image, reachability: { starts: check.starts, unreachable: check.unreachable, isolated: check.isolated }, ...res };
    out(`Map #${r.mapId} ${r.created ? "created" : "rebuilt"}: ${r.width}x${r.height}, ${r.shadows} shadow tile(s), ${r.decor.length} decoration event(s)${r.decorRemoved ? ` (${r.decorRemoved} old one(s) replaced)` : ""}.`);
    for (const w of r.warnings) out(`  WARNING ${w}`);
    for (const n of r.notes || []) out(`  NOTE ${n}`);
    if (r.created) out(`  The blueprint can keep "new": building it again rebuilds map #${r.mapId} (matched by name) instead of creating another.`);
    if (!check.starts.length) out("  Reachability not checked: no entry point is known yet (set \"entry\": [x, y] in the blueprint, or add a transfer into the map).");
    else {
      if (check.unreachable.length) out(`  WARNING unreachable from the entry: ${check.unreachable.map(e => `event #${e.id} "${e.name}" (${e.x},${e.y})`).join(", ")}`);
      if (check.isolated) {
        out(`  NOTE ${check.isolated} walkable tile(s) cannot be reached from the entry ("?" below; fine for staff-only areas, a mistake if a room is cut off). This is the static view from tileset flags${(await import("./lib/analysis.mjs")).movementPlugins(project).length ? "; this project has a movement plugin, so confirm with: rmmz map check " + r.mapId + " --runtime" : ""}:`);
        out(check.grid.map((row, y) => "    " + String(y).padStart(3) + " " + row).join("\n"));
        if (bp.entry) out(`  Same view later: rmmz map check ${r.mapId} --from ${bp.entry[0]},${bp.entry[1]}`);
      }
    }
    if (flags["dry-run"] || flags.echo) {
      const flagsOf = project.table("tileset")[project.map(r.mapId).tilesetId]?.flags || [];
      out("  Plan as built (static passability: . walkable, # blocked, letters = events):");
      out(maps.renderAscii(project.map(r.mapId), { flags: flagsOf }).text.split("\n").map(l => "    " + l).join("\n"));
    }
    if (image) out(`  Rendered to ${image}${flags["dry-run"] ? " (preview of the unsaved result)" : ""} — look at it before moving on.`);
    return;
  }
  const mapId = int(need(pos[1], "map id"), "map id");
  const map = project.map(mapId);
  if (sub === "check") {
    const design = await import("./lib/design.mjs");
    const opts = flags.from ? { from: xy(flags.from, "--from") } : {};
    let staticGrid = null;
    if (flags.runtime) {
      const { Session } = await import("./lib/playtest.mjs");
      const { runtimePassability } = await import("./lib/runtime.mjs");
      const st = design.reachability(project, mapId, opts);
      staticGrid = st.grid;
      const seeds = st.starts.filter(s => maps.inBounds(map, s.x, s.y)).map(s => [s.x, s.y]);
      if (!seeds.length) throw new RmmzError(`No entry point is known for map #${mapId} (it is not the start map and no transfer leads to it). Pass --from x,y.`);
      if (!opts.from) opts.from = seeds[0];
      opts.seeds = seeds;
      const session = await Session.start(project, { runner: flags.runner, nwjs: flags.nwjs, browser: flags.browser });
      try {
        await session.waitBoot();
        await session.newGame();
        await session.eval("try { $gameMessage.clear(); $gameMap._interpreter.clear(); } catch (e) {} true", { awaitPromise: false });
        const entry = opts.from || [0, 0];
        await session.transfer(mapId, entry[0], entry[1]);
        await session.waitFrames(flags.settle ? int(flags.settle, "--settle") : 45);
        opts.runtime = await runtimePassability(session, opts.seeds);
      } finally {
        await session.close();
      }
      if (session.errors.length) for (const e of session.errors) out(`ERROR [${e.type}] ${e.message}`);
    }
    const r = design.reachability(project, mapId, opts);
    if (staticGrid) r.differsFromStatic = r.grid.reduce((n, row, y) => n + [...row].filter((c, x) => (c === ".") !== (staticGrid[y][x] === ".")).length, 0);
    if (flags.json) return r;
    out(r.source === "runtime-pixel"
      ? `Map #${mapId}: ${r.reached} tile(s) reachable on foot (flooded in the running game with the player's own collider, in the pixel-movement plugin's ${opts.runtime.step}px steps).`
      : `Map #${mapId}: ${r.reached} tile(s) reachable of ${r.walkable} walkable${flags.runtime ? " (asked the running game tile by tile)" : ""}.`);
    if (staticGrid) out(r.differsFromStatic ? `${r.differsFromStatic} tile(s) differ from the static (tileset flag) view: the game decides collision differently here, trust this view.` : "Same result as the static (tileset flag) view.");
    if (!r.starts.length) out("No entry point known (not the start map, no transfer leads here, no entry recorded by a blueprint). Pass --from x,y with any tile the player can stand on, for example the tile inside the door.");
    for (const s of r.starts) out(`  entry (${s.x},${s.y}) — ${s.why}`);
    for (const s of r.invalidStarts) out(`  ERROR entry (${s.x},${s.y}) is outside the map — ${s.why}`);
    out(r.grid.map((row, y) => String(y).padStart(3) + " " + row).join("\n"));
    out(r.source === "runtime-pixel" ? "Legend: . reachable  # not reachable  E solid event" : "Legend: . reachable  # blocked  ? walkable but unreachable  E solid event  (blank) no tile");
    for (const e of r.events) if (!e.reachable) out(`  UNREACHABLE event #${e.id} "${e.name}" (${e.x},${e.y}) [${e.kind}]`);
    if (!r.unreachable.length && r.starts.length) out("Every interactive event can be reached.");
    {
      // an event that is meant to walk but stands in a wall never moves, and nothing else says so
      const m = project.map(mapId);
      const tf = project.table("tileset")[m.tilesetId]?.flags || [];
      for (const ev of (m.events || []).filter(Boolean)) {
        const walks = ev.pages.some(p => p.moveType === 1 || p.moveType === 2 || (p.moveType === 3 && (p.moveRoute?.list || []).some(c => c.code >= 1 && c.code <= 14)));
        if (walks && !ev.pages.every(p => p.through) && maps.passableMask(m, tf, ev.x, ev.y) === 0) out(`  WARNING event #${ev.id} "${ev.name}" (${ev.x},${ev.y}) is set to move but stands on a blocked tile: it will never move. Put it on a walkable tile.`);
      }
    }
    out(flags.runtime
      ? "Whether an event can be triggered from where the player ends up is a separate question (interaction ranges, plugin colliders): prove it with a scripted `interact` step (rmmz playtest --script)."
      : "Based on tileset passability and solid events. Plugins that replace collision (pixel movement, collision maps) are not modelled; add --runtime to ask the running game instead.");
    if (flags.picture) {
      const render = await import("./lib/render.mjs");
      const png = await import("./lib/png.mjs");
      const pic = render.renderMap(project, mapId, { labels: true });
      const size = pic.tileSize;
      r.grid.forEach((row, y) => [...row].forEach((c, x) => {
        const color = c === "." ? [60, 220, 90, 70] : c === "E" ? [60, 160, 255, 110] : c === "?" ? [255, 200, 40, 120] : [255, 40, 40, 110];
        pic.image.fill(x * size, y * size, size, size, color);
      }));
      png.writePng(flags.picture, pic.image);
      out(`Picture: ${flags.picture} (green reachable, red not, blue solid event, yellow walkable but cut off)`);
    }
    process.exitCode = r.unreachable.length || r.invalidStarts.length ? 1 : 0;
    return;
  }
  if (sub === "copy") {
    const design = await import("./lib/design.mjs");
    const [x0, y0] = xy(need(pos[2], "x0,y0"));
    const [x1, y1] = xy(need(pos[3], "x1,y1"));
    const destId = int(need(pos[4], "destination map id"), "destination map id");
    const [dx, dy] = xy(need(pos[5], "destination x,y"));
    let src = map;
    if (flags.from) {
      const f = path.resolve(flags.from);
      const file = fs.existsSync(f) && fs.statSync(f).isDirectory() ? path.join(f, "data", mapFileName(mapId) + ".json") : f;
      try {
        src = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch (e) {
        throw new RmmzError(`Cannot read source map ${file}: ${e.message}`);
      }
    }
    const r = design.copyRegion(src, x0, y0, x1, y1, project.map(destId), dx, dy);
    const res = commit(project, flags);
    if (flags.json) return { ...r, ...res };
    out(`Copied a ${r.width}x${r.height} block to map #${destId} at (${dx},${dy}).${flags.from ? " The tile ids only look the same if both maps use the same tileset images." : ""}`);
    return;
  }
  if (sub === "shadows") {
    const design = await import("./lib/design.mjs");
    const n = design.autoShadows(map);
    const res = commit(project, flags);
    if (flags.json) return { id: mapId, changed: n, ...res };
    out(`${n} shadow tile(s) updated on map #${mapId}.`);
    return;
  }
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
  if (sub === "layers") {
    const render = await import("./lib/render.mjs");
    const png = await import("./lib/png.mjs");
    const base = `map${String(mapId).padStart(3, "0")}`;
    const tagged = key => { const m = new RegExp(`<map-${key}:\\s*([^>]+?)\\s*>`, "i").exec(map.note || ""); return m ? m[1] : null; };
    if (flags.clear) {
      map.note = String(map.note || "").replace(/\s*<map-(ground|overlay):[^>]*>/g, "").trim();
      project.markDirty(`Map${String(mapId).padStart(3, "0")}`);
      commit(project, flags);
      out(`Map #${mapId} is drawn from its tiles again. The pictures in img/parallaxes were left in place.`);
      return;
    }
    if (flags.use) {
      // point the map at pictures that already exist (after painting them)
      const dir = project.path("img", "parallaxes");
      const names = { ground: typeof flags.ground === "string" ? flags.ground : `${base}_ground`, overlay: typeof flags.overlay === "string" ? flags.overlay : `${base}_overlay` };
      const size = project.system.tileSize || 48;
      const tags = [];
      for (const key of ["ground", "overlay"]) {
        const file = path.join(dir, names[key] + ".png");
        if (!fs.existsSync(file)) { if (flags[key]) throw new RmmzError(`img/parallaxes/${names[key]}.png does not exist.`); continue; }
        const im = png.readPng(file);
        if (im.width !== map.width * size || im.height !== map.height * size) throw new RmmzError(`img/parallaxes/${names[key]}.png is ${im.width}x${im.height}px; map #${mapId} needs ${map.width * size}x${map.height * size}px (${map.width}x${map.height} tiles of ${size}px).`);
        tags.push(`<map-${key}:${names[key]}>`);
      }
      if (!tags.length) throw new RmmzError(`Neither img/parallaxes/${names.ground}.png nor ${names.overlay}.png exists. Export them first: rmmz map layers ${mapId} --out <dir>.`);
      map.note = (String(map.note || "").replace(/\s*<map-(ground|overlay):[^>]*>/g, "").trim() + " " + tags.join(" ")).trim();
      project.markDirty(`Map${String(mapId).padStart(3, "0")}`);
      commit(project, flags);
      out(`Map #${mapId} note: ${tags.join(" ")}`);
      if (!project.plugins.some(p => p.name === "RMMZ_ParallaxMap" && p.status)) out("WARNING the game only shows these pictures with the helper plugin: rmmz plugin helper RMMZ_ParallaxMap (adds code to the game: ask first).");
      out("The tiles stay in the map, invisible, and still decide collision. After moving a wall, change the tiles too (rmmz map check).");
      return;
    }
    const dir = path.resolve(need(flags.out, "--out <dir> (or --use / --clear)"));
    if (tagged("ground") || tagged("overlay")) out("NOTE this map is already shown from painted pictures; the export below is of its tiles, not of those pictures.");
    const r = render.renderLayers(project, mapId);
    fs.mkdirSync(dir, { recursive: true });
    png.writePng(path.join(dir, `${base}_ground.png`), r.ground);
    if (r.above) png.writePng(path.join(dir, `${base}_overlay.png`), r.overlay);
    const data = { id: mapId, dir, ground: `${base}_ground.png`, overlay: r.above ? `${base}_overlay.png` : null, width: r.ground.width, height: r.ground.height };
    if (flags.json) return data;
    out(`${dir}: ${base}_ground.png${r.above ? ` and ${base}_overlay.png (${r.above} tile(s) drawn above characters)` : " (no tiles are drawn above characters, so no overlay)"}, ${r.ground.width}x${r.ground.height}px.`);
    out("Events are not in the pictures: the game still draws them, between the two.");
    out(`Paint over them keeping the size, put the results in img/parallaxes under the same names, then: rmmz map layers ${mapId} --use`);
    return;
  }
  if (sub === "render") {
    const render = await import("./lib/render.mjs");
    const png = await import("./lib/png.mjs");
    const file = need(flags.out, "--out <file.png>");
    const r = render.renderMap(project, mapId, {
      grid: !!flags.grid, passability: !!flags.passability, regions: !!flags.regions, events: !flags["no-events"],
      labels: !flags["no-labels"], scale: flags.scale ? Number(flags.scale) : 1,
    });
    if (flags.crop) {
      const m = /^(\d+),(\d+),(\d+),(\d+)$/.exec(String(flags.crop));
      if (!m) throw new RmmzError("--crop takes tile coordinates x0,y0,x1,y1 (inclusive).");
      const k = (flags.scale ? Number(flags.scale) : 1) * r.tileSize;
      const off = flags.grid ? 18 * (flags.scale ? Number(flags.scale) : 1) : 0;
      const [x0, y0, x1, y1] = m.slice(1).map(Number);
      r.image = r.image.crop(Math.round(off + Math.min(x0, x1) * k), Math.round(off + Math.min(y0, y1) * k), Math.round((Math.abs(x1 - x0) + 1) * k), Math.round((Math.abs(y1 - y0) + 1) * k));
    }
    png.writePng(file, r.image);
    const data = { id: mapId, file, width: r.image.width, height: r.image.height, tiles: `${r.width}x${r.height}`, missing: r.missing, notes: r.notes };
    if (flags.json) return data;
    out(`${file}: map #${mapId}, ${r.width}x${r.height} tiles, image ${r.image.width}x${r.image.height}px.`);
    for (const m of [...r.missing, ...r.notes]) out(`  NOTE ${m}`);
    out("Static render of tiles, shadows, parallax, baked light and each event's first page. Pictures, live glows (flames, the player's light) and other plugin layers only show in `rmmz playtest --screenshot`.");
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

commands.tileset = async (project, { pos, flags }) => {
  const render = await import("./lib/render.mjs");
  const png = await import("./lib/png.mjs");
  const sub = pos[0] || "list";
  const table = project.table("tileset");
  if (sub === "list") {
    const used = new Map();
    for (const id of project.mapIds()) {
      try {
        const t = project.map(id).tilesetId;
        used.set(t, (used.get(t) || 0) + 1);
      } catch { /* validate reports it */ }
    }
    const rows = table.filter(Boolean).map(t => ({
      id: t.id, name: t.name, mode: t.mode === 0 ? "world" : "area", maps: used.get(t.id) || 0,
      sheets: Object.fromEntries(t.tilesetNames.map((n, i) => [render.SHEET_NAMES[i], n]).filter(([, n]) => n)),
    }));
    if (flags.json) return rows;
    for (const r of rows) out(`#${String(r.id).padStart(3, "0")} "${r.name}" (${r.mode}, used by ${r.maps} map(s)): ${Object.entries(r.sheets).map(([k, v]) => `${k}=${v}`).join(" ") || "(no images)"}`);
    return;
  }
  if (sub === "sheet") {
    const id = int(need(pos[1], "tileset id"), "tileset id");
    const dir = need(flags.out, "--out <folder for the catalog images>");
    const cat = render.catalogSheets(project, id);
    const only = flags.sheet ? new Set(list(flags.sheet).flatMap(s => String(s).toUpperCase().split(","))) : null;
    const files = [];
    for (const s of cat.sheets) {
      if (only && !only.has(s.sheet)) continue;
      const file = path.join(dir, `tileset${String(id).padStart(3, "0")}_${s.sheet}.png`);
      const scale = flags.scale ? Number(flags.scale) : flags.split ? 2 : 1;
      const picture = s.image.scaled(scale);
      if (flags.split && picture.height > 900) {
        // dense sheets are unreadable in one picture: cut into four quadrants
        const hw = Math.ceil(picture.width / 2);
        const hh = Math.ceil(picture.height / 2);
        [["a", 0, 0], ["b", hw, 0], ["c", 0, hh], ["d", hw, hh]].forEach(([tag, x, y]) => {
          const part = file.replace(/\.png$/, `_${tag}.png`);
          png.writePng(part, picture.crop(x, y, Math.min(hw + 8, picture.width - x), Math.min(hh + 8, picture.height - y)));
          files.push({ sheet: s.sheet + tag, source: s.source, file: part, tiles: s.tiles.length, width: hw, height: hh, layout: s.layout + " (quadrant: a top-left, b top-right, c bottom-left, d bottom-right)" });
        });
        continue;
      }
      png.writePng(file, picture);
      files.push({ sheet: s.sheet, source: s.source, file, tiles: s.tiles.length, width: picture.width, height: picture.height, layout: s.layout });
    }
    if (flags.json) return { tileset: id, name: cat.tileset.name, tileSize: cat.tileSize, files, missing: cat.missing };
    out(`Tileset #${id} "${cat.tileset.name}" — ${cat.tileSize}px tiles`);
    for (const f of files) out(`  ${f.sheet.padEnd(2)} ${f.file}  (${f.tiles} tiles, from ${f.source}.png; ${f.layout})`);
    for (const m of cat.missing) out(`  MISSING ${m}`);
    out("Label colours: green walkable, red blocked, yellow star (drawn above characters), orange partly blocked.");
    out("Layers: A sheets go on layer 1 (ground) or 2 (ground overlay); B-E tiles go on layers 3-4.");
    return;
  }
  if (sub === "used") {
    const id = int(need(pos[1], "tileset id"), "tileset id");
    const rows = render.usedTiles(project, id);
    if (flags.out && rows.length) {
      const top = rows.filter(r => r.id < 1536).slice(0, 96);
      const r = render.previewTiles(project, id, top.map(u => ({ id: u.id, w: 1, h: 1 })), { scale: 2 });
      png.writePng(flags.out, r.image);
    }
    if (flags.json) return rows;
    if (!rows.length) out(`No map uses tileset #${id} yet.`);
    for (const u of rows.slice(0, flags.all ? rows.length : 60)) out(`${String(u.id).padStart(5)}  x${String(u.count).padEnd(5)} layer ${u.layers.join(",")}  ${maps.describeTile(u.id)}  e.g. map ${u.at.mapId} (${u.at.x},${u.at.y})`);
    if (rows.length > 60 && !flags.all) out(`... ${rows.length - 60} more (--all)`);
    if (rows.length) out(`${rows.length} distinct tile(s) are used by maps with tileset #${id}: this is the project's own vocabulary; reuse it before reaching for something new. Each id is one cell: a large object shows up as its separate cells, so use \`tileset preview\` with a block size to see it whole.${flags.out ? ` Picture of the most used B-E tiles: ${flags.out}` : " Add --out file.png for a picture."}`);
    return;
  }
  if (sub === "icons") {
    const file = need(flags.out, "--out <file.png>");
    const src = project.path("img", "system", "IconSet.png");
    if (!fs.existsSync(src)) throw new RmmzError("img/system/IconSet.png does not exist.");
    const sheet = png.readPng(src);
    const size = project.system.iconSize || 32;
    const cols = Math.floor(sheet.width / size);
    const total = cols * Math.floor(sheet.height / size);
    const from = flags.from ? int(flags.from, "--from") : 0;
    const count = Math.min(flags.count ? int(flags.count, "--count") : 320, total - from);
    const scale = 2;
    const cw = size * scale + 6;
    const ch = size * scale + 16;
    const perRow = 16;
    const img = new png.Image(perRow * cw + 2, Math.ceil(count / perRow) * ch + 2);
    img.fill(0, 0, img.width, img.height, [58, 60, 78, 255]);
    let shown = 0;
    for (let n = 0; n < count; n++) {
      const i = from + n;
      const icon = new png.Image(size, size);
      icon.blit(sheet, (i % cols) * size, Math.floor(i / cols) * size, size, size, 0, 0);
      if (icon.isEmpty(0, 0, size, size)) continue;
      const x = (n % perRow) * cw + 4;
      const y = Math.floor(n / perRow) * ch + 2;
      img.blit(icon.scaled(scale), 0, 0, size * scale, size * scale, x, y);
      img.text(String(i), x, y + size * scale + 3, [255, 255, 255, 255], 2, null);
      shown++;
    }
    png.writePng(file, img);
    if (flags.json) return { file, from, count, total, shown };
    out(`${file}: icons ${from}-${from + count - 1} of ${total} (${shown} non-empty), each labelled with its iconIndex.${from + count < total ? ` More: --from ${from + count}.` : ""}`);
    return;
  }
  if (sub === "preview") {
    const id = int(need(pos[1], "tileset id"), "tileset id");
    const file = need(flags.out, "--out <file.png>");
    if (flags.floors) {
      const kinds = String(flags.floors).split(",").map(n => int(n.trim(), "--floors"));
      if (kinds.some(k => k < 2048)) throw new RmmzError("--floors takes autotile ids (2048 and up), e.g. --floors 2816,2864,2912.");
      const r = render.previewFloors(project, id, kinds, { scale: flags.scale ? Number(flags.scale) : 2 });
      png.writePng(file, r.image);
      if (flags.json) return { file, kinds };
      out(`${file}: ${kinds.length} ground kind(s) laid side by side with their real borders. Kinds that look alike here will not read as different surfaces on the map.`);
      return;
    }
    const specs = pos.slice(2).map(s => {
      const m = /^(\d+)(?::(\d+)x(\d+))?$/.exec(s);
      if (!m) throw new RmmzError(`Cannot read "${s}". Use <tileId> or <tileId>:<width>x<height>, e.g. 56:2x3.`);
      return { id: Number(m[1]), w: Number(m[2] || 1), h: Number(m[3] || 1) };
    });
    if (!specs.length) throw new RmmzError("Give at least one block: rmmz tileset preview <id> 56:2x3 83:5x2 --out file.png");
    for (const s of specs) if (s.id < 1536 && (s.id % 8) + s.w > 8) throw new RmmzError(`Block ${s.id}:${s.w}x${s.h} starts in column ${s.id % 8} of an 8-column sheet half and would wrap.`);
    const r = render.previewTiles(project, id, specs, { scale: flags.scale ? Number(flags.scale) : 2 });
    png.writePng(file, r.image);
    if (flags.json) return { file, blocks: specs };
    out(`${file}: ${specs.length} block(s) from tileset #${id}. Each is drawn from consecutive sheet tiles (right = id+1, down = id+8); if a block shows parts of two different things, its size or id is wrong.`);
    return;
  }
  if (sub === "chars") {
    const dir = project.path("img", "characters");
    const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.png$/i.test(f)).map(f => f.slice(0, -4)) : [];
    if (!pos[1]) {
      const grep = flags.grep ? String(flags.grep).toLowerCase() : null;
      const rows = all.filter(n => !grep || n.toLowerCase().includes(grep)).map(n => {
        const size = png.pngSize(path.join(dir, n + ".png"));
        const sign = (/^[!$]+/.exec(n) || [""])[0];
        const big = sign.includes("$");
        return { name: n, object: sign.includes("!"), single: big, frame: size ? `${Math.floor(size.width / (big ? 3 : 12))}x${Math.floor(size.height / (big ? 4 : 8))}` : "?" };
      });
      if (flags.json) return rows;
      for (const r of rows) out(`${r.name}  — ${r.single ? "1 character" : "8 characters"}, frame ${r.frame}${r.object ? ", object sheet" : ""}`);
      out(`${rows.length} character sheet(s). \`rmmz tileset chars <name> --out <file.png>\` draws one with index/direction/pattern labels.`);
      return;
    }
    const name = pos[1].replace(/\.png$/i, "");
    const file = need(flags.out, "--out <file.png>");
    const r = render.characterSheet(project, name);
    png.writePng(file, r.image);
    if (flags.json) return { name, file, ...r.geometry };
    const ts = project.system.tileSize || 48;
    const info = render.characterInfo(project, name);
    out(`${file}: ${name} — ${r.geometry.big ? "single character" : "8 characters (index 0-7)"}, frame ${r.geometry.frameW}x${r.geometry.frameH}px (${(r.geometry.frameW / ts).toFixed(1)} x ${(r.geometry.frameH / ts).toFixed(1)} tiles). An event shows one frame: rows are direction 2/4/6/8, columns are pattern 0/1/2. The frame's bottom centre sits on the event's tile.`);
    out("Where the drawn pixels sit relative to the event's tile (x: 0 = tile's left edge, y: 0 = tile's top; negative y is above the tile), and what the three patterns are:");
    // a walking character has four near-identical rows: one line says it all
    const byIndex = new Map();
    for (const row of info.rows) byIndex.set(row.index, [...(byIndex.get(row.index) || []), row]);
    for (const [index, rows] of byIndex) {
      const alike = rows.length === 4 && rows.every(r => /^3 different/.test(r.patterns) && Math.abs(r.heightTiles - rows[0].heightTiles) < 0.25 && Math.abs(r.widthTiles - rows[0].widthTiles) < 0.4);
      if (alike && !flags.all) out(`  index ${index}: a character facing 4 directions with walk frames, about ${rows[0].widthTiles}x${rows[0].heightTiles} tiles, y ${rows[0].top}..${rows[0].bottom} (direction 2 down, 4 left, 6 right, 8 up; pattern 1 is the standing frame)`);
      else for (const row of rows) out(`  index ${row.index} direction ${row.direction}: ${row.widthTiles}x${row.heightTiles} tiles, x ${row.left}..${row.right}, y ${row.top}..${row.bottom} — ${row.patterns}`);
    }
    out("To centre a picture on a spot, choose the event tile so that range covers it (e.g. art at y -4..1 is centred 1.5 tiles above the event).");
    return;
  }
  if (sub === "add") {
    const design = await import("./lib/design.mjs");
    const images = {};
    for (const s of render.SHEET_NAMES) if (flags[s] || flags[s.toLowerCase()]) images[s] = flags[s] || flags[s.toLowerCase()];
    if (!Object.keys(images).length) throw new RmmzError("Give at least one sheet image: --A2 <file> --A4 <file> --A5 <file> --B <file> ... (paths are copied into img/tilesets).");
    if (flags["dry-run"]) throw new RmmzError("tileset add copies image files and has no dry run; check the paths and run it for real.");
    const r = design.addTileset(project, { name: flags.name, mode: flags.mode, images, cloneFlagsFrom: flags["flags-from"] ? int(flags["flags-from"], "--flags-from") : undefined });
    const res = commit(project, flags);
    if (flags.json) return { ...r, ...res };
    out(`Tileset #${r.id} "${project.table("tileset")[r.id].name}" registered: ${r.names.map((n, i) => (n ? `${render.SHEET_NAMES[i]}=${n}` : null)).filter(Boolean).join(" ")}`);
    for (const c of r.copied) out(`  copied ${c}`);
    for (const w of r.warnings) out(`  WARNING ${w}`);
    out(flags["flags-from"] ? "Flags were cloned." : `All tiles start walkable. Look at the catalog (\`rmmz tileset sheet ${r.id} --out <dir>\`) and set passability with \`rmmz tileset flag ${r.id} block|star|pass <ids>\`.`);
    return;
  }
  if (sub === "flag") {
    const design = await import("./lib/design.mjs");
    const id = int(need(pos[1], "tileset id"), "tileset id");
    const what = need(pos[2], "flag (pass, block, star, bush, ladder, counter, damage, terrain=N)");
    const ids = design.parseTileList(need(pos[3], "tile ids such as 34-39,48,2816"));
    const n = design.setTileFlags(project, id, ids, what);
    const res = commit(project, flags);
    if (flags.json) return { tileset: id, flag: what, tiles: ids.length, changed: n, ...res };
    out(`${n} of ${ids.length} tile flag(s) changed to "${what}" on tileset #${id}.`);
    const impact = design.flagImpact(project, id, ids).filter(m => m.tiles.length);
    if (impact.length) out(`Flags belong to the tileset, so this also changes: ${impact.map(m => `map #${m.mapId} "${m.name}" (uses ${m.tiles.length > 8 ? m.tiles.slice(0, 8).join(",") + ",..." : m.tiles.join(",")})`).join("; ")}. Re-check those maps (rmmz map check <id> --from x,y, or with --runtime).`);
    return;
  }
  throw new RmmzError(`Unknown tileset subcommand "${sub}". Use: list, sheet <id> --out <dir>, chars [name --out file], add, flag.`);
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

commands.world = async (project, { pos, flags }) => {
  const { worldGraph } = await import("./lib/analysis.mjs");
  if (pos[0] === "build") {
    const design = await import("./lib/design.mjs");
    const file = path.resolve(need(pos[1], "world plan file (.json)"));
    let plan;
    try {
      plan = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (e) {
      throw new RmmzError(`Cannot read world plan ${file}: ${e.message}`);
    }
    const r = design.buildWorld(project, plan, { baseDir: path.dirname(file) });
    const pictures = [];
    if (flags.render) {
      const render = await import("./lib/render.mjs");
      const png = await import("./lib/png.mjs");
      fs.mkdirSync(path.resolve(flags.render), { recursive: true });
      for (const m of r.maps) {
        const f = path.join(path.resolve(flags.render), m.key + ".png");
        png.writePng(f, render.renderMap(project, m.mapId, { grid: false, labels: true }).image);
        pictures.push(f);
      }
    }
    const reach = {};
    for (const m of r.maps) {
      const c = design.reachability(project, m.mapId, m.entry ? { from: m.entry } : {});
      reach[m.key] = { starts: c.starts.length, unreachable: c.unreachable, isolated: c.isolated };
    }
    const g = worldGraph(project);
    const res = commit(project, flags);
    if (flags.json) return { ...r, reachability: reach, pictures, ...res };
    for (const m of r.maps) {
      out(`${m.key}: map #${m.mapId} "${m.name}" ${m.width}x${m.height}, tileset #${m.tilesetId}${m.built ? (m.created ? " (created)" : " (rebuilt)") : " (existing, untouched)"}`);
      for (const w of m.warnings) out(`    WARNING ${w}`);
      const c = reach[m.key];
      if (!c.starts) out("    reachability not checked: nothing leads into this map and it has no entry");
      else if (c.unreachable.length) out(`    WARNING unreachable from the way in: ${c.unreachable.map(e => `"${e.name}" (${e.x},${e.y})`).join(", ")}`);
    }
    for (const l of r.links) out(`  ${l.a} ${l.twoWay ? "<->" : "->"} ${l.b}   (arrive at ${l.arriveB.slice(0, 2).join(",")} / ${l.arriveA.slice(0, 2).join(",")})`);
    for (const w of r.warnings) out(`  WARNING ${w}`);
    const ids = new Set(r.maps.map(m => m.mapId));
    const cut = g.maps.filter(m => ids.has(m.id) && m.reachable === false).map(m => project.label("map", m.id));
    if (cut.length) out(`  NOTE not reachable from the player's start map yet: ${cut.join(", ")}. Link one of them to the rest of the game, or move the start (rmmz db set system ...).`);
    const sets = new Set(r.maps.map(m => m.tilesetId));
    if (sets.size > 1) out(`  NOTE ${sets.size} different tilesets in one plan (${[...sets].map(t => "#" + t).join(", ")}): normal for inside/outside, but check that a door looks the same from both sides.`);
    if (pictures.length) out(`  Rendered: ${pictures.join(", ")} - look at every one, and at each pair of linked doors together.`);
    out("  Walk it for real: rmmz playtest --tour, or a script that goes through each door and back.");
    return;
  }
  const g = worldGraph(project);
  if (flags.json) return g;
  const name = id => project.label("map", id);
  out(`Start: ${name(g.start)}. ${g.maps.length} map(s), ${g.edges.length} connection(s).`);
  for (const m of g.maps) {
    const outs = g.edges.filter(e => e.from === m.id && e.to !== m.id).map(e => `#${e.to}${e.count > 1 ? ` x${e.count}` : ""}`);
    out(`${m.reachable ? " " : "!"} #${String(m.id).padStart(3, "0")} ${m.name}  ->  ${outs.join(", ") || "(no exits)"}`);
  }
  if (g.unreachable.length) out(`\nNot reachable from the start by transfers: ${g.unreachable.map(name).join(", ")}`);
  if (g.deadEnds.length) out(`Dead ends (no transfer out): ${g.deadEnds.map(name).join(", ")}`);
  if (g.oneWay.length) out(`One-way links (no transfer back): ${g.oneWay.map(e => `#${e.from} -> #${e.to}`).join(", ")}`);
  for (const e of g.broken) out(e.fileExists
    ? `UNREGISTERED: ${e.sites[0].site} transfers to map #${e.to}: data/Map${String(e.to).padStart(3, "0")}.json exists and the transfer works in the game, but the map is not in MapInfos, so the editor does not list it and may reuse its id.`
    : `BROKEN: ${e.sites[0].site} transfers to map #${e.to}, which does not exist.`);
  if (g.viaCommonEvent.length) out(`Transfers inside common events (source map unknown): ${g.viaCommonEvent.map(v => `${v.site} -> #${v.to}`).join("; ")}`);
  if (g.dynamic.length) out(`${g.dynamic.length} transfer(s) take their destination from variables and are not in the graph (first: ${g.dynamic[0].site}).`);
  out("Maps marked ! are unreachable in this graph. Script calls and plugin commands that move the player are not seen.");
};

commands.diff = async (project, { pos, flags }) => {
  const a = await import("./lib/analysis.mjs");
  let reader;
  let names;
  let against;
  if (flags.backup || flags.since) {
    const b = a.backupReader(project, flags.since || (flags.backup === true ? "latest" : flags.backup), { since: !!flags.since });
    names = b.names;
    reader = name => b.reader(name) ?? null;
    against = flags.since ? `the state before backup ${b.name} (everything rmmz changed since then)` : `backup ${b.name}`;
  } else {
    const ref = pos[0] || "HEAD";
    try {
      reader = a.gitReader(project, ref);
      names = a.dataFileNames(project);
      against = ref;
    } catch (e) {
      if (!e.notGit) throw e;
      // No git: fall back to everything rmmz itself has changed, from its oldest backup.
      const sets = project.backups();
      if (!sets.length) throw new RmmzError("This project is not in a git repository and rmmz has made no backups yet, so there is nothing to compare with.");
      const b = a.backupReader(project, sets[sets.length - 1].name, { since: true });
      names = b.names;
      reader = name => b.reader(name) ?? null;
      against = `the state before rmmz's first write here (backup ${b.name}); no git repository. Narrow it with --since <backup> (names: rmmz restore)`;
    }
  }
  const sections = a.diffData(project, names, reader);
  if (flags.json) return { against, sections };
  if (!sections.length) out(`No differences in data files against ${against}.`);
  for (const s of sections) {
    out(s.file);
    for (const l of s.lines) out("  " + l);
  }
  if (sections.length) out(`\n${sections.length} data file(s) differ from ${against}.`);
};

commands.fix = async (project, { flags }) => {
  const { autoFix } = await import("./lib/analysis.mjs");
  const done = autoFix(project);
  const res = done.length ? commit(project, { ...flags, json: true }) : { written: [] };
  const manifest = project.path("package.json");
  if (!fs.existsSync(manifest)) {
    const sys = project.system, adv = sys.advanced || {};
    if (!flags["dry-run"]) fs.writeFileSync(manifest, JSON.stringify({ name: "rmmz-game", main: "index.html", "chromium-args": "--force-color-profile=srgb", window: { title: sys.gameTitle || "", width: adv.screenWidth || 816, height: adv.screenHeight || 624, position: "center", icon: "icon/icon.png" } }, null, 4) + "\n");
    done.push("package.json: written (NW.js needs it to start the game)");
    res.written = [...(res.written || []), "package.json"];
  }
  if (flags.json) return { fixed: done, ...res };
  for (const d of done) out("fixed: " + d);
  out(done.length ? `${done.length} repair(s)${flags["dry-run"] ? " would be made" : " made"} in ${res.written.join(", ")}. Run \`rmmz validate\` for what is left: everything else needs a decision.` : "Nothing to repair automatically. `rmmz validate` lists findings that need a decision.");
};

commands["deploy-check"] = async (project, { flags }) => {
    const { deployCheck } = await import("./lib/analysis.mjs");
    const refs = collectRefs(project);
    const index = new AssetIndex(project.root);
    const seen = new Map();
    for (const r of refs) if (r.kind === "asset" && !seen.has(`${r.folder}/${r.name}`)) seen.set(`${r.folder}/${r.name}`, { path: `${r.folder}/${r.name}`, status: index.check(r.folder, r.name).status });
    const findings = deployCheck(project, refs, [...seen.values()]);
    const problems = findings.filter(f => f.level === "problem").length;
    process.exitCode = problems ? 1 : 0;
    if (flags.json) return { ok: problems === 0, findings };
    for (const f of findings) out(`${f.level === "problem" ? "PROBLEM" : "review "} ${f.what}\n        ${f.detail}`);
    out(`${problems} problem(s), ${findings.length - problems} thing(s) to review before deploying. Run \`rmmz validate\` and \`rmmz playtest --tour\` as well: this command looks at packaging, not at whether the game works.`);
};

commands.balance = async (project, { flags }) => {
    const { balanceReport } = await import("./lib/analysis.mjs");
    const list = v => String(v).split(",").map(n => int(n.trim(), "id"));
    const r = await balanceReport(project, { level: flags.level ? int(flags.level, "--level") : undefined, party: flags.party ? list(flags.party) : undefined, troops: flags.troop ? list(flags.troop) : undefined });
    if (flags.json) return r;
    out("Party: " + r.party.map(p => `${p.name} Lv${p.level} (HP ${p.mhp}, ATK ${p.atk}, DEF ${p.def}, MAT ${p.mat}, MDF ${p.mdf}, AGI ${p.agi})`).join("; "));
    out("troop                          enemyHP  dmg/round  taken/round  win in  lose in  HP lost  EXP  gold  fights/level  verdict");
    for (const t of r.troops) {
      out(`${(`#${t.troopId} ${t.name}`).slice(0, 30).padEnd(30)} ${String(t.enemyHp).padStart(7)}  ${String(t.partyPerRound).padStart(9)}  ${String(t.enemyPerRound).padStart(11)}  ${String(t.roundsToWin ?? "never").padStart(6)}  ${String(t.roundsToLose ?? "never").padStart(7)}  ${(Math.round(t.hpLostShare * 100) + "%").padStart(7)}  ${String(t.exp).padStart(3)}  ${String(t.gold).padStart(4)}  ${String(t.battlesPerLevel ?? "-").padStart(12)}  ${t.verdict}`);
      if (flags.detail) out(`      ${t.best.join("; ")}`);
    }
    for (const p of r.problems) out(`NOTE ${p}`);
    out("Arithmetic from the damage formulas at these levels: no states, buffs, elements, misses, criticals, healing or enemy AI conditions. Use it to spot numbers that are plainly off (never, one-round, loses the exchange), then confirm in the engine: rmmz playtest --battle <troop> --runs 10 [--level N]. Options: --level N, --party 1,2,3, --troop 4,5, --detail.");
};

commands.flow = async (project, { pos, flags }) => {
    const flow = await import("./lib/flow.mjs");
    let where;
    if (pos[0] === "ce") where = { commonEventId: int(need(pos[1], "common event id"), "common event id") };
    else if (pos[0] === "troop") where = { troopId: int(need(pos[1], "troop id"), "troop id"), page: flags.page ? int(flags.page, "--page") : undefined };
    else where = { mapId: int(need(pos[0], "map id (or: ce <id>, troop <id>)"), "map id"), eventId: int(need(pos[1], "event id"), "event id"), page: flags.page ? int(flags.page, "--page") : undefined };
    const got = flow.flowSections(project, where);
    if (!got) throw new RmmzError("That event, common event or troop does not exist.");
    if (!got.sections.length) throw new RmmzError("That page does not exist.");
    const format = flags.format || (flags.out ? (/\.(mmd|mermaid|md)$/i.test(flags.out) ? "mermaid" : "html") : "text");
    const parsed = got.sections.map(s => ({ ...s, seq: flow.parseFlow(s.list, project) }));
    const stats = parsed.map(s => ({ title: s.title, ...flow.flowStats(s.seq) }));
    let text;
    if (format === "html") text = flow.flowHtml(got.title, got.sections, project);
    else if (format === "mermaid") text = parsed.map(s => `%% ${s.title}${s.subtitle ? " - " + s.subtitle : ""}\n` + flow.flowMermaid(s.seq, s.title)).join("\n\n");
    else if (format === "text") text = parsed.map(s => `${s.title}${s.subtitle ? "  (" + s.subtitle + ")" : ""}\n` + (flow.flowOutline(s.seq, "  ") || "  (no commands)")).join("\n\n");
    else throw new RmmzError("--format is html, mermaid or text.");
    if (flags.out) fs.writeFileSync(path.resolve(flags.out), text, "utf8");
    if (flags.json) return { title: got.title, format, file: flags.out || null, stats, ...(flags.out ? {} : { text }) };
    if (!flags.out) out(got.title + "\n" + text);
    else {
      out(`${flags.out}: ${got.title} as ${format === "html" ? "a flow diagram (open it in a browser)" : format}.`);
      for (const s of stats) out(`  ${s.title}: ${s.messages} message(s), ${s.choices} choice(s), ${s.conditions} condition(s)${s.battles ? `, ${s.battles} battle(s)` : ""}, ${s.endings} explicit ending(s), nesting ${s.depth}`);
    }
};

commands.stages = async (project, { pos, flags }) => {
    const { stateUsage } = await import("./lib/flow.mjs");
    const kind = normalizeKind(need(pos[0], "variable or switch"));
    if (kind !== "variable" && kind !== "switch") throw new RmmzError("rmmz stages variable <id> | rmmz stages switch <id>");
    const r = stateUsage(project, kind, int(need(pos[1], "id"), "id"));
    if (flags.json) return r;
    out(`${project.label(kind, r.id)}: every place that sets or tests it, by value.`);
    for (const st of r.stages) {
      out(`\n  ${kind === "switch" ? (st.value ? "ON" : "OFF") : st.value}`);
      for (const x of st.set) out(`    set   ${x.how.padEnd(22)} ${x.where}`);
      for (const x of st.test) out(`    test  ${x.how.padEnd(22)} ${x.where}`);
    }
    if (r.loose.length) {
      out("\n  not tied to one value");
      for (const x of r.loose) out(`    ${x.role.padEnd(5)} ${x.how.padEnd(22)} ${x.where}`);
    }
    if (!r.stages.length && !r.loose.length) out("  Nothing in maps, common events or troops uses it (plugins and scripts are not searched: rmmz refs).");
    for (const p of r.problems) out(`\nWARNING ${p}`);
    out("\nSee one of these events as a diagram: rmmz flow <mapId> <eventId> --out flow.html");
};

commands.notes = async (project, { pos, flags }) => {
    const { noteInventory } = await import("./lib/analysis.mjs");
    const inv = noteInventory(project);
    const key = pos[0];
    if (key) {
      const hits = [];
      const re = new RegExp("<" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(:[^>]*)?>", "i");
      const block = new RegExp("<" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ">([\\s\\S]*?)</" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ">", "i");
      const scan = (note, site) => { const m = block.exec(note || "") || re.exec(note || ""); if (m) hits.push({ site, tag: m[0] }); };
      for (const [kind, file] of Object.entries(DB_FILES)) {
        try {
          for (const row of project.data(file)) if (row) scan(row.note, `${KIND_LABEL[kind]} #${row.id} "${row.name}"`);
        } catch { /* skip */ }
      }
      for (const id of project.mapIds()) {
        try {
          const map = project.map(id);
          scan(map.note, `Map #${id}`);
          for (const ev of map.events || []) if (ev) scan(ev.note, `Map #${id} event #${ev.id} "${ev.name}"`);
        } catch { /* skip */ }
      }
      if (flags.json) return hits;
      for (const h of hits) out(`${h.site}: ${h.tag.replace(/\r?\n/g, " \\n ")}`);
      out(`${hits.length} use(s) of <${key}>.`);
      return;
    }
    if (flags.json) return inv;
    for (const t of inv.tags) out(`<${t.key}>  x${t.count}${t.samples.length ? `  e.g. ${t.samples.map(s => JSON.stringify(s)).join(", ")}` : ""}  — ${t.sites.slice(0, 3).join("; ")}`);
    if (inv.declared.length) out(`Declared by plugins with @noteParam: ${inv.declared.map(d => `${d.key} (${d.plugin})`).join(", ")}`);
    out(`${inv.tags.length} distinct notetag(s). Notetags are how plugins are configured per entry: before adding an event or item like an existing one, copy its tags. \`rmmz notes <key>\` lists every use of one.`);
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

commands.text = async (project, { pos, flags }) => {
  const sub = need(pos[0], "subcommand (export, import)");
  if (sub === "export") {
    const mapsFilter = flags.map ? list(flags.map).flatMap(s => String(s).split(",")).map(n => int(n, "--map")) : undefined;
    const entries = [...ops.exportText(project, { maps: mapsFilter }), ...(flags.database ? ops.exportDatabaseText(project) : [])].map(e => ({ ...e, original: e.text }));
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
  if (sub === "check") {
    const mapsFilter = flags.map ? list(flags.map).flatMap(s => String(s).split(",")).map(n => int(n, "--map")) : undefined;
    const entries = [];
    for (const entry of project.lists()) {
      if (mapsFilter && !(entry.where.mapId !== undefined && mapsFilter.includes(entry.where.mapId))) continue;
      (entry.list || []).forEach((c, i) => {
        if (c.code !== 101) return;
        const lines = [];
        for (let j = i + 1; j < entry.list.length && entry.list[j].code === 401; j++) lines.push(entry.list[j].parameters[0]);
        entries.push({ id: `${entry.label} @${i}`, text: lines.join("\n"), face: !!c.parameters[0], lines: lines.length });
      });
    }
    const tall = entries.filter(e => e.lines > 4).map(e => ({ id: e.id, lines: e.lines }));
    const { Session } = await import("./lib/playtest.mjs");
    const { measureText } = await import("./lib/runtime.mjs");
    const session = await Session.start(project, { runner: flags.runner, nwjs: flags.nwjs, browser: flags.browser });
    let wide = [];
    try {
      await session.waitBoot();
      await session.newGame();
      await session.waitFrames(10);
      wide = await measureText(session, entries);
    } finally {
      await session.close();
    }
    process.exitCode = wide.length ? 1 : 0;
    if (flags.json) return { messages: entries.length, tooWide: wide, moreThanFourLines: tall };
    for (const w of wide) out(`WIDE  ${w.id} line ${w.line}: ${w.width}px of ${w.max}px — ${w.text}`);
    for (const t of tall) out(`TALL  ${t.id}: ${t.lines} lines in one message (the window shows 4 at a time)`);
    out(`${entries.length} message(s) measured in the running game with its own font and message window: ${wide.length} line(s) too wide, ${tall.length} message(s) over 4 lines.`);
    return;
  }
  throw new RmmzError(`Unknown text subcommand "${sub}". Use: export, import, check.`);
};

commands.plugin = async (project, { pos, flags, standalone }) => {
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
  if (sub === "helper") {
    // small optional plugins that ship with this toolkit
    const dir = new URL("../assets/plugins/", import.meta.url);
    const available = fs.readdirSync(dir).filter(f => f.endsWith(".js")).map(f => f.slice(0, -3));
    const name = pos[1];
    if (!name) {
      const rows = available.map(n => ({ name: n, installed: fs.existsSync(plugins.pluginFile(project, n)), enabled: project.plugins.some(p => p.name === n && p.status), description: plugins.parseHeader(fs.readFileSync(new URL(n + ".js", dir), "utf8")).meta.plugindesc }));
      if (flags.json) return rows;
      for (const r of rows) out(`${r.name}: ${r.description} [${r.enabled ? "installed and ON" : r.installed ? "file present, not enabled" : "not installed"}]`);
      out("Install one with: rmmz plugin helper <name>. It copies the file into js/plugins and turns it on; this adds code to the game, so ask the user first.");
      return;
    }
    if (!available.includes(name)) throw new RmmzError(`No helper plugin "${name}". Available: ${available.join(", ")}.`);
    const source = fs.readFileSync(new URL(name + ".js", dir), "utf8");
    const dest = plugins.pluginFile(project, name);
    const same = fs.existsSync(dest) && fs.readFileSync(dest, "utf8") === source;
    if (!flags["dry-run"] && !same) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, source, "utf8");
    }
    let entry = project.plugins.find(p => p.name === name);
    if (!entry) {
      entry = plugins.defaultEntry(name, plugins.parseHeader(source));
      project.plugins.push(entry);
      project.markPluginsDirty();
    } else if (!entry.status) {
      entry.status = true;
      project.markPluginsDirty();
    }
    const res = commit(project, { ...flags, json: true });
    if (flags.json) return { name, file: dest, copied: !same, ...res };
    out(`${name} ${same ? "was already in js/plugins" : flags["dry-run"] ? "would be copied to js/plugins" : "copied to js/plugins"} and is ON (position ${project.plugins.indexOf(entry) + 1}). Remove it with: rmmz plugin remove ${name} (and delete the file).`);
    return;
  }
  if (sub === "check") {
    const { pluginCheck } = await import("./lib/analysis.mjs");
    const name = need(pos[1], "plugin name");
    const header = plugins.readPluginHeader(project, name);
    const r = await pluginCheck(project, name, header);
    const bad = !r.loaded || r.unregisteredCommands.length || r.undeclaredParams.length || r.wrongPluginName.length;
    process.exitCode = bad ? 1 : 0;
    if (flags.json) return r;
    out(r.loaded ? `${name}: top-level code ran without throwing (against stand-ins for the engine).` : `${name}: threw while loading${r.error.line ? ` at line ${r.error.line}` : ""}: ${r.error.message}`);
    if (r.commands.length) out(`  registers: ${r.commands.map(c => c.command).join(", ")}`);
    for (const c of r.wrongPluginName) out(`  ERROR registers ${c}: the plugin name must be "${name}" (the file name) or events cannot call it.`);
    for (const c of r.unregisteredCommands) out(`  ERROR @command "${c}" is declared but was not registered when the plugin loaded.`);
    for (const k of r.undeclaredParams) out(`  ERROR reads parameter "${k}", which the header does not declare (a typo, or a missing @param): it is always undefined.`);
    if (r.unreadParams.length) out(`  note: declared but not read while loading: ${r.unreadParams.join(", ")} (fine if the plugin reads them later or through a helper library).`);
    if (r.touched.length) out(`  engine globals touched: ${r.touched.slice(0, 20).join(", ")}${r.touched.length > 20 ? ", ..." : ""}`);
    out("This only exercises what runs when the file loads. Behaviour needs the real game: rmmz playtest.");
    return;
  }
  if (sub === "conflicts") {
    const { pluginConflicts } = await import("./lib/analysis.mjs");
    const r = pluginConflicts(project);
    if (flags.json) return r;
    if (!r.engineMethods) out("The engine scripts (js/rmmz_*.js) are not present, so engine methods cannot be identified.");
    for (const c of r.conflicts) out(`CONFLICT ${c.method}: ${c.by} replaces it outright (line ${c.line}), discarding the changes of ${c.discards.join(", ")}.`);
    if (!r.conflicts.length) out("No plugin replaces a method that an earlier plugin had already changed.");
    if (flags.all) {
      for (const o of r.overwrites) out(`overwrite ${o.method} by ${o.plugin} (line ${o.line})`);
      for (const s of r.shared) out(`shared    ${s.method}: ${s.plugins.join(" -> ")}`);
    } else out(`${r.overwrites.length} outright replacement(s) of engine methods and ${r.shared.length} method(s) touched by more than one plugin (list them with --all).`);
    if (r.skipped.length) out(`Not analysed (obfuscated): ${r.skipped.join(", ")}`);
    out("Heuristic: an alias is recognised when the plugin stores or calls the original before reassigning it. A conflict means load order matters; moving the replacing plugin earlier usually fixes it.");
    process.exitCode = r.conflicts.length ? 1 : 0;
    return;
  }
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
  if (flags["dry-run"] && !flags.json) out("Dry run: the script runs on the data in memory and its own messages below describe that; nothing is written.");
  const api = {
    project, args: pos.slice(1), flags,
    EventBuilder: builder.EventBuilder, cond: builder.cond, move: builder.move, route: builder.route, page: builder.page, event: builder.event,
    maps, ops, plugins,
    /** Command list at an address: {mapId,eventId,page} | {commonEventId} | {troopId,page} */
    list: where => ops.resolveList(project, where).list,
    insert: ops.insertCommands, append: ops.appendCommands, remove: ops.removeCommands, replace: ops.replaceCommands, // "move" is both the route-step helpers (move.up()) and the list operation (move(list, from, to, before))
    move: Object.assign((...a) => ops.moveCommands(...a), builder.move), moveCommands: ops.moveCommands,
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
    runner: flags.runner, nwjs: flags.nwjs, browser: flags.browser, headed: !!flags.headed, sound: !!flags.sound,
    timeout: flags.timeout ? int(flags.timeout, "--timeout") * 1000 : undefined,
    newGame: !!flags["new-game"],
    map: flags.map ? String(flags.map).split(",").map(n => int(n, "--map")) : undefined,
    tour: flags.tour ? (flags.maps ? String(flags.maps).split(",").map(n => int(n, "--maps")) : true) : undefined,
    commonEvent: flags["common-event"] ? int(flags["common-event"], "--common-event") : undefined,
    advance: !!flags.advance,
    wait: flags.wait ? int(flags.wait, "--wait") : undefined,
    settle: flags.settle ? int(flags.settle, "--settle") : undefined,
    eval: flags["eval-file"] ? fs.readFileSync(flags["eval-file"], "utf8") : flags.eval,
    screenshot: flags.screenshot, shotsDir: flags.shots, allowSave: !!flags["allow-save"], wholeMap: flags["whole-map"],
    ui: flags.ui ? path.resolve(String(flags.ui)) : undefined, uiTroop: flags.troop ? int(flags.troop, "--troop") : undefined,
    uiScenes: flags.scenes ? String(flags.scenes).split(",").map(s => s.trim()).filter(Boolean) : undefined,
  };
  for (const k of Object.keys(opts)) if (opts[k] === undefined) delete opts[k];
  if (flags.script || flags.battle) {
    const file = path.resolve(flags.script || "battle.json");
    let steps;
    const battleRuns = flags.battle ? Math.max(1, Math.min(50, flags.runs ? int(flags.runs, "--runs") : 1)) : 0;
    if (flags.battle) {
      const lv = flags.level ? int(flags.level, "--level") : 0;
      steps = [];
      for (let i = 0; i < battleRuns; i++) {
        steps.push({ eval: `window.__rmmzLv = window.__rmmzLv || $gameParty.members().map(a => a.level); $gameParty.members().forEach((a, i) => { a.changeLevel(${lv || "window.__rmmzLv[i]"}, false); a.recoverAll(); }); "party at full health, level " + $gameParty.members().map(a => a.level).join("/")` });
        steps.push({ battle: int(flags.battle, "--battle"), canEscape: false });
      }
    }
    else {
      try {
        steps = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
      } catch (e) {
        throw new RmmzError(`Cannot read script ${file}: ${e.message}`);
      }
    }
    if (!Array.isArray(steps)) steps = steps.steps;
    if (!Array.isArray(steps)) throw new RmmzError("A playtest script is a JSON array of steps (see references/playtest.md).");
    const { Session } = await import("./lib/playtest.mjs");
    const { runScript } = await import("./lib/runtime.mjs");
    const session = await Session.start(project, opts);
    let result;
    try {
      await session.waitBoot();
      await session.newGame();
      await session.eval("try { $gameMessage.clear(); $gameMap._interpreter.clear(); $gameScreen.clearFade(); } catch (e) {} true", { awaitPromise: false });
      await session.waitFrames(10);
      result = await runScript(session, steps, { baseDir: path.dirname(file) });
    } finally {
      await session.close();
    }
    const ok = result.failed === 0 && session.errors.length === 0 && result.completed;
    process.exitCode = ok ? 0 : 1;
    if (flags.json) return { ok, ...result, errors: session.errors, warnings: session.warnings };
    for (const s of result.steps) {
      out(`${s.ok ? "ok  " : "FAIL"} ${String(s.step).padStart(2)}. ${s.kind}${s.note ? ` — ${s.note}` : ""}${s.page ? ` (page ${s.page})` : ""}${s.result !== undefined ? ` -> ${typeof s.result === "string" ? s.result : JSON.stringify(s.result)}` : ""}`);
      for (const t of s.transcript || []) {
        if (t.choices) out(`        choice ${JSON.stringify(t.choices)} -> ${t.picked === "cancel" ? "cancel" : `#${t.picked} ${JSON.stringify(t.label)}${t.default ? " (default)" : ""}`}`);
        else if (t.text !== undefined) out(`        ${t.speaker ? t.speaker + ": " : ""}${t.text.replace(/\n/g, " / ")}`);
        else if (t.inputNumber !== undefined) out(`        input number ${t.inputNumber}`);
        else if (t.scene) out(`        scene changed to ${t.scene}`);
      }
      for (const f of s.failed || []) out(`        EXPECTED ${f}`);
      if (s.error) out(`        ERROR ${s.error}`);
    }
    if (!result.completed) out(`Stopped after step ${result.steps.length} of ${steps.length}.`);
    if (battleRuns > 1) {
      const fights = result.steps.filter(s => s.kind === "battle" && s.result && s.result.outcome);
      const wins = fights.filter(f => f.result.outcome === "win");
      const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
      const left = wins.map(f => mean(f.result.party.map(p => p.hp / p.mhp)));
      const downs = wins.map(f => f.result.party.filter(p => p.hp === 0).length);
      out(`${fights.length} auto-battle(s) against troop #${flags.battle}: ${wins.length} won (${Math.round((wins.length / Math.max(1, fights.length)) * 100)}%), ${mean(fights.map(f => f.result.turns)).toFixed(1)} turns on average${wins.length ? `, ${Math.round(mean(left) * 100)}% of the party's HP left after a win (worst ${Math.round(Math.min(...left) * 100)}%), ${mean(downs).toFixed(1)} member(s) down per win` : ""}.`);
      out("Auto-battle attacks with whatever the engine's auto-battle picks; a player who heals and focuses does better. Compare with the arithmetic view: rmmz balance.");
    }
    for (const w of session.warnings) out(`WARN  [${w.type}] ${w.message}`);
    for (const e of session.errors) out(`ERROR [${e.type}]${e.context ? ` (${e.context})` : ""} ${e.message}`);
    out(ok ? "PASS" : "FAIL");
    return;
  }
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
  if (report.ui) {
    out(`Interface pictures in ${flags.ui}:`);
    for (const s of report.ui) out(s.skipped ? `  ${s.name}: SKIPPED ${s.skipped}` : `  ${s.name}.png  ${s.scene}${s.errors ? `  (${s.errors} error(s) while it was open)` : ""}`);
    out("  Look at each one: text cut off or overflowing, windows overlapping, unreadable colours, leftovers of the default look.");
  }
  if (report.wholeMap) out(`Whole map: ${report.wholeMap.file} (${report.wholeMap.width}x${report.wholeMap.height}px, stitched from ${report.wholeMap.screens} screen(s), player hidden)`);
  if (report.savesBlocked) out(`Note: ${report.savesBlocked} save/config write(s) went to memory, not to disk. Pass --allow-save to let the game write real save files.`);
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
  map layers <id> --out dir | --use [--ground name --overlay name] | --clear   painted maps: export the tiles as ground/overlay pictures, show the map from pictures, go back to tiles
  map render <id> --out file.png [--grid --passability --regions --scale 2 --crop x0,y0,x1,y1 --no-events --no-labels]
  map check <id> [--from x,y] [--runtime] [--picture f.png]   can every event be reached? --runtime asks the running game
  tileset list | tileset sheet <id> --out <dir> [--sheet B,C] [--scale 2] [--split]   labelled catalog pictures
                                         (--split: 2x, each dense sheet cut into four readable quadrants)
  tileset preview <id> <tileId>:<w>x<h> ... --out file.png     draw blocks of tiles large (which tiles form one object?)
  tileset preview <id> --floors 2816,2864 --out file.png       ground kinds side by side with their real borders
  tileset chars [--grep text] | tileset chars <name> --out file.png
  tileset icons --out file.png [--from n --count n]    the icon sheet with every iconIndex labelled
  db get system [field.path]             read System.json (title, currency unit, terms, type names ...)
  event list <mapId> | event show <mapId> <eventId> [--page n] [--raw]
  ce list [--all] | ce show <id>         common events
  troop list | troop show <id>
  db list <kind> [--grep text] | db get <kind> <id> [field.path]
  switch list [--all|--unused] | variable list [--all|--unused]
  refs <kind> <id> | refs asset <folder/name> | refs plugin <name> [command]
  world                                  map connection graph: unreachable maps, dead ends, one-way and broken links
  world build <plan.json> [--render dir] build several blueprints and connect their doors in pairs (references/map-recipes.md)
  flow <mapId> <eventId> [--page n] [--out f.html|f.mmd]   an event as a flow diagram: messages, choices, conditions, effects, endings
  flow ce <id> | flow troop <id>         the same for a common event or a troop's battle events (no --out: an outline in text)
  stages variable|switch <id>            every place that sets or tests it, by value: the stages of a quest and who moves them
  notes [key]                            notetags in use (per-entry plugin configuration), or every use of one
  deploy-check                           leftovers, debug settings, unlisted maps, missing/unused assets before shipping
  tileset used <id> [--out f.png]        which tiles the project's maps already use (its own vocabulary)
  plugin check <name>                    run a plugin's load-time code against stand-ins: load errors, unregistered commands, misspelt parameters
  plugin helper [name]                   optional small plugins shipped with this toolkit (e.g. RMMZ_EventOffset)
  diff [gitRef] | diff --backup [name] | diff --since <backup>
                                         readable diff of events, database rows and maps (default: against HEAD;
                                         --backup = the last write, --since = everything since that backup; backup names: rmmz restore)
  plugin conflicts [--all]               engine methods replaced by more than one plugin
  trace <mapId> <eventId> | trace ce <id>   simulate an event: flow and state changes, no engine needed
        [--switch 3=on,4=off --var 7=2 --self A --item 2=1 --weapon 1=1 --armor 1=1 --gold 100
         --choice 0,1,cancel --input 5 --battle win|escape|lose --party 1,2 --page n --times 2]
  find <text> [--regex]                  search messages, comments, scripts, names, notes
  assets [--all]                         asset files referenced by data, and which are missing
  plugin list | plugin info <name> [--help] | plugin params <name>
  plugin lint [name|file ...] [--all] [--info]

Change (all accept --dry-run; every write is backed up under .rmmz-backups/)
  switch new <name>... [--from <minimum id>] | switch name <id> <name>      (same for variable)
  db add <kind> [--from id] [field=value ...] | db set <kind> <id> field=value ... [--create]
  map new --name N [--width 17 --height 13 --tileset 1 --parent id --fill tileId]
  map resize <id> <w> <h> [--offset dx,dy] | map paint <id> <1-4|shadow|region> <x0,y0> <x1,y1> <tileId>
  map build <blueprint.json> [--state name --render file.png --no-grid --no-labels --light-debug file.png]    build a map from a text plan (references/map-design.md)
  map register <id> [--name N --parent id]            add a MapNNN.json that is missing from the map list
  map copy <src> <x0,y0> <x1,y1> <dst> <x,y> [--from project|Map.json] | map shadows <id>
  tileset add --name N --A2 file --A4 file --B file ... [--flags-from id]
  tileset flag <id> pass|block|star|counter|bush|ladder|damage|terrain=N <ids e.g. 34-39,2816>
  event add <mapId> --at x,y [--name N --image File,index --trigger action --text "..." --speaker S]
  event move <mapId> <eventId> <x,y> | event copy <mapId> <eventId> <x,y> [--to-map id] | event delete <mapId> <eventId>
  text export [--out file] [--map ids] [--database] | text import <file> [--force]
  text check [--map ids]                 measure every message line in the running game; reports lines too wide
  plugin new <Name> [--desc D --author A --param name:type=default --command "name(arg:type,...)" --base P --enable]
  plugin add <name> [--first|--before P|--after P] | plugin remove|enable|disable <name>
  plugin move <name> --first|--last|--before P|--after P | plugin set <name> param=value ...
  run <script.mjs> [args]                run an edit script (EventBuilder API); see references/event-scripting.md
  fix                                    repair what has one right answer (ids that differ from their index, missing terminators)
  restore [name|latest]                  list backups, or put one back

Test
  playtest [--new-game] [--map id[,x,y]] [--tour [--maps 1,2,3] [--shots dir]] [--common-event id]
           [--advance] [--wait frames] [--eval js | --eval-file f] [--screenshot file.png]
           [--whole-map file.png]         in-game picture of the entire map (with --map), player hidden
           [--ui dir] [--troop id] [--scenes Scene_A,Scene_B]   pictures of every standard screen (map, message, choices, menus, shop, battle, game over, title)
           [--runner auto|nwjs|browser] [--nwjs path] [--browser path] [--headed] [--sound] [--timeout sec]   (the game runs muted unless --sound)
           [--allow-save]                 (by default the game cannot write save files during a playtest)
  playtest --script steps.json           scripted run: transfer, set state, interact with events, choose, walk, battle, saveLoad, expect
  playtest --battle <troopId> [--runs N --level L]   fight a troop on auto-battle (N times: win rate, turns, HP left)
  balance [--level N --party ids --troop ids --detail]   every troop against the party, from the damage formulas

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
  const alias = { deploy: "deploy-check", release: "deploy-check", graph: "world", var: "variable", variables: "variable", switches: "switch", plugins: "plugin", maps: "map", events: "event", "common-event": "ce", check: "validate", test: "playtest" };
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
