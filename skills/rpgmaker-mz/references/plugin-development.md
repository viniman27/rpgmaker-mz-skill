# Plugin development for MZ

Checked against corescript 1.10.0 (`rmmz_managers.js`, `rmmz_objects.js`,
`rmmz_scenes.js`, `rmmz_windows.js`). When unsure how something works, read the engine:
it is plain, readable JavaScript in the project's own `js/` folder, and it is the only
documentation that is never out of date. `grep -n "^Game_Party.prototype" js/rmmz_objects.js`
lists a class's methods in seconds.

## Contents

- [Workflow](#workflow)
- [Anatomy of a plugin](#anatomy-of-a-plugin)
- [Annotation reference](#annotation-reference)
- [Parameters are strings](#parameters-are-strings)
- [Plugin commands](#plugin-commands)
- [Changing engine behaviour: aliasing](#changing-engine-behaviour-aliasing)
- [Where things live](#where-things-live)
- [Save data](#save-data)
- [Notetags](#notetags)
- [Scenes and windows](#scenes-and-windows)
- [Load order and dependencies](#load-order-and-dependencies)
- [Debugging](#debugging)
- [Porting from MV](#porting-from-mv)
- [Review checklist](#review-checklist)

## Workflow

```
rmmz plugin list                               what is installed, in load order
rmmz plugin info SomePlugin --help             its commands, parameters and help text
rmmz plugin new QuestLog --desc "Quest journal." --author "You" \
     --param maxActive:number=5 --param logKey:string=pageup \
     --command "add(questId:number,silent:boolean=false)" --command clear --enable
... write the code ...
rmmz plugin lint QuestLog
rmmz plugin check QuestLog                     run its load-time code against stand-ins for the engine
rmmz plugin set QuestLog maxActive=8
rmmz playtest --new-game --eval 'PluginManager.callCommand($gameMap._interpreter, "QuestLog", "add", {questId: "1", silent: "false"}); $gameSystem.questLog()'
```

`plugin new` takes `--param name:type=default` and
`--command "name(arg:type=default, ...)"`, any number of times; `--base Other` adds a
dependency. Without `--enable` the file is created but not registered
(`rmmz plugin add <Name>` later). The scaffold gives every item a generated `@text` and
`@desc`; edit those in the file, add `@min`/`@max`/`@on`/`@off`/`@option` there, and
replace the `// TODO: implement` bodies (`plugin lint` warns while placeholders remain).

When a parameter should point at a switch or variable the plugin owns, allocate it first
(`rmmz variable new steps`) and use the id as the default or set it afterwards with
`rmmz plugin set`. An id in a typed parameter is then treated as taken by that plugin. Before writing a plugin, check whether an installed one
already does the job: stacking two plugins that override the same method is the main
source of plugin conflicts.

## Anatomy of a plugin

```js
/*:
 * @target MZ
 * @plugindesc One-line description shown in the Plugin Manager.
 * @author You
 * @url https://example.com
 *
 * @help QuestLog.js
 *
 * Free text. Explain commands, notetags and script calls here.
 *
 * @param maxActive
 * @text Max active quests
 * @type number
 * @min 1
 * @default 5
 *
 * @command add
 * @text Add quest
 * @desc Starts a quest.
 *
 * @arg questId
 * @type number
 * @default 1
 */

(() => {
    "use strict";

    const pluginName = "QuestLog";                         // = file name without .js
    const parameters = PluginManager.parameters(pluginName);
    const maxActive = Number(parameters["maxActive"] || 5);

    PluginManager.registerCommand(pluginName, "add", function(args) {
        $gameSystem.addQuest(Number(args.questId));        // `this` is the Game_Interpreter
    });

    const _Game_System_initialize = Game_System.prototype.initialize;
    Game_System.prototype.initialize = function() {
        _Game_System_initialize.apply(this, arguments);
        this._quests = [];
    };

    Game_System.prototype.addQuest = function(id) {
        if (!this._quests) this._quests = [];              // saves made before the plugin existed
        if (this._quests.length < maxActive && !this._quests.includes(id)) this._quests.push(id);
    };
})();
```

The IIFE keeps your locals out of the global scope, which every plugin shares. Anything
other plugins or script calls should reach must be put on a global on purpose
(`window.QuestLog = {...}`) or on an engine class prototype.

## Annotation reference

The editor reads the first `/*: ... */` block (and `/*:ja`, `/*:pt` ... for localized
editors; always provide the plain `/*:` one). Tags:

| Tag | Meaning |
|---|---|
| `@target MZ` | Required for MZ. Without it the editor treats the file as an MV plugin |
| `@plugindesc`, `@author`, `@url` | Shown in the Plugin Manager |
| `@help` | Everything up to the next tag; shown in the help pane |
| `@base Name` | Hard dependency; the editor errors if `Name` is missing or OFF. Repeatable |
| `@orderAfter Name` / `@orderBefore Name` | Must be listed after / before `Name` when both are present |
| `@param name` | Starts a parameter. Sub-tags below |
| `@command name` | Starts a plugin command. `@text`, `@desc`, then its `@arg` entries |
| `@arg name` | A command argument; takes the same sub-tags as `@param` |
| `@requiredAssets path` | Keeps a file when deploying with "exclude unused files" |
| `@noteParam`, `@noteDir`, `@noteType`, `@noteData`, `@noteRequire` | Declares a notetag that names an asset, for the same purpose |

Sub-tags of `@param` / `@arg`: `@text` (label), `@desc`, `@default`, `@type`, `@parent`
(nest under another param), `@min` `@max` `@decimals` (numbers), `@on` `@off` (boolean
labels), `@option` + `@value` (select/combo entries), `@dir` + `@require 1` (file).

`@type` values: `string`, `multiline_string`, `note`, `number`, `boolean`, `select`,
`combo`, `file`, `actor`, `class`, `skill`, `item`, `weapon`, `armor`, `enemy`, `troop`,
`state`, `animation`, `tileset`, `common_event`, `switch`, `variable`, and in newer
editors `location`, `map`, `icon`, `color`. Append `[]` for a list. `struct<Name>` uses a
separate block:

```js
/*~struct~Reward:
 * @param itemId
 * @type item
 * @param amount
 * @type number
 * @default 1
 */
```

Names are identifiers the code reads; `@text` is what the user sees. Renaming a `@param`
or `@command` breaks every project that already configured or calls it.

## Parameters are strings

`PluginManager.parameters(name)` returns the object stored in `js/plugins.js`, where
every value is a string:

| Declared type | Stored | Convert with |
|---|---|---|
| number, database ids | `"12"` | `Number(p.x \|\| 0)` |
| boolean | `"true"` / `"false"` | `p.x === "true"` when the default is false; `p.x !== "false"` when the default is true, so a missing value keeps the default |
| string, select, combo, file | the text | `String(p.x \|\| "")` |
| note | a JSON string literal | `JSON.parse(p.x \|\| '""')` |
| `type[]` | JSON array of strings | `JSON.parse(p.x \|\| "[]").map(Number)` |
| `struct<T>` | JSON object whose values are strings again | `JSON.parse(p.x \|\| "{}")`, then convert each field |
| `struct<T>[]` | JSON array of JSON strings | `JSON.parse(p.x \|\| "[]").map(s => JSON.parse(s))` |

`Boolean("false")` is `true` and `"5" + 1` is `"51"`: convert once at the top.
`rmmz plugin params <name>` shows a plugin's configuration fully decoded;
`rmmz plugin set <name> key=value` writes it back in the stored form.
Parameters that are missing (plugin updated, user never reopened its settings) come back
`undefined`, so always supply a fallback.

`PluginManager.parameters` lower-cases the name it looks up, and plugins are stored under
their file name: a literal name that does not match the file returns an empty object.
`document.currentScript.src` can derive the name instead, but only at load time.

## Plugin commands

```js
PluginManager.registerCommand(pluginName, "add", function(args) { ... });
```

- The event command (code 357) stores the plugin's **file name** and the `@command`
  **name**; the engine calls `"<file name>:<command>"`. A mismatch throws
  `Method QuestLog:add not found` when the event runs, not at load.
- `args` holds the `@arg` values as strings (same conversions as parameters).
- With `function`, `this` is the running `Game_Interpreter`: `this.eventId()`,
  `this.character(0)` (this event), `this.wait(60)`, `this.setWaitMode("message")`.
  With an arrow function `this` is not the interpreter.
- The command returns immediately. To make the event wait for something of your own,
  call `this.setWaitMode("myMode")` and extend `Game_Interpreter.prototype.updateWaitMode`
  to return `true` while your condition holds.
- `Game_Interpreter.prototype.pluginCommand(command, args)` is the MV mechanism. It only
  runs for the legacy "Plugin Command (MV)" event command and is deprecated in MZ.

## Changing engine behaviour: aliasing

Never edit `js/rmmz_*.js`: updates replace them and other plugins expect the originals.
Wrap the method instead:

```js
const _Scene_Map_start = Scene_Map.prototype.start;
Scene_Map.prototype.start = function() {
    _Scene_Map_start.apply(this, arguments);
    // your addition
};
```

- Call the original with `apply(this, arguments)` and return its result when it has one,
  so plugins loaded before you keep working.
- Replace a method outright only when you must change its inside, and say so in `@help`:
  it silently discards every earlier plugin's alias of that method.
- A subclass that does not define a method inherits it. Assigning
  `Window_ItemList.prototype.drawItem` affects only that class; assigning
  `Window_Selectable.prototype.drawItem` affects every subclass that does not override it.
- Add new methods and properties with a name unlikely to collide (`_questLogData`).

## Where things live

| You want to | Look at |
|---|---|
| Run code once at boot, after data is loaded | alias `Scene_Boot.prototype.start` |
| React to a new game / loaded game | `DataManager.setupNewGame`, `DataManager.extractSaveContents`, `Game_System.prototype.onAfterLoad` |
| Per-frame map logic | `Scene_Map.prototype.update`, `Game_Map.prototype.update`, `Game_Player.prototype.update` |
| Player/event movement, collisions, triggers | `Game_CharacterBase` (`canPass`, `isMapPassable`, `moveStraight`), `Game_Player` (`moveByInput`, `executeMove`, `canMove`, `isDashing`, `triggerAction`, `startMapEvent`, `performTransfer`), `Game_Event` (`start`, `refresh`, `setupPageSettings`, `meetsConditions`) |
| Each step the player takes | `Game_Player.prototype.increaseSteps` (calls `$gameParty.increaseSteps()` when on foot: `isNormal()`), `Game_Party.prototype.onPlayerWalk`, `Game_Party.prototype.steps()` |
| A switch or variable changing | `Game_Switches.prototype.onChange`, `Game_Variables.prototype.onChange` (both request a map refresh) |
| Entering a map | `Game_Map.prototype.setup`, `Scene_Map.prototype.onMapLoaded` |
| Gaining items, gold, EXP, levels | `Game_Party.prototype.gainItem`, `gainGold`, `Game_Actor.prototype.changeExp`, `levelUp` |
| Add or change an event command | `Game_Interpreter.prototype.commandNNN` |
| Battle flow | `BattleManager` (`startBattle`, `endBattle`, `processVictory`, `makeRewards`), `Game_Action` (`apply`, `makeDamageValue`, `executeDamage`), `Game_Battler` (`gainHp`, `addState`), `Game_Enemy.prototype.makeDropItems`, `Scene_Battle` |
| Stats and traits | `Game_BattlerBase` (`param`, `xparam`, `sparam`, `traits`), `Game_Actor`, `Game_Enemy` |
| Inventory, gold, party | `Game_Party` |
| Menus | `Scene_Menu`, `Window_MenuCommand.prototype.addOriginalCommands`, `Scene_Menu.prototype.createCommandWindow` |
| Title screen | `Scene_Title`, `Window_TitleCommand.prototype.makeCommandList` |
| Message window, text codes | `Window_Message`, `Window_Base.prototype.processEscapeCharacter` |
| HUD on the map | add a `Window_Base` or `Sprite` in `Scene_Map.prototype.createAllWindows` / `createSpriteset` |
| Map rendering, character sprites | `Spriteset_Map`, `Sprite_Character`, `Tilemap` |
| Images and audio | `ImageManager.loadPicture/loadSystem/loadBitmap`, `AudioManager.playSe/playBgm` |
| Input | `Input.isTriggered("ok")`, `Input.keyMapper[keyCode] = "name"`, `TouchInput` |
| Options | `ConfigManager.makeData/applyData`, `Window_Options.prototype.addGeneralOptions` |
| Save file info | `DataManager.makeSavefileInfo`, `Window_SavefileList` |

Globals: `$dataActors` ... `$dataSystem`, `$dataMap` (read-only database, shared by all
saves) and `$gameSystem`, `$gameSwitches`, `$gameVariables`, `$gameSelfSwitches`,
`$gameActors`, `$gameParty`, `$gameTroop`, `$gameMap`, `$gamePlayer`, `$gameScreen`,
`$gameTimer`, `$gameMessage`, `$gameTemp` (game state).

Useful calls: `$gameSwitches.value(id)` / `.setValue(id, bool)`, `$gameVariables.value(id)`
/ `.setValue(id, v)`, `$gameSelfSwitches.setValue([mapId, eventId, "A"], true)`,
`$gameParty.gainItem($dataItems[id], n)`, `$gameParty.gold()`, `$gameActors.actor(id)`,
`$gameParty.leader()`, `$gameMap.event(id)`, `$gameMap.mapId()`,
`$gamePlayer.reserveTransfer(mapId, x, y, dir, fadeType)`,
`$gameTemp.reserveCommonEvent(id)`, `$gameMessage.add(text)`,
`SceneManager.push(Scene_X)`, `SceneManager._scene`.

## Save data

`DataManager.makeSaveContents` saves exactly these objects: `$gameSystem`, `$gameScreen`,
`$gameTimer`, `$gameSwitches`, `$gameVariables`, `$gameSelfSwitches`, `$gameActors`,
`$gameParty`, `$gameMap`, `$gamePlayer`. Everything else (`$gameTemp`, your module-level
variables, sprites, windows) is gone after a load.

- State kept in a game variable or switch (`$gameVariables.setValue(id, n)`) is saved and
  loaded by the engine already; it needs no save code at all, and events can read it.
- Put other persistent plugin state on one of the saved objects, usually `$gameSystem`.
- Old saves do not have your property: initialize lazily, or in an alias of
  `Game_System.prototype.onAfterLoad`.
- Saves are JSON with class names recorded (`JsonEx`). Plain objects, arrays, numbers,
  strings and booleans are safe. Instances of your own class are only restored if that
  class is a global (`window.MyClass = MyClass`); functions, `Map`/`Set`, bitmaps,
  sprites and circular references to non-saved objects are not.
- Do not store `$data*` objects in save data; store their ids.
- State that applies to all saves (unlocked gallery, settings) belongs in `ConfigManager`
  or your own file through `StorageManager`, not in a save.

## Notetags

The engine parses each note into `meta` at load: `<Price:300>` gives
`obj.meta.Price === "300"`, `<Rare>` gives `obj.meta.Rare === true`. Read them where
needed: `$dataItems[id].meta`, `actor.actor().meta`, `enemy.enemy().meta`, `$dataMap.meta`,
`$gameMap.event(id).event().meta`. Values are untrimmed strings; convert them.
For multi-line or repeated tags, parse `obj.note` with your own regular expression.
An event's `meta` belongs to the event, not the page; plugins that need per-page
configuration conventionally read Comment commands at the top of the page's list.

## Scenes and windows

MZ windows take a `Rectangle`; scenes compute the rectangles.

```js
class Window_QuestList extends Window_Selectable {
    initialize(rect) {
        super.initialize(rect);
        this._data = $gameSystem._quests || [];
        this.refresh();
    }
    maxItems() { return this._data.length; }
    drawItem(index) {
        const rect = this.itemLineRect(index);
        this.drawText("Quest " + this._data[index], rect.x, rect.y, rect.width);
    }
}

class Scene_QuestLog extends Scene_MenuBase {
    create() {
        super.create();
        const rect = new Rectangle(0, this.mainAreaTop(), Graphics.boxWidth, this.mainAreaHeight());
        this._listWindow = new Window_QuestList(rect);
        this._listWindow.setHandler("cancel", this.popScene.bind(this));
        this.addWindow(this._listWindow);
        this._listWindow.activate();
        this._listWindow.select(0);
    }
}
window.Scene_QuestLog = Scene_QuestLog;   // lets events and other plugins reach it
```

Open it with `SceneManager.push(Scene_QuestLog)`. Engine classes are written in the
prototype style (`function X() { this.initialize(...arguments); }`), and ES `class`
syntax extends them fine. To add a main-menu entry: alias
`Window_MenuCommand.prototype.addOriginalCommands` (`this.addCommand("Quests", "quests", true)`)
and `Scene_Menu.prototype.createCommandWindow`
(`this._commandWindow.setHandler("quests", () => SceneManager.push(Scene_QuestLog))`).

Sizes: `Graphics.width/height` is the screen, `Graphics.boxWidth/boxHeight` the UI area;
`this.calcWindowHeight(lines, selectable)` gives a window height for N lines;
`this.mainAreaTop()`, `mainAreaHeight()`, `helpAreaHeight()`, `buttonAreaHeight()` in
`Scene_MenuBase` account for touch UI buttons.

## Load order and dependencies

Plugins execute top to bottom in the Plugin Manager list (`js/plugins.js`); only entries
with `status: true` load. When two plugins alias the same method, the later one wraps
the earlier one and runs first. So: libraries and "core" plugins first, plugins that
extend them after, compatibility patches last. Declare the relationship with `@base` and
`@orderAfter`; `rmmz plugin lint` and `rmmz validate` compare them with the real order.

`rmmz plugin move <name> --after <other>` reorders; `plugin enable|disable` toggles.
Many plugin suites document a required order (tiers); respect it and re-run
`rmmz validate` plus a playtest after any change in order.

## Debugging

- `rmmz plugin lint <name>` first: it finds syntax errors with line numbers and the
  name mismatches that otherwise only fail at runtime.
- `rmmz plugin check <name>` executes the file's top-level code with every engine global
  replaced by a stand-in. It needs no engine files and reports: an exception thrown while
  loading (with the line), `@command`s that were not registered, commands registered
  under a name other than the file's, and parameters read under a name the header does
  not declare (the classic typo that silently yields `undefined`). "Declared but not
  read while loading" is only a note: plugins that fetch parameters through a helper
  library or lazily look that way. It says nothing about what the plugin does at runtime.
- `rmmz playtest --new-game` reports uncaught exceptions with file and line, and the
  text of the engine's error screen. `--eval` runs any expression in the game.
- In a manual playtest: F8 opens DevTools (console, breakpoints), F5 reloads, F9 opens
  the switch/variable debug screen, F2 shows FPS, holding Ctrl walks through walls.
  `$gameTemp.isPlaytest()` is true there; guard debug-only code with it.
- A plugin that fails to load stops the game at boot with "Failed to load: js/plugins/X.js";
  a plugin whose top level throws shows the error and the file in the console.
- To see who else touches a method: `grep -n "Scene_Map.prototype.start" js/plugins/*.js`,
  or `rmmz plugin conflicts --all` for the whole picture: which engine methods each
  enabled plugin aliases or replaces outright, and where a replacement comes after
  another plugin's change and therefore discards it. Plugins of one suite often replace
  each other's methods on purpose; a conflict between unrelated plugins is the one to
  act on (move the replacing plugin earlier, or alias instead of replacing if it is yours).

## Porting from MV

| MV | MZ |
|---|---|
| `Game_Interpreter.prototype.pluginCommand` + string args | `PluginManager.registerCommand` + `@command`/`@arg` |
| no `@target` | `@target MZ` |
| `new Window_X(x, y, width, height)` | `new Window_X(new Rectangle(x, y, width, height))` |
| `Window_Base.prototype.standardFontSize`, `standardPadding`, `textPadding` | `$gameSystem.mainFontSize()`, `$gameSystem.windowPadding()`, `this.itemPadding()` |
| `this.drawTextEx` returns width | still does; `textSizeEx(text)` returns `{width, height}` |
| `ImageManager.reserve*`, `ImageManager.request*` | removed; call `load*` and use `bitmap.addLoadListener(fn)` or `ImageManager.isReady()` |
| `Sprite_Base`, `Sprite_Button` (old) | `Sprite`, `Sprite_Clickable`, new `Sprite_Button` |
| animations from sprite sheets (`Sprite_Animation`) | Effekseer (`Sprite_Animation`) with `Sprite_AnimationMV` for old data |
| `Scene_Map` menu button handled by plugins | built-in touch UI (`ConfigManager.touchUI`, `Scene_Base` button area) |
| `BattleManager` turn-based only | also time-progress battle (`BattleManager.isTpb()`), check both paths |
| `var`, `prototype` everywhere | modern JavaScript is fine (NW.js ships a recent Chromium) |
| `$gameMessage.add` with face via `setFaceImage` | same, plus `setSpeakerName(name)` |
| `rpg_core.js` / `rpg_objects.js` ... | `rmmz_core.js` / `rmmz_objects.js` ... (many identical method names, verify each) |

Compatibility layers that run MV plugins on MZ exist and patch much of this at runtime;
a plugin ported properly is easier to maintain than one running through such a layer.
When porting, port the header and plugin commands first, run `rmmz plugin lint`, then
fix what `rmmz playtest` reports, one error at a time.

## Review checklist

- `@target MZ`, a `/*:` default-language block, `@plugindesc`, `@help`.
- The `pluginName` constant equals the file name; every `@command` has a
  `registerCommand` and vice versa; argument and parameter names match the annotations.
- All parameters and arguments converted from strings, with fallbacks.
- Engine methods aliased, originals called, return values passed through.
- Persistent state on a saved object, initialized for old saves, JSON-safe.
- Nothing leaks to the global scope unintentionally; no edits to `js/rmmz_*.js`.
- `rmmz plugin lint` is clean and `rmmz playtest --new-game` boots without errors. For
  plugins with their own save data, also test a save and load (`--allow-save`, with the
  user's agreement, or by hand in the editor's playtest).
- Method names taken from memory are checked against `js/rmmz_*.js`. If the engine files
  are not available, say which hooks are unverified.
