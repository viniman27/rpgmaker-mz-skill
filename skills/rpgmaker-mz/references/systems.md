# Game systems

Patterns for mechanics that span many events: a clock, people who keep hours, actions
that take time, enemies on the map, limited stock, quest state. Each is built from
switches, variables and common events, so it shows in the editor, survives saving and
needs no plugin. Every snippet is the body of an `rmmz run` script
(`event-scripting.md`) and was played in the engine.

Before building one, look for what the project already has: `rmmz switch list`,
`rmmz variable list`, `rmmz ce list`, `rmmz plugin list`. A project with a time or
quest plugin should be extended through that plugin's commands, not given a second
system beside it.

## Contents

- [Rules that keep systems debuggable](#rules-that-keep-systems-debuggable)
- [Clock and time of day](#clock-and-time-of-day)
- [People who keep hours](#people-who-keep-hours)
- [Actions that take time](#actions-that-take-time)
- [Enemies you can see](#enemies-you-can-see)
- [Limited stock](#limited-stock)
- [Quest state](#quest-state)
- [Testing a system](#testing-a-system)
- [Balancing battles](#balancing-battles)

## Rules that keep systems debuggable

- **One writer.** Each variable of a system is changed in one common event; everything
  else calls that event. A clock whose hour is edited from twenty map events cannot be
  fixed later.
- **Name everything** with a prefix (`clock_hour`, `time_evening`, `q_bar_debt`), using
  `ops.allocate`, so `rmmz refs` and the editor's lists stay readable.
- **State in variables, facts in switches.** A stage or a count is a variable. A switch
  is for something pages test directly, because page conditions on variables can only
  ask "is it at least N".
- **Parallel events cost every frame.** One parallel common event that waits between
  ticks is fine; a parallel event per NPC is not. Give every loop a `wait`.
- **Arguments go in a variable.** A common event has no parameters: set a variable,
  then call it (`clock_add_minutes` below).

## Clock and time of day

Minutes, hours and days in variables; one common event advances them and one applies
the consequences (phase switches, screen tint). A parallel common event, gated by a
switch, ticks it.

```js
export default async ({ project, ops, setList, cond }) => {
  const v = n => ops.allocate(project, "variable", n);
  const s = n => ops.allocate(project, "switch", n);
  const MIN = v("clock_minute"), HOUR = v("clock_hour"), DAY = v("clock_day"),
        PHASE = v("clock_phase"), ADD = v("clock_add_minutes");
  const RUN = s("clock_running"), INDOORS = s("clock_indoors");
  const PH = ["morning", "afternoon", "evening", "night"].map(n => s("time_" + n));
  const START = [6, 12, 18, 21];                    // the hour each phase begins
  const TONES = [[0, 0, 0, 0], [17, 0, -17, 0], [34, -34, -68, 17], [-68, -68, 0, 68]];

  const apply = ops.dbAdd(project, "commonEvent", { fields: { name: "Clock: apply time of day" } });
  setList({ commonEventId: apply }, b => {
    b.variable(PHASE, "=", 3);                      // before the first start it is still night
    START.forEach((h, i) => b.if(cond.variable(HOUR, ">=", h), t => t.variable(PHASE, "=", i)));
    PH.forEach((sw, i) => b.if(cond.variable(PHASE, "==", i), t => t.switch(sw, true), e => e.switch(sw, false)));
    b.if(cond.switch(INDOORS), t => t.tint([0, 0, 0, 0], 30, false), e => {
      TONES.forEach((tone, i) => e.if(cond.variable(PHASE, "==", i), t => t.tint(tone, 60, false)));
    });
  });

  const add = ops.dbAdd(project, "commonEvent", { fields: { name: "Clock: advance by clock_add_minutes" } });
  setList({ commonEventId: add }, b => b
    .variable(MIN, "+=", { variable: ADD }).variable(ADD, "=", 0)
    .loop(l => l.if(cond.variable(MIN, "<", 60), t => t.breakLoop())
      .variable(MIN, "-=", 60).variable(HOUR, "+=", 1)
      .if(cond.variable(HOUR, ">=", 24), t => t.variable(HOUR, "-=", 24).variable(DAY, "+=", 1)))
    .commonEvent(apply));

  const tick = ops.dbAdd(project, "commonEvent", { fields: { name: "Clock: tick", trigger: 2, switchId: RUN } });
  setList({ commonEventId: tick }, b => b.wait(60).variable(ADD, "=", 1).commonEvent(add));
};
```

- `trigger: 2` is a parallel common event; it runs while `clock_running` is on. `wait(60)`
  makes one game minute per real second; change it to set the pace of a day.
- Start the clock from the opening: set the hour, turn `clock_running` on, call "apply".
  Turn it off during cutscenes, and it stops by itself during battles and menus.
- The tint is global and follows the player. Doors into interiors turn `clock_indoors` on
  and call "apply" before the transfer; doors out turn it off and call "apply". On a
  blueprint event that is two keys, by name, and they survive every rebuild and world
  build: `"switches": { "clock_indoors": true }, "commonEvent": "Clock: apply time of day"`. A
  blueprint map with its own `mood` should not also be tinted by the clock: pick one.
- With baked light (`map-recipes.md`), outdoor maps name a strength variable in their
  blueprint (`"light": { "variable": "clock_darkness", ... }`) and "apply" sets that
  variable per phase (0 by day, about 120 at dusk, 255 at night) instead of tinting the
  screen. Interiors then need no indoors switch at all.
- Show the time with `\V[n]` in a message, or a small plugin window; do not use a
  picture per minute.

## People who keep hours

A page condition on a variable can only test "at least N", which cannot express "between
18 and 21". Use the phase switches the clock maintains, one page per phase, with an
empty first page so the person is absent otherwise:

```js
addEvent(mapId, { name: "evening_regular", x: 8, y: 14, pages: [
  { },                                                              // not here
  { conditions: { switch1: EVENING }, image: { characterName: "People1", characterIndex: 3 },
    list: b => b.text("They close early today.") },
  { conditions: { switch1: NIGHT }, image: { characterName: "People1", characterIndex: 3, direction: "left" },
    list: b => b.text("It's late. I'm off.") },
]});
```

- A page cannot move an event to another tile. A person who is at the bar in the evening
  and at home at night is two events (on one map or two), each present in its own phase.
- Pages are re-evaluated when a switch changes, so a person can vanish while the player
  watches. Change phase where it will not show: on transfers, on sleeping, or accept it.
- A shop that is closed at night is the same pattern on its door event.

## Actions that take time

Set the argument, call the common event. Resting, travelling, crafting, a long
conversation:

```js
b.choices(["Rest for three hours", "Not now"], {
  0: c => c.fadeOut().variable(ADD, "=", 180).commonEvent(add).recoverAll("party").wait(30).fadeIn(),
  cancel: c => c,
})
```

A deadline is a comparison on `clock_day`/`clock_hour` inside the event that cares; a
countdown shown to the player is the engine's timer (`b.timerStart(seconds)`,
`cond.timer`).

## Enemies you can see

An event that walks toward the player and starts the fight on contact, instead of random
encounters:

```js
addEvent(mapId, { name: "thug", x: 8, y: 13, pages: [
  { trigger: "eventTouch", image: { characterName: "People1", characterIndex: 6 },
    moveType: "approach", moveSpeed: 3, moveFrequency: 4,
    list: b => b.battle(troopId, { canEscape: true, canLose: true,
      win:    w => w.selfSwitch("A", true),
      escape: e => e.moveRoute("this", [move.awayFromPlayer(), move.awayFromPlayer(), move.wait(60)], { wait: true }),
      lose:   l => l.fadeOut().recoverAll("party").transfer(safeMap, x, y, { direction: "up", fade: "none" }).fadeIn() }) },
  { conditions: { selfSwitch: "A" } },                              // beaten: gone
]});
```

- Put it on a walkable tile (`rmmz map check <id>` prints the grid). An event standing in
  a wall never moves and never fights, and nothing reports it.
- `moveSpeed` 3 is slower than the player's 4, so the player can avoid it; 4 or more
  makes the fight unavoidable.
- A self switch keeps it beaten forever. For enemies that return, turn the self switches
  off again when the day changes (`b.selfSwitchOf(mapId, eventId, "A", false)` from the
  clock), or use a switch per area.
- With a pixel-movement plugin, touch is decided by colliders: test the contact in the
  running game rather than trusting the tile grid.

## Limited stock

The Shop command sells unlimited quantities. A counted stock is a variable and a choice:

```js
list: b => b
  .if(cond.variable(STOCK, "<=", 0), t => t.text("Sold out. Come back tomorrow.").exit())
  .text("I have \\V[" + STOCK + "] left. 50 each.")
  .choices(["Buy one", "No"], {
    0: c => c.if(cond.gold(">=", 50),
      y => y.gold(-50).item(itemId, 1).variable(STOCK, "-=", 1).se("Shop1"),
      n => n.text("No money, no deal.")),
    cancel: c => c,
  })
```

Restock from the clock (when `clock_day` changes) rather than from the seller's own
event, so it happens even if the player never comes back.

## Quest state

One variable per quest, with gaps between stages (0 not started, 10 accepted, 20
objective done, 30 rewarded) so a stage can be inserted later. Everything that reacts
reads that variable: the giver's pages (`conditions: { variable: [Q, 10] }`, most advanced
last), the objective's event, the journal. Advance it in one place per stage.

- Rewards are given in the same command list that sets the "rewarded" stage, immediately
  before it, so a reward cannot be collected twice.
- An objective that can be met before the quest is accepted needs its own switch; the
  giver's dialogue then checks both.
- `rmmz refs variable <id>` lists every reader and writer of a quest; `rmmz trace`
  runs an event with a given state and shows the path taken, without the game.

## Testing a system

Systems fail at their edges (midnight, the last item in stock, a fight lost), and those
are tedious to reach by playing. A playtest script (`playtest.md`) sets the state and
asserts the result:

```json
[
  { "transfer": [26, 6, 15] },
  { "set": { "variable": { "151": 17, "150": 58 }, "switch": { "150": true } } },
  { "wait": 200 },
  { "expect": { "variable": { "151": 18 }, "switch": { "154": true, "152": false } } },
  { "interact": "evening_regular" },
  { "expect": { "text": "close early" } },
  { "set": { "variable": { "151": 23, "150": 30, "154": 45 } } },
  { "commonEvent": 8 },
  { "expect": { "variable": { "151": 0, "150": 15, "152": 1 } } },
  { "saveLoad": 1 },
  { "expect": { "variable": { "151": 0 } } }
]
```

Stop the clock while a script walks about (`"switch": { "<clock_running>": false }`) and
advance it yourself with the common event: a tick in the middle of a walk can flip a
phase and change the page of the event the script was heading for, and the failure
then looks like an unreachable event.

Test at least: a boundary (23:30 plus 45 minutes), the state after save and load, each
branch of every choice, and the losing branch of every battle the system starts.

## Balancing battles

Two views, cheapest first.

```
rmmz balance [--level N] [--party 1,2,3] [--troop 4,5] [--detail]
```

evaluates the project's own damage formulas for the party against every troop:
damage per round each way, rounds to win and to lose, share of the party's HP a win
costs, rewards, and how many such fights make a level. It ignores states, buffs,
elements, misses, criticals, healing and enemy AI conditions, so read it for what is
plainly off: "never" (the party cannot hurt it), one-round fights, a boss that takes
forty rounds, a troop that out-damages the party, a level every half fight. Run it at
the level the player is expected to have there (`--level`).

```
rmmz playtest --battle <troopId> --runs 10 [--level N]
```

then fights that troop in the real engine on auto-battle (allow about a minute per run:
the battle plays at game speed and prints nothing until the end), with the party healed and
reset to the same level before each run, and reports win rate, turns and HP left. That
includes everything the arithmetic leaves out, but auto-battle plays without tactics: a
human does better, so a 100% win rate with half the HP gone is a fair fight and a 60%
win rate is a wall.

Change numbers through the database tools (`rmmz db set enemy 5 "params[0]=900"`,
`database.md`), then run both again. Adjust one thing at a time: enemy HP changes the
length of a fight, enemy attack its danger, and rewards the pace of levelling.
