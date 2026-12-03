# Event scripting with `rmmz run`

`rmmz run script.mjs [args...] [--dry-run] [--json]` imports the script, calls its default
export with an API object, then validates and saves whatever changed.

- Changes are detected automatically: mutate the data, no need to mark anything.
- If any list in a changed file is structurally invalid, nothing is written.
- Every overwritten file is copied to `.rmmz-backups/<timestamp>/` first.
- `--dry-run` writes nothing: it prints which files would change and the decompiled
  view of every command list that is new or different. Run it first, read the lists.
- Scripts are often run twice (a dry run, a fix, another run). Make additions
  conditional, e.g. `if (!findEvent(4, "Chest")) addEvent(4, {...})`.
- After the real run, `rmmz trace <map> <event> ...` shows what the event does in a
  given situation (see `playtest.md`).
- Keep scripts outside the game folder (a scratch directory); they are tools, not game data.

## Contents

- [The API object](#the-api-object)
- [EventBuilder](#eventbuilder)
- [Conditions](#conditions-cond)
- [Movement routes](#movement-routes-move-route)
- [Events and pages](#events-and-pages)
- [Editing existing lists](#editing-existing-lists)
- [Database and names](#database-and-names-from-a-script)
- [Seeing an event as a diagram](#seeing-an-event-as-a-diagram)
- [Recipes](#recipes)

## The API object

```js
export default async (api) => { ... }
```

| Member | What it is |
|---|---|
| `project` | The open project. `project.map(id)` is the parsed MapNNN.json; `project.table("item")` is the live database array (index = id, element 0 is `null`), likewise `"skill"`, `"commonEvent"`, ...; `project.system` is System.json. These are the real objects: change them and the change is saved. Also `project.mapInfos()`, `project.label(kind, id)`, `project.nameOf(kind, id)`, `project.exists(kind, id)` |
| `EventBuilder`, `cond`, `move`, `route` | Command-list construction (below) |
| `page(opts)`, `event(def)` | Build page / event objects with editor defaults |
| `addEvent(mapId, def)` | Create an event on a map; returns its id |
| `findEvent(mapId, name)` | The event object with that exact name, or `null` |
| `list(where)` | The live command array at an address |
| `setList(where, content)` | Replace a whole list |
| `insert(list, index, content)`, `append(list, content)`, `remove(list, from, to)`, `replace(list, from, to, content)`, `move(list, from, to, before)` | List surgery. `move` is also the route-step helper object (`move.up()`); `moveCommands` is the list operation under an unambiguous name |
| `ops` | `ops.allocate`, `ops.setName`, `ops.dbAdd`, `ops.dbRow`, `ops.setPath`, `ops.exportText`, ... |
| `maps` | `maps.getEvent`, `maps.moveEvent`, `maps.removeEvent`, `maps.paintRect`, `maps.resizeMap`, `maps.createMap`, ... |
| `plugins` | Header parsing and parameter encode/decode |
| `args`, `flags` | Extra command-line arguments after the script name |
| `log(...)` | Print (captured into the JSON result with `--json`) |

An address (`where`) is one of `{ mapId, eventId, page }` (page is 1-based, default 1),
`{ commonEventId }`, or `{ troopId, page }`.

`content` is a function that receives a builder (`b => b.text("...")`), an `EventBuilder`,
or an array of raw commands written as if they started at indent 0.

## EventBuilder

Chainable; every method returns the builder. Block methods take functions that fill the
block. `new EventBuilder().….build()` returns a terminated list, but you rarely call
`build()` yourself: pages and the list helpers accept `b => ...` directly.

### Messages

```js
b.text("Line one\nLine two", { name: "Mira", face: ["Actor1", 0], background: "window", position: "bottom" })
```
`background`: `"window"` | `"dim"` | `"transparent"`. `position`: `"top"` | `"middle"` |
`"bottom"`. Text longer than 4 lines is split into consecutive windows with the same
settings. Write control codes with a doubled backslash: `"Gold: \\V[3]\\G"`.
Lines are not wrapped by the engine; break them yourself with `\n`. How much fits
depends on the project's font and message plugins: copy the line length of existing
dialogue (`rmmz event show`), and when the game is runnable let `rmmz text check`
measure your lines for real. As a last resort, at the default 816 px screen and font,
about 50 characters fit, about 40 beside a face image. There is no control code for an item's or weapon's name: write the name into the
text (`project.nameOf("item", 7)` reads it at script time) and tell the user it is baked in.

```js
b.choices(["Yes", "No", "Tell me more"], {
  0: c => c.switch(5, true),
  2: c => c.text("..."),
  cancel: c => c.text("Never mind."),     // adds a When Cancel branch
}, { default: 0, position: "right", background: "window" })
```
Branches you leave out are empty. Without a `cancel` branch, cancelling is disallowed;
`{ cancel: 1 }` in the options makes cancel pick choice index 1. At most 6 choices.

`b.inputNumber(variableId, digits)`, `b.selectItem(variableId, itemType)` (1 regular,
2 key, 3 hidden A, 4 hidden B), `b.scrollingText(text, { speed, noFastForward })`,
`b.comment("text\nmore")`.

### Flow

```js
b.if(cond.variable(7, ">=", 3), then => then.text("..."), otherwise => otherwise.text("..."))
b.loop(l => l.wait(1).if(cond.button("ok", "triggered"), x => x.breakLoop()))
b.label("retry"); b.jumpToLabel("retry"); b.exit(); b.commonEvent(3)
```

### Switches, variables, inventory, party

```js
b.switch(12, true)            b.switch([20, 25], false)        // range
b.selfSwitch("A", true)          b.selfSwitchOf(mapId, eventId, "A", false)   // another event's
b.variable(7, "=", 10)        b.variable(7, "+=", { variable: 8 })
b.variable(7, "=", { random: [1, 6] })
b.variable(7, "=", { script: "$gameParty.gold()" })
b.variable(7, "=", { gameData: [3, 1, 0] })   // raw game-data operand, see event-commands.md
b.variable([1, 6], "=", 0)                    // range
b.gold(500)   b.gold(-50)   b.gold({ variable: 9 })   b.gold({ variable: 9, decrease: true })
b.item(4, 2)  b.item(4, -1) b.weapon(2)  b.armor(3, 1, /*includeEquip*/ true)
b.partyAdd(2, /*initialize*/ true)   b.partyRemove(2)
b.timerStart(90)  b.timerStop()
```
Operations: `=` `+=` `-=` `*=` `/=` `%=`.

### Movement and map

```js
b.transfer(mapId, x, y, { direction: "up", fade: "black" })   // fade: black | white | none
b.transferByVariables(mapVar, xVar, yVar)
b.setEventLocation("this" | eventId | "player", x, y, "down")
b.scrollMap("right", 5, /*speed*/ 4, /*wait*/ true)
b.moveRoute("player" | "this" | eventId, [move.up(), move.wait(30)], { wait: true, skippable: false, repeat: false })
b.transparency(true)  b.followers(false)  b.gatherFollowers()  b.eraseEvent()
b.animation("this", animationId, /*wait*/ true)   b.balloon("player", 1, true)
b.changeTileset(2)  b.mapNameDisplay(false)
```
Balloon ids: 1 exclamation, 2 question, 3 music note, 4 heart, 5 anger, 6 sweat,
7 frustration, 8 silence, 9 light bulb, 10 zzz, 11-15 user-defined.

### Screen, pictures, audio

```js
b.fadeOut()  b.fadeIn()  b.wait(60)                          // 60 frames = 1 second
b.tint([-68, -68, -68, 0], 60, true)                         // [r, g, b, gray], each -255..255 (gray 0..255)
b.flash([255, 255, 255, 170], 30, true)   b.shake(5, 5, 60, true)
b.showPicture(1, "Logo", { x: 408, y: 312, origin: "center", scale: [100, 100], opacity: 255, blend: 0 })
b.movePicture(1, { x: 0, y: 0, opacity: 0, duration: 60, wait: true, easing: 0 })
b.rotatePicture(1, 5)  b.tintPicture(1, [0, 0, 0, 255], 60)  b.erasePicture(1)
b.weather("rain", 5, 60)                                     // none | rain | storm | snow
b.bgm("Town1")  b.bgm({ name: "Town1", volume: 60, pitch: 100, pan: 0 })
b.bgs("Wind")   b.me("Fanfare1")   b.se("Chest1")   b.fadeOutBgm(2)   b.saveBgm()   b.replayBgm()
b.movie("Opening")
```
Audio names are file names without extension, relative to `audio/bgm`, `bgs`, `me`, `se`.

### Scenes

```js
b.battle(troopId, { canEscape: true, canLose: true,
  win: w => w.text("Victory."), escape: e => e.text("You ran."), lose: l => l.gameOver() })
b.battle("random")              // the map's encounter list
b.battle({ variable: 12 })
b.shop([{ item: 1 }, { weapon: 2, price: 500 }, { armor: 3 }], { purchaseOnly: false })
b.nameInput(actorId, 8)  b.openMenu()  b.openSave()  b.gameOver()  b.returnToTitle()
b.saveAccess(false)  b.menuAccess(false)  b.encounters(false)
```
Result branches are generated when `canEscape` or `canLose` is set. Without `canLose`, a
lost battle is a game over.

### Actors

`actor` is an id, `"party"` for everyone, or `{ variable: id }`.

```js
b.changeHp("party", -50, /*allowDeath*/ false)   b.changeMp(1, 20)   b.changeTp(1, 10)
b.addState(1, 4)  b.removeState("party", 4)  b.recoverAll()        // defaults to the party
b.changeExp(1, 300, /*showLevelUp*/ true)   b.changeLevel(1, 1, true)
b.learnSkill(1, 12)  b.forgetSkill(1, 12)
b.changeEquipment(actorId, equipTypeId, itemId)   // itemId 0 unequips
b.changeName(1, "Reid")  b.changeClass(1, 2, /*keepExp*/ true)
```

### Scripts and plugin commands

```js
b.script("const n = $gameVariables.value(3);\n$gameVariables.setValue(4, n * 2);")
b.pluginCommand("TextPicture", "set", { text: "Chapter 1" })
```
`pluginCommand(plugin, command, args)`: `plugin` is the file name without `.js`,
`command` is the `@command` name (not its `@text` label). Values are stored as strings
the way the editor stores them; objects and arrays are JSON-encoded. The label the
editor shows in the event list is filled in from the plugin's header when the script is
saved (a fourth argument overrides it). Look the names up
with `rmmz plugin info <plugin>`; `rmmz validate` flags unknown plugins, commands and
argument names afterwards.

### Anything else

```js
b.raw([{ code: 283, indent: 0, parameters: ["Grassland", "Forest"] }])
```
`raw` re-indents the commands to the current block. Parameter layouts are in
`event-commands.md`.

## Conditions (`cond`)

```js
cond.switch(id, on = true)            cond.selfSwitch("A", on = true)
cond.variable(id, "==", 5)            cond.variable(id, ">=", { variable: 9 })   // == >= <= > < !=
cond.timer(">=", seconds)             cond.gold(">=", 100)                       // >= <= <
cond.hasItem(id)   cond.hasWeapon(id, includeEquip)   cond.hasArmor(id, includeEquip)
cond.actorInParty(id)   cond.actorName(id, "Name")   cond.actorClass(id, classId)
cond.actorSkill(id, skillId)   cond.actorWeapon(id, weaponId)   cond.actorArmor(id, armorId)
cond.actorState(id, stateId)
cond.enemyAppeared(index)   cond.enemyState(index, stateId)                      // index 0-7, in battle
cond.facing("player" | "this" | eventId, "up")
cond.button("ok", "pressed" | "triggered" | "repeated")
cond.inVehicle("boat" | "ship" | "airship")
cond.script("$gameParty.size() > 2")
```
Button names: `ok`, `cancel`, `shift`, `down`, `left`, `right`, `up`, `pageup`, `pagedown`.

## Movement routes (`move`, `route`)

Steps: `move.up()`, `down()`, `left()`, `right()`, `lowerLeft()`, `lowerRight()`,
`upperLeft()`, `upperRight()`, `random()`, `towardPlayer()`, `awayFromPlayer()`,
`forward()`, `backward()`, `jump(dx, dy)`, `wait(frames)`, `turnDown()`, `turnLeft()`,
`turnRight()`, `turnUp()`, `turn90Right()`, `turn90Left()`, `turn180()`, `turnRandom()`,
`turnTowardPlayer()`, `turnAwayFromPlayer()`, `switchOn(id)`, `switchOff(id)`,
`speed(1-6)`, `frequency(1-5)`, `walkAnime(bool)`, `stepAnime(bool)`,
`directionFix(bool)`, `through(bool)`, `transparent(bool)`,
`image(characterName, index)`, `opacity(0-255)`, `blendMode(0-3)`, `se(audio)`,
`script(code)`. `...move.times(3, move.up())` repeats a step.

`route(steps, { repeat, skippable, wait })` builds the route object for a page's
`moveRoute` (use with `moveType: "custom"`). Inside a route script, `this` is the character.

## Events and pages

```js
addEvent(mapId, {
  name: "Guard", note: "", x: 10, y: 6,
  pages: [{
    trigger: "action",            // action | playerTouch | eventTouch | autorun | parallel
    priority: "same",             // below | same | above   (defaults to same when it has an image)
    image: { characterName: "People1", characterIndex: 2, direction: "down", pattern: 1 },   // or { tileId }
    conditions: { switch1: 5, switch2: 6, variable: [7, 3], selfSwitch: "A", item: 2, actor: 1 },
    moveType: "fixed",            // fixed | random | approach | custom
    moveSpeed: 3, moveFrequency: 3, moveRoute: route([...], { repeat: true }),
    walkAnime: true, stepAnime: false, directionFix: false, through: false,
    list: b => b.text("Halt."),
  }],
})
```
`variable: [7, 3]` means "variable 7 >= 3". Omitted options take the editor's defaults.

Choosing a graphic: `characterName` is a file in `img/characters` without `.png` (list
the folder to see what the project has; reuse sheets other events already use). A normal
sheet holds 8 characters, `characterIndex` 0-3 across the top row and 4-7 across the
bottom; a file name starting with `$` holds a single character (index 0). `!` marks
object sheets (doors, chests). An event with no image is invisible; give a page that
should stay visible the same image as the page before it.
`addEvent` reuses the lowest free event id, as the editor does, and returns it.

To add a page to an existing event:
```js
const ev = maps.getEvent(project.map(4), 2);
ev.pages.push(page({ conditions: { switch1: 12 }, image: ev.pages[0].image, list: b => b.text("...") }));
```
Page order matters: the engine uses the **last** page whose conditions hold, so the most
specific state goes last.

## Editing existing lists

Look at the list first; the indexes you see are the ones these helpers take.

```
rmmz event show 4 2 --page 1
    000  Show Text — Elder (window, bottom)
    001  │ Welcome, traveller.
    002  If Switch #5 "bridge_fixed" is ON
    003    Show Text (window, bottom)
    004    │ The bridge is open again.
    005    ·
    006  End If
    007  ·
```

```js
const l = list({ mapId: 4, eventId: 2, page: 1 });
insert(l, 2, b => b.se("Bell1"));              // before index 2, at that command's indent
append(l, b => b.selfSwitch("A", true));       // before the final terminator
remove(l, 2, 6);                               // a whole block: opener through its End
move(l, 0, 1, 7);                              // commands 0..1 to just before index 7
replace(l, 0, 1, b => b.text("Hello again.", { name: "Elder" }));
setList({ commonEventId: 3 }, b => b.variable(1, "+=", 1));
```

- `insert` inside a block: use the index of a command that is in the block (or of the
  block's `·` terminator to append to it). The new commands take that indent.
- `remove`/`replace` insist on whole blocks: a range that starts inside an `If` and ends
  outside it is rejected, because it would orphan the other half.
- A message is the 101 line plus its `│` lines; remove or replace them together.
- After several edits to the same list, indexes shift. Work from the bottom up, or
  re-read the list with `list(...)` between edits.
- Changing one value is a plain assignment on the live array: find the layout with
  `rmmz event show ... --raw` (it prints each command's `parameters`) or in
  `event-commands.md`, then e.g. `l[2].parameters[3] = 4` to fix a transfer's y, or
  `l[1].parameters[0] = "Welcome back."` for a line of text. The save step still
  validates the result. Use `rmmz text export` / `import` for bulk rewrites of dialogue.

## Database and names from a script

```js
const sw = ops.allocate(project, "switch", "bridge_fixed");     // lowest unnamed, unreferenced id
const v = ops.allocate(project, "variable", "bar_quest", { min: 100 });   // ...at or above 100
ops.setName(project, "variable", 30, "reputation");             // grows the table if needed
const potion = ops.dbAdd(project, "item", { fields: { name: "Hi-Potion", price: 300, "effects": [{ code: 11, dataId: 0, value1: 0, value2: 500 }] } });
const boss = ops.dbAdd(project, "enemy", { from: 3, fields: { name: "Elder Slime", "params[0]": 900 } });
ops.setPath(ops.dbRow(project, "skill", 12), "damage.formula", "a.mat * 3 - b.mdf");
const ce = ops.dbAdd(project, "commonEvent", { fields: { name: "Gain reputation" } });
setList({ commonEventId: ce }, b => b.variable(30, "+=", 1));
```
`dbAdd` uses the editor's blank template, or clones `from`. Classes, animations and
tilesets have no blank template: clone one.

## Seeing an event as a diagram

```
rmmz flow <mapId> <eventId> [--page n]          outline in text: who says what, each choice and condition, effects, endings
rmmz flow <mapId> <eventId> --out flow.html     the same as a flow diagram, one section per page (open in a browser)
rmmz flow ce <id> --out flow.mmd                Mermaid text, for a document
rmmz stages variable <id>                       every place that sets or tests it, grouped by value
rmmz stages switch <id>
```

`flow` is for dialogue with choices and for events with nested conditions: the outline
is what to read before editing a branch, the diagram is what to show the author.
`stages` is the view across events: for a quest variable it lists each value, who moves
the quest there and which pages or branches react, and warns about a value that is
tested but never set (unreachable content) or set but never tested. Write a quest's
stages down from this before adding one, and run it again afterwards.

## Recipes

**Door that needs a key (key item #5), stays open afterwards**
```js
addEvent(mapId, { name: "Locked door", x, y, pages: [
  { image: { characterName: "!Door1", characterIndex: 0 }, list: b => b
      .if(cond.hasItem(5),
        t => t.se("Open1").text("The key turns.").selfSwitch("A", true),
        e => e.text("It's locked.")) },
  { conditions: { selfSwitch: "A" }, trigger: "playerTouch", priority: "below",
    list: b => b.se("Move1").transfer(destMap, dx, dy, { direction: "up" }) },
]});
```

**Cutscene that plays once when entering the map**
```js
addEvent(mapId, { name: "Intro", x: 0, y: 0, pages: [
  { trigger: "autorun", list: b => b
      .fadeOut().wait(30).fadeIn()
      .moveRoute("player", [...move.times(3, move.up())], { wait: true })
      .text("So this is the capital.", { name: "Reid" })
      .selfSwitch("A", true) },            // without this the autorun never stops
  { conditions: { selfSwitch: "A" } },     // empty second page: the event goes inert
]});
```

**Quest stages on one variable** — one page per stage, most advanced last:
`conditions: { variable: [questVar, 1] }`, `[questVar, 2]`, ... Each page advances the
variable; other events branch on `cond.variable(questVar, ">=", n)`.

**Inn**
```js
b.text("A night costs 50\\G. Stay?", { name: "Innkeeper" })
 .choices(["Yes", "No"], {
   0: c => c.if(cond.gold(">=", 50),
       t => t.gold(-50).fadeOut().me("Inn").wait(180).recoverAll().fadeIn().text("Good morning."),
       e => e.text("You can't afford it.")),
 }, { cancel: 1 })
```
