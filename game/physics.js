// Deterministic physics for Dusk Derby: circle bodies on one plane.
// Fixed 1/60 s steps, no frame-rate dependence, no loft/curl/spin — the
// ball's "rise" is a cosmetic z drawn by the renderer, the sim stays 2D.
// Pure functions over plain state: no DOM, so node can self-check this file.
import { CONFIG, FORMATION } from './config.js';

export const STEP = 1 / 60;

/** Seeded RNG (mulberry32) — one source of truth for every random choice. */
export function createRandom(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
export function length(x, y) {
  return Math.hypot(x, y);
}
export function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

/** Build the players for one match from the formation table. */
export function createPlayers() {
  const players = [];
  for (const teamKey of ['home', 'away']) {
    const team = CONFIG.teams[teamKey];
    for (const slot of FORMATION[teamKey]) {
      players.push({
        id: `${teamKey}-${slot.role}`,
        team: teamKey,
        role: slot.role,
        num: slot.num,
        name: slot.name,
        x: slot.x * CONFIG.pitch.w,
        y: slot.y * CONFIG.pitch.h,
        vx: 0,
        vy: 0,
        dirX: teamKey === 'home' ? 1 : -1,
        dirY: 0,
        stamina: CONFIG.players.staminaMax,
        exhausted: false,
        sprinting: false,
        stun: 0,
        tackleCooldown: 0,
        hasBall: false,
        diving: 0,
        diveX: 0,
        diveY: 0,
        windup: 0,
        ai: { mode: 'hold', react: 0, tx: 0, ty: 0, repath: 0 },
      });
    }
  }
  return players;
}

export function createBall() {
  return {
    x: CONFIG.pitch.w / 2,
    y: CONFIG.pitch.h / 2,
    z: 0, // cosmetic lift only; the sim never reads z for collisions
    zVel: 0,
    vx: 0,
    vy: 0,
    owner: null, // player id dribbling it, or null when loose
    lastTouch: null,
    ignorePlayer: null, // do not collide with the passer/shooter briefly
    ignoreTimer: 0, // seconds left on that grace period
    spin: 0, // cosmetic roll angle for the renderer
  };
}

const P = CONFIG.pitch;
const BALL_R = CONFIG.ball.radius;
const PLAYER_R = CONFIG.players.radius;

/**
 * One fixed physics step. `world` holds { players, ball, events, rng }.
 * `moves` maps player id -> { x, y } desired velocity (already capped), or
 * null for a player the caller drives by other means. Events are pushed
 * onto world.events: { type: 'goal'|'save'|'wall'|'kick'|'tackle', ... }.
 * Returns nothing; mutates in place.
 */
export function stepPhysics(world, moves, dt) {
  const { players, ball } = world;
  const byId = new Map(players.map((p) => [p.id, p]));

  // --- players: accelerate toward the desired velocity, then integrate ---
  for (const p of players) {
    if (p.stun > 0) p.stun -= dt;
    if (p.tackleCooldown > 0) p.tackleCooldown -= dt;
    if (p.diving > 0) p.diving -= dt;
    const mv = moves.get(p.id);
    if (p.stun > 0 || !mv) {
      // Stunned or idle: decay to a stop.
      p.vx *= Math.max(0, 1 - 8 * dt);
      p.vy *= Math.max(0, 1 - 8 * dt);
    } else {
      // Exponential approach to the target velocity: stable at any dt.
      const k = 1 - Math.exp(-10 * dt);
      p.vx += (mv.x - p.vx) * k;
      p.vy += (mv.y - p.vy) * k;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const sp = length(p.vx, p.vy);
    if (sp > 4) {
      p.dirX = p.vx / sp;
      p.dirY = p.vy / sp;
    }
    // Keep bodies inside the pitch (keepers may step into the goal mouth).
    p.x = clamp(p.x, PLAYER_R, P.w - PLAYER_R);
    p.y = clamp(p.y, PLAYER_R, P.h - PLAYER_R);
  }

  // --- player-player soft separation (no stacking, no tunnelling) ---
  for (let i = 0; i < players.length; i++) {
    for (let j = i + 1; j < players.length; j++) {
      const a = players[i];
      const b = players[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = length(dx, dy);
      const min = PLAYER_R * 2;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }

  // --- ball ---
  const owner = ball.owner ? byId.get(ball.owner) : null;
  if (owner) {
    // Dribble: the ball rides just ahead of its owner, lagging the turn.
    const tx = owner.x + owner.dirX * CONFIG.players.dribbleOffset;
    const ty = owner.y + owner.dirY * CONFIG.players.dribbleOffset;
    const k = 1 - Math.exp(-18 * dt);
    ball.x += (tx - ball.x) * k;
    ball.y += (ty - ball.y) * k;
    ball.vx = owner.vx;
    ball.vy = owner.vy;
    ball.z = Math.max(0, ball.z - CONFIG.ball.riseGravity * dt * 0.2);
  } else {
    // Loose ball: integrate in substeps so a fast shot cannot tunnel a wall
    // or a keeper in one step (speed * dt must stay below the ball radius).
    let remaining = dt;
    while (remaining > 0) {
      const speed = length(ball.vx, ball.vy);
      const sub = speed > 0 ? Math.min(remaining, (BALL_R * 0.8) / speed) : remaining;
      ball.x += ball.vx * sub;
      ball.y += ball.vy * sub;
      remaining -= sub;
      // Wall bounce, except through the goal mouths: a ball entering the
      // mouth is on its way into the net, and the goal check below owns
      // it. (The edge crossing the line is the entry, not a bounce: the
      // old check fired on the edge while the centre was still short of
      // the line, so no shot could ever cross it.)
      const inMouth = Math.abs(ball.y - P.h / 2) < P.goalWidth / 2;
      if (ball.x - BALL_R < 0) {
        if (inMouth && ball.x < -P.goalDepth) {
          // Inside the net: catch it, hard.
          ball.x = -P.goalDepth + BALL_R;
          ball.vx = Math.abs(ball.vx) * 0.12;
          ball.vy *= 0.2;
        } else if (inMouth) {
          // Crossing the line inside the mouth: the goal check owns it.
        } else {
          ball.x = BALL_R;
          ball.vx = Math.abs(ball.vx) * CONFIG.ball.wallBounce;
          world.events.push({ type: 'wall' });
        }
      } else if (ball.x + BALL_R > P.w) {
        if (inMouth && ball.x > P.w + P.goalDepth) {
          ball.x = P.w + P.goalDepth - BALL_R;
          ball.vx = -Math.abs(ball.vx) * 0.12;
          ball.vy *= 0.2;
        } else if (inMouth) {
          // Crossing the line inside the mouth: the goal check owns it.
        } else {
          ball.x = P.w - BALL_R;
          ball.vx = -Math.abs(ball.vx) * CONFIG.ball.wallBounce;
          world.events.push({ type: 'wall' });
        }
      }
      if (ball.y - BALL_R < 0) {
        ball.y = BALL_R;
        ball.vy = Math.abs(ball.vy) * CONFIG.ball.wallBounce;
      } else if (ball.y + BALL_R > P.h) {
        ball.y = P.h - BALL_R;
        ball.vy = -Math.abs(ball.vy) * CONFIG.ball.wallBounce;
      }
    }
    // Rolling friction.
    const speed = length(ball.vx, ball.vy);
    if (speed > 0) {
      const ns = Math.max(0, speed - CONFIG.ball.friction * dt);
      ball.vx = (ball.vx / speed) * ns;
      ball.vy = (ball.vy / speed) * ns;
    }
    // Cosmetic rise: z falls back to the turf; a fast shot lifts highest.
    if (ball.z > 0 || ball.zVel > 0) {
      ball.zVel -= CONFIG.ball.riseGravity * dt;
      ball.z += ball.zVel * dt;
      if (ball.z <= 0) {
        ball.z = 0;
        ball.zVel = 0;
      }
    }
    ball.spin += speed * dt * 0.02;
    if (ball.ignoreTimer > 0) ball.ignoreTimer -= dt;
  }

  // --- goal-line detection: ball fully over the line, inside the mouth ---
  if (!owner) {
    const inMouth = Math.abs(ball.y - P.h / 2) < P.goalWidth / 2 - 4;
    if (inMouth && ball.x + BALL_R < 0) {
      world.events.push({ type: 'goal', team: 'away' }); // into home's goal
    } else if (inMouth && ball.x - BALL_R > P.w) {
      world.events.push({ type: 'goal', team: 'home' });
    }
  }

  // --- loose-ball capture: a slow ball near a player is trapped ---
  if (!owner) {
    const speed = length(ball.vx, ball.vy);
    if (speed < 320) {
      let best = null;
      let bestD = Infinity;
      for (const p of players) {
        if (p.stun > 0) continue;
        if (p.id === ball.ignorePlayer && ball.ignoreTimer > 0) continue;
        const d = dist(p.x, p.y, ball.x, ball.y);
        if (d < PLAYER_R + BALL_R + 6 && d < bestD) {
          best = p;
          bestD = d;
        }
      }
      if (best) {
        ball.owner = best.id;
        best.hasBall = true;
        ball.vx = 0;
        ball.vy = 0;
        world.events.push({ type: 'trap', player: best.id });
      }
    }
  }

  // --- fast-ball deflection off a body (a keeper's glove, a block) ---
  if (!owner) {
    for (const p of players) {
      if (p.id === ball.ignorePlayer && ball.ignoreTimer > 0) continue;
      const d = dist(p.x, p.y, ball.x, ball.y);
      if (d < PLAYER_R + BALL_R && d > 0.01) {
        const speed = length(ball.vx, ball.vy);
        if (speed > 240) {
          const nx = (ball.x - p.x) / d;
          const ny = (ball.y - p.y) / d;
          const dot = ball.vx * nx + ball.vy * ny;
          if (dot < 0) {
            ball.vx -= 2 * dot * nx;
            ball.vy -= 2 * dot * ny;
            ball.vx *= 0.45;
            ball.vy *= 0.45;
            ball.x = p.x + nx * (PLAYER_R + BALL_R + 1);
            ball.y = p.y + ny * (PLAYER_R + BALL_R + 1);
            world.events.push({
              type: p.role === 'keeper' ? 'save' : 'block',
              player: p.id,
            });
          }
        }
      }
    }
  }
}

/** Kick the ball from `player` toward (tx, ty) with charge 0..1. */
export function shootBall(world, player, tx, ty, charge) {
  const ball = world.ball;
  const dx = tx - ball.x;
  const dy = ty - ball.y;
  const d = Math.max(1, length(dx, dy));
  const speed = Math.min(
    CONFIG.ball.maxSpeed,
    CONFIG.ball.shotBaseSpeed + CONFIG.ball.shotChargeSpeed * charge,
  );
  ball.owner = null;
  player.hasBall = false;
  ball.vx = (dx / d) * speed;
  ball.vy = (dy / d) * speed;
  // Rising shot: a hard shot lifts off the turf and comes back down.
  ball.zVel = 90 + 260 * charge;
  ball.z = 2;
  ball.lastTouch = player.id;
  ball.ignorePlayer = player.id;
  ball.ignoreTimer = 0.3;
  world.events.push({ type: 'kick', player: player.id, charge });
}

/** Pass to the teammate best aligned with the aim direction. */
export function passBall(world, player, aimX, aimY) {
  const ball = world.ball;
  let best = null;
  let bestScore = -Infinity;
  const ax = aimX - player.x;
  const ay = aimY - player.y;
  const ad = Math.max(1, length(ax, ay));
  for (const p of world.players) {
    if (p.team !== player.team || p.id === player.id) continue;
    const dx = p.x - player.x;
    const dy = p.y - player.y;
    const dd = Math.max(1, length(dx, dy));
    const align = (dx * ax + dy * ay) / (dd * ad); // 1 = straight at them
    const score = align * 2 - dd / 600; // prefer aligned, then near
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  if (!best) return null;
  ball.owner = null;
  player.hasBall = false;
  const dx = best.x - ball.x;
  const dy = best.y - ball.y;
  const d = Math.max(1, length(dx, dy));
  ball.vx = (dx / d) * CONFIG.ball.passSpeed;
  ball.vy = (dy / d) * CONFIG.ball.passSpeed;
  ball.lastTouch = player.id;
  ball.ignorePlayer = player.id;
  ball.ignoreTimer = 0.3;
  world.events.push({ type: 'pass', player: player.id, to: best.id });
  return best;
}

/** Tackle: steal the ball from a stunned-range opponent, or knock them off it. */
export function tryTackle(world, player) {
  if (player.tackleCooldown > 0 || player.stun > 0) return null;
  player.tackleCooldown = CONFIG.players.tackleCooldownSeconds;
  let victim = null;
  let bestD = CONFIG.players.tackleRadius;
  for (const p of world.players) {
    if (p.team === player.team || p.stun > 0) continue;
    const d = dist(p.x, p.y, player.x, player.y);
    if (d < bestD) {
      bestD = d;
      victim = p;
    }
  }
  if (!victim) {
    world.events.push({ type: 'tackleMiss', player: player.id });
    return null;
  }
  victim.stun = CONFIG.players.tackleStunSeconds;
  if (victim.hasBall) {
    const ball = world.ball;
    ball.owner = null;
    victim.hasBall = false;
    // The ball pops loose toward the tackler's feet.
    const dx = player.x - victim.x;
    const dy = player.y - victim.y;
    const d = Math.max(1, length(dx, dy));
    ball.vx = (dx / d) * 160;
    ball.vy = (dy / d) * 160;
    ball.lastTouch = player.id;
  }
  world.events.push({ type: 'tackle', player: player.id, victim: victim.id });
  return victim;
}
