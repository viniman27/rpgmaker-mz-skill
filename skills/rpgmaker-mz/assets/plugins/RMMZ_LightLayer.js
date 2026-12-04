//=============================================================================
// RMMZ_LightLayer.js
//=============================================================================

/*:
 * @target MZ
 * @plugindesc Baked light and shadow over a map, plus moving lights: <lightmap:name> in the map's note.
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
 *   <lightmap-glow:name>        optional: a second picture that is added on
 *                               top instead of multiplied: halos around
 *                               lamps, shafts of light, haze. It follows the
 *                               same variable.
 *   <lightmap-upper:name,#8090b0>  optional: the light lies UNDER what is drawn
 *                               above the player (tree crowns, roof edges, the heads
 *                               of posts). Those take the picture named here instead
 *                               (the place's shade without its pools), so a lamp on
 *                               the ground does not light the crown over it. The
 *                               colour is for events drawn above the player.
 *   <lightmap-shimmer>          optional: the glow picture breathes slowly
 *   <light-vignette:0.35>       optional: darkens the edges of the screen
 *                               (0 to 1)
 *   <light-player:3>            optional: the player carries a light with a
 *   <light-player:3,#ffd696>    radius of 3 tiles (and a colour).
 *   <light-player-switch:12>    optional: only while switch 12 is ON
 *                               (a lantern the player has to find or light).
 *
 * In an event's Note box:
 *
 *   <light:2>                   the event is a light with a radius of 2 tiles
 *   <light:2,#ff963c>           with a colour
 *   <light:2,#ff963c,flicker>   that flickers like a flame
 *   <light:2,#ff963c,flicker,0.5>   a number from 0 to 1 sets its strength
 *   <light:3,#ff4c42,pulse>     that breathes slowly (a beacon, a reactor)
 *   <light:3,#ff4c42,blink>     that goes on and off (an alarm)
 *   <light-live:picture,x,y,w,h>  (written by the map builder) the light's own
 *                               pool as a picture, so the moving part stops at walls
 *
 * Event lights follow the event and go out when it has no active page or is
 * erased. Moving lights are round and are not stopped by walls: keep them
 * small, and let the baked picture carry the lighting of the place.
 *
 * The picture may be smaller than the map: it is stretched to cover it. It
 * scrolls with the map. Maps without <lightmap> are not affected.
 *
 * No parameters and no plugin commands. Nothing is stored in save data.
 */

(() => {
    "use strict";

    const meta = () => ($dataMap && $dataMap.meta) || {};

    let glowBitmap = null;
    const glow = () => {
        if (!glowBitmap) {
            const size = 128;
            glowBitmap = new Bitmap(size, size);
            const ctx = glowBitmap.context;
            const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
            g.addColorStop(0, "rgba(255,255,255,1)");
            g.addColorStop(0.35, "rgba(255,255,255,0.78)");
            g.addColorStop(0.7, "rgba(255,255,255,0.32)");
            g.addColorStop(1, "rgba(255,255,255,0)");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, size, size);
            glowBitmap.baseTexture.update();
        }
        return glowBitmap;
    };

    const parseLight = text => {
        const parts = String(text === true ? "" : text).split(",").map(s => s.trim());
        const radius = Number(parts[0]) || 2;
        const hex = parts.find(p => /^#[0-9a-f]{6}$/i.test(p));
        return {
            radius: radius,
            tint: hex ? parseInt(hex.slice(1), 16) : 0xffd696,
            flicker: parts.includes("flicker"),
            pulse: parts.includes("pulse"),
            blink: parts.includes("blink"),
            // a number from 0 to 1 after the colour: how strong the glow is. A flame's
            // glow sits on a baked pool and only makes it tremble, so it is weak.
            strength: (parts.slice(1).map(Number).find(n => n > 0 && n <= 1)) || (parts.includes("flicker") ? 0.35 : parts.includes("pulse") ? 0.8 : 0.9)
        };
    };

    const makeGlow = spec => {
        const sprite = new Sprite(glow());
        sprite.anchor.set(0.5, 0.5);
        sprite.blendMode = PIXI.BLEND_MODES.ADD;
        sprite.tint = spec.tint;
        sprite._spec = spec;
        sprite._phase = Math.random() * 100;
        return sprite;
    };

    // how strong a moving light is right now, and how much larger or smaller (flames only)
    const liveState = sprite => {
        const spec = sprite._spec;
        let alpha = spec.strength, size = 1;
        if (!window.__rmmzStill) {
            const t = Graphics.frameCount + sprite._phase;
            if (spec.flicker) {
                const n = Math.sin(t * 0.21) * 0.5 + Math.sin(t * 0.37 + 1.3) * 0.3 + Math.sin(t * 0.93) * 0.2;
                size = 1 + n * 0.06;
                alpha = spec.strength * (0.8 + n * 0.2);
            } else if (spec.pulse) {
                alpha = spec.strength * (0.5 + 0.5 * Math.sin(t * 0.035));
            } else if (spec.blink) {
                alpha = spec.strength * Math.max(0, Math.min(1, Math.sin(Graphics.frameCount * 0.105) * 4 + 0.5));
            }
        }
        return { alpha: alpha, size: size };
    };

    const placeGlow = (sprite, x, y, visible) => {
        const spec = sprite._spec;
        sprite.visible = visible;
        if (!visible) {
            return;
        }
        let size = spec.radius * 2 * $gameMap.tileWidth();
        let alpha = spec.strength;
        // (a test tool taking pictures sets __rmmzStill so every screen is lit alike)
        if (spec.flicker && !window.__rmmzStill) {
            const t = Graphics.frameCount + sprite._phase;
            const n = Math.sin(t * 0.21) * 0.5 + Math.sin(t * 0.37 + 1.3) * 0.3 + Math.sin(t * 0.93) * 0.2;
            size *= 1 + n * 0.06;
            alpha = spec.strength * (0.8 + n * 0.2);
        }
        if (!window.__rmmzStill) {
            const t = Graphics.frameCount + sprite._phase;
            if (spec.pulse) {
                // breathes over about three seconds
                alpha = spec.strength * (0.5 + 0.5 * Math.sin(t * 0.035));
            } else if (spec.blink) {
                // on for half a second in every second, with soft edges
                const c = Math.sin(Graphics.frameCount * 0.105);
                alpha = spec.strength * Math.max(0, Math.min(1, c * 4 + 0.5));
            }
        }
        sprite.x = x;
        sprite.y = y;
        sprite.scale.set(size / 128, size / 128);
        sprite.alpha = alpha;
    };

    const _createLowerLayer = Spriteset_Map.prototype.createLowerLayer;
    Spriteset_Map.prototype.createLowerLayer = function() {
        _createLowerLayer.call(this);
        const name = String(meta().lightmap || "").trim();
        if (!name) {
            return;
        }
        // The layer is drawn off screen (baked picture, then moving lights added
        // to it) and the result is multiplied over the map.
        const layer = new PIXI.Container();
        const filter = new PIXI.filters.AlphaFilter();
        filter.blendMode = PIXI.BLEND_MODES.MULTIPLY;
        layer.filters = [filter];
        layer.filterArea = new PIXI.Rectangle(0, 0, Graphics.width, Graphics.height);
        layer._filter = filter;
        layer._baked = new Sprite(ImageManager.loadParallax(name));
        layer.addChild(layer._baked);
        layer._var = Number(meta()["lightmap-var"]) || 0;
        layer._level = layer._var ? $gameVariables.value(layer._var).clamp(0, 255) : 255;
        filter.alpha = layer._level / 255;

        layer._eventGlows = [];
        for (const event of $gameMap.events()) {
            const data = event.event();
            if (data && data.meta && data.meta.light) {
                const spec = parseLight(data.meta.light);
                // <light-live:picture,x,y,w,h>: this light's own pool, baked with the walls
                // that stop it, as a picture placed on the map (tiles). The game moves its
                // strength; without it, a round glow stands in.
                const liveTag = String(data.meta["light-live"] || "").split(",").map(v => v.trim());
                let sprite;
                if (liveTag.length >= 5 && liveTag[0]) {
                    sprite = new Sprite(ImageManager.loadParallax(liveTag[0]));
                    sprite.blendMode = PIXI.BLEND_MODES.ADD;
                    sprite._spec = spec;
                    sprite._phase = Math.random() * 100;
                    sprite._live = { x: Number(liveTag[1]), y: Number(liveTag[2]), w: Number(liveTag[3]), h: Number(liveTag[4]) };
                } else {
                    sprite = makeGlow(spec);
                }
                sprite._event = event;
                layer._eventGlows.push(sprite);
                layer.addChild(sprite);
                // A steady light is in the multiplied picture and, at its heart, in the added one
                // too. The moving part of a light gets the same: its pool once more, added on top.
                if (sprite._live) {
                    const twin = new Sprite(sprite.bitmap);
                    twin.blendMode = PIXI.BLEND_MODES.ADD;
                    sprite._twin = twin;
                    layer._liveTwins = layer._liveTwins || [];
                    layer._liveTwins.push(twin);
                }
            }
        }
        if (meta()["light-player"]) {
            layer._playerGlow = makeGlow(parseLight(meta()["light-player"]));
            layer._playerSwitch = Number(meta()["light-player-switch"]) || 0;
            layer.addChild(layer._playerGlow);
        }
        this._rmmzLight = layer;
        // <lightmap-upper:#rrggbb>: the light goes into the tilemap, between the characters
        // and the upper tiles, and the upper tiles are tinted with the ambient colour alone.
        const upper = /^([^,]+),\s*#?([0-9a-f]{6})$/i.exec(String(meta()["lightmap-upper"] || "").trim());
        if (upper && this._tilemap && this._tilemap._upperLayer) {
          const n = parseInt(upper[2], 16);
          layer._upperColor = [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
          layer.z = 3.5; // characters on the ground are 3, the upper tiles 4
          this._tilemap.addChild(layer);
          // The upper tiles are drawn off screen and multiplied there by their own picture,
          // read at each pixel's place on the map: it darkens only where a tile is.
          const wrap = new PIXI.Container();
          wrap.z = 4;
          const shade = new PIXI.Filter([
              "attribute vec2 aVertexPosition;",
              "uniform mat3 projectionMatrix;",
              "uniform vec4 inputSize;",
              "uniform vec4 outputFrame;",
              "varying vec2 vTextureCoord;",
              "varying vec2 vScreen;",
              "void main(void) {",
              "    vec2 position = aVertexPosition * max(outputFrame.zw, vec2(0.0)) + outputFrame.xy;",
              "    gl_Position = vec4((projectionMatrix * vec3(position, 1.0)).xy, 0.0, 1.0);",
              "    vTextureCoord = aVertexPosition * (outputFrame.zw * inputSize.zw);",
              "    vScreen = position;",
              "}"
          ].join("\n"), [
              "precision mediump float;",
              "varying vec2 vTextureCoord;",
              "varying vec2 vScreen;",
              "uniform sampler2D uSampler;",
              "uniform sampler2D uShade;",
              "uniform vec2 uOrigin;",
              "uniform vec2 uMapSize;",
              "uniform float uLevel;",
              "void main(void) {",
              "    vec4 c = texture2D(uSampler, vTextureCoord);",
              "    vec2 uv = (vScreen - uOrigin) / uMapSize;",
              "    vec3 s = texture2D(uShade, clamp(uv, 0.0, 1.0)).rgb;",
              "    gl_FragColor = vec4(c.rgb * mix(vec3(1.0), s, uLevel), c.a);",
              "}"
          ].join("\n"), { uShade: PIXI.Texture.WHITE, uOrigin: [0, 0], uMapSize: [1, 1], uLevel: 0 });
          wrap.filters = [shade];
          wrap.filterArea = new PIXI.Rectangle(0, 0, Graphics.width, Graphics.height);
          this._tilemap.addChild(wrap);
          wrap.addChild(this._tilemap._upperLayer);
          layer._upperShade = shade;
          layer._upperBitmap = ImageManager.loadParallax(upper[1].trim());
        } else {
          this._baseSprite.addChild(layer);
        }

        const glowName = String(meta()["lightmap-glow"] || "").trim();
        if (glowName) {
            const sprite = new Sprite(ImageManager.loadParallax(glowName));
            sprite.blendMode = PIXI.BLEND_MODES.ADD;
            sprite._shimmer = !!meta()["lightmap-shimmer"];
            layer._glowPicture = sprite;
            this._baseSprite.addChild(sprite);
        }
        for (const twin of layer._liveTwins || []) this._baseSprite.addChild(twin);
        const vignette = Number(meta()["light-vignette"]) || 0;
        if (vignette > 0) {
            const bitmap = new Bitmap(256, 256);
            const ctx = bitmap.context;
            const g = ctx.createRadialGradient(128, 128, 60, 128, 128, 182);
            const edge = Math.round(255 * (1 - vignette.clamp(0, 1)));
            g.addColorStop(0, "rgb(255,255,255)");
            g.addColorStop(1, "rgb(" + edge + "," + edge + "," + edge + ")");
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 256, 256);
            bitmap.baseTexture.update();
            const sprite = new Sprite(bitmap);
            sprite.blendMode = PIXI.BLEND_MODES.MULTIPLY;
            sprite.scale.set(Graphics.width / 256, Graphics.height / 256);
            this._rmmzVignette = sprite;
            this._baseSprite.addChild(sprite);
        }
    };

    const _update = Spriteset_Map.prototype.update;
    Spriteset_Map.prototype.update = function() {
        _update.call(this);
        const layer = this._rmmzLight;
        if (!layer) {
            return;
        }
        const tw = $gameMap.tileWidth();
        const th = $gameMap.tileHeight();
        const baked = layer._baked;
        const bitmap = baked.bitmap;
        if (bitmap && bitmap.isReady() && bitmap.width > 0) {
            baked.scale.x = ($gameMap.width() * tw) / bitmap.width;
            baked.scale.y = ($gameMap.height() * th) / bitmap.height;
        }
        baked.x = -Math.round($gameMap.displayX() * tw);
        baked.y = -Math.round($gameMap.displayY() * th);
        // nothing is drawn until the picture has loaded: an empty layer would black out the map
        layer.visible = !!(bitmap && bitmap.isReady() && bitmap.width > 0);
        if (layer._var) {
            const target = $gameVariables.value(layer._var).clamp(0, 255);
            if (layer._level !== target) {
                layer._level += (target - layer._level).clamp(-4, 4);
                layer._filter.alpha = layer._level / 255;
            }
        }
        if (layer._upperShade) {
            // as strong as the light itself (a day and night variable fades both together)
            const k = layer.visible ? layer._level / 255 : 0;
            const shade = layer._upperShade, sb = layer._upperBitmap;
            const ready = !!(sb && sb.isReady() && sb.width > 0);
            if (ready && !layer._upperTexture) {
                layer._upperTexture = new PIXI.Texture(sb.baseTexture);
                shade.uniforms.uShade = layer._upperTexture;
            }
            shade.uniforms.uOrigin = [baked.x, baked.y];
            shade.uniforms.uMapSize = [$gameMap.width() * tw, $gameMap.height() * th];
            shade.uniforms.uLevel = ready ? k : 0;
            const c = layer._upperColor.map(v => 1 - (1 - v) * k);
            // what stands above the player without being a tile (a bird, smoke, a banner) takes the same colour
            const hex = (Math.round(c[0] * 255) << 16) | (Math.round(c[1] * 255) << 8) | Math.round(c[2] * 255);
            for (const sprite of this._characterSprites || []) {
                if (sprite.z !== 5) continue;
                const ev = sprite._character && sprite._character.event ? sprite._character.event() : null;
                sprite.tint = ev && ev.meta && (ev.meta.light || ev.meta.lit) ? 0xffffff : hex; // (an emitter keeps its own brightness)
            }
        }
        const picture = layer._glowPicture;
        if (picture) {
            const gb = picture.bitmap;
            if (gb && gb.isReady() && gb.width > 0) {
                picture.scale.x = ($gameMap.width() * tw) / gb.width;
                picture.scale.y = ($gameMap.height() * th) / gb.height;
            }
            picture.x = baked.x;
            picture.y = baked.y;
            const t = Graphics.frameCount;
            const breath = picture._shimmer && !window.__rmmzStill ? 0.86 + 0.09 * Math.sin(t * 0.018) + 0.05 * Math.sin(t * 0.047 + 1.7) : 1;
            picture.alpha = (layer._level / 255) * breath;
        }
        for (const sprite of layer._eventGlows) {
            const event = sprite._event;
            const on = !event._erased && event._pageIndex >= 0 && !event.isTransparent();
            if (sprite._live) {
                const bm = sprite.bitmap;
                sprite.visible = on && !!bm && bm.isReady() && bm.width > 0;
                if (sprite.visible) {
                    sprite.x = Math.round((sprite._live.x - $gameMap.displayX()) * tw);
                    sprite.y = Math.round((sprite._live.y - $gameMap.displayY()) * th);
                    sprite.scale.set((sprite._live.w * tw) / bm.width, (sprite._live.h * th) / bm.height);
                    sprite.alpha = liveState(sprite).alpha;
                }
                if (sprite._twin) {
                    const twin = sprite._twin;
                    twin.visible = sprite.visible && layer.visible;
                    twin.x = sprite.x; twin.y = sprite.y;
                    twin.scale.set(sprite.scale.x, sprite.scale.y);
                    twin.alpha = sprite.alpha * 0.4 * (layer._level / 255);
                }
                continue;
            }
            placeGlow(sprite, event.screenX(), event.screenY() - th / 2, on);
        }
        if (layer._playerGlow) {
            const on = (!layer._playerSwitch || $gameSwitches.value(layer._playerSwitch)) && !$gamePlayer.isTransparent();
            placeGlow(layer._playerGlow, $gamePlayer.screenX(), $gamePlayer.screenY() - th / 2, on);
        }
    };
})();
