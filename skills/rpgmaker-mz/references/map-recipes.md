# Map recipes

Concrete constructions for the situations that cost the most build rounds. Read
`map-design.md` first for the workflow; come here when the map has more than one room,
is outdoors, or needs mood. Tile names in the examples are placeholders for whatever
your tile notes call them.

## Contents

- [Rooms and doors in the blueprint](#rooms-and-doors-in-the-blueprint)
- [Several rooms on one map](#several-rooms-on-one-map)
- [Doors and doorways](#doors-and-doorways)
- [Furniture against walls](#furniture-against-walls)
- [Exteriors: streets and buildings](#exteriors-streets-and-buildings)
- [Baked light](#baked-light)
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

The engine has no lighting. A screen tint darkens everything equally, and a glow sprite
is a soft blob that shines through walls. Baked light is the alternative: the blueprint
names the light sources, the build computes one picture of light and darkness for the
whole map, with walls stopping the light, and a small helper plugin multiplies it over
the map in game.

```json
"light": { "ambient": "night" },
"objects": [
  { "tile": "neon_sign", "x": 13, "y": 1, "light": { "color": "pink", "radius": 4 } },
  { "tile": "window",    "x": 11, "y": 1, "window": { "length": 3, "color": "moon" } }
],
"decor": [
  { "name": "streetlight", "x": 6, "y": 14, "sheet": "!$Streetlight",
    "light": { "color": "warm", "radius": 5, "dx": 1, "lift": 2.5 } },
  { "name": "brazier", "x": 20, "y": 9, "sheet": "!Flames", "light": { "color": "fire", "radius": 3.5, "flicker": true } }
]
```

```
rmmz plugin helper RMMZ_LightLayer      once per project (adds code to the game: ask first)
rmmz map build plan.json --render out.png
```

- **`ambient`** is what the map is multiplied by where no light reaches, by name or
  `[r, g, b]`. White changes nothing. This replaces `mood.tint`: use one or the other
  (weather stays in `mood`). **Night is not black.** Film shoots night about two stops
  under day and old console RPGs darken their night palette to roughly half; the unlit
  part of a map has to stay readable, and the lamps are what make it feel like night.
  The presets are set at those levels:

  | Where | Presets (brightest first) |
  |---|---|
  | Outdoors by day | `day`, `overcast`, `golden`, `sunset`, `forest` |
  | Outdoors, fading light | `dusk`, `evening`, `blue_hour` |
  | Outdoors at night | `moonlight` (few lamps), `night` (a lit street), `neon_night` (violet, for neon districts), `snow_night` |
  | Interiors | `interior_day` (a room in daylight), `interior` (by day with the shutters closed), `clinic`, `tavern`, `candlelit`, `dim`, `interior_night` |
  | Underground, water | `cave`, `cellar`, `underwater` |
  | Ships, stations, labs | by room: `medbay`, `lab`, `quarters`, `bridge`, `hydroponics`, `engine_room`, `corridor`, `hangar`, `cryo`, `server_room`; states: `red_alert`, `derelict`; outside: `outpost_night` |
| On purpose only | `dark`, `horror`: under 30% of daylight, and the build says so |

  A village with lit windows and fires, and a street of lamps, both take `night`;
  `moonlight` is for open country with next to no light of its own (on green ground it
  reads as dusk if there are lamps); `forest_night` is bluer and a little darker, for
  woods lit by one fire. The ambient multiplies the ground's own colour: blue night on
  orange sand turns brown, so on warm ground lean the ambient towards violet. The build prints the level as a share of
  daylight ("ambient [108,126,182] (48% of daylight)"): night sits at 40-55%, a dim
  interior at 40-50%, a cave near 40%.
- **A room with its own level**: `"ambient"` on a `rooms` entry (a storeroom at
  `"cellar"` beside a hall at `"tavern"`), or `"zones": [{ "x", "y", "w", "h", "ambient" }]`
  in `light` for any rectangle. `"ceiling": 0.75` puts ceilings and the rock mass of a
  cave under the ambient level, so floor and mass are told apart in the dark.
- **Declare a light on the thing that emits it.** `"light"` on an `objects` entry or a
  decoration makes that lamp, sign, screen, lit shop window or fire the source: the
  light starts at its middle and cannot drift away from it. Keys: `radius` in tiles
  (default 4), `color` (below, or `[r, g, b]`), `intensity` (default 1), `dx`/`dy` to
  move the pool only: the halo stays on the object (a shop window lights the pavement
  in front of it with `"dy": 1` and still glows itself). The light of a multi-tile
  object starts at the middle of its tiles; of a decoration, at its cell. A lamp or a
  lit window **on a wall face** needs no `dy`: its pool falls on the floor in front of
  the wall by itself.
- **A lit window on a facade** (a house at night) is a light on the window object:
  `{ "tile": "window", "x": 12, "y": 6, "light": { "color": "warm", "radius": 2.5, "glow": 0.5 } }`.
  The pane glows, and its light runs down the wall and out onto the ground at its foot
  in one piece, weaker the higher the window is; more than three rows up, it lights its
  wall only. The same holds for a lamp, a sign or a screen on a wall. Do not move such a light down with `dy`: a full pool on
  the ground rows below a window is the "light with no source" the build warns about. (`"window"`, below,
  is the opposite case: outside light falling into a room.)
- **Colour follows the emitter.** Name the light after what it is and the colour is
  right: `candle`, `fire`/`torch`, `lantern`, `warm`/`lamp`/`tungsten` (a filament bulb),
  `sodium` (the orange street lamp), `halogen`; `white`, `cold`, `fluorescent`, `mercury`
  (greenish street lamp), `led`, `screen`; `sun`, `golden_sun`, `moon`; neon and signs
  `pink`, `magenta`, `purple`, `blue`, `cyan`, `teal`, `green`, `lime`, `red`, `amber`,
  `yellow`; built-in sci-fi light `panel`, `holo`, `console`, `grow`, `pod`, `reactor`,
  `alarm`, `flood`, `taxi_blue`, `pad_green`. Near its source a coloured light goes towards white by itself and shows its
  colour in the falloff, as real lamps and neon do. Typical radius: candle 2-2.5 tiles,
  torch or lantern 3, room lamp 4, street lamp 5-6, a fireplace or campfire 5-6.
- Each light has two parts: the **pool** on the ground and walls, and a small **halo** on
  the emitter itself (`"glow"`, 0 to 1, default 0.4), which is what makes a lamp look
  lit instead of the floor merely less dark. For a lamp on a pole they are in different
  places: put `x`,`y` (or `dx`,`dy`) on the ground under the lamp and give `"lift"`, the
  height of the lamp head in tiles above that spot; the halo goes up to the head and
  the pool stays at its foot (a three-tile lamp post as an object: `"dy": 1, "lift": 2`).
- **What makes a pool look like light and not like a disc**: it is brightest close to
  the lamp and fades in a long soft tail; a crate, a trunk or a post in its way leaves
  a wedge of dimmer ground behind it; no two lamps are quite the same size and
  strength; and it lifts the ground around it a little. All of that is built in. What
  is yours to do: put things in the light (furniture, people, plants near a lamp give
  it something to fall on and shadows to throw), and avoid rows of identical pools at
  the same distance.
- **What a pool looks like.** Where light reaches, the map takes the light's level and
  a warm or cool white of its colour instead of the ambient: bright near the lamp,
  fading into the night at the rim, never brighter than about 80% of daylight. So a lit
  square at night is not a patch of noon. `intensity` above 1 widens the bright part and
  adds a brighter heart on top; to make one light the focus of a screen, give it both a
  larger `radius` and `intensity` 1.3-1.8.
- `"flicker": true` on a flame makes part of its pool live: that part trembles on top of
  the baked pool (`"flicker": { "strength": 0.35, "radius": 2 }` to tune it). It shows only in the
  game: judge flames and the player's light in a playtest picture, not in the render.
- **Overlapping pools** share the place: where two lights reach, the colour is their
  mix and the level is that of one light, with a brighter heart where they pile up. A
  dim coloured light laid over a bright one therefore tints it; it does not add. `"cone": { "angle": 90, "spread": 70 }` turns a light into a spot (angle in
  degrees: 0 right, 90 down); `"aim": "down"` (or `up`, `left`, `right`, or an angle) is the
  short form, with `"spread"` beside it (default 100). A fixture that points somewhere
  (a flood on a pylon, a spot over a door, a desk lamp, a headlight) should be aimed:
  a round pool under it is what makes a light look pasted on.
- `light.lights` (`[{ x, y, radius, color, ... }]`) is for an emitter that is neither an
  object nor a decoration: a lamp or a window painted into a wall autotile or into a
  pre-drawn (A5) facade tile. A whole number is the centre of that tile; a fraction is
  an exact position measured from the tile's top-left corner (`12` is the middle of row
  12, `12.1` is just under its top edge). **The build refuses a light on open ground
  with nothing drawn in its cell or the one above**: a pool of light on bare ground, or on a statue or a bench that does not
  emit any, is the most common lighting mistake. To feature such an object, put a
  lamp beside it. For light that really comes from out of sight (through a doorway,
  from a skylight) say `"source": false`: the pool stays, without a halo.
- **Depth is built in**: ceilings and the mass between rooms sit under the ambient,
  the floor is a little darker near walls and in corners over a tile or two, and each
  wall has a thin contact shadow at its foot (`occlusion`, default 0.22, scales both).
  The editor-style automatic wall shadows are left out of a map with `light`
  (`"shadows": true` brings them back): they fall to the right of every wall whatever
  the light, and read as a second, wrong shadow.
- **Walls stop light.** Ceilings and roofs stay at the ambient level, wall faces take
  light and stop it, so a lamp lights its own room and not the next one, and a street
  lamp lights the facade but not the roof. A source placed on a wall face (a wall lamp,
  a neon sign) shines out from the wall.
- **Before placing any light, list the emitters the map already has** (lamps, signs,
  screens, vending machines, lit windows, fires, stalls with lit counters) and light
  those, each with the colour of its own art; then add lamps where the map needs light
  and has no emitter. Never the other way round. Put light where people walk and where the eye should go (doors, counters,
  the landmark); leave corners and back alleys dark on purpose. The build reports what
  share of the open area is lit and warns when a dark map is almost entirely unlit.
- **Colour scheme: one dominant, one accent, one landmark.** Pick the dominant colour
  of the map's light from what most of its emitters are (sodium street lamps, warm shop
  windows, cold fluorescent tubes), give it to all of them, and take an accent from the
  other side of the colour wheel for a few sources: warm lamps with cyan screens and
  signs, cold tubes with one amber lamp, blue moonlight with fire. A third colour is
  for a single landmark (the one pink sign). The ambient already supplies the opposite
  temperature: lamps look warm because the night around them is blue. Four or more
  hues at equal strength read as noise, and the build warns about it.
- **Distribution: nodes first, then the way between them.** Light, in this order: (1)
  the ways in and out and the doors that matter, because players walk towards light;
  (2) the place the eye should go, with the strongest light of the screen, about three
  to five times the level around it; (3) the route between those, with pools that
  reach each other: lamps about 1.2 times their radius apart (6 tiles for street lamps
  of radius 5; a pool is clearly bright out to about 0.6 of its radius); two weak lamps
  do more than one strong one; (4) only then
  the accents. A pair of lamps either side of a door or a statue frames it. Corners,
  dead ends and back alleys stay dark on purpose: darkness says "not this way".
- Each pool also lifts its surroundings a little (`"bounce"`, default 0.3; 0 for hard
  pools on a stage or in a horror cellar), so neighbouring pools join instead of
  reading as separate discs.
- **The build reviews a dark map** and warns about: floor darker than about a third of
  daylight (a note, not a warning, when the ambient is `dark`, `horror`, `blackout` or
  `derelict`); a long run with no light on the way from the entry to a way out, with
  its coordinates; an entry or a way out with no light on it; next to nothing lit, or
  so much that the dark does nothing; more than three light colours in one place
  (counted room by room when rooms have their own ambient; near-white lights and close
  hues count as one). A way out is an event that transfers the player; a road that
  leaves by the edge of the map is named in the plan: `"exits": [[x, y], ...]`. When a
  route was checked and passed, a note says so, and with rooms a line gives each
  room's ambient and how much of it is lit. Treat each warning as
  a note from a lighting artist: fix it, or say it is meant with
  `"dark": [[x, y, w, h], ...]` (side passages, a back door meant to be found).
- The picture is saved as `img/parallaxes/light_mapNNN.png` and named in the map's note
  (`<lightmap:...>`). It is rebuilt on every build, and `rmmz map render` applies it, so
  the static render shows the lighting; the in-game picture confirms it.
- **Day and night**: `"variable": "<name or id>"` in `light` makes that game variable
  the strength of the layer, 0 (full daylight) to 255 (as baked), eased over about a
  second. A clock sets it per phase instead of tinting the screen (`systems.md`).
  Interiors usually have no variable: they are lit the same at any hour.
- **A flame**: `"light": { "color": "fire", "radius": 4, "flicker": true }` on a decoration
  bakes most of its light and keeps the rest live, as that light's own pool with the
  same walls stopping it, which the game makes tremble. Any event becomes a moving light with `<light:radius,#rrggbb>` or
  `<light:radius,#rrggbb,flicker>` in its note (an NPC with a lantern); it goes out
  when the event has no active page.
- **A light the player carries**: `"player": 3` in `light` (radius in tiles), or
  `"player": { "radius": 3, "color": "cold", "switch": "has_lantern" }` to tie it to a
  switch. For caves and blackouts use it with `"ambient": "dark"` and few baked sources.
- Limits: a light that moves with something (an event's `<light:...>` note, the
  player's) is round and is not stopped by walls, so keep it small (2-3 tiles) and let
  the baked picture carry the place. Lights that stay where they are and only change
  strength (`flicker`, `pulse`, `blink` in the plan) are stopped by walls like any
  baked light. Both show in the game, not in the static render. Things that glow by themselves (neon,
  screens) are dimmed with their surroundings unless a source sits on them.

### Judging the result: numbers, a marked picture, a second pair of eyes

A lit map is finished when its picture holds up, not when the build is silent. Three
things make that judgement less of a guess.

**1. The tone of the picture, in numbers.** Every build of a lit map prints a line like

```
tone (dark map): levels 13/34/50% (darkest 5%, middle, brightest 5%), 5% near black,
large-scale contrast 0.31, saturation 0.46, shadows hue 69 sat 0.25, lights hue 78 sat 0.24.
```

measured on the floors and wall faces of the rendered map, and warns when it is far
from what hand-lit maps of the same kind measure:

| Kind of map | Darkest 5% / middle / brightest 5% | Near black | Contrast | What the numbers mean |
|---|---|---|---|---|
| Day, outdoors | 25 / 55-65 / 85-90 | 0% | 0.25-0.30 | sunlit ground near white and less saturated than the shade; without that the map is as flat as its tiles |
| Night, cave, lit interior at night | 12-15 / 30-35 / 50-60 | under 10% | 0.3-0.45 | everything is seen, the lamps are clearly brighter, and the dark has a colour (saturation of the shadows 0.25 or more) |
| Dark on purpose (`dark`, `horror`, `blackout`, `derelict`) | 0-5 / 10-15 / 40-55 | up to half | 0.6-0.9 | much is hidden, but what is lit is properly bright |

The same ambient gives a readable night over bright art and a black screen over dark
art. So the build sets the **exposure** from the picture: when the result is too dark
it raises the ambient (and the added light) and builds again, and says by how much.
`"exposure": false` in `light` keeps the plan's levels as written;
`"exposure": { "ambient": 1.4, "glow": 1.2 }` fixes them.

**2. Which light is which.** `rmmz map build plan.json --light-debug lights.png` writes
the map with every light marked: a yellow ring for how far it reaches, a red box where
its halo sits, a red line between them when they are apart, and a number that the
build's list of lights explains. Look at it whenever a pool seems to belong to
nothing: a ring centred on bare ground, or a long red line, is the answer.

**3. Someone who has not seen it before.** After your own rounds, hand the pictures
(and reference pictures of the look you are after, if the user gave any) to a fresh
reviewer with one instruction: find what a demanding owner would still reject, with
positions. Fix what it finds and build again. Your own eye stops seeing a defect it
has looked at five times; this step is what catches the pool with no lamp and the
shadow on the wrong side.

### What gives light

A map lit only by lamp posts looks built by a machine, and in most settings it is wrong:
a medieval village had no street lighting at all. Light came out of windows and
doorways, from fires, and from lanterns at the few places that stayed open. Before
adding a lamp, use what the place already has. The build warns when most of a map's
lights are one and the same object.

| Setting | What gives light (pick three or four kinds) | Where |
|---|---|---|
| Village, old town | **lit windows** and an open doorway spilling on the ground; a lantern on a bracket by the inn and the gate; a brazier at the watch post; the forge; candles at a shrine or in the graveyard; a cooking fire; a string of lanterns across the market on a feast day | on the buildings and at the places that are awake at night; the street between them is dark except where their light falls |
| City, modern or cyberpunk | shop fronts and signs, vending machines, screens and billboards, lit stairwells and windows, bus shelters, car lights, a fire in a barrel; street lamps only along the main street | the brightest light belongs to what sells something; alleys get one source at most |
| Forest, wilds | a campfire, a lantern at a tent or a signpost, fireflies and glowing mushrooms or flowers (small, `green`/`teal`/`lime`, radius 1-1.5, low intensity, in clusters of three to five), moonlight on water, a shrine's candles | at the clearing, the crossing, the water's edge; never along the path at even steps |
| Interior | the hearth, candles on tables and in a chandelier, wall sconces, a lamp on the desk, the glow of the next room through a doorway, the windows (sun by day, moon by night) | where people sit and work; corners and storerooms stay dim |
| Cave, dungeon, ruin | torches in sconces and braziers on the route, glowing crystals or fungus, lava (`"glowing"`) and embers, a shaft from a hole in the roof, runes or a portal (`purple`, `cyan`, `pulse`) | on the main route and at what matters; the player's own light does the rest |
| Ship, station, lab | **strips** in the floor and along the walls, ceiling tubes, screens and consoles, door frames, status lights, the reactor or engine glow, cryo pods and tanks, a viewport with starlight; alarm beacons | strips mark the way, screens mark what can be used, one strong colour marks the room's purpose |

**Ground that glows** (`"glowing"`): lava, molten metal, a glowing pool, a lit floor. It is
not an object, so it cannot carry `"light"`; name its tile instead:
`"light": { "glowing": [{ "tile": "lava" }, { "tile": "lavafall", "radius": 3 }] }`. Every
cell of that tile (autotile: of that kind) keeps its own brightness instead of being
darkened with the room, and light is laid along the edge of each patch and thinly
inside it, so a river glows along its whole length and a pool by its shape. `color`
(default `fire`), `radius` (4.4), `intensity` (1.4), `every` (2: a light on every second
edge cell), `self` (0.9: how bright the tile itself stays), `profile`. It is steady: for
a pulse, add one or two `light.lights` with `"source": false, "pulse": true` at the
heart of the largest pool. Do not ring such a patch with an impassable ground tile of
another kind (a crust): impassable bare ground stops light.

**Lights that are lines** (`"strip"`): a floor strip, a ceiling tube, the edge of a console,
a neon line. `"light": { "color": "cyan", "radius": 1.6, "strip": 4 }` is a horizontal
strip four tiles long in all, centred on the object; `"strip": [0, 3]` a vertical one
three tiles long; `{ "length": 5, "angle": 30 }` any direction. `dx`/`dy` move the whole
strip, line and pool together (half a tile to sit on art drawn at the tile's edge). An
object two or more tiles wide is a strip of its own width by default (a screen, a
sign, a tube), and so is one three or more tall with no `"lift"` (a wall tube); a tall
object with `"lift"` is a lamp on a post and stays a point. `"strip": false` forces a point. A strip tile laid with `"repeat"` gets one light per tile, each
`"strip": 1`, which join into one line (and a strip that ends within a tile of another one running across it is carried on to meet it, so a T or a corner has no dark notch); at the default intensity several of them burn
out, so use `"intensity": 0.7` and `"radius": 1-1.5`. A lit door frame is a strip on the
lintel tile above the door, not a light on the door leaf. Its pool is a band and its halo a thin
line. Strips are for sci-fi and modern places what lanterns are for a village: use a
small `radius` (1.2-2) and let them run along the route.

**Lights that move** (shown in the game only): `"flicker"` for flames, `"pulse"` for a
slow breath over about three seconds (a reactor, a beacon, a rune, an idle console),
`"blink"` for on and off about once a second (an alarm, a failing tube; all blinking
lights on a map go together, as one alarm). Each takes `true` or
`{ "strength", "radius" }`. They work on `decor` and on `objects` (for a tile, an event
with no picture is added to carry the live part). How much of the light moves: a
flame is nine tenths baked and only trembles; a pulsing light is about half live; a
blinking one is almost all live, so when it is off its place is nearly dark. The live
part is that light's own pool, baked as a picture of its own with the walls that stop
it (`img/parallaxes/light_mapNNN_liveN.png`, named on the event as
`<light-live:...>`; the build writes both), so an alarm behind a wall does not flash
in the next room. Keep it away from steady lights (it shows against the dark: on ground that is already lit there is nothing left for it to add). Judge it in the game, in two pictures taken at different moments
(a whole-map picture shows every moving light fully on). One or two moving lights on
a screen draw the eye; ten are noise.

**Ships, stations and labs by room.** In science fiction the light is built into the set:
strips, panels, screens, door frames. Tint it (`panel`, not `white`: pure white reads
dull), keep a dark cool base and spend warm colour sparingly, and give every door a
light, because lit doors are how players find their way. Each room takes its ambient
(`"ambient"` on the room) and one accent:

| Room | `ambient` | Main light | Accent | Moves |
|---|---|---|---|---|
| Bridge | `bridge` | `panel` strips, consoles | `console` (amber) | a `holo` table, `pulse` |
| Corridor | `corridor` | a floor strip in `cyan` or `panel`, door frames | one colour for the deck | none; one failing tube (`blink`) at most |
| Engine room | `engine_room` | the `reactor` | `amber` warning lights | the core, `pulse` |
| Med bay, lab, clean room | `medbay`, `lab` | an even ceiling grid of `panel` tubes | `green` or `teal` | none |
| Cryo | `cryo` | the `pod`s | `red` on a failed pod | a faint `pulse` |
| Hydroponics | `hydroponics` | `grow` bars over the beds | `white` | none |
| Hangar, cargo | `hangar` | `sodium` or `flood` floods | `amber` | a beacon, `blink` |
| Quarters | `quarters` | warm panels (`warm`) | a `screen` | none |
| Server room | `server_room` | status lights (`green`, `blue`), small and many | `amber` | none |
| Landing pad, outpost at night | `outpost_night` | `flood` lights on the yard | `taxi_blue` edge lights, `pad_green` centre line, `red` on mast tops | mast tops and the pad beacon, `blink` |

Outside, a ship, station or outpost at night is lit by floods on pylons over the yard
(`flood`, with `"cone"` aimed into it), edge lights round a landing pad (`taxi_blue`,
small and close together with `repeat`), a `red` light that `blink`s on every mast top,
lit windows and lintels on the modules, strips along the main axis, a pair of lamps at
the gate. Give the ground outside the fence its own darker ambient with `zones`.

Wall-mounted tubes light the wall and the first row of floor: a deep room or a
corridor with a dark floor also needs strips in the floor or a lighter floor kind, and
a room ambient high enough to carry the rest (`lab` about 78% of daylight, `corridor`
40%, `server_room` 37%).

**States of the same place.** One plan can hold the place in several conditions:

```json
"states": {
  "alert": {
    "new":   { "name": "Deck 2 (red alert)" },
    "light": { "ambient": "red_alert" },
    "rooms":   { "bridge": { "ambient": "red_alert" }, "medbay": { "ambient": "dim" } },
    "objects": { "tube": { "light": { "intensity": 0.3 } }, "strip": { "light": { "color": "alarm" } } },
    "decor":   { "beacon": { "light": { "color": "alarm", "radius": 4, "blink": true } }, "crew_1": null }
  }
}
```

`rmmz map build plan.json --state alert` builds that one; without `--state` the plan is
built as written. In a state, `rooms`, `objects`, `decor`, `events` and `doors` are changes
by name (objects also by tile name, which changes every one of them; `null` removes
the entry; a list adds entries), and everything else is merged over the plan. Give
the state its own `new` name so it is its own map. Fixtures that are drawn lit (a tube
tile with its glow painted in) still look lit when their light is off: for a state
with dead lights, use a fixture that has an unlit frame, or cover it.

**Red alert** is `red_alert` as the ambient with the main lights at a third of their
intensity, `alarm` beacons that `blink`, and screens keeping their colour; **low power**
keeps strips and door lights and drops the rest; **derelict** is `derelict` (dim, but lifted like any dark map until its floors can be read; `horror` or `blackout` when the dark itself is the point) with one
light in ten still working, the player's own light, and the goal glowing at the far
end. **Blackout** (horror): `"ambient": "blackout"` (about 17% of daylight, where the
unlit parts really are hidden), `"bounce": 0`, `"ceiling": 0.6`, a carried light with
`"player": { "radius": 3.5, "strength": 1 }`, strips only on the route, and one goal
with `"intensity": 1.8` that is seen from far.

### Where lights go

- **At a way in**: one each side of a gate or a main door (a pair is a frame), a single
  one over a lesser door.
- **Where the way changes**: a junction, a corner, the top and bottom of stairs, both
  ends of a bridge.
- **Along a main road**: on one side at even steps (`repeat`), or staggered left and
  right at half steps, at the edge of the paving and never on the walking line.
- **On a square**: at its corners or along its edge, and a symmetric pair or four
  around the thing at its centre. Not scattered inside it.
- **On buildings**, in line with what they have: beside the door, under the sign,
  between two windows.
- **The shape of a pool.** A pool on the ground is drawn as the camera sees it: an
  ellipse wider than it is deep (`"squash"`, default 0.84; 1 for a circle), with a rim
  that wanders a little (`"rough"`, default 0.11, 0.2 for a flame; 0 for a ruled edge,
  which suits only a spotlight on a stage). On a wall face the light is not squashed.
  What stands above the ground (a tree crown, a roof edge, the head of a pylon) takes
  under half of a pool that reaches it: the lamp is below it.
- **Each kind of fixture spreads its light its own way** (`"profile"`). The build picks
  one from what the light is called, and the plan can say it:

  | Profile | Spread | Picked for |
  |---|---|---|
  | `lamp` | bright near the lamp, a long soft tail | anything else |
  | `candle` | a bright heart and little reach | `"color": "candle"` |
  | `fire` | a long uneven tail, a rim that wanders | `fire`, `torch` |
  | `post` | a ring: the head shades its own foot | a light with `"lift"` 0.8 or more (a street lamp) |
  | `screen` | thrown forwards, down the screen, not behind | `screen`, `console`, `holo` |
  | `glow` | no bright heart at all | crystals, pods, plants, runes: `cyan`, `teal`, `green`, `purple`, `magenta`, `lime`, `pod`, `reactor`, `grow` |
  | `flood` | wide and even inside its cone | `flood` or `halogen` with `aim` |
  | `spot` | even inside, a firm edge | only when asked: a stage, a searchlight, an interrogation lamp |

  A row of the same fixture is still a row of the same fixture: it is the mix of kinds
  on a screen (two sconces, a hearth, candles on the tables) that stops a map from
  looking stamped, not making each sconce different.
- **The light knows what it falls on.** The build reads the mean colour of the ground in
  every cell. A warm lamp on grass lights it as grass (multiplied blindly, orange on
  green is an acid yellow); a pool carries on across a change of paving instead of
  stopping at the darker one; and the mass between rooms is held to two thirds of the
  map's typical floor whatever its own art. `"albedo": false` in `light` turns all three off.
- **No two alike.** The build varies each point light a little in size and strength
  by where it stands, so a row of the same lamp does not look stamped. Vary them
  yourself where it means something: the lamp by the door stronger, the one at the
  end of the hall weaker or dead.
- **One kind of fixture per kind of place**: the same post all along the road, the same
  sconce in every hall. Variety comes from the other emitters, not from mixing posts.
  Break the row once, where it matters (a larger lamp at the gate, a different colour
  at the inn): the exception is what gets noticed.
- **How close together depends on the age of the place.** A modern or sci-fi main
  street is lit continuously: pools that join, lamps about 1.2 times their radius
  apart. An old town is not: real lanterns hung 15 to 18 metres apart, so a lamp at
  each node (gate, junction, inn, well) with dark between them is right, and the
  windows carry the rest. A post every six tiles in a medieval village is both
  anachronistic and too bright.
- **Brightest to dimmest**: the landmark, then public doors, then junctions, then the
  run of the road, then windows. If everything is equally bright nothing is found.

### Atmosphere: windows, shafts, haze, canopy

The same `light` object takes the effects that make a lit map look painted. They are
baked into the two pictures (one multiplied, one added) and cost nothing at run time.

```json
"light": {
  "ambient": "forest",
  "sun":     { "angle": 125, "length": 1.6 },
  "dapple":  { "strength": 0.3 },
  "shafts":  { "angle": 115, "at": [[14, 9], [22, 6]] },
  "haze":    { "color": "warm", "strength": 0.05 },
  "vignette": 0.35
}
```

| Key | What it draws | Use it for |
|---|---|---|
| `"window"` on an object or decoration | The shape of that window thrown on the floor in front of it, with the bars of its panes: as wide as the window, starting at the foot of its wall, its edge softer the further it reaches. `length` how far (default 3), `skew` how much it leans sideways per tile of length (default 0.5, to the right; negative to the left; 0 straight), `panes` `[columns, rows]` to match the window's art, `color`, `intensity` (above 1 for hard sun), `dir` for a window in another wall: `down` (default, a back wall), `left`, `right`, `up`. Daylight through the doors in the bottom wall of an interior: `"doorLight": true` in `light` lets it in at every such door of the plan, as a soft fan of sky light that fades into the room and is added on top, so it shows in a room that is already bright (not a beam: the sun that comes through the back windows cannot also come through the front door). `{ "length": 4, "intensity": 0.8, "spread": 170, "color": [238, 242, 255] }` to tune it; `moon` and 0.4 at night; for one door only, `light.windows: [{ "x", "y", "width": 1, "dir": "up", "panes": [1, 1], "source": false }]`. (`light.windows: [{ x, y, width, ... }]` does the same by coordinate, and is refused where no window is drawn on the wall.) | Any room with a window in its back wall: sun by day (`sun`), moon by night (`moon`), the colour of the street's neon in a city. The strongest single cue that a room has an outside |
| `sun` | Daylight with a direction, in layers: the sunlit ground is lifted towards a warm white (`"shine"`, default 0.2), brighter towards the side the sun is on; shadows are laid over it, tinted blue-violet and lit a little by the sky, crisp where they leave their caster and softer towards the tip. Buildings throw shadows as long as they are tall (wall rows and roof rows); trees, posts, rocks and fences throw theirs from the foot, thin for thin things. `strength` default 0.42; `variation` (default 0.13; none where `dapple` already breaks the light up) lets the sunlit ground differ a little from place to place, in broad soft sweeps a dozen tiles across, so a field is not one value from edge to edge (0 for none). The edge of a wood or a rock mass throws a shadow as long as a tree's. On a night ambient `sun` is the moon: its shadows are faint (0.14, never over 0.2) so they do not compete with lamps. **Match the art**: most tilesets paint a small shadow into fences, barrels and tree feet; look which way it falls and set `angle` to agree (the stock tilesets paint theirs to the right: `"angle": 55`; 125 is down and to the left). With `sun` the editor-style automatic wall shadows are left out (they always fall to the right); `"shadows": true` brings them back. `angle` is the way the light travels (90 straight down, 125 down and to the left), `length` in tiles (1 at noon, 2-3 late in the day), `strength` (default 0.32) | **Every outdoor map by day.** The direction of daylight is read from shadows, not from rays. One angle for the whole game world at a given hour |
| `shafts` | Short beams, each a wedge that ends in a patch of light on the ground: one beam and a thinner one beside it per spot. `at`: `[[x, y], ...]`, the spots where the light lands (keep them two tiles or more clear of the wall behind, or there is no room for the beam); with `dapple` and no `at` they fall through the gaps of the canopy by themselves (`count`). `angle`, `length` (default 4.5 tiles), `width` (0.7), `intensity` (0.16; 0.1-0.25), `color` | Only where something lets a little light through and stops the rest: under a gap in the trees, a hole in a cave or ruin roof, a high window in a dusty hall. **Not on a street, a square or a field**: there is nothing to cut the light into beams, and the build refuses shafts with neither `at` nor `dapple`. Two or three places per map; more reads as an effect, not as light |
| `haze` | A thin uneven veil of colour: `strength` 0.03-0.15, `color`, `scale` of the patches, `noise: false` for an even tint | Mist, dust, smoke, depth under water, the warm air of a tavern. Past 0.15 it washes the map out |
| `dapple` | Patches of shade and flecks of sun on the ground near trees: strongest beside them, gone about three tiles out, none in a clearing, on the crowns or on water. `strength` (0.25-0.35), `scale` (tiles, default 1.25), `sun` (the flecks), `color` (`moon` for a wood at night) | Under trees. Not on streets or indoors |
| `occlusion` | A soft shadow where walls meet the floor (default 0.22; 0 turns it off) | Leave it on: it is what seats walls on the ground |
| `vignette` | Darker screen edges in game (0.2-0.4) | Interiors, caves, horror. Not shown in the static render or whole-map pictures |
| `bounce` | How far each pool lifts its surroundings (default 0.3) | 0 for hard pools: a stage, a horror cellar |
| `grade` | The colour of the dark. On a dark map the ambient darkens the art almost neutrally and its hue is laid over as a thin veil (default 0.055), because a blue multiplied into grey stone turns it violet and kills the colours the art has. `false` multiplies the full ambient colour instead and adds no veil | It is what makes night blue and a cave teal instead of merely dimmed; 0.08-0.1 for a stylised look, 0.03 where the art's own colours should stay truest |
| `ceiling` | The level of ceilings and the rock between rooms, as a share of the ambient (default 0.62 on a dark map, 1 by day); they also take less of the `grade` veil. Ground that nobody can stand on and nothing stands on (a hull, bedrock: an impassable A2 or A5 tile with nothing over it) counts as that mass too, and stops light; `"mass": false` turns that off | Solid mass has to sit clearly under the floor or the map has no depth. 0.45 sinks it further; 0.8 where the ceiling art is meant to be read |
| `reflect` | Each light thrown back by the ground as a streak with a bright core that runs down the screen from under its emitter, as wide as a sign or a tube, broken up by the ground and its tile joints, stopping at the first thing in its way (`true` = 0.3; 0.2-0.5) | A wet street, a polished deck, a marble hall, ice. One more layer of the added picture; leave it out on earth, grass, carpet and wood |
| `shimmer` | The added picture breathes slowly (on by default with shafts or haze; `false` to stop it) | |

What makes the difference, in order: (1) an ambient colour that is a decision, not grey
(golden afternoon, teal cave, blue night); (2) every light on its emitter, with two or
three colours at most; (3) one directional cue so the light comes from somewhere:
`sun` outdoors, a window indoors, shafts only under an opening; (4) contrast: leave
real darkness between the pools instead of lighting everything a little.

Which effects go where:

| Place | Use | Leave out |
|---|---|---|
| Street, town, field by day | a warm `ambient`, `sun` | shafts, haze, lamps that are off |
| Street at night | `ambient` `moonlight`, lights on lamps, signs, shop windows; a thin `haze` | shafts, `sun`, pools with no lamp |
| Dusk | `ambient` `dusk` or `evening`, `sun` with `length` 3 or more, the first lamps at `intensity` 0.6 | full-strength lamps, shafts |
| Forest, garden | `ambient` `forest` or `golden`, `sun` (each tree, rock and post throws its own shadow from its foot), `dapple` at 0.15-0.25 so those shadows still read, shafts through the canopy | lamps by day, `dapple` over 0.3 |
| Forest at night | `ambient` `forest_night`, one fire or lantern, `dapple` with `"color": "moon"` | lamps along the path, `haze` over 0.03 |
| Interior by day (see **A room by day** below) | `ambient` `interior_day` (a room in daylight is close to the art's own level, with walls and ceilings a step under the floor; `interior` is a room with the shutters closed), `"window"` on each window (`sun`), `"doorLight": true` for the way in | lamps as bright as the windows |
| Interior at night | lamps and screens, `"window"` in `moon` at low intensity, `vignette` | sunlight colours |
| Ship, station, lab | `ambient` `dim` or `interior_night` tinted to the room (`[104,120,150]` cold, `[130,112,104]` engine room), strips along the route, screens, one accent colour per room; `blink` in `red` for an alarm state | warm lamps, `sun`, `dapple`, more than two accents |
| Cave, ruin, cellar | `ambient` `cave`, torches with `flicker` on the main route only, shafts `at` each hole in the roof, `light.player` for the dark parts | `sun`, `dapple`, light in every passage |

**Very bright or very dark art.** The same ambient gives a readable night over mid-toned
art, a black screen over dark art and a pale overcast day over snow or white tile. The
build measures its own picture and sets the exposure: it raises the ambient over dark
art and lowers it over bright art until the middle of the picture sits where a dark map's
should, and says so in a NOTE (`"exposure": false` keeps the plan's numbers). So on snow
use `night` or `snow_night` and let it settle; do not chase the number by hand. By day
on white art the build adds less sun and holds a little back, so snow and white stone keep their texture.

**A room by day.** Give it `"ambient": "interior_day"`, `"window"` on each window and
`"doorLight": true`. The build then does the rest: walls and ceilings sit a step under
the floor; the room is brightest where the day comes in and falls off into its depth
(about a seventh darker at the far side; `"depth": false` for none); lamps that are lit
show at half strength (they have no sun to compete with, unlike a street lamp at
noon); the doorway has no contact shadow. Window patches read best on a calm floor: on
a busy pattern (a marble check) they break into blotches, so lay a plain floor or a
carpet where they fall. A dimmer side room takes `"ambient"` on its room (`candlelit`,
`interior`). The tone line for such a map may say "dark map" when a dim room pulls its
level down; judge it against the day row if the main room is the bright one.

**A lit hearth** is the fireplace tile (drawn unlit in the stock art) with a flame on the
same cell: `{ "name": "hearth", "x": 20, "y": 9, "sheet": "!Flame", "index": 3,
"direction": 8, "priority": "above", "through": true, "light": { "color": "fire",
"radius": 4, "flicker": true } }` in `decor` (the sheet's eight blocks are indexes 0-7; open the PNG in img/characters to pick the flame you want).

After the build, look at the picture and check each bright spot against this: can you
point at what emits it? Does every window that has light on the floor exist on the
wall? Is there any beam that does not start at an opening? Remove what fails.

Additive glow sprites (below) are still right for a small halo around a bright object.
Do not use both for the same lamp.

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
