# Designing maps

How to go from "here is a tileset" to a map that looks deliberate. The mechanics of tile
ids, layers and flags are in `maps-and-tiles.md`; this file is the workflow and the craft.
`map-recipes.md` has the concrete constructions: several rooms on one map, doors,
exteriors (streets, buildings), light and night, collision for big objects, clutter.
Read it before a map that is more than one plain room.

## Contents

- [The loop](#the-loop)
- [Step 1: learn the tileset](#step-1-learn-the-tileset)
- [Step 2: write the blueprint](#step-2-write-the-blueprint)
- [Step 3: look, then fix](#step-3-look-then-fix)
- [Bringing in a new tileset](#bringing-in-a-new-tileset)
- [Objects that are not tiles](#objects-that-are-not-tiles)
- [Walls and rooms](#walls-and-rooms)
- [What makes a scene interesting](#what-makes-a-scene-interesting)
- [The quality bar](#the-quality-bar)
- [Blueprint reference](#blueprint-reference)
- [Other tools](#other-tools)

## The loop

```
rmmz tileset sheet <tilesetId> --out art/        1. look at the art, note ids
rmmz tileset preview <tilesetId> 56:2x3 ... --out art/p.png    confirm which tiles form one object
(write blueprint.json)                           2. plan the room in text
rmmz map build blueprint.json --render art/m.png 3. build and LOOK at the picture
(edit blueprint, build again)                    4. repeat until it reads well
rmmz map check <id> --runtime                    5. everything reachable, with the game's real collision?
rmmz playtest --map <id> --whole-map out.png     6. the real thing: tint, glow, animation frames, plugins
(self-critique against the quality bar)          7. fix the worst three things, or say what is left
```

You cannot design a map you have not seen. Every step that produces an image is there to
be opened and looked at. The first build is never right: objects land one tile off, a
"desk" turns out to be the top half of something, a floor clashes with the wall. Expect
three or four rounds.

## Step 1: learn the tileset

`rmmz tileset list` shows which tileset each map uses and which image is in each slot.
`rmmz tileset sheet <id> --out <dir>` writes one labelled picture per sheet. Start with the
plain sheets to see what exists, then zoom into regions of interest with
`rmmz tileset preview <id> <firstId>:8x4 ...` (2x, every tile labelled). `--split` cuts each
dense sheet into four 2x quadrants when you need to read all of it:

- **A1-A4 (autotiles)**: one 3x3 sample island per kind, so the border style is visible.
  The number under it is the id to paint with. `WALL` marks wall-type autotiles.
- **A5, B, C, D, E**: the sheet as drawn by the artist, each tile with its id underneath.
  Objects larger than one tile sit together exactly as in the source image.
- Legend symbols are single characters; any Unicode character works when ASCII runs out.
- Label colour is the passability flag: green walkable, red blocked, yellow "star"
  (drawn above the player: tree tops, lamp heads, upper halves of tall furniture),
  orange partly blocked.

Open the pictures and write down what you will use, with sizes (`--scale 2` makes a
sheet easier to read; `--sheet B,C` limits which ones are written). A multi-tile object
is described by its top-left id plus width and height. Ids run 8 to a row: the tile to
the right is `id + 1` and the tile below is `id + 8`. (A B-E picture shows 16 columns
because it is two 8-column halves side by side; ids continue down the left half first.)

Catalog pictures do not say where one object ends and the next begins. Before planning,
run a **palette test** on everything you are not sure of:

```
rmmz tileset preview 10 12:2x2 58:2x2 83:5x2 232:2x2 --out art/palette.png
```

Each block is drawn large from consecutive tiles, every tile labelled with its id
(`EMPTY` marks fully transparent tiles, which do not belong to the object). A block that
shows a whole thing is right; one that shows half a bed and half a cabinet has the wrong
size or id. This step saves a build round every time. It is also how to compare ground
kinds side by side before committing to a floor.

Then record what you learned:

```json
{ "tiles": {
    "floor_dark": 3392, "rug_orange": 3728, "ceiling": 5888, "wall_teal": 6368,
    "bed":   { "id": 12,  "w": 2, "h": 2 },
    "desk":  { "id": 232, "w": 2, "h": 2 },
    "plant": { "id": 227, "w": 1, "h": 1 },
    "lamp_wall": { "id": 129, "w": 2, "h": 1 }
} }
```

Save this as a file next to your blueprints (for example `tiles-<tileset>.json`) and
reuse it with `"use"`; the next map with the same tileset starts from knowledge instead
of from zero. Name things by what they are and note colour or style in the name, since
you will choose among them later without the picture in front of you.

Sheets B-E have a left half (ids 0-127 of the sheet) and a right half (128-255) shown
side by side: an object never spans the middle. If a width seems to cross column 8, you
misread the id.

Existing maps are the other source of truth. `rmmz tileset used <id> --out used.png` lists
the tiles the project's maps already use, most used first, with where: the project's own
vocabulary, to reuse before reaching for something new. `rmmz map tile <map> x,y` tells
you which ids a mapper used for something you can see in `rmmz map render`.

Two ground kinds that look different in the catalog can be the same grey side by side:
`rmmz tileset preview <id> --floors 2816,2864,2912 --out floors.png` lays them next to each
other with their real borders.

## Step 2: write the blueprint

A blueprint is a small JSON file: a legend mapping one character to what goes on each
layer of a cell, and rows of characters.

```json
{
  "new": { "name": "Apartment", "tileset": 10, "displayName": "Apartment 4B" },
  "entry": [7, 9],
  "use": "tiles-neon-interior.json",
  "legend": {
    "#": { "ground": "ceiling" },
    "W": { "ground": "wall_teal" },
    "L": { "ground": "wall_teal", "object": "lamp_wall" },
    ".": { "ground": "floor_dark" },
    "r": { "ground": "floor_dark", "overlay": "rug_orange" },
    "B": { "ground": "floor_dark", "object": "bed" },
    "D": { "ground": "floor_dark", "object": "desk" }
  },
  "rows": [
    "###############",
    "#WWWWLWWWLWWWW#",
    "#WWWWWWWWWWWWW#",
    "#B.......D....#",
    "#.............#",
    "#...rrrrrr....#",
    "#...rrrrrr....#",
    "#.............#",
    "###############"
  ]
}
```

- Layers per cell: `ground` (an A tile), `overlay` (a second A tile drawn on top: rugs,
  paths, puddles), `object` and `top` (B-E tiles; use `top` when two objects share a
  cell, such as a vase on a table), `region`.
- Keep the rows for the floor plan (ceiling, wall, floor types, rugs) and place
  furniture by coordinate with `"objects"`:

  ```json
  "objects": [
    { "tile": "bed",   "x": 1, "y": 3 },
    { "tile": "desk",  "x": 9, "y": 3 },
    { "tile": "vase",  "x": 9, "y": 3, "layer": "top" },
    { "tile": "lamp_wall", "x": 5, "y": 1 }
  ]
  ```

  `x`, `y` is the object's top-left cell; `layer` is `object` (default), `top` (a second
  object on the same cell, such as a vase on a desk) or `overlay`. All placement
  problems are reported together. A legend entry may also carry an `object`, which is
  handy for something repeated many times (a row of stools); a multi-tile object in the
  legend sits on the cell of its top-left corner.
- Autotile borders, wall shapes and the editor's wall shadows are computed for you.
- `map build` replaces all tiles of the map and leaves events alone, so it is safe to
  rebuild as often as you like. To change an existing map by hand-placed pieces instead,
  use `rmmz map paint` / `rmmz map copy`.
- `"map": <id>` rebuilds an existing map (it is resized to the rows); `"new"` creates one,
  and building the same `"new"` blueprint again rebuilds that map (matched by name).
- Make the map at least as large as the screen (17x13 tiles at the default resolution):
  a smaller map is drawn in the top-left corner with black bands. Pad a small room with
  ceiling on all sides; the build warns when it is too small.
- `--dry-run --render file.png` renders the result without saving anything.

Count columns carefully: every row must have the same length, and coordinates in the
rendered picture's ruler are the ones events and transfers use.

## Step 3: look, then fix

Open the render. Go through this list every time:

1. **Objects whole?** A bed missing its foot, a monitor without its stand, a cabinet cut
   in half: the size in your tile notes is wrong. Fix the notes, not just this map.
2. **Objects on the right surface?** Wall-mounted things (screens, lamps, vents, signs)
   go on wall cells; floor things on floor cells. Furniture against the back wall
   starts on the first floor row, and its tall top may overlap the wall above it: put
   that upper part on the wall row's `object` layer.
3. **Readable floor plan?** Can you tell where to walk? Is the exit obvious?
4. **Dead space?** Large empty rectangles of floor read as unfinished.
5. **Repetition?** The same object in a row five times looks stamped.
6. **Zoom in.** `rmmz map render <id> --out z.png --crop x0,y0,x1,y1 --scale 2` on each
   zone: half-tile misalignments and cut objects hide at full-map scale.
7. Read the build's notes: it lists object tiles that are still fully walkable (decide
   which are furniture and `block` them) and warns about walls opened by walkable tiles.
8. Then `rmmz map check <id> --runtime`: blocked tiles come from the tileset's flags, so a
   walkable "table" means the flag is wrong (see below), not the map.

## Bringing in a new tileset

A graphics pack (files named like `Something_A2.png`, `Something_B.png`) becomes usable
in three steps:

```
rmmz tileset add --name "Neon Interior" --A2 pack/Inside_A2.png --A4 pack/Inside_A4.png \
     --A5 pack/Inside_A5.png --B pack/Inside_B.png --C pack/Inside_C.png --D pack/Inside_D.png
rmmz tileset sheet <newId> --out art/
rmmz tileset flag <newId> block 5888,6368          autotile ids: the whole kind
rmmz tileset flag <newId> block 12-13,20-21,232-233,240-241
rmmz tileset flag <newId> star 129-130,227
```

- The suffix tells the slot: `_A1` animated water, `_A2` ground, `_A3` building walls,
  `_A4` walls and ceilings, `_A5` plain ground tiles, `_B`..`_E` objects. Images are
  copied into `img/tilesets`. A size warning means the pack is for another tile size.
- A pack often ships variants (three A2 files, `B` and `Bv2`). One tileset has one image
  per slot: pick the variant you want per slot, put an extra object sheet in a free
  B-E slot, or register a second tileset for the other look. Files already present in
  `img/tilesets` with the same content are reused; a same-named file with different
  content is refused rather than overwritten.
- **A new tileset has every tile walkable.** Passability is not in the images; someone
  has to say which tiles block. Do it from the catalog pictures: ceilings and wall faces
  `block`; furniture and machines `block`; anything that should hide the player when
  they walk behind it (tops of tall objects, hanging lamps, tree crowns) `star`; rugs,
  floor markings, shadows and decals stay walkable.
- **Things mounted on a wall must be `star`.** Passability comes from the topmost tile
  that is not star, so a walkable sign, screen, window or poster placed on a blocked
  wall cell makes that cell walkable and the player walks into the wall. `map build`
  warns about it and prints the `tileset flag ... star` command to run.
- Chairs and stools: the usual convention is to leave them walkable (or `star` for a
  tall back) so seating areas do not become a maze; block tables and counters.
- Ids and ranges: `34-39,48` is tiles 34 to 39 and 48. A single autotile id means all 48
  shapes of that kind; a range is taken literally, so `5888-8191` is every A4 tile.
  `counter`, `bush`, `ladder`, `damage` are added on top of pass/block; `block`, `pass`
  and `star` replace each other. Regenerate the sheet afterwards and
  the label colours show your work. `--flags-from <id>` clones the flags of a tileset
  that uses the same images.
- Flags belong to the tileset: changing one changes every map that uses the tileset.
  `rmmz tileset flag` lists the other maps that use the tiles you touched.
- Other flags: `counter` (talk across it: shop counters, reception desks), `bush`,
  `ladder`, `damage`, `terrain=N`, and per-direction `up=closed` etc. for ledges.
- Packs are usually licensed assets. Use them in the user's project; never copy them
  anywhere else, and do not publish catalog pictures of them.

A pack's `characters/` folder goes to `img/characters` (copy the files): those are the
animated and oversized objects described next.

## Objects that are not tiles

Tiles are limited to the grid, to four layers, and to no animation. Packs therefore ship
doors, flickering signs, big trees, vehicles, glowing lights and machines as **character
sheets**, placed as events with no commands.

```
rmmz tileset icons --out art/icons.png       the icon sheet with every iconIndex labelled (for items, skills, states)
rmmz tileset chars --grep light              what is available, with frame sizes
rmmz tileset chars "!$Neon_Sign" --out art/lights.png     labelled contact sheet
```

A sheet's file name tells its shape: `$` = one character per file (3 patterns x 4
directions), otherwise 8 characters (index 0-7), each 3 x 4. For object sheets the four
"directions" are usually four different objects or animation states, and the three
"patterns" are animation frames. Look before assuming: on some sheets the three patterns are three different
objects or colours, not frames, and `stepAnime` would cycle through them. An event shows
the frame chosen by `direction` (2, 4, 6, 8 = rows top to bottom) and `pattern`
(0, 1, 2 = columns). The contact sheet draws a faint tile grid in each frame with the
event's own tile outlined in green, so you can see how far the picture reaches. The frame's bottom
centre sits on the event's tile and it extends upward and sideways from there, so a
144x192 px lamp post on (10,8) covers three tiles of width and four of height above it.

In a blueprint:

```json
"decor": [
  { "name": "neon_sign", "x": 6, "y": 2, "sheet": "!$Neon_Sign", "direction": 4,
    "pattern": 0, "priority": "above", "through": true, "stepAnime": true },
  { "name": "vending",   "x": 12, "y": 3, "sheet": "!Street_Objects", "index": 3,
    "direction": 2, "priority": "same" }
]
```

`rmmz tileset chars <sheet> --out f.png` also prints, for every row, where the drawn pixels
sit relative to the event's tile and whether the three patterns are an animation, three
different pictures, or identical. Use those numbers to place tall and wide objects.

`priority`: `below` (floor decals, light pools), `same` (solid things you bump into),
`above` (things overhead). Solid decoration gets an invisible blocked tile under it;
`"footprint": [w, h]` extends that to the ground area of a big object, `"blend": "add"`
and `"opacity"` turn a glow sheet into light (see `map-light.md`). `stepAnime: true` cycles the three patterns, which is how
flicker and glow animations play; leave it off for a static object. Decoration is
created with direction fix on, so nothing turns it to another row (another object) when
the player interacts. `through: true` lets the player walk through it.
Decoration events are recreated on every build and never touch your other events.
Solid decoration blocks one tile only (its own); block the rest of a big object's
footprint with the tiles beneath it or with flags.

Use these for the things that make a place feel alive: one animated sign, a flickering
light, steam, a parked vehicle. A handful per screen, not dozens: every event costs a
little performance.

## Walls and rooms

Interiors in RPG Maker are drawn in a slanted top-down view with fixed conventions:

- The **ceiling** (an A4 "roof" kind, the first, third and fifth rows of an A4 sheet) is
  the dark mass surrounding the room. Fill everything outside the room with it.
- The **wall face** (an A4 `WALL` kind, usually the kind directly below its matching
  ceiling in the sheet) sits on the rows directly under the ceiling at the *back* of the
  room: two tiles tall is the standard, one for low rooms, three for halls. Side and
  front walls show no face, only ceiling.
- The floor starts under the wall face. The build adds the editor's half-tile shadow
  where a wall casts onto the floor to its right.
- A doorway in the back wall is a gap in the wall face with a door object or event in
  it; an exit at the front is a gap in the bottom ceiling row with a floor tile.
- Room sizes that feel right at 48 px tiles and a 17x13-tile screen: 7x5 floor is a
  small room, 11x7 comfortable, larger than the screen makes it scroll. Leave the
  ceiling border at least one tile thick on the sides and bottom.

Exteriors use A3 (building walls and roofs, as `WALL` autotiles that form rectangles),
A2 for ground and A1 for water; paint big ground areas first, then paths as `overlay`.

## What makes a scene interesting

- **Purpose first.** Decide what the room is for and who uses it, then furnish it for
  that: a workshop has benches along the walls and one cleared work area; a bar has a
  counter, stools, a few tables, a back door. Arbitrary furniture reads as random.
- **Structure before detail.** Shape, entrances and the walking route first; big
  furniture second; small clutter last.
- **Avoid the rectangle.** An L-shape, an alcove, a pillar, a raised section or a wall
  stub breaks the box at almost no cost. Rooms need not be symmetrical.
- **Anchor and cluster.** Furniture lives against walls and in corners, in groups that
  make sense together (desk + chair + terminal + bin). Leave one clear open area rather
  than spreading objects evenly. Odd-numbered groups look more natural than pairs.
- **Guide the eye.** One focal point per screen: the lit sign, the big machine, the
  window. Rugs, floor changes and light pools lead toward it and toward exits.
- **Vary the floor.** Two or three ground types with a reason (work area, walkway,
  wet area), and an overlay rug or marking to break large surfaces.
- **Show use.** A knocked-over chair, an open locker, cables, stains, a half-eaten
  meal. Lived-in detail in a few places tells more than uniform tidiness.
- **Light and colour.** In dark sets such as cyberpunk, a few coloured light sources
  against muted walls do the work; keep one accent colour dominant per room.
- **Keep it playable.** Paths two tiles wide where the player passes often, nothing
  hidden behind tall objects, interactive things visibly different from decoration,
  entrances arriving on a tile with room to step.
- **Match the game.** Look at two or three existing maps first
  (`rmmz map render <id> --out ...`) and stay in their density, palette and room size.

## The quality bar

A map is done when a stranger looking at the picture can say what the place is, who
uses it and what just happened there. Before reporting, open the final in-game picture
and answer these honestly:

1. **Purpose**: is it obvious what this place is for, without a caption?
2. **Zones**: are there distinct areas with different jobs (and, between rooms,
   different walls and floors)?
3. **Shape**: is the outline something other than a rectangle? Does the skyline or the
   wall line vary?
4. **Groups**: does furniture sit in clusters that make sense together, against walls
   and in corners, with one clear open area?
5. **Use**: are there signs of the people who use it, concentrated where they would be,
   and at least one detail specific to *this* owner?
6. **Focus**: is there one thing the eye goes to first, and does light or the floor lead
   to it and to the exit?
7. **Surfaces**: is the floor more than one flat material? Are the walls dressed without
   being a shoulder-to-shoulder strip of objects?
8. **Light**: does the mood fit (tint, glow), and does every bright spot have a source?
9. **Wholeness**: is every object complete, on the right surface, aligned, not floating?
10. **Play**: can the player reach everything they should (`--runtime`), is the exit
    marked, are paths wide enough, is nothing important hidden?

Then write the self-critique: a score out of 10 for "looks hand-made and lived-in" and
the three things that most hold it back. If any of the three can be fixed with the
tiles and objects available, fix it and build again; report the ones that cannot (no
suitable tile, needs a lighting plugin, needs the user's decision). Do not report a
first build as finished, and do not hide the weaknesses.

## Blueprint reference

| Key | Meaning |
|---|---|
| `map` | Id of an existing map to rebuild (resized to the rows) |
| `new` | `{ name, tileset, parent, displayName }` to create a map instead |
| `size` | `[width, height]`: lets `rows` be left out when the plan is given by `rooms` |
| `ceiling` | Ground tile that fills everything outside the rooms |
| `light` | `{ ambient, sun, shafts, haze, dapple, zones, ceiling, occlusion, bounce, dark, vignette, variable, player, lights, windows, glowing, doorLight, reflect, grade, exposure }`; lights and window light are normally declared on their emitter with `"light"` / `"window"` on an `objects` or `decor` entry: baked light and darkness with walls stopping it (`map-light.md`); decor entries take `light` too |
| `rooms` | `[{ name, x, y, w, h, wall, wallHeight, floor, overlay, region }]`: wall face and floor rectangles (`map-recipes.md`) |
| `doors` | `[{ type: "bottom"\|"side"\|"back", x, y, width\|height, floor, mat, sheet, ... }]`: carved openings (`map-recipes.md`) |
| `flags` | `{ block: [...], star: [...], pass: [...], counter: [...] }` by tile name, id or `"34-39"`: passability applied before building |
| `events` | Simple interactive events owned by the plan: `name, x, y, sheet, index, text, speaker, transferTo, note, offset` |
| `tileset` | Switch the map to another tileset id |
| `entry` | `[x, y]` where the player arrives; used for the reachability check |
| `use` | Path (relative to the blueprint) of a JSON file with shared `tiles` |
| `tiles` | Names: `"name": id` or `"name": { "id", "w", "h" }`; override `use` |
| `legend` | One character -> `{ ground, overlay, object, top, region, shadow }`; values are tile names or ids. A space is an empty cell. An explicit `shadow` (0-15, 0 = none) overrides the automatic wall shadow on that cell |
| `rows` | Equal-length strings, top to bottom |
| `regions` | `{ "5": [[x0, y0, x1, y1], ...] }` rectangles of a region id |
| `shadows` | `false` to skip automatic wall shadows |
| `objects` | `[{ tile, x, y, layer }]`: tiles placed by coordinate; `layer` is `object` (default), `top` or `overlay`. `"repeat": { "to": [x, y], "every": n }` (or `"count": n`) lays a row of them at even steps; it works on `decor` too. `"light"` / `"window"` make the object a light source (map-recipes.md) |
| `states` | `{ name: { changes } }`: the same place in another condition (night, alert, abandoned), built with `--state name`; see map-recipes.md |
| `exits` | `[[x, y], ...]`: where a road leaves by the edge of the map, for the checks that follow routes |
| `mood` | `{ "tint": [r, g, b, gray], "weather": "rain"\|"storm"\|"snow", "power": 1-9 }`: a parallel event that keeps a screen tint and weather on this map |
| `decor` | Decoration events: also `center: [x, y]` (aim by the art's centre), `offset: [dx, dy]` (pixels, needs the helper plugin), `on: true` (stand it on the furniture in its cell, aligned from the pixels), `animate: "directions"`, `footprint: [w, h]`, `block`, `blend: "add"`, `opacity`, `strength`; see below and `map-recipes.md`. Basic keys: `name, x, y, sheet` (or `tile`), `index, direction, pattern, priority, through, stepAnime, directionFix, note` |

`rmmz map build <file> [--render out.png] [--no-grid] [--no-labels] [--dry-run] [--json]`.
The render has a coordinate ruler and event labels by default; drop them for a clean
picture to judge the look. Errors name the symbol
and the cell. Warnings to act on: a tile from a sheet the tileset does not have (it
would be invisible), B-E tiles on a ground layer, unreachable events.

## Other tools

```
rmmz map render <id> --out m.png [--grid] [--passability] [--regions] [--scale 0.5] [--no-events] [--no-labels]
rmmz tileset preview <id> <tileId>:<w>x<h> ... --out p.png [--scale 2]
rmmz map check <id> [--from x,y] [--runtime]   reachability from the entry points (the blueprint's "entry" is remembered); exit status 1 if an event is cut off
rmmz playtest --map <id> --whole-map out.png   in-game picture of the entire map, player hidden
rmmz map copy <src> <x0,y0> <x1,y1> <dst> <x,y> [--from <other project or Map.json>]
rmmz map shadows <id>                    recompute wall shadows after manual painting
rmmz map register <id> [--name N]        add a MapNNN.json that is missing from the map list
rmmz map check <id> --runtime --picture p.png   the map with reachable (green) and unreachable (red) tiles drawn on it
rmmz map paint ...                       single tiles and rectangles (maps-and-tiles.md)
```

- `map render` is a static picture: tiles, shadows, parallax, each event's first page.
  It shows baked light; it does not show pictures, tints, live glows (flames, the player's light) or anything else a plugin draws; for those use
  `rmmz playtest --map <id>,x,y --screenshot`. Use `--grid` while placing things and a
  plain render to judge the look.
- `map copy` is the stamp tool: reuse a room, a shop counter or a street corner from
  another map with the same tileset, then adapt it.
- `map check` uses tileset flags and solid events. Projects with pixel-movement or
  collision-map plugins decide collision elsewhere: use `rmmz map check <id> --runtime`,
  which asks the running game tile by tile (see `playtest.md`).
