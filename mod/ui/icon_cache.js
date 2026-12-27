// Multi-tier icon loader & sprite cache for DeadSplit.
// Resolution priority:
//   1. Pack-local custom icon:  data/deadsplit/<packDir>/icons/<icon> or data/deadsplit/<packDir>/<icon>
//   2. Shared user custom icon: data/deadsplit/icons/<icon>
//   3. Built-in mod icon:       mods/deadsplit/icons/<icon>
//   4. Built-in default icon:   mods/deadsplit/icons/Null.png

function normalizeIconRel(iconPath) {
    if (!iconPath || typeof iconPath !== "string") return "";
    return iconPath.replace(/\\/g, "/").replace(/^\/+/, "");
}

export class IconCache {
    constructor() {
        this._byCacheKey = new Map();
        this._byResolvedPath = new Map();
        this._fallbackSprite = null;
        this._fallbackChecked = false;
    }

    _loadSpriteFromEnginePath(enginePath) {
        if (!enginePath) return null;
        if (this._byResolvedPath.has(enginePath)) {
            return this._byResolvedPath.get(enginePath);
        }
        let info = null;
        try {
            const id = gml.sprite_add(enginePath, 1, false, false, 0, 0);
            if (typeof id === "number" && id >= 0) {
                const w = gml.sprite_get_width(id) || 32;
                const h = gml.sprite_get_height(id) || 32;
                info = { id, w, h };
            }
        } catch (e) {
            console.warn("[DeadSplit] sprite_add failed for icon:", enginePath, e);
        }
        this._byResolvedPath.set(enginePath, info);
        return info;
    }

    _getFallback() {
        if (!this._fallbackChecked) {
            this._fallbackChecked = true;
            const p = fs.asset_path("icons/Null.png");
            this._fallbackSprite = this._loadSpriteFromEnginePath(p);
        }
        return this._fallbackSprite;
    }

    get(iconPath, packDir) {
        const norm = normalizeIconRel(iconPath);
        if (!norm) return this._getFallback();

        const key = `${packDir || ""}|${norm}`;
        if (this._byCacheKey.has(key)) {
            return this._byCacheKey.get(key);
        }

        let enginePath = null;
        // 1. Pack-local custom icon inside data/deadsplit/<packDir>/
        if (packDir) {
            enginePath = fs.data_asset_path(`${packDir}/icons/${norm}`)
                      || fs.data_asset_path(`${packDir}/${norm}`);
        }
        // 2. Shared user icon inside data/deadsplit/icons/
        if (!enginePath) {
            enginePath = fs.data_asset_path(`icons/${norm}`);
        }
        // 3. Built-in icon inside mods/deadsplit/icons/
        if (!enginePath) {
            enginePath = fs.asset_path(`icons/${norm}`);
        }

        const sprite = this._loadSpriteFromEnginePath(enginePath) || this._getFallback();
        this._byCacheKey.set(key, sprite);
        return sprite;
    }

    draw(iconPath, packDir, x, y, boxSize, alpha = 1.0) {
        const spr = this.get(iconPath, packDir);
        if (!spr || spr.id < 0) return false;
        const scale = Math.min(boxSize / spr.w, boxSize / spr.h);
        const dw = spr.w * scale;
        const dh = spr.h * scale;
        const dx = Math.round(x + (boxSize - dw) * 0.5);
        const dy = Math.round(y + (boxSize - dh) * 0.5);
        gml.draw_sprite_ext(spr.id, 0, dx, dy, scale, scale, 0, c_white, alpha);
        return true;
    }

    clearLookupCache() {
        // Keep loaded engine sprites alive (avoid leaking/re-uploading), just re-resolve pack paths.
        this._byCacheKey.clear();
    }
}
