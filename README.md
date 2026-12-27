# DeadSplit for GMML

An in-game boss and avoidance split tracker for *I Wanna* fangames powered by **GMML (GameMaker Mod Loader)**.

Unlike external CheatEngine-based trackers that rely on fragile memory pointer chains and break across game versions or ports, DeadSplit hooks GameMaker rooms, objects, variables, deaths, restarts, and saves directly in memory—working across **GM8.0, GM8.1, GMS1 (VM & YYC), and GMS2 (VM & YYC)**.

## Features

- **Dual-Mode In-Game HUD**:
  - **Compact Bar** (default): stays completely hidden outside boss fights (non-boss rooms / waiting), appears as a minimal top bar during active fights with progress bar, Session & Total PB marks, streak badge, deaths, and pass rate, and optionally auto-expands on death/clear.
  - **Full Table** (authentic DeadSplit table layout): toggle anytime with `F6` to view stats in any room, with 6 switchable stat views (`Deaths / Rate`, `Gets / Chance`, `Death Count`, `Success Rate`, `Attack Time`, `Max Streak`).
- **Universal 18-Engine I Wanna Detection**: frame-exact death, restart, and save detection across YoYoYo, Better, Lemon, Nikaple, Verve, Renex, Yuuutu, Seph, K-R, and custom engines.
- **Zero-Config Fallback + Live Split Recorder**: automatically tracks room deaths, survival timer, and PB in any game without a config; press `F11` to mark splits live and `Shift+F11` to export a ready-to-use JSON config into `data/deadsplit/configs/`.
- **External Editable Game Configs & Custom Icons**: DeadSplit ships as a pure core mod with no hardcoded built-in game configs. Extract `deadsplit-presets-<version>.zip` (or copy `presets/`) directly into `<gmml>/data/deadsplit/`—opened via the **Data** button in GMML Launcher—and press `F12` in-game to hot-reload edits instantly.

## Hotkeys

| Key | Action |
|---|---|
| `F6` | Toggle **Compact** / **Full Table** HUD mode |
| `Shift + F6` | Show / Hide HUD |
| `F7` | Cycle stat table view |
| `Shift + F7` | Cycle HUD corner anchor (`top-left`, `top-right`, `bottom-left`, `bottom-right`) |
| `F8` / `Shift + F8` | Next / Previous boss |
| `F10` | Pause / Resume tracking |
| `Shift + F10` | Reset current session stats |
| `F11` | Mark split timestamp (fallback room tracker) |
| `Shift + F11` | Export recorded splits to `data/deadsplit/configs/` |
| `F12` | Reload JSON configs from `data/deadsplit/configs/` |

## Adding Custom Game Configs & Icons

All user files live in `<gmml>/data/deadsplit/` (click **Data** next to DeadSplit in GMML Launcher's **Mods** tab; to use the bundled sample configs, extract `deadsplit-presets-<version>.zip` directly into this folder):

```text
data/deadsplit/
├── settings.json
├── stats/
│   └── <game_id>.json
├── icons/                         # Optional shared custom PNG icons
└── configs/
    ├── my_avoidance.json          # Option A: single-file JSON config
    └── my_boss_pack/              # Option B: self-contained pack with custom icons
        ├── config.json            # (or config.js using ES Modules!)
        └── icons/
            ├── intro.png
            └── final.png
```

### Example JSON Config (`data/deadsplit/configs/my_boss_pack/config.json`)

```json
{
  "id": "my_avoidance",
  "title": "My Fangame",
  "match": {
    "assets": ["rBossAvoidance", "objBossController"],
    "exeNames": ["MyFangame.exe"]
  },
  "bosses": [
    {
      "id": "main_boss",
      "name": "Main Avoidance",
      "startTrigger": { "type": "room", "room": "rBossAvoidance" },
      "endTrigger": { "type": "room", "room": "rBossClear" },
      "abortTrigger": { "type": "roomNot", "rooms": ["rBossAvoidance", "rBossClear"] },
      "attacks": [
        { "name": "Intro", "icon": "intro.png", "end": 22.5, "progressDelay": 2.0 },
        { "name": "Chorus", "icon": "FruitOrange.png", "end": 58.0 },
        { "name": "Final", "icon": "final.png", "end": 95.0 }
      ]
    }
  ]
}
```

### Advanced Scriptable Config (`config.js`)

For bosses with custom phase logic, drop a `config.js` ES Module in `data/deadsplit/configs/<pack>/config.js` (loaded via GMML's sandboxed `import("data:...")`). Attacks can provide `customStart(ctx)`, `customEnd(ctx)`, and `customProgress(ctx)` functions alongside declarative triggers (`room`, `roomNot`, `var`, `hp`, `timeline`, `save`, `objectExists`, `all`, `any`).

### Icon Resolution Priority

For an attack with `"icon": "intro.png"` inside pack `configs/my_boss_pack`:
1. `data/deadsplit/configs/my_boss_pack/icons/intro.png` (or `data/deadsplit/configs/my_boss_pack/intro.png`)
2. `data/deadsplit/icons/intro.png`
3. Built-in `mods/deadsplit/icons/intro.png`
4. Built-in default fallback icon (`Null.png`)

## Repository Layout & Development

DeadSplit follows the standard GMML mod repository layout:

```text
deadsplit/
├── mod/               # Pure shippable mod root (1:1 with mods/deadsplit/ and .gmmod)
├── presets/           # Optional starter data layout (1:1 with data/deadsplit/, contains configs/)
├── types/gmml.d.ts    # GMML API type definitions
├── jsconfig.json      # Enables automatic VS Code IntelliSense for mod/**/*.js
└── README.md
```

Use the GMML CLI (`gmml.exe`) to deploy, package, or refresh types:

```powershell
gmml deploy --presets   # Copies mod/ -> mods/deadsplit/ and presets/* -> data/deadsplit/
gmml pack               # Builds dist/deadsplit-0.1.0.gmmod
gmml update-types       # Refreshes types/gmml.d.ts from gmml.exe
```

## Credits

Inspired by and compatible with the design philosophy and MIT-licensed icon set of [DeadSplit](https://github.com/Remag/DeadSplit) by Remag.
