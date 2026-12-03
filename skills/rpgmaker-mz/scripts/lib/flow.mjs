/**
 * Event command lists as a flow diagram: what is said, where it branches (choices,
 * conditions, battle results), what each branch changes and where it ends.
 * Output: a self-contained HTML page (inline SVG), Mermaid text, or an outline.
 */
import { describeCommand } from "./commands.mjs";
import { describePageConditions } from "./decompile.mjs";

const TRIGGERS = ["Action Button", "Player Touch", "Event Touch", "Autorun", "Parallel"];
const CE_TRIGGERS = ["called", "Autorun", "Parallel"];
const ENDS = new Set([115, 353, 354]);

/** Command list -> nested nodes. */
export function parseFlow(list, project) {
  const name = project ? (kind, id) => project.label(kind, id) : undefined;
  let i = 0;
  const block = indent => {
    const seq = [];
    const act = line => {
      const last = seq[seq.length - 1];
      if (last && last.type === "act") last.lines.push(line);
      else seq.push({ type: "act", lines: [line] });
    };
    while (i < list.length) {
      const cmd = list[i];
      if (cmd.indent < indent) break;
      if (cmd.indent > indent) { i++; continue; } // stray deeper command: skip defensively
      const c = cmd.code;
      if (c === 0) { i++; continue; }
      if ([402, 403, 404, 411, 412, 413, 601, 602, 603, 604].includes(c)) break;
      if (c === 101) {
        const speaker = cmd.parameters[4] || "";
        const lines = [];
        i++;
        while (i < list.length && list[i].code === 401) lines.push(String(list[i++].parameters[0]));
        const last = seq[seq.length - 1];
        if (last && last.type === "say" && last.speaker === speaker && last.lines.length < 10) last.lines.push("", ...lines);
        else seq.push({ type: "say", speaker, lines });
        continue;
      }
      if (c === 105) {
        const lines = [];
        i++;
        while (i < list.length && list[i].code === 405) lines.push(String(list[i++].parameters[0]));
        seq.push({ type: "say", speaker: "(scrolling text)", lines });
        continue;
      }
      if (c === 108) {
        const lines = [String(cmd.parameters[0])];
        i++;
        while (i < list.length && list[i].code === 408) lines.push(String(list[i++].parameters[0]));
        seq.push({ type: "note", lines });
        continue;
      }
      if (c === 102) {
        i++;
        const options = [];
        while (i < list.length && list[i].indent === indent && (list[i].code === 402 || list[i].code === 403)) {
          const label = list[i].code === 403 ? "(cancel)" : String(list[i].parameters[1]);
          i++;
          options.push({ label, body: block(indent + 1) });
        }
        if (i < list.length && list[i].code === 404 && list[i].indent === indent) i++;
        seq.push({ type: "branch", kind: "choice", title: "Choice", options });
        continue;
      }
      if (c === 111) {
        const title = describeCommand(cmd, name).replace(/^If:?\s*/i, "");
        i++;
        const options = [{ label: "yes", body: block(indent + 1) }];
        if (i < list.length && list[i].code === 411 && list[i].indent === indent) {
          i++;
          options.push({ label: "no", body: block(indent + 1) });
        } else options.push({ label: "no", body: [] });
        if (i < list.length && list[i].code === 412 && list[i].indent === indent) i++;
        seq.push({ type: "branch", kind: "if", title, options });
        continue;
      }
      if (c === 112) {
        i++;
        const body = block(indent + 1);
        if (i < list.length && list[i].code === 413 && list[i].indent === indent) i++;
        seq.push({ type: "loop", body });
        continue;
      }
      if (c === 301) {
        const title = describeCommand(cmd, name);
        i++;
        const options = [];
        while (i < list.length && list[i].indent === indent && [601, 602, 603].includes(list[i].code)) {
          const label = { 601: "win", 602: "escape", 603: "lose" }[list[i].code];
          i++;
          options.push({ label, body: block(indent + 1) });
        }
        if (i < list.length && list[i].code === 604 && list[i].indent === indent) i++;
        if (options.length) seq.push({ type: "branch", kind: "battle", title, options });
        else act(title);
        continue;
      }
      if (ENDS.has(c)) {
        seq.push({ type: "end", text: describeCommand(cmd, name) });
        i++;
        continue;
      }
      if (c === 113) {
        seq.push({ type: "end", text: "Break Loop", soft: true });
        i++;
        continue;
      }
      // everything else: one line of effect; follow-up lines of multi-line commands are folded in
      if ([205, 505, 655, 657, 605].includes(c) && c !== 205) { i++; continue; }
      act(describeCommand(cmd, name));
      i++;
      if (c === 205) while (i < list.length && list[i].code === 505) i++;
      if (c === 355) while (i < list.length && list[i].code === 655) i++;
      if (c === 357) while (i < list.length && list[i].code === 657) i++;
      if (c === 302) while (i < list.length && list[i].code === 605) i++;
    }
    return seq;
  };
  return block(0);
}

const endsFlow = seq => {
  const last = seq[seq.length - 1];
  if (!last) return false;
  if (last.type === "end") return true;
  if (last.type === "branch") return last.options.every(o => endsFlow(o.body));
  return false;
};

/** Counts a reader wants before opening the picture. */
export function flowStats(seq) {
  const s = { messages: 0, choices: 0, conditions: 0, battles: 0, endings: 0, depth: 0 };
  const walk = (nodes, depth) => {
    s.depth = Math.max(s.depth, depth);
    for (const n of nodes) {
      if (n.type === "say") s.messages++;
      else if (n.type === "end" && !n.soft) s.endings++;
      else if (n.type === "loop") walk(n.body, depth + 1);
      else if (n.type === "branch") {
        s[n.kind === "choice" ? "choices" : n.kind === "if" ? "conditions" : "battles"]++;
        for (const o of n.options) walk(o.body, depth + 1);
      }
    }
  };
  walk(seq, 0);
  return s;
}

// ---- outline -------------------------------------------------------------------

export function flowOutline(seq, pad = "") {
  const out = [];
  for (const n of seq) {
    if (n.type === "say") out.push(`${pad}${n.speaker ? n.speaker + ": " : ""}"${n.lines.filter(Boolean).join(" / ")}"`);
    else if (n.type === "act") for (const l of n.lines) out.push(`${pad}- ${l}`);
    else if (n.type === "note") out.push(`${pad}# ${n.lines.join(" ")}`);
    else if (n.type === "end") out.push(`${pad}=> ${n.text}`);
    else if (n.type === "loop") out.push(`${pad}loop`, flowOutline(n.body, pad + "    "));
    else if (n.type === "branch") {
      out.push(`${pad}${n.kind === "choice" ? "CHOICE" : n.kind === "if" ? "IF " + n.title : n.title}`);
      for (const o of n.options) {
        out.push(`${pad}  [${o.label}]${o.body.length ? "" : " (nothing)"}`);
        if (o.body.length) out.push(flowOutline(o.body, pad + "      "));
      }
    }
  }
  return out.filter(l => l !== "").join("\n");
}

// ---- Mermaid -------------------------------------------------------------------

export function flowMermaid(seq, title = "start") {
  const lines = ["flowchart TD"];
  let n = 0;
  const q = t => '"' + String(t).replace(/"/g, "#quot;").replace(/\n/g, "<br/>").slice(0, 400) + '"';
  const node = (shape, text) => {
    const id = "n" + n++;
    lines.push(`  ${id}${shape[0]}${q(text)}${shape[1]}`);
    return id;
  };
  const link = (from, to) => { for (const f of from) lines.push(`  ${f.id} -->${f.label ? `|${q(f.label)}|` : ""} ${to}`); };
  const emit = (nodes, from) => {
    for (const x of nodes) {
      if (!from.length) break;
      let id;
      if (x.type === "say") id = node(["[", "]"], (x.speaker ? x.speaker + ":\n" : "") + x.lines.join("\n"));
      else if (x.type === "act") id = node(["([", "])"], x.lines.join("\n"));
      else if (x.type === "note") id = node([">", "]"], x.lines.join("\n"));
      else if (x.type === "end") id = node(["((", "))"], x.text);
      else if (x.type === "loop") {
        id = node(["{{", "}}"], "loop");
        link(from, id);
        const exits = emit(x.body, [{ id }]);
        link(exits, id);
        from = [{ id, label: "break" }];
        continue;
      } else {
        id = node(["{", "}"], x.kind === "choice" ? "Choice" : x.title);
        link(from, id);
        from = x.options.flatMap(o => (o.body.length ? emit(o.body, [{ id, label: o.label }]) : [{ id, label: o.label }]));
        continue;
      }
      link(from, id);
      from = x.type === "end" && !x.soft ? [] : [{ id }];
    }
    return from;
  };
  const start = node(["([", "])"], title);
  emit(seq, [{ id: start }]);
  return lines.join("\n");
}

// ---- SVG -----------------------------------------------------------------------

const BOX = 262, PAD = 9, LINE = 16, GAP = 26, COLGAP = 28, WRAP = 33;
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function wrap(text, width = WRAP) {
  const out = [];
  for (const raw of String(text).split("\n")) {
    let line = raw;
    if (!line.length) { out.push(""); continue; }
    while (line.length > width) {
      let cut = line.lastIndexOf(" ", width);
      if (cut < width * 0.5) cut = width;
      out.push(line.slice(0, cut));
      line = line.slice(cut).trimStart();
    }
    out.push(line);
  }
  return out;
}

function box(cls, lines, head) {
  const all = wrap(lines.join("\n"));
  const h = PAD * 2 + all.length * LINE + (head ? LINE + 2 : 0);
  return {
    w: BOX, h,
    draw(cx, y, o) {
      o.push(`<rect class="${cls}" x="${cx - BOX / 2}" y="${y}" width="${BOX}" height="${h}" rx="${cls === "act" ? 14 : 5}"/>`);
      let ty = y + PAD + 12;
      if (head) { o.push(`<text class="head" x="${cx - BOX / 2 + PAD}" y="${ty}">${esc(head)}</text>`); ty += LINE + 2; }
      for (const l of all) { if (l) o.push(`<text x="${cx - BOX / 2 + PAD}" y="${ty}">${esc(l)}</text>`); ty += LINE; }
    },
  };
}

function layoutSeq(seq) {
  const items = seq.map(layoutNode);
  if (!items.length) return { w: 40, h: 0, draw() {}, ends: false };
  const w = Math.max(...items.map(i => i.w));
  const h = items.reduce((s, i) => s + i.h, 0) + GAP * (items.length - 1);
  return {
    w, h, ends: endsFlow(seq),
    draw(cx, y, o) {
      let yy = y;
      items.forEach((it, k) => {
        it.draw(cx, yy, o);
        yy += it.h;
        if (k < items.length - 1) {
          if (!it.terminal) o.push(`<path class="edge" d="M${cx} ${yy}V${yy + GAP}" marker-end="url(#arrow)"/>`);
          yy += GAP;
        }
      });
    },
  };
}

function layoutNode(n) {
  if (n.type === "say") return box("say", n.lines, n.speaker || null);
  if (n.type === "act") return box("act", n.lines.map(l => "• " + l));
  if (n.type === "note") return box("note", n.lines);
  if (n.type === "end") return { ...box(n.soft ? "act" : "end", [n.text]), terminal: !n.soft };
  if (n.type === "loop") {
    const body = layoutSeq(n.body);
    const w = Math.max(BOX, body.w) + 36;
    const h = 30 + body.h + 26;
    return {
      w, h,
      draw(cx, y, o) {
        o.push(`<rect class="loop" x="${cx - w / 2}" y="${y}" width="${w}" height="${h}" rx="10"/>`, `<text class="head" x="${cx - w / 2 + 10}" y="${y + 18}">loop (repeats until Break Loop)</text>`);
        body.draw(cx, y + 30, o);
      },
    };
  }
  // branch
  const head = box(n.kind, [n.kind === "choice" ? "Choice" : n.title]);
  const cols = n.options.map(o => ({ label: o.label, body: layoutSeq(o.body) }));
  const colW = cols.map(c => Math.max(c.body.w, Math.min(BOX, c.label.length * 7.4 + 30), 90));
  const total = colW.reduce((a, b) => a + b, 0) + COLGAP * (cols.length - 1);
  const w = Math.max(head.w, total);
  const top = head.h + 44;
  const bodyH = Math.max(0, ...cols.map(c => c.body.h));
  const allEnd = cols.every(c => c.body.ends);
  const h = top + bodyH + (allEnd ? 0 : 20);
  return {
    w, h, terminal: allEnd,
    draw(cx, y, o) {
      head.draw(cx, y, o);
      const forkY = y + head.h + 14;
      let x = cx - total / 2;
      const mergeY = y + top + bodyH + 20;
      cols.forEach((c, k) => {
        const ccx = x + colW[k] / 2;
        o.push(`<path class="edge" d="M${cx} ${y + head.h}V${forkY}H${ccx}V${y + top}" ${c.body.h ? 'marker-end="url(#arrow)"' : ""}/>`);
        const lab = c.label.length > 30 ? c.label.slice(0, 29) + "…" : c.label;
        o.push(`<text class="label ${n.kind}" text-anchor="middle" x="${ccx}" y="${forkY + 17}">${esc(lab)}</text>`);
        c.body.draw(ccx, y + top, o);
        if (!c.body.ends && !allEnd) o.push(`<path class="edge" d="M${ccx} ${y + top + c.body.h}V${mergeY}H${cx}"/>`);
        x += colW[k] + COLGAP;
      });
    },
  };
}

const CSS = `
:root{--bg:#f6f5f1;--fg:#1e1d1a;--muted:#6b675e;--line:#8a8578;--say:#fff;--sayb:#c9c4b6;--act:#e9efe6;--actb:#9db592;--choice:#fdf0d2;--choiceb:#d9a531;--if:#e3ecf9;--ifb:#6b93cf;--battle:#f9e1e0;--battleb:#cf6b66;--end:#2b2a27;--endf:#f6f5f1;--note:#f0eee8}
@media (prefers-color-scheme:dark){:root{--bg:#191917;--fg:#eceae4;--muted:#a09b8f;--line:#77736a;--say:#262522;--sayb:#4a4740;--act:#1f2a20;--actb:#4f6b4b;--choice:#33290f;--choiceb:#b88a1f;--if:#172334;--ifb:#4f77b3;--battle:#351c1b;--battleb:#b05550;--end:#eceae4;--endf:#191917;--note:#22211e}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,Segoe UI,sans-serif}
header{padding:18px 20px 6px}h1{font-size:19px;margin:0 0 4px}h2{font-size:15px;margin:22px 20px 2px}p{margin:2px 0;color:var(--muted)}
.cond{margin:0 20px;color:var(--muted)}.wrap{overflow:auto;padding:10px 20px 24px}
svg text{font:12px ui-monospace,Consolas,Menlo,monospace;fill:var(--fg)}svg .head{font-weight:700}
svg rect{stroke-width:1.2}.say{fill:var(--say);stroke:var(--sayb)}.act{fill:var(--act);stroke:var(--actb)}.note{fill:var(--note);stroke:var(--sayb);stroke-dasharray:4 3}
rect.choice{fill:var(--choice);stroke:var(--choiceb)}rect.if{fill:var(--if);stroke:var(--ifb)}rect.battle{fill:var(--battle);stroke:var(--battleb)}
.end{fill:var(--end);stroke:var(--end)}.end+text,.end~text{}.loop{fill:none;stroke:var(--line);stroke-dasharray:6 4}
.edge{fill:none;stroke:var(--line);stroke-width:1.3}svg .label{font-weight:700;paint-order:stroke;stroke:var(--bg);stroke-width:6px;stroke-linejoin:round}text.choice{fill:var(--choiceb)}text.if{fill:var(--ifb)}text.battle{fill:var(--battleb)}
.legend span{display:inline-block;margin:4px 12px 0 0;padding:1px 8px;border:1px solid;border-radius:4px;font-size:12px}
`;

export function flowSvg(seq) {
  const l = layoutSeq(seq);
  const w = Math.ceil(l.w + 40), h = Math.ceil(l.h + 40);
  const o = [];
  l.draw(w / 2, 20, o);
  // the text of an end box sits on a dark fill
  const body = o.join("").replace(/(<rect class="end"[^>]*\/>)((?:<text[^>]*>[^<]*<\/text>)+)/g, (_, r, t) => r + t.replace(/<text /g, '<text style="fill:var(--endf)" '));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--line)"/></marker></defs>${body}</svg>`;
}

/** sections: [{ title, subtitle, list }] */
export function flowHtml(title, sections, project) {
  const parts = sections.map(s => {
    const seq = parseFlow(s.list, project);
    const st = flowStats(seq);
    return `<h2>${esc(s.title)}</h2><p class="cond">${esc(s.subtitle || "")}${s.subtitle ? " · " : ""}${st.messages} message(s), ${st.choices} choice(s), ${st.conditions} condition(s)${st.battles ? `, ${st.battles} battle(s)` : ""}</p><div class="wrap">${seq.length ? flowSvg(seq) : "<p>(no commands)</p>"}</div>`;
  });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${CSS}</style></head><body><header><h1>${esc(title)}</h1><p class="legend"><span style="background:var(--say);border-color:var(--sayb)">message</span><span style="background:var(--choice);border-color:var(--choiceb)">choice</span><span style="background:var(--if);border-color:var(--ifb)">condition</span><span style="background:var(--battle);border-color:var(--battleb)">battle</span><span style="background:var(--act);border-color:var(--actb)">effects</span><span style="background:var(--end);color:var(--endf);border-color:var(--end)">ends here</span></p></header>${parts.join("")}</body></html>`;
}

/** The lists of one thing, as sections for flowHtml. where: { mapId, eventId, page } | { commonEventId } | { troopId, page } */
export function flowSections(project, where) {
  if (where.commonEventId) {
    const ce = project.table("commonEvent")[where.commonEventId];
    if (!ce) return null;
    return { title: `Common event #${ce.id} "${ce.name}"`, sections: [{ title: `Common event #${ce.id} "${ce.name}"`, subtitle: `Trigger: ${CE_TRIGGERS[ce.trigger] || ce.trigger}${ce.trigger ? `, while ${project.label("switch", ce.switchId)} is ON` : ""}`, list: ce.list }] };
  }
  if (where.troopId) {
    const troop = project.table("troop")[where.troopId];
    if (!troop) return null;
    const pages = troop.pages.map((p, i) => ({ p, i })).filter(x => !where.page || x.i + 1 === where.page);
    return { title: `Troop #${troop.id} "${troop.name}"`, sections: pages.map(({ p, i }) => ({ title: `Page ${i + 1}`, subtitle: "", list: p.list })) };
  }
  const ev = (project.map(where.mapId).events || []).find(e => e && e.id === where.eventId);
  if (!ev) return null;
  const pages = ev.pages.map((p, i) => ({ p, i })).filter(x => !where.page || x.i + 1 === where.page);
  return {
    title: `${project.label("map", where.mapId)} · event #${ev.id} "${ev.name}"`,
    sections: pages.map(({ p, i }) => ({ title: `Page ${i + 1}`, subtitle: `${TRIGGERS[p.trigger] || p.trigger} · when: ${String(describePageConditions(p.conditions, project) || "").trim() || "always"}`, list: p.list })),
  };
}

// ---- one switch or variable across the whole project ------------------------------

/**
 * Every place that sets or tests one variable or switch, keyed by the value involved:
 * the stages of a quest, in the order of their values, with who moves it there and
 * who reacts.
 */
export function stateUsage(project, kind, id) {
  const rows = []; // { value, role: "set" | "test", how, where }
  const OPS = ["=", "+=", "-=", "*=", "/=", "%="];
  const CMP = ["==", ">=", "<=", ">", "<", "!="];
  const add = (value, role, how, where) => rows.push({ value, role, how, where });
  for (const entry of project.lists()) {
    const c = entry.owner && entry.owner.conditions;
    if (c && entry.kind !== "troop") {
      if (kind === "variable" && c.variableValid && c.variableId === id) add(c.variableValue, "test", `page shows when >= ${c.variableValue}`, entry.label);
      if (kind === "switch" && ((c.switch1Valid && c.switch1Id === id) || (c.switch2Valid && c.switch2Id === id))) add(1, "test", "page shows when ON", entry.label);
    }
    if (kind === "switch" && entry.kind === "commonEvent" && entry.owner.trigger > 0 && entry.owner.switchId === id) add(1, "test", `${entry.owner.trigger === 1 ? "autorun" : "parallel"} while ON`, entry.label);
    (entry.list || []).forEach((cmd, index) => {
      const p = cmd.parameters;
      const at = `${entry.label} @${index}`;
      if (kind === "variable") {
        if (cmd.code === 122 && p[0] <= id && id <= p[1]) {
          const constant = p[3] === 0;
          add(constant && p[2] === 0 ? p[4] : null, "set", `${OPS[p[2]]} ${constant ? p[4] : ["", "a variable", "random", "game data", "script"][p[3]]}`, at);
        }
        if (cmd.code === 111 && p[0] === 1 && p[1] === id) add(p[2] === 0 ? p[3] : null, "test", `if ${CMP[p[4]]} ${p[2] === 0 ? p[3] : "variable #" + p[3]}`, at);
        if (cmd.code === 111 && p[0] === 1 && p[2] === 1 && p[3] === id) add(null, "test", `compared with variable #${p[1]}`, at);
        if ([103, 104].includes(cmd.code) && p[0] === id) add(null, "set", cmd.code === 103 ? "number input" : "item selection", at);
      } else {
        if (cmd.code === 121 && p[0] <= id && id <= p[1]) add(p[2] === 0 ? 1 : 0, "set", p[2] === 0 ? "= ON" : "= OFF", at);
        if (cmd.code === 111 && p[0] === 0 && p[1] === id) add(p[2] === 0 ? 1 : 0, "test", `if ${p[2] === 0 ? "ON" : "OFF"}`, at);
      }
    });
  }
  // note tags that read state: the light helper's own, and any tag whose value is this id under a name that says so
  for (const mapId of project.mapIds()) {
    const note = String(project.map(mapId).note || "");
    const tag = kind === "switch" ? /<([\w-]*switch[\w-]*):\s*(\d+)\s*>/gi : /<([\w-]*var(?:iable)?[\w-]*):\s*(\d+)\s*>/gi;
    for (const m of note.matchAll(tag)) if (Number(m[2]) === id) add(kind === "switch" ? 1 : null, "test", `map note <${m[1]}>`, project.label("map", mapId));
  }
  const values = [...new Set(rows.filter(r => r.value !== null).map(r => r.value))].sort((a, b) => a - b);
  const stages = values.map(v => ({ value: v, set: rows.filter(r => r.value === v && r.role === "set"), test: rows.filter(r => r.value === v && r.role === "test") }));
  const loose = rows.filter(r => r.value === null);
  const problems = [];
  if (kind === "variable") {
    for (const s of stages) {
      if (s.test.length && !s.set.length && s.value !== 0 && !loose.some(r => r.role === "set")) problems.push(`value ${s.value} is tested but nothing sets it: those pages or branches can never be reached.`);
      if (s.set.length && !s.test.length && !loose.some(r => r.role === "test") && !stages.some(o => o.value < s.value && o.test.some(t => />=/.test(t.how))) && !stages.some(o => o.value > s.value && o.test.length)) problems.push(`value ${s.value} is set but nothing reacts to it.`);
    }
  } else {
    if (rows.some(r => r.role === "test") && !rows.some(r => r.role === "set" && r.value === 1)) problems.push("it is tested but never turned ON.");
    if (rows.some(r => r.role === "set") && !rows.some(r => r.role === "test")) problems.push("it is set but nothing tests it.");
  }
  return { kind, id, name: project.nameOf(kind, id), stages, loose, problems };
}
