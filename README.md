# Dusk Derby

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/j2xxx/dusk-derby/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/j2xxx/dusk-derby/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

A complete, original 3v3 arcade soccer game, built for make.fun's
"Make the best soccer game" bounty ($100 in USDC).
Entry: https://make.fun/bounty/best-soccer-game-20261207-1600

## The game

Ember FC vs Harbour City under the floodlights: 90 seconds, first to 3
goals, a draw goes to a penalty shootout (3 kicks each, then sudden
death). You control Rook, #9 — dribble, pass, charge a rising shot, tackle
the carrier, and switch to your teammate Ash when the play moves on.

**Originality:** the teams, players, art, sounds and rules are original and
made for this game. The pitch, kits and crowd are drawn live on canvas;
the sounds are synthesized with WebAudio. Nothing is copied from a
commercial game.

## How to play

- **WASD** move · **Mouse** aim · hold **Left click** to charge a shot, release to shoot
- **Space** pass to the teammate in your aim direction
- **E** tackle (steals the ball, stuns the carrier)
- **Q** switch between Rook and Ash
- **Shift** sprint — it drains stamina; exhausted means no sprint until you recover
- **P** pause · **M** mute · **H** help · **F2** director panel — dev only, needs `?dev=1` (moment triggers, freeze, time scale, replay scrub)

A goal triggers 0.25x slow-motion replay from a 4-second ring buffer.
The tutorial teaches one move at a time, gated on you actually doing the
previous one, and never repeats itself.

## What's in the screenshots

1. `1-strike.jpg` — the charged strike (cover): Rook at the shooting spot, charge ring full, dotted aim arc to the centre of the goal, the keeper set in the mouth, 0–0, 1:28.
2. `2-kickoff.jpg` — kickoff: the full pitch, both teams in formation, the ball on the centre spot, clock 1:30.
3. `3-save.jpg` — the save: Tide (Harbour keeper) gets a glove to Rook's central shot at the away goal, SAVED! banner, the ball deflecting off the keeper, 0–0, 1:28.
4. `4-goal.jpg` — the goal in slow motion: Rook's second shot beats the keeper, GOAL! banner, Ember leading 1–0, REPLAY · 0.25x badge in the corner, camera behind the goal.

All four are frames from a single real simulated match (seed 20261207, one page load, one run). The in-game capture driver (`?capture=1`) freezes the live sim at kickoff, strike, save and goal; nothing is posed and no state is hand-written — clock, score and positions are the sim's own, so they agree across the four frames. The `DUSK DERBY` title ribbon is a real HUD element: it shows for the first ~3 seconds of match time (visible on kickoff, strike and save) and fades out before the goal.

Dev tools: the F2 director panel is gated behind `?dev=1` and off by default. Its `triggerGoal`/`triggerSave` hooks hand-write state for debugging; they are never called by the `?capture=1` driver, and the submitted frames come only from the real sim. The `__dusk.setBall`/`setClock` playtest helpers are likewise dev-only (`?dev=1`) and never called by the capture driver.

## Run it

```sh
node serve.ts        # serves game/ on http://localhost:8080
```

Open `game/index.html` in desktop Chrome (served over HTTP) and play — no
network request, no build step. Or hand it in:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts   # writes out/dossier.json
```

## Files

- `main.ts` — the entry program: copies `game/` and `screenshots/` to the
  output dir and writes `dossier.json` with the vendored make.fun library.
- `game/index.html`, `game/style.css` — the page and the flat floodlit look.
- `game/main.js` — boot, fixed-timestep loop, state machine, penalties, tutorial.
- `game/config.js` — teams, pitch, rules and camera presets as data.
- `game/physics.js` — circle bodies, friction, walls, net catch, goal-line detection.
- `game/ai.js` — one shared outfield policy, one keeper policy.
- `game/match.js` — clock, score, kickoff resets, penalty shootout.
- `game/render.js` — the broadcast canvas: pitch, crowd, players, HUD.
- `game/camera.js` — follow + clamp + zoom presets + trauma shake.
- `game/replay.js` — the 4-second ring buffer behind slow motion.
- `game/director.js` — the F2 panel.
- `game/audio.js` — WebAudio synth: kick, pass, save, whistle, goal.
- `game/input.js` — named actions, edge reads, press buffering.
- `game/selfcheck.mjs` — assert-based checks (`node selfcheck.mjs`).
- `vendor/makefun-game.ts` — the kit's library, copied unchanged.
- `screenshots/` — 4 real renders of the game.
- `serve.ts` — a tiny static server for local playtesting (dev convenience).
