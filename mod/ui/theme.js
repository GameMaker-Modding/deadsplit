// Authentic DeadSplit visual theme (GameMaker BGR 24-bit colors) and stat table view definitions.

export function rgb(r, g, b) {
    return ((b & 0xFF) << 16) | ((g & 0xFF) << 8) | (r & 0xFF);
}

export const COLORS = {
    bgHeader:       rgb(12, 13, 18),
    bgFooter:       rgb(12, 13, 18),
    rowOdd:         rgb(15, 15, 15),
    rowEven:        rgb(23, 23, 23),
    border:         rgb(58, 64, 78),
    separator:      rgb(38, 40, 48),
    activeSep:      rgb(66, 72, 86),

    text:           rgb(242, 244, 248),
    textMuted:      rgb(162, 170, 184),
    textDim:        rgb(118, 126, 140),
    textShadow:     rgb(0, 0, 0),
    streak:         rgb(255, 190, 50),
    finishedAttack: rgb(72, 210, 118),

    timerTop:       rgb(39, 89, 190),
    timerBottom:    rgb(19, 47, 103),
    hpTop:          rgb(0, 145, 29),
    hpBottom:       rgb(0, 84, 16),
    frozenTop:      rgb(147, 31, 30),
    frozenBottom:   rgb(81, 15, 16),

    sessionPbTop:    rgb(255, 255, 255),
    sessionPbBottom: rgb(159, 160, 161),
    totalPbTop:      rgb(255, 214, 1),
    totalPbBottom:   rgb(211, 107, 29),

    statusRecording: rgb(74, 168, 255),
    statusDead:      rgb(232, 72, 72),
    statusCleared:   rgb(64, 216, 116),
    statusWaiting:   rgb(190, 196, 208),
    statusPaused:    rgb(235, 185, 64),

    toastBg:        rgb(18, 24, 36),
    toastBorder:    rgb(92, 168, 255),
};

export const TABLE_VIEWS = [
    {
        id: "deaths_rate",
        title: "Deaths / Rate",
        columns: [
            { field: "deathCount", label: "D", width: 34 },
            { field: "successRate", label: "%", width: 42 },
        ],
    },
    {
        id: "get_count_rate",
        title: "Gets / Chance",
        columns: [
            { field: "getCount", label: "G", width: 34 },
            { field: "getRate", label: "%", width: 42 },
        ],
    },
    {
        id: "deaths",
        title: "Death Count",
        columns: [
            { field: "deathCount", label: "Deaths", width: 48 },
        ],
    },
    {
        id: "success_rate",
        title: "Success Rate",
        columns: [
            { field: "successRate", label: "Rate", width: 48 },
        ],
    },
    {
        id: "time",
        title: "Attack Time",
        columns: [
            { field: "time", label: "Time", width: 54 },
        ],
    },
    {
        id: "max_streak",
        title: "Max Streak",
        columns: [
            { field: "maxStreak", label: "Max", width: 44 },
        ],
    },
];
