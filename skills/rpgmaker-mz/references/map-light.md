# Lighting a map

How to light a map built from a blueprint: the `light` object, what gives light in each
kind of place, where lights go, and how to judge the result. The light is baked into
two pictures per map (one multiplied over the map, one added) when the map is built;
`map-design.md` has the blueprint itself and `map-recipes.md` the other constructions.

This file is long. Read "The basics" first, then the section for the place you are
lighting; use the contents to jump.

## Contents

- [The basics](#the-basics)
- [Judging the result: numbers, a marked picture, a second pair of eyes](#judging-the-result-numbers-a-marked-picture-a-second-pair-of-eyes)
- [What gives light](#what-gives-light)
- [Where lights go](#where-lights-go)
- [Atmosphere: windows, shafts, haze, canopy](#atmosphere-windows-shafts-haze-canopy)

## The basics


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

  | Where | Presets, brightest first, with their level as a share of daylight |
  |---|---|
  | Outdoors by day | `day` 100%, `overcast` 91%, `golden` 90%, `forest` 86%, `sunset` 81% |
  | Outdoors, fading light | `dusk` 74%, `evening` 61%, `blue_hour` 61% |
  | Outdoors at night | `moonlight` 54%, `snow_night` 53%, `night` 49%, `neon_night` 45%, `forest_night` 45%, `outpost_night` 36% |
  | Interiors | `interior_day` 90%, `clinic` 71%, `interior` 68%, `dim` 54%, `tavern` 49%, `candlelit` 46%, `interior_night` 46% |
  | Underground, water | `underwater` 54%, `cave` 47%, `cellar` 41% |
  | Ships, stations, labs (by room) | `medbay` 83%, `lab` 79%, `quarters` 54%, `bridge` 50%, `cryo` 48%, `corridor` 46%, `hydroponics` 43%, `engine_room` 43%, `hangar` 43%, `server_room` 42% |
  | Ships: states | `red_alert` 34%, `derelict` 31% |
  | Dark on purpose | `dark` 31%, `horror` 28%, `blackout` 18% |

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
  the wall by itself. A hearth, a sconce, a torch or a beacon on a wall lights the floor
  at its full reach; a window's glow is a shorter, softer patch (about three quarters of
  the radius asked for, less on a tall wall), because a full pool under a window reads as
  a light with no source: the radii in the build's NOTE are what was drawn. This applies
  where the light sits on its own object; moved with `dx`/`dy` it is placed as written.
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

## Judging the result: numbers, a marked picture, a second pair of eyes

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

## What gives light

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
object with `"lift"` is a lamp on a post and stays a point. `"strip": false` forces a point. A strip tile laid cell after cell with `"repeat": { "to": [x, y], "every": 1 }` and a
`"light"` on it becomes **one strip of light as long as the run** (the build puts it on
the middle tile), and a strip that ends within a tile of another one running across it is
carried on to meet it, so a T or a corner has no dark notch. Check the tile first: its
line must run from edge to edge of the cell, or the row is a dashed line (the build
warns: "a tile that does not reach the edges of its cell"). To write a run by hand,
lay the tiles with no light and give one of them `"strip": <length>` with `dx`/`dy`; at the default intensity several of them burn
out, so use `"intensity": 0.7` and `"radius": 1-1.5`. A lit door frame is a strip on the
lintel tile above the door, not a light on the door leaf. Its pool is a band and its halo a thin
line. Strips are for sci-fi and modern places what lanterns are for a village: use a
small `radius` (1.2-2) and let them run along the route.

**Lights that move** (in the still render a flame is shown at its average, a pulse near its height and an alarm on; the motion is in the game): `"flicker"` for flames, `"pulse"` for a
slow breath over about three seconds (a reactor, a beacon, a rune, an idle console),
`"blink"` for on and off about once a second (an alarm, a failing tube; all blinking
lights on a map go together, as one alarm). Each takes `true` or
`{ "strength", "radius" }`: `strength` (0-1) is the share of the light that moves, the
rest is baked and steady. They work on `decor` and on `objects` (for a tile, an event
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
the state its own `new` name so it is its own map. In a state, `"light": null` on an entry takes its light away, several decorations that
share a name all take the change, and a key may both change entries by name and add new
ones: `"decor": { "tube": { "light": null }, "add": [{ "name": "beacon", ... }] }` (a plain
list only adds). Fixtures that are drawn lit (a tube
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

## Where lights go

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
  What stands above the ground (a tree crown, a roof edge, the head of a pylon) is not lit
  by a pool that lies under it: in the game the light is drawn **under** the upper tiles,
  which take a picture of their own: the shade of the place with the pools taken out, and
  each emitter's own light kept, so the head of a lamp post stays lit (a third picture,
  `light_mapNNN_upper.png`, and `<lightmap-upper:...>` in the map note). A lantern lights
  the grass and not the crown over it, and the static render shows the same. A window
  that carries a `"light"` and whose glass is drawn dark gets its panes lit, the more the darker the glass is drawn (`"pane": 0.5` to set it;
  0 for none, up to 1). Only the glass is lit: the build reads the tile's own art and
  leaves the frame and the bars of a grid as drawn. A light that hangs high (`"lift"` of 1 or more, a radius of 6 or
  more, or `"high": true`) also lights what else stands high near it: the crown beside
  a tall street lamp, the heads of the pylons round a reactor core. The build warns when
  two or more lights are too small and weak to show on the ground (radius 1.7 or less
  with intensity 0.7 or less): the usual slip with crystals, pods and mushrooms. `"layered": false` in `light` goes back to one picture over everything, with
  those cells taking under half of the pool instead.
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

## Atmosphere: windows, shafts, haze, canopy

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
| `sun` | Daylight with a direction, in layers: the sunlit ground is lifted towards a warm white (`"shine"`, default 0.2; as a gain that eases off near white, so a lawn gets brighter without washing out and a pale wall or a bright roof does not burn), brighter towards the side the sun is on; shadows are laid over it, tinted blue-violet and lit a little by the sky, crisp where they leave their caster and softer towards the tip. Buildings throw shadows as long as they are tall (wall rows and roof rows); trees, posts, rocks and fences throw theirs from the foot, thin for thin things. `strength` default 0.42 (deeper under a low warm sun); `gild`: under a warm low sun (`golden`, `sunset`, `dusk`) what the sun touches is shifted towards gold (less green and blue, a little more red; half as much on walls and roofs), and what lies in shadow keeps its colour and depth (default about 0.45 for those ambients; 0 for none, up to 0.6); `variation` (default 0.13; none where `dapple` already breaks the light up) lets the sunlit ground differ a little from place to place, in broad soft sweeps a dozen tiles across, so a field is not one value from edge to edge (0 for none). The edge of a wood or a rock mass throws a shadow as long as a tree's. On a night ambient `sun` is the moon: its shadows are faint (0.14, never over 0.2) so they do not compete with lamps. **Match the art**: most tilesets paint a small shadow into fences, barrels and tree feet; look which way it falls and set `angle` to agree (the stock tilesets paint theirs to the right: `"angle": 55`; 125 is down and to the left). With `sun` the editor-style automatic wall shadows are left out (they always fall to the right); `"shadows": true` brings them back. `angle` is the way the light travels (90 straight down, 125 down and to the left), `length` in tiles (1 at noon, 2-3 late in the day), `strength` (default 0.32) | **Every outdoor map by day.** The direction of daylight is read from shadows, not from rays. One angle for the whole game world at a given hour |
| `shafts` | Short beams, each a wedge that ends in a patch of light on the ground: one beam and a thinner one beside it per spot. `at`: `[[x, y], ...]`, the spots where the light lands (keep them two tiles or more clear of the wall behind, or there is no room for the beam); with `dapple` and no `at` they fall through the gaps of the canopy by themselves (`count`). `angle`, `length` (default 4.5 tiles), `width` (0.7), `intensity` (0.16; 0.1-0.25), `color` | Only where something lets a little light through and stops the rest: under a gap in the trees, a hole in a cave or ruin roof, a high window in a dusty hall. **Not on a street, a square or a field**: there is nothing to cut the light into beams, and the build refuses shafts with neither `at` nor `dapple`. Two or three places per map; more reads as an effect, not as light |
| `haze` | A thin uneven veil of colour: `strength` 0.03-0.15, `color`, `scale` of the patches, `noise: false` for an even tint | Mist, dust, smoke, depth under water, the warm air of a tavern. Past 0.15 it washes the map out |
| `dapple` | Patches of shade and flecks of sun on the ground near trees: strongest beside them, gone about three tiles out, none in a clearing, on the crowns or on water. `strength` (0.25-0.35), `scale` (tiles, default 1.25), `sun` (the flecks), `color` (`moon` for a wood at night) | Under trees. Not on streets or indoors |
| `occlusion` | A soft shadow where walls meet the floor (default 0.22; 0 turns it off) | Leave it on: it is what seats walls on the ground |
| `vignette` | Darker screen edges in game (0.2-0.4) | Interiors, caves, horror. Not shown in the static render or whole-map pictures |
| `bounce` | How far each pool lifts its surroundings (default 0.3) | 0 for hard pools: a stage, a horror cellar |
| `grade` | The colour of the dark. On a dark map the ambient darkens the art almost neutrally and its hue is laid over as a thin veil (default 0.055), because a blue multiplied into grey stone turns it violet and kills the colours the art has. `false` multiplies the full ambient colour instead and adds no veil | It is what makes night blue and a cave teal instead of merely dimmed; 0.08-0.1 for a stylised look, 0.03 where the art's own colours should stay truest |
| `fade` | In the dark, colours fade: unlit ground loses part of its own colour and takes the night's, and the colour comes back wherever light falls. Grass at night is a dark blue-grey, and green again under the lantern. On by default only under an open night sky (`night`, `moonlight`, `forest_night`, `snow_night`, `neon_night`, `outpost_night`, `blue_hour`, `evening`: about 0.6); a cave, a tavern or a ship keeps the colours of its lamps and materials unless you set it; `false` or 0 turns it off, up to 0.85 | It is what makes a night read as night over green or sandy art, where a blue multiplied in only gives a darker green. Lower it (0.15) for a stylised, colourful night |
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
(about a quarter darker where the day does not reach; `"depth": false` for none); lamps that
are lit show at half strength beside a window and in full at the far end of the room,
so a hall with no window is carried by its hearth and its lamps: light them; the doorway has no contact shadow. Sun through a window lies on the furniture in its way and leaves the floor behind it in
shadow. Window patches read best on a calm floor: on
a busy pattern (a marble check) they break into blotches, so lay a plain floor or a
carpet where they fall. A dimmer side room takes `"ambient"` on its room (`candlelit`,
`interior`). The tone line for such a map may say "dark map" when a dim room pulls its
level down; judge it against the day row if the main room is the bright one.

**A lit hearth** is the fireplace tile (drawn unlit in the stock art) with a flame on the
same cell: `{ "name": "hearth", "x": 20, "y": 9, "sheet": "!Flame", "index": 3,
"direction": 8, "priority": "above", "through": true, "light": { "color": "fire",
"radius": 4, "flicker": true } }` in `decor` (the sheet's eight blocks are indexes 0-7; open the PNG in img/characters to pick the flame you want).

Under a sun, a darker variant of the ground laid in blocks (tall grass, damp earth) reads as a
shadow that nothing casts, and the build warns about it: keep such ground under the trees
that would shade it, or break it into small irregular patches.

After the build, look at the picture and check each bright spot against this: can you
point at what emits it? Does every window that has light on the floor exist on the
wall? Is there any beam that does not start at an opening? Remove what fails.

Additive glow sprites (below) are still right for a small halo around a bright object.
Do not use both for the same lamp.
