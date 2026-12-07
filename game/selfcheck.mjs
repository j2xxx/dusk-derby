// Dusk Derby self-check: assert-based, no framework, no browser.
// Run:  node selfcheck.mjs        (from this directory)
// Exits 0 when every check passes, 1 with the first failure named.
import assert from 'node:assert/strict';
import { CONFIG } from './config.js';
import {
  STEP,
  createRandom,
  createPlayers,
  createBall,
  stepPhysics,
  shootBall,
  passBall,
  tryTackle,
} from './physics.js';
import { decideOutfielder, decideKeeper, perceive } from './ai.js';
import {
  createMatch,
  resetKickoff,
  onGoal,
  tickClock,
  startPenalties,
  recordPenaltyKick,
  updateStamina,
} from './match.js';
import { createCamera, stepCamera, viewTransform, scaleFor, presetFocus } from './camera.js';
import { createReplay, recordFrame, frameAt, snapshot } from './replay.js';

const P = CONFIG.pitch;
let checks = 0;
function check(name, fn) {
  fn();
  checks += 1;
  console.log(`ok: ${name}`);
}

function freshWorld(seed = 7) {
  const match = createMatch(seed);
  match.rng = createRandom(seed);
  return match;
}

check('fixed steps are deterministic: two runs end byte-identical', () => {
  const run = () => {
    const w = freshWorld(11);
    resetKickoff(w, null);
    w.phase = 'play';
    const moves = new Map();
    for (let i = 0; i < 120; i++) {
      for (const p of w.players) {
        perceive(w, p);
        moves.set(p.id, p.role === 'keeper' ? decideKeeper(w, p, STEP) : decideOutfielder(w, p, STEP));
      }
      stepPhysics(w, moves, STEP);
      w.events.length = 0;
    }
    return JSON.stringify([w.ball, w.players.map((p) => [p.x, p.y])]);
  };
  assert.equal(run(), run());
});

check('a full-charge shot from the box edge at the top corner scores', () => {
  const w = freshWorld();
  const striker = w.players.find((p) => p.id === 'home-striker');
  striker.x = 880;
  striker.y = 330;
  w.ball.owner = striker.id;
  striker.hasBall = true;
  w.ball.x = 905;
  w.ball.y = 330;
  shootBall(w, striker, P.w, P.h / 2 - 78, 1);
  let scored = false;
  for (let i = 0; i < 60; i++) {
    stepPhysics(w, new Map(), STEP);
    if (w.events.some((e) => e.type === 'goal' && e.team === 'home')) scored = true;
    w.events.length = 0;
  }
  assert.ok(scored, 'the shot crossed the line instead of bouncing off it');
});

check('goal detection: a ball over the away line inside the mouth scores', () => {
  const w = freshWorld();
  w.ball.x = P.w - 4;
  w.ball.y = P.h / 2;
  w.ball.vx = 500;
  w.ball.vy = 0;
  for (let i = 0; i < 10 && !w.events.some((e) => e.type === 'goal'); i++) {
    stepPhysics(w, new Map(), STEP);
  }
  assert.ok(w.events.some((e) => e.type === 'goal' && e.team === 'home'));
});

check('goal detection: a ball over the line outside the mouth bounces', () => {
  const w = freshWorld();
  w.ball.x = P.w - 4;
  w.ball.y = 40; // far above the mouth
  w.ball.vx = 500;
  w.ball.vy = 0;
  stepPhysics(w, new Map(), STEP);
  assert.ok(!w.events.some((e) => e.type === 'goal'));
  assert.ok(w.ball.x <= P.w - CONFIG.ball.radius + 0.01);
});

check('no tunnelling: the fastest shot cannot cross a wall in one step', () => {
  const w = freshWorld();
  w.ball.x = P.w - 30;
  w.ball.y = 40;
  w.ball.vx = CONFIG.ball.maxSpeed;
  w.ball.vy = 0;
  for (let i = 0; i < 60; i++) stepPhysics(w, new Map(), STEP);
  assert.ok(w.ball.x <= P.w - CONFIG.ball.radius + 0.01, `ball escaped to ${w.ball.x}`);
});

check('a charged shot rises (cosmetic z) and stays under the speed cap', () => {
  const w = freshWorld();
  const striker = w.players.find((p) => p.id === 'home-striker');
  w.ball.owner = striker.id;
  striker.hasBall = true;
  shootBall(w, striker, P.w, P.h / 2, 1);
  assert.ok(w.ball.zVel > 0);
  assert.ok(Math.hypot(w.ball.vx, w.ball.vy) <= CONFIG.ball.maxSpeed + 0.001);
  assert.equal(w.ball.owner, null);
});

check('passing finds the teammate best aligned with the aim', () => {
  const w = freshWorld();
  const striker = w.players.find((p) => p.id === 'home-striker');
  w.ball.owner = striker.id;
  striker.hasBall = true;
  const mid = w.players.find((p) => p.id === 'home-mid');
  const mate = passBall(w, striker, mid.x, mid.y);
  assert.equal(mate.id, 'home-mid');
  assert.equal(w.ball.owner, null);
});

check('pass grace: a backwards pass leaves the passer instead of bouncing back', () => {
  const w = freshWorld();
  const striker = w.players.find((p) => p.id === 'home-striker');
  striker.x = 500;
  striker.y = 340;
  striker.dirX = 1;
  striker.dirY = 0;
  w.ball.owner = striker.id;
  striker.hasBall = true;
  w.ball.x = striker.x + 24;
  w.ball.y = striker.y;
  const keeper = w.players.find((p) => p.id === 'home-keeper');
  const mate = passBall(w, striker, keeper.x, keeper.y); // backwards, at the keeper
  assert.ok(mate);
  for (let i = 0; i < 30; i++) stepPhysics(w, new Map(), STEP);
  assert.notEqual(w.ball.owner, 'home-striker', 'the passer must not re-trap their own pass');
  assert.ok(w.ball.x < striker.x - 50, `ball went backwards to ${w.ball.x}`);
});

check('tackle steals the ball and stuns the carrier, then cools down', () => {
  const w = freshWorld();
  const rook = w.players.find((p) => p.id === 'home-striker');
  const finn = w.players.find((p) => p.id === 'away-striker');
  finn.x = rook.x + 30;
  finn.y = rook.y;
  w.ball.owner = finn.id;
  finn.hasBall = true;
  const victim = tryTackle(w, rook);
  assert.equal(victim.id, 'away-striker');
  assert.ok(finn.stun > 0);
  assert.equal(w.ball.owner, null);
  assert.equal(tryTackle(w, rook), null); // still cooling down
});

check('outfield policy: nearest chases, the other holds a formation slot', () => {
  const w = freshWorld();
  w.ball.x = 300;
  w.ball.y = 300;
  w.ball.owner = null;
  const striker = w.players.find((p) => p.id === 'home-striker');
  const mid = w.players.find((p) => p.id === 'home-mid');
  striker.x = 310;
  striker.y = 310;
  mid.x = 100;
  mid.y = 100;
  perceive(w, striker);
  perceive(w, mid);
  assert.equal(striker.ai.nearestToBall, true);
  assert.equal(mid.ai.nearestToBall, false);
  const chase = decideOutfielder(w, striker, STEP);
  assert.ok(Math.hypot(chase.x, chase.y) > 100, 'chaser moves at the ball');
  const hold = decideOutfielder(w, mid, STEP);
  assert.ok(Math.hypot(hold.x, hold.y) > 0, 'holder moves to its slot');
  assert.equal(mid.ai.mode, 'hold');
});

check('keeper policy: a fast incoming shot triggers a dive', () => {
  const w = freshWorld();
  const keeper = w.players.find((p) => p.id === 'home-keeper');
  w.ball.x = 500;
  w.ball.y = P.h / 2;
  w.ball.vx = -700; // straight at the home goal
  w.ball.vy = 0;
  w.ball.owner = null;
  perceive(w, keeper);
  assert.equal(keeper.ai.ballMovingToMyGoal, true);
  // The keeper reads the shot for 0.18s before committing…
  decideKeeper(w, keeper, STEP);
  assert.equal(keeper.diving, 0);
  // …then dives.
  for (let i = 0; i < 20; i++) decideKeeper(w, keeper, STEP);
  assert.ok(keeper.diving > 0, 'keeper committed to a dive');
});

check('stamina drains on sprint, locks out when empty, recovers', () => {
  const w = freshWorld();
  const p = w.players[0];
  for (let i = 0; i < 240; i++) updateStamina(p, true, STEP); // 4s of sprint
  assert.equal(p.exhausted, true); // emptied at ~3.1s, then started recovering
  assert.ok(p.stamina < 32, `stamina ${p.stamina}`);
  updateStamina(p, true, STEP);
  assert.equal(p.sprinting, false); // locked out while exhausted
  for (let i = 0; i < 240; i++) updateStamina(p, false, STEP);
  assert.equal(p.exhausted, false);
  assert.ok(p.stamina > CONFIG.players.exhaustedUntil);
});

check('match flow: first to 3 ends the match; a draw goes to penalties', () => {
  const w = freshWorld();
  w.phase = 'play';
  onGoal(w, 'home');
  onGoal(w, 'home');
  onGoal(w, 'home');
  assert.equal(w.score.home, 3);
  assert.equal(w.winner, 'home');
  const d = freshWorld();
  d.phase = 'play';
  d.clock = 0.01;
  tickClock(d, 0.02);
  assert.equal(d.phase, 'penalties');
  assert.equal(d.penalties.active, true);
});

check('penalties: 3 each tied goes to sudden death, then decides', () => {
  const w = freshWorld();
  startPenalties(w);
  // Home and away trade goals and misses: 2–2 after three kicks each.
  for (const scored of [true, true, false, false, true, true]) {
    assert.equal(recordPenaltyKick(w, scored), null);
  }
  assert.equal(w.penalties.round, 4);
  assert.equal(recordPenaltyKick(w, true), null); // home scores in sudden death
  assert.equal(recordPenaltyKick(w, false), 'home'); // away misses: home win
});

check('camera clamp: a tight goal-mouth zoom still shows the goal', () => {
  const cam = createCamera();
  cam.zoom = 1.38;
  cam.targetZoom = 1.38;
  const vw = 1280;
  const vh = 880;
  stepCamera(cam, { x: P.w - 60, y: P.h / 2 }, 1, vw, vh);
  const t = viewTransform(cam, vw, vh);
  const goalScreenX = P.w * t.scale + t.tx;
  assert.ok(goalScreenX > vw * 0.5 && goalScreenX < vw, `goal at screen x ${goalScreenX}`);
  assert.ok(cam.x > P.w - 200, `camera centre ${cam.x} never reached the goal`);
  void scaleFor;
});

check('tight presets centre the goal mouth (no dead sky wedge)', () => {
  const vw = 1280;
  const vh = 880;
  const fakeMatch = { ball: { x: P.w, y: P.h / 2 }, players: [] };
  for (const name of ['tight_strike', 'low_save', 'radial_goal']) {
    const cam = createCamera();
    cam.zoom = CONFIG.camera[name].zoom;
    cam.targetZoom = CONFIG.camera[name].zoom;
    stepCamera(cam, presetFocus(CONFIG.camera[name], fakeMatch), 1, vw, vh);
    const t = viewTransform(cam, vw, vh);
    const goalScreenX = P.w * t.scale + t.tx;
    assert.ok(goalScreenX > vw * 0.4 && goalScreenX < vw * 0.6, `${name}: goal at screen x ${goalScreenX}`);
  }
  // The mirrored left-goal save preset centres the home goal the same way.
  const cam = createCamera();
  cam.zoom = CONFIG.camera.low_save_left.zoom;
  cam.targetZoom = CONFIG.camera.low_save_left.zoom;
  stepCamera(cam, presetFocus(CONFIG.camera.low_save_left, fakeMatch), 1, vw, vh);
  const t = viewTransform(cam, vw, vh);
  const goalScreenX = 0 * t.scale + t.tx;
  assert.ok(goalScreenX > vw * 0.4 && goalScreenX < vw * 0.6, `low_save_left: goal at screen x ${goalScreenX}`);
});

check('replay buffer: frames are recorded and the oldest is reachable', () => {
  const w = freshWorld();
  const replay = createReplay();
  w.phase = 'play';
  for (let i = 0; i < 300; i++) {
    w.ball.x += 1;
    recordFrame(replay, snapshot(w));
  }
  assert.ok(replay.count > 200);
  const old = frameAt(replay, 3);
  assert.ok(old && old.ball.x < w.ball.x);
  assert.equal(frameAt(replay, 0).ball.x, w.ball.x);
});

check('kickoff reset: the conceding team takes the ball at the centre', () => {
  const w = freshWorld();
  w.ball.x = 10;
  w.ball.y = 10;
  resetKickoff(w, 'home'); // home scored: away kick off
  const striker = w.players.find((p) => p.id === 'away-striker');
  assert.equal(w.ball.owner, striker.id);
  assert.ok(Math.abs(w.ball.x - P.w / 2) < 260);
});

console.log(`\n${checks} checks passed.`);
