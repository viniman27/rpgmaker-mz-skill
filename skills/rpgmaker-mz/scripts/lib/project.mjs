// Project access layer: locate a project, read data files, write them back in the
// editor's own layout with a backup of whatever was there before.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { stringifyDataFile, stringifyPlugins } from "./format.mjs";

export class RmmzError extends Error {}

export const DB_FILES = {
  actor: "Actors", class: "Classes", skill: "Skills", item: "Items", weapon: "Weapons",
  armor: "Armors", enemy: "Enemies", troop: "Troops", state: "States",
  animation: "Animations", tileset: "Tilesets", commonEvent: "CommonEvents",
};
export const KIND_LABEL = {
  switch: "Switch", variable: "Variable", actor: "Actor", class: "Class", skill: "Skill",
  item: "Item", weapon: "Weapon", armor: "Armor", enemy: "Enemy", troop: "Troop",
  state: "State", animation: "Animation", tileset: "Tileset", commonEvent: "Common Event", map: "Map",
};

/** Resolve user input such as "items", "Item", "common-events", "ce" to a kind key. */
export function normalizeKind(input) {
  const s = String(input).toLowerCase().replace(/[-_ ]/g, "").replace(/\.json$/, "");
  const table = {
    switch: "switch", switches: "switch", sw: "switch", s: "switch",
    variable: "variable", variables: "variable", var: "variable", vars: "variable", v: "variable",
    actor: "actor", actors: "actor", class: "class", classes: "class",
    skill: "skill", skills: "skill", item: "item", items: "item",
    weapon: "weapon", weapons: "weapon", armor: "armor", armors: "armor",
    enemy: "enemy", enemies: "enemy", troop: "troop", troops: "troop",
    state: "state", states: "state", animation: "animation", animations: "animation",
    tileset: "tileset", tilesets: "tileset",
    commonevent: "commonEvent", commonevents: "commonEvent", ce: "commonEvent",
    map: "map", maps: "map",
  };
  const kind = table[s];
  if (!kind) throw new RmmzError(`Unknown kind "${input}". Use one of: switch, variable, actor, class, skill, item, weapon, armor, enemy, troop, state, animation, tileset, commonEvent, map.`);
  return kind;
}

export function mapFileName(id) {
  return "Map" + String(id).padStart(3, "0");
}

const stripBom = text => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

function stamp() {
  const d = new Date();
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

export class Project {
  /** Walk up from `start` until a folder that looks like an RPG Maker project is found. */
  static locate(start = process.cwd()) {
    let dir = path.resolve(start);
    if (fs.existsSync(dir) && fs.statSync(dir).isFile()) dir = path.dirname(dir);
    for (;;) {
      if (Project.looksLikeProject(dir)) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  }

  static looksLikeProject(dir) {
    return (
      fs.existsSync(path.join(dir, "data", "System.json")) &&
      (fs.existsSync(path.join(dir, "js", "rmmz_core.js")) ||
        fs.existsSync(path.join(dir, "js", "rpg_core.js")) ||
        fs.existsSync(path.join(dir, "game.rmmzproject")) ||
        fs.existsSync(path.join(dir, "Game.rpgproject")))
    );
  }

  static open(start) {
    const root = Project.locate(start);
    if (!root) {
      throw new RmmzError(
        `No RPG Maker project found at or above "${path.resolve(start || ".")}". ` +
        `Pass --project <folder containing data/System.json>.`
      );
    }
    return new Project(root);
  }

  constructor(root) {
    this.root = root;
    this._cache = new Map(); // name -> { value, text }
    this._dirty = new Set();
    this._plugins = null;
    this._pluginsDirty = false;
  }

  // ---- identity ----------------------------------------------------------

  get engine() {
    if (fs.existsSync(this.path("js", "rmmz_core.js")) || fs.existsSync(this.path("game.rmmzproject"))) return "MZ";
    if (fs.existsSync(this.path("js", "rpg_core.js")) || fs.existsSync(this.path("Game.rpgproject"))) return "MV";
    return "unknown";
  }

  /** Version of the corescript shipped in the project (not of the editor). */
  get coreVersion() {
    const f = this.path("js", this.engine === "MV" ? "rpg_core.js" : "rmmz_core.js");
    if (!fs.existsSync(f)) return null;
    const head = fs.readFileSync(f, "utf8").slice(0, 400);
    const m = /v(\d+\.\d+\.\d+)/.exec(head);
    return m ? m[1] : null;
  }

  path(...parts) {
    return path.join(this.root, ...parts);
  }

  // ---- reading -----------------------------------------------------------

  hasData(name) {
    return this._cache.has(name) || fs.existsSync(this.path("data", name + ".json"));
  }

  /** Parsed contents of data/<name>.json. The same object is returned on every call. */
  data(name) {
    const hit = this._cache.get(name);
    if (hit) return hit.value;
    const file = this.path("data", name + ".json");
    if (!fs.existsSync(file)) throw new RmmzError(`Missing data file: data/${name}.json`);
    let text = fs.readFileSync(file, "utf8");
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    let value;
    try {
      value = JSON.parse(text);
    } catch (e) {
      throw new RmmzError(`data/${name}.json is not valid JSON: ${e.message}`);
    }
    this._cache.set(name, { value, text, snapshot: JSON.stringify(value) });
    return value;
  }

  get system() {
    return this.data("System");
  }

  /** Database array for a kind ("item", "skill", ...). */
  table(kind) {
    const file = DB_FILES[kind];
    if (!file) throw new RmmzError(`"${kind}" is not a database table.`);
    return this.data(file);
  }

  mapInfos() {
    return this.data("MapInfos");
  }

  /** Ids of maps that have a MapNNN.json on disk, ascending. */
  mapIds() {
    const ids = new Set();
    for (const f of fs.readdirSync(this.path("data"))) {
      const m = /^Map(\d{3})\.json$/.exec(f);
      if (m) ids.add(Number(m[1]));
    }
    for (const name of this._cache.keys()) {
      const m = /^Map(\d{3})$/.exec(name);
      if (m) ids.add(Number(m[1]));
    }
    return [...ids].sort((a, b) => a - b);
  }

  map(id) {
    return this.data(mapFileName(id));
  }

  /** Largest valid id of a kind (0 when the table is empty). */
  maxId(kind) {
    if (kind === "switch") return this.system.switches.length - 1;
    if (kind === "variable") return this.system.variables.length - 1;
    if (kind === "map") return Math.max(0, this.mapInfos().length - 1);
    return this.table(kind).length - 1;
  }

  exists(kind, id) {
    if (!Number.isInteger(id) || id < 1) return false;
    if (kind === "switch" || kind === "variable") return id <= this.maxId(kind);
    if (kind === "map") return !!this.mapInfos()[id];
    return !!this.table(kind)[id];
  }

  nameOf(kind, id) {
    if (kind === "switch") return this.system.switches[id] ?? "";
    if (kind === "variable") return this.system.variables[id] ?? "";
    if (kind === "map") return this.mapInfos()[id]?.name ?? "";
    const row = DB_FILES[kind] ? this.table(kind)[id] : null;
    return row?.name ?? "";
  }

  /** `Switch #12 "door_open"` — used wherever an id is shown to a reader. */
  label(kind, id) {
    const base = `${KIND_LABEL[kind] || kind} #${id}`;
    let name = "";
    try {
      name = this.nameOf(kind, id);
    } catch {
      /* table missing: fall through with the bare id */
    }
    return name ? `${base} "${name}"` : base;
  }

  // ---- event lists -------------------------------------------------------

  /**
   * Every command list in the project.
   * Yields { file, kind, list, where, label } where `where` pins the list down:
   *   map event page   { mapId, eventId, page }   (page is 1-based, as in the editor)
   *   common event     { commonEventId }
   *   troop page       { troopId, page }
   */
  *lists({ maps = true, commonEvents = true, troops = true } = {}) {
    if (commonEvents && this.hasData("CommonEvents")) {
      for (const ce of this.data("CommonEvents")) {
        if (!ce) continue;
        yield {
          file: "CommonEvents", kind: "commonEvent", list: ce.list, owner: ce,
          where: { commonEventId: ce.id },
          label: `Common Event #${ce.id}${ce.name ? ` "${ce.name}"` : ""}`,
        };
      }
    }
    if (troops && this.hasData("Troops")) {
      for (const troop of this.data("Troops")) {
        if (!troop) continue;
        for (let i = 0; i < (troop.pages || []).length; i++) {
          const page = troop.pages[i];
          if (!page) continue;
          yield {
            file: "Troops", kind: "troop", list: page.list, owner: page,
            where: { troopId: troop.id, page: i + 1 },
            label: `Troop #${troop.id}${troop.name ? ` "${troop.name}"` : ""} page ${i + 1}`,
          };
        }
      }
    }
    if (maps) {
      for (const mapId of this.mapIds()) {
        let map;
        try {
          map = this.map(mapId);
        } catch {
          continue; // unreadable maps are reported by `validate`
        }
        const file = mapFileName(mapId);
        for (const ev of map.events || []) {
          if (!ev) continue;
          for (let i = 0; i < (ev.pages || []).length; i++) {
            const page = ev.pages[i];
            if (!page) continue;
            yield {
              file, kind: "map", list: page.list, owner: page, event: ev,
              where: { mapId, eventId: ev.id, page: i + 1 },
              label: `${file} event #${ev.id}${ev.name ? ` "${ev.name}"` : ""} page ${i + 1}`,
            };
          }
        }
      }
    }
  }

  // ---- plugins.js --------------------------------------------------------

  /** Entries of js/plugins.js, in load order. Mutate and call markPluginsDirty(). */
  get plugins() {
    if (this._plugins) return this._plugins;
    const file = this.path("js", "plugins.js");
    if (!fs.existsSync(file)) return (this._plugins = []);
    const text = fs.readFileSync(file, "utf8");
    this._pluginsText = stripBom(text);
    const start = text.indexOf("[", text.indexOf("$plugins"));
    const end = text.lastIndexOf("]");
    if (start < 0 || end < start) throw new RmmzError("js/plugins.js: cannot find the $plugins array.");
    try {
      this._plugins = JSON.parse(text.slice(start, end + 1));
    } catch (e) {
      throw new RmmzError(`js/plugins.js: the $plugins array is not valid JSON (${e.message}).`);
    }
    return this._plugins;
  }

  markPluginsDirty() {
    this._pluginsDirty = true;
  }

  // ---- writing -----------------------------------------------------------

  /** Flag data/<name>.json as modified; it is written by save(). */
  markDirty(name) {
    if (!this._cache.has(name)) throw new RmmzError(`markDirty("${name}"): file was never loaded.`);
    this._dirty.add(name);
  }

  /** Register a brand-new data file (for example a new MapNNN). */
  create(name, value) {
    this._cache.set(name, { value, text: undefined });
    this._dirty.add(name);
  }

  /**
   * Mark every loaded file whose content differs from what was read. Lets scripts
   * mutate data freely without tracking which files they touched.
   */
  detectChanges() {
    for (const [name, entry] of this._cache) {
      if (entry.snapshot !== undefined && JSON.stringify(entry.value) !== entry.snapshot) this._dirty.add(name);
    }
    return this.dirtyFiles;
  }

  /** The file's content as it was when loaded (parsed copy), or null for new files. */
  snapshotOf(name) {
    const entry = this._cache.get(name);
    return entry && entry.snapshot !== undefined ? JSON.parse(entry.snapshot) : null;
  }

  /** Names (without .json) of the data files currently flagged as modified. */
  get dirtyNames() {
    return [...this._dirty];
  }

  get dirtyFiles() {
    const out = [...this._dirty].map(n => `data/${n}.json`);
    if (this._pluginsDirty) out.push("js/plugins.js");
    return out;
  }

  /**
   * Write every modified file. Each file that already exists is first copied to
   * .rmmz-backups/<timestamp>/ so `rmmz restore` can undo the whole save.
   * Writes go to a temp file that is then renamed, so a crash cannot leave a
   * half-written JSON behind.
   */
  save({ dryRun = false, backup = true, force = false } = {}) {
    const jobs = [];
    for (const name of this._dirty) {
      const entry = this._cache.get(name);
      jobs.push({ rel: `data/${name}.json`, text: stringifyDataFile(name, entry.value, entry.text), loaded: entry.text, isNew: entry.text === undefined });
    }
    if (this._pluginsDirty) jobs.push({ rel: "js/plugins.js", text: stringifyPlugins(this.plugins), loaded: this._pluginsText });

    // Lost-update guard: if a file changed on disk after we read it (the editor
    // saved, another tool ran), writing our copy would silently discard that work.
    if (!force) {
      const stale = [];
      for (const job of jobs) {
        const abs = this.path(job.rel);
        const now = fs.existsSync(abs) ? stripBom(fs.readFileSync(abs, "utf8")) : null;
        if (job.isNew && now !== null) stale.push(`${job.rel} (created by someone else meanwhile)`);
        else if (job.loaded !== undefined && now !== null && now !== job.loaded) stale.push(job.rel);
        else if (job.loaded !== undefined && now === null) stale.push(`${job.rel} (deleted meanwhile)`);
      }
      if (stale.length) {
        throw new RmmzError(
          `Not saved: ${stale.join(", ")} changed on disk after this command read ${stale.length === 1 ? "it" : "them"} ` +
          `(the RPG Maker editor saved, or another tool wrote). Run the command again so it starts from the current files.`
        );
      }
    }

    const result = { written: [], unchanged: [], backupDir: null, dryRun };
    // One folder per save, never reused: a second save in the same second would
    // otherwise overwrite the first one's copy of the original file.
    let backupDir;
    for (let n = 0; ; n++) {
      backupDir = this.path(".rmmz-backups", `${stamp()}-${String(n).padStart(3, "0")}`);
      if (!fs.existsSync(backupDir)) break;
    }
    for (const job of jobs) {
      const abs = this.path(job.rel);
      const before = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
      if (before !== null && stripBom(before) === job.text) {
        result.unchanged.push(job.rel);
        continue;
      }
      result.written.push(job.rel);
      if (dryRun) continue;
      if (backup && before !== null) {
        const dest = path.join(backupDir, job.rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(abs, dest);
        result.backupDir = backupDir;
      }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      const tmp = abs + ".rmmz-tmp";
      fs.writeFileSync(tmp, job.text, "utf8");
      fs.renameSync(tmp, abs);
    }
    if (!dryRun) {
      for (const name of this._dirty) {
        const entry = this._cache.get(name);
        entry.text = stringifyDataFile(name, entry.value, entry.text);
        entry.snapshot = JSON.stringify(entry.value);
      }
      this._dirty.clear();
      if (this._pluginsDirty) this._pluginsText = stringifyPlugins(this.plugins);
      this._pluginsDirty = false;
    }
    return result;
  }

  /** Backup sets created by save(), newest first. */
  backups() {
    const dir = this.path(".rmmz-backups");
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(n => /^\d{8}-\d{6}-\d{3}$/.test(n)).sort().reverse().map(name => {
      const files = [];
      const walk = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
          const p = path.join(d, e.name);
          if (e.isDirectory()) walk(p);
          else files.push(path.relative(path.join(dir, name), p).replace(/\\/g, "/"));
        }
      };
      walk(path.join(dir, name));
      return { name, files };
    });
  }

  restore(name) {
    const set = this.backups().find(b => b.name === name);
    if (!set) throw new RmmzError(`No backup named "${name}". Run \`rmmz restore\` to list them.`);
    for (const rel of set.files) fs.copyFileSync(this.path(".rmmz-backups", name, rel), this.path(rel));
    this._cache.clear();
    this._dirty.clear();
    this._plugins = null;
    return set.files;
  }
}

/**
 * True when the RPG Maker editor process is running. The editor keeps the whole
 * project in memory and writes all of it back on Save, silently discarding edits
 * made on disk while it was open.
 */
export function editorIsRunning() {
  try {
    if (process.platform === "win32") {
      const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq RPGMZ.exe", "/FO", "CSV", "/NH"], {
        encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000,
      });
      return /RPGMZ\.exe/i.test(out);
    }
    const out = execFileSync("ps", ["-A", "-o", "comm="], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 });
    return /RPGMZ|RPG Maker MZ/i.test(out);
  } catch {
    return false;
  }
}
