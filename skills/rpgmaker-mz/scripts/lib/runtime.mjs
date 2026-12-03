// Things only the running game can answer: real passability (whatever plugins do
// to collision), scripted interaction with assertions, and text measured with the
// project's own font and message window.

import fs from "node:fs";
import path from "node:path";
import { RmmzError } from "./project.mjs";

const clean = text => String(text ?? "").replace(/\x1b\\?[A-Za-z$.|!><^{}]*(\[[^\]]*\])?/g, "").replace(/\x1b/g, "");

// ---- passability ------------------------------------------------------------

// In-page navigation helper, installed once per page. It searches the way the
// player actually moves: tile by tile with Game_Player.canPass on a stock engine,
// or in the plugin's own pixel steps when a pixel-movement plugin provides
// canPixelPass (there, canPass only tests one few-pixel step and says yes to
// almost every tile, so it cannot be used).
const NAV = `(() => {
  if (window.__rmmzNav) return true;
  const D = { 2: [0, 1], 4: [-1, 0], 6: [1, 0], 8: [0, -1] };
  const pixel = () => typeof $gamePlayer.canPixelPass === "function";
  const ts = () => (window.QMovement && Number(QMovement.tileSize)) || $gameMap.tileWidth();
  const nav = {
    pixel,
    step() {
      if (!pixel()) return 1;
      let s = Number($gamePlayer.moveTiles ? $gamePlayer.moveTiles() : ts()) || ts();
      while (($dataMap.width * ts() / s) * ($dataMap.height * ts() / s) > 500000) s *= 2;
      return s;
    },
    here() { const q = $gamePlayer; return pixel() ? [Math.round(q._px), Math.round(q._py)] : [q.x, q.y]; },
    tileOf(pos) { return pixel() ? [Math.round(pos[0] / ts()), Math.round(pos[1] / ts())] : [pos[0], pos[1]]; },
    flood(starts, goal) {
      const q = $gamePlayer;
      const through = q.isThrough();
      q.setThrough(false);
      const s = nav.step();
      const maxX = pixel() ? ($dataMap.width - 1) * ts() : $dataMap.width - 1;
      const maxY = pixel() ? ($dataMap.height - 1) * ts() : $dataMap.height - 1;
      const prev = new Map();
      const queue = [];
      for (const st of starts) { const k = st[0] + "," + st[1]; if (!prev.has(k)) { prev.set(k, null); queue.push(st); } }
      let found = null;
      for (let head = 0; head < queue.length; head++) {
        const cur = queue[head];
        if (goal && goal(cur)) { found = cur; break; }
        for (const d of [2, 4, 6, 8]) {
          const nx = cur[0] + D[d][0] * s, ny = cur[1] + D[d][1] * s;
          if (nx < 0 || ny < 0 || nx > maxX || ny > maxY) continue;
          const k = nx + "," + ny;
          if (prev.has(k)) continue;
          let ok = false;
          try { ok = pixel() ? q.canPixelPass(cur[0], cur[1], d, s) : q.canPass(cur[0], cur[1], d); } catch (e) { ok = false; }
          if (!ok) continue;
          prev.set(k, [cur, d]);
          queue.push([nx, ny]);
        }
      }
      q.setThrough(through);
      if (pixel() && q.moveColliders) q.moveColliders(q._px, q._py);
      return { prev, found, step: s };
    },
    reachedTiles(startTiles) {
      const r = nav.flood(startTiles.map(t => (pixel() ? [t[0] * ts(), t[1] * ts()] : t)));
      const set = new Set();
      for (const k of r.prev.keys()) { const t = nav.tileOf(k.split(",").map(Number)); set.add(t[0] + "," + t[1]); }
      return [...set];
    },
    pathTo(goalTiles) {
      const goals = new Set(goalTiles.map(t => t[0] + "," + t[1]));
      const goal = pos => { const t = nav.tileOf(pos); return goals.has(t[0] + "," + t[1]); };
      let r = nav.flood([nav.here()], goal);
      let moved = null;
      if (!r.found && r.prev.size <= 1 && pixel()) {
        // Wedged: after pressing into something under pixel movement the player can end
        // up overlapping a collider, where no step is free. Put the player on the centre
        // of the nearest tile that can be walked away from and search again.
        const from = nav.here();
        const t0 = nav.tileOf(from);
        const around = [];
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) around.push([t0[0] + dx, t0[1] + dy]);
        around.sort((a, b) => Math.hypot(a[0] * ts() - from[0], a[1] * ts() - from[1]) - Math.hypot(b[0] * ts() - from[0], b[1] * ts() - from[1]));
        for (const t of around) {
          if (t[0] < 0 || t[1] < 0 || t[0] >= $dataMap.width || t[1] >= $dataMap.height) continue;
          $gamePlayer.locate(t[0], t[1]);
          r = nav.flood([nav.here()], goal);
          if (r.found || r.prev.size > 1) { moved = { from: [from[0] / ts(), from[1] / ts()], to: t }; break; }
        }
        if (!moved) $gamePlayer.locate(t0[0], t0[1]);
      }
      if (!r.found) return null;
      const dirs = [];
      for (let cur = r.found; ;) { const pr = r.prev.get(cur[0] + "," + cur[1]); if (!pr) break; dirs.push(pr[1]); cur = pr[0]; }
      return { dirs: dirs.reverse(), step: r.step, end: nav.tileOf(r.found), moved };
    },
    follow(dirs, step) {
      return new Promise(resolve => {
        const q = $gamePlayer;
        let i = 0, frames = 0;
        const tick = () => {
          frames++;
          if ($gameMessage.isBusy() || $gameMap.isEventRunning() || q.isTransferring() || SceneManager._scene.constructor.name !== "Scene_Map") return resolve("interrupted");
          if (frames > 60 * 180) return resolve("timeout");
          if (!q.isMoving() && q.canMove()) {
            if (i >= dirs.length) return resolve("arrived");
            const bx = q._realX, by = q._realY;
            if (pixel()) q.moveStraight(dirs[i], step); else q.moveStraight(dirs[i]);
            if (!q.isMovementSucceeded() && !q.isMoving() && q._realX === bx && q._realY === by) return resolve("blocked");
            i++;
          }
          requestAnimationFrame(tick);
        };
        tick();
      });
    },
    // walk in direction d until something stops the player, then face it
    approach(d) {
      return new Promise(resolve => {
        const q = $gamePlayer;
        let tries = 0, frames = 0;
        const tick = () => {
          frames++;
          if ($gameMessage.isBusy() || $gameMap.isEventRunning() || q.isTransferring() || frames > 600) return resolve(false);
          if (!q.isMoving() && q.canMove()) {
            if (!pixel()) { q.setDirection(d); return resolve(true); }
            const bx = q._realX, by = q._realY;
            q.moveStraight(d);
            if ((!q.isMovementSucceeded() && !q.isMoving() && q._realX === bx && q._realY === by) || ++tries > 40) { q.setDirection(d); return resolve(true); }
          }
          requestAnimationFrame(tick);
        };
        tick();
      });
    },
    // where a player could stand to trigger an event: on it (non-solid), next to it, or across a counter
    interactGoals(id) {
      const e = $gameMap.event(id);
      if (!e) return null;
      const ex = Math.round(e.x), ey = Math.round(e.y);
      const goals = [];
      if (!e.isNormalPriority()) goals.push({ tile: [ex, ey], dir: 0 });
      for (const d of [2, 4, 6, 8]) {
        const ax = ex - D[d][0], ay = ey - D[d][1];
        goals.push({ tile: [ax, ay], dir: d });
        if ($gameMap.isCounter(ax, ay)) goals.push({ tile: [ax - D[d][0], ay - D[d][1]], dir: d });
      }
      return goals;
    },
  };
  window.__rmmzNav = nav;
  return true;
})()`;

/**
 * Ask the live game where the player can actually go. The session must already be
 * on the map. `starts` is a list of [x, y] entry tiles.
 * Stock engine: per-tile, per-direction masks from Game_Player.canPass.
 * Pixel movement: the set of tiles reached by flooding in the plugin's own steps.
 */
export async function runtimePassability(session, starts = []) {
  await session.eval(NAV, { awaitPromise: false });
  const json = await session.eval(`(() => {
    const w = $dataMap.width, h = $dataMap.height, p = $gamePlayer;
    const events = $gameMap.events().map(e => ({
      id: e.eventId(), x: Math.round(e.x), y: Math.round(e.y), erased: !!e._erased, page: e._pageIndex,
      solid: e.isNormalPriority() && !e.isThrough(), trigger: e._trigger,
      hasCommands: (() => { try { return !e._erased && e._pageIndex >= 0 && e.list().length > 1; } catch (err) { return false; } })(), name: e.event().name,
    }));
    if (__rmmzNav.pixel()) {
      const starts = ${JSON.stringify(starts)};
      const reached = __rmmzNav.reachedTiles(starts.length ? starts : [__rmmzNav.tileOf(__rmmzNav.here())]);
      return JSON.stringify({ mapId: $gameMap.mapId(), width: w, height: h, pixel: true, step: __rmmzNav.step(), reached, events });
    }
    const wasThrough = p.isThrough();
    p.setThrough(false);
    const masks = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0;
      try {
        for (const [d, b] of [[2, 1], [4, 2], [6, 4], [8, 8]]) if (p.canPass(x, y, d)) m |= b;
      } catch (e) { m = 0; }
      masks.push(m);
    }
    p.setThrough(wasThrough);
    return JSON.stringify({ mapId: $gameMap.mapId(), width: w, height: h, masks, events });
  })()`, { awaitPromise: false });
  return JSON.parse(json);
}

// ---- scripted playtest ---------------------------------------------------------

const MSG_STATE = `(() => {
  const m = $gameMessage;
  const s = SceneManager._scene;
  const mw = s && s._messageWindow;
  const cw = mw && mw._choiceListWindow;
  // what the player reads: \V[n], \N[n], \P[n] and \G replaced by their values
  const expand = t => { try { return mw && t ? mw.convertEscapeCharacters(String(t)) : t; } catch (e) { return t; } };
  return JSON.stringify({
    busy: m.isBusy(), choice: m.isChoice(), text: expand(m.allText()), speaker: expand(m.speakerName ? m.speakerName() : ""),
    choices: m.isChoice() ? m.choices().map(expand) : null, number: m.isNumberInput(), item: m.isItemChoice(),
    choiceReady: !!(cw && cw.isOpen() && cw.active), paused: !!(mw && mw.pause),
    running: $gameMap.isEventRunning(), scene: s ? s.constructor.name : null, mapId: $gameMap.mapId(),
    transferring: $gamePlayer.isTransferring(),
  });
})()`;

async function msgState(session) {
  return JSON.parse(await session.eval(MSG_STATE, { awaitPromise: false }));
}

/**
 * Play out whatever is running: record each message, answer choices from `choices`
 * (default choice otherwise), until nothing is running. Returns the transcript.
 */
async function playOut(session, { choices = [], inputs = [], maxSteps = 300 } = {}) {
  const transcript = [];
  let lastText = null;
  let idle = 0;
  for (let i = 0; i < maxSteps; i++) {
    const s = await msgState(session);
    if (session.errors.some(e => e.type === "error-screen")) break;
    if (s.scene !== "Scene_Map") {
      transcript.push({ scene: s.scene });
      break;
    }
    if (s.choice) {
      if (!s.choiceReady) {
        await session.waitFrames(4);
        continue;
      }
      const text = clean(s.text);
      if (text && text !== lastText) transcript.push({ text, speaker: clean(s.speaker) });
      let pick = choices.length ? choices.shift() : null;
      const usedDefault = pick === null;
      if (pick === "cancel") {
        await session.press("cancel");
        transcript.push({ choices: s.choices.map(clean), picked: "cancel" });
      } else {
        if (pick === null) pick = await session.eval("Math.max(0, $gameMessage.choiceDefaultType())", { awaitPromise: false });
        if (pick < 0 || pick >= s.choices.length) throw new RmmzError(`Script asked for choice #${pick} but the choices are ${JSON.stringify(s.choices.map(clean))}.`);
        await session.eval(`(() => { const w = SceneManager._scene._messageWindow._choiceListWindow; w.select(${Number(pick)}); w.processOk(); })()`, { awaitPromise: false });
        transcript.push({ choices: s.choices.map(clean), picked: pick, label: clean(s.choices[pick]), ...(usedDefault ? { default: true } : {}) });
      }
      lastText = null;
      await session.waitFrames(10);
      idle = 0;
      continue;
    }
    if (s.number) {
      const n = inputs.length ? inputs.shift() : 0;
      await session.eval(`(() => { $gameVariables.setValue($gameMessage.numInputVariableId(), ${Number(n)}); const w = SceneManager._scene._messageWindow._numberInputWindow; w._messageWindow.terminateMessage(); w.updateInputData(); w.deactivate(); w.close(); })()`, { awaitPromise: false });
      transcript.push({ inputNumber: n });
      await session.waitFrames(10);
      continue;
    }
    if (s.busy) {
      const text = clean(s.text);
      if (text !== lastText) {
        transcript.push({ text, speaker: clean(s.speaker) });
        lastText = text;
      }
      await session.press("ok");
      await session.waitFrames(6);
      idle = 0;
      continue;
    }
    lastText = null;
    if (s.running || s.transferring) {
      await session.waitFrames(6);
      idle = 0;
      continue;
    }
    if (++idle >= 3) break;
    await session.waitFrames(6);
  }
  return transcript;
}

async function readState(session, spec) {
  const expr = `(() => {
    const out = {};
    const spec = ${JSON.stringify(spec)};
    if (spec.switch) { out.switch = {}; for (const k of Object.keys(spec.switch)) out.switch[k] = $gameSwitches.value(Number(k)); }
    if (spec.variable) { out.variable = {}; for (const k of Object.keys(spec.variable)) out.variable[k] = $gameVariables.value(Number(k)); }
    if (spec.item) { out.item = {}; for (const k of Object.keys(spec.item)) out.item[k] = $gameParty.numItems($dataItems[Number(k)]); }
    if (spec.weapon) { out.weapon = {}; for (const k of Object.keys(spec.weapon)) out.weapon[k] = $gameParty.numItems($dataWeapons[Number(k)]); }
    if (spec.armor) { out.armor = {}; for (const k of Object.keys(spec.armor)) out.armor[k] = $gameParty.numItems($dataArmors[Number(k)]); }
    if (spec.selfSwitch) out.selfSwitch = spec.selfSwitch.map(([m, e, c]) => $gameSelfSwitches.value([m, e, c]));
    if ("gold" in spec) out.gold = $gameParty.gold();
    if ("map" in spec) out.map = $gameMap.mapId();
    if ("scene" in spec) out.scene = SceneManager._scene.constructor.name;
    if ("position" in spec) out.position = [$gamePlayer.x, $gamePlayer.y];
    if ("party" in spec) out.party = $gameParty.members().map(a => a.actorId());
    if ("eventPage" in spec) out.eventPage = spec.eventPage.map(([id]) => { const e = $gameMap.event(id); return e ? e.findProperPageIndex() + 1 : null; });
    if ("eval" in spec) { try { out.eval = !!eval(spec.eval); } catch (e) { out.eval = "threw: " + e.message; } }
    return JSON.stringify(out);
  })()`;
  return JSON.parse(await session.eval(expr, { awaitPromise: false }));
}

function compare(spec, actual, transcriptText) {
  const fails = [];
  for (const key of ["switch", "variable", "item", "weapon", "armor"]) {
    for (const [id, want] of Object.entries(spec[key] || {})) {
      if (actual[key][id] !== want) fails.push(`${key} ${id}: expected ${JSON.stringify(want)}, got ${JSON.stringify(actual[key][id])}`);
    }
  }
  (spec.selfSwitch || []).forEach(([m, e, c, want = true], i) => {
    if (actual.selfSwitch[i] !== want) fails.push(`self switch ${c} of map ${m} event ${e}: expected ${want}, got ${actual.selfSwitch[i]}`);
  });
  for (const key of ["gold", "map", "scene"]) if (key in spec && actual[key] !== spec[key]) fails.push(`${key}: expected ${JSON.stringify(spec[key])}, got ${JSON.stringify(actual[key])}`);
  if ("party" in spec && JSON.stringify(actual.party) !== JSON.stringify(spec.party)) fails.push(`party: expected ${JSON.stringify(spec.party)}, got ${JSON.stringify(actual.party)}`);
  // within three quarters of a tile: pixel-movement plugins stop where the collider touches
  if ("position" in spec && (Math.abs(actual.position[0] - spec.position[0]) > 0.75 || Math.abs(actual.position[1] - spec.position[1]) > 0.75)) fails.push(`position: expected (${spec.position.join(",")}), got (${actual.position.join(",")})`);
  (spec.eventPage || []).forEach(([id, want], i) => {
    if (actual.eventPage[i] !== want) fails.push(`event ${id} active page: expected ${want}, got ${actual.eventPage[i]}`);
  });
  if ("eval" in spec && actual.eval !== true) fails.push(`eval ${JSON.stringify(spec.eval)}: ${actual.eval === false ? "was false" : actual.eval}`);
  for (const want of [].concat(spec.text ?? [])) if (!transcriptText.toLowerCase().includes(String(want).toLowerCase())) fails.push(`text ${JSON.stringify(want)} was never shown`);
  for (const not of [].concat(spec.noText ?? [])) if (transcriptText.toLowerCase().includes(String(not).toLowerCase())) fails.push(`text ${JSON.stringify(not)} was shown but should not have been`);
  return fails;
}

/**
 * Run a list of steps against a booted session (a new game is already started).
 * Steps (one key each, plus optional "note"):
 *   { "transfer": [mapId, x, y] }
 *   { "set": { "switch": {"3": true}, "variable": {"7": 2}, "item": {"5": 1}, "gold": 100,
 *              "selfSwitch": [[mapId, eventId, "A", true]], "party": [1, 2] } }
 *   { "interact": eventId, "choices": [0, 1] }                 walk to the event, face it, press OK, play it out
 *   { "talk": eventId, "choices": [0, 1], "inputs": [5] }     start the event directly (logic only) and play it out
 *   { "commonEvent": id, "choices": [...] }
 *   { "walk": [x, y] }                                         walk there with the engine's pathfinding
 *   { "press": "ok" | "cancel" | "up" | ... }
 *   { "wait": frames }
 *   { "advance": true, "choices": [...] }                      play out whatever is running
 *   { "expect": { "switch": {...}, "variable": {...}, "item": {...}, "gold": n, "map": id, "scene": "Scene_Map",
 *                 "position": [x, y], "party": [...], "selfSwitch": [[m, e, "A", true]], "eventPage": [[eventId, page]],
 *                 "text": "substring" | [...], "noText": "...", "eval": "js expression" } }
 *   { "screenshot": "file.png" }
 *   { "eval": "js" }
 */
export async function runScript(session, steps, { baseDir = "." } = {}) {
  const results = [];
  let failed = 0;
  let spoken = ""; // everything shown since the last expect on text
  for (let n = 0; n < steps.length; n++) {
    const step = steps[n];
    const kind = Object.keys(step).find(k => !["note", "choices", "inputs", "canEscape", "maxTurns", "timeout"].includes(k) && !(k === "expect" && "battle" in step));
    if (!kind) throw new RmmzError(`Step ${n + 1} has no action: ${JSON.stringify(step)}`);
    const entry = { step: n + 1, kind, ...(step.note ? { note: step.note } : {}) };
    session.context = `step ${n + 1} (${kind})`;
    try {
      if (kind === "transfer") {
        const [m, x = 0, y = 0] = step.transfer;
        // Drop whatever the previous map left running, then let the destination's own
        // autorun events play: that is what a player arriving here would see.
        await session.eval(`try { $gameMap._interpreter.clear(); const w = SceneManager._scene._messageWindow; if (w && w.terminateMessage) w.terminateMessage(); $gameMessage.clear(); } catch (e) {} true`, { awaitPromise: false });
        const s = await session.transfer(m, x, y);
        await session.eval(`try { $gameScreen.clearFade(); } catch (e) {} true`, { awaitPromise: false });
        // An autorun of the map we left can restart in the frames before the transfer
        // takes effect; it does not belong to the destination.
        await session.eval(`try { if ($gameMap._interpreter._mapId !== $gameMap.mapId()) { $gameMap._interpreter.clear(); const w = SceneManager._scene._messageWindow; if (w && w.terminateMessage) w.terminateMessage(); $gameMessage.clear(); } } catch (e) {} true`, { awaitPromise: false });
        await session.waitFrames(20);
        entry.mapId = s?.mapId;
        const arrival = await playOut(session, { choices: [...(step.choices || [])], inputs: [...(step.inputs || [])] });
        if (arrival.length) {
          entry.transcript = arrival;
          spoken += " " + arrival.map(t => t.text || t.label || "").join(" ");
        }
      } else if (kind === "set") {
        const v = step.set;
        await session.eval(`(() => {
          const v = ${JSON.stringify(v)};
          for (const [k, x] of Object.entries(v.switch || {})) $gameSwitches.setValue(Number(k), !!x);
          for (const [k, x] of Object.entries(v.variable || {})) $gameVariables.setValue(Number(k), x);
          for (const [m, e, c, on = true] of v.selfSwitch || []) $gameSelfSwitches.setValue([m, e, c], !!on);
          const have = (data, k, n) => { const it = data[Number(k)]; if (it) $gameParty.gainItem(it, n - $gameParty.numItems(it)); };
          for (const [k, n] of Object.entries(v.item || {})) have($dataItems, k, n);
          for (const [k, n] of Object.entries(v.weapon || {})) have($dataWeapons, k, n);
          for (const [k, n] of Object.entries(v.armor || {})) have($dataArmors, k, n);
          if ("gold" in v) $gameParty.gainGold(v.gold - $gameParty.gold());
          if (v.party) { for (const a of $gameParty.members().map(m => m.actorId())) $gameParty.removeActor(a); for (const a of v.party) $gameParty.addActor(a); }
          $gameMap.requestRefresh();
        })()`, { awaitPromise: false });
        await session.waitFrames(4);
      } else if (kind === "talk" || kind === "commonEvent") {
        if (kind === "talk") {
          const ok = await session.eval(`(() => { const e = $gameMap.event(${Number(step.talk)}); if (!e) return "missing"; if (e._erased) return "erased"; if (e.findProperPageIndex() < 0) return "nopage"; e.refresh(); e.start(); return "ok"; })()`, { awaitPromise: false });
          if (ok !== "ok") throw new RmmzError(ok === "missing" ? `There is no event #${step.talk} on this map.` : ok === "erased" ? `Event #${step.talk} has been erased.` : `Event #${step.talk} has no active page (its conditions are not met), so there is nothing to talk to.`);
          entry.page = await session.eval(`$gameMap.event(${Number(step.talk)}).findProperPageIndex() + 1`, { awaitPromise: false });
        } else {
          await session.eval(`$gameTemp.reserveCommonEvent(${Number(step.commonEvent)}); true`, { awaitPromise: false });
        }
        await session.waitFrames(6);
        entry.transcript = await playOut(session, { choices: [...(step.choices || [])], inputs: [...(step.inputs || [])] });
        spoken += " " + entry.transcript.map(t => t.text || t.label || "").join(" ");
      } else if (kind === "advance") {
        entry.transcript = await playOut(session, { choices: [...(step.choices || [])], inputs: [...(step.inputs || [])] });
        spoken += " " + entry.transcript.map(t => t.text || t.label || "").join(" ");
      } else if (kind === "walk") {
        const [x, y] = step.walk;
        await session.eval(NAV, { awaitPromise: false });
        const mapBefore = await session.eval("$gameMap.mapId()", { awaitPromise: false });
        const route = JSON.parse(await session.eval(`JSON.stringify(__rmmzNav.pathTo([[${Number(x)}, ${Number(y)}]]))`, { awaitPromise: false }));
        if (!route) throw new RmmzError(`There is no walkable route from the player's position to (${x},${y}).`);
        entry.result = await session.eval(`__rmmzNav.follow(${JSON.stringify(route.dirs)}, ${route.step})`);
        entry.position = await session.eval("[$gamePlayer.x, $gamePlayer.y]", { awaitPromise: false });
        if (entry.result === "blocked" || entry.result === "timeout") throw new RmmzError(`Could not walk to (${x},${y}): ${entry.result} at (${entry.position.join(",")}).`);
        // "arrived" has to mean the tile that was asked for, not the end of the key presses
        const at = JSON.parse(await session.eval("JSON.stringify(__rmmzNav.tileOf(__rmmzNav.here()))", { awaitPromise: false }).catch(() => JSON.stringify(entry.position.map(Math.round))));
        const mapNow = await session.eval("$gameMap.mapId()", { awaitPromise: false });
        if (entry.result === "arrived" && mapNow === mapBefore && (at[0] !== Number(x) || at[1] !== Number(y))) {
          throw new RmmzError(`Walked the route to (${x},${y}) but the player stopped at (${at.join(",")}): something on the way pushed or held them (an event, a collider, a touch trigger).`);
        }
        if (mapNow !== mapBefore) entry.result = `left the map on the way: now on map ${mapNow} at (${at.join(",")})`;
        if (entry.result === "interrupted") {
          entry.transcript = await playOut(session, { choices: [...(step.choices || [])], inputs: [...(step.inputs || [])] });
          spoken += " " + entry.transcript.map(t => t.text || t.label || "").join(" ");
        }
      } else if (kind === "interact") {
        // The honest test: get there on foot, face the event, press OK.
        await session.eval(NAV, { awaitPromise: false });
        let id = Number(step.interact);
        if (!Number.isInteger(id)) {
          // events may be named instead of numbered (ids are assigned when they are created)
          const found = JSON.parse(await session.eval(`JSON.stringify($gameMap.events().filter(e => e.event().name === ${JSON.stringify(String(step.interact))}).map(e => e.eventId()))`, { awaitPromise: false }));
          if (found.length !== 1) throw new RmmzError(found.length ? `${found.length} events on this map are named "${step.interact}"; use the id.` : `There is no event named "${step.interact}" on this map.`);
          id = found[0];
        }
        const goals = JSON.parse(await session.eval(`JSON.stringify(__rmmzNav.interactGoals(${id}))`, { awaitPromise: false }));
        if (!goals) throw new RmmzError(`There is no event #${id} on this map.`);
        const state = await session.eval(`(() => { const e = $gameMap.event(${id}); return e._erased ? "erased" : e.findProperPageIndex() < 0 ? "nopage" : "ok"; })()`, { awaitPromise: false });
        if (state !== "ok") throw new RmmzError(state === "erased" ? `Event #${id} has been erased.` : `Event #${id} has no active page (its conditions are not met), so there is nothing to interact with.`);
        entry.page = await session.eval(`$gameMap.event(${id}).findProperPageIndex() + 1`, { awaitPromise: false });
        const started = `($gameMap.isEventRunning() && $gameMap._interpreter.eventId() === ${id})`;
        let remaining = goals.slice();
        const tried = [];
        let triggered = false;
        while (remaining.length && !triggered) {
          const route = JSON.parse(await session.eval(`JSON.stringify(__rmmzNav.pathTo(${JSON.stringify(remaining.map(g => g.tile))}))`, { awaitPromise: false }));
          if (!route) break;
          if (route.moved) session._problem(session.warnings, "interact", `Before step ${n + 1} the player was stuck at (${route.moved.from.map(n => Math.round(n * 100) / 100).join(",")}), overlapping something, with no free step in any direction; the test moved them to (${route.moved.to.join(",")}) to go on. If a player can get into that spot, they get stuck there too: check the colliders around it.`);
          const goal = remaining.find(g => g.tile[0] === route.end[0] && g.tile[1] === route.end[1]);
          remaining = remaining.filter(g => g !== goal);
          const walked = await session.eval(`__rmmzNav.follow(${JSON.stringify(route.dirs)}, ${route.step})`);
          if (await session.eval(started, { awaitPromise: false })) {
            triggered = true; // a touch-triggered event fired on the way
            entry.via = `walking onto (${goal.tile.join(",")})`;
            break;
          }
          if (walked !== "arrived") {
            tried.push(`(${goal.tile.join(",")}): ${walked}`);
            if (walked === "interrupted") break;
            continue;
          }
          if (goal.dir) await session.eval(`__rmmzNav.approach(${goal.dir})`);
          if (!(await session.eval(started, { awaitPromise: false }))) {
            await session.press("ok");
            await session.waitFrames(8);
          }
          if (await session.eval(started, { awaitPromise: false })) {
            triggered = true;
            entry.via = goal.dir ? `standing at (${goal.tile.join(",")}) facing ${{ 2: "down", 4: "left", 6: "right", 8: "up" }[goal.dir]}` : `standing on (${goal.tile.join(",")})`;
          } else tried.push(`(${goal.tile.join(",")})${goal.dir ? " facing " + { 2: "down", 4: "left", 6: "right", 8: "up" }[goal.dir] : ""}: pressed OK, nothing happened`);
        }
        if (!triggered) {
          const pixel = await session.eval("__rmmzNav.pixel()", { awaitPromise: false });
          throw new RmmzError(
            `A player cannot trigger event #${id}: ${tried.length ? "tried " + tried.join("; ") : "no tile next to it (or on it) can be reached on foot"}.` +
            " Usual causes: the event's page changed while walking there (a clock or parallel event flipped a switch; check its conditions now), another event on the tile the player stands on or faces took the key press, or the event is erased or has no commands." +
            (pixel ? " With this project's pixel-movement plugin, an event on a blocked tile also needs a larger interaction collider (see how the project's other events do it in their notes: rmmz notes)." : "")
          );
        }
        entry.transcript = await playOut(session, { choices: [...(step.choices || [])], inputs: [...(step.inputs || [])] });
        spoken += " " + entry.transcript.map(t => t.text || t.label || "").join(" ");
      } else if (kind === "saveLoad") {
        // Save and load through the game's own code (to memory, see playtest.mjs): the
        // real test of whether plugin data survives serialisation.
        const slot = Number.isInteger(step.saveLoad) ? step.saveLoad : 1;
        const r = await session.eval(`(async () => {
          try {
            $gameSystem.setSavefileId(${slot});
            $gameSystem.onBeforeSave();
            await DataManager.saveGame(${slot});
            await DataManager.loadGame(${slot});
            $gameSystem.onAfterLoad();
            SceneManager.goto(Scene_Map);
            return "ok";
          } catch (e) { return "failed: " + (e && e.message ? e.message : e); }
        })()`);
        if (r !== "ok") throw new RmmzError(`Save/load ${r}`);
        await session.waitFor(st => st.scene === "Scene_Map" && st.active && !st.transferring, "the map after loading", 20000);
        await session.waitFrames(20);
        entry.result = "saved and loaded (in memory)";
      } else if (kind === "battle") {
        // Fight a troop with every actor on auto-battle and report how it went.
        const troopId = Number(step.battle);
        const ok = await session.eval(`(() => {
          if (!$dataTroops[${troopId}]) return "missing";
          if (!window.__rmmzAuto) { window.__rmmzAuto = Game_Actor.prototype.isAutoBattle; }
          Game_Actor.prototype.isAutoBattle = function() { return true; };
          window.__rmmzBattle = { result: null, turns: 0 };
          BattleManager.setup(${troopId}, ${step.canEscape ? "true" : "false"}, true);
          BattleManager.setEventCallback(n => { window.__rmmzBattle.result = n; });
          $gamePlayer.makeEncounterCount();
          SceneManager.push(Scene_Battle);
          return "ok";
        })()`, { awaitPromise: false });
        if (ok !== "ok") throw new RmmzError(`Troop #${troopId} does not exist.`);
        const limit = Date.now() + (step.timeout ?? 180) * 1000;
        let state = null;
        while (Date.now() < limit) {
          state = JSON.parse(await session.eval(`JSON.stringify({ scene: SceneManager._scene.constructor.name, result: window.__rmmzBattle.result, turns: $gameTroop.turnCount(), busy: $gameMessage.isBusy(), inBattle: $gameParty.inBattle() })`, { awaitPromise: false }));
          if (session.errors.some(e => e.type === "error-screen" || e.type === "exception")) break;
          if (state.scene === "Scene_Gameover") break;
          if (state.result !== null && state.scene === "Scene_Map") break;
          if (state.busy || state.scene === "Scene_Battle") await session.press("ok");
          await session.waitFrames(10);
          if (step.maxTurns && state.turns > step.maxTurns) break;
        }
        await session.eval("if (window.__rmmzAuto) { Game_Actor.prototype.isAutoBattle = window.__rmmzAuto; window.__rmmzAuto = null; } true", { awaitPromise: false });
        const party = JSON.parse(await session.eval(`JSON.stringify($gameParty.members().map(a => ({ name: a.name(), hp: a.hp, mhp: a.mhp, level: a.level })))`, { awaitPromise: false }));
        entry.result = { outcome: state && state.scene === "Scene_Gameover" ? "game over" : ["win", "escape", "lose"][state ? state.result : -1] ?? "did not finish", turns: state ? state.turns : 0, party };
        if (entry.result.outcome === "did not finish") throw new RmmzError(`The battle against troop #${troopId} did not finish (${state ? state.turns : 0} turns, scene ${state ? state.scene : "?"}).`);
        if (step.expect && step.expect !== entry.result.outcome) {
          entry.failed = [`battle outcome: expected ${step.expect}, got ${entry.result.outcome}`];
          failed++;
        }
      } else if (kind === "scene") {
        entry.result = await openScene(session, step.scene, step);
      } else if (kind === "show") {
        await showMessage(session, step.show);
      } else if (kind === "press") {
        await session.press(step.press);
      } else if (kind === "wait") {
        await session.waitFrames(step.wait);
      } else if (kind === "screenshot") {
        entry.file = await session.screenshot(path.resolve(baseDir, step.screenshot));
      } else if (kind === "wholeMap") {
        const shot = await screenshotWholeMap(session, path.resolve(baseDir, step.wholeMap));
        entry.file = shot.file;
        entry.result = `${shot.width}x${shot.height}px`;
      } else if (kind === "ui") {
        const shots = await uiGallery(session, path.resolve(baseDir, step.ui), { troop: step.troop, scenes: step.scenes });
        entry.result = `${shots.filter(s => !s.skipped).length} picture(s)${shots.some(s => s.skipped) ? ", skipped: " + shots.filter(s => s.skipped).map(s => s.name).join(", ") : ""}`;
      } else if (kind === "eval") {
        entry.result = await session.eval(step.eval);
      } else if (kind === "expect") {
        const actual = await readState(session, step.expect);
        const fails = compare(step.expect, actual, spoken);
        entry.actual = actual;
        if (fails.length) {
          entry.failed = fails;
          failed += fails.length;
        }
        if ("text" in step.expect || "noText" in step.expect) spoken = "";
      } else {
        throw new RmmzError(`Unknown step ${JSON.stringify(step)}. Use transfer, set, interact, talk, commonEvent, walk, battle, saveLoad, scene, show, press, wait, advance, expect, screenshot, wholeMap, ui or eval.`);
      }
      entry.ok = !entry.failed;
    } catch (e) {
      entry.ok = false;
      entry.error = e.message;
      failed++;
      results.push(entry);
      break; // later steps would run from an unknown state
    }
    results.push(entry);
    if (session.errors.some(e => e.type === "error-screen" || e.type === "exception")) break;
  }
  session.context = null;
  return { steps: results, failed, completed: results.length === steps.length };
}

// ---- interface: opening scenes and taking their pictures ---------------------------

const SCENES = {
  map: null, menu: "Scene_Menu", item: "Scene_Item", skill: "Scene_Skill", equip: "Scene_Equip", status: "Scene_Status",
  options: "Scene_Options", save: "Scene_Save", load: "Scene_Load", gameEnd: "Scene_GameEnd", shop: "Scene_Shop",
  name: "Scene_Name", title: "Scene_Title", gameover: "Scene_Gameover", battle: "Scene_Battle",
};

/**
 * Open a scene the way the game would and wait until it is drawn. name: a key of
 * SCENES or any Scene_* class name (a plugin's own scene). "map" closes everything
 * back to the map. opts: { troop, goods, actor }.
 */
export async function openScene(session, name, opts = {}) {
  const cls = name in SCENES ? SCENES[name] : name;
  if (cls && !/^[A-Za-z_$][\w$]*$/.test(cls)) throw new RmmzError(`scene: ${JSON.stringify(name)} is not a scene name.`);
  const r = await session.eval(`(() => {
    const cls = ${JSON.stringify(cls)};
    const o = ${JSON.stringify({ troop: opts.troop || 1, goods: opts.goods || null, actor: opts.actor || 0 })};
    if (!cls) {
      // leaving a battle pops the scene stack: emptying it first would end the game
      if (SceneManager._scene instanceof Scene_Battle) BattleManager.abort();
      else if (!(SceneManager._scene instanceof Scene_Map)) { SceneManager.goto(Scene_Map); SceneManager._stack.length = 0; }
      return "Scene_Map";
    }
    const ctor = window[cls] || (0, eval)("typeof " + cls + " !== 'undefined' ? " + cls + " : null");
    if (typeof ctor !== "function") return "missing";
    const actor = (o.actor && $gameActors.actor(o.actor)) || $gameParty.members()[0];
    if (actor && ["Scene_Skill", "Scene_Equip", "Scene_Status", "Scene_Name"].includes(cls)) $gameParty.setMenuActor(actor);
    if (cls === "Scene_Battle") {
      if (!$dataTroops[o.troop]) return "no troop";
      BattleManager.setup(o.troop, true, true);
      BattleManager.setEventCallback(() => {});
      SceneManager.push(Scene_Battle);
    } else if (cls === "Scene_Shop") {
      const goods = o.goods || $dataItems.filter(i => i && i.name).slice(0, 5).map(i => [0, i.id, 0, 0])
        .concat($dataWeapons.filter(i => i && i.name).slice(0, 2).map(i => [1, i.id, 0, 0]));
      SceneManager.push(Scene_Shop);
      SceneManager.prepareNextScene(goods, false);
    } else if (cls === "Scene_Name") {
      SceneManager.push(Scene_Name);
      SceneManager.prepareNextScene(actor.actorId(), 8);
    } else if (cls === "Scene_Title" || cls === "Scene_Gameover") {
      SceneManager.goto(ctor);
    } else SceneManager.push(ctor);
    return cls;
  })()`, { awaitPromise: false });
  if (r === "missing") throw new RmmzError(`scene: there is no ${cls} in this game. Built in: ${Object.keys(SCENES).join(", ")}; or the class name of a plugin's scene.`);
  if (r === "no troop") throw new RmmzError(`scene: troop #${opts.troop || 1} does not exist.`);
  await session.waitFor(st => st.scene === r && st.active, `the ${r} scene`, 20000);
  // fades, window open animations and, in battle, the start messages
  if (r === "Scene_Battle") {
    const limit = Date.now() + 15000;
    while (Date.now() < limit) {
      const s = await session.eval(`(() => { const s = SceneManager._scene; return s._partyCommandWindow && s._partyCommandWindow.active ? "ready" : ($gameMessage.isBusy() ? "busy" : "wait"); })()`, { awaitPromise: false });
      if (s === "ready") break;
      if (s === "busy") await session.press("ok");
      await session.waitFrames(10);
    }
  }
  await session.waitFrames(r === "Scene_Title" ? 90 : 45);
  return r;
}

/** Put a message (and optionally choices) on screen and leave it there, for a picture. */
export async function showMessage(session, spec) {
  const m = typeof spec === "string" ? { text: spec } : spec || {};
  await session.eval(`(() => {
    const m = ${JSON.stringify({ text: m.text || "", name: m.name || "", face: m.face || null, choices: m.choices || null, position: m.position ?? 2, background: m.background ?? 0 })};
    $gameMessage.clear();
    if (m.face) $gameMessage.setFaceImage(m.face[0], m.face[1] || 0);
    $gameMessage.setSpeakerName(m.name);
    $gameMessage.setBackground(m.background);
    $gameMessage.setPositionType(m.position);
    $gameMessage.add(m.text);
    if (m.choices) { $gameMessage.setChoices(m.choices, 0, -1); $gameMessage.setChoiceCallback(() => {}); }
    return true;
  })()`, { awaitPromise: false });
  const limit = Date.now() + 8000;
  while (Date.now() < limit) {
    const done = await session.eval(`(() => { const w = SceneManager._scene._messageWindow; if (!w) return true; if (w._textState) { w._showFast = true; return false; } return w.isOpen(); })()`, { awaitPromise: false });
    if (done) break;
    await session.waitFrames(5);
  }
  await session.waitFrames(20);
}

/**
 * Pictures of every standard screen of the game, to judge the interface as a whole.
 * Returns [{ name, file, scene } | { name, skipped }].
 */
export async function uiGallery(session, dir, opts = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const shots = [];
  const errorsBefore = () => session.errors.length;
  const take = async (name, fn) => {
    const before = errorsBefore();
    try {
      const scene = await fn();
      const file = await session.screenshot(path.join(dir, name + ".png"));
      shots.push({ name, file, scene: scene || "Scene_Map", ...(session.errors.length > before ? { errors: session.errors.length - before } : {}) });
    } catch (e) {
      shots.push({ name, skipped: String(e.message || e).split("\n")[0] });
    }
  };
  const back = () => openScene(session, "map").catch(() => {});
  const sample = opts.text || "The quick brown fox jumps over the lazy dog.\nSecond line, with \\C[2]colour\\C[0] and \\I[84] an icon.\nThird line: 0123456789 ÁÉÍÓÚ ãõç.\nFourth line, the last that fits.";
  // a neutral name: the leader's own name would bring up a portrait plugin's picture over the windows
  const speaker = opts.speaker || "Speaker";

  await take("01-map", async () => { await session.waitFrames(30); });
  await take("02-message", async () => { await showMessage(session, { text: sample, name: speaker }); });
  await session.press("ok");
  await session.waitFrames(40);
  await take("03-choices", async () => { await showMessage(session, { text: "A question with three answers?", name: speaker, choices: ["The first answer", "A second, longer answer", "No"] }); await session.waitFrames(20); });
  await session.press("ok");
  await session.waitFrames(30);
  await session.eval("$gameMessage.clear(); true", { awaitPromise: false });
  for (const [file, scene] of [["04-menu", "menu"], ["05-items", "item"], ["06-skills", "skill"], ["07-equip", "equip"], ["08-status", "status"], ["09-options", "options"], ["10-save", "save"], ["11-shop", "shop"]]) {
    await take(file, () => openScene(session, scene));
    await back();
    await session.waitFor(st => st.scene === "Scene_Map" && st.active, "the map", 15000).catch(() => {});
    await session.waitFrames(15);
  }
  for (const extra of opts.scenes || []) {
    await take("x-" + extra, () => openScene(session, extra));
    await back();
    await session.waitFor(st => st.scene === "Scene_Map" && st.active, "the map", 15000).catch(() => {});
  }
  await take("12-battle", () => openScene(session, "battle", { troop: opts.troop || 1 }));
  await back();
  await session.waitFor(st => st.scene === "Scene_Map" && st.active, "the map", 20000).catch(() => {});
  await take("13-gameover", () => openScene(session, "gameover"));
  await take("14-title", () => openScene(session, "title"));
  return shots;
}

// ---- whole-map screenshot ---------------------------------------------------------

/**
 * In-game picture of the entire current map: hides the player and the map name,
 * scrolls screen by screen and stitches the captures.
 */
export async function screenshotWholeMap(session, file) {
  // let the map's own setup (autorun tint, fades, weather ramp) finish, or the first
  // screens are captured in a different light from the rest
  for (let i = 0; i < 40; i++) {
    const busy = await session.eval("!!($gameScreen._toneDuration > 0 || $gameScreen._brightness < 255 || $gameScreen._weatherDuration > 0 || $gameMap.isEventRunning())", { awaitPromise: false }).catch(() => false);
    if (!busy) break;
    await session.waitFrames(10);
  }
  await session.waitFrames(6);
  const { Image, decodePng, writePng } = await import("./png.mjs");
  const info = JSON.parse(await session.eval(`(() => {
    const s = SceneManager._scene;
    try { if (s._mapNameWindow) { s._mapNameWindow.hide(); s._mapNameWindow.close(); } } catch (e) {}
    // the scene re-shows its touch menu button every frame: stop that for this session
    try { s.updateMenuButton = function() { if (this._menuButton) this._menuButton.visible = false; }; s.updateMenuButton(); } catch (e) {}
    // windows (a HUD) and a screen-edge vignette belong to the screen, not to the map
    try { if (s._windowLayer) { window.__rmmzWinVisible = s._windowLayer.visible; s._windowLayer.visible = false; } } catch (e) {}
    try { if (s._spriteset && s._spriteset._rmmzVignette) s._spriteset._rmmzVignette.visible = false; } catch (e) {}
    // a clock or a parallel event may keep changing the screen tone: every screen is taken in the tone of the first
    window.__rmmzTone = $gameScreen.tone().clone();
    window.__rmmzStill = true;
    if (!window.__rmmzStartTint) { window.__rmmzStartTint = Game_Screen.prototype.startTint; Game_Screen.prototype.startTint = function() {}; }
    window.__rmmzFrame = Graphics.frameCount; // effects that pulse with the frame count look the same on every screen
    $gamePlayer.setTransparent(true);
    try { $gamePlayer.followers().hide ? $gamePlayer.hideFollowers() : 0; } catch (e) {}
    return JSON.stringify({ w: $dataMap.width, h: $dataMap.height, tw: $gameMap.tileWidth(), th: $gameMap.tileHeight(), sw: Graphics.width, sh: Graphics.height });
  })()`, { awaitPromise: false }));
  const out = new Image(info.w * info.tw, info.h * info.th);
  const stepX = Math.max(1, Math.floor(info.sw / info.tw));
  const stepY = Math.max(1, Math.floor(info.sh / info.th));
  const xs = [];
  const ys = [];
  for (let x = 0; x < info.w; x += stepX) xs.push(x);
  for (let y = 0; y < info.h; y += stepY) ys.push(y);
  for (const ty of ys) {
    for (const tx of xs) {
      const at = JSON.parse(await session.eval(`(() => { $gameMap.setDisplayPos(${tx}, ${ty}); return JSON.stringify([$gameMap.displayX(), $gameMap.displayY()]); })()`, { awaitPromise: false }));
      await session.waitFrames(4);
      // a camera plugin may move the view back; pin it again right before the capture
      await session.eval(`$gameMap.setDisplayPos(${at[0]}, ${at[1]}); $gameScreen._tone = window.__rmmzTone.clone(); $gameScreen._toneDuration = 0; Graphics.frameCount = window.__rmmzFrame; true`, { awaitPromise: false });
      await session.waitFrames(2);
      const shot = await session.cdp.send("Page.captureScreenshot", { format: "png" });
      const img = decodePng(Buffer.from(shot.data, "base64"), "screenshot");
      const now = JSON.parse(await session.eval("JSON.stringify([$gameMap.displayX(), $gameMap.displayY()])", { awaitPromise: false }));
      // maps smaller than the screen are drawn from the top-left; the capture may also be scaled
      const scale = img.width / info.sw;
      const src = scale === 1 ? img : img.scaled(1 / scale);
      out.blit(src, 0, 0, Math.min(info.sw, out.width - Math.round(now[0] * info.tw)), Math.min(info.sh, out.height - Math.round(now[1] * info.th)), Math.round(now[0] * info.tw), Math.round(now[1] * info.th));
    }
  }
  writePng(file, out);
  await session.eval("window.__rmmzStill = false; if (window.__rmmzStartTint) { Game_Screen.prototype.startTint = window.__rmmzStartTint; window.__rmmzStartTint = null; } $gamePlayer.setTransparent(false); $gamePlayer.center($gamePlayer.x, $gamePlayer.y); try { const s = SceneManager._scene; if (s._windowLayer) s._windowLayer.visible = window.__rmmzWinVisible !== false; if (s._spriteset && s._spriteset._rmmzVignette) s._spriteset._rmmzVignette.visible = true; } catch (e) {} true", { awaitPromise: false });
  await session.waitFrames(4);
  return { file, width: out.width, height: out.height, screens: xs.length * ys.length };
}

// ---- text measurement ----------------------------------------------------------

/**
 * Measure message lines with the game's own message window (font, size, face
 * offset, any message plugin). entries: [{ id, text, face: bool }].
 * Returns the lines wider than the window's text area.
 */
export async function measureText(session, entries) {
  const out = [];
  const size = 150;
  for (let i = 0; i < entries.length; i += size) {
    const batch = entries.slice(i, i + size);
    const json = await session.eval(`(() => {
      const w = SceneManager._scene._messageWindow;
      const items = ${JSON.stringify(batch)};
      const inner = w.innerWidth;
      const faceIndent = ImageManager.faceWidth + 20;
      const res = [];
      for (const it of items) {
        const max = inner - (it.face ? faceIndent : 4);
        it.text.split("\\n").forEach((line, n) => {
          let width = 0;
          try { w.resetFontSettings(); width = w.textSizeEx(line).width; } catch (e) { width = -1; }
          if (width > max) res.push({ id: it.id, line: n + 1, text: line, width: Math.round(width), max: Math.round(max) });
        });
      }
      return JSON.stringify({ inner, res });
    })()`, { awaitPromise: false });
    const r = JSON.parse(json);
    out.push(...r.res);
    measureText.lastInnerWidth = r.inner;
  }
  return out;
}
