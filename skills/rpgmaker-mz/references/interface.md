# Interface: HUD, menus, title, message window

How to change what the player sees around the game: the look of windows, a HUD on the
map, the main menu, the title screen, the message window, and screens of your own.
Every pattern here was run in the engine. Read `plugin-development.md` first for the
plugin file itself (header, parameters, aliasing, save data).

## Contents

- [Workflow](#workflow)
- [Without code](#without-code)
- [The look of every window](#the-look-of-every-window)
- [A HUD on the map](#a-hud-on-the-map)
- [Main menu](#main-menu)
- [A screen of your own](#a-screen-of-your-own)
- [Message window and choices](#message-window-and-choices)
- [Title screen](#title-screen)
- [Battle screen](#battle-screen)
- [Judging the result](#judging-the-result)

## Workflow

```
rmmz playtest --ui shots/                 pictures of every standard screen, before
rmmz plugin new MyInterface --enable      (adds code to the game: ask first)
... write the changes ...
rmmz plugin lint MyInterface && rmmz plugin check MyInterface
rmmz playtest --ui shots/ --scenes Scene_Notes     the same pictures, after
```

`--ui` saves `01-map`, `02-message`, `03-choices`, `04-menu`, `05-items`, `06-skills`,
`07-equip`, `08-status`, `09-options`, `10-save`, `11-shop`, `12-battle` (`--troop id`),
`13-gameover`, `14-title`, plus one per class named in `--scenes` (a plugin's own
scenes). Look at all of them, not only the screen you changed: a change to
`Window_Base` or to a colour shows up everywhere. Add `--map id` to choose the map
behind them.

In a scripted run (`playtest.md`) the same is available step by step:

```json
[
  { "scene": "menu" }, { "screenshot": "menu.png" }, { "press": "down" }, { "press": "ok" },
  { "expect": { "scene": "Scene_Skill" } }, { "scene": "map" },
  { "show": { "text": "A long line to measure.", "name": "Mira", "choices": ["Yes", "No"] } },
  { "screenshot": "choice.png" }, { "press": "ok" }
]
```

`scene` takes `map` (close everything), `menu`, `item`, `skill`, `equip`, `status`,
`options`, `save`, `load`, `shop`, `name`, `battle` (`"troop": id`), `gameover`, `title`
or any `Scene_*` class name. `show` puts a message on screen and leaves it there.

One plugin for the whole interface is easier to keep coherent than five. Put it late in
the plugin list. **Check who else touches the same thing first** (`rmmz plugin conflicts` lists every
method that more than one plugin replaces): a message plugin or a menu plugin already
installed owns its windows and will override or be broken by a second opinion. Use its
parameters instead.

## Without code

Settings that need no plugin, in `data/System.json` (`rmmz db get system advanced`):

| Setting | Where |
|---|---|
| Screen and UI area size | `advanced.screenWidth/Height`, `advanced.uiAreaWidth/Height` |
| Fonts and base size | `advanced.mainFontFilename`, `numberFontFilename` (files in `fonts/`), `advanced.fontSize` |
| Window background opacity | `advanced.windowOpacity` (0-255) |
| Window colour | `windowTone` `[r, g, b, 0]`, each -255..255 |
| Frame, cursor, text colours, arrows | the image `img/system/Window.png` (the 32 text colours are the squares at its bottom right) |
| Icons, gauges' font, buttons | `img/system/IconSet.png`, `ButtonSet.png` |
| Title picture, whether the title text is drawn | `title1Name`, `title2Name`, `optDrawTitle` |
| Menu commands shown | `menuCommands` (item, skill, equip, status, formation, save), `itemCategories` |
| Every label | `terms` |

A HUD can also be built from events alone: a parallel common event with `Show Picture`
for a frame and `\V[n]` in a picture-text plugin, or the official `ButtonPicture` plugin
to make a picture clickable. Good for a single icon or a clock; for anything that reads
live values, the window below is less work and cheaper to run.

## The look of every window

```js
// background opacity (the frame stays opaque)
Window_Base.prototype.updateBackOpacity = function() {
    this.backOpacity = 235;
};

// colour of the window background, on top of System's window tone
const _updateTone = Window_Base.prototype.updateTone;
Window_Base.prototype.updateTone = function() {
    _updateTone.call(this);
    this.setTone(-40, -20, 30);
};

// named colours used across every screen
ColorManager.systemColor = function() { return "#7fd6c2"; };      // labels (Lv, HP...)
ColorManager.hpGaugeColor1 = function() { return "#c0392b"; };    // gauges: left, right
ColorManager.hpGaugeColor2 = function() { return "#ff7a59"; };
```

Others in `ColorManager`: `normalColor`, `crisisColor`, `deathColor`, `gaugeBackColor`,
`mpGaugeColor1/2`, `tpGaugeColor1/2`, `ctGaugeColor1/2`, `powerUpColor`,
`powerDownColor`, `itemBackColor1/2` (the dark boxes behind list entries),
`outlineColor`. Metrics in `Window_Base.prototype`: `lineHeight` (36), `itemPadding`
(8), `updatePadding` (`this.padding = 12`), `resetFontSettings` (face, size, colour for
every draw). `Window_Selectable.prototype`: `itemHeight`, `colSpacing`, `rowSpacing`.
One window with a different skin: set `this.windowskin = ImageManager.loadSystem("Window2")`
in its `initialize`; without a frame or background at all: `this.opacity = 0` (contents
stay visible), or `this.frameVisible = false`.

Changing `lineHeight` or the font size moves every layout that was computed from them;
that is the change to check on all fourteen pictures.

## A HUD on the map

```js
class Window_Hud extends Window_Base {
    initialize(rect) {
        super.initialize(rect);
        this.opacity = 0;               // no frame, no background
        this._shown = null;
        this.refresh();
    }
    values() {
        const a = $gameParty.leader();
        return a ? [a.name(), a.hp, a.mhp, $gameParty.gold(), $gameVariables.value(7)] : [];
    }
    update() {
        super.update();
        const busy = $gameMessage.isBusy() || $gameMap.isEventRunning();
        this.contentsOpacity += busy ? -24 : 24;         // fade out while an event runs
        const now = JSON.stringify(this.values());
        if (now !== this._shown) this.refresh();         // redraw only on change
    }
    refresh() {
        const v = this.values();
        this._shown = JSON.stringify(v);
        this.contents.clear();
        if (!v.length) return;
        const w = this.innerWidth;
        this.contents.fillRect(0, 0, w, this.innerHeight, "rgba(0,0,0,0.45)");
        this.contents.fontSize = 18;
        this.changeTextColor(ColorManager.systemColor());
        this.drawText(v[0], 8, 0, w - 16);
        this.resetTextColor();
        this.drawText(v[3] + " " + TextManager.currencyUnit, 8, 0, w - 16, "right");
        const gy = this.lineHeight() - 4, gw = w - 16;
        this.contents.fillRect(8, gy, gw, 8, ColorManager.gaugeBackColor());
        this.contents.gradientFillRect(8, gy, Math.floor(gw * v[1] / Math.max(1, v[2])), 8,
            ColorManager.hpGaugeColor1(), ColorManager.hpGaugeColor2());
        this.drawText("Insight " + v[4], 8, gy + 8, gw);
        this.resetFontSettings();
    }
}
const _createAllWindows = Scene_Map.prototype.createAllWindows;
Scene_Map.prototype.createAllWindows = function() {
    _createAllWindows.call(this);
    this._hudWindow = new Window_Hud(new Rectangle(4, 4, 260, 110));
    this.addWindow(this._hudWindow);
};
```

- **Redraw on change, never every frame**: drawing text is the expensive part. Compare
  the values, as above.
- **Get out of the way**: fade while a message or an event runs; add a switch
  (`$gameSwitches.value(n)`) to hide it in cutscenes and on maps where it does not belong.
- The window is recreated whenever the map scene is (after a menu, a battle, a transfer),
  so keep nothing in it; it reads game state.
- Corners are taken: the touch menu button sits top right, the map name appears top
  left for a few seconds. Place the HUD and look at `01-map.png`.
- Size the rectangle from the content: `innerWidth = width - 2 * padding`, one row is
  `lineHeight()`.
- Icons: `this.drawIcon(iconIndex, x, y)`; faces: `this.drawFace(name, index, x, y, w, h)`;
  text with `\C[n]`, `\I[n]`, `\V[n]`: `this.drawTextEx(text, x, y, width)`.
- **Nothing wraps text.** `drawText` squeezes a line that is too wide and `drawTextEx`
  lets it run past the edge (its width argument is ignored for layout). Break long text
  yourself: write it with line breaks, or split it on words while
  `this.textWidth(line + " " + word) <= this.innerWidth`.

## Main menu

```js
// remove a command (also possible in System.json: menuCommands)
Window_MenuCommand.prototype.addFormationCommand = function() {};

// add one
const _addOriginal = Window_MenuCommand.prototype.addOriginalCommands;
Window_MenuCommand.prototype.addOriginalCommands = function() {
    _addOriginal.call(this);
    this.addCommand("Notes", "notes", true);          // label, symbol, enabled
};
const _createCommandWindow = Scene_Menu.prototype.createCommandWindow;
Scene_Menu.prototype.createCommandWindow = function() {
    _createCommandWindow.call(this);
    this._commandWindow.setHandler("notes", () => SceneManager.push(Scene_Notes));
};

// layout: commands in a band across the top, party below at full width
Window_MenuCommand.prototype.maxCols = function() { return 4; };
Window_MenuCommand.prototype.numVisibleRows = function() { return 2; };
Scene_Menu.prototype.commandWindowRect = function() {
    return new Rectangle(0, this.mainAreaTop(), Graphics.boxWidth, this.calcWindowHeight(2, true));
};
Scene_Menu.prototype.statusWindowRect = function() {
    const top = this.mainAreaTop() + this.calcWindowHeight(2, true);
    const gold = this.calcWindowHeight(1, true);
    return new Rectangle(0, top, Graphics.boxWidth, this.mainAreaBottom() - top - gold);
};
Scene_Menu.prototype.goldWindowRect = function() {
    const h = this.calcWindowHeight(1, true);
    return new Rectangle(Graphics.boxWidth - 240, this.mainAreaBottom() - h, 240, h);
};
Window_MenuStatus.prototype.numVisibleRows = function() { return 3; };
```

Every scene computes its windows in `...WindowRect` methods: overriding those is how a
layout changes, in any scene (`Scene_Item.prototype.categoryWindowRect`,
`Scene_Shop.prototype.buyWindowRect`...; search `js/rmmz_scenes.js` for `WindowRect = `
to list them). What is drawn for each party member is `Window_MenuStatus.prototype.drawItem`
(`drawItemImage` + `drawItemStatus`), built from `Window_StatusBase` pieces:
`drawActorFace`, `drawActorName`, `drawActorClass`, `drawActorLevel`, `drawActorIcons`,
`placeBasicGauges`. A game with one protagonist reads better with one large row
(`numVisibleRows` 1) than with the four-slot party list.

Disable instead of removing when the command will come back:
`this.addCommand("Notes", "notes", $gameSwitches.value(12))`.

## A screen of your own

List on the left, detail on the right, help line: the shape of most menus.

```js
class Window_NoteList extends Window_Selectable {
    initialize(rect) { super.initialize(rect); this.refresh(); }
    maxItems() { return NOTES.length; }
    drawItem(index) {
        const r = this.itemLineRect(index);
        this.drawText(NOTES[index].name, r.x, r.y, r.width);
    }
    setDetailWindow(w) { this._detail = w; this.callUpdateHelp(); }
    updateHelp() {                                   // runs whenever the cursor moves
        super.updateHelp();
        const n = NOTES[this.index()];
        if (this._helpWindow) this._helpWindow.setText(n ? n.name : "");
        if (this._detail) {
            this._detail.contents.clear();
            if (n) this._detail.drawTextEx(n.text, 0, 0, this._detail.innerWidth);
        }
    }
}
class Scene_Notes extends Scene_MenuBase {
    create() {
        super.create();
        this.createHelpWindow();
        const top = this.mainAreaTop(), h = this.mainAreaHeight(), lw = Math.floor(Graphics.boxWidth / 3);
        this._list = new Window_NoteList(new Rectangle(0, top, lw, h));
        this._detail = new Window_Base(new Rectangle(lw, top, Graphics.boxWidth - lw, h));
        this._list.setHandler("cancel", this.popScene.bind(this));
        this._list.setHelpWindow(this._helpWindow);
        this.addWindow(this._list);
        this.addWindow(this._detail);
        this._list.setDetailWindow(this._detail);
        this._list.select(0);
        this._list.activate();
    }
}
window.Scene_Notes = Scene_Notes;        // events, other plugins and rmmz can reach it
```

Open it from an event with a script call `SceneManager.push(Scene_Notes)`, or better a
plugin command. `Scene_MenuBase` gives the blurred map behind, the cancel button and the
`mainAreaTop/Height`, `helpAreaTop/Height` bands. Exactly one window is active at a time
(`activate()` / `deactivate()`): two active windows both move on one key press. An
`"ok"` handler that opens a second window must deactivate the list and reactivate it on
that window's `"cancel"`. What the list shows should come from game state (a variable, an
array kept in `$gameSystem`, items of a category), not from a constant as in this sketch.

## Message window and choices

```js
Scene_Message.prototype.messageWindowRect = function() {
    const ww = Math.min(Graphics.boxWidth, 720);
    const wh = this.calcWindowHeight(3, false) + 8;           // three rows instead of four
    return new Rectangle((Graphics.boxWidth - ww) / 2, 0, ww, wh);
};
Window_ChoiceList.prototype.maxLines = function() { return 4; };   // then it scrolls
```

`Scene_Message` is the parent of the map and the battle scene, so this changes both.
The vertical position still follows each Show Text command (top, middle, bottom).
Name box: `Window_NameBox.prototype.updatePlacement`; choices:
`Window_ChoiceList.prototype.windowX/windowY`; the speed and the pause sign:
`Window_Message.prototype.updateShowFast`, `Window.prototype._refreshPauseSign`.

After changing rows or width, **every line of text in the game was written for the old
box**: run `rmmz text check` (it measures with the game's own font and window) and read
`02-message.png`, which shows a four-line sample, an icon, a colour change and accented
letters. Message plugins (name styles, busts, pop-ups) replace these same methods: when
one is installed, the override above may simply not apply, and the plugin's own
parameters are the place to change the box.

## Title screen

```js
// commands
const _makeCommandList = Window_TitleCommand.prototype.makeCommandList;
Window_TitleCommand.prototype.makeCommandList = function() {
    _makeCommandList.call(this);
    this._list = this._list.filter(c => c.symbol !== "options");     // remove one
    this.addCommand("Credits", "credits");                            // add one
};
const _createCommandWindow = Scene_Title.prototype.createCommandWindow;
Scene_Title.prototype.createCommandWindow = function() {
    _createCommandWindow.call(this);
    this._commandWindow.setHandler("credits", () => {
        this._commandWindow.close();
        SceneManager.push(Scene_Notes);
    });
};
// where the commands sit
Scene_Title.prototype.commandWindowRect = function() {
    const ww = 280, wh = this.calcWindowHeight(3, true);              // rows = commands
    return new Rectangle(48, Graphics.boxHeight - wh - 48, ww, wh);
};
// how the name is drawn (only when System's optDrawTitle is on)
Scene_Title.prototype.drawGameTitle = function() {
    const b = this._gameTitleSprite.bitmap;
    b.fontFace = $gameSystem.mainFontFace();
    b.fontSize = 56;
    b.outlineColor = "black";
    b.outlineWidth = 6;
    b.drawText($dataSystem.gameTitle, 48, 64, Graphics.width - 96, 64, "left");
};
```

The background is two pictures (`img/titles1`, `img/titles2`) chosen in System; a logo
drawn into the picture with `optDrawTitle` off is the usual way to get a designed title.
Keep the row count in `commandWindowRect` equal to the number of commands, or the last
one hides behind a scroll arrow. Anything animated goes in `Scene_Title.prototype.update`
(alias it) as sprites added in `createForeground`.

## Battle screen

The same rules apply: `Scene_Battle.prototype.statusWindowRect`,
`partyCommandWindowRect`, `actorCommandWindowRect`, `enemyWindowRect`, `logWindowRect`
place the windows; `Window_BattleStatus.prototype.drawItem` (`drawItemImage`,
`drawItemStatus`) and `maxCols` (4) say what is in each slot;
`Sprite_Gauge.prototype` (`gaugeHeight`, `labelFontSize`, `valueFontSize`,
`gaugeBackColor`) styles every gauge in the game; `Window_BattleLog.prototype.maxLines`
and `messageSpeed` the text at the top. Fewer than four party members: lower `maxCols`
so the slots are not left empty. Check with `{ "scene": "battle", "troop": id }` or
`12-battle.png`, and play a whole fight (`{ "battle": id }`) to see that nothing throws
when the windows open in turn.

## Judging the result

Open every picture and look for:

- Text cut off, overflowing its box or shrunk to fit (the engine squeezes text that is
  too wide: it looks narrower than its neighbours).
- Windows overlapping, or gaps where a window used to be.
- A scroll arrow on a list that should fit.
- One screen still in the default look when the rest changed (shop, save, options and
  the name-input screen are the usual leftovers).
- Contrast: the label colour against the window background, the selected entry against
  the others.
- The touch buttons (top right) covering something, when touch UI is on.
- The same check at the game's real resolution: layouts written for 816x624 with fixed
  numbers break at 1280x720. Compute from `Graphics.boxWidth/boxHeight`.
