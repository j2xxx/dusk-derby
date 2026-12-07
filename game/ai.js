// Dusk Derby AI: one shared outfield policy and one keeper policy.
// Perceive -> decide -> steer, in that order; decisions read the facts the
// perceive step wrote, never the live ball mid-decision. Hysteresis on the
// chase handoff stops two teammates swapping the chase every frame.
// Pure logic: no DOM, no canvas.
import { CONFIG } from './config.js';
import { clamp, dist, length, passBall, shootBall } from './physics.js';

const P = CONFIG.pitch;
const AI = CONFIG.ai;

/** Which way this team attacks: home shoots right, away shoots left. */
export function attackDir(team) {
  return team === 'home' ? 1 : -1;
}

/** The goal this team defends: { x, y } of its mouth centre. */
export function ownGoal(team) {
  return team === 'home' ? { x: 0, y: P.h / 2 } : { x: P.w, y: P.h / 2 };
}

/** The goal this team attacks. */
export function enemyGoal(team) {
  return team === 'home' ? { x: P.w, y: P.h / 2 } : { x: 0, y: P.h / 2 };
}

/**
 * Perceive: write the facts the decision step reads. Runs at the AI tick
 * rate (the caller staggers it), not every physics step.
 */
export function perceive(world, player) {
  const ball = world.ball;
  const mates = world.players.filter((p) => p.team === player.team && p.id !== player.id);
  const nearestMate = mates.reduce(
    (best, p) =>
      dist(p.x, p.y, ball.x, ball.y) < dist(best.x, best.y, ball.x, ball.y) ? p : best,
    player,
  );
  player.ai.nearestToBall = nearestMate.id === player.id;
  player.ai.ballDist = dist(player.x, player.y, ball.x, ball.y);
  player.ai.ballSpeed = length(ball.vx, ball.vy);
  const wasIncoming = player.ai.ballMovingToMyGoal;
  player.ai.ballMovingToMyGoal = isBallHeadingToGoal(world, player.team);
  if (player.ai.ballMovingToMyGoal && !wasIncoming) {
    // The keeper needs a beat to read the shot before committing.
    player.ai.react = Math.max(player.ai.react, 0.18);
  }
  return player.ai;
}

/** True when the loose ball is travelling fast toward this team's goal. */
export function isBallHeadingToGoal(world, team) {
  const ball = world.ball;
  if (ball.owner) return false;
  const goal = ownGoal(team);
  const speed = length(ball.vx, ball.vy);
  if (speed < 260) return false;
  const toGoalX = goal.x - ball.x;
  const toGoalY = goal.y - ball.y;
  const d = Math.max(1, length(toGoalX, toGoalY));
  const align = (ball.vx * toGoalX + ball.vy * toGoalY) / (speed * d);
  return align > 0.86;
}

/**
 * Decide + steer for an outfielder. Returns the desired velocity {x, y}
 * (already speed-capped) and may fire a shot or pass through world events.
 * `controlled` is true for the human's player: AI never drives them.
 */
export function decideOutfielder(world, player, dt) {
  const ball = world.ball;
  const ai = player.ai;
  ai.react -= dt;
  ai.repath -= dt;

  // --- with the ball: dribble at the goal, shoot in range, pass if crowded ---
  if (ball.owner === player.id) {
    if (player.windup > 0) {
      player.windup -= dt;
      if (player.windup <= 0) {
        const goal = enemyGoal(player.team);
        // Aim for a corner, with a seeded wobble so not every shot is perfect.
        const cornerY = goal.y + (world.rng() < 0.5 ? -1 : 1) * (P.goalWidth / 2 - 26);
        shootBall(world, player, goal.x, cornerY, 0.55 + world.rng() * 0.35);
        return { x: 0, y: 0 };
      }
      return { x: 0, y: 0 }; // planting feet during the windup
    }
    const goal = enemyGoal(player.team);
    const dGoal = dist(player.x, player.y, goal.x, goal.y);
    const nearestFoe = world.players
      .filter((p) => p.team !== player.team)
      .reduce((best, p) => (dist(p.x, p.y, player.x, player.y) < dist(best.x, best.y, player.x, player.y) ? p : best));
    const pressure = dist(nearestFoe.x, nearestFoe.y, player.x, player.y);
    if (dGoal < AI.shootRange && pressure > 60) {
      player.windup = AI.shootWindupSeconds;
      return { x: 0, y: 0 };
    }
    if (pressure < 46) {
      // Crowded: lay it off to the teammate in the most space.
      const mate = world.players
        .filter((p) => p.team === player.team && p.id !== player.id && p.role !== 'keeper')
        .sort((a, b) => {
          const fa = Math.min(...world.players.filter((p) => p.team !== player.team).map((p) => dist(p.x, p.y, a.x, a.y)));
          const fb = Math.min(...world.players.filter((p) => p.team !== player.team).map((p) => dist(p.x, p.y, b.x, b.y)));
          return fb - fa;
        })[0];
      if (mate) {
        passBall(world, player, mate.x, mate.y);
        return { x: 0, y: 0 };
      }
    }
    // Dribble at the goal, steering around the nearest defender.
    const dir = steerAround(player, goal.x, goal.y, nearestFoe);
    return scaleToSpeed(dir, CONFIG.players.walkSpeed * 0.92);
  }

  // --- without the ball: nearest chases, the rest hold a formation slot ---
  const chase = ai.nearestToBall && ai.react <= 0;
  if (chase) {
    ai.mode = 'chase';
    // Chase the ball's near future, not where it was.
    const lead = 0.22;
    const tx = ball.x + ball.vx * lead;
    const ty = ball.y + ball.vy * lead;
    return steerTo(player, tx, ty, CONFIG.players.walkSpeed);
  }
  // Hold a formation slot: a point between our goal and the ball, offset
  // by role, so the shape stays readable even when the chase swaps.
  ai.mode = 'hold';
  const slot = formationSlot(world, player);
  const d = dist(player.x, player.y, slot.x, slot.y);
  if (d < 14) return { x: 0, y: 0 };
  return steerTo(player, slot.x, slot.y, CONFIG.players.walkSpeed * 0.85);
}

/** Where a non-chasing outfielder stands: goal-side of the ball, role offset. */
export function formationSlot(world, player) {
  const ball = world.ball;
  const goal = ownGoal(player.team);
  const dir = attackDir(player.team);
  // Anchor halfway between our goal and the ball, pulled toward our half.
  const ax = goal.x + (ball.x - goal.x) * 0.42;
  const ay = P.h / 2 + (ball.y - P.h / 2) * 0.55;
  const lateral = player.role === 'striker' ? 150 : -120;
  return {
    x: clamp(ax + dir * 60, 60, P.w - 60),
    y: clamp(ay + lateral, 70, P.h - 70),
  };
}

/**
 * Decide + steer for a keeper. Tracks the ball along the line, rushes a
 * fast incoming shot, dives when a charge is released at them.
 * Returns the desired velocity.
 */
export function decideKeeper(world, player, dt) {
  const ball = world.ball;
  const goal = ownGoal(player.team);
  const ai = player.ai;
  ai.react -= dt;

  // Diving: committed, no steering until the dive ends.
  if (player.diving > 0) {
    const k = 1 - Math.exp(-7 * dt); // a lunge, not a teleport: a clean corner beats it
    return {
      x: (player.diveX - player.x) * k * 60,
      y: (player.diveY - player.y) * k * 60,
    };
  }

  // A shot is coming at us: rush out a step and commit to the dive.
  if (ai.ballMovingToMyGoal && ai.react <= 0) {
    ai.react = 0.6; // one decision per shot, not one per frame
    const dir = attackDir(player.team);
    // Predict where the ball crosses our line and dive for it, with error.
    const t = Math.abs((goal.x - ball.x) / Math.max(1, Math.abs(ball.vx)));
    const crossY = ball.y + ball.vy * t;
    const err = (world.rng() - 0.5) * 170; // the keeper guesses; a placed shot beats the guess
    player.diving = AI.diveSeconds;
    player.diveX = goal.x + dir * 26;
    player.diveY = clamp(crossY + err, P.h / 2 - P.goalWidth / 2 + 10, P.h / 2 + P.goalWidth / 2 - 10);
    world.events.push({ type: 'dive', player: player.id });
    return { x: 0, y: 0 };
  }

  // Otherwise: shuffle along the line, tracking the ball's y, staying
  // goal-side of it and a step off the line.
  const dir = attackDir(player.team);
  const baseX = goal.x + dir * 34;
  const ty = clamp(
    P.h / 2 + (ball.y - P.h / 2) * 0.42,
    P.h / 2 - P.goalWidth / 2 + 12,
    P.h / 2 + P.goalWidth / 2 - 12,
  );
  const dx = baseX - player.x;
  const dy = ty - player.y;
  const d = length(dx, dy);
  if (d < 6) return { x: 0, y: 0 };
  const speed = Math.min(CONFIG.players.walkSpeed * 0.8, d * 6);
  return { x: (dx / d) * speed, y: (dy / d) * speed };
}

/** Steer toward a point, capped at `speed`. */
export function steerTo(player, tx, ty, speed) {
  const dx = tx - player.x;
  const dy = ty - player.y;
  const d = length(dx, dy);
  if (d < 1) return { x: 0, y: 0 };
  return { x: (dx / d) * speed, y: (dy / d) * speed };
}

/** Steer toward a point, bending around a defender in the way. */
function steerAround(player, tx, ty, foe) {
  let dx = tx - player.x;
  let dy = ty - player.y;
  const d = Math.max(1, length(dx, dy));
  dx /= d;
  dy /= d;
  if (foe) {
    const fd = dist(foe.x, foe.y, player.x, player.y);
    if (fd < 90) {
      // Sidestep: push perpendicular, away from the defender.
      const px = -(foe.y - player.y) / Math.max(1, fd);
      const py = (foe.x - player.x) / Math.max(1, fd);
      const side = px * dx + py * dy >= 0 ? 1 : -1;
      dx += px * side * 0.9;
      dy += py * side * 0.9;
      const nd = Math.max(1, length(dx, dy));
      dx /= nd;
      dy /= nd;
    }
  }
  return { x: dx, y: dy };
}

function scaleToSpeed(v, speed) {
  const d = Math.max(1, length(v.x, v.y));
  return { x: (v.x / d) * speed, y: (v.y / d) * speed };
}
