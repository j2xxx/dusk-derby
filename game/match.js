// Dusk Derby match state: clock, score, kickoff resets, penalties.
// Pure state + transitions; the renderer and main.js read it, never write
// it directly. No DOM, no canvas — node can self-check this file.
import { CONFIG, FORMATION } from './config.js';
import { clamp, createBall, createPlayers } from './physics.js';

const P = CONFIG.pitch;
const M = CONFIG.match;

export function createMatch(seed) {
  return {
    seed,
    phase: 'menu', // menu | kickoff | play | goal | fulltime | penalties
    clock: M.durationSeconds, // seconds left
    elapsed: 0,
    score: { home: 0, away: 0 },
    phaseTimer: 0,
    winner: null,
    goalScorer: null,
    lastEvent: null,
    // Penalty shootout state (draw at full time only).
    penalties: {
      active: false,
      round: 1,
      kicks: { home: [], away: [] }, // 'goal' | 'save' | 'miss' per kick
      turn: 'home', // who kicks next
      decided: null,
    },
    players: createPlayers(),
    ball: createBall(),
    events: [],
  };
}

/** Put everyone on their formation spots; ball on the centre spot. */
export function resetKickoff(match, scorerTeam) {
  const { players, ball } = match;
  for (const p of players) {
    const slot = FORMATION[p.team].find((s) => s.role === p.role);
    p.x = slot.x * P.w;
    p.y = slot.y * P.h;
    p.vx = 0;
    p.vy = 0;
    p.stun = 0;
    p.diving = 0;
    p.windup = 0;
    p.hasBall = false;
    p.stamina = CONFIG.players.staminaMax;
    p.exhausted = false;
    p.dirX = p.team === 'home' ? 1 : -1;
    p.dirY = 0;
  }
  ball.x = P.w / 2;
  ball.y = P.h / 2;
  ball.z = 0;
  ball.zVel = 0;
  ball.vx = 0;
  ball.vy = 0;
  ball.owner = null;
  ball.lastTouch = null;
  // The team that conceded kicks off: their striker takes the ball.
  const kickTeam = scorerTeam ? (scorerTeam === 'home' ? 'away' : 'home') : 'home';
  const striker = players.find((p) => p.team === kickTeam && p.role === 'striker');
  if (striker) {
    ball.x = striker.x + striker.dirX * (CONFIG.players.radius + CONFIG.ball.radius + 2);
    ball.y = striker.y;
    ball.owner = striker.id;
    striker.hasBall = true;
  }
  match.phase = 'kickoff';
  match.phaseTimer = M.kickoffPauseSeconds;
}

/** A goal was scored by `team`. Returns the match's next phase. */
export function onGoal(match, team) {
  match.score[team] += 1;
  match.goalScorer = team;
  match.lastEvent = 'goal';
  match.phase = 'goal';
  match.phaseTimer = M.goalCelebrationSeconds;
  if (match.score[team] >= M.winScore) {
    match.winner = team;
    // The whistle still waits out the celebration, then full time.
  }
  return match.phase;
}

/** Advance the clock by dt (only called while the ball is live). */
export function tickClock(match, dt) {
  if (match.phase !== 'play') return;
  match.clock = Math.max(0, match.clock - dt);
  match.elapsed += dt;
  if (match.clock <= 0) {
    if (match.winner) {
      endMatch(match);
    } else if (match.score.home === match.score.away) {
      startPenalties(match);
    } else {
      endMatch(match);
    }
  }
}

export function endMatch(match) {
  match.winner =
    match.winner ??
    (match.score.home > match.score.away
      ? 'home'
      : match.score.away > match.score.home
        ? 'away'
        : 'draw');
  match.phase = 'fulltime';
  match.phaseTimer = 0;
  match.lastEvent = 'fulltime';
}

/** A draw at the whistle goes to penalties: 3 each, then sudden death. */
export function startPenalties(match) {
  match.penalties.active = true;
  match.penalties.round = 1;
  match.penalties.kicks = { home: [], away: [] };
  match.penalties.turn = 'home';
  match.penalties.decided = null;
  match.phase = 'penalties';
  match.phaseTimer = 0;
  match.lastEvent = 'penalties';
  resetKickoff(match, null);
  match.phase = 'penalties'; // resetKickoff sets 'kickoff'; penalties own it
}

/**
 * Record one penalty kick. `scored` is true when the ball went in.
 * Returns 'home' | 'away' | null — the winner, once decided.
 */
export function recordPenaltyKick(match, scored) {
  const pen = match.penalties;
  const team = pen.turn;
  pen.kicks[team].push(scored ? 'goal' : 'save');
  const h = pen.kicks.home.length;
  const a = pen.kicks.away.length;
  const hg = pen.kicks.home.filter((k) => k === 'goal').length;
  const ag = pen.kicks.away.filter((k) => k === 'goal').length;
  const K = M.penaltyKicksEach;
  // Early decision inside the first 3 rounds: the trailing side cannot catch up.
  if (h <= K && a <= K) {
    if (hg > ag + (K - a)) return decidePenalties(match, 'home');
    if (ag > hg + (K - h)) return decidePenalties(match, 'away');
  }
  if (h === K && a === K) {
    if (hg !== ag) return decidePenalties(match, hg > ag ? 'home' : 'away');
    pen.round = K + 1; // sudden death starts at round 4: the next pair decides
  } else if (h > K && a > K && h === a && pen.round > K) {
    // Sudden-death pair complete: a one-goal gap decides.
    if (hg !== ag) return decidePenalties(match, hg > ag ? 'home' : 'away');
    pen.round += 1;
  }
  pen.turn = team === 'home' ? 'away' : 'home';
  return null;
}

function decidePenalties(match, winner) {
  match.penalties.decided = winner;
  match.winner = winner;
  return winner;
}

/** Stamina: sprint drains, rest refills, exhaustion locks sprint out. */
export function updateStamina(player, sprinting, dt) {
  const C = CONFIG.players;
  if (sprinting && !player.exhausted) {
    player.stamina = Math.max(0, player.stamina - C.staminaDrainPerSecond * dt);
    if (player.stamina <= 0) player.exhausted = true;
  } else {
    player.stamina = Math.min(C.staminaMax, player.stamina + C.staminaRegenPerSecond * dt);
    if (player.exhausted && player.stamina >= C.exhaustedUntil) player.exhausted = false;
  }
  player.sprinting = sprinting && !player.exhausted;
}

/** Clock as M:SS for the scoreboard. */
export function clockText(match) {
  const s = Math.ceil(match.clock);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Short result line for the full-time screen. */
export function resultText(match) {
  const home = CONFIG.teams.home.name;
  const away = CONFIG.teams.away.name;
  if (match.winner === 'draw') return `${home} ${match.score.home} – ${match.score.away} ${away} · a draw`;
  const winnerName = match.winner === 'home' ? home : away;
  const pens = match.penalties.active ? ' (on penalties)' : '';
  return `${winnerName} win ${match.score.home} – ${match.score.away}${pens}`;
}

export { clamp };
