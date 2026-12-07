// Dusk Derby replay: a 4-second ring buffer of match snapshots.
// On a goal the game drops to 0.25x live slow motion; the director can
// scrub the buffer. Pure data: no DOM, no canvas.
import { STEP } from './physics.js';

const BUFFER_SECONDS = 4;
const CAPACITY = Math.ceil(BUFFER_SECONDS / STEP);

/** A snapshot is just the moving parts: ball + players + score + clock. */
export function snapshot(match) {
  return {
    t: match.elapsed,
    clock: match.clock,
    score: { ...match.score },
    ball: {
      x: match.ball.x,
      y: match.ball.y,
      z: match.ball.z,
      vx: match.ball.vx,
      vy: match.ball.vy,
      owner: match.ball.owner,
    },
    players: match.players.map((p) => ({
      id: p.id,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      dirX: p.dirX,
      dirY: p.dirY,
      diving: p.diving,
      diveX: p.diveX,
      diveY: p.diveY,
      hasBall: p.hasBall,
      stun: p.stun,
    })),
  };
}

export function createReplay() {
  return { frames: [], head: 0, count: 0 };
}

export function recordFrame(replay, frame) {
  replay.frames[replay.head] = frame;
  replay.head = (replay.head + 1) % CAPACITY;
  if (replay.count < CAPACITY) replay.count += 1;
}

/** Frame `ageSeconds` old (0 = newest). Returns null when empty. */
export function frameAt(replay, ageSeconds) {
  if (replay.count === 0) return null;
  const steps = Math.min(replay.count - 1, Math.max(0, Math.round(ageSeconds / STEP)));
  const idx = (replay.head - 1 - steps + CAPACITY * 2) % CAPACITY;
  return replay.frames[idx] ?? null;
}

export function replayLength(replay) {
  return replay.count * STEP;
}
