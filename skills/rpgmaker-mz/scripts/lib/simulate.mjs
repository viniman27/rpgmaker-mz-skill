// Static event simulator: walks a command list with the interpreter's own
// branching rules (indent-based skipping, _branch per indent, loops, labels,
// common event calls) against a small model of game state.
//
// It answers "what would this event do, given these switches and items?" without
// the engine. It does not replace a playtest: scripts, plugin commands, timing,
// movement and anything visual are reported but not executed.

import { describeCommand } from "./commands.mjs";
import { RmmzError } from "./project.mjs";

export function newState(project, init = {}) {
  const sys = project.system;
  return {
    switches: { ...(init.switches || {}) },
    variables: { ...(init.variables || {}) },
    selfSwitches: { ...(init.selfSwitches || {}) }, // "mapId,eventId,A" -> true
    items: { ...(init.items || {}) },
    weapons: { ...(init.weapons || {}) },
    armors: { ...(init.armors || {}) },
    gold: init.gold ?? 0,
    party: init.party ? [...init.party] : [...(sys.partyMembers || [])],
    mapId: init.mapId ?? 0,
  };
}

const sw = (s, id) => !!s.switches[id];
const va = (s, id) => Number(s.variables[id] ?? 0);
const count = (bag, id) => Number(bag[id] ?? 0);

/** Which page the engine would use: the last one whose conditions all hold (-1 = none). */
export function activePageIndex(ev, state, mapId) {
  for (let i = ev.pages.length - 1; i >= 0; i--) {
    const c = ev.pages[i].conditions || {};
    if (c.switch1Valid && !sw(state, c.switch1Id)) continue;
    if (c.switch2Valid && !sw(state, c.switch2Id)) continue;
    if (c.variableValid && va(state, c.variableId) < c.variableValue) continue;
    if (c.selfSwitchValid && !state.selfSwitches[`${mapId},${ev.id},${c.selfSwitchCh}`]) continue;
    if (c.itemValid && count(state.items, c.itemId) <= 0) continue;
    if (c.actorValid && !state.party.includes(c.actorId)) continue;
    return i;
  }
  return -1;
}

/**
 * Run one list.
 * opts: { mapId, eventId, choices: number[], inputs: number[], battle: "win"|"escape"|"lose", maxSteps }
 * Returns { trace: [{index, depth, text, kind}], unsimulated: number, ended: "end"|"exit"|"gameover"|"title"|"limit" }
 */
export function runList(project, list, state, opts = {}) {
  const trace = [];
  const ctx = {
    choices: opts.choices ? [...opts.choices] : [], inputs: opts.inputs ? [...opts.inputs] : [],
    battle: opts.battle || "win", steps: 0, maxSteps: opts.maxSteps ?? 20000, unsimulated: 0, erased: false, transfers: [],
  };
  const ended = exec(project, list, state, { mapId: opts.mapId ?? state.mapId, eventId: opts.eventId ?? 0 }, ctx, trace, 0);
  return { trace, unsimulated: ctx.unsimulated, ended, erased: ctx.erased, transfers: ctx.transfers, choicesLeft: ctx.choices.length };
}

function exec(project, list, state, where, ctx, trace, depth) {
  const n = (kind, id) => project.label(kind, id);
  const branch = {};
  const log = (index, kind, text) => trace.push({ index, depth, kind, text });
  const skipBranch = (i, indent) => {
    while (list[i + 1] && list[i + 1].indent > indent) i++;
    return i;
  };
  const amount = (op, type, operand) => (type === 0 ? operand : va(state, operand)) * (op === 0 ? 1 : -1);
  const bagChange = (bag, id, delta) => {
    bag[id] = Math.max(0, count(bag, id) + delta);
  };
  if (depth > 50) throw new RmmzError("Common events call each other more than 50 levels deep (infinite recursion).");

  for (let i = 0; i < list.length; i++) {
    if (++ctx.steps > ctx.maxSteps) {
      log(i, "limit", `Stopped after ${ctx.maxSteps} commands: this list does not terminate with the given state (infinite loop).`);
      return "limit";
    }
    const c = list[i];
    const p = c.parameters || [];
    switch (c.code) {
      case 0: case 404: case 412: case 604: case 118: case 109:
        break;
      case 101: {
        const lines = [];
        while (list[i + 1] && list[i + 1].code === 401) lines.push(list[++i].parameters[0]);
        log(i - lines.length, "text", `${p[4] ? p[4] + ": " : ""}${lines.join(" / ")}`);
        break;
      }
      case 105: {
        const lines = [];
        while (list[i + 1] && list[i + 1].code === 405) lines.push(list[++i].parameters[0]);
        log(i - lines.length, "text", `(scrolling) ${lines.join(" / ")}`);
        break;
      }
      case 108:
        while (list[i + 1] && list[i + 1].code === 408) i++;
        break;
      case 102: {
        const labels = p[0] || [];
        let pick = ctx.choices.length ? ctx.choices.shift() : (p[2] >= 0 ? p[2] : 0);
        if (pick === "cancel" || pick === -2) pick = p[1] === -2 ? -2 : p[1] >= 0 ? p[1] : 0;
        if (pick !== -2 && (pick < 0 || pick >= labels.length)) pick = 0;
        branch[c.indent] = pick;
        log(i, "choice", `Choice ${JSON.stringify(labels)} -> ${pick === -2 ? "cancel" : `#${pick} ${JSON.stringify(labels[pick])}`}`);
        break;
      }
      case 402:
        if (branch[c.indent] !== p[0]) i = skipBranch(i, c.indent);
        break;
      case 403:
        if (branch[c.indent] >= 0) i = skipBranch(i, c.indent);
        break;
      case 103: {
        const v = ctx.inputs.length ? ctx.inputs.shift() : 0;
        state.variables[p[0]] = v;
        log(i, "state", `Input Number -> ${n("variable", p[0])} = ${v}`);
        break;
      }
      case 111: {
        let result = false;
        let known = true;
        switch (p[0]) {
          case 0: result = sw(state, p[1]) === (p[2] === 0); break;
          case 1: {
            const a = va(state, p[1]);
            const b = p[2] === 0 ? p[3] : va(state, p[3]);
            result = [a === b, a >= b, a <= b, a > b, a < b, a !== b][p[4]] ?? false;
            break;
          }
          case 2: result = !!state.selfSwitches[`${where.mapId},${where.eventId},${p[1]}`] === (p[2] === 0); break;
          case 4: if (p[2] === 0) result = state.party.includes(p[1]); else known = false; break;
          case 7: result = [state.gold >= p[1], state.gold <= p[1], state.gold < p[1]][p[2]] ?? false; break;
          case 8: result = count(state.items, p[1]) > 0; break;
          case 9: result = count(state.weapons, p[1]) > 0; break;
          case 10: result = count(state.armors, p[1]) > 0; break;
          default: known = false;
        }
        if (!known) ctx.unsimulated++;
        log(i, "branch", `${describeCommand(c, n)} -> ${known ? (result ? "yes" : "no") : "NOT SIMULATED, assumed no"}`);
        branch[c.indent] = result;
        if (!result) i = skipBranch(i, c.indent);
        break;
      }
      case 411:
        if (branch[c.indent] !== false) i = skipBranch(i, c.indent);
        break;
      case 112:
        break;
      case 413:
        do i--; while (i > 0 && list[i].indent !== c.indent);
        break;
      case 113: {
        let d = 0;
        while (i < list.length - 1) {
          i++;
          if (list[i].code === 112) d++;
          if (list[i].code === 413) {
            if (d > 0) d--;
            else break;
          }
        }
        break;
      }
      case 115:
        log(i, "flow", "Exit Event Processing");
        return "exit";
      case 117: {
        const ce = project.table("commonEvent")[p[0]];
        log(i, "flow", `Call ${n("commonEvent", p[0])}${ce ? "" : " — MISSING, skipped by the engine"}`);
        if (ce) {
          const r = exec(project, ce.list, state, where, ctx, trace, depth + 1);
          if (r === "limit" || r === "gameover" || r === "title") return r;
        }
        break;
      }
      case 119: {
        const at = list.findIndex(o => o.code === 118 && o.parameters[0] === p[0]);
        if (at >= 0) i = at;
        break;
      }
      case 121:
        for (let id = p[0]; id <= p[1]; id++) state.switches[id] = p[2] === 0;
        log(i, "state", describeCommand(c, n));
        break;
      case 122: {
        let value = 0;
        let known = true;
        if (p[3] === 0) value = p[4];
        else if (p[3] === 1) value = va(state, p[4]);
        else if (p[3] === 2) value = p[4];
        else if (p[3] === 3) {
          if (p[4] === 0) value = count(state.items, p[5]);
          else if (p[4] === 1) value = count(state.weapons, p[5]);
          else if (p[4] === 2) value = count(state.armors, p[5]);
          else if (p[4] === 7 && p[5] === 0) value = where.mapId;
          else if (p[4] === 7 && p[5] === 1) value = state.party.length;
          else if (p[4] === 7 && p[5] === 2) value = state.gold;
          else known = false;
        } else known = false;
        if (!known) {
          ctx.unsimulated++;
          log(i, "skip", `NOT SIMULATED: ${describeCommand(c, n)}`);
          break;
        }
        for (let id = p[0]; id <= p[1]; id++) {
          const old = va(state, id);
          let next = [value, old + value, old - value, old * value, value === 0 ? old : old / value, value === 0 ? old : old % value][p[2]];
          if (typeof next === "number") next = Math.floor(next);
          state.variables[id] = next;
        }
        log(i, "state", `${describeCommand(c, n)}${p[3] === 2 ? " (used the minimum)" : ""} => ${p[0] === p[1] ? va(state, p[0]) : "range set"}`);
        break;
      }
      case 123:
        if (where.eventId > 0) state.selfSwitches[`${where.mapId},${where.eventId},${p[0]}`] = p[1] === 0;
        log(i, "state", describeCommand(c, n) + (where.eventId > 0 ? "" : " — no effect: not running from a map event"));
        break;
      case 125:
        state.gold = Math.max(0, state.gold + amount(p[0], p[1], p[2]));
        log(i, "state", `${describeCommand(c, n)} => gold ${state.gold}`);
        break;
      case 126: bagChange(state.items, p[0], amount(p[1], p[2], p[3])); log(i, "state", `${describeCommand(c, n)} => now ${count(state.items, p[0])}`); break;
      case 127: bagChange(state.weapons, p[0], amount(p[1], p[2], p[3])); log(i, "state", `${describeCommand(c, n)} => now ${count(state.weapons, p[0])}`); break;
      case 128: bagChange(state.armors, p[0], amount(p[1], p[2], p[3])); log(i, "state", `${describeCommand(c, n)} => now ${count(state.armors, p[0])}`); break;
      case 129:
        if (p[1] === 0) {
          if (!state.party.includes(p[0])) state.party.push(p[0]);
        } else state.party = state.party.filter(a => a !== p[0]);
        log(i, "state", describeCommand(c, n));
        break;
      case 201:
        ctx.transfers.push(p[0] === 0 ? { mapId: p[1], x: p[2], y: p[3] } : { byVariables: true });
        log(i, "flow", describeCommand(c, n) + " (the event keeps running after the transfer)");
        break;
      case 214:
        ctx.erased = true;
        log(i, "state", "Erase Event (until the map is reloaded)");
        break;
      case 301: {
        const outcome = { win: 0, escape: 1, lose: 2 }[ctx.battle] ?? 0;
        branch[c.indent] = outcome;
        log(i, "flow", `${describeCommand(c, n)} -> assumed ${ctx.battle}`);
        if (outcome === 2 && !p[3]) {
          log(i, "flow", "Defeat without 'can lose': Game Over");
          return "gameover";
        }
        break;
      }
      case 601: if (branch[c.indent] !== 0) i = skipBranch(i, c.indent); break;
      case 602: if (branch[c.indent] !== 1) i = skipBranch(i, c.indent); break;
      case 603: if (branch[c.indent] !== 2) i = skipBranch(i, c.indent); break;
      case 353: log(i, "flow", "Game Over"); return "gameover";
      case 354: log(i, "flow", "Return to Title Screen"); return "title";
      case 355: {
        const lines = [p[0]];
        while (list[i + 1] && list[i + 1].code === 655) lines.push(list[++i].parameters[0]);
        ctx.unsimulated++;
        log(i - lines.length + 1, "skip", `NOT SIMULATED: Script: ${lines.join(" ⏎ ")}`);
        break;
      }
      case 357:
        while (list[i + 1] && list[i + 1].code === 657) i++;
        ctx.unsimulated++;
        log(i, "skip", `NOT SIMULATED: ${describeCommand(c, n)}`);
        break;
      case 356:
        ctx.unsimulated++;
        log(i, "skip", `NOT SIMULATED: ${describeCommand(c, n)}`);
        break;
      case 205:
        while (list[i + 1] && list[i + 1].code === 505) i++;
        log(i, "effect", describeCommand(c, n));
        break;
      case 302:
        while (list[i + 1] && list[i + 1].code === 605) i++;
        log(i, "effect", "Shop Processing (purchases not simulated)");
        break;
      default:
        // presentation and other effects: shown, no state change modelled
        log(i, "effect", describeCommand(c, n));
    }
  }
  return "end";
}

/** Human-readable difference between two states. */
export function diffState(project, before, after) {
  const out = [];
  const keys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].sort((x, y) => Number(x) - Number(y));
  for (const id of keys(before.switches, after.switches)) {
    if (!!before.switches[id] !== !!after.switches[id]) out.push(`${project.label("switch", Number(id))}: ${before.switches[id] ? "ON" : "OFF"} -> ${after.switches[id] ? "ON" : "OFF"}`);
  }
  for (const id of keys(before.variables, after.variables)) {
    const a = Number(before.variables[id] ?? 0);
    const b = Number(after.variables[id] ?? 0);
    if (a !== b) out.push(`${project.label("variable", Number(id))}: ${a} -> ${b}`);
  }
  for (const key of [...new Set([...Object.keys(before.selfSwitches), ...Object.keys(after.selfSwitches)])]) {
    if (!!before.selfSwitches[key] !== !!after.selfSwitches[key]) {
      const [m, e, ch] = key.split(",");
      out.push(`Self Switch ${ch} of map ${m} event #${e}: ${before.selfSwitches[key] ? "ON" : "OFF"} -> ${after.selfSwitches[key] ? "ON" : "OFF"}`);
    }
  }
  for (const [bag, kind] of [["items", "item"], ["weapons", "weapon"], ["armors", "armor"]]) {
    for (const id of keys(before[bag], after[bag])) {
      const a = count(before[bag], id);
      const b = count(after[bag], id);
      if (a !== b) out.push(`${project.label(kind, Number(id))}: ${a} -> ${b}`);
    }
  }
  if (before.gold !== after.gold) out.push(`Gold: ${before.gold} -> ${after.gold}`);
  if (before.party.join() !== after.party.join()) out.push(`Party: [${before.party.join(", ")}] -> [${after.party.join(", ")}]`);
  return out;
}
