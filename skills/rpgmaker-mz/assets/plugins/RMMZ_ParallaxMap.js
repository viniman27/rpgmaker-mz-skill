//=============================================================================
// RMMZ_ParallaxMap.js
//=============================================================================

/*:
 * @target MZ
 * @plugindesc Painted maps: a ground picture instead of the tiles and an overlay picture above the characters.
 * @author rpgmaker-mz-skill
 *
 * @help RMMZ_ParallaxMap.js
 *
 * Shows a map from pictures instead of tiles. The tiles stay in the map
 * data, invisible, and keep doing what tiles do: collision, counters, bush,
 * ladders, regions, terrain tags. Events and characters are drawn as usual,
 * between the two pictures.
 *
 * In the map's Note box:
 *
 *   <map-ground:map012_ground>     a file in img/parallaxes (no extension),
 *                                  drawn in place of the tiles
 *   <map-overlay:map012_overlay>   a file in img/parallaxes, drawn above
 *                                  characters: roofs, treetops, door frames,
 *                                  anything the player walks behind
 *
 * Either tag works alone. With only <map-overlay>, the tiles are still drawn
 * and the picture is added on top. Each picture has the size of the whole
 * map in pixels (width x tile size, height x tile size) and scrolls with it.
 * Maps without the tags are not affected.
 *
 * No parameters and no plugin commands. Nothing is stored in save data.
 */

(() => {
    "use strict";

    const meta = () => ($dataMap && $dataMap.meta) || {};

    const layerSprite = (name, z) => {
        const sprite = new Sprite(ImageManager.loadParallax(name));
        sprite.z = z;
        return sprite;
    };

    const _createTilemap = Spriteset_Map.prototype.createTilemap;
    Spriteset_Map.prototype.createTilemap = function() {
        _createTilemap.call(this);
        const ground = String(meta()["map-ground"] || "").trim();
        const overlay = String(meta()["map-overlay"] || "").trim();
        this._rmmzMapLayers = [];
        if (ground) {
            // the tile layers are hidden, the characters (also children of the tilemap) are not
            this._tilemap._lowerLayer.visible = false;
            this._tilemap._upperLayer.visible = false;
            this._rmmzMapLayers.push(layerSprite(ground, 0));
        }
        if (overlay) {
            // z 4 is where the engine draws "star" tiles: above characters of normal
            // priority, below events set to "above characters"
            this._rmmzMapLayers.push(layerSprite(overlay, 4));
        }
        for (const sprite of this._rmmzMapLayers) {
            this._tilemap.addChild(sprite);
        }
    };

    const _update = Spriteset_Map.prototype.update;
    Spriteset_Map.prototype.update = function() {
        _update.call(this);
        if (!this._rmmzMapLayers || this._rmmzMapLayers.length === 0) {
            return;
        }
        const x = -Math.round($gameMap.displayX() * $gameMap.tileWidth());
        const y = -Math.round($gameMap.displayY() * $gameMap.tileHeight());
        for (const sprite of this._rmmzMapLayers) {
            sprite.x = x;
            sprite.y = y;
        }
    };
})();
