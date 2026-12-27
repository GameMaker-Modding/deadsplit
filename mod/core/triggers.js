// Declarative and scriptable trigger evaluators & progress reporters.
// Progress values follow DeadSplit's countdown convention: 1.0 (full / start) -> 0.0 (cleared / end).

import { getAssetIndex } from "../engine/iwanna_detector.js";

function clamp01(v) {
    if (!Number.isFinite(v)) return 1.0;
    if (v < 0.0) return 0.0;
    if (v > 1.0) return 1.0;
    return v;
}

export function readGameVar(spec) {
    if (!spec) return undefined;
    if (spec.global) {
        if (spec.index !== undefined) {
            return gm.variable_global_get(spec.global, spec.index);
        }
        return gm.variable_global_get(spec.global);
    }
    if (spec.builtin) {
        if (spec.index !== undefined) {
            return gm.variable_builtin_get(spec.builtin, spec.index);
        }
        return gm.variable_builtin_get(spec.builtin);
    }
    if (spec.object && spec.var) {
        const objIdx = getAssetIndex(spec.object);
        if (objIdx < 0) return undefined;
        const list = gm.instance_list(objIdx);
        if (list.length === 0) return undefined;
        const instId = list[spec.instanceIndex || 0];
        if (instId === undefined) return undefined;
        if (spec.index !== undefined) {
            return gm.variable_instance_get(instId, spec.var, spec.index);
        }
        return gm.variable_instance_get(instId, spec.var);
    }
    return undefined;
}

export function compareValue(actual, op, target) {
    if (actual === undefined || actual === null) return false;
    const mode = op || "==";
    const eps = 1e-4;
    if (typeof actual === "number" && typeof target === "number") {
        switch (mode) {
            case "==": return Math.abs(actual - target) <= eps;
            case "!=": return Math.abs(actual - target) > eps;
            case "<":  return actual < target - eps;
            case "<=": return actual <= target + eps;
            case ">":  return actual > target + eps;
            case ">=": return actual >= target - eps;
            default:   return Math.abs(actual - target) <= eps;
        }
    }
    switch (mode) {
        case "==": return actual === target;
        case "!=": return actual !== target;
        default:   return actual === target;
    }
}

export function matchesRoom(roomSpec, roomName, roomId) {
    if (typeof roomSpec === "number") return roomId === roomSpec;
    if (typeof roomSpec === "string") return roomName === roomSpec;
    return false;
}

export function matchesArea(area, roomName, roomId, playerPos) {
    if (!area) return false;
    if (Array.isArray(area)) {
        return area.some((a) => matchesArea(a, roomName, roomId, playerPos));
    }
    if (!matchesRoom(area.room, roomName, roomId)) return false;
    if (area.left !== undefined || area.right !== undefined || area.top !== undefined || area.bottom !== undefined) {
        if (!playerPos) return false;
        if (area.left !== undefined && playerPos.x < area.left) return false;
        if (area.right !== undefined && playerPos.x > area.right) return false;
        if (area.top !== undefined && playerPos.y < area.top) return false;
        if (area.bottom !== undefined && playerPos.y > area.bottom) return false;
    }
    return true;
}

// Evaluates a single declarative trigger (with optional delay handled by DelayTriggerWrapper).
export function evaluateTriggerCondition(trig, ctx) {
    if (!trig) return false;
    if (typeof trig === "function") {
        return !!trig(ctx);
    }

    switch (trig.type) {
        case "room": {
            if (Array.isArray(trig.rooms)) {
                return trig.rooms.some((r) => matchesRoom(r, ctx.roomName, ctx.roomId));
            }
            return matchesRoom(trig.room, ctx.roomName, ctx.roomId);
        }
        case "roomNot": {
            const list = Array.isArray(trig.rooms) ? trig.rooms : [trig.room];
            return !list.some((r) => matchesRoom(r, ctx.roomName, ctx.roomId));
        }
        case "bossStart":
            return ctx.bossRunning && ctx.bossTime >= (trig.delay || 0);
        case "parentStart":
            return ctx.parentActive && ctx.parentTime >= (trig.delay || 0);
        case "prevAttackEnd":
            return ctx.prevSiblingFinished;
        case "attackEnd":
            return ctx.isAttackFinished(trig.attack || trig.attackName);
        case "bossTime":
            return ctx.bossTime >= (trig.time ?? trig.at ?? 0);
        case "attackTime":
            return ctx.attackTime >= (trig.duration ?? trig.time ?? 0);
        case "timeline": {
            const pos = readGameVar({ object: trig.object, var: "timeline_position" });
            if (typeof pos !== "number") return false;
            return compareValue(pos, trig.op || ">=", trig.position ?? trig.value ?? 0);
        }
        case "var": {
            const val = readGameVar(trig);
            if (trig.excludeValue !== undefined) {
                return val !== undefined && !compareValue(val, "==", trig.excludeValue);
            }
            return compareValue(val, trig.op || "==", trig.value);
        }
        case "objectExists": {
            const idx = getAssetIndex(trig.object);
            return idx >= 0 && gm.instance_list(idx).length > 0;
        }
        case "objectMissing": {
            const idx = getAssetIndex(trig.object);
            return idx < 0 || gm.instance_list(idx).length === 0;
        }
        case "save":
            return ctx.savedThisStep;
        case "restart":
            return ctx.restartedThisStep;
        case "all":
        case "both": {
            const items = trig.triggers || [];
            return items.length > 0 && items.every((t) => evaluateTriggerCondition(t, ctx));
        }
        case "any": {
            const items = trig.triggers || [];
            return items.some((t) => evaluateTriggerCondition(t, ctx));
        }
        case "custom":
            return typeof trig.fn === "function" ? !!trig.fn(ctx) : false;
        default:
            return false;
    }
}

// Tracks optional `delay` (in seconds) on a trigger spec so delayed transitions work frame-accurately.
export class TriggerInstance {
    constructor(spec) {
        this.spec = spec;
        this.delay = (spec && typeof spec === "object" && typeof spec.delay === "number") ? spec.delay : 0;
        this._armedAt = null;
        this._fired = false;
    }

    reset() {
        this._armedAt = null;
        this._fired = false;
    }

    check(ctx) {
        if (!this.spec) return false;
        if (this.delay <= 0) {
            return evaluateTriggerCondition(this.spec, ctx);
        }
        if (this._armedAt === null) {
            if (evaluateTriggerCondition(this.spec, ctx)) {
                this._armedAt = ctx.clockTime;
            }
            return false;
        }
        return (ctx.clockTime - this._armedAt) >= this.delay;
    }
}

export function normalizeTriggerList(raw) {
    if (!raw) return [];
    const arr = Array.isArray(raw) ? raw : [raw];
    return arr.filter(Boolean).map((s) => new TriggerInstance(s));
}

// Progress reporters: return remaining ratio in [0.0, 1.0].
export function createProgressReporter(attackDef) {
    const p = attackDef.progress;
    const progressDelay = (p && p.delay !== undefined) ? p.delay : (attackDef.progressDelay || 0);
    const resolution = (p && p.resolution !== undefined) ? p.resolution : (attackDef.progressResolution || 0);

    function applyGranularity(fine) {
        if (resolution <= 0 || fine >= 1.0 || fine <= 0.0 || !Number.isFinite(fine)) {
            return clamp01(fine);
        }
        const step = 1.0 / resolution;
        return clamp01(Math.ceil(fine / step) * step);
    }

    if (typeof attackDef.customProgress === "function" || (p && p.type === "custom" && typeof p.fn === "function")) {
        const fn = typeof attackDef.customProgress === "function" ? attackDef.customProgress : p.fn;
        return {
            kind: (p && p.kind) || "time",
            onStart() {},
            getProgress(ctx) {
                try {
                    return clamp01(fn(ctx));
                } catch (_) {
                    return 1.0;
                }
            },
        };
    }

    if (p && p.type === "hp") {
        let maxHp = Number(p.startHp) || 0;
        const targetHp = Number(p.targetHp) || 0;
        return {
            kind: "hp",
            onStart() {
                if (p.startHp > 0) {
                    maxHp = p.startHp;
                } else {
                    const cur = readGameVar(p);
                    maxHp = (typeof cur === "number" && cur > targetHp) ? cur : 0;
                }
            },
            getProgress() {
                const cur = readGameVar(p);
                if (typeof cur !== "number") return maxHp > targetHp ? 0.0 : 1.0;
                if (maxHp <= targetHp && cur > targetHp) {
                    maxHp = cur;
                }
                if (maxHp <= targetHp) return 0.0;
                return clamp01((cur - targetHp) / (maxHp - targetHp));
            },
        };
    }

    if (p && p.type === "var") {
        const startVal = p.start;
        const endVal = p.end;
        let capturedStart = typeof startVal === "number" ? startVal : null;
        return {
            kind: p.barStyle || "time",
            onStart() {
                if (typeof startVal === "number") {
                    capturedStart = startVal;
                } else {
                    const cur = readGameVar(p);
                    capturedStart = typeof cur === "number" ? cur : null;
                }
            },
            getProgress() {
                const cur = readGameVar(p);
                if (typeof cur !== "number" || capturedStart === null || typeof endVal !== "number") return 1.0;
                const span = endVal - capturedStart;
                if (Math.abs(span) < 1e-6) return 0.0;
                const ratioDone = (cur - capturedStart) / span;
                return applyGranularity(1.0 - ratioDone);
            },
        };
    }

    if (p && p.type === "timeline") {
        const startPos = p.start;
        const endPos = p.end;
        let capturedStart = typeof startPos === "number" ? startPos : null;
        return {
            kind: "time",
            onStart() {
                if (typeof startPos === "number") {
                    capturedStart = startPos;
                } else {
                    const cur = readGameVar({ object: p.object, var: "timeline_position" });
                    capturedStart = typeof cur === "number" ? cur : 0;
                }
            },
            getProgress() {
                const cur = readGameVar({ object: p.object, var: "timeline_position" });
                if (typeof cur !== "number" || capturedStart === null || typeof endPos !== "number") return 1.0;
                const span = endPos - capturedStart;
                if (span <= 0) return 0.0;
                return applyGranularity(1.0 - (cur - capturedStart) / span);
            },
        };
    }

    // Time-based progress (either relative `duration` or boss-elapsed `end`).
    const duration = (p && p.duration !== undefined) ? p.duration : attackDef.duration;
    const endTime = (p && p.end !== undefined) ? p.end : attackDef.end;

    if (typeof duration === "number" && duration > 0) {
        const effectiveDur = Math.max(0.01, duration - progressDelay);
        return {
            kind: "time",
            onStart() {},
            getProgress(ctx) {
                const elapsed = ctx.attackTime - progressDelay;
                if (elapsed <= 0) return 1.0;
                return applyGranularity(1.0 - elapsed / effectiveDur);
            },
        };
    }

    if (typeof endTime === "number" && endTime > 0) {
        let effectiveDur = endTime;
        return {
            kind: "time",
            onStart(ctx) {
                effectiveDur = Math.max(0.01, (endTime - ctx.bossTime) - progressDelay);
            },
            getProgress(ctx) {
                const elapsed = ctx.attackTime - progressDelay;
                if (elapsed <= 0) return 1.0;
                return applyGranularity(1.0 - elapsed / effectiveDur);
            },
        };
    }

    // Full / indeterminate bar (remains at 1.0 until end trigger fires).
    return {
        kind: (p && p.barStyle) || "time",
        onStart() {},
        getProgress() {
            return 1.0;
        },
    };
}
