# Checking behaviour: trace and playtest

Two tools, from cheap to faithful:

- `rmmz trace` simulates one event's command list against a state you describe. No
  engine, instant, works on any copy of the data. It follows flow and game state only.
- `rmmz playtest` starts the real game, attaches to it over the Chrome DevTools
  Protocol, drives it, and reports errors. Needs Node.js 22+ and a runnable project.

## rmmz trace

```
rmmz trace 4 2                               talk to map 4 event 2 with everything OFF / zero
rmmz trace 4 2 --item 5=1 --times 2          party holds item 5; interact twice
rmmz trace 4 2 --switch 12=on --var 7=3 --self A --gold 300 --choice 1
rmmz trace ce 3 --var 8=2,9=5                a common event
```

```
Map 4 event #2 "Blacksmith"
Interaction 1: page 1 (Action Button)
  @000 branch If Party has Item #5 "Rusty Key" -> yes
  @001 text   Blacksmith: That's the key I lost!
  @004 state  Item #5 "Rusty Key" - 1 => now 0
  @005 state  Gold + 200 => gold 200
  @008 state  Self Switch A = ON
Interaction 2: page 2 (Action Button)
  @000 text   Blacksmith: Thanks again.
Afterwards: page 2 is active.
State changes:
  Self Switch A of map 4 event #2: OFF -> ON
  ...
```

- The page is chosen the way the engine does (last page whose conditions hold) unless
  `--page n` forces one; `--times N` interacts repeatedly, re-choosing the page each time.
- State options: `--switch id=on|off,...`, `--var id=n,...`, `--self A,B`,
  `--item id=n`, `--weapon id=n`, `--armor id=n`, `--gold n`, `--party 1,2`.
- Decisions: `--choice 0,1,cancel` (consumed in order; the default choice otherwise),
  `--input n` for Input Number, `--battle win|escape|lose`.
- It executes: messages, choices, conditional branches on switches, variables, self
  switches, gold, items/weapons/armors and party membership, loops, labels, common event
  calls, switch/variable/self-switch/gold/inventory/party changes, battle result branches.
- It only lists: movement, pictures, audio, waits, transfers (the event keeps running
  after one, as in the engine). It marks as `NOT SIMULATED`: Script commands, plugin
  commands, script-based conditions and operands. Random operands use their minimum.
- An event that never finishes with the given state is reported as an infinite loop.

Trace every outcome you built: each choice, has-item and has-not, first and second
interaction. Then say in your report that this was a simulation.

## When the game cannot be run

`rmmz info` says when `index.html` or the engine scripts are missing (a data-only copy,
a repository that ignores `js/`). Then: validate, trace the events you touched, lint the
plugins, and report runtime behaviour as untested with a short list of what the user
should try in the editor's playtest. Do not write your own interpreter or engine stubs;
that is what `trace` is for, and stubs only confirm your own assumptions.

## rmmz playtest

## What it reports

- **exception** — an uncaught JavaScript error, with file and line (plugin bugs, script
  commands that throw, broken formulas in scripts).
- **error-screen** — the text of the engine's own error screen: crashes it caught, and
  `Failed to load: img/...` for a missing asset. The game loop is halted at that point.
- **console.error** / **browser** — errors logged to the console, failed network requests.
- **missing-file** (browser runner) — every file the game asked for that does not exist.
- **timeout** — the expected scene never became active (a boot hang, an endless loading
  screen, a transfer that never completed).

Exit status is 0 when there are no errors, 1 otherwise. `--json` gives the full report:
`{ ok, runner, bootMs, scene, mapId, steps, errors, warnings, result, savesBlocked, console }`.

## Options

| Option | Effect |
|---|---|
| (none) | Boot and wait for the title screen (or the map, if a plugin skips the title) |
| `--new-game` | Then start a new game and wait for the start map |
| `--map id[,x,y]` | New game, then transfer the player to that map (default 0,0) |
| `--tour` | New game, then visit every map in turn. `--maps 3,4,7` limits the list. `--shots <dir>` saves `mapNNN.png` for each |
| `--common-event id` | New game, then run a common event |
| `--advance` | Press OK through message windows that appear during the steps above |
| `--wait frames` | Let the game run for N more frames (60 = 1 second) |
| `--settle frames` | Frames to wait after each map load (default 30) |
| `--eval "js"` / `--eval-file f.js` | Evaluate an expression in the game and print its JSON-serialisable result. Promises are awaited |
| `--screenshot file.png` | Capture the game canvas at the end |
| `--runner auto\|nwjs\|browser` | Pick the runtime (default auto) |
| `--nwjs path`, `--browser path` | Explicit executables (or env `RMMZ_NWJS`, `RMMZ_BROWSER`) |
| `--headed` | Browser runner: show the window instead of running headless |
| `--timeout sec` | Per-wait timeout (default 60) |
| `--allow-save` | Let the game write save files (blocked by default, see Runners) |

Steps run in the order of the table. Anything not covered is a few lines of `--eval`.

## Runners

- **nwjs** — the NW.js shipped inside the RPG Maker MZ install (`nwjs-win/nw.exe`,
  `nwjs-mac/...`), launched exactly like the editor's playtest (`<project> test`). Full
  fidelity: Node APIs work, saves go to the project's `save/` folder, `$gameTemp.isPlaytest()`
  is true. A game window opens for the duration. Found automatically in the usual Steam
  and standalone locations; otherwise pass `--nwjs`.
- **browser** — Edge/Chrome/Chromium headless against a local static server
  (`index.html?test`), like a web deployment. No window. Plugins that call Node's
  `require` (file access, some compatibility layers) fail here with
  `require is not defined`: that is a true statement about the web build, and a reason
  to use the nwjs runner for desktop-only games.

**Saves are blocked by default.** A project with autosave on (`System.optAutosave`)
saves on every map transfer, and with the nwjs runner that would overwrite the
developer's real autosave slot in `save/`. So after boot the playtest replaces
`StorageManager.saveObject` with a no-op: saves, the global save index and config are
not written, and the report says how many writes were blocked. In-game save screens
appear to succeed but nothing reaches disk. Pass `--allow-save` only when the point of
the test is saving and loading, and tell the user first: with the nwjs runner it writes
into the project's `save/` folder.

## Scripted checks with `--eval`

The expression runs in the game page after the earlier steps, so every engine global is
available. Return something JSON-serialisable.

```
rmmz playtest --new-game --eval "({ map: $gameMap.mapId(), party: $gameParty.members().map(a => a.name()), gold: $gameParty.gold() })"

rmmz playtest --map 4,12,8 --eval "$gameMap.event(3).start(); new Promise(r => setTimeout(() => r($gameMessage.allText()), 500))"

rmmz playtest --new-game --eval "PluginManager.callCommand($gameMap._interpreter, 'QuestLog', 'add', {questId:'1'}); $gameSystem._quests"

rmmz playtest --new-game --eval-file check.js --json
```

A check file is an expression; wrap multi-step logic in an async IIFE:

```js
(async () => {
  const frames = n => new Promise(r => { const end = Graphics.frameCount + n; const t = setInterval(() => { if (Graphics.frameCount >= end) { clearInterval(t); r(); } }, 16); });
  $gameSwitches.setValue(12, true);
  $gamePlayer.reserveTransfer(4, 12, 8, 2, 2);
  await frames(90);
  const ev = $gameMap.event(3);
  return { page: ev.findProperPageIndex() + 1, erased: ev._erased, x: ev.x, y: ev.y };
})()
```

Handy probes: `$gameMap.event(id).findProperPageIndex()` (which page is active, 0-based,
-1 none), `$gameMessage.allText()`, `$gameMap.isEventRunning()`,
`$gameSwitches.value(n)`, `$gameVariables.value(n)`, `$gameParty.hasItem($dataItems[n])`,
`SceneManager._scene.constructor.name`, `$gamePlayer.canPass(x, y, d)`.

## Reading the result

- A clean `--tour` means every map loads with its tileset, parallax, events' graphics
  and autorun/parallel events for at least `--settle` frames. It does not mean events
  that need a button press work; run those with `--eval` or by hand.
- Autorun events run during the tour. With `--advance` their messages are clicked
  through; without it, a map whose autorun opens a message still counts as loaded.
- An autorun cutscene that transfers the player makes that map report
  `FAILED (ended on map N)`. That is information, not necessarily a bug.
- Look at the screenshots. Black screens, missing tiles and misplaced events do not
  raise errors.
- When the report shows a plugin error you did not cause, say so and name the plugin;
  do not patch third-party plugins unless asked.

## Limits

- It cannot judge fun, pacing or whether a puzzle is solvable.
- Battles are not played automatically. `--eval "BattleManager.setup(troopId, true, false); SceneManager.push(Scene_Battle)"`
  followed by `--wait` at least proves a troop loads.
- Audio is not verified beyond "the file exists and decodes without a logged error".
- The editor's Battle Test and Event Test use temporary `Test_*.json` files written by
  the editor and are not reproduced.
