// Discovers user-supplied game configs under data/deadsplit/configs/
// and matches the attached game by internal asset fingerprints (with exe-name fallback).

import { getAssetIndex } from "../engine/iwanna_detector.js";

const USER_CONFIGS_ROOT = "configs";

function normalizeConfig(raw, source, packDir) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.bosses)) return null;
    return {
        ...raw,
        id: raw.id || (packDir ? packDir.replace(/^configs\//, "") : raw.title || "custom"),
        title: raw.title || raw.id || "Custom Game",
        match: raw.match || {},
        _source: source,
        _packDir: packDir || null, // Relative to data/deadsplit/, e.g. "configs/contrary"
    };
}

export async function loadAllConfigs() {
    const configs = [];

    if (fs.is_dir(USER_CONFIGS_ROOT)) {
        const entries = fs.list_dir(USER_CONFIGS_ROOT);
        for (const entry of entries) {
            const rel = `${USER_CONFIGS_ROOT}/${entry}`;
            if (fs.is_dir(rel)) {
                // Self-contained pack folder: prefer config.js over config.json.
                const jsRel = `${rel}/config.js`;
                const jsonRel = `${rel}/config.json`;
                if (fs.exists(jsRel)) {
                    try {
                        const mod = await import(`data:${jsRel}`);
                        const cfg = normalizeConfig(mod.default || mod, "js", rel);
                        if (cfg) configs.push(cfg);
                    } catch (e) {
                        console.error(`[DeadSplit] Failed to import config data:${jsRel}:`, e);
                    }
                } else if (fs.exists(jsonRel)) {
                    try {
                        const parsed = JSON.parse(fs.read_text(jsonRel) || "");
                        const cfg = normalizeConfig(parsed, "json", rel);
                        if (cfg) configs.push(cfg);
                    } catch (e) {
                        console.error(`[DeadSplit] Failed to parse config ${jsonRel}:`, e);
                    }
                }
            } else if (/\.json$/i.test(entry)) {
                try {
                    const parsed = JSON.parse(fs.read_text(rel) || "");
                    const cfg = normalizeConfig(parsed, "json", null);
                    if (cfg) configs.push(cfg);
                } catch (e) {
                    console.error(`[DeadSplit] Failed to parse config ${rel}:`, e);
                }
            } else if (/\.m?js$/i.test(entry)) {
                try {
                    const mod = await import(`data:${rel}`);
                    const cfg = normalizeConfig(mod.default || mod, "js", null);
                    if (cfg) configs.push(cfg);
                } catch (e) {
                    console.error(`[DeadSplit] Failed to import config data:${rel}:`, e);
                }
            }
        }
    }

    return configs;
}

function scoreConfigMatch(cfg, exeLower) {
    const m = cfg.match || {};
    const reqAssets = Array.isArray(m.assets) ? m.assets : [];
    const anyAssets = Array.isArray(m.anyAssets) ? m.anyAssets : [];
    const exeNames = Array.isArray(m.exeNames) ? m.exeNames : [];

    // 1. Asset fingerprint match (highest confidence, resilient to exe renames & GM8/GMS ports).
    if (reqAssets.length > 0 || anyAssets.length > 0) {
        const allOk = reqAssets.every((name) => getAssetIndex(name) >= 0);
        const anyOk = anyAssets.length === 0 || anyAssets.some((name) => getAssetIndex(name) >= 0);
        if (allOk && anyOk) {
            return 100 + reqAssets.length * 10;
        }
    }

    // 2. Fallback: exe file name match (case-insensitive).
    if (exeLower && exeNames.length > 0) {
        for (const candidate of exeNames) {
            if (String(candidate).toLowerCase() === exeLower) {
                return 20;
            }
        }
    }

    return 0;
}

export function matchGameConfig(configs, exeName) {
    const exeLower = String(exeName || "").toLowerCase();
    let best = null;
    let bestScore = 0;

    for (const cfg of configs) {
        const score = scoreConfigMatch(cfg, exeLower);
        if (score > bestScore) {
            bestScore = score;
            best = cfg;
        }
    }
    return best;
}

export function exportRecordedConfig(exported) {
    if (!exported || !exported.slug || !exported.config) return null;
    const relPath = `${USER_CONFIGS_ROOT}/${exported.slug}.json`;
    const ok = fs.write_text(relPath, JSON.stringify(exported.config, null, 2));
    return ok ? relPath : null;
}
