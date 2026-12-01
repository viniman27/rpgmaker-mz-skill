# Project anatomy

Facts here were checked against corescript 1.10.0 and the editor's own `newdata` template.

## Contents

- [Folder layout](#folder-layout)
- [How the editor and the game use these files](#how-the-editor-and-the-game-use-these-files)
- [On-disk layout of each file](#on-disk-layout-of-each-file)
- [Ids](#ids)
- [Map files](#map-files)
- [Events and pages](#events-and-pages)
- [Command lists](#command-lists)
- [Common events and troops](#common-events-and-troops)
- [System.json](#systemjson)
- [Message control codes](#message-control-codes)
- [Notetags](#notetags)

## Folder layout

```
game.rmmzproject        marker file, contains "RPGMZ <editor version>"
index.html, package.json
data/                   everything the editor's database and maps hold
  System.json           title, start position, switch/variable names, terms, sounds
  Actors Classes Skills Items Weapons Armors Enemies Troops States
  Animations Tilesets CommonEvents      .json, one array each
  MapInfos.json         the map tree
  MapNNN.json           one per map, NNN zero-padded to 3 digits
js/
  main.js               boot loader
  rmmz_core|managers|objects|scenes|sprites|windows.js   the engine — do not edit
  plugins.js            which plugins load, in which order, with which parameters
  plugins/*.js          the plugins themselves
  libs/                 pixi, effekseer, pako, localforage, vorbis decoder
img/<kind>/             characters, faces, tilesets, pictures, parallaxes, battlebacks1/2,
                        enemies, sv_actors, sv_enemies, system, titles1/2, animations
audio/bgm|bgs|me|se/    .ogg (and .m4a for some browsers)
effects/                Effekseer .efkefc files and their textures
movies/                 .webm / .mp4
save/                   created by desktop playtests and builds
```

Plugins may add their own files under `data/` (for example a `QSprite.json`). `rmmz`
leaves files it does not know alone and preserves their formatting when asked to save them.

## How the editor and the game use these files

- The **editor** reads the whole project when it opens and keeps it in memory. Save
  rewrites the files of everything it considers changed, and for the database that means
  all of them. Anything changed on disk meanwhile is overwritten without warning. After
  editing files outside the editor: close the project without saving, reopen it.
- `rmmz` protects the other direction too: when a file changed on disk between the
  moment a command read it and the moment it writes, the write is refused and nothing
  is saved. Run the command again (`--overwrite-newer` exists for the rare case where
  discarding the newer content is intended).
- The **game** loads every database file at boot (`DataManager.loadDatabase`) into
  `$dataActors`, `$dataItems`, ... and loads `MapNNN.json` into `$dataMap` on each map
  change. A playtest that is already running does not see database edits until it is
  restarted (F5 reloads it).
- The editor's playtest runs the project folder directly in NW.js with the argument
  `test`; there is no build step.

## On-disk layout of each file

The editor always writes these exact shapes. `rmmz` reproduces them byte for byte, so its
edits produce minimal diffs and the editor's next save does not reshuffle the file.

| File | Layout |
|---|---|
| Database arrays, `MapInfos.json` | `[`, newline, one element per line (compact JSON), `]` — no trailing newline |
| `MapNNN.json` | `{`, newline, all scalar properties on one line, `"data":[...]` on one line, `"events":[` then one event per line, `]`, `}` |
| `System.json` | a single line |
| `js/plugins.js` | two comment lines, `var $plugins =`, `[`, one plugin per line, `];` |

Strings are UTF-8 without escaping non-ASCII characters. Key order is fixed per object
type (mostly alphabetical, with `id` first); keep the order of whatever you are editing.

## Ids

- Every database array starts with `null`; the entry with id N is at index N and its `id`
  field equals N. The engine indexes by position and trusts `id` for display.
- Do not delete or reorder entries. To retire one, blank its name. Only `MapInfos` and a
  map's `events` array may contain `null` holes (deleted maps and events).
- The maximum is simply the array length. Adding a row at the end is what "Change
  Maximum" does in the editor.
- `System.switches` and `System.variables` are arrays of names; index 0 is `""`. A switch
  or variable id beyond the array still works at runtime but the editor cannot show it.
- 0 means "none" in optional references (`animationId: 0`, an empty equipment slot).
  `animationId: -1` on a skill means "normal attack".

## Map files

```json
{ "autoplayBgm": false, "bgm": {"name":"","pan":0,"pitch":100,"volume":90},
  "autoplayBgs": false, "bgs": {...},
  "battleback1Name": "", "battleback2Name": "", "specifyBattleback": false,
  "disableDashing": false, "displayName": "", "note": "",
  "encounterList": [{"regionSet":[],"troopId":1,"weight":10}], "encounterStep": 30,
  "parallaxName": "", "parallaxLoopX": false, "parallaxLoopY": false,
  "parallaxSx": 0, "parallaxSy": 0, "parallaxShow": true,
  "scrollType": 0, "tilesetId": 1, "width": 17, "height": 13,
  "data": [ /* width*height*6 tile ids */ ],
  "events": [ null, {event}, ... ] }
```

`scrollType`: 0 no loop, 1 loop vertically, 2 loop horizontally, 3 both.
`MapInfos` entry: `{id, expanded, name, order, parentId, scrollX, scrollY}`; `name` is the
editor's tree name, `displayName` in the map file is what the player sees. Tile data is
covered in `maps-and-tiles.md`.

## Events and pages

```json
{ "id": 3, "name": "EV003", "note": "", "x": 12, "y": 7, "pages": [ {page}, ... ] }
```

The engine uses the **last** page whose conditions are all true (it scans from the highest
page down). No page true means the event is not on the map.

```json
{ "conditions": { "switch1Valid": false, "switch1Id": 1, "switch2Valid": false, "switch2Id": 1,
                  "variableValid": false, "variableId": 1, "variableValue": 0,
                  "selfSwitchValid": false, "selfSwitchCh": "A",
                  "itemValid": false, "itemId": 1, "actorValid": false, "actorId": 1 },
  "image": { "tileId": 0, "characterName": "", "characterIndex": 0, "direction": 2, "pattern": 1 },
  "moveType": 0, "moveSpeed": 3, "moveFrequency": 3,
  "moveRoute": { "list": [{"code":0,"parameters":[]}], "repeat": true, "skippable": false, "wait": false },
  "priorityType": 0, "trigger": 0,
  "walkAnime": true, "stepAnime": false, "directionFix": false, "through": false,
  "list": [ ...commands..., {"code":0,"indent":0,"parameters":[]} ] }
```

- A condition only counts when its `...Valid` flag is true. The variable condition is
  "variable >= value". Item means the party has it; actor means the actor is in the party.
- `trigger`: 0 action button, 1 player touch, 2 event touch, 3 autorun, 4 parallel.
- `priorityType`: 0 below characters, 1 same as characters (solid), 2 above characters.
- `moveType`: 0 fixed, 1 random, 2 approach, 3 custom (`moveRoute`). `moveSpeed` 1-6,
  `moveFrequency` 1-5.
- `image.direction`: 2 down, 4 left, 6 right, 8 up. `pattern` 0-2. A character sheet
  whose file name starts with `!` is not shifted up 6 px and ignores bush opacity; `$`
  marks a single-character sheet; both can be combined.
- Self switches (A-D) are stored per (map id, event id, letter) and survive leaving the
  map. Copying an event to a new id gives it fresh, OFF self switches.

## Command lists

Each command is `{"code": N, "indent": I, "parameters": [...]}`. The full table is in
`event-commands.md`. Structure rules the interpreter depends on:

- The list ends with `{"code":0,"indent":0,"parameters":[]}`.
- A block opener (111 If, 411 Else, 112 Loop, 402 When, 403 When Cancel, 601/602/603
  battle results) is followed by its body at `indent + 1`, and that body always ends with
  a code-0 command at the body's indent, even when the body is empty.
- Blocks are closed at the opener's indent: 111 ... (411 ...) 412; 102 402... (403) 404;
  112 ... 413; 301 601 (602) (603) 604.
- Continuation lines must directly follow their parent at the same indent: 401 after 101
  (message text), 405 after 105, 408 after 108 (comments), 655 after 355 (script),
  505 after 205 (route steps, for the editor's display), 605 after 302 (shop goods),
  657 after 357 (plugin command arguments, display only).
- Skipping works by indent: when a branch is not taken, the interpreter advances until
  the indent drops back. A wrong indent therefore changes which commands run, without
  any error.

A message is one 101 followed by up to four 401 lines (a window shows four lines; more
continue on a second page of the same window).

## Common events and troops

`CommonEvents.json` entry: `{id, name, trigger, switchId, list}` with `trigger` 0 none
(called), 1 autorun, 2 parallel — the last two run while `switchId` is ON, on any map.
A common event called from a map event runs with that event as "this event", so self
switch commands inside it act on the caller.

`Troops.json` entry: `{id, name, members: [{enemyId, x, y, hidden}], pages: [...]}`. Each
page is `{conditions, span, list}`; `span` 0 = once per battle, 1 = once per turn,
2 = every moment the conditions hold. A page with no condition enabled never runs.
Conditions: `turnEnding`, `turnValid` with `turnA + turnB * X`, `enemyValid`
(`enemyIndex`, `enemyHp` percent), `actorValid` (`actorId`, `actorHp` percent),
`switchValid` (`switchId`).

## System.json

Useful fields: `gameTitle`, `locale`, `startMapId`/`startX`/`startY`, `partyMembers`,
`switches`, `variables`, `elements`, `skillTypes`, `weaponTypes`, `armorTypes`,
`equipTypes` (name arrays indexed by type id, element 0 is `""`), `terms`
(`basic`, `commands`, `params`, `messages`), `sounds` (the 24 system sound effects),
`titleBgm`, `battleBgm`, `victoryMe`, `defeatMe`, `gameoverMe`, `boat`/`ship`/`airship`,
`optSideView`, `optAutosave`, `optFollowers`, `battleSystem` (0 turn-based, 1 time
progress active, 2 time progress wait), `tileSize`, `advanced` (`screenWidth`,
`screenHeight`, `uiAreaWidth`, `uiAreaHeight`, fonts), `versionId` (changes on every
editor save; saves made with a different value reload the map on load).

## Message control codes

Usable in Show Text, choices, scrolling text and most database text. In JSON each
backslash is doubled (`"\\V[1]"`); in an EventBuilder string write `"\\V[1]"` as well.

| Code | Effect |
|---|---|
| `\V[n]` | value of variable n |
| `\N[n]` | name of actor n |
| `\P[n]` | name of party member n (1 = leader) |
| `\G` | currency unit |
| `\C[n]` | text colour n from the window skin (0 resets) |
| `\I[n]` | icon n |
| `\{` `\}` | larger / smaller text |
| `\PX[n]` `\PY[n]` | shift the text position on this line |
| `\FS[n]` | font size |
| `\\` | a literal backslash |
| `\$` | open the gold window |
| `\.` `\|` | wait 15 / 60 frames |
| `\!` | wait for a button press |
| `\>` `\<` | show the rest of the line instantly / stop doing so |
| `\^` | do not wait for input at the end of the message |

`\V[\V[n]]` nests. Lines are not wrapped automatically: keep them within the window
width (about 50 half-width characters at the default 816 px without a face image,
about 40 with one), or use a word-wrap plugin.

## Notetags

Every database row, map and event has a free-text `note`. At load, the engine parses it
into `meta` (`DataManager.extractMetadata`): `<key:value>` becomes `meta.key = "value"`
(a string, not trimmed) and `<key>` becomes `meta.key = true`. Plugins read
`$dataItems[id].meta`, `$dataMap.meta`, `event.event().meta`. Notes are how most plugins
are configured per entry, so read the plugin's help before removing or rewriting one.
