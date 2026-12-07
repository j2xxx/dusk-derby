// Dusk Derby — boot, the one loop, and the match state machine.
// Input is read every frame; the world advances in fixed 1/60 s steps
// (several in a slow frame, none in a fast one); the renderer paints what
// is there. Screens: menu (ghost match behind it), kickoff, play, goal,
// penalties, full time. ?shot=kickoff|strike|save|goal (with &seed=N)
// stages that moment from the real sim and sets window.__shotReady.
import { CONFIG } from './config.js';
import {
  STEP,
  createRandom,
  clamp,
  dist,
  length,
  shootBall,
  passBall,
  tryTackle,
  stepPhysics,
} from './physics.js';
import { decideOutfielder, decideKeeper, perceive, enemyGoal } from './ai.js';
import {
  createMatch,
  resetKickoff,
  onGoal,
  tickClock,
  endMatch,
  startPenalties,
  recordPenaltyKick,
  updateStamina,
  clockText,
  resultText,
} from './match.js';
import {
  createCamera,
  setPreset,
  presetFocus,
  stepCamera,
  viewTransform,
  addTrauma,
  scaleFor,
} from './camera.js';
import { createReplay, recordFrame, snapshot, frameAt, replayLength } from './replay.js';
import {
  createInput,
  attachInput,
  actionHeld,
  actionPressed,
  moveAxis,
  bufferPress,
  consumeBuffer,
  clearEdges,
  endFrame,
} from './input.js';
import {
  createAudio,
  ensureAudio,
  setMuted,
  playKick,
  playPass,
  playSave,
  playWhistle,
  playGoal,
  playClick,
} from './audio.js';
import { render } from './render.js';
import { createDirector } from './director.js';

const MAX_FRAME = 0.25; // a longer stall (hidden tab) is dropped, not replayed
const TUT_KEY = 'duskderby.tut.v1';
const CHARGE_SECONDS = 0.8;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : 20261207;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const menuEl = document.getElementById('menu');
const pauseEl = document.getElementById('pause');
const fulltimeEl = document.getElementById('fulltime');
const tutorialEl = document.getElementById('tutorial');
const directorEl = document.getElementById('director');
const muteBtn = document.getElementById('muteBtn');

const match = createMatch(seed);
match.rng = createRandom(seed);
const camera = createCamera();
const replay = createReplay();
const input = createInput();
const audio = createAudio();

let vw = 0;
let vh = 0;
let dpr = 1;

const ui = {
  charge: 0,
  aim: null,
  controlledId: 'home-striker',
  banner: null,
  bannerColor: '#ffffff',
  bannerSub: null,
  bannerT: 0,
  slowmo: false,
  crowdCheer: 0,
  particles: [],
  netRipple: null,
  clockText: '1:30',
  helpAlpha: 0,
  helpText: 'WASD move · hold LEFT CLICK to shoot · SPACE pass · E tackle · Q switch',
  stamina: 100,
  sprinting: false,
  exhausted: false,
  muted: audio.muted,
  shot: shot ?? null,
};

let timescale = 1;
let directorTimescale = null;
let frozen = false;
let paused = false;
let slowmoTimer = 0;
let charging = false;
let aimWorld = { x: CONFIG.pitch.w / 2, y: CONFIG.pitch.h / 2 };
let ghostTimer = 0;
let helpTimer = 0;
let replayScrubAge = 0;
let accumulator = 0;
let last = performance.now();
let shotReady = false;
const eventLog = []; // last 200 physics events, for the automated playtest

// --- penalties controller (only live while phase === 'penalties') ---
const pen = { stage: 'setup', kicker: 'home', timer: 0, stopTimer: 0, scored: false };

function playerById(id) {
  return match.players.find((p) => p.id === id);
}
function controlled() {
  return playerById(ui.controlledId);
}

// --- tutorial: sequence-gated prompts, deleted permanently after first use ---
const TUT_STEPS = [
  { id: 'move', text: 'WASD — move Rook', when: () => match.phase === 'play' },
  { id: 'shoot', text: 'Hold LEFT CLICK — charge a shot', when: () => match.phase === 'play' },
  { id: 'pass', text: 'SPACE — pass to a teammate', when: () => tutFlags.shotFired },
  { id: 'switch', text: 'Q — switch player', when: () => tutFlags.passReceived },
  { id: 'tackle', text: 'E — tackle when close to the ball carrier', when: () => nearBallCarrier() },
];
const tutDone = readTut();
const tutFlags = { shotFired: false, passReceived: false, tackled: false };
function readTut() {
  try {
    return new Set(JSON.parse(window.localStorage.getItem(TUT_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}
function completeTut(id) {
  if (tutDone.has(id)) return;
  tutDone.add(id);
  try {
    window.localStorage.setItem(TUT_KEY, JSON.stringify([...tutDone]));
  } catch {
    // Storage off: the tutorial repeats next visit, harmlessly.
  }
}
function nearBallCarrier() {
  const c = controlled();
  if (!c || match.ball.owner === c.id) return false;
  const carrier = match.ball.owner ? playerById(match.ball.owner) : null;
  if (!carrier || carrier.team === 'home') return false;
  return dist(c.x, c.y, carrier.x, carrier.y) < 120;
}
function renderTutorial() {
  if (shot) {
    tutorialEl.innerHTML = '';
    return;
  }
  const active = TUT_STEPS.filter((s) => !tutDone.has(s.id) && s.when());
  const shown = active.slice(0, 2); // max 2 prompts on screen
  tutorialEl.innerHTML = shown.map((s) => `<div class="prompt">${s.text}</div>`).join('');
  // A prompt completes when its action succeeds; movement completes on first move.
  for (const s of shown) {
    if (s.id === 'move' && (moveAxis(input).x !== 0 || moveAxis(input).y !== 0)) completeTut('move');
    if (s.id === 'shoot' && tutFlags.shotFired) completeTut('shoot');
    if (s.id === 'pass' && tutFlags.passReceived) completeTut('pass');
    if (s.id === 'switch' && ui.controlledId === 'home-mid') completeTut('switch');
    if (s.id === 'tackle' && tutFlags.tackled) completeTut('tackle');
  }
}

// --- particles ---
function dust(x, y, n, color = 'rgba(210,190,150,0.9)') {
  for (let i = 0; i < n; i++) {
    const a = match.rng() * Math.PI * 2;
    const sp = 30 + match.rng() * 70;
    ui.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 20,
      life: 0.5, maxLife: 0.5, size: 3 + match.rng() * 4, color,
    });
  }
}
function confetti(x, y, n) {
  const colors = ['#f7b731', '#ffffff', '#1f8a8c', '#e05d44'];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (match.rng() - 0.5) * 2.2;
    const sp = 120 + match.rng() * 220;
    ui.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 1.1, maxLife: 1.1, size: 3 + match.rng() * 4,
      color: colors[Math.floor(match.rng() * colors.length)],
    });
  }
}
function stepParticles(dt) {
  for (const pt of ui.particles) {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 160 * dt;
    pt.life -= dt;
  }
  ui.particles = ui.particles.filter((pt) => pt.life > 0);
}

// --- banners ---
function showBanner(text, color, sub = null, dur = 2.2) {
  ui.banner = text;
  ui.bannerColor = color;
  ui.bannerSub = sub;
  ui.bannerT = 0;
  ui.bannerDur = dur;
}

// --- goal / save handling: one place where events become feedback ---
function handleGoal(team) {
  const scorer = CONFIG.teams[team];
  onGoal(match, team);
  // The celebration runs at 0.25x slow motion, so its game-time budget is
  // a quarter of its real-time length: the two end together.
  match.phaseTimer = CONFIG.match.goalCelebrationSeconds * 0.25;
  showBanner('GOAL!', scorer.shirt, `${scorer.name} score — ${match.score.home} : ${match.score.away}`);
  ui.crowdCheer = 1;
  ui.netRipple = { side: team === 'home' ? 'away' : 'home', amount: 1 };
  const gx = team === 'home' ? CONFIG.pitch.w : 0;
  confetti(gx, CONFIG.pitch.h / 2, 42);
  playGoal(audio);
  playWhistle(audio, 1);
  addTrauma(camera, 0.7);
  slowmoTimer = CONFIG.match.goalCelebrationSeconds;
  ui.slowmo = true;
  statusEl.textContent = `Goal for ${scorer.name}. ${match.score.home} to ${match.score.away}.`;
}

function handleSave(playerId) {
  const keeper = playerById(playerId);
  showBanner('SAVED!', '#4dc3c6', `${keeper ? keeper.name : 'The keeper'} gets a glove to it`, 1.6);
  playSave(audio);
  addTrauma(camera, 0.3);
  if (keeper) dust(keeper.x, keeper.y, 8);
}

function drainEvents() {
  for (const ev of match.events) {
    eventLog.push({ ...ev, t: match.elapsed });
    if (eventLog.length > 200) eventLog.shift();
    if (ev.type === 'goal') {
      if (match.phase === 'penalties') {
        // One kick, one record: the ball stays past the line for several
        // steps, and each would otherwise record another kick.
        if (pen.stage === 'flight') {
          pen.scored = true;
          finishPenaltyKick(true);
        }
      } else if (match.phase === 'play' || match.phase === 'menu') {
        if (match.phase === 'menu') {
          // Ghost match: celebrate, then reset without touching the score.
          ui.crowdCheer = 1;
          showBanner('GOAL!', '#ffffff', 'Ghost match — press Start to play', 1.4);
          playGoal(audio);
          resetKickoff(match, null);
          match.phase = 'menu';
          match.score.home = 0;
          match.score.away = 0;
        } else {
          handleGoal(ev.team);
        }
      }
    } else if (ev.type === 'save') {
      if (match.phase === 'play') handleSave(ev.player);
    } else if (ev.type === 'kick') {
      playKick(audio, ev.charge ?? 0.5);
      addTrauma(camera, 0.08 + 0.12 * (ev.charge ?? 0.5));
      dust(match.ball.x, match.ball.y, 4);
    } else if (ev.type === 'pass') {
      playPass(audio);
    } else if (ev.type === 'trap') {
      if (match.phase === 'play' && ev.player === ui.controlledId) tutFlags.passReceived = true;
    } else if (ev.type === 'tackle') {
      playKick(audio, 0.15);
      addTrauma(camera, 0.35);
      if (ev.player === ui.controlledId) tutFlags.tackled = true;
      const victim = playerById(ev.victim);
      if (victim) dust(victim.x, victim.y, 10);
    } else if (ev.type === 'dive') {
      const keeper = playerById(ev.player);
      if (keeper) dust(keeper.x, keeper.y, 6);
    }
  }
  match.events.length = 0;
}

// --- match flow ---
function startMatch() {
  ensureAudio(audio);
  playClick(audio);
  match.score.home = 0;
  match.score.away = 0;
  match.clock = CONFIG.match.durationSeconds;
  match.elapsed = 0;
  match.winner = null;
  match.penalties.active = false;
  ui.controlledId = 'home-striker';
  ui.charge = 0;
  charging = false;
  ui.slowmo = false;
  slowmoTimer = 0;
  ui.crowdCheer = 0;
  ui.banner = null;
  helpTimer = 0;
  ui.helpAlpha = 1;
  menuEl.classList.add('hidden');
  fulltimeEl.classList.add('hidden');
  pauseEl.classList.add('hidden');
  resetKickoff(match, null);
  setPreset(camera, 'play');
  statusEl.textContent = 'Match started. Ember FC versus Harbour City.';
}

function showFullTime() {
  document.getElementById('ftTitle').textContent =
    match.winner === 'draw' ? 'DRAW' : `${CONFIG.teams[match.winner].name.toUpperCase()} WIN`;
  document.getElementById('ftScore').textContent =
    `Ember FC ${match.score.home} – ${match.score.away} Harbour City`;
  document.getElementById('ftText').textContent = resultText(match);
  fulltimeEl.classList.remove('hidden');
  playWhistle(audio, 2);
  statusEl.textContent = `Full time. ${resultText(match)}.`;
}

function togglePause() {
  if (match.phase === 'menu' || match.phase === 'fulltime') return;
  paused = !paused;
  pauseEl.classList.toggle('hidden', !paused);
  if (!paused) playClick(audio);
}

function toggleMute() {
  setMuted(audio, !audio.muted);
  ui.muted = audio.muted;
  muteBtn.textContent = audio.muted ? 'MUTED (M)' : 'SOUND (M)';
}

// --- penalties ---
function setupPenaltyKick() {
  const kickerTeam = pen.kicker;
  const goalX = kickerTeam === 'home' ? CONFIG.pitch.w : 0;
  const dir = kickerTeam === 'home' ? 1 : -1;
  const spotX = goalX - dir * 108;
  // Everyone else waits at halfway; only kicker and keeper are live.
  for (const p of match.players) {
    p.vx = 0;
    p.vy = 0;
    p.stun = 0;
    p.diving = 0;
    p.windup = 0;
    p.hasBall = false;
  }
  const striker = match.players.find((p) => p.team === kickerTeam && p.role === 'striker');
  const keeper = match.players.find((p) => p.team !== kickerTeam && p.role === 'keeper');
  striker.x = spotX - dir * 26;
  striker.y = CONFIG.pitch.h / 2;
  striker.dirX = dir;
  striker.dirY = 0;
  keeper.x = goalX + (kickerTeam === 'home' ? -1 : 1) * 34;
  keeper.y = CONFIG.pitch.h / 2;
  keeper.dirX = -dir;
  match.ball.x = spotX;
  match.ball.y = CONFIG.pitch.h / 2;
  match.ball.z = 0;
  match.ball.vx = 0;
  match.ball.vy = 0;
  match.ball.owner = striker.id;
  striker.hasBall = true;
  if (kickerTeam === 'home') ui.controlledId = striker.id;
  pen.stage = kickerTeam === 'home' ? 'aim' : 'ai';
  pen.timer = 0;
  pen.stopTimer = 0;
  pen.scored = false;
  setPreset(camera, 'tight_strike');
  statusEl.textContent = kickerTeam === 'home'
    ? 'Your penalty. Aim with the mouse, hold click to charge, release to shoot.'
    : 'Harbour City to take their penalty.';
}

function keeperDiveForPenalty(keeper, aimY) {
  // The keeper guesses a zone; the dive is real physics, the outcome is not scripted.
  const zones = [-1, 0, 1];
  const pick = zones[Math.floor(match.rng() * 3)];
  const goal = enemyGoal(keeper.team === 'home' ? 'away' : 'home');
  keeper.diving = CONFIG.ai.diveSeconds;
  keeper.diveX = goal.x + (keeper.team === 'home' ? 1 : -1) * 26;
  keeper.diveY = CONFIG.pitch.h / 2 + pick * (CONFIG.pitch.goalWidth / 2 - 30);
  match.events.push({ type: 'dive', player: keeper.id });
  return pick;
}

function shootPenalty(kicker, aimX, aimY, charge) {
  const keeper = match.players.find((p) => p.team !== kicker.team && p.role === 'keeper');
  keeperDiveForPenalty(keeper, aimY);
  // Clamp the aim inside the goal mouth, with room to miss high or wide.
  const goal = enemyGoal(kicker.team);
  const tx = goal.x + (kicker.team === 'home' ? 24 : -24);
  const ty = clamp(aimY, CONFIG.pitch.h / 2 - CONFIG.pitch.goalWidth / 2 - 46, CONFIG.pitch.h / 2 + CONFIG.pitch.goalWidth / 2 + 46);
  shootBall(match, kicker, tx, ty, charge);
  tutFlags.shotFired = true;
  pen.stage = 'flight';
  pen.timer = 0;
  pen.stopTimer = 0;
}

function finishPenaltyKick(scored) {
  const winner = recordPenaltyKick(match, scored);
  const team = pen.kicker;
  showBanner(
    scored ? 'GOAL!' : 'SAVED!',
    scored ? CONFIG.teams[team].shirt : '#4dc3c6',
    scored ? `${CONFIG.teams[team].name} convert` : 'The keeper holds firm',
    1.6,
  );
  if (scored) {
    playGoal(audio);
    ui.crowdCheer = 1;
  } else {
    playSave(audio);
  }
  pen.stage = 'done';
  pen.timer = 0;
  if (winner) {
    match.winner = winner;
    endMatch(match);
    showFullTime();
  }
}

function stepPenalties(dt) {
  pen.timer += dt;
  if (pen.stage === 'setup' && pen.timer > 0.7) setupPenaltyKick();
  else if (pen.stage === 'ai' && pen.timer > 0.8) {
    // The away striker picks a corner and shoots; the keeper guesses.
    const striker = match.players.find((p) => p.team === 'away' && p.role === 'striker');
    const goal = enemyGoal('away');
    const cornerY = goal.y + (match.rng() < 0.5 ? -1 : 1) * (CONFIG.pitch.goalWidth / 2 - 30);
    shootPenalty(striker, goal.x, cornerY, 0.6 + match.rng() * 0.3);
  } else if (pen.stage === 'flight') {
    const kicker = match.players.find((p) => p.team === pen.kicker && p.role === 'striker');
    if (match.ball.owner && match.ball.owner !== kicker.id) {
      finishPenaltyKick(false); // the keeper smothered it: a save, not a wait
      return;
    }
    const speed = length(match.ball.vx, match.ball.vy);
    if (speed < 40 && !match.ball.owner) pen.stopTimer += dt;
    else pen.stopTimer = 0;
    const out = match.ball.x < -80 || match.ball.x > CONFIG.pitch.w + 80;
    if (pen.stopTimer > 0.7 || pen.timer > 4 || out) {
      finishPenaltyKick(pen.scored);
    }
  } else if (pen.stage === 'done' && pen.timer > 1.6) {
    if (match.phase === 'penalties') {
      pen.kicker = match.penalties.turn;
      pen.stage = 'setup';
      pen.timer = 0;
    }
  }
}

// --- one fixed step ---
function fixedStep(dt) {
  const phase = match.phase;

  if (phase === 'menu') {
    ghostTimer += dt;
    if (ghostTimer > 5) {
      ghostTimer = 0;
      resetKickoff(match, null);
      match.phase = 'menu';
      match.score.home = 0;
      match.score.away = 0;
    }
    stepWorld(dt, true);
    return;
  }
  if (phase === 'kickoff') {
    match.phaseTimer -= dt;
    if (match.phaseTimer <= 0) match.phase = 'play';
    return;
  }
  if (phase === 'goal') {
    match.phaseTimer -= dt;
    // The ball keeps flying into the net (at the 0.25x slow-mo rate) while
    // the players hold their celebration pose.
    stepPhysics(match, new Map(), dt);
    drainEvents();
    stepParticles(dt);
    if (match.phaseTimer <= 0) {
      ui.slowmo = false;
      if (match.winner) {
        endMatch(match);
        showFullTime();
      } else {
        resetKickoff(match, match.goalScorer);
      }
    }
    return;
  }
  if (phase === 'fulltime') {
    stepParticles(dt);
    return;
  }
  if (phase === 'penalties') {
    stepWorld(dt, false);
    stepPenalties(dt);
    return;
  }
  // phase === 'play'
  tickClock(match, dt);
  if (match.phase !== 'play') {
    // The clock just ran out: penalties or full time.
    if (match.phase === 'penalties') {
      pen.kicker = 'home';
      pen.stage = 'setup';
      pen.timer = 0;
      showBanner('PENALTIES', '#ffd970', 'Level after 90 seconds — three kicks each', 2.4);
      playWhistle(audio, 2);
    } else if (match.phase === 'fulltime') {
      showFullTime();
    }
    return;
  }
  helpTimer += dt;
  if (helpTimer > 8) ui.helpAlpha = Math.max(0, ui.helpAlpha - dt * 0.5);
  stepWorld(dt, false);
}

function stepWorld(dt, ghost) {
  const moves = new Map();
  const ball = match.ball;

  // Stamina + movement for the controlled player.
  const c = ghost ? null : controlled();
  if (c && match.phase === 'play') {
    const axis = moveAxis(input);
    const wantSprint = actionHeld(input, 'sprint') && (axis.x !== 0 || axis.y !== 0);
    updateStamina(c, wantSprint, dt);
    const speed = CONFIG.players.walkSpeed * (c.sprinting ? CONFIG.players.sprintMultiplier : 1);
    moves.set(c.id, { x: axis.x * speed, y: axis.y * speed });
    ui.stamina = c.stamina;
    ui.sprinting = c.sprinting;
    ui.exhausted = c.exhausted;

    // Charge shot while the mouse is held and we have the ball — in open
    // play, or on the spot during a penalty.
    const canCharge =
      match.phase === 'play' || (match.phase === 'penalties' && pen.stage === 'aim');
    if (input.mouseDown && ball.owner === c.id && canCharge) {
      charging = true;
      ui.charge = Math.min(1, ui.charge + dt / CHARGE_SECONDS);
    } else if (!input.mouseDown) {
      charging = false;
      ui.charge = 0;
    }
    // Buffered pass / tackle.
    if (consumeBuffer(input, 'pass') && ball.owner === c.id) {
      const mate = passBall(match, c, aimWorld.x, aimWorld.y);
      if (mate) tutFlags.shotFired = true; // a pass counts as using the ball
    }
    if (consumeBuffer(input, 'tackle')) tryTackle(match, c);
  }

  // AI for everyone else (and everyone, in the ghost match).
  for (const p of match.players) {
    if (p.id === ui.controlledId && !ghost && match.phase === 'play') continue;
    if (match.phase === 'penalties' && p.role !== 'keeper') continue; // only the keeper is live
    if (match.phase === 'penalties' && p.role === 'keeper' && pen.stage !== 'flight' && pen.stage !== 'ai') continue;
    perceive(match, p);
    const mv = p.role === 'keeper' ? decideKeeper(match, p, dt) : decideOutfielder(match, p, dt);
    moves.set(p.id, mv);
  }

  stepPhysics(match, moves, dt);
  drainEvents();
  stepParticles(dt);
  ui.crowdCheer = Math.max(0, ui.crowdCheer - dt * 0.3);
  if (ui.netRipple) {
    ui.netRipple.amount = Math.max(0, ui.netRipple.amount - dt * 0.8);
    if (ui.netRipple.amount === 0) ui.netRipple = null;
  }
  if (ui.banner) {
    ui.bannerT += dt / (ui.bannerDur ?? 2.2);
    if (ui.bannerT >= 1) ui.banner = null;
  }
  if (match.phase === 'play' || match.phase === 'goal' || match.phase === 'penalties') {
    recordFrame(replay, snapshot(match));
  }
}

// --- aim: mouse screen position -> world position ---
function updateAim() {
  const t = viewTransform(camera, vw, vh);
  aimWorld = {
    x: (input.mouseX - t.tx) / t.scale,
    y: (input.mouseY - t.ty) / t.sy,
  };
  ui.aim = aimWorld;
}

// --- the frame loop ---
function frame(now) {
  requestAnimationFrame(frame);
  const dtReal = Math.min(MAX_FRAME, (now - last) / 1000);
  last = now;
  resize();

  // Discrete edge actions, read once a frame.
  if (actionPressed(input, 'pause')) togglePause();
  if (actionPressed(input, 'mute')) toggleMute();
  if (actionPressed(input, 'help')) ui.helpAlpha = ui.helpAlpha > 0.5 ? 0 : 1;
  if (actionPressed(input, 'director')) {
    directorEl.classList.toggle('hidden');
    if (!directorEl.classList.contains('hidden')) director.update(snapshotState());
  }
  if (actionPressed(input, 'switch') && match.phase === 'play') {
    const next = ui.controlledId === 'home-striker' ? 'home-mid' : 'home-striker';
    ui.controlledId = next;
    playClick(audio);
  }
  if (actionPressed(input, 'pass')) bufferPress(input, 'pass');
  if (actionPressed(input, 'tackle')) bufferPress(input, 'tackle');
  if (actionPressed(input, 'confirm') && match.phase === 'fulltime') startMatch();
  if (input.mousePressed) {
    // A tap still starts a (weak) charge, so a quick click shoots.
    const c = controlled();
    const canCharge =
      match.phase === 'play' || (match.phase === 'penalties' && pen.stage === 'aim');
    if (c && match.ball.owner === c.id && canCharge) {
      charging = true;
      ui.charge = Math.max(ui.charge, 0.12);
    }
  }
  if (input.mouseReleased && charging) {
    const c = controlled();
    if (c && match.ball.owner === c.id) {
      if (match.phase === 'play') {
        shootBall(match, c, aimWorld.x, aimWorld.y, ui.charge);
        tutFlags.shotFired = true;
      } else if (match.phase === 'penalties' && pen.stage === 'aim') {
        shootPenalty(c, aimWorld.x, aimWorld.y, ui.charge);
      }
    }
    charging = false;
    ui.charge = 0;
  }
  // Edges are spent: anything arriving after this accumulates for the
  // next frame instead of being wiped unseen.
  clearEdges(input);

  // Slow motion after a goal: real-time countdown, then back to 1x.
  if (slowmoTimer > 0) {
    slowmoTimer -= dtReal;
    timescale = 0.25;
    ui.slowmo = true;
    if (slowmoTimer <= 0) {
      timescale = directorTimescale ?? 1;
      ui.slowmo = false;
    }
  }

  const scaled = frozen || paused ? 0 : dtReal * timescale;
  accumulator += scaled;
  let steps = 0;
  // A staged shot (?shot=) is a still: the sim stays frozen so the frame
  // is identical on every load. Live play steps normally.
  while (!shot && accumulator >= STEP && steps < 8) {
    fixedStep(STEP);
    accumulator -= STEP;
    steps += 1;
  }
  if (steps === 8) accumulator = 0; // drop the backlog after a long stall

  // Camera: presets for staged shots, follow for live play.
  if (!shot) updateAim();
  let focus;
  if (shot) {
    focus = presetFocus(CONFIG.camera[camera.preset], match);
  } else if (match.phase === 'menu') {
    setPreset(camera, 'wide_kickoff');
    focus = presetFocus(CONFIG.camera.wide_kickoff, match);
  } else if (match.phase === 'penalties') {
    focus = presetFocus(CONFIG.camera.tight_strike, match);
  } else {
    const ball = match.ball;
    const c = controlled();
    focus = {
      x: ball.x * 0.65 + (c ? c.x * 0.35 : ball.x * 0.35),
      y: ball.y * 0.65 + (c ? c.y * 0.35 : ball.y * 0.35),
    };
    const inThird = ball.x > CONFIG.pitch.w * 0.62 || ball.x < CONFIG.pitch.w * 0.38;
    camera.targetZoom = inThird ? 1.14 : 0.98;
  }
  stepCamera(camera, focus, dtReal, vw, vh);

  // Render: live, or a scrubbed replay frame.
  ui.clockText = clockText(match);
  if (replayScrubAge > 0.01) {
    const snap = frameAt(replay, replayScrubAge);
    if (snap) {
      render(ctx, viewTransform(camera, vw, vh), snapshotMatch(snap), ui, vw, vh, dpr);
    } else {
      render(ctx, viewTransform(camera, vw, vh), match, ui, vw, vh, dpr);
    }
  } else {
    render(ctx, viewTransform(camera, vw, vh), match, ui, vw, vh, dpr);
  }
  renderTutorial();
  if (!directorEl.classList.contains('hidden')) director.update(snapshotState());

  if (shot && !shotReady) {
    shotReady = true;
    window.__shotReady = true;
  }
  endFrame(input, dtReal);
}

/** A match-shaped view of a replay snapshot, for the scrub renderer. */
function snapshotMatch(snap) {
  const players = snap.players.map((sp) => {
    const real = playerById(sp.id);
    return { ...real, ...sp };
  });
  return {
    ...match,
    ball: { ...match.ball, ...snap.ball },
    players,
    score: snap.score,
    clock: snap.clock,
    elapsed: snap.t,
    phase: 'play',
  };
}

function snapshotState() {
  return {
    match,
    camera,
    controlledId: ui.controlledId,
    timescale,
    replayLength: replayLength(replay),
  };
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const d = Math.min(2, window.devicePixelRatio || 1);
  if (w !== vw || h !== vh || d !== dpr) {
    vw = w;
    vh = h;
    dpr = d;
    canvas.width = Math.round(w * d);
    canvas.height = Math.round(h * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
}

// --- director hooks ---
const director = createDirector(directorEl, {
  triggerGoal(team) {
    if (match.phase === 'play') handleGoal(team);
  },
  triggerSave() {
    const keeper = match.players.find((p) => p.role === 'keeper' && p.team === 'away');
    if (!keeper || match.phase !== 'play') return;
    keeper.diving = CONFIG.ai.diveSeconds;
    keeper.diveX = 40;
    keeper.diveY = CONFIG.pitch.h / 2 - 60;
    match.ball.x = 120;
    match.ball.y = CONFIG.pitch.h / 2 - 40;
    match.ball.vx = -420;
    match.ball.vy = 60;
    match.ball.owner = null;
    match.events.push({ type: 'dive', player: keeper.id });
  },
  resetKickoff() {
    resetKickoff(match, null);
  },
  setTimescale(v) {
    directorTimescale = v;
    timescale = v;
  },
  setFrozen(v) {
    frozen = v;
  },
  scrubReplay(age) {
    replayScrubAge = age;
    frozen = age > 0.01;
  },
});

// --- buttons ---
document.getElementById('startBtn').addEventListener('click', startMatch);
document.getElementById('resumeBtn').addEventListener('click', togglePause);
document.getElementById('restartBtn').addEventListener('click', () => {
  paused = false;
  startMatch();
});
document.getElementById('againBtn').addEventListener('click', startMatch);
muteBtn.addEventListener('click', toggleMute);
muteBtn.textContent = audio.muted ? 'MUTED (M)' : 'SOUND (M)';
canvas.addEventListener('pointerdown', () => ensureAudio(audio));

// --- input ---
attachInput(input, canvas);
input.onAction = (action) => {
  if (action === 'confirm' && match.phase === 'menu') startMatch();
};

// --- shot staging: deterministic moments from the real sim ---
function stageShot(name) {
  match.score.home = 0;
  match.score.away = 0;
  match.clock = CONFIG.match.durationSeconds;
  match.elapsed = 42;
  match.winner = null;
  menuEl.classList.add('hidden');
  ui.helpAlpha = 0;
  if (name === 'kickoff') {
    resetKickoff(match, null);
    match.phase = 'kickoff';
    match.clock = 90;
    setPreset(camera, 'wide_kickoff');
    camera.x = CONFIG.pitch.w / 2;
    camera.y = CONFIG.pitch.h / 2;
    camera.zoom = CONFIG.camera.wide_kickoff.zoom;
  } else if (name === 'strike') {
    resetKickoff(match, null);
    match.phase = 'play';
    match.score.home = 1;
    match.score.away = 1;
    match.clock = 58;
    const striker = playerById('home-striker');
    striker.x = CONFIG.pitch.w - 168;
    striker.y = CONFIG.pitch.h / 2 + 44;
    striker.dirX = 1;
    striker.dirY = -0.3;
    match.ball.x = striker.x + 24;
    match.ball.y = striker.y - 8;
    match.ball.owner = striker.id;
    striker.hasBall = true;
    ui.controlledId = striker.id;
    ui.charge = 1;
    charging = true;
    aimWorld = { x: CONFIG.pitch.w + 10, y: CONFIG.pitch.h / 2 - 84 };
    ui.aim = aimWorld;
    // The keeper commits the wrong way: diving low to the near post.
    const keeper = playerById('away-keeper');
    keeper.x = CONFIG.pitch.w - 30;
    keeper.y = CONFIG.pitch.h / 2 + 52;
    keeper.diving = 0.42;
    keeper.diveX = CONFIG.pitch.w - 8;
    keeper.diveY = CONFIG.pitch.h / 2 + 88;
    const mid = playerById('home-mid');
    mid.x = CONFIG.pitch.w - 290;
    mid.y = CONFIG.pitch.h / 2 + 150;
    // Keep the away mid in frame now the goal mouth is centred: the old
    // formation spot falls off the left edge at this zoom.
    const awayMid = playerById('away-mid');
    awayMid.x = CONFIG.pitch.w - 310;
    awayMid.y = CONFIG.pitch.h / 2 - 140;
    setPreset(camera, 'tight_strike');
    camera.zoom = CONFIG.camera.tight_strike.zoom;
  } else if (name === 'save') {
    resetKickoff(match, null);
    match.phase = 'play';
    match.score.home = 1;
    match.score.away = 1;
    match.clock = 47;
    // Mirrored to the HOME goal: Sable saves at the left end, diving up to
    // the top corner, while Finn (away) watches from the box. The old save
    // was the same goal, same side and same dive as the goal frame; this
    // one is the other goal, the other keeper, the other story.
    const keeper = playerById('home-keeper');
    keeper.x = 26;
    keeper.y = CONFIG.pitch.h / 2 - 58;
    keeper.diving = 0.5;
    keeper.diveX = 6;
    keeper.diveY = CONFIG.pitch.h / 2 - 96;
    // The ball, a hand's width off the glove, still travelling.
    match.ball.x = 62;
    match.ball.y = CONFIG.pitch.h / 2 - 92;
    match.ball.z = 14;
    match.ball.vx = -520;
    match.ball.vy = -60;
    match.ball.owner = null;
    dust(keeper.x, keeper.y + 10, 10);
    dust(keeper.x - 20, keeper.y - 20, 12, 'rgba(255,255,255,0.9)'); // kicked-up turf, bright against the green
    const striker = playerById('away-striker');
    striker.x = 190;
    striker.y = CONFIG.pitch.h / 2 + 30;
    const mid = playerById('away-mid');
    mid.x = 283;
    mid.y = CONFIG.pitch.h / 2 + 150;
    setPreset(camera, 'low_save_left');
    camera.zoom = CONFIG.camera.low_save_left.zoom;
  } else if (name === 'goal') {
    resetKickoff(match, null);
    match.phase = 'goal';
    match.phaseTimer = 99; // hold the celebration frame for the capture
    match.score.home = 2;
    match.score.away = 1;
    match.clock = 12;
    // The ball has just crossed the line into the top corner; the net ripples.
    match.ball.x = CONFIG.pitch.w + 18;
    match.ball.y = CONFIG.pitch.h / 2 - 74;
    match.ball.z = 10;
    match.ball.vx = 260;
    match.ball.vy = -40;
    match.ball.owner = null;
    ui.netRipple = { side: 'away', amount: 1 };
    ui.crowdCheer = 1;
    ui.slowmo = true;
    // No GOAL! banner here: the ball in the net, the net ripple, the 2–1
    // score and the replay badge carry this frame on their own.
    const keeper = playerById('away-keeper');
    keeper.x = CONFIG.pitch.w - 24;
    keeper.y = CONFIG.pitch.h / 2 + 40;
    keeper.diving = 0.3;
    keeper.diveX = CONFIG.pitch.w - 4;
    keeper.diveY = CONFIG.pitch.h / 2 + 80;
    const striker = playerById('home-striker');
    striker.x = CONFIG.pitch.w - 190;
    striker.y = CONFIG.pitch.h / 2 - 40;
    confetti(CONFIG.pitch.w, CONFIG.pitch.h / 2 - 60, 30);
    setPreset(camera, 'radial_goal');
    camera.zoom = CONFIG.camera.radial_goal.zoom;
  }
  // Snap the camera to the preset focus immediately: no drift in the still.
  const focus = presetFocus(CONFIG.camera[camera.preset], match);
  camera.x = focus.x;
  camera.y = focus.y;
}

// --- boot ---
if (shot) {
  stageShot(shot);
} else {
  resetKickoff(match, null);
  match.phase = 'menu';
  setPreset(camera, 'wide_kickoff');
}
resize();
requestAnimationFrame(frame);

// A small handle for the automated playtest: drive the real game, not a mock.
window.__dusk = {
  match,
  camera,
  ui,
  input,
  start: startMatch,
  state: () => ({
    phase: match.phase,
    clock: match.clock,
    score: { ...match.score },
    ball: { x: match.ball.x, y: match.ball.y, vx: match.ball.vx, vy: match.ball.vy, owner: match.ball.owner },
    controlled: ui.controlledId,
    charge: ui.charge,
  }),
  setBall(x, y, vx = 0, vy = 0) {
    match.ball.owner = null;
    const owner = match.players.find((p) => p.hasBall);
    if (owner) owner.hasBall = false;
    match.ball.x = x;
    match.ball.y = y;
    match.ball.vx = vx;
    match.ball.vy = vy;
  },
  setClock(s) {
    match.clock = s;
  },
  /** The last physics events (kick, save, block, goal, …) for the playtest. */
  events: eventLog,
  /** Screen pixels for a world point (aim the mouse with real coordinates). */
  screenFor(x, y) {
    const t = viewTransform(camera, vw, vh);
    return { x: x * t.scale + t.tx, y: y * t.sy + t.ty };
  },
};
