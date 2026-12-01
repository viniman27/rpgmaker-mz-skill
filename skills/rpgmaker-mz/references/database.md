# Database reference

Constants below were read from `Game_BattlerBase`, `Game_Action` and `Game_Interpreter`
in corescript 1.10.0. For the exact keys of a row, look at a real one:
`rmmz db get <kind> <id>`.

## Contents

- [Working with rows](#working-with-rows)
- [Parameters](#parameters)
- [Traits](#traits)
- [Effects](#effects)
- [Skills and items](#skills-and-items)
- [Damage formulas](#damage-formulas)
- [Weapons, armors, equipment slots](#weapons-armors-equipment-slots)
- [Actors and classes](#actors-and-classes)
- [Enemies and troops](#enemies-and-troops)
- [States](#states)
- [Balance sanity checks](#balance-sanity-checks)

## Working with rows

```
rmmz db list item --grep potion
rmmz db get skill 12                 rmmz db get skill 12 damage.formula
rmmz db set item 4 price=300 "description=Restores 500 HP."
rmmz db set skill 12 damage.formula="a.mat * 3 - b.mdf" mpCost=18
rmmz db set enemy 3 "params[0]=900" "dropItems[0]={\"kind\":1,\"dataId\":4,\"denominator\":4}"
rmmz db add item name=Hi-Potion price=300          (blank template)
rmmz db add enemy --from 3 name="Elder Slime"      (clone)
rmmz db get system currencyUnit                    System.json: title, terms, type names, options
rmmz db set system gameTitle="New Title"
rmmz tileset icons --out icons.png                 pick an iconIndex by looking
```

Values are parsed as JSON when they parse (`300`, `true`, `[1,2]`, `{"a":1}`), otherwise
taken as text. `set` refuses a field that does not exist on the row and a value whose
type differs from the current one (override with `--create`). Rows are never deleted;
blank the name to retire one.

Types named in rows (`stypeId`, `wtypeId`, `atypeId`, `etypeId`, `elementId`) index the
name arrays in `System.json` (`skillTypes`, `weaponTypes`, `armorTypes`, `equipTypes`,
`elements`), which also start with an empty element 0.

## Parameters

| Index | Param (`params[i]`) | xparam (rates, additive) | sparam (rates, multiplicative) |
|---|---|---|---|
| 0 | MHP max HP | HIT hit rate | TGR target rate |
| 1 | MMP max MP | EVA evasion | GRD guard effect |
| 2 | ATK attack | CRI critical rate | REC recovery effect |
| 3 | DEF defense | CEV critical evasion | PHA pharmacology |
| 4 | MAT magic attack | MEV magic evasion | MCR MP cost rate |
| 5 | MDF magic defense | MRF magic reflection | TCR TP charge rate |
| 6 | AGI agility | CNT counter attack | PDR physical damage rate |
| 7 | LUK luck | HRG HP regeneration | MDR magical damage rate |
| 8 |  | MRG MP regeneration | FDR floor damage rate |
| 9 |  | TRG TP regeneration | EXR experience rate |

In formulas and scripts: `a.mhp a.mmp a.atk a.def a.mat a.mdf a.agi a.luk`,
`a.hit a.eva a.cri a.cev a.mev a.mrf a.cnt a.hrg a.mrg a.trg`,
`a.tgr a.grd a.rec a.pha a.mcr a.tcr a.pdr a.mdr a.fdr a.exr`, plus `a.hp a.mp a.tp a.level`.

## Traits

A trait is `{"code": C, "dataId": D, "value": V}` in the `traits` array of an actor,
class, weapon, armor, enemy or state. Rates are fractions (1 = 100%).

| Code | Trait | dataId | value |
|---|---|---|---|
| 11 | Element rate | element id | multiplier (0.5 = half damage) |
| 12 | Debuff rate | param index 0-7 | multiplier |
| 13 | State rate | state id | multiplier |
| 14 | State resist | state id | (unused) |
| 21 | Parameter | param index | multiplier |
| 22 | Ex-parameter | xparam index | amount added (0.05 = +5%) |
| 23 | Sp-parameter | sparam index | multiplier |
| 31 | Attack element | element id | |
| 32 | Attack state | state id | chance |
| 33 | Attack speed | | amount |
| 34 | Attack times + | | extra hits |
| 35 | Attack skill | skill id | |
| 41 | Add skill type | skill type id | |
| 42 | Seal skill type | skill type id | |
| 43 | Add skill | skill id | |
| 44 | Seal skill | skill id | |
| 51 | Equip weapon type | weapon type id | |
| 52 | Equip armor type | armor type id | |
| 53 | Lock equip slot | equip type id | |
| 54 | Seal equip slot | equip type id | |
| 55 | Slot type | 1 = dual wield | |
| 61 | Action times + | | chance of an extra action |
| 62 | Special flag | 0 auto battle, 1 guard, 2 substitute, 3 preserve TP | |
| 63 | Collapse effect | 0 normal, 1 boss, 2 instant, 3 no disappear | |
| 64 | Party ability | 0 encounter half, 1 encounter none, 2 cancel surprise, 3 raise preemptive, 4 gold double, 5 drop item double | |

A new actor with no HIT trait misses constantly: the editor's blank class carries
`{code:22, dataId:0, value:0.95}` (95% hit) and enemies get the same by default.

## Effects

An effect is `{"code": C, "dataId": D, "value1": A, "value2": B}` in the `effects` array
of a skill or item.

| Code | Effect | dataId | value1 | value2 |
|---|---|---|---|---|
| 11 | Recover HP | | rate of max HP (0.3 = 30%) | flat amount |
| 12 | Recover MP | | rate of max MP | flat amount |
| 13 | Gain TP | | amount | |
| 21 | Add state | state id (0 = normal attack states) | chance (1 = 100%) | |
| 22 | Remove state | state id | chance | |
| 31 | Add buff | param index | turns | |
| 32 | Add debuff | param index | turns | |
| 33 | Remove buff | param index | | |
| 34 | Remove debuff | param index | | |
| 41 | Special effect | 0 = escape | | |
| 42 | Grow | param index | amount | |
| 43 | Learn skill | skill id | | |
| 44 | Common event | common event id | | |

## Skills and items

| Field | Values |
|---|---|
| `scope` | 0 none, 1 one enemy, 2 all enemies, 3-6 one to four random enemies, 7 one ally, 8 all allies, 9 one dead ally, 10 all dead allies, 11 the user, 12 one ally (alive or dead), 13 all allies (alive or dead), 14 everyone |
| `occasion` | 0 always, 1 battle only, 2 menu only, 3 never |
| `hitType` | 0 certain hit, 1 physical, 2 magical |
| `damage.type` | 0 none, 1 HP damage, 2 MP damage, 3 HP recover, 4 MP recover, 5 HP drain, 6 MP drain |
| `damage.elementId` | -1 normal attack element, 0 none, n element |
| `damage.variance` | percent, 0-100 |
| `damage.critical` | whether it can crit |
| `speed`, `successRate`, `repeats`, `tpGain` | numbers; `successRate` is a percent |
| `animationId` | 0 none, -1 normal attack (skills), n animation |

Skill only: `stypeId` (0 = none: not listed under any skill type command), `mpCost`,
`tpCost`, `message1`/`message2` (battle log, prefixed by the user's name), `messageType`,
`requiredWtypeId1/2`. Skills 1 and 2 are reserved by the engine as Attack and Guard.
Item only: `itypeId` (1 regular, 2 key item, 3 hidden A, 4 hidden B), `price`,
`consumable`.

## Damage formulas

`damage.formula` is JavaScript evaluated with `a` = user, `b` = target, `v` =
`$gameVariables._data` (so `v[12]` is variable 12), `item` = the skill or item.
The result is rounded, floored at 0 unless it is a recovery type, then multiplied by
element rate, PDR/MDR, guard, variance and critical (x3).

```
a.atk * 4 - b.def * 2                  the default attack
a.mat * 3 - b.mdf                      magic
200 + a.mat * 2                        flat plus scaling
b.mhp * 0.25                           percentage of max HP
a.atk * (b.isStateAffected(5) ? 6 : 4) conditional
Math.max(a.atk - b.def, 1) * 3         never zero
```

A formula that throws evaluates to 0 damage and logs to the console; a misspelled
property (`a.att`) yields `NaN`, which also becomes 0. Test new formulas in a playtest:
`rmmz playtest --new-game --eval '(() => { const a = $gameParty.leader(), b = new Game_Enemy(1, 0, 0); return eval("a.atk * 4 - b.def * 2"); })()'`.

## Weapons, armors, equipment slots

`etypeId` is the slot (equipment type) the piece goes in: 1 is always the weapon slot;
2+ are the armor slots named in `System.equipTypes` (by default 2 shield, 3 head, 4 body,
5 accessory). `params` is the eight flat bonuses in the order of the parameter table.
Weapons have `wtypeId` and `animationId` (the attack animation); armors have `atypeId`.
An actor can only equip types granted by traits 51/52 on the actor or class.

An actor's `equips` array holds one id per slot in `equipTypes` order: slot 0 is a
weapon id, the others are armor ids (slot 1 is also a weapon when the actor or class has
the dual-wield trait).

## Actors and classes

Actor: `name`, `nickname`, `profile`, `classId`, `initialLevel`, `maxLevel`,
`characterName`/`characterIndex` (map sprite), `faceName`/`faceIndex`, `battlerName`
(side-view battler), `equips`, `traits`.
Class: `params` is 8 arrays of 100 numbers (index = level, 1-99) giving the base stats;
`expParams` `[base, extra, accelerationA, accelerationB]` defines the EXP curve;
`learnings` `[{level, skillId, note}]`; `traits`. There is no blank template: clone a
class with `rmmz db add class --from <id>` and adjust.

## Enemies and troops

Enemy: `params` (8 stats), `exp`, `gold`, `battlerName`, `battlerHue`, `traits`,
`dropItems` `[{kind, dataId, denominator}]` (kind 0 none, 1 item, 2 weapon, 3 armor;
chance = 1/denominator), and `actions`:

```json
{ "skillId": 1, "rating": 5, "conditionType": 0, "conditionParam1": 0, "conditionParam2": 0 }
```
`conditionType`: 0 always, 1 turn (param1 + param2*X), 2 HP between param1 and param2
(fractions 0-1), 3 MP likewise, 4 state param1, 5 party level >= param1, 6 switch param1.
Among usable actions the enemy picks by rating; anything rated 3 or more below the best
is never chosen.

Troop: `members` `[{enemyId, x, y, hidden}]` (x, y are screen pixels of the battler's
feet) and battle event `pages` (see `project-anatomy.md`). A map's `encounterList` and
event command 301 refer to troops, not enemies.

## States

`restriction`: 0 none, 1 attack an enemy, 2 attack anyone, 3 attack an ally, 4 cannot
move. `priority` orders icons and decides which restriction wins. `autoRemovalTiming`:
0 none, 1 action end, 2 turn end, with `minTurns`/`maxTurns`. `removeAtBattleEnd`,
`removeByRestriction`, `removeByDamage` + `chanceByDamage`, `removeByWalking` +
`stepsToRemove`. `motion` (side view): 0 normal, 1 abnormal, 2 sleep, 3 dead. `overlay`
0-10. `message1`-`message4`: actor afflicted, enemy afflicted, state persists, state
removed. State 1 is the engine's death state (`deathStateId`); do not repurpose it.

## Balance sanity checks

No validator can say a game is fun, but these catch accidents:

- An enemy the starting party cannot damage: compare party ATK/MAT at the level it
  appears with the enemy's DEF/MDF through the actual formulas (often `4*atk - 2*def`:
  zero damage when DEF >= 2*ATK).
- Kill time: enemy MHP / average party damage per turn. Regular encounters usually sit
  around 2-4 turns; bosses 8-15.
- Enemy damage per turn versus party MHP and healing per turn.
- Rewards: EXP and gold curves against the class EXP curve and shop prices at that point.
- Every skill an enemy action lists must exist and suit an enemy (scope 1-6 or 11).
- Prices: sell price is half of `price`; an item sold for more than it can be bought for
  somewhere else is an infinite-gold loop.
