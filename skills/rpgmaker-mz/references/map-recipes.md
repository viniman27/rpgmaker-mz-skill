# Map recipes

Concrete constructions for the situations that cost the most build rounds. Read
`map-design.md` first for the workflow; come here when the map has more than one room,
is outdoors, or needs mood. Tile names in the examples are placeholders for whatever
your tile notes call them.

## Contents

- [Several rooms on one map](#several-rooms-on-one-map)
- [Doors and doorways](#doors-and-doorways)
- [Furniture against walls](#furniture-against-walls)
- [Exteriors: streets and buildings](#exteriors-streets-and-buildings)
- [Light, night and weather](#light-night-and-weather)
- [Solid objects and collision](#solid-objects-and-collision)
- [Clutter that looks placed by a person](#clutter-that-looks-placed-by-a-person)
- [People as decoration](#people-as-decoration)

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
RRRRRRRR      roof: 2-4 rows of a roof kind (A4), with roof props (vents, tanks, antennas)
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

Checklist before calling an exterior done: does the skyline vary? are facades staggered?
does every building say what it is? does the ground change with a reason? is the road
broken up? does every bright spot have a visible light source?

## Light, night and weather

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

## Clutter that looks placed by a person

Mess has causes. Decide who made it and why, then cluster it there: food rubbish around
the table and the bin, tools around the bench, clothes by the bed, bottles where people
sit, dirt at the door. Leave the walking line and one open area clean; uniform sprinkle
across every free tile reads as noise.

Tiles are locked to the grid, one small object per cell centre, which is the main thing
that makes generated rooms look generated. Work against it:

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
