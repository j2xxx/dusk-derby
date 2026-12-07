// Dusk Derby camera: follow + clamp + zoom, with trauma-based shake.
// Smoothing is 1 - exp(-rate * dt) — the same feel at any frame rate.
// The VIEW is clamped to the pitch, never the centre: when the goal-mouth
// zoom changes the half-view, clamping the centre would show black past
// the edge. Pure math: no DOM, no canvas.
import { CONFIG } from './config.js';
import { clamp } from './physics.js';

const P = CONFIG.pitch;

/** World -> screen scale for a given zoom and viewport. */
export function scaleFor(zoom, viewW, viewH) {
  // Fit the pitch width at zoom 1, with a margin for the crowd strip.
  return Math.min(viewW / (P.w + 160), viewH / (P.h + 200)) * zoom * 1.28;
}

/** Focus point for a preset, given the live match state. */
export function presetFocus(preset, match) {
  const ball = match.ball;
  const goal = { x: P.w, y: P.h / 2 }; // home attacks right; moments live here
  switch (preset.focus) {
    case 'pitch':
      return { x: P.w / 2, y: P.h / 2 };
    case 'shooter': {
      const shooter = match.players.find((p) => p.hasBall) ?? match.players[2];
      return { x: shooter.x * 0.35 + goal.x * 0.65, y: (shooter.y + goal.y) / 2 };
    }
    case 'goal':
      return { x: goal.x - 60, y: goal.y };
    case 'goalCentre':
      // The goal mouth dead centre: what the tight presets use, so the
      // frame is goal + action, not goal + a wedge of empty sky.
      return { x: goal.x, y: goal.y };
    case 'goalLowCentre':
      // Same, held a little low so the bottom crowd strip stays in frame.
      return { x: goal.x, y: goal.y + 60 };
    case 'goalLeft':
      // The home goal, for the mirrored save at the other end.
      return { x: 0, y: P.h / 2 };
    case 'behindGoal':
      // Behind the AWAY goal line, looking back up the pitch: the goal
      // mouth sits left of centre, the net in front, the pitch stretching
      // away to the left. P1 test — see config.js.
      return { x: P.w + 150, y: P.h / 2 };
    case 'goalLow':
      return { x: goal.x - 140, y: goal.y + 60 };
    case 'ball':
    default:
      return { x: ball.x, y: ball.y };
  }
}

export function createCamera() {
  return {
    x: P.w / 2,
    y: P.h / 2,
    zoom: CONFIG.camera.wide_kickoff.zoom,
    targetZoom: CONFIG.camera.wide_kickoff.zoom,
    trauma: 0,
    shakeX: 0,
    shakeY: 0,
    shakeT: 0,
    preset: 'wide_kickoff',
  };
}

/** Add shake trauma (0..1); heavy hits punch, light ones barely move. */
export function addTrauma(camera, amount) {
  camera.trauma = clamp(camera.trauma + amount, 0, 1);
}

/** Point the camera at a preset, smoothly. */
export function setPreset(camera, name) {
  if (!CONFIG.camera[name]) return;
  camera.preset = name;
  camera.targetZoom = CONFIG.camera[name].zoom;
}

/**
 * Step the camera toward its focus. `focus` is the world point to centre
 * on; `dt` is real frame time. Shake decays in real time too, so a
 * hit-stop never freezes the camera off-centre.
 */
export function stepCamera(camera, focus, dt, viewW, viewH) {
  // Smooth follow: exponential, frame-rate independent.
  const t = 1 - Math.exp(-6 * dt);
  camera.x += (focus.x - camera.x) * t;
  camera.y += (focus.y - camera.y) * t;
  const zt = 1 - Math.exp(-4 * dt);
  camera.zoom += (camera.targetZoom - camera.zoom) * zt;

  // Clamp the VIEW: the visible half-extent shrinks as zoom grows.
  const scale = scaleFor(camera.zoom, viewW, viewH);
  const halfW = viewW / 2 / scale;
  const halfH = viewH / 2 / (scale * 0.88); // the 3/4 squash on the y axis
  const margin = 560; // crowd strip + dusk sky + floodlight masts; wide
  // enough that a tight goal-mouth zoom can centre on the goal line itself
  // instead of stopping ~60px short of it (the old 340 margin capped the
  // camera before the goal mouth reached the middle of the frame).
  // The VIEW is still what is clamped, never the centre: the half-view
  // shrinks as zoom grows, so this margin is measured from the pitch edge.
  const minX = -margin + halfW;
  const maxX = P.w + margin - halfW;
  const minY = -margin + halfH;
  const maxY = P.h + margin - halfH;
  camera.x = minX > maxX ? (minX + maxX) / 2 : clamp(camera.x, minX, maxX);
  camera.y = minY > maxY ? (minY + maxY) / 2 : clamp(camera.y, minY, maxY);

  // Trauma shake: summed sines at unrelated rates, never a per-frame buzz.
  if (camera.trauma > 0) {
    camera.trauma = Math.max(0, camera.trauma - 1.4 * dt);
    const s = camera.trauma * camera.trauma;
    camera.shakeT += dt * 30;
    camera.shakeX = 13 * s * Math.sin(camera.shakeT * 1.7);
    camera.shakeY = 9 * s * Math.sin(camera.shakeT * 2.3);
    if (camera.trauma === 0) {
      camera.shakeX = 0;
      camera.shakeY = 0;
    }
  }
  return camera;
}

/** World -> screen transform for the renderer. */
export function viewTransform(camera, viewW, viewH) {
  const scale = scaleFor(camera.zoom, viewW, viewH);
  return {
    scale,
    // The 0.88 squash is the broadcast 3/4 angle: the pitch reads deep.
    sy: scale * 0.88,
    tx: viewW / 2 - (camera.x + camera.shakeX) * scale,
    ty: viewH / 2 - (camera.y + camera.shakeY) * scale * 0.88,
  };
}
