// Core DeadSplit boss & avoidance timeline engine.
// Pure logic decoupled from HUD rendering: emits structured snapshots for any UI / broadcaster.

import {
    createEmptyStats,
    recordDeath,
    recordPass,
} from "./stats.js";
import {
    createProgressReporter,
    matchesArea,
    normalizeTriggerList,
    readGameVar,
} from "./triggers.js";
import {
    hydrateBossStateFromStore,
    serializeBossStateToStore,
} from "./storage.js";

export const STATUS = {
    WAITING: "waiting",
    RECORDING: "recording",
    DEAD: "dead",
    PAUSED: "paused",
    CLEARED: "cleared",
};

const BABY_RAGE_WINDOW = 1.0;      // Seconds: deaths < 1s into run count as baby rage / ignore
const FROZEN_FADE_DURATION = 3.0;  // Seconds to fade red/PB death bar after restarting

function buildAttackTree(defs, parentNode, depth, flatList, parentKeyPrefix) {
    const nodes = [];
    for (let i = 0; i < defs.length; i++) {
        const def = defs[i];
        const id = flatList.length;
        const baseName = def.name || `Attack ${id + 1}`;
        const key = parentKeyPrefix ? `${parentKeyPrefix}/${baseName}` : baseName;
        const node = {
            id,
            key,
            name: baseName,
            displayName: def.displayName || baseName,
            icon: def.icon || null,
            depth,
            parentId: parentNode ? parentNode.id : -1,
            siblingIndex: i,
            childOrder: def.attackOrder || "sequential",
            repeatable: !!def.repeatable,
            hidden: !!def.hidden,
            def,
            children: [],

            // Triggers
            startTriggers: normalizeTriggerList(def.startTrigger || def.customStart),
            endTriggers: normalizeTriggerList(def.endTrigger || def.customEnd),
            pauseTriggers: normalizeTriggerList(def.pauseTrigger),
            abortTriggers: normalizeTriggerList(def.abortTrigger),
            progressReporter: createProgressReporter(def),

            // Persistent + session stats
            sessionStats: createEmptyStats(),
            totalStats: createEmptyStats(),
            sessionPB: 2.0,
            totalPB: 2.0,

            // Live run state
            hasStarted: false,
            hasFinished: false,
            startClock: 0,
            progressStatus: "none", // "none" | "current" | "frozen"
            currentProgress: 1.0,
            frozenAlpha: 0.0,
            frozenPBKind: "none",   // "none" | "session" | "total"
            finishedHighlight: false,
        };
        flatList.push(node);

        if (Array.isArray(def.children) && def.children.length > 0) {
            node.children = buildAttackTree(def.children, node, depth + 1, flatList, key);
        }
        nodes.push(node);
    }
    return nodes;
}

function createBossRuntime(bossDef, sourcePackDir) {
    const flatAttacks = [];
    const rootAttacks = buildAttackTree(bossDef.attacks || [], null, 0, flatAttacks, "");

    // Resolve default implicit sequential triggers (matching original DeadSplit XML behavior):
    // - First attack starts on boss start unless it has explicit startTrigger
    // - Subsequent sequential attacks start when previous sibling finishes unless explicit startTrigger
    // - Attacks with `end` finish when bossTime >= end; attacks with `duration` finish when attackTime >= duration
    function wireImplicitTriggers(siblings, parentOrder) {
        for (let i = 0; i < siblings.length; i++) {
            const node = siblings[i];
            const def = node.def;

            if (node.startTriggers.length === 0 && parentOrder === "sequential") {
                if (i === 0) {
                    node.startTriggers = normalizeTriggerList(
                        node.parentId >= 0 ? { type: "parentStart" } : { type: "bossStart" }
                    );
                } else {
                    node.startTriggers = normalizeTriggerList({ type: "prevAttackEnd" });
                }
            }

            if (node.endTriggers.length === 0) {
                if (typeof def.end === "number") {
                    node.endTriggers = normalizeTriggerList({ type: "bossTime", time: def.end });
                } else if (typeof def.duration === "number") {
                    node.endTriggers = normalizeTriggerList({ type: "attackTime", duration: def.duration });
                }
            }

            if (node.children.length > 0) {
                wireImplicitTriggers(node.children, node.childOrder);
            }
        }
    }
    wireImplicitTriggers(rootAttacks, bossDef.attackOrder || "sequential");

    return {
        id: bossDef.id || bossDef.name || "boss",
        name: bossDef.name || "Boss",
        def: bossDef,
        sourcePackDir: sourcePackDir || null,
        area: bossDef.area || null,
        resetFreezeTime: Number(bossDef.resetFreezeTime) || 0.0,
        attackOrder: bossDef.attackOrder || "sequential",
        clock: bossDef.clock || null,
        showTriggers: normalizeTriggerList(bossDef.showTrigger),
        startTriggers: normalizeTriggerList(bossDef.startTrigger || bossDef.customStart),
        endTriggers: normalizeTriggerList(bossDef.endTrigger || bossDef.customEnd),
        abortTriggers: normalizeTriggerList(bossDef.abortTrigger),
        rootAttacks,
        flatAttacks,
        sessionStats: createEmptyStats(),
        totalStats: createEmptyStats(),
    };
}

export class DeadSplitTimeline {
    constructor(settings, onToast) {
        this.settings = settings;
        this.onToast = onToast || (() => {});

        this.gameConfig = null;
        this.statsStore = null;
        this.saveStatsFn = null;

        this.bosses = [];
        this.activeBossIndex = -1;
        this.status = STATUS.WAITING;

        // High-precision step-based clock
        this.globalTime = 0.0;
        this.bossStartGlobalTime = 0.0;
        this.bossTime = 0.0;
        this.lastRestartGlobalTime = -100.0;
        this._clockOriginValue = null;

        // Expanded subsplit parent IDs
        this.openSubsplits = new Set();

        // Fallback (unconfigured room) survival + live split recorder state
        this.fallback = {
            roomName: "",
            roomId: -1,
            aliveTime: 0.0,
            bestTime: 0.0,
            sessionDeaths: 0,
            totalDeaths: 0,
            isAlive: false,
            recordedSplits: [], // [{ name, end }]
        };

        // Transient per-step event flags
        this._savedThisStep = false;
        this._restartedThisStep = false;
        this._awaitingRoomTransition = false;
        this._awaitingTransitionSteps = 0;
        this._dirtyStats = false;
    }

    loadGame(gameConfig, statsStore, saveStatsFn) {
        this.gameConfig = gameConfig;
        this.statsStore = statsStore;
        this.saveStatsFn = saveStatsFn;
        this.bosses = [];
        this.activeBossIndex = -1;
        this.status = STATUS.WAITING;
        this.openSubsplits.clear();

        if (gameConfig && Array.isArray(gameConfig.bosses) && gameConfig.bosses.length > 0) {
            for (const bdef of gameConfig.bosses) {
                const rt = createBossRuntime(bdef, gameConfig._packDir || null);
                hydrateBossStateFromStore(rt, statsStore);
                this.bosses.push(rt);
            }
            this.activeBossIndex = 0;
        }
    }

    get activeBoss() {
        if (this.activeBossIndex < 0 || this.activeBossIndex >= this.bosses.length) return null;
        return this.bosses[this.activeBossIndex];
    }

    hasConfiguredBoss() {
        return this.activeBoss !== null;
    }

    selectBoss(index) {
        if (this.bosses.length === 0) return;
        const next = ((index % this.bosses.length) + this.bosses.length) % this.bosses.length;
        if (next === this.activeBossIndex) return;
        if (this.status === STATUS.RECORDING) {
            this.undoRun(true);
        }
        this.activeBossIndex = next;
        this.status = STATUS.WAITING;
        this.openSubsplits.clear();
        this._resetBossRunVisuals(this.activeBoss);
    }

    cycleBoss(delta) {
        if (this.bosses.length <= 1) return;
        this.selectBoss(this.activeBossIndex + delta);
        this.onToast(`Boss: ${this.activeBoss.name}`);
    }

    togglePause() {
        if (!this.activeBoss) return;
        if (this.status === STATUS.PAUSED) {
            this.status = STATUS.WAITING;
            this.onToast("Tracking resumed");
        } else {
            this.undoRun(true);
            this.status = STATUS.PAUSED;
            this.onToast("Tracking paused");
        }
    }

    undoRun(silent = false) {
        const boss = this.activeBoss;
        if (!boss) return;
        this._resetBossRunVisuals(boss);
        this.status = STATUS.WAITING;
        if (!silent) {
            this.onToast("Run cancelled (no death recorded)");
        }
    }

    resetSession() {
        const boss = this.activeBoss;
        if (boss) {
            boss.sessionStats = createEmptyStats();
            for (const atk of boss.flatAttacks) {
                atk.sessionStats = createEmptyStats();
                atk.sessionPB = 2.0;
            }
            this._resetBossRunVisuals(boss);
            this.status = STATUS.WAITING;
            this.onToast(`Session reset: ${boss.name}`);
        } else {
            this.fallback.sessionDeaths = 0;
            this.fallback.bestTime = 0;
            this.fallback.recordedSplits = [];
            this.onToast("Room session reset");
        }
    }

    // Live split recording for unconfigured rooms (F11 to mark, Shift+F11 to export).
    markFallbackSplit() {
        if (this.fallback.aliveTime <= 0.1) {
            this.onToast("Enter a room and survive first to mark a split");
            return null;
        }
        const t = Math.round(this.fallback.aliveTime * 10) / 10;
        const list = this.fallback.recordedSplits;
        if (list.length > 0 && t <= list[list.length - 1].end + 0.2) {
            this.onToast("Split too close to previous mark");
            return null;
        }
        const idx = list.length + 1;
        const entry = { name: `Attack ${idx}`, end: t };
        list.push(entry);
        this.onToast(`Marked Split #${idx} @ ${t.toFixed(1)}s`);
        return entry;
    }

    buildRecordedConfigExport(exeName) {
        const splits = this.fallback.recordedSplits;
        if (!this.fallback.roomName || splits.length === 0) return null;
        const cleanExe = String(exeName || "custom_game").replace(/\.exe$/i, "");
        const slug = `${cleanExe}_${this.fallback.roomName}`.replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
        return {
            slug,
            config: {
                id: slug,
                title: cleanExe,
                match: {
                    assets: [this.fallback.roomName],
                    exeNames: exeName ? [exeName] : [],
                },
                bosses: [
                    {
                        id: this.fallback.roomName,
                        name: this.fallback.roomName,
                        startTrigger: { type: "room", room: this.fallback.roomName },
                        abortTrigger: { type: "roomNot", room: this.fallback.roomName },
                        attacks: splits.map((s) => ({
                            name: s.name,
                            end: s.end,
                        })),
                    },
                ],
            },
        };
    }

    _persistStats() {
        if (!this._dirtyStats || !this.activeBoss || !this.statsStore || !this.saveStatsFn) return;
        serializeBossStateToStore(this.activeBoss, this.statsStore);
        this.saveStatsFn(this.statsStore);
        this._dirtyStats = false;
    }

    _resetBossRunVisuals(boss) {
        if (!boss) return;
        for (const atk of boss.flatAttacks) {
            atk.hasStarted = false;
            atk.hasFinished = false;
            atk.progressStatus = "none";
            atk.currentProgress = 1.0;
            atk.frozenAlpha = 0.0;
            atk.frozenPBKind = "none";
            atk.finishedHighlight = false;
            for (const t of atk.startTriggers) t.reset();
            for (const t of atk.endTriggers) t.reset();
            for (const t of atk.pauseTriggers) t.reset();
            for (const t of atk.abortTriggers) t.reset();
        }
        for (const t of boss.endTriggers) t.reset();
        for (const t of boss.abortTriggers) t.reset();
    }

    _isAttackActive(atk) {
        return atk.hasStarted && !atk.hasFinished;
    }

    _makeEvalContext(ev, atk) {
        const boss = this.activeBoss;
        const self = this;
        const parentNode = (atk && atk.parentId >= 0) ? boss.flatAttacks[atk.parentId] : null;
        let prevSiblingFinished = false;
        if (atk && atk.siblingIndex > 0) {
            const sibs = parentNode ? parentNode.children : boss.rootAttacks;
            prevSiblingFinished = sibs[atk.siblingIndex - 1].hasFinished;
        }
        return {
            roomId: ev.roomId,
            roomName: ev.roomName,
            playerPos: ev.playerPos,
            playerAlive: ev.playerAlive,
            bossRunning: this.status === STATUS.RECORDING,
            bossTime: this.bossTime,
            clockTime: this.globalTime,
            attackTime: atk && atk.hasStarted ? Math.max(0, this.bossTime - atk.startClock) : 0,
            parentActive: parentNode ? this._isAttackActive(parentNode) : false,
            parentTime: (parentNode && parentNode.hasStarted) ? Math.max(0, this.bossTime - parentNode.startClock) : 0,
            prevSiblingFinished,
            savedThisStep: this._savedThisStep,
            restartedThisStep: this._restartedThisStep,
            isAttackFinished(nameOrKey) {
                if (!boss) return false;
                for (const a of boss.flatAttacks) {
                    if (a.name === nameOrKey || a.key === nameOrKey) return a.hasFinished;
                }
                return false;
            },
            readVar: readGameVar,
        };
    }

    _updateBossClock(dt) {
        const boss = this.activeBoss;
        if (!boss || !boss.clock) {
            this.bossTime += dt;
            return;
        }
        const clk = boss.clock;
        if (clk.type === "timeline") {
            const pos = readGameVar({ object: clk.object, var: "timeline_position" });
            const tSpd = readGameVar({ object: clk.object, var: "timeline_speed" });
            if (typeof pos === "number") {
                if (this._clockOriginValue === null) this._clockOriginValue = pos;
                const stepsPerSec = clk.stepsPerSecond || (typeof tSpd === "number" && tSpd > 0 ? tSpd * (clk.roomSpeed || 50) : 50);
                if (stepsPerSec > 0) {
                    this.bossTime = Math.max(0, (pos - this._clockOriginValue) / stepsPerSec);
                    return;
                }
            }
        } else if (clk.type === "var") {
            const val = readGameVar(clk);
            if (typeof val === "number") {
                if (this._clockOriginValue === null) this._clockOriginValue = val;
                this.bossTime = Math.max(0, (val - this._clockOriginValue) * (clk.scale || 1));
                return;
            }
        }
        this.bossTime += dt;
    }

    _startBoss(ev) {
        const boss = this.activeBoss;
        if (!boss) return;
        this._resetBossRunVisuals(boss);
        this.bossStartGlobalTime = this.globalTime;
        this.bossTime = 0.0;
        this._clockOriginValue = null;
        this.status = STATUS.RECORDING;
        // Immediately evaluate attacks that start on BossStart at t=0.
        this._evaluateAttacks(ev, 0);
    }

    _startAttack(atk, ev) {
        if (this._isAttackActive(atk)) return;
        if (atk.hasStarted && !atk.repeatable) return;
        const boss = this.activeBoss;
        if (atk.parentId >= 0) {
            const parent = boss.flatAttacks[atk.parentId];
            if (!this._isAttackActive(parent)) return;
        }

        atk.hasStarted = true;
        atk.hasFinished = false;
        atk.startClock = this.bossTime;
        atk.progressStatus = "current";
        atk.currentProgress = 1.0;
        atk.frozenAlpha = 0.0;
        atk.frozenPBKind = "none";
        for (const t of atk.endTriggers) t.reset();
        for (const t of atk.pauseTriggers) t.reset();
        for (const t of atk.abortTriggers) t.reset();

        const ctx = this._makeEvalContext(ev, atk);
        atk.progressReporter.onStart(ctx);

        // Auto-open subsplit hierarchy for active attack.
        if (this.settings.useSubsplits) {
            this.openSubsplits.clear();
            let cur = atk;
            while (cur) {
                if (cur.children.length > 0) this.openSubsplits.add(cur.id);
                cur = cur.parentId >= 0 ? boss.flatAttacks[cur.parentId] : null;
            }
        }
    }

    _finishAttack(atk, isPause = false) {
        if (!this._isAttackActive(atk)) return;
        const boss = this.activeBoss;
        atk.hasFinished = true;
        atk.progressStatus = "none";
        atk.currentProgress = 0.0;

        recordPass(atk.sessionStats);
        recordPass(atk.totalStats);
        if (!isPause) {
            atk.sessionPB = 0.0;
            atk.totalPB = 0.0;
        }

        const parentOrder = atk.parentId >= 0 ? boss.flatAttacks[atk.parentId].childOrder : boss.attackOrder;
        if (parentOrder === "random") {
            atk.finishedHighlight = true;
        }

        for (const child of atk.children) {
            if (this._isAttackActive(child)) {
                this._finishAttack(child, isPause);
            }
        }
        this._dirtyStats = true;
    }

    _abortAttack(atk) {
        if (!this._isAttackActive(atk)) return;
        atk.hasStarted = false;
        atk.hasFinished = false;
        atk.progressStatus = "none";
        atk.currentProgress = 1.0;
        for (const child of atk.children) {
            this._abortAttack(child);
        }
    }

    _clearBoss() {
        const boss = this.activeBoss;
        if (!boss || this.status !== STATUS.RECORDING) return;

        for (const atk of boss.rootAttacks) {
            if (this._isAttackActive(atk)) {
                this._finishAttack(atk, false);
            }
        }
        for (const atk of boss.flatAttacks) {
            atk.sessionPB = 0.0;
            atk.totalPB = 0.0;
            atk.progressStatus = "none";
            atk.finishedHighlight = false;
        }

        recordPass(boss.sessionStats);
        recordPass(boss.totalStats);
        this.status = STATUS.CLEARED;
        this._dirtyStats = true;
        this._persistStats();
        this.onToast(`CLEAR! ${boss.name}`);
    }

    _freezeAndRecordDeath() {
        const boss = this.activeBoss;
        if (!boss || this.status !== STATUS.RECORDING) return;

        // Ignore ultra-early baby rage (< 1.0s since boss start).
        if (this.bossTime < BABY_RAGE_WINDOW) {
            this.undoRun(true);
            return;
        }

        let anyActive = false;
        let hitTotalPB = false;
        for (const atk of boss.flatAttacks) {
            if (!this._isAttackActive(atk)) continue;
            anyActive = true;
            recordDeath(atk.sessionStats);
            recordDeath(atk.totalStats);

            atk.progressStatus = "frozen";
            atk.frozenAlpha = 1.0;
            atk.frozenPBKind = "none";
            if (atk.sessionPB >= atk.currentProgress) {
                atk.sessionPB = atk.currentProgress;
                atk.frozenPBKind = "session";
            }
            if (atk.totalPB >= atk.currentProgress) {
                atk.totalPB = atk.currentProgress;
                atk.frozenPBKind = "total";
                hitTotalPB = true;
            }
            atk.hasFinished = true;
        }

        if (anyActive) {
            recordDeath(boss.sessionStats);
            recordDeath(boss.totalStats);
            this._dirtyStats = true;
            this._persistStats();
        }
        this.status = STATUS.DEAD;
        if (hitTotalPB) {
            this.onToast("New PB!");
        }
    }

    _evaluateAttacks(ev, dt) {
        const boss = this.activeBoss;
        if (!boss || this.status !== STATUS.RECORDING) return;

        // 1. Check boss-level clear/abort triggers first.
        const bossCtx = this._makeEvalContext(ev, null);
        for (const trig of boss.endTriggers) {
            if (trig.check(bossCtx)) {
                this._clearBoss();
                return;
            }
        }
        for (const trig of boss.abortTriggers) {
            if (trig.check(bossCtx)) {
                this.undoRun(true);
                return;
            }
        }

        // 2. Accumulate time & progress on active attacks, then check finish/pause/abort triggers.
        if (dt > 0) {
            boss.sessionStats.time += dt;
            boss.totalStats.time += dt;
        }

        for (const atk of boss.flatAttacks) {
            if (!this._isAttackActive(atk)) continue;
            if (dt > 0) {
                atk.sessionStats.time += dt;
                atk.totalStats.time += dt;
            }
            const ctx = this._makeEvalContext(ev, atk);
            atk.currentProgress = atk.progressReporter.getProgress(ctx);

            let ended = false;
            for (const trig of atk.abortTriggers) {
                if (trig.check(ctx)) {
                    this._abortAttack(atk);
                    ended = true;
                    break;
                }
            }
            if (ended) continue;

            for (const trig of atk.pauseTriggers) {
                if (trig.check(ctx)) {
                    this._finishAttack(atk, true);
                    ended = true;
                    break;
                }
            }
            if (ended) continue;

            for (const trig of atk.endTriggers) {
                if (trig.check(ctx)) {
                    this._finishAttack(atk, false);
                    ended = true;
                    break;
                }
            }
        }

        // 3. Start any newly triggered attacks (run up to 2 passes for chained immediate transitions).
        for (let pass = 0; pass < 2; pass++) {
            let startedAny = false;
            for (const atk of boss.flatAttacks) {
                if (this._isAttackActive(atk)) continue;
                if (atk.hasStarted && !atk.repeatable) continue;
                if (atk.parentId >= 0 && !this._isAttackActive(boss.flatAttacks[atk.parentId])) continue;

                const ctx = this._makeEvalContext(ev, atk);
                for (const trig of atk.startTriggers) {
                    if (trig.check(ctx)) {
                        this._startAttack(atk, ev);
                        startedAny = true;
                        break;
                    }
                }
            }
            if (!startedAny) break;
        }

        // 4. If no explicit boss endTrigger was defined and ALL top-level attacks are finished -> boss clear!
        if (boss.endTriggers.length === 0 && boss.rootAttacks.length > 0) {
            const allDone = boss.rootAttacks.every((a) => a.hasFinished);
            if (allDone) {
                this._clearBoss();
            }
        }
    }

    _autoDetectBossSelection(ev) {
        if (this.status === STATUS.RECORDING || this.bosses.length <= 1) return;
        for (let i = 0; i < this.bosses.length; i++) {
            const b = this.bosses[i];
            if (b.area && matchesArea(b.area, ev.roomName, ev.roomId, ev.playerPos)) {
                if (i !== this.activeBossIndex) this.selectBoss(i);
                return;
            }
            const ctx = {
                roomId: ev.roomId,
                roomName: ev.roomName,
                playerPos: ev.playerPos,
                playerAlive: ev.playerAlive,
                bossRunning: false,
                bossTime: 0,
                clockTime: this.globalTime,
                attackTime: 0,
                parentActive: false,
                prevSiblingFinished: false,
                savedThisStep: this._savedThisStep,
                restartedThisStep: this._restartedThisStep,
                isAttackFinished: () => false,
                readVar: readGameVar,
            };
            const checkList = b.showTriggers.length > 0 ? b.showTriggers : b.startTriggers;
            for (const trig of checkList) {
                if (trig.check(ctx)) {
                    if (i !== this.activeBossIndex) this.selectBoss(i);
                    return;
                }
            }
        }
    }

    // ---- Events from IWannaDetector ----

    onRoomStart(ev) {
        this._awaitingRoomTransition = false;
        this._awaitingTransitionSteps = 0;

        // Fallback room tracker update
        if (ev.roomName !== this.fallback.roomName) {
            this.fallback.roomName = ev.roomName;
            this.fallback.roomId = ev.roomId;
            this.fallback.aliveTime = 0;
            this.fallback.bestTime = 0;
            this.fallback.sessionDeaths = 0;
            this.fallback.recordedSplits = [];
        } else {
            this.fallback.aliveTime = 0;
        }
        this.fallback.isAlive = true;

        this._autoDetectBossSelection(ev);

        // Return to WAITING on room transitions after a clear or death so non-boss rooms stay clean.
        const boss = this.activeBoss;
        if (boss && (this.status === STATUS.CLEARED || this.status === STATUS.DEAD)) {
            this.status = STATUS.WAITING;
        }

        // Check immediate room-start trigger when WAITING.
        if (boss && this.status === STATUS.WAITING) {
            const ctx = this._makeEvalContext(ev, null);
            for (const trig of boss.startTriggers) {
                if (trig.check(ctx)) {
                    this._startBoss(ev);
                    break;
                }
            }
        }
    }

    onDeath(ev) {
        // Fallback tracker
        this.fallback.isAlive = false;
        this.fallback.sessionDeaths += 1;
        this.fallback.totalDeaths += 1;
        if (this.fallback.aliveTime > this.fallback.bestTime) {
            this.fallback.bestTime = this.fallback.aliveTime;
        }

        if (this.status === STATUS.RECORDING) {
            this._freezeAndRecordDeath();
        }
    }

    onRestart(ev) {
        this._restartedThisStep = true;
        this.lastRestartGlobalTime = this.globalTime;
        this.fallback.aliveTime = 0;
        this.fallback.isAlive = true;

        const boss = this.activeBoss;
        if (!boss || this.status === STATUS.PAUSED || this.status === STATUS.CLEARED) {
            return;
        }

        if (this.status === STATUS.RECORDING) {
            if (boss.resetFreezeTime > 0 && this.bossTime <= boss.resetFreezeTime && ev.sameRoom !== false) {
                // Inside resetFreezeTime on same-room reset: do not treat restart as death or cancel.
                return;
            }
            if (this.settings.treatRestartAsDeath) {
                this._freezeAndRecordDeath();
            } else {
                this.undoRun(true);
            }
        }

        this.status = STATUS.WAITING;
        if (ev && ev.pendingRoomTransition) {
            this._awaitingRoomTransition = true;
            this._awaitingTransitionSteps = 0;
        }
    }

    onSave() {
        this._savedThisStep = true;
    }

    onStep(ev) {
        const dt = ev.dt;
        this.globalTime += dt;

        // Fallback survival clock
        if (this.fallback.isAlive && ev.playerAlive) {
            this.fallback.aliveTime += dt;
            if (this.fallback.aliveTime > this.fallback.bestTime) {
                this.fallback.bestTime = this.fallback.aliveTime;
            }
        }

        const boss = this.activeBoss;
        if (boss) {
            // Fade any frozen death bars once not actively dead/recording.
            if (this.status === STATUS.WAITING) {
                for (const atk of boss.flatAttacks) {
                    if (atk.progressStatus === "frozen" && atk.frozenAlpha > 0) {
                        atk.frozenAlpha = Math.max(0, atk.frozenAlpha - dt / FROZEN_FADE_DURATION);
                        if (atk.frozenAlpha <= 0) {
                            atk.progressStatus = "none";
                        }
                    }
                }
            }

            if (this._awaitingRoomTransition) {
                this._awaitingTransitionSteps += 1;
                if (this._awaitingTransitionSteps > 5) {
                    this._awaitingRoomTransition = false;
                    this._awaitingTransitionSteps = 0;
                }
            }

            if (this.status === STATUS.WAITING) {
                if (!ev.roomTransitionPending && !this._awaitingRoomTransition) {
                    this._autoDetectBossSelection(ev);
                    const curBoss = this.activeBoss;
                    if (curBoss) {
                        const ctx = this._makeEvalContext(ev, null);
                        for (const trig of curBoss.startTriggers) {
                            if (trig.check(ctx)) {
                                this._startBoss(ev);
                                break;
                            }
                        }
                    }
                }
            } else if (this.status === STATUS.RECORDING) {
                this._updateBossClock(dt);
                this._evaluateAttacks(ev, dt);
            }
        }

        this._savedThisStep = false;
        this._restartedThisStep = false;
    }

    // Pure-data snapshot consumed by HUD renderer (and future external broadcasters).
    getSnapshot() {
        const boss = this.activeBoss;
        if (!boss) {
            return {
                mode: "fallback",
                status: this.fallback.isAlive ? STATUS.RECORDING : STATUS.DEAD,
                fallback: {
                    roomName: this.fallback.roomName || "(unknown)",
                    aliveTime: this.fallback.aliveTime,
                    bestTime: this.fallback.bestTime,
                    sessionDeaths: this.fallback.sessionDeaths,
                    totalDeaths: this.fallback.totalDeaths,
                    recordedSplits: this.fallback.recordedSplits,
                },
            };
        }

        const visibleRows = [];
        let activeRow = null;
        let frozenRow = null;

        const collectRows = (list) => {
            for (const atk of list) {
                const isSubExpanded = this.settings.useSubsplits && atk.children.length > 0 && this.openSubsplits.has(atk.id);
                const showParent = !(atk.hidden && isSubExpanded);
                if (showParent) {
                    visibleRows.push(atk);
                }
                if (atk.progressStatus === "current") {
                    activeRow = atk;
                } else if (atk.progressStatus === "frozen" && !frozenRow) {
                    frozenRow = atk;
                }
                if (isSubExpanded) {
                    collectRows(atk.children);
                }
            }
        };
        collectRows(boss.rootAttacks);

        return {
            mode: "boss",
            status: this.status,
            bossId: boss.id,
            bossName: boss.name,
            bossIndex: this.activeBossIndex,
            bossCount: this.bosses.length,
            sourcePackDir: boss.sourcePackDir,
            bossTime: this.bossTime,
            sessionStats: boss.sessionStats,
            totalStats: boss.totalStats,
            rows: visibleRows,
            activeRow: activeRow || frozenRow,
        };
    }
}
