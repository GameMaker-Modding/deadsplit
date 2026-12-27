// Universal I Wanna fangame event detector across GM8.0, GM8.1, GMS1, and GMS2.
// Covers 18+ I Wanna engines (YoYoYo, Better, Lemon, Nikaple, Verve, Renex, Yuuutu, Seph, K-R, etc.)
// using in-memory GMML event hooks, built-in hooks, and safe variable fallbacks.

const PLAYER_OBJECT_NAMES = [
    "player",
    "objPlayer",
    "Player",
    "oPlayer",
    "obj_player",
    "player2",
];

const DEATH_OBJECT_NAMES = [
    "GAMEOVER",
    "GameOver",
    "objGameOver",
    "oGameover",
    "obj_gameover",
    "bloodEmitter",
    "objBloodEmitter",
    "oBloodEmitter",
    "BloodEmitter",
    "bloodSquirt",
    "objBlood",
    "oBlood",
    "obj_blood_emitter",
];

const SAVE_OBJECT_NAMES = [
    "objSave",
    "objSaveMedium",
    "objSaveHard",
    "objSaveVeryHard",
    "objSaveFlip",
    "objSaveVFlip",
    "objSaveParent",
    "savePoint",
    "SavePoint",
    "SaveMedium",
    "SaveHard",
    "SavePointParent",
    "oSave",
    "oSaveMedium",
    "oSaveHard",
    "oSaveFlip",
    "obj_save",
    "save",
];

const DEATH_GLOBAL_NAMES = [
    "death",
    "deaths",
    "Death",
    "Deaths",
    "deathCount",
    "totalDeaths",
];

const SAVENUM_GLOBAL_NAMES = [
    "savenum",
    "saveNum",
    "saveno",
    "saveNo",
    "save_num",
];

const RESTART_KEY_GLOBAL_NAMES = [
    "Restartkey",
    "restartKey",
    "restartkey",
    "restartbutton",
    "restartButton",
    "buttonRestart",
    "buttonrestart",
    "key_restart",
    "restart_key",
    "rKey",
];

const WORLD_OBJECT_NAMES = [
    "world",
    "objWorld",
    "oWorld",
    "World",
    "obj_world",
];

const WORLD_RESTART_KEY_VARS = [
    "gameRestart",
    "restartKey",
    "rKey",
    "keyRestart",
];

const assetCache = new Map();

export function getAssetIndex(name) {
    if (typeof name === "number") return name;
    if (typeof name !== "string" || !name) return -1;
    if (assetCache.has(name)) return assetCache.get(name);
    const idx = gm.asset_get_index(name);
    assetCache.set(name, idx);
    return idx;
}

export function getRoomName(roomId) {
    if (typeof roomId !== "number" || roomId < 0) return "";
    try {
        return gml.room_get_name(roomId) || `room_${roomId}`;
    } catch (_) {
        return `room_${roomId}`;
    }
}

export function getRoomSpeed() {
    const spd = gm.variable_builtin_get("room_speed");
    if (typeof spd === "number" && spd > 0 && spd <= 1000) return spd;
    return 50;
}

export function getGuiSize() {
    if (gm.builtin_exists("display_get_gui_width") && gm.builtin_exists("display_get_gui_height")) {
        const w = gml.display_get_gui_width();
        const h = gml.display_get_gui_height();
        if (typeof w === "number" && w > 0 && typeof h === "number" && h > 0) {
            return { width: w, height: h };
        }
    }
    const viewEnabled = gm.variable_builtin_get("view_enabled");
    if (viewEnabled) {
        const pw = gm.variable_builtin_get("view_wport", 0);
        const ph = gm.variable_builtin_get("view_hport", 0);
        if (typeof pw === "number" && pw > 0 && typeof ph === "number" && ph > 0) {
            return { width: pw, height: ph };
        }
        const vw = gm.variable_builtin_get("view_wview", 0);
        const vh = gm.variable_builtin_get("view_hview", 0);
        if (typeof vw === "number" && vw > 0 && typeof vh === "number" && vh > 0) {
            return { width: vw, height: vh };
        }
    }
    const rw = gm.variable_builtin_get("room_width");
    const rh = gm.variable_builtin_get("room_height");
    return {
        width: (typeof rw === "number" && rw > 0) ? rw : 800,
        height: (typeof rh === "number" && rh > 0) ? rh : 600,
    };
}

// Cross-engine edge-triggered key tracker (identical on GM8.0, GM8.1, GMS1, GMS2).
export class KeyTracker {
    constructor() {
        this._prev = new Map();
        this._curr = new Map();
        this._keys = new Set();
    }

    register(vk) {
        if (typeof vk === "number" && vk > 0) {
            this._keys.add(vk);
        }
    }

    update() {
        for (const vk of this._keys) {
            const wasDown = this._curr.get(vk) || false;
            this._prev.set(vk, wasDown);
            let down = false;
            try {
                down = !!gml.keyboard_check(vk);
            } catch (_) {
                down = false;
            }
            this._curr.set(vk, down);
        }
    }

    isDown(vk) {
        return !!this._curr.get(vk);
    }

    isPressed(vk) {
        return !!this._curr.get(vk) && !this._prev.get(vk);
    }
}

export class IWannaDetector {
    constructor() {
        this._listeners = {
            room_start: [],
            room_end: [],
            step: [],
            death: [],
            restart: [],
            save: [],
        };
        this._hooks = [];

        this.stepCount = 0;
        this.roomId = -1;
        this.roomName = "";
        this.prevRoomId = -1;
        this.prevRoomName = "";
        this.roomSpeed = 50;
        this.playerPos = null;
        this.playerAlive = false;

        this._playerObjs = [];
        this._saveObjs = [];
        this._worldObjs = [];
        this._saveImageState = new Map();

        this._deathEmittedThisLife = false;
        this._lastDeathStep = -1000;
        this._lastRestartStep = -1000;
        this._lastSaveStep = -1000;
        this._lastRestartKeyStep = -1000;
        this._lastSaveReadStep = -1000;
        this._roomChangedAtStep = -1000;
        this._restartPendingFromBuiltin = false;
        this._pendingRoomTransition = false;
        this._pendingRoomTransitionStep = -1000;
        this._vanishCandidateStep = -1;

        this._deathGlobalTracker = null; // { name, indexed }
        this._lastDeathGlobalValue = null;
    }

    on(event, fn) {
        if (this._listeners[event]) {
            this._listeners[event].push(fn);
        }
    }

    _emit(event, payload) {
        const list = this._listeners[event];
        if (!list) return;
        for (let i = 0; i < list.length; i++) {
            try {
                list[i](payload);
            } catch (e) {
                console.error(`[DeadSplit] listener error (${event}):`, e);
            }
        }
    }

    _resolveAssets() {
        this._playerObjs = [];
        for (const name of PLAYER_OBJECT_NAMES) {
            const idx = getAssetIndex(name);
            if (idx >= 0 && !this._playerObjs.includes(idx)) {
                this._playerObjs.push(idx);
            }
        }

        this._saveObjs = [];
        for (const name of SAVE_OBJECT_NAMES) {
            const idx = getAssetIndex(name);
            if (idx >= 0 && !this._saveObjs.includes(idx)) {
                this._saveObjs.push(idx);
            }
        }

        this._worldObjs = [];
        for (const name of WORLD_OBJECT_NAMES) {
            const idx = getAssetIndex(name);
            if (idx >= 0 && !this._worldObjs.includes(idx)) {
                this._worldObjs.push(idx);
            }
        }
    }

    _getCandidateRestartKeys() {
        const keys = [82]; // 'R'
        for (let i = 0; i < RESTART_KEY_GLOBAL_NAMES.length; i++) {
            const v = gm.variable_global_get(RESTART_KEY_GLOBAL_NAMES[i]);
            if (typeof v === "number" && v >= 8 && v <= 254 && !keys.includes(v)) {
                keys.push(v);
            }
        }
        for (let i = 0; i < this._worldObjs.length; i++) {
            const ids = gm.instance_list(this._worldObjs[i]);
            if (ids.length === 0) continue;
            const wid = ids[0];
            const varNames = gm.variable_instance_get_names(wid);
            if (!varNames || varNames.length === 0) continue;
            const varSet = new Set(varNames);
            for (let j = 0; j < WORLD_RESTART_KEY_VARS.length; j++) {
                const vname = WORLD_RESTART_KEY_VARS[j];
                if (!varSet.has(vname)) continue;
                const v = gm.variable_instance_get(wid, vname);
                if (typeof v === "number" && v >= 8 && v <= 254 && !keys.includes(v)) {
                    keys.push(v);
                }
            }
        }
        return keys;
    }

    _isRestartKeyDownNow() {
        const keys = this._getCandidateRestartKeys();
        for (let i = 0; i < keys.length; i++) {
            try {
                if (gml.keyboard_check(keys[i])) return true;
            } catch (_) {
                // Ignore
            }
        }
        return false;
    }

    _readGlobalDeathCount() {
        if (this._deathGlobalTracker) {
            const { name, indexed, saveNumName } = this._deathGlobalTracker;
            if (indexed) {
                const slot = saveNumName ? gm.variable_global_get(saveNumName) : 0;
                const s = (typeof slot === "number" && slot >= 0) ? Math.floor(slot) : 0;
                const val = gm.variable_global_get(name, s);
                return typeof val === "number" ? val : null;
            }
            const val = gm.variable_global_get(name);
            return typeof val === "number" ? val : null;
        }

        // Auto-discover scalar or array global death counter.
        let saveNumName = null;
        let saveSlot = 0;
        for (const sn of SAVENUM_GLOBAL_NAMES) {
            const v = gm.variable_global_get(sn);
            if (typeof v === "number" && v >= 0 && v < 16) {
                saveNumName = sn;
                saveSlot = Math.floor(v);
                break;
            }
        }

        for (const name of DEATH_GLOBAL_NAMES) {
            const scalar = gm.variable_global_get(name);
            if (typeof scalar === "number") {
                this._deathGlobalTracker = { name, indexed: false, saveNumName: null };
                return scalar;
            }
            if (Array.isArray(scalar)) {
                const v = gm.variable_global_get(name, saveSlot);
                if (typeof v === "number") {
                    this._deathGlobalTracker = { name, indexed: true, saveNumName };
                    return v;
                }
            }
            // GM8/GMS1 may not return an array for bare variable_global_get("death") if only indexed.
            const indexedVal = gm.variable_global_get(name, saveSlot);
            if (typeof indexedVal === "number") {
                this._deathGlobalTracker = { name, indexed: true, saveNumName };
                return indexedVal;
            }
        }
        return null;
    }

    _signalDeath(source) {
        if (this._deathEmittedThisLife) return;
        if (this.stepCount - this._lastDeathStep < 3) return;
        this._deathEmittedThisLife = true;
        this._lastDeathStep = this.stepCount;
        this.playerAlive = false;
        this._vanishCandidateStep = -1;
        this._emit("death", {
            source,
            step: this.stepCount,
            roomId: this.roomId,
            roomName: this.roomName,
            playerPos: this.playerPos,
        });
    }

    _signalRestart(source, sameRoom = true, pendingRoomTransition = false) {
        if (this.stepCount - this._lastRestartStep < 2) return;
        this._lastRestartStep = this.stepCount;
        this._deathEmittedThisLife = false;
        this._vanishCandidateStep = -1;
        this._emit("restart", {
            source,
            sameRoom,
            pendingRoomTransition,
            step: this.stepCount,
            roomId: this.roomId,
            roomName: this.roomName,
        });
    }

    _signalSave(source) {
        if (this.stepCount - this._lastSaveStep < 15) return;
        this._lastSaveStep = this.stepCount;
        this._emit("save", {
            source,
            step: this.stepCount,
            roomId: this.roomId,
            roomName: this.roomName,
            playerPos: this.playerPos,
        });
    }

    _findPlayerInstance() {
        for (let i = 0; i < this._playerObjs.length; i++) {
            const ids = gm.instance_list(this._playerObjs[i]);
            if (ids.length > 0) return ids[0];
        }
        return -1;
    }

    getPlayerPosition() {
        const pid = this._findPlayerInstance();
        if (pid >= 0) {
            const x = gm.variable_instance_get(pid, "x");
            const y = gm.variable_instance_get(pid, "y");
            if (typeof x === "number" && typeof y === "number") {
                this.playerPos = { x, y };
            }
        }
        return this.playerPos;
    }

    start() {
        this._resolveAssets();
        this.roomId = gm.variable_builtin_get("room");
        this.roomName = getRoomName(this.roomId);
        this.roomSpeed = getRoomSpeed();

        // 1. Frame-exact death detection via GameOver / BloodEmitter ev_create.
        for (const name of DEATH_OBJECT_NAMES) {
            const idx = getAssetIndex(name);
            if (idx >= 0) {
                this._hooks.push(
                    gm.hook_event_post(idx, ev_create, 0, () => {
                        this._signalDeath(`create:${name}`);
                    })
                );
            }
        }

        // 2. Respawn detection via Player ev_create.
        for (const pidx of this._playerObjs) {
            this._hooks.push(
                gm.hook_event_post(pidx, ev_create, 0, () => {
                    const wasDead = this._deathEmittedThisLife;
                    this.playerAlive = true;
                    this._deathEmittedThisLife = false;
                    this._vanishCandidateStep = -1;
                    if (wasDead && this._roomChangedAtStep !== this.stepCount) {
                        this._signalRestart("player_respawn");
                    }
                })
            );
        }

        // 3. Save point detection via ev_user0 (standard YoYoYo/Better/Verve/Renex save trigger).
        for (const sidx of this._saveObjs) {
            this._hooks.push(
                gm.hook_event_post(sidx, ev_other, ev_user0, () => {
                    this._signalSave("save_user0");
                })
            );
        }

        // 4. Track restart key presses in step_pre and save-file reads before room_goto.
        this._hooks.push(
            gm.hook_step_pre(() => {
                if (this._isRestartKeyDownNow()) {
                    this._lastRestartKeyStep = this.stepCount;
                }
            })
        );

        if (gm.builtin_exists("file_bin_open")) {
            this._hooks.push(
                gm.hook_builtin("file_bin_open", (ctx) => {
                    // mode 0 = read; save-load scripts open the save file for reading right before room_goto.
                    if (ctx.args.length >= 2 && Number(ctx.args[1]) === 0 &&
                        typeof ctx.args[0] === "string" && /save/i.test(ctx.args[0])) {
                        this._lastSaveReadStep = this.stepCount;
                    }
                })
            );
        }
        if (gm.builtin_exists("file_text_open_read")) {
            this._hooks.push(
                gm.hook_builtin("file_text_open_read", (ctx) => {
                    if (ctx.args.length >= 1 && typeof ctx.args[0] === "string" && /save/i.test(ctx.args[0])) {
                        this._lastSaveReadStep = this.stepCount;
                    }
                })
            );
        }
        if (gm.builtin_exists("buffer_load")) {
            this._hooks.push(
                gm.hook_builtin("buffer_load", (ctx) => {
                    if (ctx.args.length >= 1 && typeof ctx.args[0] === "string" && /save/i.test(ctx.args[0])) {
                        this._lastSaveReadStep = this.stepCount;
                    }
                })
            );
        }

        // 5. Restart builtins: game_restart, room_restart, room_goto.
        if (gm.builtin_exists("game_restart")) {
            this._hooks.push(
                gm.hook_builtin("game_restart", () => {
                    this._pendingRoomTransition = true;
                    this._pendingRoomTransitionStep = this.stepCount;
                    this._restartPendingFromBuiltin = true;
                    this._signalRestart("game_restart", false, true);
                })
            );
        }
        if (gm.builtin_exists("room_restart")) {
            this._hooks.push(
                gm.hook_builtin("room_restart", () => {
                    this._pendingRoomTransition = true;
                    this._pendingRoomTransitionStep = this.stepCount;
                    this._restartPendingFromBuiltin = true;
                    this._signalRestart("room_restart", true, true);
                })
            );
        }
        if (gm.builtin_exists("room_goto")) {
            this._hooks.push(
                gm.hook_builtin("room_goto", (ctx) => {
                    const target = ctx.args.length > 0 ? ctx.args[0] : -1;
                    // room_goto defers the actual room switch until end-of-step; suppress
                    // startTrigger re-evaluation on the outgoing room until hook_room_start fires.
                    this._pendingRoomTransition = true;
                    this._pendingRoomTransitionStep = this.stepCount;
                    const sameRoom = (target === this.roomId);
                    const restartKeyActive = (this.stepCount - this._lastRestartKeyStep <= 1) || this._isRestartKeyDownNow();
                    const saveFileLoaded = (this.stepCount - this._lastSaveReadStep <= 1);
                    // Detect both dead/same-room reloads AND live R-key / save-load warps back to a pre-boss hub room.
                    if (this._deathEmittedThisLife || sameRoom || restartKeyActive || saveFileLoaded) {
                        this._restartPendingFromBuiltin = true;
                        const src = restartKeyActive ? "room_goto:restart_key"
                            : saveFileLoaded ? "room_goto:save_load"
                            : "room_goto";
                        this._signalRestart(src, sameRoom, true);
                    }
                })
            );
        }

        // 5. Room lifecycle hooks.
        this._hooks.push(
            gm.hook_room_end((roomId) => {
                this._emit("room_end", {
                    roomId,
                    roomName: getRoomName(roomId),
                    step: this.stepCount,
                });
            })
        );

        this._hooks.push(
            gm.hook_room_start((roomId) => {
                this.prevRoomId = this.roomId;
                this.prevRoomName = this.roomName;
                this.roomId = roomId;
                this.roomName = getRoomName(roomId);
                this.roomSpeed = getRoomSpeed();
                this._roomChangedAtStep = this.stepCount;
                this._pendingRoomTransition = false;
                this._saveImageState.clear();
                this._vanishCandidateStep = -1;

                // Re-entering the exact same room (or transitioning out of a dead state) acts as a restart.
                const reloadedSameRoom = (this.prevRoomId === roomId && this.prevRoomId >= 0);
                if ((reloadedSameRoom || this._deathEmittedThisLife) && !this._restartPendingFromBuiltin) {
                    this._signalRestart(reloadedSameRoom ? "room_reload" : "room_after_death");
                }
                this._restartPendingFromBuiltin = false;
                this._deathEmittedThisLife = false;

                // Refresh global death baseline on room start.
                const dc = this._readGlobalDeathCount();
                if (dc !== null) this._lastDeathGlobalValue = dc;

                this._emit("room_start", {
                    roomId: this.roomId,
                    roomName: this.roomName,
                    prevRoomId: this.prevRoomId,
                    prevRoomName: this.prevRoomName,
                    reloadedSameRoom,
                    step: this.stepCount,
                });
            })
        );

        // 6. Per-step polling for player position, global death counter fallback, vanish fallback, and save animation fallback.
        this._hooks.push(
            gm.hook_step_post(() => {
                this.stepCount += 1;
                this.roomSpeed = getRoomSpeed();

                // Update player position & alive tracking.
                const pid = this._findPlayerInstance();
                if (pid >= 0) {
                    const x = gm.variable_instance_get(pid, "x");
                    const y = gm.variable_instance_get(pid, "y");
                    if (typeof x === "number" && typeof y === "number") {
                        this.playerPos = { x, y };
                    }
                    this.playerAlive = true;
                    this._vanishCandidateStep = -1;
                } else if (this.playerAlive && !this._deathEmittedThisLife && this._roomChangedAtStep !== this.stepCount) {
                    // Delay vanish-death by 1 step so warp transitions that destroy player right before room_goto don't false-trigger.
                    if (this._vanishCandidateStep < 0) {
                        this._vanishCandidateStep = this.stepCount;
                    } else if (this.stepCount - this._vanishCandidateStep >= 1) {
                        this._signalDeath("player_vanished");
                    }
                }

                // Global death counter fallback (handles engines with custom death objects).
                const dc = this._readGlobalDeathCount();
                if (dc !== null) {
                    if (this._lastDeathGlobalValue !== null && dc > this._lastDeathGlobalValue) {
                        this._signalDeath("global_death");
                    }
                    this._lastDeathGlobalValue = dc;
                }

                // Save point image_index fallback (for engines that flip save sprite without ev_user0).
                if (this._saveObjs.length > 0 && this.stepCount - this._lastSaveStep >= 15) {
                    for (let i = 0; i < this._saveObjs.length; i++) {
                        const insts = gm.instance_list(this._saveObjs[i]);
                        for (let j = 0; j < insts.length; j++) {
                            const id = insts[j];
                            const img = gm.variable_instance_get(id, "image_index");
                            if (typeof img !== "number") continue;
                            const prev = this._saveImageState.get(id);
                            this._saveImageState.set(id, img);
                            if (prev !== undefined && prev < 0.5 && img >= 0.5) {
                                this._signalSave("save_sprite");
                            }
                        }
                    }
                }

                // Safety clear if a room_goto was invalid/cancelled and hook_room_start never fired.
                if (this._pendingRoomTransition && this.stepCount - this._pendingRoomTransitionStep > 5) {
                    this._pendingRoomTransition = false;
                }

                this._emit("step", {
                    step: this.stepCount,
                    dt: 1.0 / this.roomSpeed,
                    roomSpeed: this.roomSpeed,
                    roomId: this.roomId,
                    roomName: this.roomName,
                    playerAlive: this.playerAlive,
                    playerPos: this.playerPos,
                    roomTransitionPending: this._pendingRoomTransition,
                });
            })
        );
    }

    stop() {
        for (const h of this._hooks) {
            gm.hook_remove(h);
        }
        this._hooks = [];
    }
}
