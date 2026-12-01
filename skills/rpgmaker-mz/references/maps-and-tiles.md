# Maps and tiles

## Contents

- [Looking at a map](#looking-at-a-map)
- [Tile storage](#tile-storage)
- [Tile ids](#tile-ids)
- [Autotiles](#autotiles)
- [Passability and tileset flags](#passability-and-tileset-flags)
- [Creating, resizing, painting](#creating-resizing-painting)
- [Placing events well](#placing-events-well)
- [Connecting maps](#connecting-maps)
- [What to leave to the editor](#what-to-leave-to-the-editor)

## Looking at a map

```
rmmz map list                       the map tree with sizes and event counts
rmmz map show 3                     passability grid with events overlaid
rmmz map show 3 --regions           region ids
rmmz map show 3 --mode layer        which layers hold tiles
rmmz map tile 3 12,8                everything about one tile
rmmz event list 3                   events with page triggers and conditions
```

```
   0         1
   0123456789012345
 0 ################
 1 #......A.......#
 2 #..........:...#
 3 #......@.......B
 4 ################
Legend: . walkable  # blocked  : partly blocked  (blank) no tile  @ player start
  A #1 "Elder" (7,1) — 2 page(s); page 1: 4 cmds: 2 text
  B #2 "Exit" (15,3) — 1 page(s); page 1: 1 cmds: transfer
```

x grows to the right, y grows downward, both from 0. The grid reflects tile passability
only; a solid event (priority "same as characters") also blocks, and plugins that do
their own collision (pixel movement, collision maps) override all of it — check which
movement plugins are enabled before trusting the grid.

## Tile storage

`map.data` is one flat array of `width * height * 6` numbers:

```
index = (z * height + y) * width + x
```

| z | Layer |
|---|---|
| 0 | ground: A1-A5 tiles (autotiles and base terrain) |
| 1 | ground overlay: a second A tile on top (paths, flowers drawn on grass) |
| 2 | upper layer 1: B-E tiles |
| 3 | upper layer 2: B-E tiles |
| 4 | shadow: bit 1 top-left, 2 top-right, 4 bottom-left, 8 bottom-right quarter |
| 5 | region id, 0-255 |

0 means empty. Because every layer is addressed through `width` and `height`, changing
either number without rebuilding the array scrambles the map.

## Tile ids

| Range | Sheet (tilesetNames index) | Notes |
|---|---|---|
| 0-255 | B (5) | 8 columns x 32 rows of 48 px tiles; id = row * 8 + column. Tile 0 is the empty tile |
| 256-511 | C (6) | |
| 512-767 | D (7) | |
| 768-1023 | E (8) | |
| 1536-1663 | A5 (4) | plain (non-auto) ground tiles, 8 columns x 16 rows |
| 2048-2815 | A1 (0) | animated autotiles (water, waterfalls): 16 kinds |
| 2816-4351 | A2 (1) | ground autotiles: 32 kinds |
| 4352-5887 | A3 (2) | building walls: 32 kinds |
| 5888-8191 | A4 (3) | walls and their tops: 48 kinds |

An autotile id encodes its kind and its shape: `id = 2048 + kind * 48 + shape`. Kinds are
numbered across the sheets (A1 0-15, A2 16-47, A3 48-79, A4 80-127); within a sheet they
run left to right, top to bottom, 8 per row. `rmmz map tile` decodes an id for you.

Which image each sheet uses comes from the map's tileset: `Tilesets.json` row
`tilesetNames` is `[A1, A2, A3, A4, A5, B, C, D, E]` (empty string = unused), `mode` is
0 world map / 1 area.

## Autotiles

The shape says which neighbours are the same autotile, so the engine can draw the right
borders. Three families:

- **Floor** (A1 except waterfalls, all of A2, the roof/top rows of A4): 47 shapes.
  0 = surrounded on all sides (no border), 46 = isolated tile. 16-19 left edge, 20-23 top,
  24-27 right, 28-31 bottom, 32 left+right, 33 top+bottom, 34-41 the four outer corners,
  42-45 three edges, 0-15 inner-corner combinations.
- **Wall** (A3, the wall rows of A4): 16 shapes, a bit mask of edges: 1 left, 2 top,
  4 right, 8 bottom.
- **Waterfall** (A1 kinds 5, 7, 9, 11, 13, 15): 4 shapes: bit 1 left edge, bit 2 right edge.

`rmmz map paint` recomputes shapes for the painted rectangle and the ring of tiles around
it, treating the map border as "same" (as the editor does). The floor table is checked
against the engine's `Tilemap.FLOOR_AUTOTILE_TABLE` in the test suite. It does not
reproduce the editor's special cases: shift-click drawing, auto-shadows next to walls
(layer 4), or the way wall tops and wall sides of A4 pair up visually.

## Passability and tileset flags

`Tilesets.json` row `flags` has one number per tile id (8192 entries). The engine looks
a tile up by its full id, shape included; the editor writes the same flag for all 48 ids
of an autotile kind, so set all of them if you ever change one.

| Bits | Meaning |
|---|---|
| 0x01 0x02 0x04 0x08 | cannot leave downward / leftward / rightward / upward |
| 0x10 | star: drawn above characters, ignored for passability |
| 0x20 | ladder |
| 0x40 | bush |
| 0x80 | counter (talk across it) |
| 0x100 | damage floor |
| 0x200 0x400 0x800 | impassable for boat / ship / airship landing |
| 0xF000 | terrain tag (0-7) in the top four bits |

Passability for a direction is decided by the topmost non-star tile on the four tile
layers (z 3 down to 0): if its bit for that direction is clear the move is allowed, if
set it is blocked. The empty tile has the star flag so it is skipped. `rmmz map show` and
`rmmz map tile` use the same algorithm as `Game_Map.checkPassage`.

Regions (layer 5) have no built-in effect except in encounter lists (`regionSet`) and
command 285; plugins commonly use them for spawn zones, restrictions and lighting.

## Creating, resizing, painting

```
rmmz map new --name "Cave B1" --width 30 --height 20 --tileset 2 --parent 4 --fill 2816
rmmz map resize 7 40 30                 keep (0,0) fixed
rmmz map resize 7 40 30 --offset 5,5    shift existing content right/down by 5
rmmz map paint 7 1 0,0 39,29 2816       layer 1 (ground): fill with an A2 autotile
rmmz map paint 7 1 10,10 14,12 2048     a pond of A1 kind 0, borders computed
rmmz map paint 7 3 5,5 5,5 34           one B tile on upper layer 1
rmmz map paint 7 region 0,0 9,9 3       region 3
rmmz map paint 7 3 5,5 5,5 0            erase
```

`paint` layers are numbered 1-4 like the editor's layer selector (plus `shadow` and
`region`). `--fill` and `paint` take any id of an autotile kind and use shape 0 as the
base. `map new` registers the map in `MapInfos` with the next free id; `map resize`
refuses when events would end up outside. To learn which tile ids a tileset's graphics
correspond to, sample an existing map that uses it: `rmmz map tile <id> x,y`.

In a script: `maps.paintRect(map, z, x0, y0, x1, y1, tileId)` (z is 0-based),
`maps.setTile`, `maps.getTile`, `maps.reshapeAutotiles(map, z)`, `maps.resizeMap`,
`maps.createMap(project, {...})`.

## Placing events well

- Pick coordinates from `rmmz map show`: an NPC goes on a walkable tile, not on `#`; a
  touch-triggered transfer goes on the walkable tile the player will actually step on.
- A solid event on a one-tile-wide corridor blocks it. Leave a way around, or give the
  page `through` / priority below.
- Two solid events on the same tile fight; `rmmz validate` warns about it.
- Autorun and parallel events do not need to be reachable; convention is to park them in
  a corner such as (0,0).
- Action-button events with "same as characters" priority trigger from the adjacent
  tile the player is facing; "below"/"above" ones trigger when standing on them.

## Connecting maps

A doorway is two events, one on each map, each transferring to the tile *in front of*
the other so the player does not land on the trigger and bounce back. Give the new door
the same trigger, priority, through flag and notetags as the project's existing working
doors (`rmmz event show` one of them): under a pixel-movement plugin a player-touch tile
may never fire, and such projects use action-button doors with a collider note.

```js
// on map A at the door tile
b.se("Move1").transfer(mapB, bx, by - 1, { direction: "up" })
// on map B at the exit tile
b.se("Move1").transfer(mapA, ax, ay + 1, { direction: "down" })
```
`rmmz validate` checks that the destination map exists and the coordinates are inside
it; check on `rmmz map show` that the destination tile is walkable. `rmmz refs map <id>`
lists every transfer into a map, which is the way to see the game's connection graph.

## Designing whole maps

Building a map from a plan, working from a tileset's art, rendering it to a picture and
checking reachability are covered in `map-design.md`
(`rmmz tileset sheet`, `rmmz map build`, `rmmz map render`, `rmmz map check`).
The commands on this page are the low-level pieces for small, targeted changes.

Not reproduced from the editor: shift-click autotile drawing, and the visual pairing of
A4 wall tops with wall sides beyond plain same-kind adjacency. When a result needs an
artist's eye, show the render and say what you would hand over.
