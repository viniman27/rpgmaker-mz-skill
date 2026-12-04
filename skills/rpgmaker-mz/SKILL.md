---
name: rpgmaker-mz
description: Develop RPG Maker MZ games - read, validate, edit and playtest a project's data (maps, events, common events, database, switches and variables), design and build maps from a tileset or asset pack and render them to images, write, lint and load-check MZ plugins, and manage js/plugins.js. Use this whenever the work touches an RPG Maker MZ project (a folder with game.rmmzproject, data/System.json, data/MapNNN.json, js/rmmz_*.js or js/plugins/), or the user mentions RPG Maker, RMMZ, MZ plugins, plugin commands, event commands, common events, switches/variables, tilesets, autotiles, passability, notetags, or asks to add or change an NPC, cutscene, shop, quest, item, enemy, battle, room, building or map in such a game, to decorate or lay out a level, to translate its text, or to check it before release - even if they do not name the engine. Also use it to find out why an MZ game crashes, soft-locks, blocks the player, or shows "Failed to load".
compatibility: Node.js 18+ (the playtest command needs Node 22+ and either the RPG Maker MZ install or a Chromium-family browser). No npm install.
---

# RPG Maker MZ development

An MZ project is a folder of JSON files plus JavaScript. The JSON is easy to break in
ways the editor never would: an indent that is off by one, a missing block terminator,
an id that points at nothing. The engine does not validate any of it; it crashes or
silently skips at runtime. This skill ships a CLI, `rmmz`, that reads the project the
way the engine does, writes it the way the editor does, and can boot the real game to
check the result.

`rmmz` means: `node <this skill's directory>/scripts/rmmz.mjs`. It finds the project
from the current directory (walking upward) or from `--project <dir>`. Every command
accepts `--json`. Run `rmmz help` for the full list.

## The working loop

1. **Orient.** `rmmz info`, then `rmmz validate`. Know what was already broken before
   you touch anything, so you do not get blamed for it or build on top of it.
   `rmmz world` shows how the maps connect; `rmmz diff` shows what changed since the
   last commit; `rmmz notes` shows the notetags the project's plugins are configured
   with, which new events and items usually have to copy.
2. **Read through the tool, not the raw JSON.** `rmmz map show 3`, `rmmz event show 3 6`,
   `rmmz ce show 1`, `rmmz refs switch 12`, `rmmz find "text"`. The decompiled view is a
   fraction of the size of the JSON, resolves every id to its name, and numbers each
   command with the index the editing API uses.
3. **Change through the tool.** One-line changes have commands (`rmmz db set`,
   `rmmz switch new`, `rmmz event add`, `rmmz plugin set` ...). Anything with logic in it
   is an edit script run with `rmmz run` (below). `--dry-run` prints the resulting
   command lists without writing. Real writes are backed up in `.rmmz-backups/` inside
   the project (`rmmz restore latest` undoes the last one).
4. **Verify.** `rmmz validate` again. Then check behaviour: `rmmz trace` simulates an
   event's flow and state changes for a given situation, and `rmmz playtest` runs the
   real game, including scripted runs (`--script`) that walk up to events, use them,
   pick choices and assert the resulting state. A list can be structurally perfect and still do the
   wrong thing. `rmmz diff` is the last look before reporting: it shows exactly what
   your edits changed, in readable form (against git; without git, against the state
   before rmmz's first write, or `--since <backup>`).
5. **Report** what changed, what you verified and how, and what you could not verify.
   If the game could not be run (`rmmz info` says so for data-only copies), say plainly
   that runtime behaviour is untested and list what the user should walk through.

Hand-editing `data/*.json` is the fallback, not the default. If you must, read
`references/project-anatomy.md` first and run `rmmz validate` straight after.

## Things that silently go wrong

These are the reasons the tool exists. Keep them in mind even when using it.

- **The editor overwrites you.** RPG Maker MZ loads the whole project into memory and
  writes all of it back on Save. Edits made on disk while the project is open are lost
  the next time the user saves. `rmmz` warns when the editor is running; tell the user to
  close the project **without saving** and reopen it. Ask before a large batch of edits.
  The reverse is guarded: if a file changed on disk between `rmmz` reading and writing
  it, the write is refused; run the command again.
- **Ids are array indexes.** `$dataItems[5]` is the sixth element, and its `id` must be 5.
  Element 0 is always `null`. Never delete a row or reorder; blank it instead. New rows
  go at the end (`rmmz db add`).
- **Switch and variable ids are global and unlabelled in the data.** Reusing one that
  another event already uses is the classic invisible bug. Allocate with
  `rmmz switch new <name>` / `rmmz variable new <name>`, which skip every id that is named
  or referenced anywhere. Projects usually group ids by purpose (`rmmz switch list`):
  stay out of a group that is not yours with `--from <minimum id>`. Use self switches for state that belongs to one event.
- **Event lists are indentation-sensitive.** Every block (`If`, `Else`, `When`, `Loop`,
  battle results) holds its body one indent deeper, the body ends with a code-0 command,
  and the block is closed by its own end code. Text and script lines are separate
  continuation commands. The EventBuilder writes all of this; `rmmz` refuses to save a
  list that breaks these rules.
- **Autorun pages must end themselves.** An Autorun page that does not flip a switch,
  self switch or variable that its own conditions depend on runs forever and freezes the
  game. Parallel pages need a `wait` or they burn a frame's worth of logic 60 times a second.
- **Plugin commands are addressed by file name.** `PluginManager.registerCommand` and the
  event command both key on the plugin's file name without `.js`. Rename the file, or get
  the constant wrong, and the game throws `Method X:y not found` only when the event runs.
- **Plugin parameters and command arguments are always strings.** `"true"`, `"12"`, and
  JSON-in-a-string for arrays and structs. Convert once, at the top of the plugin.
- **Asset names are case-sensitive everywhere except Windows.** `Actor1.png` referenced
  as `actor1` works in the editor and fails on web, macOS, Linux and mobile builds.
- **Never change a map's `width`/`height` by hand.** The tile array is addressed through
  them. Use `rmmz map resize`.
- **A movement plugin changes the rules.** When `rmmz info` says a plugin replaces
  movement or collision (pixel movement, collision maps), tileset passability is not
  what the player meets, and an event may need the plugin's own notetags to be
  triggerable at all (look at the notes of events that already work:
  `rmmz event list <map>`). Check walking with `rmmz map check --runtime` and prove every
  new interactive event with a scripted `interact` step.

## Finding out why a game misbehaves

`rmmz fix` repairs the findings that have exactly one right answer (ids that differ
from their index, missing list terminators); everything else needs a decision.

Start from the symptom, but let the tool do the searching: `rmmz validate` reports most
causes of freezes ("autorun-lock"), vanished text ("cont-orphan"), "Method not found"
crashes ("plugin-command-*"), "Failed to load" ("asset-missing") and wrong destinations
("transfer-out-of-bounds") with the exact event and command index. Read the suspect with
`rmmz event show <map> <event> --raw`, reproduce its logic with `rmmz trace`, and confirm
with `rmmz playtest` when the game is runnable.

Fix what the user asked about and what has one obviously right answer. Where a fix needs
a design decision (which item an enemy was meant to drop, where a door should lead),
make the least surprising choice or leave it, and say which. Mention other findings
without acting on them; `references/validation-codes.md` explains each code and its fix.

## Editing events: `rmmz run`

Write a small script and let `rmmz` run it. The script receives an API, mutates the
project in memory, and `rmmz` validates and saves (with a backup) when it returns.
Put scripts in a scratch folder, not in the game project.

```js
// add-chest.mjs  —  rmmz run add-chest.mjs
export default async ({ project, addEvent, list, insert, cond, ops, log }) => {
  const opened = ops.allocate(project, "switch", "ruins_chest_opened");

  const id = addEvent(4, {                       // map 4
    name: "Chest", x: 12, y: 7,
    pages: [
      { image: { characterName: "!Chest", characterIndex: 0 },
        list: b => b
          .se("Chest1")
          .item(7, 3)                            // +3 of item #7
          .text("Found 3 \\C[2]Ether\\C[0]!")
          .switch(opened, true)
          .selfSwitch("A", true) },
      { conditions: { selfSwitch: "A" },
        image: { characterName: "!Chest", characterIndex: 0, direction: 8 },
        list: b => b.text("It's empty.") },
    ],
  });

  // make an existing NPC react: insert at the top of map 4, event 2, page 1
  insert(list({ mapId: 4, eventId: 2, page: 1 }), 0, b =>
    b.if(cond.switch(opened), t => t.text("So you found the old chest.", { name: "Elder" })));

  log(`chest is event #${id}, switch #${opened}`);
};
```

The builder covers messages, choices, branches, loops, switches and variables, items and
gold, transfers, movement routes, pictures, audio, battles, shops, actors, scripts and
plugin commands. `references/event-scripting.md` has the whole API and the list-surgery
helpers (`insert`, `append`, `remove`, `replace`, `setList`). To read a dialogue with
choices or a nested event, `rmmz flow <mapId> <eventId>` prints it as an outline and
`--out flow.html` draws it as a flow diagram; `rmmz stages variable <id>` shows a quest
variable across every event that sets or tests it. For a command the builder
has no method for, pass raw commands with `.raw([...])` using the layouts in
`references/event-commands.md`.

Design habits that keep event logic maintainable:

- Read every page of an event before changing one. A line added to page 1 is never
  seen by players for whom page 2 is already active; say so when that is the case.
- Scripts get re-run. Guard additions (`if (!findEvent(4, "Chest")) addEvent(...)`) so a
  second run does not create a second chest.
- Before inventing a pattern, look at how the project already does it
  (`rmmz event list <map>`, `rmmz find`). Match its naming, its switch ranges, its
  message style and its plugin commands.
- One-shot interactions: self switch A on the first page, a second page conditioned on it.
- Shared logic belongs in a common event that events call, not copied into each event.
- Name every switch and variable you allocate. An unnamed id is invisible in the editor.

## Database, maps, text

- Database rows: `rmmz db list|get|set|add <kind>`. `set` rejects unknown field names and
  type changes, which catches typos that the engine would silently ignore. Field meanings,
  trait and effect codes, scopes and damage formulas are in `references/database.md`.
- Maps, for placing events: `rmmz map show <id>` draws passability with events
  overlaid, so you can pick coordinates that are walkable and free. Tile ids, layers,
  flags, `map new`, `map resize` and `map paint` are in `references/maps-and-tiles.md`.
- Dialogue passes (proofreading, rewriting, translating): `rmmz text export --out f.json`
  (`--database` adds names, descriptions and map names), edit the `text` fields,
  `rmmz text import f.json`. `rmmz text check` measures every message line in the
  running game and lists the ones wider than the window. Message control codes (`\V[n]`,
  `\N[n]`, `\C[n]`, `\!`, `\.` ...) are listed in `references/project-anatomy.md`.

## Designing maps

You can build maps, including with a tileset the user hands you, but only by looking:

1. `rmmz tileset sheet <id> --out <dir>` writes labelled pictures of every sheet. Open
   them, note the ids and sizes of what you will use, and confirm multi-tile objects
   with `rmmz tileset preview`. (A new graphics pack is
   registered first with `rmmz tileset add`, then given passability with `tileset flag`.)
2. Write a blueprint: rooms and doors as rectangles, or a legend of characters and
   rows of text, plus furniture by coordinate. `rmmz map build plan.json --render
   out.png` turns it into tiles with autotile borders and wall shadows, and renders
   the result. A finished map can be exported as ground and overlay
   pictures to paint over and be shown from them (`rmmz map layers`, "Painted maps" in
   `references/map-recipes.md`). Light is part of the plan (read `references/map-light.md` before lighting a map): `"light"` goes on the lamps, signs and windows that emit it (a light with no visible source is refused), the build measures the picture's tone against hand-lit maps and sets the exposure from it, and it bakes
   light and darkness with walls stopping it. Several connected maps (a street and its interiors) go in one world
   plan: `rmmz world build plan.json` builds them and links their doors in pairs.
3. Open the render, fix what is wrong, build again. Then `rmmz map check <id>` for
   reachability (`--runtime` asks the running game, which is the only correct answer
   when a plugin handles collision) and `rmmz playtest --map <id>,x,y --screenshot`
   for the real look.

Never report a map as done without having looked at its render. Read
`references/map-design.md` before the first blueprint: it has the room conventions
(ceiling, wall face, floor), how oversized and animated objects work (character-sheet
events), what makes a scene read as designed rather than filled in, and the quality bar
with the self-critique every map ends with. `references/map-recipes.md` has the
constructions for anything beyond one plain room: several rooms, caves, doors, streets and
buildings, big solid objects; `references/map-light.md` has lighting.

## Plugins

- Understand what is installed before writing anything: `rmmz plugin list`,
  `rmmz plugin info <name>` (commands, arguments, parameters, dependencies).
- Start a plugin with `rmmz plugin new <Name> --param ... --command ... --enable`. It
  generates a correct annotation header, parameter parsing and command registration.
- Check with `rmmz plugin lint <Name>`: syntax, annotation types, `@command` versus
  `registerCommand`, name mismatches, `@base`/`@orderAfter` against the real load order.
  `rmmz plugin conflicts` lists engine methods that one plugin replaces outright after
  another plugin changed them, the usual cause of "it broke when I added plugin X".
- `rmmz plugin check <Name>` runs the file's load-time code against stand-ins for the
  engine: load errors, unregistered commands and misspelt parameter names, without
  needing the game. Lint reads the text and does not catch a parameter read under the
  wrong name; run both.
- Configure with `rmmz plugin set <name> param=value` and order with `rmmz plugin move`.
  Do not edit `js/plugins.js` by hand, and never edit `js/rmmz_*.js`: put behaviour
  changes in a plugin that aliases the original method.

Read `references/plugin-development.md` before writing plugin code. It covers the
annotation grammar, aliasing, where to hook each kind of behaviour, save-data rules,
notetags, new scenes and windows, and the differences from MV that trip up ported code.

For the interface (window look, a HUD, the main menu, the title screen, the message
window, a screen of your own) read `references/interface.md`, and take
`rmmz playtest --ui <dir>` before and after: it saves a picture of every standard
screen, and a change to windows or fonts shows on all of them.

## Testing

`rmmz playtest` boots the game and reports what a tester would hit: crashes, the
"Failed to load" screen, console errors, and which scene it ended on.

```
rmmz playtest                              boot to the title screen
rmmz playtest --new-game                   start a new game, land on the start map
rmmz playtest --map 4,12,8 --screenshot shot.png
rmmz playtest --tour --shots shots/        visit every map, screenshot each
rmmz playtest --common-event 3 --advance   run a common event, pressing OK through messages
rmmz playtest --new-game --eval '$gameVariables.value(7)'     (single quotes: $ is the shell's otherwise)
rmmz playtest --script quest-test.json     scripted: set state, walk up to events and use them, choose, expect
```

It uses the NW.js that ships with RPG Maker MZ when it can find it (same runtime as the
editor's playtest), otherwise a headless browser. Writing save files is blocked during
a playtest (autosave would otherwise overwrite the developer's own slot); `--allow-save`
lifts that, so ask first. Look at the screenshots: a map can load without errors and
still be visibly wrong. Details, limits and scripted checks are in `references/playtest.md`.

## Systems and balance

A mechanic that spans many events (a clock and time of day, people who keep hours,
visible enemies, limited stock, quest stages) is built from named switches, variables
and common events, with one common event as the only writer of its state.
`references/systems.md` has tested patterns for these and the way to test their edges
with a playtest script. For battles, `rmmz balance` evaluates the project's damage
formulas for the party against every troop (rounds to win and lose, HP lost, levelling
pace) and `rmmz playtest --battle <troop> --runs 10` measures the same in the engine.

## Before shipping

`rmmz deploy-check` lists what should not go out or will break a build: backup and
leftover files in `data/` and `js/`, plugin settings that look like development aids,
maps missing from the map list, missing or wrongly-cased assets, files nothing
references. Run it with `rmmz validate` and `rmmz playtest --tour` before a release;
report the findings, and delete nothing without asking.

## Reference map

| Read | When |
|---|---|
| `references/project-anatomy.md` | Hand-editing JSON, file layouts, message control codes, what the editor caches |
| `references/event-scripting.md` | Writing `rmmz run` scripts: EventBuilder, conditions, routes, pages, list surgery |
| `references/event-commands.md` | Exact parameter layout of every event command code and movement command |
| `references/database.md` | Database fields, traits, effects, scopes, damage formulas, troop events |
| `references/map-design.md` | Building or redecorating a map: tileset catalogs, blueprints, renders, new tilesets, decoration objects, composition |
| `references/map-light.md` | Lighting a map: the `light` object, ambients, what gives light in each setting, where lamps go, windows and daylight, rooms by day, glowing ground, states, judging the picture |
| `references/map-recipes.md` | Multi-room interiors, caves, doors, exteriors, painted (parallax) maps, weather, collision for big objects, clutter, people as decoration |
| `references/systems.md` | Clock and day/night, scheduled NPCs, timed actions, on-map enemies, limited stock, quest state, battle balance |
| `references/maps-and-tiles.md` | Tile ids, layers, autotiles, passability flags, regions, creating and resizing maps |
| `references/plugin-development.md` | Writing or porting a plugin |
| `references/interface.md` | Changing the look of windows, HUD, main menu, title, message window, custom screens; pictures of every screen |
| `references/playtest.md` | `rmmz trace` and `rmmz playtest`: options, runners, scripted assertions, what to do when the game cannot run |
| `references/validation-codes.md` | What each `rmmz validate` / `plugin lint` code means and how to fix it |

## Scope

This targets RPG Maker **MZ**. On an MV project the read-only commands mostly work, but
plugin tooling and playtest assume MZ; say so and proceed carefully. The tool never
touches `js/rmmz_*.js`, `audio/` or save files, and writes under `img/` only when
`rmmz tileset add` copies a tileset image in. Every write is backed up under
`.rmmz-backups/` in the project (`rmmz restore` lists and restores them); suggest adding
that folder to `.gitignore`.
