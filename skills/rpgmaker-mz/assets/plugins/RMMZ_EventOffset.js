//=============================================================================
// RMMZ_EventOffset.js
//=============================================================================

/*:
 * @target MZ
 * @plugindesc Draws map events a few pixels off their tile: <offset:dx,dy> in the event's note.
 * @author rpgmaker-mz-skill
 *
 * @help RMMZ_EventOffset.js
 *
 * Map events are normally drawn exactly on the tile grid. Put a tag in an
 * event's Note box to shift where it is drawn, in pixels:
 *
 *   <offset:12,-8>      12 pixels right, 8 pixels up
 *   <offset:0,10>       10 pixels down (for example a figure "sitting" on a chair)
 *
 * Only the picture moves. The event still stands on its tile for collision,
 * triggers and movement, so use it for decoration and for small adjustments,
 * not to move something to another tile.
 *
 * Characters are drawn back to front by their vertical screen position, so an
 * event shifted down is also drawn in front of characters on its own row.
 *
 * No parameters and no plugin commands. Safe to add to or remove from an
 * existing save: nothing is stored in save data.
 */

(() => {
    "use strict";

    // Parsed once per event data object; nothing is written to the save file.
    const cache = new WeakMap();

    function offsetOf(event) {
        const data = event.event();
        if (!data) {
            return null;
        }
        if (!cache.has(data)) {
            const match = /<offset:\s*(-?\d+)\s*,\s*(-?\d+)\s*>/i.exec(data.note || "");
            cache.set(data, match ? [Number(match[1]), Number(match[2])] : null);
        }
        return cache.get(data);
    }

    const _Game_Event_screenX = Game_Event.prototype.screenX;
    Game_Event.prototype.screenX = function() {
        const offset = offsetOf(this);
        const x = _Game_Event_screenX.apply(this, arguments);
        return offset ? x + offset[0] : x;
    };

    const _Game_Event_screenY = Game_Event.prototype.screenY;
    Game_Event.prototype.screenY = function() {
        const offset = offsetOf(this);
        const y = _Game_Event_screenY.apply(this, arguments);
        return offset ? y + offset[1] : y;
    };
})();
