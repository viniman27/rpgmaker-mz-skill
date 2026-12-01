// Renders event command lists as indexed, indented pseudo-code. Reading this is
// several times cheaper than reading the raw JSON, and the index on each line is
// the address used by the editing commands.

import { describeCommand, describeMoveCommand } from "./commands.mjs";

const MAP_TRIGGERS = ["Action Button", "Player Touch", "Event Touch", "Autorun", "Parallel"];
const CE_TRIGGERS = ["None", "Autorun", "Parallel"];
const PRIORITY = ["Below characters", "Same as characters", "Above characters"];
const MOVE_TYPES = ["Fixed", "Random", "Approach", "Custom"];
const SPANS = ["Battle", "Turn", "Moment"];

export function renderList(list, project, { indexWidth = 3, base = "  ", raw = false } = {}) {
  const n = project ? (kind, id) => project.label(kind, id) : undefined;
  const lines = [];
  (list || []).forEach((cmd, i) => {
    const idx = String(i).padStart(indexWidth, "0");
    const pad = "  ".repeat(Math.max(0, cmd.indent | 0));
    if (cmd.code === 0) {
      lines.push(`${base}${idx}  ${pad}·`);
      return;
    }
    lines.push(`${base}${idx}  ${pad}${describeCommand(cmd, n)}`);
    if (raw) lines.push(`${base}${" ".repeat(indexWidth)}  ${pad}  = ${JSON.stringify({ code: cmd.code, parameters: cmd.parameters })}`);
  });
  return lines.join("\n");
}

export function describePageConditions(c, project) {
  if (!c) return [];
  const out = [];
  const L = (k, id) => (project ? project.label(k, id) : `${k} #${id}`);
  if (c.switch1Valid) out.push(`${L("switch", c.switch1Id)} is ON`);
  if (c.switch2Valid) out.push(`${L("switch", c.switch2Id)} is ON`);
  if (c.variableValid) out.push(`${L("variable", c.variableId)} >= ${c.variableValue}`);
  if (c.selfSwitchValid) out.push(`Self Switch ${c.selfSwitchCh} is ON`);
  if (c.itemValid) out.push(`party has ${L("item", c.itemId)}`);
  if (c.actorValid) out.push(`${L("actor", c.actorId)} is in the party`);
  return out;
}

export function describeTroopConditions(c, project) {
  if (!c) return [];
  const out = [];
  const L = (k, id) => (project ? project.label(k, id) : `${k} #${id}`);
  if (c.turnEnding) out.push("turn end");
  if (c.turnValid) out.push(`turn ${c.turnA} + ${c.turnB}*X`);
  if (c.enemyValid) out.push(`enemy slot ${c.enemyIndex + 1} HP <= ${c.enemyHp}%`);
  if (c.actorValid) out.push(`${L("actor", c.actorId)} HP <= ${c.actorHp}%`);
  if (c.switchValid) out.push(`${L("switch", c.switchId)} is ON`);
  return out;
}

export function renderEventPage(page, pageNo, project, opts = {}) {
  const lines = [];
  const cond = describePageConditions(page.conditions, project);
  const img = page.image || {};
  const gfx = img.tileId > 0 ? `tile ${img.tileId}` : img.characterName ? `${img.characterName}[${img.characterIndex}] dir ${img.direction} pattern ${img.pattern}` : "(none)";
  const flags = [
    page.walkAnime === false && "no walk anim", page.stepAnime && "stepping", page.directionFix && "direction fix", page.through && "through",
  ].filter(Boolean);
  lines.push(`  page ${pageNo}: trigger ${MAP_TRIGGERS[page.trigger] ?? page.trigger} | priority ${PRIORITY[page.priorityType] ?? page.priorityType} | image ${gfx}`);
  lines.push(`    conditions: ${cond.length ? cond.join(" AND ") : "(none)"}`);
  const move = MOVE_TYPES[page.moveType] ?? page.moveType;
  lines.push(`    movement: ${move}, speed ${page.moveSpeed}, frequency ${page.moveFrequency}${flags.length ? " | " + flags.join(", ") : ""}`);
  if (page.moveType === 3 && page.moveRoute) {
    const steps = (page.moveRoute.list || []).filter(m => m.code !== 0).map(describeMoveCommand);
    lines.push(`    custom route${page.moveRoute.repeat ? " (repeat)" : ""}${page.moveRoute.skippable ? " (skippable)" : ""}: ${steps.join("; ") || "(empty)"}`);
  }
  lines.push(renderList(page.list, project, { base: "    ", raw: opts.raw }));
  return lines.join("\n");
}

export function renderMapEvent(ev, mapId, project, { page, raw } = {}) {
  const lines = [`Map ${mapId} event #${ev.id} "${ev.name}" at (${ev.x},${ev.y})${ev.note ? `  note: ${JSON.stringify(ev.note)}` : ""}`];
  (ev.pages || []).forEach((p, i) => {
    if (page && page !== i + 1) return;
    lines.push(renderEventPage(p, i + 1, project, { raw }));
  });
  return lines.join("\n");
}

export function renderCommonEvent(ce, project, { raw } = {}) {
  const trig = CE_TRIGGERS[ce.trigger] ?? ce.trigger;
  const sw = ce.trigger > 0 ? ` while ${project ? project.label("switch", ce.switchId) : "switch #" + ce.switchId} is ON` : "";
  return [`Common Event #${ce.id} "${ce.name}" — trigger ${trig}${sw}`, renderList(ce.list, project, { raw })].join("\n");
}

export function renderTroop(troop, project, { page, raw } = {}) {
  const members = (troop.members || []).map((m, i) => `${i + 1}:${project ? project.label("enemy", m.enemyId) : m.enemyId}${m.hidden ? " (hidden)" : ""}`);
  const lines = [`Troop #${troop.id} "${troop.name}" — members ${members.join(", ") || "(none)"}`];
  (troop.pages || []).forEach((p, i) => {
    if (page && page !== i + 1) return;
    const cond = describeTroopConditions(p.conditions, project);
    lines.push(`  page ${i + 1}: span ${SPANS[p.span] ?? p.span} | conditions: ${cond.length ? cond.join(" AND ") : "(none — never runs)"}`);
    lines.push(renderList(p.list, project, { base: "    ", raw }));
  });
  return lines.join("\n");
}

/** Short one-line summary of a list, used by map overviews. */
export function summarizeList(list) {
  const codes = (list || []).map(c => c.code);
  const bits = [];
  const count = code => codes.filter(c => c === code).length;
  if (count(101)) bits.push(`${count(101)} text`);
  if (count(102)) bits.push(`${count(102)} choice`);
  if (count(201)) bits.push("transfer");
  if (count(301)) bits.push("battle");
  if (count(302)) bits.push("shop");
  if (count(117)) bits.push("common event");
  if (count(357) + count(356)) bits.push("plugin cmd");
  if (count(355)) bits.push("script");
  const real = codes.filter(c => c !== 0).length;
  return real === 0 ? "empty" : `${real} cmds${bits.length ? ": " + bits.join(", ") : ""}`;
}
