# rpgmaker-mz-skill

An agent skill and a zero-dependency command-line toolkit for developing
**RPG Maker MZ** games with an AI coding agent (Claude Code and anything else that reads
the Agent Skills format), or by hand from a terminal.

[Leia em português](README.pt-BR.md)

RPG Maker MZ stores a game as JSON files and JavaScript plugins. The engine never
validates that JSON: an event command with the wrong indent, a transfer to a map that
does not exist, or a plugin command whose plugin was renamed all fail silently or crash
mid-game. This project gives an agent (or you) a way to **read** a project compactly,
**change** it the way the editor would, **check** it, and **run** it.

```
$ rmmz validate
ERROR cont-orphan  Map003 event #6 "Console" page 3 @6
      "Text line" (code 401) must directly follow code 101 at the same indent.
ERROR ref-missing  Map006 event #17 "Bedroom door" page 1 @1
      Refers to Map #22, which does not exist.
WARN  map-orphan  data/Map022.json
      Map file exists but has no MapInfos entry; ...

$ rmmz playtest --tour
Runner: nwjs. Booted in 838 ms. Ended on Scene_Map (map 21).
  map #001 Control room: ok
  map #002 Mess hall: ok
  ...
PASS: no errors.
```

## What is in the box

| | |
|---|---|
| `skills/rpgmaker-mz/SKILL.md` | The skill: workflow, the pitfalls that matter, and when to read which reference |
| `skills/rpgmaker-mz/references/` | Ten focused references: project anatomy, event scripting API, every event command's parameter layout, database codes, maps and tiles, map design, map recipes, plugin development, playtest, validation codes |
| `skills/rpgmaker-mz/scripts/rmmz.mjs` | The `rmmz` CLI (Node.js, no `npm install`) |
| `tests/` | Test suite on a synthetic project (no RPG Maker files are bundled) |

## Features

**Read**
- Decompile any map event, common event or troop page into indexed, indented
  pseudo-code with every id resolved to its name.
- ASCII map view with passability (same algorithm as the engine), regions, events and
  the player start.
- Cross-reference index: where a switch, variable, item, skill, map, common event,
  plugin command or asset file is used, including page conditions, traits, effects,
  `\V[n]` in text and literal ids inside Script commands and damage formulas.
- Full-text search across messages, comments, scripts, names and notes.

**Validate** (dozens of checks, each with a stable code and a fix hint)
- Database shape and ids, map tree, tile-array size, event positions.
- Event command structure: indentation, block terminators, orphaned text lines, unclosed
  branches/loops/choices, missing labels.
- Dangling references to anything, out-of-bounds transfers, missing or wrongly-cased
  asset files.
- Plugin commands that target a missing/disabled plugin, an undeclared command, or
  unknown arguments (read from the plugins' own annotation headers).
- Logic lints: autorun pages that never end, self switches that are never set, switches
  read but never written.

**Change** (dry-run available everywhere, every write backed up and restorable)
- An `EventBuilder` API: write event logic as nested function calls; indentation,
  terminators and continuation lines are generated. List surgery helpers insert, remove
  and replace whole blocks safely.
- Database rows (add from the editor's blank template or clone; set fields with type and
  typo checks), switch/variable allocation that never collides, maps (create, resize,
  paint tiles and regions with autotile shapes), events (add, move, copy, delete).
- Dialogue export/import for proofreading or translation, with conflict detection.
- Files are written in the editor's exact on-disk layout, so diffs are minimal.
  Verified byte-identical on the 308 data files that ship with the editor.
- Structurally invalid command lists are refused before anything is written.

**Map design**
- Labelled catalog pictures of any tileset, including a graphics pack you register with
  one command, so an agent can look at the art and learn which id is what.
- Build a map from a text blueprint (legend + rows): multi-tile objects, autotile
  borders, wall shadows, regions and animated decoration objects are generated.
- Render any map to PNG without running the game; the output matches the engine's
  tile drawing (the autotile tables are checked against the engine's own).
- `rmmz world build`: several blueprints in one plan with their doors linked in pairs,
  both ways, arrival tiles worked out.
- Baked lighting: light sources in the blueprint, walls stop the light, one picture
  multiplied over the map by a small helper plugin; optional day/night strength, flames
  that flicker and a light the player carries. Halos, window light on the floor, sun
  shadows, shafts of light under openings, haze and canopy shadow are baked too. Every
  light is declared on the object that emits it; a light with no visible source is refused.
- Painted maps (parallax mapping): `rmmz map layers` exports a map as ground and overlay
  pictures to paint over, and shows the map from them while the tiles keep the collision.
- Objects stand on the furniture under them (`"on": true`), aligned from the pixels.
- Rooms and doors as blueprint primitives, simple interactive events and passability
  flags in the plan, an optional helper plugin for pixel offsets (clutter and seated
  figures off the grid).
- Reachability check from the entry points, copy regions between maps, set
  passability flags.

**Project-wide views**
- `rmmz world`: the map connection graph, with unreachable maps, dead ends, one-way and
  broken transfers.
- `rmmz diff`: a readable diff of events, database rows, map tiles and settings against
  a git commit or a backup.
- `rmmz plugin conflicts`: engine methods that one plugin replaces after another changed them.
- `rmmz fix`: repairs the findings that have exactly one right answer.
- `rmmz balance`: every troop against the party from the project's damage formulas;
  `playtest --battle <troop> --runs N` measures the same in the engine.
- Tested patterns for clocks, schedules, visible enemies, stock and quests
  (`references/systems.md`).
- `rmmz flow`: an event as a flow diagram (HTML, Mermaid or a text outline) with its
  messages, choices, conditions, effects and endings; `rmmz stages variable <id>`: a
  quest variable across every event that sets or tests it.
- Interface: tested patterns for window look, HUD, main menu, title, message window and
  custom screens (`references/interface.md`); `rmmz playtest --ui <dir>` takes a picture
  of every standard screen.
- `rmmz deploy-check`: leftovers, development settings, unlisted maps and asset problems
  before shipping. `rmmz notes`: the notetags in use. `rmmz map register`: adopt a map file
  the editor does not list.
- Writes are refused when a file changed on disk after it was read (the editor saved
  in the meantime), so neither side silently loses work.

**Plugins**
- Scaffold an MZ plugin with a correct annotation header, parameter parsing and command
  registration.
- Lint: syntax, annotation types and defaults, `@command` versus `registerCommand`,
  plugin-name mismatches, `@base`/`@orderAfter` against the real load order.
- `rmmz plugin check`: runs a plugin's load-time code against stand-ins for the engine to
  catch load errors, unregistered commands and misspelt parameter names.
- Manage `js/plugins.js`: add, remove, enable, reorder, read parameters fully decoded
  (nested structs and arrays), set them.

**Trace and playtest**
- `rmmz trace` simulates an event against a state you describe (switches, variables,
  items, choices) and prints what it says and changes, including which page is active
  afterwards. No engine needed.
- `rmmz playtest --script` runs a scripted session in the real engine: set state, talk
  to events, answer choices, walk, and assert switches, variables, items, active event
  pages and the text that was shown. It prints the full transcript.
- Scripted steps also fight a troop on auto-battle and save/load through the game's own
  code (in memory, never touching your save files).
- `rmmz map check --runtime` asks the running game which tiles are passable, so
  pixel-movement and collision-map plugins are accounted for; `rmmz text check`
  measures every message line with the game's own font and message window.
- `rmmz playtest` boots the real game through the NW.js that ships with RPG Maker MZ, or a headless
  Chromium-family browser, and attaches over the DevTools protocol.
- Start a new game, jump to a map, tour every map with screenshots, run a common event,
  press through messages, evaluate expressions in the running game.
- Reports uncaught exceptions, the engine's error screen ("Failed to load ..."), console
  errors and missing files.

## Requirements

- Node.js 18 or newer. `rmmz playtest` needs Node.js 22+ (built-in WebSocket).
- For playtest: an RPG Maker MZ installation (its NW.js is found automatically in the
  usual Steam/standalone locations) **or** Edge/Chrome/Chromium.
- An RPG Maker MZ project. MV projects are detected; read-only commands mostly work, the
  rest assumes MZ.

## Install

As a skill for Claude Code, for all your projects:

```sh
git clone https://github.com/viniman27/rpgmaker-mz-skill
cd rpgmaker-mz-skill
./install.sh            # macOS / Linux  -> ~/.claude/skills/rpgmaker-mz
./install.ps1           # Windows PowerShell
```

For one game only, pass the game folder: `./install.sh /path/to/MyGame` installs into
`MyGame/.claude/skills/rpgmaker-mz`. The installers just copy `skills/rpgmaker-mz`; you
can do that by hand, and into any other agent's skills directory.

To use the CLI without an agent:

```sh
node skills/rpgmaker-mz/scripts/rmmz.mjs help
# optional shortcut
alias rmmz='node /path/to/rpgmaker-mz-skill/skills/rpgmaker-mz/scripts/rmmz.mjs'
```

## Quick start

Run from inside the game folder, or pass `--project <dir>`.

```sh
rmmz info                         # what is this project
rmmz validate                     # what is already broken
rmmz map show 3                   # look at map 3
rmmz event show 3 6               # read an event
rmmz refs switch 12               # who uses switch 12
rmmz switch new quest_started     # allocate a free switch, by name
rmmz db add item name=Hi-Potion price=300
rmmz run add-chest.mjs --dry-run  # preview an edit script
rmmz run add-chest.mjs
rmmz trace 3 6 --item 5=1 --times 2   # simulate an event with item 5 in the bag
rmmz tileset sheet 3 --out art/      # labelled pictures of tileset 3
rmmz map build room.json --render art/room.png
rmmz playtest --map 3 --screenshot shot.png
rmmz restore latest               # undo the last write
```

An edit script:

```js
// add-chest.mjs
export default async ({ project, addEvent, cond, ops }) => {
  const opened = ops.allocate(project, "switch", "ruins_chest_opened");
  addEvent(4, {
    name: "Chest", x: 12, y: 7,
    pages: [
      { image: { characterName: "!Chest", characterIndex: 0 },
        list: b => b.se("Chest1").item(7, 3).text("Found 3 Ethers!").switch(opened, true).selfSwitch("A", true) },
      { conditions: { selfSwitch: "A" },
        image: { characterName: "!Chest", characterIndex: 0, direction: 8 },
        list: b => b.text("It's empty.") },
    ],
  });
};
```

With an agent, just ask: "add a locked door on map 4 that needs the Rusty Key", "why
does the game freeze when I enter the cave?", "write a plugin that shows the current
quest on the map screen". The skill tells the agent how to use the tools.

## Command overview

```
Inspect   info · validate · map list|show|tile|render|check · tileset list|sheet|chars ·
          event list|show · ce list|show ·
          troop list|show · db list|get · switch|variable list · refs · find · assets ·
          world · diff · plugin list|info|params|lint|conflicts
Change    switch|variable new|name · db add|set · map new|resize|paint|build|copy|shadows ·
          tileset add|flag ·
          event add|move|copy|delete · text export|import ·
          plugin new|add|remove|enable|disable|move|set · run · fix · restore
Test      trace · playtest
```

`rmmz help` prints every option. All commands take `--json`; writers take `--dry-run`.
The references under `skills/rpgmaker-mz/references/` document the details and are
written to be read by people as well as agents.

## Safety

- **The editor overwrites external edits.** RPG Maker MZ keeps the project in memory and
  rewrites the files on Save. `rmmz` warns when the editor is running; close the project
  without saving and reopen it after edits.
- Every file `rmmz` overwrites is first copied to `.rmmz-backups/<timestamp>/` inside the
  project. `rmmz restore` lists the sets, `rmmz restore latest` puts the newest back. Add
  `.rmmz-backups/` to your `.gitignore`.
- Writes are atomic (temp file, then rename). The tool never touches `js/rmmz_*.js`,
  `img/`, `audio/` or save files.
- Playtest blocks the game from writing save files (a project with autosave on would
  otherwise overwrite your autosave slot on every map transfer). `--allow-save` lifts it.

## Limits

- Map building works from a plan and from looking at renders; it does not model
  collision from pixel-movement or collision-map plugins, and the static render does
  not show pictures, lighting or plugin-drawn layers (the playtest screenshot does).
- Graphics packs are yours to license. The tool copies tileset images into the project
  you point it at and nowhere else.
- Static analysis sees event commands, page conditions, database fields and literal ids
  in scripts. What a plugin does internally is invisible to it.
- Playtest does not play battles or judge whether an event is fun, only whether it runs.
- The editor's Battle Test / Event Test are not reproduced.
- MV projects are out of scope beyond reading.

## Development

```sh
npm test
```

The tests build a synthetic project in a temp folder; nothing from the RPG Maker runtime
is bundled or required. To also check the autotile table against the engine's own
drawing table, point `RMMZ_CORE` at a project's `js/rmmz_core.js`.

Event command layouts live in one table (`scripts/lib/commands.mjs`), read off
`Game_Interpreter` in corescript 1.10.0; `references/event-commands.md` is generated from
it with `rmmz doc commands`.

Issues and pull requests are welcome, especially: commands whose parameters changed in a
newer corescript, annotation types the linter does not know, and runner locations for
other platforms.

## Related work

Projects that explore the same space and are worth knowing; no code from them is used here:
[nightquill/rpgmaker-agent-skills](https://github.com/nightquill/rpgmaker-agent-skills),
[Redseb/rpgmaker-mz-mcp](https://github.com/Redseb/rpgmaker-mz-mcp),
[NixonMSilva/mcp-rpg-maker-mz](https://github.com/NixonMSilva/mcp-rpg-maker-mz),
[Moiyri/rpgmaker-skills](https://github.com/Moiyri/rpgmaker-skills).

## License

MIT, see [LICENSE](LICENSE).

RPG Maker is a trademark of Gotcha Gotcha Games Inc. / KADOKAWA CORPORATION. This is an
independent project, not affiliated with or endorsed by them. It contains no engine
code and no assets from RPG Maker; you need your own licensed copy to make games.
