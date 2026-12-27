// Statistics model and formatters matching DeadSplit semantics.

export function createEmptyStats() {
    return {
        deathCount: 0,
        passCount: 0,
        currentStreak: 0,
        maxStreak: 0,
        time: 0.0,
    };
}

export function cloneStats(src) {
    if (!src) return createEmptyStats();
    return {
        deathCount: Number(src.deathCount) || 0,
        passCount: Number(src.passCount) || 0,
        currentStreak: Number(src.currentStreak) || 0,
        maxStreak: Number(src.maxStreak) || 0,
        time: Number(src.time) || 0.0,
    };
}

export function recordDeath(stats) {
    stats.deathCount += 1;
    stats.currentStreak = 0;
}

export function recordPass(stats) {
    stats.passCount += 1;
    stats.currentStreak += 1;
    if (stats.currentStreak > stats.maxStreak) {
        stats.maxStreak = stats.currentStreak;
    }
}

export function formatPercentage(ratio) {
    if (!Number.isFinite(ratio)) return "--";
    if (ratio >= 1.0) return "100%";
    if (ratio <= 0.0) return "0%";
    const pct = Math.round(ratio * 100);
    if (pct <= 0) return "<1%";
    if (pct >= 100) return ">99%";
    return `${pct}%`;
}

export function formatSuccessRate(stats) {
    const tries = stats.deathCount + stats.passCount;
    if (tries <= 0) return "--";
    return formatPercentage(stats.passCount / tries);
}

export function formatGetCount(stats) {
    return String(stats.passCount + stats.deathCount);
}

export function formatGetRate(stats, rootStats) {
    const totalGets = rootStats.deathCount + rootStats.passCount;
    if (totalGets <= 0) return "--";
    const attackGets = stats.passCount + stats.deathCount;
    return formatPercentage(attackGets / totalGets);
}

export function formatCurrentStreak(stats) {
    if (stats.currentStreak < 2) return "";
    return `x${stats.currentStreak}`;
}

export function formatMaxStreak(stats) {
    return `x${stats.maxStreak}`;
}

export function formatDuration(seconds) {
    const total = Math.max(0, Math.floor(seconds || 0));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const secStr = secs < 10 ? `0${secs}` : String(secs);
    if (hrs > 0) {
        const minStr = mins < 10 ? `0${mins}` : String(mins);
        return `${hrs}:${minStr}:${secStr}`;
    }
    return `${mins}:${secStr}`;
}

export function formatTimePrecise(seconds) {
    const s = Math.max(0, Number(seconds) || 0);
    const mins = Math.floor(s / 60);
    const rem = s - mins * 60;
    const remStr = rem < 10 ? `0${rem.toFixed(1)}` : rem.toFixed(1);
    return `${mins}:${remStr}`;
}

export function formatStatField(field, stats, rootStats) {
    switch (field) {
        case "deathCount":
            return String(stats.deathCount);
        case "passCount":
            return String(stats.passCount);
        case "successRate":
            return formatSuccessRate(stats);
        case "getCount":
            return formatGetCount(stats);
        case "getRate":
            return formatGetRate(stats, rootStats);
        case "time":
            return formatDuration(stats.time);
        case "maxStreak":
            return formatMaxStreak(stats);
        default:
            return "";
    }
}
