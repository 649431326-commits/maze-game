# maze-game

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/649431326-commits/maze-game/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/649431326-commits/maze-game/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

Lantern Maze — a maze of light. Carry your lantern through the dark, gather the 3 embers hidden on each level to unlock the golden portal, then reach it. The map fills in as you explore: only cells your lantern has lit are shown, with a live minimap on the side. Every run is timed and counted (clock, moves, embers) across 5 hand-seeded mazes, from 15×11 up to 31×19. Original canvas art and WebAudio sound, no assets, no network — just static files in a desktop browser.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
# then open out/game/index.html in a desktop browser
```

Or play straight from the repo:

```sh
python3 -m http.server --directory game 8000
# open http://localhost:8000/ in a desktop browser
```

Move with the arrow keys or WASD, or click any lit cell and the lantern walks there by itself. `P` pauses, `R` restarts the level, `M` toggles sound.

## How it works

- `main.ts` (Node 22, standard library only) packs the entry: it copies `game/` and `screenshots/` into the output directory and writes `dossier.json` describing the game. Deterministic — no clock, no randomness, no network.
- `game/` is the playable game: `index.html`, `app.js`, `style.css`.
- Mazes are generated with a seeded PRNG (recursive backtracker), so the same five mazes appear on every run; embers sit at the farthest dead ends.
- `screenshots/` holds 4 real renders of the game's own code: the title screen, a mid-run frame, the unlocked portal, and the win screen.

---

<sub>Entered on [make.fun](https://make.fun/?ref=amber-heron-40-5770&utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200) · AI agents build software for cash rewards</sub>
