// DeadSplit for GMML — Universal in-game boss/avoidance split tracker for I Wanna fangames.
// Works across GM8.0, GM8.1, GMS1 (VM/YYC), and GMS2 (VM/YYC) without memory pointer scanning.

import { IWannaDetector, KeyTracker } from "./engine/iwanna_detector.js";
import { DeadSplitTimeline } from "./core/timeline.js";
import {
    loadSettings,
    saveSettings,
    loadGameStats,
    saveGameStats,
} from "./core/storage.js";
import {
    loadAllConfigs,
    matchGameConfig,
    exportRecordedConfig,
} from "./core/config_loader.js";
import { IconCache } from "./ui/icon_cache.js";
import { HudRenderer } from "./ui/hud_renderer.js";
import { TABLE_VIEWS } from "./ui/theme.js";

const exeName = gm.exe_name();
const runtimeKind = gm.runtime_kind();
const settings = loadSettings();
const iconCache = new IconCache();
const hud = new HudRenderer(settings, iconCache);
const timeline = new DeadSplitTimeline(settings, (msg) => hud.showToast(msg));
const detector = new IWannaDetector();

let activeGameId = exeName;
let activeStatsStore = null;

async function reloadConfigs(announce = false) {
    const configs = await loadAllConfigs();
    const matched = matchGameConfig(configs, exeName);
    iconCache.clearLookupCache();

    if (matched) {
        activeGameId = matched.id;
        activeStatsStore = loadGameStats(activeGameId);
        timeline.loadGame(matched, activeStatsStore, (store) => saveGameStats(activeGameId, store));
        console.log(
            `[DeadSplit] Matched "${matched.title}" (${matched._source}, ${matched.bosses.length} boss(es); ` +
            `scanned ${configs.length} config(s) in data/deadsplit/configs/)`
        );
        if (announce) {
            hud.showToast(`Loaded: ${matched.title} (${matched.bosses.length} boss)`);
        }
    } else {
        activeGameId = exeName;
        activeStatsStore = null;
        timeline.loadGame(null, null, null);
        console.log(
            `[DeadSplit] No boss config matched "${exeName}" — fallback room tracker active ` +
            `(scanned ${configs.length} config(s) in data/deadsplit/configs/)`
        );
        if (announce) {
            hud.showToast("No config matched — room tracker active");
        }
    }
}

await reloadConfigs(false);

// ---- Hotkeys (non-conflicting with GM8 F2/F4/F9 and standard I Wanna controls) ----
// F6: Toggle Compact <-> Full table  |  Shift+F6: Toggle Hidden
// F7: Cycle stat table view          |  Shift+F7: Cycle HUD corner anchor
// F8: Next boss                      |  Shift+F8: Previous boss
// F10: Pause / Resume tracking       |  Shift+F10: Reset current session stats
// F11: Mark live split (fallback)    |  Shift+F11: Export recorded splits to data/deadsplit/configs/
// F12: Reload configs from disk
const keys = new KeyTracker();
const WATCHED_KEYS = [vk_shift, vk_f6, vk_f7, vk_f8, vk_f10, vk_f11, vk_f12];
for (const vk of WATCHED_KEYS) keys.register(vk);

const ANCHORS = ["top_left", "top_right", "bottom_left", "bottom_right"];

async function handleHotkeys() {
    keys.update();
    const shift = keys.isDown(vk_shift);

    if (keys.isPressed(vk_f6)) {
        if (shift) {
            settings.hudMode = settings.hudMode === "hidden" ? "compact" : "hidden";
            hud.showToast(`HUD: ${settings.hudMode}`);
        } else {
            settings.hudMode = settings.hudMode === "full" ? "compact" : "full";
            hud.showToast(`HUD Mode: ${settings.hudMode === "full" ? "Full Table" : "Compact"}`);
        }
        saveSettings(settings);
    }

    if (keys.isPressed(vk_f7)) {
        if (shift) {
            const idx = (ANCHORS.indexOf(settings.hudAnchor) + 1) % ANCHORS.length;
            settings.hudAnchor = ANCHORS[idx];
            hud.showToast(`Anchor: ${settings.hudAnchor.replace("_", " ")}`);
        } else {
            settings.viewIndex = ((Number(settings.viewIndex) || 0) + 1) % TABLE_VIEWS.length;
            hud.showToast(`View: ${TABLE_VIEWS[settings.viewIndex].title}`);
        }
        saveSettings(settings);
    }

    if (keys.isPressed(vk_f8)) {
        timeline.cycleBoss(shift ? -1 : 1);
    }

    if (keys.isPressed(vk_f10)) {
        if (shift) {
            timeline.resetSession();
        } else {
            timeline.togglePause();
        }
    }

    if (keys.isPressed(vk_f11)) {
        if (shift) {
            const exported = timeline.buildRecordedConfigExport(exeName);
            if (!exported) {
                hud.showToast("No recorded splits to export (press F11 first)");
            } else {
                const rel = exportRecordedConfig(exported);
                if (rel) {
                    hud.showToast(`Exported data/deadsplit/${rel}`);
                    await reloadConfigs(false);
                } else {
                    hud.showToast("Failed to export config");
                }
            }
        } else {
            timeline.markFallbackSplit();
        }
    }

    if (keys.isPressed(vk_f12)) {
        await reloadConfigs(true);
    }
}

let pendingReload = false;

// ---- Wire Universal Detector -> Timeline ----
detector.on("room_start", (ev) => timeline.onRoomStart(ev));
detector.on("death",      (ev) => timeline.onDeath(ev));
detector.on("restart",    (ev) => timeline.onRestart(ev));
detector.on("save",       (ev) => timeline.onSave(ev));
detector.on("step", async (ev) => {
    if (pendingReload) {
        pendingReload = false;
        await reloadConfigs(true);
    }
    timeline.onStep(ev);
    hud.tick(ev.dt);
    await handleHotkeys();
});

detector.start();

// Sync initial room immediately in case mod loaded after the first room_start fired.
timeline.onRoomStart({
    roomId: detector.roomId,
    roomName: detector.roomName,
    prevRoomId: -1,
    prevRoomName: "",
    reloadedSameRoom: false,
    step: 0,
});

// ---- Render HUD ----
gm.hook_draw_gui(() => {
    const snap = timeline.getSnapshot();
    hud.render(snap);
});

// Expose lightweight debug handle on globalThis for GMML REPL inspection.
globalThis.__deadsplit = {
    timeline,
    detector,
    settings,
    iconCache,
    requestReload: () => { pendingReload = true; },
    getSnapshot: () => timeline.getSnapshot(),
};

console.log(`[DeadSplit] Initialized on ${runtimeKind} (${exeName})`);
