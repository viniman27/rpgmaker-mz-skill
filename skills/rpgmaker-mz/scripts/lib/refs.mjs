// Cross-reference index: who uses which switch, variable, database entry, map,
// plugin command or asset file. Built once per run and shared by `refs`,
// `validate`, `switches`/`variables` and `assets`.

import { commandRefs, scriptRefs } from "./commands.mjs";
import { mapFileName } from "./project.mjs";
import { readPluginHeader, decodeParam } from "./plugins.mjs";

const TRAIT_KINDS = { 13: "state", 14: "state", 32: "state", 35: "skill", 43: "skill", 44: "skill" };
const EFFECT_KINDS = { 21: "state", 22: "state", 43: "skill", 44: "commonEvent" };

function formulaRefs(formula) {
  const out = scriptRefs(formula);
  if (typeof formula === "string") {
    const re = /\bv\[(\d+)\]/g;
    let m;
    while ((m = re.exec(formula))) out.push({ kind: "variable", id: Number(m[1]), access: "read", via: "formula" });
  }
  return out;
}

/**
 * @returns {Array<{kind, id?, name?, folder?, access?, via?, file, site, index?, where?}>}
 */
export function collectRefs(project) {
  const refs = [];
  const add = (r, file, site, extra) => {
    if (r.kind !== "asset" && r.kind !== "plugin" && !Number.isInteger(r.id)) return;
    refs.push({ ...r, file, site, ...extra });
  };
  const img = (folder, name, file, site) => name && refs.push({ kind: "asset", folder: "img/" + folder, name, file, site });
  const snd = (folder, o, file, site) => o && o.name && refs.push({ kind: "asset", folder: "audio/" + folder, name: o.name, file, site });
  const rd = (kind, id) => ({ kind, id, access: "read" });

  // ---- command lists -----------------------------------------------------
  for (const entry of project.lists()) {
    (entry.list || []).forEach((cmd, index) => {
      if (!cmd || typeof cmd !== "object") return;
      for (const r of commandRefs(cmd)) add(r, entry.file, entry.label, { index, where: entry.where, code: cmd.code });
    });
  }

  // ---- map-level data and page conditions --------------------------------
  for (const mapId of project.mapIds()) {
    const file = mapFileName(mapId);
    let map;
    try {
      map = project.map(mapId);
    } catch {
      continue;
    }
    const site = `${file} settings`;
    add(rd("tileset", map.tilesetId), file, site);
    if (map.autoplayBgm) snd("bgm", map.bgm, file, site);
    if (map.autoplayBgs) snd("bgs", map.bgs, file, site);
    if (map.specifyBattleback) {
      img("battlebacks1", map.battleback1Name, file, site);
      img("battlebacks2", map.battleback2Name, file, site);
    }
    img("parallaxes", map.parallaxName, file, site);
    for (const enc of map.encounterList || []) add(rd("troop", enc.troopId), file, `${file} encounter list`);
    for (const ev of map.events || []) {
      if (!ev) continue;
      (ev.pages || []).forEach((page, i) => {
        if (!page) return;
        const where = { mapId, eventId: ev.id, page: i + 1 };
        const s = `${file} event #${ev.id}${ev.name ? ` "${ev.name}"` : ""} page ${i + 1} conditions`;
        const c = page.conditions || {};
        if (c.switch1Valid) add(rd("switch", c.switch1Id), file, s, { where });
        if (c.switch2Valid) add(rd("switch", c.switch2Id), file, s, { where });
        if (c.variableValid) add(rd("variable", c.variableId), file, s, { where });
        if (c.itemValid) add(rd("item", c.itemId), file, s, { where });
        if (c.actorValid) add(rd("actor", c.actorId), file, s, { where });
        if (page.image && page.image.characterName) {
          img("characters", page.image.characterName, file, s.replace(" conditions", " image"));
        }
        if (page.moveType === 3 && page.moveRoute) {
          for (const mc of page.moveRoute.list || []) {
            const p = mc.parameters || [];
            const ms = s.replace(" conditions", " custom route");
            if (mc.code === 27 || mc.code === 28) add({ kind: "switch", id: p[0], access: "write" }, file, ms, { where });
            else if (mc.code === 41) img("characters", p[0], file, ms);
            else if (mc.code === 44) snd("se", p[0], file, ms);
            else if (mc.code === 45) for (const r of scriptRefs(p[0])) add(r, file, ms, { where });
          }
        }
      });
    }
  }

  // ---- common event triggers --------------------------------------------
  if (project.hasData("CommonEvents")) {
    for (const ce of project.data("CommonEvents")) {
      if (ce && ce.trigger > 0) add(rd("switch", ce.switchId), "CommonEvents", `Common Event #${ce.id}${ce.name ? ` "${ce.name}"` : ""} trigger`, { where: { commonEventId: ce.id } });
    }
  }

  // ---- database ----------------------------------------------------------
  const table = kind => {
    try {
      return project.table(kind);
    } catch {
      return [];
    }
  };
  const traits = (row, file, site) => {
    for (const t of row.traits || []) if (TRAIT_KINDS[t.code]) add(rd(TRAIT_KINDS[t.code], t.dataId), file, `${site} trait`);
  };
  const effects = (row, file, site) => {
    for (const e of row.effects || []) {
      if (!EFFECT_KINDS[e.code]) continue;
      if (e.code === 21 && e.dataId === 0) continue; // "Normal Attack" pseudo-state
      add(rd(EFFECT_KINDS[e.code], e.dataId), file, `${site} effect`);
    }
  };
  const hasDualWield = rows => rows.some(r => (r?.traits || []).some(t => t.code === 55 && t.dataId === 1));
  const sideView = (() => {
    try {
      return !!project.system.optSideView;
    } catch {
      return false;
    }
  })();

  for (const a of table("actor")) {
    if (!a) continue;
    const site = `Actor #${a.id} "${a.name}"`;
    add(rd("class", a.classId), "Actors", site);
    const dual = hasDualWield([a, table("class")[a.classId]]);
    (a.equips || []).forEach((id, slot) => {
      if (id > 0) add(rd(slot === 0 || (slot === 1 && dual) ? "weapon" : "armor", id), "Actors", `${site} initial equipment`);
    });
    img("characters", a.characterName, "Actors", site);
    img("faces", a.faceName, "Actors", site);
    img("sv_actors", a.battlerName, "Actors", site);
    traits(a, "Actors", site);
  }
  for (const c of table("class")) {
    if (!c) continue;
    const site = `Class #${c.id} "${c.name}"`;
    for (const l of c.learnings || []) add(rd("skill", l.skillId), "Classes", `${site} learning`);
    traits(c, "Classes", site);
  }
  for (const [kind, file, label] of [["skill", "Skills", "Skill"], ["item", "Items", "Item"]]) {
    for (const s of table(kind)) {
      if (!s) continue;
      const site = `${label} #${s.id} "${s.name}"`;
      effects(s, file, site);
      if (s.animationId > 0) add(rd("animation", s.animationId), file, site);
      for (const r of formulaRefs(s.damage && s.damage.formula)) add(r, file, `${site} damage formula`);
    }
  }
  for (const w of table("weapon")) {
    if (!w) continue;
    const site = `Weapon #${w.id} "${w.name}"`;
    if (w.animationId > 0) add(rd("animation", w.animationId), "Weapons", site);
    traits(w, "Weapons", site);
  }
  for (const a of table("armor")) if (a) traits(a, "Armors", `Armor #${a.id} "${a.name}"`);
  for (const s of table("state")) if (s) traits(s, "States", `State #${s.id} "${s.name}"`);
  for (const e of table("enemy")) {
    if (!e) continue;
    const site = `Enemy #${e.id} "${e.name}"`;
    for (const act of e.actions || []) add(rd("skill", act.skillId), "Enemies", `${site} action`);
    for (const d of e.dropItems || []) {
      const kind = [null, "item", "weapon", "armor"][d.kind];
      if (kind) add(rd(kind, d.dataId), "Enemies", `${site} drop`);
    }
    img(sideView ? "sv_enemies" : "enemies", e.battlerName, "Enemies", site);
    traits(e, "Enemies", site);
  }
  for (const t of table("troop")) {
    if (!t) continue;
    const site = `Troop #${t.id} "${t.name}"`;
    for (const m of t.members || []) add(rd("enemy", m.enemyId), "Troops", `${site} member`);
    (t.pages || []).forEach((page, i) => {
      const c = page && page.conditions;
      if (!c) return;
      if (c.switchValid) add(rd("switch", c.switchId), "Troops", `${site} page ${i + 1} conditions`);
      if (c.actorValid) add(rd("actor", c.actorId), "Troops", `${site} page ${i + 1} conditions`);
    });
  }
  for (const t of table("tileset")) {
    if (!t) continue;
    for (const name of t.tilesetNames || []) img("tilesets", name, "Tilesets", `Tileset #${t.id} "${t.name}"`);
  }
  for (const a of table("animation")) {
    if (!a) continue;
    const site = `Animation #${a.id} "${a.name}"`;
    if (a.effectName) refs.push({ kind: "asset", folder: "effects", name: a.effectName, file: "Animations", site });
    for (const st of a.soundTimings || []) snd("se", st.se, "Animations", site);
    // MV-style animations kept by converted projects
    img("animations", a.animation1Name, "Animations", site);
    img("animations", a.animation2Name, "Animations", site);
  }

  // ---- plugin parameters ---------------------------------------------------
  // A parameter declared as @type switch / variable / item ... names a database
  // id the plugin will use at runtime. Counting it keeps `allocate` from handing
  // the id to someone else and explains "never written" switches.
  const PARAM_KINDS = {
    switch: "switch", variable: "variable", actor: "actor", class: "class", skill: "skill", item: "item", weapon: "weapon",
    armor: "armor", enemy: "enemy", troop: "troop", state: "state", animation: "animation", tileset: "tileset", common_event: "commonEvent", map: "map",
  };
  let pluginList = [];
  try {
    pluginList = project.plugins;
  } catch {
    /* reported by validate */
  }
  for (const entry of pluginList) {
    if (!entry.status) continue;
    let header = null;
    try {
      header = readPluginHeader(project, entry.name);
    } catch {
      header = null;
    }
    if (!header || !header.found) continue;
    const walk = (value, type, label) => {
      const decoded = decodeParam(value, type, header.structs);
      const visit = (v, t, l) => {
        if (Array.isArray(v)) return v.forEach((x, i) => visit(x, t.replace(/\[\]$/, ""), `${l}[${i}]`));
        const st = /^struct<(\w+)>$/.exec(t);
        if (st && v && typeof v === "object") {
          for (const f of header.structs[st[1]] || []) if (f.name in v) visit(v[f.name], f.type, `${l}.${f.name}`);
          return;
        }
        const kind = PARAM_KINDS[t];
        if (kind && Number.isInteger(v) && v > 0) {
          refs.push({ kind, id: v, access: "plugin", via: "plugin parameter", file: "plugins.js", site: `Plugin ${entry.name} parameter "${l}"` });
        }
      };
      visit(decoded, type, label);
    };
    for (const p of header.meta.params) if (p.name in (entry.parameters || {})) walk(entry.parameters[p.name], p.type, p.name);
  }

  // ---- System ------------------------------------------------------------
  let sys = null;
  try {
    sys = project.system;
  } catch {
    /* reported by validate */
  }
  if (sys) {
    const site = "System";
    for (const id of sys.partyMembers || []) add(rd("actor", id), "System", "System starting party");
    if (sys.startMapId) add(rd("map", sys.startMapId), "System", "System player start position");
    img("titles1", sys.title1Name, "System", site);
    img("titles2", sys.title2Name, "System", site);
    snd("bgm", sys.titleBgm, "System", site);
    snd("bgm", sys.battleBgm, "System", site);
    snd("me", sys.victoryMe, "System", site);
    snd("me", sys.defeatMe, "System", site);
    snd("me", sys.gameoverMe, "System", site);
    for (const se of sys.sounds || []) snd("se", se, "System", "System sound effects");
    for (const v of ["boat", "ship", "airship"]) {
      const veh = sys[v];
      if (!veh) continue;
      snd("bgm", veh.bgm, "System", `System ${v}`);
      img("characters", veh.characterName, "System", `System ${v}`);
      if (veh.startMapId) add(rd("map", veh.startMapId), "System", `System ${v} start position`);
    }
  }
  return refs;
}

/** Group id-based refs: Map<kind, Map<id, ref[]>>. */
export function indexRefs(refs) {
  const index = new Map();
  for (const r of refs) {
    if (!Number.isInteger(r.id)) continue;
    if (!index.has(r.kind)) index.set(r.kind, new Map());
    const byId = index.get(r.kind);
    if (!byId.has(r.id)) byId.set(r.id, []);
    byId.get(r.id).push(r);
  }
  return index;
}
