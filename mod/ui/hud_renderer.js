// Dual-mode in-game HUD renderer for DeadSplit (Compact bar + Full split table).
// Renders inside GMML's hook_draw_gui using GMML Unicode fonts and native draw primitives.

import { getGuiSize } from "../engine/iwanna_detector.js";
import { STATUS } from "../core/timeline.js";
import {
    formatCurrentStreak,
    formatDuration,
    formatStatField,
    formatSuccessRate,
    formatTimePrecise,
} from "../core/stats.js";
import { COLORS, TABLE_VIEWS } from "./theme.js";

const HAS_GRADIENT_RECT = gm.builtin_exists("draw_rectangle_color");

function fillRect(x1, y1, x2, y2, color, alpha) {
    if (x2 <= x1 || y2 <= y1 || alpha <= 0) return;
    gml.draw_set_alpha(alpha);
    gml.draw_set_color(color);
    gml.draw_rectangle(x1, y1, x2, y2, false);
}

function fillGradientV(x1, y1, x2, y2, topColor, bottomColor, alpha) {
    if (x2 <= x1 || y2 <= y1 || alpha <= 0) return;
    gml.draw_set_alpha(alpha);
    if (HAS_GRADIENT_RECT) {
        gml.draw_rectangle_color(x1, y1, x2, y2, topColor, topColor, bottomColor, bottomColor, false);
    } else {
        gml.draw_set_color(topColor);
        gml.draw_rectangle(x1, y1, x2, y2, false);
    }
}

function strokeRect(x1, y1, x2, y2, color, alpha) {
    gml.draw_set_alpha(alpha);
    gml.draw_set_color(color);
    gml.draw_rectangle(x1, y1, x2, y2, true);
}

function drawTextShadow(x, y, text, color, alpha = 1.0) {
    if (!text) return;
    gml.draw_set_alpha(alpha * 0.78);
    gml.draw_set_color(COLORS.textShadow);
    gm.draw_text(x + 1, y + 1, text);
    gml.draw_set_alpha(alpha);
    gml.draw_set_color(color);
    gm.draw_text(x, y, text);
}

function statusColor(status) {
    switch (status) {
        case STATUS.RECORDING: return COLORS.statusRecording;
        case STATUS.DEAD:      return COLORS.statusDead;
        case STATUS.CLEARED:   return COLORS.statusCleared;
        case STATUS.PAUSED:    return COLORS.statusPaused;
        default:               return COLORS.statusWaiting;
    }
}

function statusLabel(status) {
    switch (status) {
        case STATUS.RECORDING: return "RUN";
        case STATUS.DEAD:      return "DEAD";
        case STATUS.CLEARED:   return "CLEAR";
        case STATUS.PAUSED:    return "PAUSE";
        default:               return "WAIT";
    }
}

function fitText(text, maxWidth) {
    if (!text || maxWidth <= 12) return "";
    if (gm.string_width(text) <= maxWidth) return text;
    let lo = 1;
    let hi = text.length;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (gm.string_width(text.slice(0, mid) + "..") <= maxWidth) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    return text.slice(0, lo) + "..";
}

export class HudRenderer {
    constructor(settings, iconCache) {
        this.settings = settings;
        this.iconCache = iconCache;

        const baseSize = Math.max(11, Math.min(22, Number(settings.fontSize) || 14));
        const fontName = settings.fontName || "Microsoft YaHei UI";
        this.fontTitle = gm.font_add(fontName, baseSize + 1, true);
        this.fontRow   = gm.font_add(fontName, baseSize, false);
        this.fontSmall = gm.font_add(fontName, Math.max(10, baseSize - 2), false);

        this._toastText = "";
        this._toastTimer = 0.0;
    }

    showToast(text, duration = 2.6) {
        this._toastText = String(text || "");
        this._toastTimer = duration;
    }

    tick(dt) {
        if (this._toastTimer > 0) {
            this._toastTimer = Math.max(0, this._toastTimer - dt);
        }
    }

    _resolveAnchor(panelW, panelH, guiW, guiH, marginX = 10, marginY = 10) {
        const anchor = this.settings.hudAnchor || "top_left";
        const x = anchor.endsWith("right") ? Math.max(marginX, guiW - panelW - marginX) : marginX;
        const y = anchor.startsWith("bottom") ? Math.max(marginY, guiH - panelH - marginY) : marginY;
        return { x: Math.round(x), y: Math.round(y) };
    }

    _drawProgressAndPB(row, x1, y1, x2, y2, baseAlpha) {
        const w = x2 - x1;
        if (w <= 2) return;

        if (this.settings.drawProgress && row.progressStatus !== "none") {
            const p = Math.max(0, Math.min(1, row.currentProgress));
            const fillW = Math.round(w * p);
            let topC = COLORS.timerTop;
            let botC = COLORS.timerBottom;
            let barAlpha = baseAlpha;

            if (row.progressStatus === "current") {
                if (row.progressReporter && row.progressReporter.kind === "hp") {
                    topC = COLORS.hpTop;
                    botC = COLORS.hpBottom;
                }
            } else if (row.progressStatus === "frozen") {
                barAlpha = baseAlpha * Math.max(0, Math.min(1, row.frozenAlpha));
                if (row.frozenPBKind === "total") {
                    topC = COLORS.totalPbTop;
                    botC = COLORS.totalPbBottom;
                } else if (row.frozenPBKind === "session") {
                    topC = COLORS.sessionPbTop;
                    botC = COLORS.sessionPbBottom;
                } else {
                    topC = COLORS.frozenTop;
                    botC = COLORS.frozenBottom;
                }
            }

            if (fillW > 0 && barAlpha > 0.01) {
                fillGradientV(x1, y1, x1 + fillW, y2, topC, botC, barAlpha);
            }
        }

        // PB vertical marks (matching DeadSplit: countdown bar 1.0 -> 0.0, so PB position is x1 + w * pb)
        if (this.settings.drawPbMarks && row.progressStatus !== "none") {
            const markAlpha = row.progressStatus === "frozen"
                ? Math.max(0, Math.min(1, row.frozenAlpha))
                : 0.95;

            if (row.sessionPB > 0.0 && row.sessionPB < 1.0) {
                const sx = Math.round(x1 + w * row.sessionPB);
                fillGradientV(sx - 1, y1, sx + 1, y2, COLORS.sessionPbTop, COLORS.sessionPbBottom, markAlpha);
            }
            if (row.totalPB > 0.0 && row.totalPB < 1.0) {
                const tx = Math.round(x1 + w * row.totalPB);
                fillGradientV(tx - 1, y1, tx + 2, y2, COLORS.totalPbTop, COLORS.totalPbBottom, markAlpha);
            }
        }
    }

    _renderFallback(snap, gui) {
        const fb = snap.fallback;
        const opacity = Math.max(0.35, Math.min(1.0, Number(this.settings.hudOpacity) || 0.82));
        const isFull = this.settings.hudMode === "full";
        if (!isFull) {
            // Single-row compact fallback bar (fits inside standard 32px top wall).
            const panelW = Math.min(224, gui.width - 12);
            const panelH = 24;
            const { x, y } = this._resolveAnchor(panelW, panelH, gui.width, gui.height, 6, 4);

            fillRect(x, y, x + panelW, y + panelH, COLORS.bgHeader, opacity);
            fillRect(x, y, x + 2, y + panelH, statusColor(snap.status), 0.95);
            strokeRect(x, y, x + panelW, y + panelH, COLORS.border, 0.85);

            gm.draw_set_font(this.fontSmall);
            gml.draw_set_valign(fa_middle);
            const rightStr = `${formatTimePrecise(fb.aliveTime)}  D:${fb.sessionDeaths}`;
            const rightW = gm.string_width(rightStr) + 12;
            gml.draw_set_halign(fa_right);
            drawTextShadow(x + panelW - 7, y + panelH * 0.5, rightStr, COLORS.statusRecording);

            gm.draw_set_font(this.fontRow);
            gml.draw_set_halign(fa_left);
            drawTextShadow(x + 8, y + panelH * 0.5, fitText(fb.roomName, Math.max(40, panelW - rightW - 10)), COLORS.text);
            return;
        }

        const panelW = 320;
        const headerH = 24;
        const bodyH = 24 + Math.min(fb.recordedSplits.length, 6) * 18 + 20;
        const panelH = headerH + bodyH;
        const { x, y } = this._resolveAnchor(panelW, panelH, gui.width, gui.height);

        fillRect(x, y, x + panelW, y + panelH, COLORS.bgHeader, opacity);
        strokeRect(x, y, x + panelW, y + panelH, COLORS.border, 0.85);

        // Status accent bar
        fillRect(x, y, x + 3, y + panelH, statusColor(snap.status), 0.95);

        gm.draw_set_font(this.fontTitle);
        gml.draw_set_halign(fa_left);
        gml.draw_set_valign(fa_middle);
        drawTextShadow(x + 10, y + 12, fitText(fb.roomName, panelW - 95), COLORS.text);

        gm.draw_set_font(this.fontSmall);
        gml.draw_set_halign(fa_right);
        drawTextShadow(x + panelW - 8, y + 12, formatTimePrecise(fb.aliveTime), COLORS.statusRecording);

        // Second line: Deaths + Best + Recorded splits
        const y2 = y + headerH + 10;
        gml.draw_set_halign(fa_left);
        drawTextShadow(
            x + 10,
            y2,
            `D:${fb.sessionDeaths}  Best:${formatTimePrecise(fb.bestTime)}`,
            COLORS.textMuted
        );
        gml.draw_set_halign(fa_right);
        const splitHint = fb.recordedSplits.length > 0
            ? `Splits:${fb.recordedSplits.length} (Shift+F11)`
            : "F11:Mark Split";
        drawTextShadow(x + panelW - 8, y2, splitHint, COLORS.textDim);

        let cy = y + headerH + 24;
        const visible = fb.recordedSplits.slice(-6);
        for (let i = 0; i < visible.length; i++) {
            const s = visible[i];
            fillRect(x + 1, cy, x + panelW - 1, cy + 18, (i % 2 === 0) ? COLORS.rowOdd : COLORS.rowEven, opacity * 0.9);
            gml.draw_set_halign(fa_left);
            drawTextShadow(x + 12, cy + 9, s.name, COLORS.text);
            gml.draw_set_halign(fa_right);
            drawTextShadow(x + panelW - 10, cy + 9, `${s.end.toFixed(1)}s`, COLORS.textMuted);
            cy += 18;
        }
        if (this.settings.showHotkeys) {
            gml.draw_set_halign(fa_left);
            drawTextShadow(x + 10, y + panelH - 10, "F6:Mode  F11:Mark  Shift+F11:Export  F12:Reload", COLORS.textDim);
        }
    }

    _renderCompactBoss(snap, gui) {
        const opacity = Math.max(0.35, Math.min(1.0, Number(this.settings.hudOpacity) || 0.82));
        // Minimal single-row bar sized to tuck cleanly inside a standard 32px top ceiling tile.
        const panelW = Math.min(224, gui.width - 12);
        const panelH = 24;
        const { x, y } = this._resolveAnchor(panelW, panelH, gui.width, gui.height, 6, 4);

        fillRect(x, y, x + panelW, y + panelH, COLORS.bgHeader, opacity);

        const row = snap.activeRow;
        if (row) {
            this._drawProgressAndPB(row, x + 1, y + 1, x + panelW - 1, y + panelH - 1, 0.88);
        }

        // Left status indicator stripe & crisp 1px border
        fillRect(x, y, x + 2, y + panelH, statusColor(snap.status), 0.95);
        strokeRect(x, y, x + panelW, y + panelH, COLORS.border, 0.85);

        // Icon + Attack name + streak + concise right stat
        let textX = x + 8;
        if (row && this.iconCache.draw(row.icon, snap.sourcePackDir, x + 5, y + 3, 18, 1.0)) {
            textX = x + 27;
        }

        const rightInfo = row
            ? `${row.totalStats.deathCount}D ${formatSuccessRate(row.totalStats)}`
            : statusLabel(snap.status);
        const titleStr = row ? row.displayName : snap.bossName;
        const streakStr = row ? formatCurrentStreak(row.totalStats) : "";

        gm.draw_set_font(this.fontSmall);
        const rightW = gm.string_width(rightInfo) + 12;
        const streakW = streakStr ? gm.string_width(streakStr) + 6 : 0;

        gm.draw_set_font(this.fontRow);
        gml.draw_set_valign(fa_middle);
        gml.draw_set_halign(fa_left);
        const maxNameW = Math.max(48, panelW - (textX - x) - rightW - streakW);
        const fittedName = fitText(titleStr, maxNameW);
        const fittedNameW = gm.string_width(fittedName);
        drawTextShadow(textX, y + panelH * 0.5, fittedName, COLORS.text);

        gm.draw_set_font(this.fontSmall);
        if (streakStr) {
            drawTextShadow(textX + fittedNameW + 6, y + panelH * 0.5, streakStr, COLORS.streak);
        }

        gml.draw_set_halign(fa_right);
        drawTextShadow(x + panelW - 7, y + panelH * 0.5, rightInfo, COLORS.text);
    }

    _renderFullBoss(snap, gui) {
        const opacity = Math.max(0.35, Math.min(1.0, Number(this.settings.hudOpacity) || 0.85));
        const viewIdx = ((Number(this.settings.viewIndex) || 0) % TABLE_VIEWS.length + TABLE_VIEWS.length) % TABLE_VIEWS.length;
        const view = TABLE_VIEWS[viewIdx];

        const cols = view.columns;
        const halfColsW = cols.reduce((acc, c) => acc + c.width, 0);
        const dataAreaW = halfColsW * 2 + 12; // Session + divider + Total
        const nameColW = 152;
        const iconColW = 28;
        const panelW = Math.min(gui.width - 20, iconColW + nameColW + dataAreaW + 12);

        const headerH = 42;
        const rowH = 24;
        const footerH = this.settings.showHotkeys ? 50 : 36;

        // Clamp visible row count so panel always fits cleanly inside the game window.
        const maxPanelH = Math.max(160, gui.height - 20);
        const maxVisibleRows = Math.max(3, Math.floor((maxPanelH - headerH - footerH) / rowH));
        const allRows = snap.rows;

        let startIdx = 0;
        if (allRows.length > maxVisibleRows) {
            const activeIdx = snap.activeRow ? allRows.indexOf(snap.activeRow) : 0;
            if (activeIdx >= 0) {
                startIdx = Math.max(0, Math.min(allRows.length - maxVisibleRows, activeIdx - Math.floor(maxVisibleRows / 2)));
            }
        }
        const visibleRows = allRows.slice(startIdx, startIdx + maxVisibleRows);
        const panelH = headerH + visibleRows.length * rowH + footerH;
        const { x, y } = this._resolveAnchor(panelW, panelH, gui.width, gui.height);

        const totalRight = x + panelW - 6;
        const sessionRight = totalRight - halfColsW - 10;
        const sepX = totalRight - halfColsW - 5;

        // Panel background
        fillRect(x, y, x + panelW, y + panelH, COLORS.bgHeader, opacity);

        // ---- Header ----
        fillRect(x, y, x + 3, y + headerH, statusColor(snap.status), 0.95);
        gm.draw_set_font(this.fontTitle);
        gml.draw_set_valign(fa_middle);
        gml.draw_set_halign(fa_left);

        const bossTitle = snap.bossCount > 1
            ? `${snap.bossName} (${snap.bossIndex + 1}/${snap.bossCount})`
            : snap.bossName;
        drawTextShadow(x + 10, y + 13, fitText(bossTitle, panelW - 76), COLORS.text);

        gm.draw_set_font(this.fontSmall);
        gml.draw_set_halign(fa_right);
        const statusStr = snap.status === STATUS.RECORDING
            ? formatTimePrecise(snap.bossTime)
            : statusLabel(snap.status);
        drawTextShadow(x + panelW - 8, y + 13, statusStr, statusColor(snap.status));

        // Sub-header: view title + Session / Total labels
        gml.draw_set_halign(fa_left);
        drawTextShadow(x + 10, y + 32, view.title, COLORS.textDim);

        gml.draw_set_halign(fa_right);
        drawTextShadow(sessionRight, y + 32, "Session", COLORS.textMuted);
        drawTextShadow(totalRight, y + 32, "Total", COLORS.textMuted);

        fillRect(x + 1, y + headerH - 1, x + panelW - 1, y + headerH, COLORS.activeSep, 0.95);

        // ---- Attack Rows ----
        let cy = y + headerH;
        for (let i = 0; i < visibleRows.length; i++) {
            const row = visibleRows[i];
            const rowBg = ((startIdx + i) % 2 === 0) ? COLORS.rowOdd : COLORS.rowEven;
            fillRect(x + 1, cy, x + panelW - 1, cy + rowH, rowBg, opacity * 0.94);

            // Progress bar & PB marks behind row text
            this._drawProgressAndPB(row, x + 1, cy, x + panelW - 1, cy + rowH - 1, 0.88);

            // Row separator
            fillRect(x + 1, cy + rowH - 1, x + panelW - 1, cy + rowH, COLORS.separator, 0.85);

            // Vertical divider between Session and Total columns
            fillRect(sepX, cy, sepX + 1, cy + rowH, COLORS.separator, 0.75);

            // Icon (indented slightly for child subsplits)
            const indent = Math.min(row.depth, 2) * 10;
            const iconX = x + 5 + indent;
            const iconBox = rowH - 4;
            this.iconCache.draw(row.icon, snap.sourcePackDir, iconX, cy + 2, iconBox, 1.0);

            // Attack name + Total Current Streak
            const nameX = iconX + iconBox + 5;
            gm.draw_set_font(this.fontRow);
            gml.draw_set_valign(fa_middle);
            gml.draw_set_halign(fa_left);

            const streakStr = formatCurrentStreak(row.totalStats);
            let streakW = 0;
            if (streakStr) {
                gm.draw_set_font(this.fontSmall);
                streakW = gm.string_width(streakStr) + 8;
                gm.draw_set_font(this.fontRow);
            }
            const availNameW = Math.max(40, (sessionRight - halfColsW) - nameX - streakW - 4);
            const nameColor = row.finishedHighlight ? COLORS.finishedAttack : COLORS.text;
            const fitted = fitText(row.displayName, availNameW);
            const fittedW = gm.string_width(fitted);
            drawTextShadow(nameX, cy + rowH * 0.5, fitted, nameColor);

            if (streakStr) {
                gm.draw_set_font(this.fontSmall);
                drawTextShadow(nameX + fittedW + 8, cy + rowH * 0.5, streakStr, COLORS.streak);
            }

            // Session & Total stat columns
            gm.draw_set_font(this.fontSmall);
            gml.draw_set_halign(fa_right);

            let sx = sessionRight;
            let tx = totalRight;
            for (let c = cols.length - 1; c >= 0; c--) {
                const col = cols[c];
                const sVal = formatStatField(col.field, row.sessionStats, snap.sessionStats);
                const tVal = formatStatField(col.field, row.totalStats, snap.totalStats);
                drawTextShadow(sx, cy + rowH * 0.5, sVal, COLORS.text);
                drawTextShadow(tx, cy + rowH * 0.5, tVal, COLORS.text);
                sx -= col.width;
                tx -= col.width;
            }

            cy += rowH;
        }

        // ---- Footer ----
        fillRect(x + 1, cy, x + panelW - 1, cy + 1, COLORS.activeSep, 0.95);
        fillRect(x + 1, cy + 1, x + panelW - 1, y + panelH - 1, COLORS.bgFooter, opacity);
        fillRect(sepX, cy + 1, sepX + 1, cy + 34, COLORS.separator, 0.75);

        gm.draw_set_font(this.fontSmall);
        gml.draw_set_valign(fa_middle);

        // Footer row 1: Total Deaths
        gml.draw_set_halign(fa_left);
        drawTextShadow(x + 10, cy + 10, "Total Deaths:", COLORS.textMuted);
        gml.draw_set_halign(fa_right);
        drawTextShadow(sessionRight, cy + 10, String(snap.sessionStats.deathCount), COLORS.text);
        drawTextShadow(totalRight, cy + 10, String(snap.totalStats.deathCount), COLORS.text);

        // Footer row 2: Total Time
        gml.draw_set_halign(fa_left);
        drawTextShadow(x + 10, cy + 25, "Total Time:", COLORS.textMuted);
        gml.draw_set_halign(fa_right);
        drawTextShadow(sessionRight, cy + 25, formatDuration(snap.sessionStats.time), COLORS.text);
        drawTextShadow(totalRight, cy + 25, formatDuration(snap.totalStats.time), COLORS.text);

        // Optional hotkey hint bar
        if (this.settings.showHotkeys) {
            gml.draw_set_halign(fa_left);
            const hint = snap.bossCount > 1
                ? "F6:Mode  F7:View  F8:Boss  F10:Pause"
                : "F6:Mode  F7:View  F10:Pause  F12:Reload";
            drawTextShadow(x + 10, cy + 41, hint, COLORS.textDim);
        }

        strokeRect(x, y, x + panelW, y + panelH, COLORS.border, 0.85);
    }

    _renderToast(gui) {
        if (this._toastTimer <= 0 || !this._toastText) return;
        const alpha = Math.min(1.0, this._toastTimer * 2.0);
        gm.draw_set_font(this.fontSmall);
        const tw = gm.string_width(this._toastText);
        const bw = tw + 20;
        const bh = 22;
        const bx = Math.round((gui.width - bw) * 0.5);
        const by = Math.max(8, gui.height - bh - 12);

        fillRect(bx, by, bx + bw, by + bh, COLORS.toastBg, 0.88 * alpha);
        strokeRect(bx, by, bx + bw, by + bh, COLORS.toastBorder, 0.9 * alpha);
        gml.draw_set_halign(fa_center);
        gml.draw_set_valign(fa_middle);
        drawTextShadow(bx + bw * 0.5, by + bh * 0.5, this._toastText, COLORS.text, alpha);
    }

    render(snap) {
        const gui = getGuiSize();
        if (this.settings.hudMode !== "hidden") {
            if (snap.mode === "fallback") {
                this._renderFallback(snap, gui);
            } else if (this.settings.hudMode === "compact") {
                // In compact mode, stay hidden when no boss is triggered (e.g. non-boss rooms / WAITING / PAUSED).
                const isTriggered =
                    snap.status === STATUS.RECORDING ||
                    snap.status === STATUS.DEAD ||
                    snap.status === STATUS.CLEARED;
                if (isTriggered) {
                    const showFull =
                        this.settings.autoExpandOnDeath &&
                        (snap.status === STATUS.DEAD || snap.status === STATUS.CLEARED);
                    if (showFull) {
                        this._renderFullBoss(snap, gui);
                    } else {
                        this._renderCompactBoss(snap, gui);
                    }
                }
            } else {
                this._renderFullBoss(snap, gui);
            }
        }
        this._renderToast(gui);
    }
}
