# Map recipes

Concrete constructions for the situations that cost the most build rounds. Read
`map-design.md` first for the workflow; come here when the map has more than one room,
is outdoors, or needs mood. Tile names in the examples are placeholders for whatever
your tile notes call them.

## Contents

- [Rooms and doors in the blueprint](#rooms-and-doors-in-the-blueprint)
- [Several rooms on one map](#several-rooms-on-one-map)
- [Caves and other irregular rooms](#caves-and-other-irregular-rooms)
- [Doors and doorways](#doors-and-doorways)
- [Furniture against walls](#furniture-against-walls)
- [Exteriors: streets and buildings](#exteriors-streets-and-buildings)
- [Baked light](#baked-light) (now in `map-light.md`)
- [Painted maps](#painted-maps)
- [Light, night and weather](#light-night-and-weather)
- [Solid objects and collision](#solid-objects-and-collision)
- [Clutter that looks placed by a person](#clutter-that-looks-placed-by-a-person)
- [People as decoration](#people-as-decoration)
- [Off the grid: the offset helper](#off-the-grid-the-offset-helper)
- [A street, worked through](#a-street-worked-through)
- [Several maps in one plan](#several-maps-in-one-plan)
- [Large maps](#large-maps)

## Rooms and doors in the blueprint

Walls, floors and openings do not have to be drawn cell by cell. Describe the building
and let the build lay the ceiling, the wall faces, the floors and the three kinds of
doorway; keep `rows`/`legend` for irregular details and `objects` for furniture.

```json
{
  "new": { "name": "Clinic", "tileset": 10 },
  "size": [22, 15],
  "ceiling": "ceiling",
  "flags": { "block": ["ceiling", "wall_brick", "wall_tile", "gurney"], "star": ["wall_lamp"] },
  "rooms": [
    { "name": "waiting",   "x": 1,  "y": 8, "w": 9,  "h": 6, "wall": "wall_brick", "floor": "floor_worn" },
    { "name": "operating", "x": 11, "y": 8, "w": 10, "h": 6, "wall": "wall_tile",  "floor": "floor_white" },
    { "name": "office",    "x": 11, "y": 1, "w": 10, "h": 5, "wall": "wall_dark",  "floor": "floor_dark", "overlay": "rug_red" }
  ],
  "doors": [
    { "type": "bottom", "x": 4,  "y": 14, "width": 2, "mat": "doormat" },
    { "type": "side",   "x": 10, "y": 11, "height": 2 },
    { "type": "back",   "x": 15, "y": 9,  "floor": "void_floor", "sheet": "!Door_Staff", "name": "staff_door" }
  ],
  "events": [
    { "name": "receptionist", "x": 3, "y": 11, "sheet": "People2", "index": 4,
      "speaker": "Reception", "text": ["Take a number.", "The doctor is busy."] }
  ]
}
```

- **`rooms`**: `x`,`y` is the top-left cell of the wall face, `w` the interior width, `h`
  the wall rows plus the floor rows. `wallHeight` defaults to 2 (use 3 for bunks or tall
  shelving built into the wall, 0 with no `wall` for an open area). Optional `overlay`
  (a rug or second ground kind over the whole floor) and `region`. Everything outside the
  rooms is `ceiling`. Leave at least one ceiling column or row between rooms.
- **`doors`**:
  - `bottom`: `x`,`y` on the bottom wall row; opens `width` cells and continues the floor
    down to the map edge as a corridor. `mat` puts an overlay on the room's last floor row.
    The arrival tile is remembered as the map's entry.
  - `side`: `x` is the divider column, `y` the first floor row of the opening, `height`
    how many rows. Above the opening, where the divider has floor or wall face beside it,
    it becomes wall face (a lintel) up to the ceiling row.
  - `back`: `x`,`y` on the *lower wall-face row* of the front room. The wall rows and the
    ceiling row behind them become a passage paved with `floor` (use a dark walkable
    ground kind). With `sheet`, a door event is placed there, drawn below the player and
    passable; give it `"through": false, "priority": "same"` for a door that blocks. `index`, `direction` and `pattern` pick the door from its sheet; `width` carves the passage that many cells wide.
- **`flags`**: passability by tile name, applied before the build: `block`, `star`,
  `pass`, `counter`, `bush`, `ladder`, `damage`. A multi-tile name flags all its cells, an
  autotile name the whole kind. This replaces separate `rmmz tileset flag` calls; it
  still changes the tileset for every map that uses it, and the build says which.
- **`events`**: simple interactive events that belong to the plan: `text` (one string
  per message) with `speaker`, and/or `transferTo: [mapId, x, y, direction]`, `se`,
  `trigger`, `priority`, `note` (put the project's collider or other notetags here),
  `offset`. They are recreated on every build, found by `name`, and a playtest script
  can use the name: `{ "interact": "receptionist" }`. Anything with branches, switches or
  several pages is an ordinary event made with `rmmz run`, which rebuilds leave alone.
- `switches`, `variables` (`{ "name or id": value }`) and `commonEvent` (name or id) run
  before the transfer: the hook for project-wide systems, such as telling a clock that
  the player went indoors (`systems.md`). They work on linked events of a world plan too.
- An event whose sheet is an object sheet (`!` in the file name: doors, chests) keeps its
  direction row; give `"directionFix": false` to let it turn.
- A transfer made with `transferTo` resets the map's `mood` (tint, weather) first, so it
  does not follow the player out; `"resetMood": false` keeps it.
- Events that the player must be able to use across a counter, or that the project's
  movement plugin needs a collider for, need the same notetags the project's existing
  events have: `rmmz notes` lists them, `rmmz notes <key>` shows each use with its
  content. Copy one from a comparable event into `note`.
- `rooms` and `rows`/`legend` combine: rooms are laid first, then the rows, where a space
  keeps what the rooms put there and any other character overrides it. Use that for an
  alcove, a patch of different floor or a pillar inside a room.
- A small item placed on `top` over blocked furniture must itself be flagged `star` (or
  `block`): the top tile that is not a star decides the cell, so a plain walkable item
  makes the table under it walkable. The build warns when this happens.
- `--dry-run` prints the plan as built, as an ASCII grid with a coordinate ruler, before
  anything is written. Check the door positions there.

## Several rooms on one map

Each room is its own ceiling-wall-floor unit; rooms differ by wall kind and floor kind,
which is what makes them read as different places at a glance. Fill everything that is
not a room with the ceiling tile (one ceiling kind for the whole building keeps it
coherent; a second kind marks an annex or a different owner).

**Side by side** costs one column of ceiling between the rooms and nothing in height:

```
#####################
#WWWWWWWW#wwwwwwwwww#      W / w = two different wall faces (2 rows each)
#WWWWWWWW#wwwwwwwwww#
#........#,,,,,,,,,,#      . / , = two different floors
#.........,,,,,,,,,,#      <- side doorway: one floor cell replaces the divider
#........#,,,,,,,,,,#
#####################
```

**One behind the other** costs three rows: the front room's ceiling row plus the back
room's two wall-face rows. Budget for it before choosing the map height:

```
rows needed = 1 (top ceiling) + 2 (face) + depth of back room
            + 1 (ceiling between) + 2 (face of front room) + depth of front room + 1 (bottom)
```

A 14-row map holds two stacked rooms only if both are about three tiles deep. If the
brief gives a size that cannot hold the layout, say so and grow the map or put the rooms
side by side.

Keep the outline from being a box: let one room be shorter, add a vestibule at the
entrance, a notch, an alcove. The void between rooms does not need to be symmetrical,
but a large empty block of ceiling in one corner looks like a mistake: shift a room or
grow one into it.

## Caves and other irregular rooms

`rooms` makes rectangles. A cavern is drawn with `legend` and `rows` instead, and its
walls follow one rule: **wherever open floor has solid rock straight above it, the two
cells above the floor are wall face** (the A4 wall kind that pairs with the rock's
ceiling kind), and everything else that is not floor is the ceiling kind.

- Write the cave as a mask first (open or rock per cell), then derive the three
  letters: floor, wall face (the two rock cells above any floor cell), ceiling (the
  rest). A few lines of script do this faster and more reliably than typing rows by
  hand; keep the script beside the plan.
- A passage that runs left-right needs **three cells of height** in the mask: two become
  the wall face of its upper side and one is left to walk on. Up-down passages need only
  their width. Make main routes two or three wide and side passages one.
- Use a wall kind and a ceiling kind that are visibly different in tone, and mark the
  ceiling kind `block` in `flags` (stock ceiling tops are walkable, which fills the
  reachability report with noise and lets the player climb the rock).
- Vary the outline: no straight edge longer than five or six cells, chambers of
  different sizes joined by narrower necks, one or two pillars of rock left standing
  in the large ones.
- Light it as `map-light.md` says for caves; lava and other glowing ground go in
  `light.glowing`.

## Doors and doorways

| Opening | How to build it |
|---|---|
| **Exit at the bottom** | A gap in the bottom ceiling row with a floor tile in it, usually continued by a one-tile corridor to the map edge. Mark it: a mat or rug overlay, a different floor tile, a light. The transfer event sits on the last walkable tile |
| **Side doorway** (between rooms side by side) | Replace the divider with floor on one or two rows. The cells of the divider *above* the gap stay wall face (a stub), matching the room it faces. No door picture exists for side walls in most packs: signal "staff only" with a sign, a keypad, a different floor strip, a guard |
| **Door in the back wall** (into a room behind) | The passage is a column of three cells: the two wall-face rows and the ceiling row between the rooms. Give all three a dark, walkable ground tile (packs have a black "void floor" A2 kind for this) and put the door event on the *lower* face row; a 48x96 door frame covers both face rows |
| **Door on a building facade** (exterior) | Door event on the bottom wall row; the player stands on the first pavement row in front of it |

Door events the player walks *through* must be drawn below the player: priority
`below`. With `above`, the player's head disappears under an open door. Doors that are
obstacles until opened are `same`.

Triggers: copy what the project's existing doors do (`rmmz event list <map>` on a map
that has working doors): trigger, priority, through, and any notetag. Under a
pixel-movement plugin a "player touch" tile often never fires because the player does
not land exactly on it; such projects typically use action-button doors with an
interaction collider in the note. Prove every door with a scripted `interact` step, in
both directions.

Arrive one tile inside, not on the trigger, and facing into the room
(`transfer(map, x, y, { direction })`).

## Furniture against walls

- Wall-mounted things (screens, vents, pipes, posters, signs, lamps) go on the wall
  face cells, on the object layer. They must not be left walkable there (they would
  open the wall). `star` suits things that only ever hang on walls; anything that also
  stands on floors (a shelf, a vending machine, a bunk built into the wall) should be
  `block`, which works on a wall cell just as well.
- Pre-drawn wall pieces from an A5 sheet (windows, graffiti strips, shutters) dress an
  interior wall the same way as a facade: lay them as `overlay` on the wall face and
  flag them `block`.
- Things built into a tall wall (bunks, capsules, shelving over three wall rows) are
  just objects on consecutive wall rows; make the back wall as many rows tall as the
  stack needs and remember those rows in the height budget.
- Tall furniture standing on the floor against the back wall (shelves, cabinets,
  fridges) has its *base* on the first floor row and its upper tiles on the wall rows
  above. Which tile row of a three-tall unit is the floor row? Sample a map that already
  uses it (`rmmz map tile <map> x,y`), or look at the passability colours: the base is
  the blocked part.
- Many tables and desks are drawn half a tile down inside their block: the surface runs
  across the lower half of the top row and the upper half of the bottom row. Small items
  meant to sit on them go on the lower cell, `top` layer. Check with a palette test at
  2x before assuming.
- `star` tiles are drawn above everything that stands in that cell, including an event
  placed in front of the wall. If a lamp or character vanishes behind wall pipes, move
  it one cell.
- A rug taken from a B-E sheet uses the `object` layer, so only one more thing (`top`)
  fits on that cell. Rugs that are A2 autotiles go on `overlay` and leave both object
  layers free; prefer those under furniture.

## Exteriors: streets and buildings

Which sheet holds what differs per pack; look, do not assume. Typically: A2 ground kinds
(pavement, asphalt, dirt, grass), A1 water, A3 building wall faces (`WALL` autotiles),
A4 roofs (its non-`WALL` rows) and more walls, B-E props. **A5 is sometimes plain ground
and sometimes pre-drawn facade pieces** (shutters, shopfronts, lit doorways, two tiles
tall): if so, lay the A5 piece as an `overlay` on top of the A3 wall so the wall autotile
stays continuous, and flag the A5 tiles `block` (they are walkable by default and would
open the wall).

A building seen from the street, top to bottom:

```
RRRRRRRR      roof: 2-4 rows of a roof kind (A3 or A4, by the tileset: the stock Outside set keeps both roofs and wall faces on A3; tell them apart on the catalog picture), with roof props (vents, tanks, antennas)
RRRRRRRR
FFFFFFFF      facade: 2-3 rows of wall face (A3), with windows, signs, the door on the bottom row
FFFFdFFF
pppppppp      pavement in front
```

- **Break the skyline.** Vary roof depth and facade height from building to building,
  and set one building a tile forward or back. A street of equal blocks reads as a band.
- **Give each building an identity**: wall kind, a sign, a door type, one unique prop.
  Gaps between buildings become alleys: one or two tiles wide, darker ground, a dead end
  with a back door, bins, a fire.
- **Ground changes for a reason**: pavement per property, a curb strip, the road, a
  crosswalk, patched asphalt, a puddle. Put two ground kinds next to each other in a
  palette test first (`rmmz tileset preview <id> 2816:3x3 2864:3x3 ...`): kinds that look
  different in the catalog can be the same grey side by side.
- **The road is the emptiest part**: lane markings, manholes, stains as overlays, a
  parked vehicle, a pothole, something left behind. Keep the walking line clear.
- **The near side** (bottom of the map) needs something too: a fence, rooftops of the
  buildings across the street, street lamps leaning in.
- **Tall objects** (street lamps, trees, signs on poles) reach several tiles up from
  their event tile. `rmmz tileset chars <sheet>` prints how far the art extends; make
  sure the top does not land on a facade where it looks pasted on.
- **Street width** at 48 px tiles: pavement 2-3 rows, road 3-5 rows. A map this wide
  scrolls; compose each screenful (17x13 tiles) to have its own point of interest.

### Paths, squares and where things stand

A settlement reads as designed when its ground follows how people move, and as random
when paving and props are scattered to fill space.

- **Facades face down the screen.** A building shows its front wall and door on its
  south side only, so every building stands north of the road it opens on, and lanes
  that serve houses run east-west. Plan the roads with that in mind before placing
  anything; the build warns about a door that opens on bare ground.
- **Two pavings rarely join flush.** Each ground autotile draws its own border (grass,
  in the stock tilesets), so cobble beside dirt shows a thin fringe between them. Lay
  the finer paving as an inset of plain (A5) tiles on top of the coarser one, or let
  the fringe be a kerb and keep it straight.
- **Every door is connected.** From each door a path runs to the road network: the door
  opens on a step or a strip of paving as wide as the door, and a path leaves it
  straight ahead before it turns. A house floating in grass with a road passing three
  tiles away is the commonest flaw. Draw the roads first, then set the buildings so
  their doors face them, then join each door.
- **Three kinds of ground, in rank**: the main road (the widest, the hardest material,
  2-3 tiles), lanes (1-2 tiles, a lesser material), private paths (1 tile, dirt or
  stepping stones). Rank shows where to go without a sign. A square is where roads meet
  and widen, in the main road's material or a finer one; it is not a slab dropped
  beside the road.
- **Paths go somewhere and take the short way**: door to road, road to gate, lane to
  the well. People cut corners, so a diagonal desire line across a green is right and
  two right-angle turns around it are not. A path that ends in nothing needs a reason
  at its end (a bench, a grave, a view, a shed).
- **Edges are deliberate**: paving meets grass along a straight run or a clear curve,
  and where a road meets a building there is a forecourt, a step or a porch. Ragged
  one-tile bites out of a paved area look like a mistake unless the place is ruined.
- **A square has a centre and an edge.** The centre holds one thing (well, fountain,
  statue, tree). The edge holds what belongs to the buildings around it (stalls,
  benches, signs, barrels) and the lamps. The middle band between them stays clear:
  that is where people walk.
- **Repeated things stand in rows, pairs or at corners**, never sprinkled: lamps,
  trees along an avenue, bollards, banners. Set them out with `"repeat"`:
  `{ "tile": "lamp", "x": 8, "y": 14, "repeat": { "to": [32, 14], "every": 6 } }` lays one
  every six tiles from (8,14) to (32,14); `"count": 4` spreads four evenly instead. It
  works on `objects` and on `decor`, and anything on the entry (its `light`) is repeated
  with it. One-off things (a cart, a pile of crates, a sleeping dog) are what breaks
  the order, and they go off the walking line.
- **A line is one run.** A floor strip, a kerb, a rail, a painted lane marking or a
  row of wall panels runs unbroken from where it starts to where it ends:
  `"repeat": { "to": [x, y], "every": 1 }`. It stops only where something crosses it
  (a doorway, a junction, a piece of furniture standing on it) and it stops there on
  both sides alike. A strip laid in pieces of three with one-tile holes between them
  reads as tiles that failed to load. To make a dashed line on purpose, use a tile
  that is drawn dashed. The build warns ("A line that stops and starts for no visible
  reason") when the same single tile runs along a row or column with two or more
  gaps of one or two cells that hold nothing and have no door beside them.

Checklist before calling an exterior done: does every door have a path to the road? do
the grounds have a rank? does the square have a centre, a clear band and an edge? do
repeated things stand in rows, pairs or corners? does every strip, kerb and rail run unbroken? does the skyline vary? are facades staggered?
does every building say what it is? does the ground change with a reason? is the road
broken up? does every bright spot have a visible light source?

- Sheets whose animation runs down the four direction rows instead of across the three
  patterns (smoke, flames, flags; the artist's notes or the contact sheet show it) play
  with `"animate": "directions"` on the decoration; `"animateWait"` sets the frames per
  step (default 8).

## Baked light

Lighting has its own file: **`map-light.md`**. Read it before giving a map a `light`
object: ambients, what gives light in each setting, where lamps go, windows and
daylight, rooms by day, ground that glows, states, and how to judge the picture.

## Painted maps

"Parallax mapping": the map is shown from pictures painted for it instead of from
tiles, so it is not bound to the grid or to what the tileset has. The tiles stay in the
map, invisible, and keep deciding collision, counters, bush and regions; events and
characters are drawn as usual.

```
rmmz map layers 12 --out work/           work/map012_ground.png, work/map012_overlay.png
... paint over them in an image editor, same size ...
copy the results to img/parallaxes/ under the same names
rmmz plugin helper RMMZ_ParallaxMap      once per project (adds code to the game: ask first)
rmmz map layers 12 --use                 the map's note now names the pictures
rmmz map render 12 --out check.png       the static render uses them too
rmmz map layers 12 --clear               back to tiles
```

- **Build the map from tiles first**, as always: layout, walls, doors, collision,
  events, light. The export is that map as two pictures, the starting point for the
  paint-over: `ground` is everything the engine draws below characters (shadows
  included), `overlay` is what it draws above them (the tiles the player walks
  behind), on transparency.
- What painting is for: breaking the grid (worn edges, puddles, cables, cracks, grime
  where wall meets floor), blending floors, soft shadows, one-off props and signage
  the tileset does not have. Keep walls, doors and furniture where the tiles have them:
  the player collides with the tiles, not with the picture.
- Events are not in the pictures. Decoration placed as events stays live (it can
  animate, be picked up, glow). To paint an object in instead, remove its event and
  keep a blocked tile under it.
- The overlay is drawn where star tiles are: above characters of normal priority, below
  events set to "above characters". Anything the player should walk behind (door frames,
  tops of shelves, treetops, hanging signs) belongs there; `--overlay name` and
  `--ground name` use other file names, and either picture works alone.
- A picture is the whole map at full resolution (a 60x40 map of 48px tiles is
  2880x1920). Past roughly 4000px on a side, split the area into several maps.
- Baked light is multiplied over painted maps like over any other, so paint the place
  in neutral light and let `light` do the night.
- After changing the layout, change the tiles and export again, or repaint the part
  that moved; `rmmz map check` and a playtest walk are still what prove the collision.

## Light, night and weather

**For lighting use the baked light of `map-light.md`.** This section is what remains
without it: weather, and a quick tint for a map that will not get a `light` object. Do
not combine a screen tint with baked light (the tint darkens the light too).

Without a lighting plugin the engine lights everything evenly. Three tools fake mood:

1. **Screen tint** for the overall darkness and colour, and **weather**. In a blueprint:

   ```json
   "mood": { "tint": [-68, -68, 0, 68], "weather": "rain", "power": 4 }
   ```

   This adds a parallel event that keeps the tint and weather applied. Tint and weather
   are global state: they stay when the player leaves. Every transfer out of the map
   must reset them (`b.tint([0, 0, 0, 0], 1, false).weather("none", 0, 1)`) unless the
   destination has its own mood. The editor's own presets are a good start: night
   `[-68, -68, 0, 68]`, dark `[-68, -68, -68, 0]`, sunset `[68, -34, -34, 0]`; halve
   the numbers for a dim interior.
2. **Glow sprites.** Packs ship soft light blobs as character sheets. Place them as
   decoration with **additive blending**, which is what makes them read as light instead
   of fog:

   ```json
   { "name": "glow_sign", "center": [6, 3], "sheet": "!$Glow", "direction": 4, "pattern": 0,
     "priority": "above", "through": true, "blend": "add", "strength": 2 }
   ```

   `"center": [x, y]` puts the middle of the drawn art on that cell (the tool works out
   the event tile from the sheet), instead of `x`/`y`. Soft glow sheets are faint under
   a night tint: leave opacity at full and use `"strength": 2` or `3`, which stacks
   copies. If a light does not show in the in-game picture, it is too weak, not missing.
   The static render leaves additive glows out on purpose (drawn normally they are an
   opaque haze); only the in-game picture shows the lighting.

   A tint darkens everything, signs included; additive glows over the things that should
   shine (signs, screens, windows, lamps) bring them back. Aim them with the numbers from
   `rmmz tileset chars <sheet>`: it prints where the drawn pixels sit relative to the
   event tile, so a glow whose art spans y -4..1 is centred 1.5 tiles above the event.
   Keep a glow off the ceiling/void cells around the room: light leaking outside a wall
   breaks the illusion.
3. **Light from the art itself**: lit windows, neon tiles, a brighter floor patch under
   a lamp (an overlay kind), screens. One dominant accent colour per room, a second for
   contrast.

Every bright spot needs a visible source, and dark rooms need at least one. Judge the
result on the in-game picture (`rmmz playtest --map <id> --whole-map out.png`), not on the
static render, which shows neither tint nor blending.

## Solid objects and collision

- Tiles block according to the tileset's flags; `map build` lists the object tiles that
  are still fully walkable so you can decide which are furniture.
- **Solid decoration** (priority `same`, not `through`) gets an invisible blocked tile
  under it automatically. This matters because an event alone does not reliably block:
  pixel-movement plugins give events a collider smaller than the tile. For an object
  that covers more than its own tile, give its size on the ground:

  ```json
  { "name": "car", "x": 14, "y": 9, "sheet": "$Car1", "direction": 4, "footprint": [3, 2] }
  ```

  `footprint` is `[width, height]` in tiles: centred on the event horizontally and
  extending upward from the event's row. `"block": false` turns the blocker off.
- A multi-tile tile object's fully transparent cells are skipped, so an L-shaped or
  round object does not put an invisible "tile" over its neighbours.
- Flags belong to the tileset and are shared by every map that uses it.
  `rmmz tileset flag` tells you which other maps use the tiles you changed; re-check them.
- Chairs and stools are usually left walkable; block tables, counters, machines.
- After the last build: `rmmz map check <id> --runtime` (it remembers the blueprint's
  `entry`) and compare with the static grid printed by the build.

## Off the grid: the offset helper

Tiles and events are locked to the grid, one thing per cell centre, and that regularity
is the main reason a generated room looks generated. The toolkit ships a small optional
plugin, `RMMZ_EventOffset`, that draws an event shifted by a few pixels when its note
has `<offset:dx,dy>`. Only the picture moves; collision and triggers stay on the tile.

```
rmmz plugin helper                       what is available and whether it is installed
rmmz plugin helper RMMZ_EventOffset      copy it into js/plugins and turn it on
```

Installing it adds code to the user's game, so ask first (once per project). Then, in
a blueprint, any `decor` or `events` entry takes `"offset": [dx, dy]`:

```json
{ "name": "bottle", "x": 6, "y": 9, "sheet": "!Litter", "index": 2, "priority": "below", "through": true, "offset": [14, -9] },
{ "name": "drinker", "x": 7, "y": 9, "sheet": "People3", "index": 1, "direction": 4, "offset": [0, 10] }
```

- Small clutter: offsets between -18 and 18 pixels in both axes, different for each
  piece, so nothing sits dead centre. Let pieces overlap each other and the furniture.
- "Seated" figures: a character on a chair tile stands on it; 8 to 12 pixels down makes
  the body sit into the seat.
- Wall items: a few pixels up or sideways breaks a row of evenly spaced posters.
- Glows and lights: fine alignment over their source.

**Things on furniture.** A bottle on a counter or a monitor on a desk should not be
placed by guessing an offset. Put the decoration in the furniture's cell with `"on"`:

```json
"tiles": { "desk": { "id": 264, "w": 2, "h": 1, "surface": 20 }, "counter": 2960 },
"decor": [
  { "name": "monitor", "x": 8, "y": 6, "sheet": "!Props", "index": 3, "on": true },
  { "name": "mug",     "x": 9, "y": 6, "sheet": "!Props", "index": 5, "on": "right" },
  { "name": "bottle",  "x": 4, "y": 9, "tile": 187, "on": { "at": -0.5 } }
]
```

The build looks at the pixels the furniture draws in that cell and at the pixels of the
object, and computes the offset that stands the object's base on the furniture's top
face, centred on it. `"on": "left" | "right"` or `{ "at": -1..1 }` slides it along the
surface; an `offset` on the same entry is added on top, for a last nudge. Such an object
is passable and never changes whether the cell is walkable: the furniture decides.

The top face is estimated (a little under half-way down the drawn part of the
furniture). That is right for most tables and counters and wrong for tall pieces:
when the render shows an object floating or sinking, measure the furniture once on a
`tileset preview` and declare `"surface"` (pixels from the top of the piece to where
things rest) on its entry in `tiles` (inline or in the shared `use` file), and every object on it lines up. A piece declared
with `w`/`h` is measured as a whole, so an object in the front row of a table two tiles
deep still lands on the table top. Use this instead
of a small tile on the `top` layer, which is stuck at the cell centre.

Without the plugin the offsets are written but ignored in game (the build warns). The
static render applies them either way.

## A street, worked through

A back street, 26x16, read top to bottom: roofs, facades, pavement, road, the near side.

```json
{
  "new": { "name": "Back street", "tileset": 11 },
  "entry": [3, 8],
  "tiles": {
    "roof_dark": 5888, "roof_flat": 5984,
    "wall_brick": 4352, "wall_metal": 4400, "wall_concrete": 4448,
    "pavement": 2816, "pavement_old": 2864, "curb": 2912, "asphalt": 2960, "alley_dirt": 3008,
    "shopfront": { "id": 1544, "w": 3, "h": 2 }, "window": 40, "sign_bar": { "id": 50, "w": 2, "h": 1 },
    "bin": 120, "crates": { "id": 122, "w": 2, "h": 2 }
  },
  "flags": { "block": ["roof_dark", "roof_flat", "wall_brick", "wall_metal", "wall_concrete", "shopfront", "bin", "crates"], "star": ["sign_bar", "window"] },
  "legend": {
    "R": { "ground": "roof_dark" }, "r": { "ground": "roof_flat" },
    "B": { "ground": "wall_brick" }, "M": { "ground": "wall_metal" }, "C": { "ground": "wall_concrete" },
    "a": { "ground": "alley_dirt" },
    "p": { "ground": "pavement" }, "o": { "ground": "pavement_old" }, "c": { "ground": "curb" }, "=": { "ground": "asphalt" }
  },
  "rows": [
    "RRRRRRRRaarrrrrrrrRRRRRRRR",
    "RRRRRRRRaarrrrrrrrRRRRRRRR",
    "RRRRRRRRaarrrrrrrrRRRRRRRR",
    "BBBBBBBBaarrrrrrrrRRRRRRRR",
    "BBBBBBBBaaMMMMMMMMCCCCCCCC",
    "BBBBBBBBaaMMMMMMMMCCCCCCCC",
    "ppppppppaaMMMMMMMMCCCCCCCC",
    "ppppppppaaooooooooCCCCCCCC",
    "ppppppppaaoooooooopppppppp",
    "cccccccccccccccccccccccccc",
    "==========================",
    "==========================",
    "==========================",
    "==========================",
    "cccccccccccccccccccccccccc",
    "RRRRRRRpppppppppppprrrrrrr"
  ],
  "objects": [
    { "tile": "shopfront", "x": 12, "y": 5, "layer": "overlay" },
    { "tile": "window", "x": 2, "y": 4 }, { "tile": "window", "x": 5, "y": 4 },
    { "tile": "sign_bar", "x": 3, "y": 3 },
    { "tile": "bin", "x": 8, "y": 4 }, { "tile": "crates", "x": 8, "y": 1 }
  ],
  "events": [
    { "name": "bar_door", "x": 3, "y": 5, "sheet": "!Doors", "index": 0, "transferTo": [24, 8, 12, "up"] }
  ],
  "decor": [
    { "name": "car", "x": 15, "y": 11, "sheet": "$Car", "direction": 4, "footprint": [3, 2] },
    { "name": "streetlight", "x": 6, "y": 14, "sheet": "!$Streetlight", "priority": "above", "through": true },
    { "name": "light_pool", "center": [6, 12], "sheet": "!$Glow", "blend": "add", "strength": 2, "priority": "above", "through": true },
    { "name": "steam", "x": 20, "y": 12, "sheet": "!Smoke", "animate": "directions", "priority": "above", "through": true }
  ],
  "mood": { "tint": [-68, -68, 0, 68], "weather": "rain", "power": 3 }
}
```

What the plan does on purpose: three buildings with different wall kinds, heights and
depths (the middle one is lower, the right one stands two rows forward); a dirt alley
between two of them that runs to the top of the map; a different pavement in front of
each property; a curb between pavement and road; the facade piece from the A5 sheet as an
`overlay` on the wall; the door on the bottom wall row with the player arriving on the
pavement in front; a parked car with a ground footprint; one light with its pool; night
and rain. What it still needs after the first render is everything that makes it a
place: signs, bins, stains, people, something happening in the alley.

## Several maps in one plan

A district is a street and the interiors behind its doors. Building them one by one
means working out each map's id and each arrival tile by hand, in both directions. A
world plan names the blueprints and pairs their doors:

```json
{
  "maps": {
    "street": "street.json",
    "bar":    "bar.json",
    "clinic": "clinic.json",
    "sewer":  14
  },
  "links": [
    ["street.bar_door",    "bar.exit"],
    ["street.clinic_door", "clinic.exit"],
    ["bar.cellar_hatch",   "sewer@12,3,down"]
  ]
}
```

```
rmmz world build district.json --render out/      builds every blueprint, links the doors, renders each map
rmmz world                                        the resulting connection graph
```

- A map is a blueprint file (relative to the plan), an inline blueprint, or the id of an
  existing map, which is left untouched.
- A link end is `map.eventName`: an entry of that blueprint's `events`, which needs only
  `name`, `x`, `y` and its look (`sheet`, `trigger`, `priority`); the plan supplies the
  transfer. Both ends get one, each arriving next to the other door.
- The arrival tile is the free walkable cell beside the door, tried below, above, left,
  right, and the player faces away from the door: below a facade door on the street,
  above an exit mat on the bottom edge of a room. When that guess is wrong (a door in a
  side wall with furniture beside it), give the event `"arrive": [x, y, "left"]`.
- `map@x,y[,direction]` is a bare arrival point, for an existing map or a one-way drop.
  The build says the link is one-way.
- Building again rebuilds the same maps (matched by name) and changes nothing if the
  plans did not change, so iterate on one blueprint and rerun the whole plan.
- Text or sound on a linked event plays before the transfer; a map's `mood` is undone
  on the way out.

Coherence is the part no tool checks. Before writing the blueprints, fix in one place:
which door on the street belongs to which interior and that the interior fits behind
that facade (a narrow shopfront does not open onto a hall); that the exit of an
interior is on the side its street door faces; one palette of wall and floor kinds per
building, reused for its rooms; one time of day for the whole district. After building,
look at each pair of linked doors together and walk the loop: `rmmz playtest --script`
with an `interact` or `walk` through every door and back.

## Large maps

One screen is about 17x13 tiles. A map of 60x40 is twelve screens, and what works for a
room does not scale by itself.

- **Plan in districts, not in cells.** Sketch blocks of roughly one screen each and give
  every block a purpose and a landmark (a sign, a statue, a wreck, a lit shopfront)
  that can be seen from the next block. Then detail block by block, rendering with
  `--crop` to judge each at the scale the player sees.
- **Generate long rows with a script.** Fifty-character rows typed by hand go wrong by
  one. Write a small Node script that fills a 2D array from rectangles and prints the
  blueprint JSON, and keep it next to the plan: changing a block is then one number.
- **Lay the skeleton with the coarse tools**, then refine: `rooms` for buildings,
  `rows`/`legend` for roads and ground, or `rmmz map paint` rectangles on an existing
  map. Legend rows of sixty characters are easy to get wrong by one: check with
  `--dry-run`, which prints the grid with a ruler.
- **Routes first.** Decide the main route and the optional ones, make the main one
  readable (wider, lit, a different ground kind), and check it with
  `rmmz map check <id> --runtime --picture`: on a big map an accidental wall is easy to
  miss in a render and obvious in the reachability picture.
- **Do not fill evenly.** Dense clusters at landmarks and doors, sparse stretches
  between; the same density everywhere reads as noise.
- **Split when it stops being one place.** Interiors, a second district and anything
  the player reaches through a door or a screen edge are separate maps in a world
  plan. Events are the cost: a few hundred on one map is where the engine and the
  editor both start to drag.
- `rmmz playtest --map <id> --whole-map out.png` stitches the real in-game picture of a
  map of any size; `rmmz map render <id> --scale 1` gives a quick overview.

## Clutter that looks placed by a person

Mess has causes. Decide who made it and why, then cluster it there: food rubbish around
the table and the bin, tools around the bench, clothes by the bed, bottles where people
sit, dirt at the door. Leave the walking line and one open area clean; uniform sprinkle
across every free tile reads as noise.

Tiles are locked to the grid, one small object per cell centre, which is the main thing
that makes generated rooms look generated. Work against it (and see the offset helper
above, which removes the limit for anything placed as an event):

- Overlap layers: a small item on `top` over a rug, on a table, or on the edge cell of a
  multi-tile object.
- Use the multi-tile clutter pieces (box piles, cable runs, spills) across cell borders.
- Use different pieces for repeats (three different bottles, not one bottle three times)
  and odd-numbered groups.
- Break large floor areas with a second ground kind, an overlay stain or a rug, not with
  more props.

Before placing a "stain" or "shadow" tile, look at it in a palette test on the actual
floor: several render as a hard grey rectangle rather than a soft mark.

## People as decoration

A room with nobody in it is a showroom. Command-less decoration events work for static
figures too: `{ "name": "patient", "x": 4, "y": 8, "sheet": "People3", "index": 2,
"direction": 6, "pattern": 1, "priority": "same" }`. Stand them where people would be:
at a counter, in front of a machine, beside a bed. A character sheet has no sitting
pose and is drawn on top of the tile, so a figure placed on a chair stands on it; put
it on the cell next to the chair, facing the table, or use a pack's seated or lying
sprites if it has them. Use sheets that match the pack's proportions and
palette; chibi figures in a tall-sprite pack clash. Decoration is recreated on every build and carries no commands. A figure that talks is
a normal event: add it with `rmmz run` after the map is settled (a later rebuild leaves
it alone), give it the same notetags the project's other interactive events use, and
prove it with an `interact` step.
