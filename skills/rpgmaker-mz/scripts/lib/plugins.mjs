// Plugin tooling: parse annotation headers, lint a plugin against the rules the
// editor and PluginManager actually apply, decode parameters, scaffold new ones.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { RmmzError } from "./project.mjs";

export const PARAM_TYPES = new Set([
  "string", "multiline_string", "note", "file", "number", "boolean", "select", "combo",
  "actor", "class", "skill", "item", "weapon", "armor", "enemy", "troop", "state",
  "animation", "tileset", "common_event", "switch", "variable",
  // added by later 1.x editors
  "location", "map", "icon", "color",
]);
const DB_TYPES = new Set(["actor", "class", "skill", "item", "weapon", "armor", "enemy", "troop", "state", "animation", "tileset", "common_event", "switch", "variable", "map", "icon"]);
const ITEM_TAGS = new Set(["text", "desc", "type", "default", "min", "max", "decimals", "option", "value", "on", "off", "parent", "dir", "require"]);

function stripStars(block) {
  return block.split(/\r?\n/).map(l => l.replace(/^\s*\*? ?/, ""));
}

function parseBlock(lines) {
  const meta = {
    target: [], plugindesc: "", author: "", url: "", help: "", base: [], orderAfter: [], orderBefore: [],
    params: [], commands: [], requiredAssets: [], noteParams: [],
  };
  let item = null; // current @param / @arg
  let command = null;
  let multi = null; // { obj, key } receiving continuation lines
  for (const raw of lines) {
    const m = /^\s*@(\w+)\s?(.*)$/.exec(raw);
    if (!m) {
      if (multi) multi.obj[multi.key] += "\n" + raw;
      continue;
    }
    const tag = m[1];
    const value = m[2].trim();
    multi = null;
    switch (tag) {
      case "target": meta.target.push(...value.split(/\s+/).filter(Boolean)); item = null; break;
      case "plugindesc": meta.plugindesc = value; multi = { obj: meta, key: "plugindesc" }; item = null; break;
      case "author": meta.author = value; break;
      case "url": meta.url = value; break;
      case "help": meta.help = value; multi = { obj: meta, key: "help" }; item = null; command = null; break;
      case "base": meta.base.push(value); break;
      case "orderAfter": meta.orderAfter.push(value); break;
      case "orderBefore": meta.orderBefore.push(value); break;
      case "requiredAssets": meta.requiredAssets.push(value); break;
      case "noteParam": meta.noteParams.push({ name: value }); break;
      case "noteDir": case "noteType": case "noteData": case "noteRequire":
        if (meta.noteParams.length) meta.noteParams[meta.noteParams.length - 1][tag] = value;
        break;
      case "param":
        item = { name: value, text: "", desc: "", type: "string", default: undefined, options: [], explicitType: false };
        meta.params.push(item);
        command = null;
        break;
      case "command":
        command = { name: value, text: "", desc: "", args: [] };
        meta.commands.push(command);
        item = null;
        break;
      case "arg":
        item = { name: value, text: "", desc: "", type: "string", default: undefined, options: [], explicitType: false };
        if (command) command.args.push(item);
        break;
      default: {
        if (!ITEM_TAGS.has(tag)) break; // unknown tags are ignored by the editor too
        const target = item || command;
        if (!target) break;
        if (tag === "type") {
          // The editor matches type names case-insensitively ("Boolean", "Struct<X>").
          const st = /^struct<(\w+)>(\[\])?$/i.exec(value);
          target.type = st ? `struct<${st[1]}>${st[2] || ""}` : value.toLowerCase();
          target.explicitType = true;
        } else if (tag === "option") {
          (target.options ||= []).push({ label: value, value });
        } else if (tag === "value") {
          const opts = target.options || [];
          if (opts.length) opts[opts.length - 1].value = value;
        } else if (tag === "desc" || tag === "text" || tag === "default") {
          target[tag] = value;
          if (tag === "desc") multi = { obj: target, key: "desc" };
        } else {
          target[tag] = value;
        }
      }
    }
  }
  meta.help = meta.help.replace(/\s+$/, "");
  meta.plugindesc = meta.plugindesc.replace(/\s+$/, "");
  return meta;
}

/**
 * Parse the annotation header of a plugin source.
 * Returns the default-language block plus struct definitions and the locales present.
 */
export function parseHeader(source) {
  const blocks = [];
  const re = /\/\*([:~][^\r\n]*)\r?\n([\s\S]*?)\*\//g;
  let m;
  while ((m = re.exec(source))) blocks.push({ tag: m[1].trim(), body: m[2], offset: m.index });
  // also `/*:` immediately followed by content on the next line was captured above;
  // a header written as `/*:\n` has tag ":".
  const result = { found: false, locales: [], structs: {}, meta: parseBlock([]) };
  for (const b of blocks) {
    const struct = /^~struct~(\w+):(\w*)$/.exec(b.tag);
    if (struct) {
      if (struct[2] && result.structs[struct[1]]) continue; // keep default-language struct
      result.structs[struct[1]] = parseBlock(stripStars(b.body)).params;
      continue;
    }
    const main = /^:(\w*)$/.exec(b.tag);
    if (!main) continue;
    if (main[1] === "") {
      if (!result.found) {
        result.meta = parseBlock(stripStars(b.body));
        result.found = true;
      }
    } else {
      result.locales.push(main[1]);
      if (!result.found && !result._fallback) result._fallback = parseBlock(stripStars(b.body));
    }
  }
  if (!result.found && result._fallback) {
    result.meta = result._fallback;
    result.found = true;
    result.onlyLocalized = true;
  }
  delete result._fallback;
  return result;
}

/** Commands registered in code: [{ plugin, pluginIsLiteral, command }]. */
export function findRegisteredCommands(source) {
  const consts = {};
  let m;
  const cre = /\b(?:const|let|var)\s+(\w+)\s*=\s*(["'`])([^"'`\r\n]*)\2\s*;/g;
  while ((m = cre.exec(source))) consts[m[1]] = m[3];
  const out = [];
  const re = /PluginManager\.registerCommand\(\s*([^,]+?)\s*,\s*(["'`])([^"'`]+)\2/g;
  while ((m = re.exec(source))) {
    const first = m[1].trim();
    const lit = /^(["'`])(.*)\1$/.exec(first);
    out.push({
      plugin: lit ? lit[2] : consts[first] ?? null,
      expr: first,
      command: m[3],
      line: source.slice(0, m.index).split("\n").length,
    });
  }
  return out;
}

export function checkSyntax(file) {
  const r = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (r.status === 0) return null;
  const err = (r.stderr || "").split(/\r?\n/).filter(l => l.trim());
  const where = err[0] || "";
  const msg = err.find(l => /SyntaxError/.test(l)) || err[err.length - 1] || "syntax error";
  const line = /:(\d+)\s*$/.exec(where);
  return { message: msg.trim(), line: line ? Number(line[1]) : null };
}

function baseType(type) {
  return String(type).replace(/\[\]$/, "");
}

/**
 * Lint one plugin file. Returns [{ level, code, message, line? }].
 * `project` is optional; with it, load-order and dependency rules are checked too.
 */
export function lintPlugin(file, project) {
  const issues = [];
  const add = (level, code, message, line) => issues.push({ level, code, message, ...(line ? { line } : {}) });
  const name = path.basename(file).replace(/\.js$/i, "");
  let source;
  try {
    source = fs.readFileSync(file, "utf8");
  } catch (e) {
    add("error", "plugin-unreadable", `Cannot read ${file}: ${e.message}`);
    return issues;
  }

  const syntax = checkSyntax(file);
  if (syntax) add("error", "plugin-syntax", `JavaScript syntax error: ${syntax.message}`, syntax.line);

  const header = parseHeader(source);
  const meta = header.meta;
  if (!header.found) {
    add("warning", "plugin-no-header", "No /*: ... */ annotation block: the editor will show no description, parameters or commands.");
  } else {
    if (header.onlyLocalized) add("warning", "plugin-no-default-locale", `Only localized blocks (${header.locales.join(", ")}) were found. Add a default \`/*:\` block; editors in other languages show nothing.`);
    if (!meta.target.includes("MZ")) {
      add("warning", "plugin-target", meta.target.length
        ? `@target is "${meta.target.join(" ")}", not MZ. MV plugins need a compatibility layer and their plugin commands use the MV string form.`
        : "Missing `@target MZ`. The editor warns when the target is absent, and MV plugins are assumed.");
    }
    if (!meta.plugindesc) add("info", "plugin-no-desc", "Missing @plugindesc (the one-line description shown in the Plugin Manager).");
    if (!meta.author) add("info", "plugin-no-author", "Missing @author.");
    if (!meta.help) add("info", "plugin-no-help", "Missing @help text.");
  }

  const seen = new Set();
  const checkItem = (it, what) => {
    if (!it.name) add("error", "plugin-empty-name", `${what} with an empty name.`);
    const t = baseType(it.type);
    const struct = /^struct<(\w+)>$/.exec(t);
    if (struct) {
      if (!header.structs[struct[1]]) add("error", "plugin-struct-missing", `${what} "${it.name}" uses struct<${struct[1]}> but no \`/*~struct~${struct[1]}:\` block defines it.`);
    } else if (!PARAM_TYPES.has(t)) {
      add("warning", "plugin-type", `${what} "${it.name}" has unknown @type "${it.type}"; the editor falls back to a plain text box.`);
    }
    if (it.default !== undefined && !/\[\]$/.test(it.type)) {
      if (t === "number" && it.default !== "" && Number.isNaN(Number(it.default))) add("warning", "plugin-default", `${what} "${it.name}" is a number but its @default is "${it.default}".`);
      if (t === "boolean" && !["true", "false"].includes(it.default)) add("warning", "plugin-default", `${what} "${it.name}" is a boolean but its @default is "${it.default}" (use true or false).`);
      if (t === "select" && it.options.length && !it.options.some(o => o.value === it.default)) add("warning", "plugin-default", `${what} "${it.name}" @default "${it.default}" is not one of its @option values.`);
      if (t === "number" && it.min !== undefined && Number(it.default) < Number(it.min)) add("warning", "plugin-default", `${what} "${it.name}" @default ${it.default} is below @min ${it.min}.`);
      if (t === "number" && it.max !== undefined && Number(it.default) > Number(it.max)) add("warning", "plugin-default", `${what} "${it.name}" @default ${it.default} is above @max ${it.max}.`);
    }
    if ((t === "select" || t === "combo") && !it.options.length) add("warning", "plugin-options", `${what} "${it.name}" is a ${t} with no @option entries.`);
  };
  for (const p of meta.params) {
    if (seen.has(p.name)) add("error", "plugin-dup-param", `Duplicate @param "${p.name}"; the later one overwrites the earlier.`);
    seen.add(p.name);
    checkItem(p, "@param");
    if (p.parent && !meta.params.some(o => o.name === p.parent)) add("warning", "plugin-parent", `@param "${p.name}" has @parent "${p.parent}" which is not a declared @param.`);
  }
  for (const [sname, fields] of Object.entries(header.structs)) for (const f of fields) checkItem(f, `struct ${sname} field`);
  const cmdNames = new Set();
  for (const c of meta.commands) {
    if (cmdNames.has(c.name)) add("error", "plugin-dup-command", `Duplicate @command "${c.name}".`);
    cmdNames.add(c.name);
    const argNames = new Set();
    for (const a of c.args) {
      if (argNames.has(a.name)) add("error", "plugin-dup-arg", `@command "${c.name}" declares @arg "${a.name}" twice.`);
      argNames.add(a.name);
      checkItem(a, `@command "${c.name}" @arg`);
    }
  }

  // registerCommand <-> @command consistency. The interpreter looks commands up
  // by "<file name without .js>:<command>", so both halves must match exactly.
  // Obfuscated sources hide every string literal, so the code half cannot be read.
  const obfuscated = (source.match(/_0x[0-9a-f]{4,}/g) || []).length > 50;
  if (obfuscated) {
    add("info", "plugin-obfuscated", "Source is obfuscated: command registration and parameter-name checks were skipped.");
  } else {
    const registered = findRegisteredCommands(source);
    const mentionsRegister = /registerCommand/.test(source);
    for (const r of registered) {
      if (r.plugin !== null && r.plugin !== name) {
        add("error", "plugin-command-name", `registerCommand uses plugin name "${r.plugin}" but the file is "${name}.js". Event commands store the file name, so this command can never be found.`, r.line);
      }
      if (header.found && !cmdNames.has(r.command)) {
        add("warning", "plugin-command-undeclared", `registerCommand("${r.command}") has no matching @command annotation, so the editor cannot offer it in the Plugin Command dialog.`, r.line);
      }
    }
    for (const c of meta.commands) {
      if (registered.some(r => r.command === c.name)) continue;
      const dynamic = mentionsRegister && registered.length === 0;
      add(dynamic ? "warning" : "error", "plugin-command-unregistered", `@command "${c.name}" is declared but no PluginManager.registerCommand(..., "${c.name}", ...) call was found${dynamic ? " (commands seem to be registered indirectly)" : ""}. Calling it from an event throws "Method ${name}:${c.name} not found".`);
    }
    const calls = [];
    let m;
    const pre = /PluginManager\.parameters\(\s*(["'`])([^"'`]+)\1\s*\)/g;
    while ((m = pre.exec(source))) calls.push({ name: m[2], line: source.slice(0, m.index).split("\n").length });
    const own = calls.some(c => c.name.toLowerCase() === name.toLowerCase());
    if (calls.length && !own && meta.params.length && !/PluginManager\.parameters\(\s*\w+\s*\)/.test(source)) {
      add("error", "plugin-params-name", `Declares @param entries but only reads PluginManager.parameters("${calls[0].name}"), which does not match the file name "${name}"; its own parameters come back empty.`, calls[0].line);
    }
    if (meta.target.includes("MZ") && /Game_Interpreter\.prototype\.pluginCommand\s*=/.test(source) && !registered.length) {
      add("warning", "plugin-mv-command", "Overrides Game_Interpreter.prototype.pluginCommand (the MV mechanism) and registers no MZ commands. In MZ this only fires for the legacy code-356 command.");
    }
  }

  if (source.includes("// TODO: implement") || source.includes("Describe what the plugin does and how to use it.")) {
    add("warning", "plugin-scaffold", "Scaffold placeholders are still in the file (a `// TODO: implement` body or the default @help text).");
  }

  if (project) issues.push(...lintLoadOrder(name, meta, project));
  return issues;
}

/** @base / @orderAfter / @orderBefore against the actual js/plugins.js order. */
export function lintLoadOrder(name, meta, project) {
  const issues = [];
  const list = project.plugins;
  const pos = n => list.findIndex(p => p.name === n);
  const self = pos(name);
  if (self < 0) return issues;
  const active = list[self].status;
  for (const base of meta.base) {
    const i = pos(base);
    if (i < 0) issues.push({ level: active ? "error" : "warning", code: "plugin-base-missing", message: `Requires @base plugin "${base}", which is not in the plugin list.` });
    else if (active && !list[i].status) issues.push({ level: "error", code: "plugin-base-disabled", message: `Requires @base plugin "${base}", which is turned OFF.` });
    else if (i > self) issues.push({ level: "error", code: "plugin-base-order", message: `Must load after its @base plugin "${base}", but it is listed before it.` });
  }
  for (const other of meta.orderAfter) {
    const i = pos(other);
    if (i > self) issues.push({ level: "warning", code: "plugin-order", message: `Declares @orderAfter "${other}" but is listed before it.` });
  }
  for (const other of meta.orderBefore) {
    const i = pos(other);
    if (i >= 0 && i < self) issues.push({ level: "warning", code: "plugin-order", message: `Declares @orderBefore "${other}" but is listed after it.` });
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

/**
 * plugins.js stores every parameter as a string; arrays and structs are JSON
 * strings nested inside JSON strings. Decode one value according to its @type.
 */
export function decodeParam(value, type, structs = {}) {
  if (value === undefined || value === null) return value;
  if (/\[\]$/.test(type)) {
    let arr;
    try {
      arr = JSON.parse(value || "[]");
    } catch {
      return value;
    }
    if (!Array.isArray(arr)) return value;
    const inner = type.replace(/\[\]$/, "");
    return arr.map(v => decodeParam(v, inner, structs));
  }
  const struct = /^struct<(\w+)>$/.exec(type);
  if (struct) {
    let obj;
    try {
      obj = JSON.parse(value || "{}");
    } catch {
      return value;
    }
    const fields = structs[struct[1]] || [];
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      const f = fields.find(x => x.name === k);
      out[k] = decodeParam(v, f ? f.type : "string", structs);
    }
    return out;
  }
  if (type === "number" || DB_TYPES.has(type)) return value === "" ? value : Number(value);
  if (type === "boolean") return value === "true";
  if (type === "note" || type === "multiline_string") {
    try {
      const v = JSON.parse(value);
      return typeof v === "string" ? v : value;
    } catch {
      return value;
    }
  }
  return value;
}

/** Inverse of decodeParam: turn a JS value into what plugins.js stores. */
export function encodeParam(value, type, structs = {}) {
  if (typeof value === "string" && !/\[\]$/.test(type) && !/^struct</.test(type)) return value;
  if (/\[\]$/.test(type)) {
    if (!Array.isArray(value)) return String(value);
    const inner = type.replace(/\[\]$/, "");
    return JSON.stringify(value.map(v => encodeParam(v, inner, structs)));
  }
  const struct = /^struct<(\w+)>$/.exec(type);
  if (struct) {
    if (typeof value === "string") return value;
    const fields = structs[struct[1]] || [];
    const out = {};
    for (const [k, v] of Object.entries(value || {})) {
      const f = fields.find(x => x.name === k);
      out[k] = encodeParam(v, f ? f.type : "string", structs);
    }
    return JSON.stringify(out);
  }
  if (type === "note") return JSON.stringify(String(value));
  return String(value);
}

export function pluginFile(project, name) {
  return project.path("js", "plugins", name + ".js");
}

export function readPluginHeader(project, name) {
  const file = pluginFile(project, name);
  if (!fs.existsSync(file)) return null;
  return parseHeader(fs.readFileSync(file, "utf8"));
}

/** Entry for js/plugins.js built from a plugin's header defaults. */
export function defaultEntry(name, header) {
  const parameters = {};
  for (const p of header.meta.params) parameters[p.name] = p.default ?? "";
  return { name, status: true, description: header.meta.plugindesc.split("\n")[0] || "", parameters };
}

export function findPlugin(project, name) {
  const entry = project.plugins.find(p => p.name.toLowerCase() === String(name).toLowerCase());
  if (!entry) throw new RmmzError(`Plugin "${name}" is not in js/plugins.js. Run \`rmmz plugin list\`.`);
  return entry;
}

// ---------------------------------------------------------------------------
// Scaffolding
// ---------------------------------------------------------------------------

function parseTyped(spec) {
  // name:type=default
  const m = /^([^:=]+)(?::([^=]+))?(?:=(.*))?$/.exec(spec.trim());
  if (!m) throw new RmmzError(`Cannot parse "${spec}". Expected name[:type][=default].`);
  return { name: m[1].trim(), type: (m[2] || "string").trim(), default: m[3] };
}

/** "open(doorId:number,sound:file)" -> { name, args } */
export function parseCommandSpec(spec) {
  const m = /^(\w+)\s*(?:\((.*)\))?$/.exec(spec.trim());
  if (!m) throw new RmmzError(`Cannot parse command "${spec}". Expected name or name(arg:type,arg:type=default).`);
  return { name: m[1], args: m[2] ? m[2].split(",").filter(s => s.trim()).map(parseTyped) : [] };
}

const title = s => s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, c => c.toUpperCase());

function converter(type, expr, def) {
  const t = baseType(type);
  const isArray = /\[\]$/.test(type);
  if (isArray) {
    const inner = converter(t, "s");
    return `JSON.parse(${expr} || "[]").map(s => ${inner})`;
  }
  if (/^struct</.test(t)) return `JSON.parse(${expr} || "{}")`;
  if (t === "number" || DB_TYPES.has(t)) return `Number(${expr} || ${def !== undefined && def !== "" && !Number.isNaN(Number(def)) ? Number(def) : 0})`;
  // A missing parameter must fall back to the declared default, not to false.
  if (t === "boolean") return def === "true" ? `${expr} !== "false"` : `${expr} === "true"`;
  if (t === "note") return `JSON.parse(${expr} || '""')`;
  return `String(${expr} ?? "")`;
}

const ident = s => {
  const id = s.replace(/[^\w$]+(.)?/g, (_, c) => (c ? c.toUpperCase() : "")).replace(/^(\d)/, "_$1");
  return id.charAt(0).toLowerCase() + id.slice(1);
};

export function scaffoldPlugin({ name, desc = "", author = "", help = "", params = [], commands = [], base = [], orderAfter = [] }) {
  if (!/^[A-Za-z_$][\w$+-]*$/.test(name)) throw new RmmzError(`"${name}" is not a usable plugin file name (letters, digits, _ only; no spaces).`);
  const P = params.map(p => (typeof p === "string" ? parseTyped(p) : p));
  const C = commands.map(c => (typeof c === "string" ? parseCommandSpec(c) : c));
  const L = [];
  L.push("//=============================================================================");
  L.push(`// ${name}.js`);
  L.push("//=============================================================================");
  L.push("");
  L.push("/*:");
  L.push(" * @target MZ");
  L.push(` * @plugindesc ${desc || title(name)}`);
  L.push(` * @author ${author || "(your name)"}`);
  for (const b of base) L.push(` * @base ${b}`);
  for (const b of [...base, ...orderAfter]) L.push(` * @orderAfter ${b}`);
  L.push(" *");
  L.push(` * @help ${name}.js`);
  L.push(" *");
  for (const line of (help || "Describe what the plugin does and how to use it.").split("\n")) L.push(` * ${line}`.replace(/\s+$/, ""));
  for (const p of P) {
    L.push(" *");
    L.push(` * @param ${p.name}`);
    L.push(` * @text ${title(p.name)}`);
    L.push(` * @type ${p.type}`);
    if (p.default !== undefined) L.push(` * @default ${p.default}`);
    L.push(` * @desc ${p.desc || title(p.name) + "."}`);
  }
  for (const c of C) {
    L.push(" *");
    L.push(` * @command ${c.name}`);
    L.push(` * @text ${title(c.name)}`);
    L.push(` * @desc ${c.desc || title(c.name) + "."}`);
    for (const a of c.args) {
      L.push(" *");
      L.push(` * @arg ${a.name}`);
      L.push(` * @text ${title(a.name)}`);
      L.push(` * @type ${a.type}`);
      if (a.default !== undefined) L.push(` * @default ${a.default}`);
      L.push(` * @desc ${a.desc || title(a.name) + "."}`);
    }
  }
  L.push(" */");
  L.push("");
  L.push("(() => {");
  L.push('    "use strict";');
  L.push("");
  L.push("    // Must equal the file name without .js: plugin commands and parameters are");
  L.push("    // looked up by it.");
  L.push(`    const pluginName = "${name}";`);
  if (P.length) {
    L.push("");
    L.push("    // Parameters always arrive as strings; convert them once, here.");
    L.push("    const parameters = PluginManager.parameters(pluginName);");
    for (const p of P) L.push(`    const ${ident(p.name)} = ${converter(p.type, `parameters[${JSON.stringify(p.name)}]`, p.default)};`);
  }
  for (const c of C) {
    L.push("");
    L.push("    // `function` (not an arrow) so that `this` is the running Game_Interpreter.");
    L.push(`    PluginManager.registerCommand(pluginName, ${JSON.stringify(c.name)}, function(args) {`);
    for (const a of c.args) L.push(`        const ${ident(a.name)} = ${converter(a.type, `args[${JSON.stringify(a.name)}]`, a.default)};`);
    L.push("        // TODO: implement");
    L.push("    });");
  }
  L.push("");
  L.push("    // Extend engine behaviour by aliasing: keep the original, call it, then add yours.");
  L.push("    // const _Scene_Map_start = Scene_Map.prototype.start;");
  L.push("    // Scene_Map.prototype.start = function() {");
  L.push("    //     _Scene_Map_start.apply(this, arguments);");
  L.push("    // };");
  L.push("})();");
  L.push("");
  return L.join("\n");
}
