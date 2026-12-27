// Persistent JSON storage for DeadSplit stats and settings under data/deadsplit/.

import { cloneStats, createEmptyStats } from "./stats.js";

const SETTINGS_FILE = "settings.json";

export const DEFAULT_SETTINGS = {
    hudMode: "compact",           // "compact" | "full" | "hidden"
    autoExpandOnDeath: true,      // In compact mode, show full table on death/waiting, collapse on start
    hudAnchor: "top_left",        // "top_left" | "top_right" | "bottom_left" | "bottom_right"
    hudOpacity: 0.82,
    viewIndex: 0,
    treatRestartAsDeath: true,
    useSubsplits: true,
    drawProgress: true,
    drawPbMarks: true,
    showHotkeys: true,
    fontName: "Microsoft YaHei UI",
    fontSize: 14,
};

function sanitizeKey(name) {
    return String(name || "unknown").replace(/[^a-zA-Z0-9_.-]/g, "_");
}

export function loadSettings() {
    const raw = fs.read_text(SETTINGS_FILE);
    if (!raw) {
        fs.write_text(SETTINGS_FILE, JSON.stringify(DEFAULT_SETTINGS, null, 2));
        return { ...DEFAULT_SETTINGS };
    }
    try {
        const parsed = JSON.parse(raw);
        return { ...DEFAULT_SETTINGS, ...parsed };
    } catch (e) {
        console.warn("[DeadSplit] Failed to parse settings.json, using defaults:", e);
        return { ...DEFAULT_SETTINGS };
    }
}

export function saveSettings(settings) {
    return fs.write_text(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

export function getGameStatsPath(gameId) {
    return `stats/${sanitizeKey(gameId)}.json`;
}

export function loadGameStats(gameId) {
    const path = getGameStatsPath(gameId);
    const raw = fs.read_text(path);
    if (!raw) return { version: 1, gameId, bosses: {} };
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.bosses) {
            return parsed;
        }
    } catch (e) {
        console.warn(`[DeadSplit] Corrupted stats file ${path}, checking backup:`, e);
        const bak = fs.read_text(path + ".bak");
        if (bak) {
            try {
                const parsedBak = JSON.parse(bak);
                if (parsedBak && parsedBak.bosses) return parsedBak;
            } catch (_) {}
        }
    }
    return { version: 1, gameId, bosses: {} };
}

export function saveGameStats(gameId, store) {
    const path = getGameStatsPath(gameId);
    const payload = JSON.stringify(store, null, 2);
    const prev = fs.read_text(path);
    if (prev) {
        fs.write_text(path + ".bak", prev);
    }
    return fs.write_text(path, payload);
}

export function hydrateBossStateFromStore(bossState, store) {
    if (!store || !store.bosses) return;
    const savedBoss = store.bosses[bossState.id];
    if (!savedBoss) return;

    bossState.totalStats = cloneStats(savedBoss.totalStats);
    const savedAttacks = savedBoss.attacks || {};
    for (const atk of bossState.flatAttacks) {
        const sa = savedAttacks[atk.key];
        if (!sa) continue;
        atk.totalStats = cloneStats(sa.totalStats);
        if (typeof sa.totalPB === "number") {
            atk.totalPB = sa.totalPB;
        }
    }
}

export function serializeBossStateToStore(bossState, store) {
    if (!store.bosses) store.bosses = {};
    const attacks = {};
    for (const atk of bossState.flatAttacks) {
        attacks[atk.key] = {
            totalStats: cloneStats(atk.totalStats),
            totalPB: atk.totalPB,
        };
    }
    store.bosses[bossState.id] = {
        name: bossState.name,
        totalStats: cloneStats(bossState.totalStats),
        attacks,
    };
}

export function resetBossTotalInStore(bossState, store) {
    bossState.totalStats = createEmptyStats();
    for (const atk of bossState.flatAttacks) {
        atk.totalStats = createEmptyStats();
        atk.totalPB = 2.0;
    }
    serializeBossStateToStore(bossState, store);
}
