//=============================================================================
// RMMZ_LightLayer.js
//=============================================================================

/*:
 * @target MZ
 * @plugindesc Shows a baked light-and-shadow picture over a map: <lightmap:name> in the map's note.
 * @author rpgmaker-mz-skill
 *
 * @help RMMZ_LightLayer.js
 *
 * Multiplies a picture over the whole map, above tiles and characters and
 * below weather, pictures and windows. White leaves the map as it is, darker
 * and coloured areas darken and tint it, so the picture holds both the
 * darkness of the place and the pools of light in it.
 *
 * In the map's Note box:
 *
 *   <lightmap:light_map012>     a file in img/parallaxes (no extension)
 *   <lightmap-var:25>           optional: game variable 25 sets how strongly
 *                               the picture is applied, 0 (off) to 255 (full).
 *                               Changes are eased over about a second, so a
 *                               clock can fade night in and out.
 *
 * The picture may be smaller than the map: it is stretched to cover it. It
 * scrolls with the map. Maps without the tag are not affected.
 *
 * No parameters and no plugin commands. Nothing is stored in save data.
 */

(() => {
    "use strict";

    const meta = () => ($dataMap && $dataMap.meta) || {};

    const _createLowerLayer = Spriteset_Map.prototype.createLowerLayer;
    Spriteset_Map.prototype.createLowerLayer = function() {
        _createLowerLayer.call(this);
        const name = String(meta().lightmap || "").trim();
        if (!name) {
            return;
        }
        const sprite = new Sprite(ImageManager.loadParallax(name));
        sprite.blendMode = PIXI.BLEND_MODES.MULTIPLY;
        sprite._rmmzVar = Number(meta()["lightmap-var"]) || 0;
        sprite._rmmzLevel = sprite._rmmzVar ? $gameVariables.value(sprite._rmmzVar).clamp(0, 255) : 255;
        sprite.opacity = sprite._rmmzLevel;
        this._rmmzLight = sprite;
        this._baseSprite.addChild(sprite);
    };

    const _update = Spriteset_Map.prototype.update;
    Spriteset_Map.prototype.update = function() {
        _update.call(this);
        const sprite = this._rmmzLight;
        if (!sprite) {
            return;
        }
        const bitmap = sprite.bitmap;
        if (bitmap && bitmap.isReady() && bitmap.width > 0) {
            sprite.scale.x = ($gameMap.width() * $gameMap.tileWidth()) / bitmap.width;
            sprite.scale.y = ($gameMap.height() * $gameMap.tileHeight()) / bitmap.height;
        }
        sprite.x = -Math.round($gameMap.displayX() * $gameMap.tileWidth());
        sprite.y = -Math.round($gameMap.displayY() * $gameMap.tileHeight());
        if (sprite._rmmzVar) {
            const target = $gameVariables.value(sprite._rmmzVar).clamp(0, 255);
            if (sprite._rmmzLevel !== target) {
                const step = 4;
                sprite._rmmzLevel += (target - sprite._rmmzLevel).clamp(-step, step);
                sprite.opacity = sprite._rmmzLevel;
            }
        }
    };
})();
