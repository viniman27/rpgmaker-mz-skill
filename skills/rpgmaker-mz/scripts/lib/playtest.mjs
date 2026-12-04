// Automated playtest. Boots the real game (NW.js from the editor install, or a
// headless Chromium-family browser against a local static server), attaches over
// the Chrome DevTools Protocol and reports what a human tester would see:
// crashes, "Failed to load" screens, console errors, the scene reached.
//
// No dependencies: node:http for the server, the global WebSocket (Node 22+) for CDP.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { RmmzError } from "./project.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".mp3": "audio/mpeg",
  ".wav": "audio/wav", ".webm": "video/webm", ".mp4": "video/mp4", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".otf": "font/otf", ".wasm": "application/wasm", ".efkefc": "application/octet-stream", ".txt": "text/plain; charset=utf-8",
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** Static file server rooted at the project, bound to loopback only. */
export function serveProject(root) {
  const base = path.resolve(root);
  const missing = [];
  const server = http.createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    if (rel === "/") rel = "/index.html";
    if (rel === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }
    const file = path.join(base, rel);
    if (!file.startsWith(base + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) {
        missing.push(rel.slice(1));
        res.writeHead(404).end();
        return;
      }
      const headers = { "Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store", "Accept-Ranges": "bytes" };
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
      if (range && (range[1] || range[2])) {
        const start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
        const end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
        res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${st.size}`, "Content-Length": end - start + 1 });
        fs.createReadStream(file, { start, end }).pipe(res);
      } else {
        res.writeHead(200, { ...headers, "Content-Length": st.size });
        fs.createReadStream(file).pipe(res);
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port, missing, close: () => new Promise(r => server.close(r)) }));
  });
}

// ---- locating runtimes -----------------------------------------------------

export function findNwjs(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.RMMZ_NWJS) candidates.push(process.env.RMMZ_NWJS);
  const tail = process.platform === "darwin"
    ? ["nwjs-mac", "nwjs.app", "Contents", "MacOS", "nwjs"]
    : ["nwjs-win", "nw.exe"];
  if (process.platform === "win32") {
    for (const d of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
      candidates.push(path.join(`${d}:\\`, "Program Files (x86)", "Steam", "steamapps", "common", "RPG Maker MZ", ...tail));
      candidates.push(path.join(`${d}:\\`, "Program Files", "Steam", "steamapps", "common", "RPG Maker MZ", ...tail));
      candidates.push(path.join(`${d}:\\`, "SteamLibrary", "steamapps", "common", "RPG Maker MZ", ...tail));
      candidates.push(path.join(`${d}:\\`, "Steam", "steamapps", "common", "RPG Maker MZ", ...tail));
      candidates.push(path.join(`${d}:\\`, "Program Files", "KADOKAWA", "RPGMZ", ...tail));
      candidates.push(path.join(`${d}:\\`, "Program Files (x86)", "KADOKAWA", "RPGMZ", ...tail));
    }
  } else if (process.platform === "darwin") {
    candidates.push(path.join(os.homedir(), "Library", "Application Support", "Steam", "steamapps", "common", "RPG Maker MZ", "RPG Maker MZ.app", "Contents", "MacOS", ...tail));
    candidates.push(path.join("/Applications", "RPG Maker MZ.app", "Contents", "MacOS", ...tail));
  }
  return candidates.find(c => c && fs.existsSync(c)) || null;
}

export function findBrowser(explicit) {
  const candidates = [];
  if (explicit) candidates.push(explicit);
  if (process.env.RMMZ_BROWSER) candidates.push(process.env.RMMZ_BROWSER);
  if (process.platform === "win32") {
    for (const root of [process.env["PROGRAMFILES(X86)"], process.env.PROGRAMFILES, process.env.LOCALAPPDATA].filter(Boolean)) {
      candidates.push(path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"));
      candidates.push(path.join(root, "Google", "Chrome", "Application", "chrome.exe"));
      candidates.push(path.join(root, "Chromium", "Application", "chrome.exe"));
      candidates.push(path.join(root, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"));
    }
  } else if (process.platform === "darwin") {
    candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    candidates.push("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge");
    candidates.push("/Applications/Chromium.app/Contents/MacOS/Chromium");
  } else {
    for (const n of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
      for (const d of ["/usr/bin", "/usr/local/bin", "/snap/bin"]) candidates.push(path.join(d, n));
    }
  }
  return candidates.find(c => c && fs.existsSync(c)) || null;
}

// ---- CDP -------------------------------------------------------------------

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener("message", ev => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8"));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const h of this.handlers.get(msg.method) || []) h(msg.params);
      }
    });
    ws.addEventListener("close", () => {
      for (const { reject } of this.pending.values()) reject(new Error("The game window closed."));
      this.pending.clear();
      this.closed = true;
    });
  }
  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => resolve(new Cdp(ws)));
      ws.addEventListener("error", () => reject(new Error(`Cannot connect to ${url}`)));
    });
  }
  send(method, params = {}) {
    if (this.closed) return Promise.reject(new Error("The game window closed."));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function waitForTarget(port, wanted, deadline) {
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const list = await getJson(`http://127.0.0.1:${port}/json/list`);
      const page = list.find(t => t.type === "page" && wanted(t)) || null;
      if (page && page.webSocketDebuggerUrl) return page;
    } catch (e) {
      lastErr = e;
    }
    await sleep(200);
  }
  throw new RmmzError(`The game did not expose a debuggable page on port ${port} in time${lastErr ? ` (${lastErr.message})` : ""}.`);
}

// ---- in-page helpers --------------------------------------------------------

const STATE_EXPR = `(() => {
  const sm = window.SceneManager;
  const s = sm && sm._scene;
  const ep = document.getElementById("errorPrinter");
  const err = ep && ep.innerHTML ? (ep.innerText || ep.textContent || "").trim() : null;
  let map = 0, busy = false, transferring = false, interp = false;
  try { map = window.$gameMap ? $gameMap.mapId() : 0; } catch (e) {}
  try { busy = window.$gameMessage ? $gameMessage.isBusy() : false; } catch (e) {}
  try { transferring = window.$gamePlayer ? $gamePlayer.isTransferring() : false; } catch (e) {}
  try { interp = window.$gameMap ? $gameMap.isEventRunning() : false; } catch (e) {}
  return JSON.stringify({
    scene: s ? s.constructor.name : null,
    active: !!(s && s._active) && !(sm && sm._nextScene),
    error: err, mapId: map, messageBusy: busy, transferring, eventRunning: interp,
    frame: window.Graphics ? Graphics.frameCount : 0,
    // MZ halts the game loop whenever it prints to the error screen (crash or "Failed to load").
    stopped: !!err,
  });
})()`;

const KEYS = {
  ok: ["Enter", 13], enter: ["Enter", 13], cancel: ["Escape", 27], escape: ["Escape", 27], shift: ["Shift", 16],
  up: ["ArrowUp", 38], down: ["ArrowDown", 40], left: ["ArrowLeft", 37], right: ["ArrowRight", 39],
  pageup: ["PageUp", 33], pagedown: ["PageDown", 34], tab: ["Tab", 9], control: ["Control", 17],
};

/**
 * A live game session.
 *   const s = await Session.start(project, opts); ... await s.close();
 */
export class Session {
  static async start(project, opts = {}) {
    if (typeof WebSocket === "undefined") throw new RmmzError("Playtest needs Node.js 22 or newer (built-in WebSocket).");
    const s = new Session(project, opts);
    try {
      await s._launch();
    } catch (e) {
      await s.close();
      throw e;
    }
    return s;
  }

  constructor(project, opts) {
    this.project = project;
    this.opts = { timeout: 60000, width: 816, height: 624, ...opts };
    this.errors = [];
    this.warnings = [];
    this.console = [];
    this._seen = new Set();
  }

  _problem(list, type, message, extra = {}) {
    const key = type + "|" + message;
    if (this._seen.has(key)) return;
    this._seen.add(key);
    list.push({ type, message, ...(this.context ? { context: this.context } : {}), ...extra });
  }

  async _launch() {
    const { opts, project } = this;
    let runner = opts.runner || "auto";
    const nw = runner !== "browser" ? findNwjs(opts.nwjs) : null;
    const browser = runner !== "nwjs" ? findBrowser(opts.browser) : null;
    if (runner === "auto") runner = nw ? "nwjs" : "browser";
    if (runner === "nwjs" && !nw) throw new RmmzError("NW.js not found. Pass --nwjs <path to nw.exe> (it ships in the RPG Maker MZ install folder under nwjs-win) or set RMMZ_NWJS, or use --runner browser.");
    if (runner === "browser" && !browser) throw new RmmzError("No Chromium-family browser found. Pass --browser <path to chrome/msedge> or set RMMZ_BROWSER.");
    this.runner = runner;

    this.profile = fs.mkdtempSync(path.join(os.tmpdir(), "rmmz-playtest-"));
    const port = await freePort();
    const deadline = Date.now() + opts.timeout;
    let url = null;
    let args;
    if (runner === "nwjs") {
      this.exe = nw;
      // "test" follows the app path as the editor passes it. NW.js also hands the game the
      // switches that precede it, so Utils.isOptionValid("test") can still be false here.
      // silent unless asked: a test run should not play the game's music on the user's speakers
      args = [...(opts.sound ? [] : ["--mute-audio"]), `--remote-debugging-port=${port}`, `--user-data-dir=${this.profile}`, project.root, "test"];
    } else {
      this.exe = browser;
      this.server = await serveProject(project.root);
      url = `http://127.0.0.1:${this.server.port}/index.html?test`;
      args = [
        opts.headed ? "--new-window" : "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${this.profile}`,
        "--no-first-run", "--no-default-browser-check", "--disable-extensions", ...(opts.sound ? [] : ["--mute-audio"]),
        "--autoplay-policy=no-user-gesture-required", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist",
        `--window-size=${opts.width},${opts.height}`, "about:blank",
      ];
    }
    this.child = spawn(this.exe, args, { stdio: "ignore", windowsHide: false });
    this.child.on("exit", () => (this.exited = true));
    this.child.on("error", e => (this.spawnError = e));

    const target = await waitForTarget(port, t => (runner === "nwjs" ? /index\.html/.test(t.url) : true), deadline);
    if (this.spawnError) throw new RmmzError(`Cannot start ${this.exe}: ${this.spawnError.message}`);
    const cdp = (this.cdp = await Cdp.connect(target.webSocketDebuggerUrl));

    cdp.on("Runtime.exceptionThrown", p => {
      const d = p.exceptionDetails || {};
      const ex = d.exception || {};
      const text = ex.description || (ex.value !== undefined ? String(ex.value) : d.text) || "Uncaught exception";
      const where = d.url ? ` (${this._rel(d.url)}:${d.lineNumber + 1})` : "";
      this._problem(this.errors, "exception", text.split("\n").slice(0, 6).join("\n") + where);
    });
    cdp.on("Runtime.consoleAPICalled", p => {
      const text = (p.args || []).map(a => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(" ");
      this.console.push(`[${p.type}] ${text}`);
      if (p.type === "error" || p.type === "assert") this._problem(this.errors, "console.error", text.slice(0, 600));
      else if (p.type === "warning") this._problem(this.warnings, "console.warn", text.slice(0, 600));
    });
    cdp.on("Log.entryAdded", p => {
      const e = p.entry || {};
      if (e.level !== "error") return;
      const text = `${e.text}${e.url ? ` — ${this._rel(e.url)}` : ""}`;
      if (/favicon\.ico/.test(text)) return;
      this._problem(this.errors, "browser", text.slice(0, 600));
    });

    await cdp.send("Runtime.enable");
    await cdp.send("Log.enable");
    await cdp.send("Page.enable");
    // SceneManager only updates the scene while document.hasFocus() is true.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.addEventListener("load", () => { try { if (window.SceneManager) SceneManager.isGameActive = () => true; } catch (e) {} });`,
    });
    if (runner === "nwjs") await cdp.send("Page.reload", { ignoreCache: true });
    else await cdp.send("Page.navigate", { url });
    this.bootStarted = Date.now();
  }

  _rel(url) {
    return String(url).replace(/^https?:\/\/127\.0\.0\.1:\d+\//, "").replace(/^chrome-extension:\/\/[a-z]+\//, "").replace(/^file:\/\/\/?/, "");
  }

  /** Evaluate JavaScript in the game page; returns the JSON-serialisable result. */
  async eval(expression, { awaitPromise = true } = {}) {
    const r = await this.cdp.send("Runtime.evaluate", { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) {
      const ex = r.exceptionDetails.exception || {};
      throw new RmmzError(`Evaluation failed: ${ex.description || r.exceptionDetails.text}`);
    }
    return r.result ? r.result.value : undefined;
  }

  async state() {
    const s = JSON.parse(await this.eval(STATE_EXPR, { awaitPromise: false }));
    if (s.error) this._problem(this.errors, "error-screen", s.error.replace(/\s*\n\s*/g, " — "));
    return s;
  }

  /** Poll until predicate(state) is true. A fatal error screen ends the wait early. */
  async waitFor(predicate, what, timeout = this.opts.timeout) {
    const deadline = Date.now() + timeout;
    let s = null;
    while (Date.now() < deadline) {
      if (this.exited) throw new RmmzError(`The game process exited while waiting for ${what}.`);
      try {
        s = await this.state();
      } catch (e) {
        if (this.cdp.closed) throw new RmmzError(`The game window closed while waiting for ${what}.`);
        s = null; // page is navigating
      }
      if (s) {
        if (predicate(s)) return s;
        if (s.error && s.stopped) return s;
      }
      await sleep(100);
    }
    this._problem(this.errors, "timeout", `Timed out after ${Math.round(timeout / 1000)}s waiting for ${what}. Last state: ${s ? `scene ${s.scene}, active ${s.active}, map ${s.mapId}` : "page not responding"}.`);
    return s;
  }

  async waitBoot() {
    const s = await this.waitFor(st => st.active && ["Scene_Title", "Scene_Map", "Scene_Battle", "Scene_Gameover"].includes(st.scene), "the title screen");
    this.bootMs = Date.now() - this.bootStarted;
    await this.eval("try { SceneManager.isGameActive = () => true; } catch (e) {}", { awaitPromise: false }).catch(() => {});
    if (!this.opts.allowSave) await this.blockSaves();
    return s;
  }

  /**
   * Stop the game from writing to storage. Autosave fires on every map transfer
   * when the project enables it, and with the NW.js runner that would overwrite
   * the developer's real autosave slot in save/. Saves, global info and config
   * all go through StorageManager.saveObject, so one override covers them.
   */
  async blockSaves() {
    await this.eval(`(() => {
      if (!window.StorageManager || window.__rmmzSaveGuard) return;
      // Saves go to memory instead of disk: the game's own save and load code runs
      // (serialisation included), the developer's save files are never touched.
      const guard = window.__rmmzSaveGuard = { blocked: 0, mem: {} };
      const realLoad = StorageManager.loadObject.bind(StorageManager);
      const realExists = StorageManager.exists.bind(StorageManager);
      StorageManager.saveObject = function(saveName, object) {
        guard.blocked++;
        return this.objectToJson(object).then(json => { guard.mem[saveName] = json; });
      };
      StorageManager.loadObject = function(saveName) {
        return saveName in guard.mem ? this.jsonToObject(guard.mem[saveName]) : realLoad(saveName);
      };
      StorageManager.exists = function(saveName) { return saveName in guard.mem || realExists(saveName); };
      StorageManager.remove = function(saveName) { guard.blocked++; delete guard.mem[saveName]; };
    })()`, { awaitPromise: false }).catch(() => {});
  }

  async savesBlocked() {
    return this.eval("window.__rmmzSaveGuard ? window.__rmmzSaveGuard.blocked : 0", { awaitPromise: false }).catch(() => 0);
  }

  async waitFrames(frames) {
    const start = (await this.state()).frame;
    const deadline = Date.now() + Math.max(5000, frames * 100);
    while (Date.now() < deadline) {
      const s = await this.state();
      if (s.frame - start >= frames || (s.error && s.stopped)) return s;
      await sleep(50);
    }
    return this.state();
  }

  async newGame() {
    await this.eval(`DataManager.setupNewGame(); SceneManager.goto(Scene_Map); true`, { awaitPromise: false });
    return this.waitFor(s => s.scene === "Scene_Map" && s.active && !s.transferring, "the starting map");
  }

  async transfer(mapId, x = 0, y = 0) {
    const before = await this.state();
    if (before.scene !== "Scene_Map") await this.newGame();
    await this.eval(`$gamePlayer.reserveTransfer(${Number(mapId)}, ${Number(x)}, ${Number(y)}, 2, 2); true`, { awaitPromise: false });
    return this.waitFor(s => s.scene === "Scene_Map" && s.active && s.mapId === Number(mapId) && !s.transferring, `map ${mapId}`, Math.min(this.opts.timeout, 30000));
  }

  async press(key) {
    const k = KEYS[String(key).toLowerCase()];
    if (!k) throw new RmmzError(`Unknown key "${key}". Use: ${Object.keys(KEYS).join(", ")}.`);
    const base = { key: k[0], code: k[0], windowsVirtualKeyCode: k[1], nativeVirtualKeyCode: k[1] };
    await this.cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await this.waitFrames(3);
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    await this.waitFrames(3);
  }

  /** Press OK until no message window is waiting (bounded). Returns presses used. */
  async advanceMessages(max = 200) {
    let n = 0;
    for (; n < max; n++) {
      const s = await this.state();
      if (!s.messageBusy || (s.error && s.stopped)) break;
      await this.press("ok");
      await this.waitFrames(8);
    }
    return n;
  }

  async screenshot(file) {
    const r = await this.cdp.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    return file;
  }

  async close() {
    if (this.cdp) this.cdp.close();
    if (this.child && !this.exited) {
      try {
        this.child.kill();
      } catch {
        /* already gone */
      }
      for (let i = 0; i < 30 && !this.exited; i++) await sleep(100);
    }
    if (this.server) {
      for (const m of this.server.missing) {
        if (/^(save\/|favicon)/.test(m)) continue;
        this._problem(this.errors, "missing-file", `The game requested ${m}, which does not exist.`);
      }
      await this.server.close();
    }
    if (this.profile) {
      for (let i = 0; i < 5; i++) {
        try {
          fs.rmSync(this.profile, { recursive: true, force: true });
          break;
        } catch {
          await sleep(300);
        }
      }
    }
  }
}

/**
 * One-shot scripted run used by `rmmz playtest`.
 * steps: { newGame, map: [id,x,y], tour, commonEvent, advance, wait, eval, screenshot, shotsDir }
 */
export async function runPlaytest(project, opts = {}) {
  if (!opts.browser && !fs.existsSync(project.path("package.json"))) throw new RmmzError("There is no package.json in the project folder, so NW.js cannot start the game. `rmmz fix` writes the standard one.");
  for (const rel of ["index.html", path.join("js", "main.js"), path.join("js", "rmmz_core.js")]) {
    if (!fs.existsSync(project.path(rel))) {
      throw new RmmzError(`Cannot playtest: ${rel.replace(/\\/g, "/")} is missing, so this folder is not a runnable MZ game (data-only copy, or an MV project).`);
    }
  }
  const session = await Session.start(project, opts);
  const report = { ok: false, runner: null, scene: null, mapId: 0, bootMs: null, errors: [], warnings: [], steps: [] };
  try {
    report.runner = session.runner;
    let s = await session.waitBoot();
    report.bootMs = session.bootMs;
    report.steps.push({ step: "boot", scene: s?.scene ?? null, ms: session.bootMs });
    const fatal = () => session.errors.some(e => e.type === "error-screen" || e.type === "timeout");

    if (!fatal() && (opts.newGame || opts.map || opts.tour || opts.commonEvent)) {
      s = await session.newGame();
      report.steps.push({ step: "new-game", scene: s?.scene, mapId: s?.mapId });
      await session.waitFrames(opts.settle ?? 30);
    }
    if (!fatal() && opts.map) {
      const [id, x = 0, y = 0] = opts.map;
      session.context = `map ${id}`;
      // The start map's opening cutscene would otherwise still be running (faded
      // screen, open message) on top of the map we came to look at.
      const reset = `try { $gameMessage.clear(); $gameMap._interpreter.clear(); $gameScreen.clear(); } catch (e) {} true`;
      if (!opts.keepIntro) await session.eval(reset, { awaitPromise: false }).catch(() => {});
      s = await session.transfer(id, x, y);
      // ...and it may have restarted in the frames before the transfer took effect.
      const settleIntro = `try { $gameMap._interpreter.clear(); const w = SceneManager._scene && SceneManager._scene._messageWindow; if (w && w.terminateMessage) w.terminateMessage(); $gameMessage.clear(); $gameScreen.clearFade(); $gameScreen.clearTone(); $gameScreen.clearPictures(); } catch (e) {} true`;
      if (!opts.keepIntro) await session.eval(settleIntro, { awaitPromise: false }).catch(() => {});
      await session.waitFrames(opts.settle ?? 30);
      if (opts.advance) await session.advanceMessages();
      report.steps.push({ step: "map", mapId: s?.mapId, x, y });
      session.context = null;
    }
    if (!fatal() && opts.tour) {
      const infos = project.mapInfos();
      const ids = (Array.isArray(opts.tour) ? opts.tour : project.mapIds()).filter(id => infos[id]);
      for (const id of ids) {
        session.context = `map ${id} "${infos[id].name}"`;
        const before = session.errors.length;
        // A previous map's autorun may have left a message or event running.
        await session.eval(`try { $gameMessage.clear(); $gameMap._interpreter.clear(); $gameScreen.clear(); } catch (e) {} true`, { awaitPromise: false }).catch(() => {});
        s = await session.transfer(id, 0, 0);
        await session.waitFrames(opts.settle ?? 30);
        if (opts.advance) await session.advanceMessages(30);
        let shot = null;
        if (opts.shotsDir) shot = await session.screenshot(path.join(opts.shotsDir, `map${String(id).padStart(3, "0")}.png`)).catch(() => null);
        s = await session.state();
        report.steps.push({ step: "tour", mapId: id, name: infos[id].name, ok: session.errors.length === before && s.mapId === id, landedOn: s.mapId, ...(shot ? { screenshot: shot } : {}) });
        if (s.error && s.stopped) break; // the engine halted; nothing after this is meaningful
      }
      session.context = null;
    }
    if (!fatal() && opts.commonEvent) {
      session.context = `common event ${opts.commonEvent}`;
      await session.eval(`$gameTemp.reserveCommonEvent(${Number(opts.commonEvent)}); true`, { awaitPromise: false });
      await session.waitFrames(opts.settle ?? 30);
      if (opts.advance) await session.advanceMessages();
      await session.waitFor(st => !st.eventRunning || st.messageBusy, "the common event to finish", 15000);
      report.steps.push({ step: "common-event", id: opts.commonEvent });
      session.context = null;
    }
    if (!fatal() && opts.wait) await session.waitFrames(opts.wait);
    if (!fatal() && opts.eval) {
      try {
        report.result = await session.eval(opts.eval);
      } catch (e) {
        session._problem(session.errors, "eval", e.message);
      }
      await session.waitFrames(5);
    }
    if (opts.screenshot) report.screenshot = await session.screenshot(opts.screenshot).catch(e => (session._problem(session.warnings, "screenshot", e.message), null));
    if (opts.ui) {
      const { uiGallery } = await import("./runtime.mjs");
      report.ui = await uiGallery(session, opts.ui, { troop: opts.uiTroop, scenes: opts.uiScenes }).catch(e => (session._problem(session.warnings, "ui", e.message), null));
    }
    if (opts.wholeMap) {
      const { screenshotWholeMap } = await import("./runtime.mjs");
      report.wholeMap = await screenshotWholeMap(session, opts.wholeMap).catch(e => (session._problem(session.warnings, "whole-map", e.message), null));
    }
    s = await session.state().catch(() => s);
    report.savesBlocked = await session.savesBlocked();
    report.scene = s?.scene ?? null;
    report.mapId = s?.mapId ?? 0;
  } finally {
    await session.close();
    report.errors = session.errors;
    report.warnings = session.warnings;
    report.console = session.console.slice(-40);
    report.ok = report.errors.length === 0;
  }
  return report;
}
