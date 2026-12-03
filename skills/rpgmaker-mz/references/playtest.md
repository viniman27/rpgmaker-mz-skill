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

Boots the game, optionally starts a new game and goes somewhere, and reports what a
tester would hit. Use it after any change that runs: a new plugin, a new map, a
reordered plugin list.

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

The game always runs **muted**: a test must not play music on the user's speakers.
`--sound` turns audio on for the rare case of listening to a cue.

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

A whole-map picture waits for the map's own tint, fade and weather to settle before it
starts capturing; if a map sets its mood later than that (a parallel event with waits),
add `--settle <frames>`.

**Saves never reach the disk by default.** A project with autosave on
(`System.optAutosave`) saves on every map transfer, and with the nwjs runner that would
overwrite the developer's real autosave slot in `save/`. So after boot the playtest
redirects `StorageManager` to memory: the game's own save and load code runs,
serialisation included, and saving then loading works within the session (that is what
the `saveLoad` step uses), but no file is written. Existing save files can still be
read. Pass `--allow-save` only when real save files are the point, and tell the user
first: with the nwjs runner it writes into the project's `save/` folder.

## Scripted runs with `--script`

`rmmz playtest --script steps.json` starts a new game and runs a list of steps in the
real engine, printing everything that was said and failing on any unmet expectation.
This is the way to test a quest, a branch of dialogue or a door after changing it.

```json
[
  { "transfer": [4, 10, 7], "note": "the smithy" },
  { "interact": 2 },
  { "expect": { "text": "looking for my key", "item": { "5": 0 }, "eventPage": [[2, 1]] } },
  { "set": { "item": { "5": 1 } } },
  { "interact": 2, "choices": [0] },
  { "expect": { "item": { "5": 0 }, "gold": 200, "switch": { "12": true }, "eventPage": [[2, 2]] } },
  { "interact": 2 },
  { "expect": { "text": "Thanks again", "noText": "looking for" } },
  { "screenshot": "smithy.png" }
]
```

```
ok    1. transfer — the smithy
ok    2. interact (page 1)
        Blacksmith: I'm looking for my key.
ok    3. expect
ok    4. set
ok    5. interact (page 1)
        Blacksmith: That's it! Will you sell it?
        choice ["Yes","No"] -> #0 "Yes"
        Blacksmith: Take this for your trouble.
ok    6. expect
...
PASS
```

| Step | What it does |
|---|---|
| `{ "transfer": [mapId, x, y] }` | Move the player. Whatever autorun events the destination has are played out and transcribed, as a player arriving would see them. `"choices"` answers their choices |
| `{ "set": {...} }` | Set state directly: `switch`, `variable`, `item`, `weapon`, `armor` (id -> amount held), `gold`, `selfSwitch` `[[mapId, eventId, "A", true]]`, `party` `[actorIds]` |
| `{ "interact": eventId or "event name", "choices": [0, 1], "inputs": [5] }` | **The real test.** Walk to the event the way a player would (onto it, next to it, or across a counter), face it, press OK, then play it out: every message is recorded and confirmed, choices are answered from the list in order (the default choice when the list runs out, `"cancel"` to cancel), number inputs from `inputs`. Fails, saying what it tried, when no reachable spot triggers the event |
| `{ "talk": eventId, "choices": [...] }` | Start the event's active page directly, wherever the player is, and play it out. Tests the logic only; it passes even when a player could never reach or trigger the event |
| `{ "commonEvent": id, "choices": [...] }` | Run a common event the same way |
| `{ "battle": troopId, "expect": "win" }` | Fight that troop with every actor on auto-battle. Reports the outcome (win, escape, lose, game over), the number of turns and the party's HP afterwards; `expect` makes it an assertion. `"canEscape": true`, `"maxTurns"`, `"timeout"` (seconds) |
| `{ "saveLoad": 1 }` | Save to that slot and load it back through the game's own save code, then continue. State that does not survive (plugin data kept outside the saved objects, class instances that cannot be restored) shows up in the `expect` that follows |
| `{ "walk": [x, y] }` | Walk to that tile along a route found with the game's own collision (pixel steps under a pixel-movement plugin). Fails when there is no route. Touch events on the way trigger for real and are played out |
| `{ "scene": "menu" }` | Open a screen and wait until it is drawn: `map` (close everything), `menu`, `item`, `skill`, `equip`, `status`, `options`, `save`, `load`, `shop`, `name`, `battle` (`"troop": id`), `gameover`, `title`, or any `Scene_*` class name. Then `press` keys in it, `screenshot` it, `expect` `{ "scene": ... }` |
| `{ "show": { "text": "...", "name": "...", "choices": [...] } }` | Put a message on screen and leave it there (for a picture); a `press` `ok` dismisses it |
| `{ "press": "ok" }` | One short key tap (about 3 frames): ok, cancel, shift, up, down, left, right, pageup, pagedown. A direction tap moves one step, which is a few pixels under pixel movement; use `walk` / `interact` to get somewhere |
| `{ "advance": true, "choices": [...] }` | Play out whatever is currently running |
| `{ "wait": frames }` | Let the game run |
| `{ "expect": {...} }` | Assert. `switch`, `variable`, `item`, `weapon`, `armor`, `gold`, `map`, `scene`, `position` `[x, y]`, `party`, `selfSwitch` `[[m, e, "A", true]]`, `eventPage` `[[eventId, page]]` (which page is active; 0 = none), `text` / `noText` (substring, or a list, shown or not shown since the previous text expectation), `eval` (a JavaScript expression that must be truthy) |
| `{ "screenshot": "file.png" }` | Relative to the script file |
| `{ "wholeMap": "file.png" }` | The entire current map as the player sees it, in the state the script has reached (night set by the clock, a door already opened). The camera returns to the player afterwards. Windows (a HUD) are hidden and the screen tone is held still while the screens are taken |
| `{ "ui": "dir" }` | The picture of every standard screen (`--ui`), with the party, items and state the script has set |
| `{ "eval": "js" }` | Evaluate and print |

Any step may carry a `"note"`. The run stops at the first step that errors (later steps
would start from an unknown state); failed expectations are reported and the run
continues. Exit status is 1 on any failure.

Prefer `interact` over `talk`. A quest whose NPC sits on a blocked tile, behind
furniture or outside a plugin's interaction range passes every `talk` and is still
unplayable; `interact` is what proves a player can do it. Use `talk` for quick logic
checks and for events that are meant to be started by other means.

The run begins on the game's start map with a new game. That map's own opening
autorun is cleared before your first step; if it is triggered again by state (a switch,
a self switch), set that state in a first `set` step, as the game would have by then.

Write the script from the design, not from the implementation: what the player should
be able to do and what should be true afterwards. Cover each branch (has the item, has
not; each choice; the second visit). Keep scripts next to your other working files, not
in the game folder.

## Real collision: `rmmz map check <id> --runtime`

The static check reads tileset flags. Projects with pixel-movement or collision-map
plugins decide collision somewhere else entirely, and events block too. `--runtime`
boots the game, goes to the map and searches from the entry points with the game's own
collision:

- on a stock engine, `Game_Player.canPass` for every tile and direction;
- with a pixel-movement plugin (one that provides `canPixelPass`), a flood fill in the
  plugin's own pixel steps with the player's real collider. (There, `canPass` only
  tests a step of a few pixels and says yes almost everywhere, so it is not used.)

It reports how many tiles differ from the static view; when that is not zero the game
decides collision differently and this is the view to trust. Reaching a tile next to an
event does not prove the event can be triggered from there (interaction ranges and
plugin colliders differ): that is what the `interact` step is for.

## The whole map as the player sees it

`rmmz playtest --map <id> --whole-map out.png` scrolls the running game screen by screen
and stitches one picture of the entire map with the player, the map-name banner and the
touch menu button hidden. Unlike `rmmz map render`, it shows screen tint, weather,
additive glows, pictures and anything a plugin draws: it is the picture to judge a
finished map by, and the one to show the user.

## Every screen of the interface

`rmmz playtest --ui shots/ [--map id] [--troop id] [--scenes Scene_A,Scene_B]` saves one
picture per standard screen: map, message, choices, menu, items, skills, equipment,
status, options, save, shop, battle, game over and title, plus a plugin's own scenes.
Use it before and after any change to windows, fonts, colours or menus
(`interface.md`).

## Measuring text: `rmmz text check`

Boots the game and measures every Show Text line with the game's own message window,
font, face offset and message plugins, then lists the lines that are wider than the
text area and the messages longer than four lines. `--map 3,4` limits it. Control
codes are evaluated with new-game values, so a line with `\V[n]` or `\N[n]` is measured
with whatever those hold at the start; leave margin for long names and large numbers.

## Scripted checks with `--eval`

The expression runs in the game page after the earlier steps, so every engine global is
available. Return something JSON-serialisable.

Quote it with **single quotes**: engine globals start with `$`, and inside double quotes
bash and PowerShell both replace `$gameMap` with an empty variable before the tool sees
it (the symptom is `SyntaxError: Unexpected token '.'`). For anything longer than a
line, use `--eval-file`.

```
rmmz playtest --new-game --eval '({ map: $gameMap.mapId(), party: $gameParty.members().map(a => a.name()), gold: $gameParty.gold() })'

rmmz playtest --map 4,12,8 --eval '$gameMap.event(3).start(); new Promise(r => setTimeout(() => r($gameMessage.allText()), 500))'

rmmz playtest --new-game --eval 'PluginManager.callCommand($gameMap._interpreter, "QuestLog", "add", {questId:"1"}); $gameSystem._quests'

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
- Battles are fought on auto-battle only (`rmmz playtest --battle <troopId>`, or the
  `battle` step): that shows whether a troop is winnable by brute force and how long it
  takes, not how it plays with real tactics.
- Audio is not verified beyond "the file exists and decodes without a logged error".
- The editor's Battle Test and Event Test use temporary `Test_*.json` files written by
  the editor and are not reproduced.
