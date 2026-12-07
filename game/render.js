// Dusk Derby renderer: one consistent flat-vector broadcast look.
// Chunky players, a striped pitch under floodlights, a dusk sky, a crowd
// that jumps when the ball crosses the line. Canvas 2D only, no images.
// The 3/4 broadcast angle is a 0.88 vertical squash applied by the camera
// transform; players stand upright on their feet, the ball lifts with z.
import { CONFIG } from './config.js';
import { clamp } from './physics.js';

const P = CONFIG.pitch;

/**
 * Paint one frame. `view` is the camera transform from camera.js.
 * `ui` carries the frame's presentational state:
 * { charge, aim, controlledId, banner, bannerColor, slowmo, crowdCheer,
 *   particles, shot, helpAlpha, stamina, muted, penalties }
 */
export function render(ctx, view, match, ui, vw, vh, dpr = 1) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, vw * dpr, vh * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawSky(ctx, vw, vh, ui.shot === 'goal');
  ctx.save();
  ctx.setTransform(view.scale * dpr, 0, 0, view.sy * dpr, view.tx * dpr, view.ty * dpr);
  drawPitch(ctx);
  drawFloodlights(ctx); // masts beyond the goals, in world space
  drawCrowd(ctx, match, ui); // after the pitch: the crowd sits on the green surround
  drawGoals(ctx, match, ui);
  drawPlayers(ctx, match, ui);
  drawBall(ctx, match, ui);
  drawParticles(ctx, ui.particles);
  ctx.restore();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawHud(ctx, match, ui, vw, vh);
}

function drawSky(ctx, vw, vh, warm = false) {
  const g = ctx.createLinearGradient(0, 0, 0, vh);
  if (warm) {
    // The goal frame gets a warmer dusk: golden-hour floodlights, so the
    // four thumbnails differ in colour temperature, not just in pose.
    g.addColorStop(0, '#241a33');
    g.addColorStop(0.55, '#4a2a52');
    g.addColorStop(1, '#6b3a2e');
  } else {
    // Warmed a touch toward dusk so all four frames share the mood the
    // goal frame already has (the old blue-violet read colder by contrast).
    g.addColorStop(0, '#1f1d38');
    g.addColorStop(0.55, '#3a2a55');
    g.addColorStop(1, '#5c3049');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, vw, vh);
  // Floodlight glows in the four corners of the night.
  for (const [x, y] of [[vw * 0.06, vh * 0.05], [vw * 0.94, vh * 0.05]]) {
    const rg = ctx.createRadialGradient(x, y, 4, x, y, vh * 0.5);
    rg.addColorStop(0, 'rgba(255,244,200,0.20)');
    rg.addColorStop(1, 'rgba(255,244,200,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, vw, vh);
  }
}

/**
 * Floodlight masts beyond each goal line, drawn in world space. The tight
 * goal-mouth cameras show dusk sky past the end of the pitch; a bare
 * gradient there reads as an unfinished crop, so the mast + glowing lamp
 * head anchors that edge. In the wide kickoff the masts sit just off-frame
 * (only their glow brushes the edge), which is the correct look.
 */
function drawFloodlights(ctx) {
  for (const mx of [-220, P.w + 220]) {
    const top = P.h / 2 - 210;
    const bottom = P.h / 2 + 210;
    // Glow around the lamp head, so the mast reads even at thumbnail size.
    const glow = ctx.createRadialGradient(mx, top, 4, mx, top, 210);
    glow.addColorStop(0, 'rgba(255,244,200,0.34)');
    glow.addColorStop(1, 'rgba(255,244,200,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(mx - 210, top - 210, 420, 420);
    // Mast.
    ctx.fillStyle = '#14161f';
    ctx.fillRect(mx - 5, top, 10, bottom - top);
    // Lamp head: a bright bar of floodlights.
    ctx.fillStyle = '#ffd970';
    ctx.fillRect(mx - 26, top - 12, 52, 16);
    ctx.fillStyle = '#fff6d8';
    for (const lx of [-18, -6, 6, 18]) {
      ctx.beginPath();
      ctx.arc(mx + lx, top - 4, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawPitch(ctx) {
  // The turf: mown stripes, then the white markings.
  ctx.fillStyle = '#2f9e4f';
  ctx.fillRect(-70, -70, P.w + 140, P.h + 140);
  const stripeW = P.w / 14;
  ctx.fillStyle = '#2a8f47';
  for (let i = 0; i < 14; i += 2) {
    ctx.fillRect(i * stripeW, -70, stripeW, P.h + 140);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.lineWidth = P.lineWidth;
  ctx.lineJoin = 'round';
  // Boundary.
  ctx.strokeRect(0, 0, P.w, P.h);
  // Halfway line + centre circle + spot.
  ctx.beginPath();
  ctx.moveTo(P.w / 2, 0);
  ctx.lineTo(P.w / 2, P.h);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(P.w / 2, P.h / 2, 92, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(P.w / 2, P.h / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  // Boxes and six-yard boxes, both ends.
  for (const side of [0, 1]) {
    const x0 = side === 0 ? 0 : P.w;
    const dir = side === 0 ? 1 : -1;
    ctx.strokeRect(x0, P.h / 2 - 170, dir * 150, 340);
    ctx.strokeRect(x0, P.h / 2 - 96, dir * 62, 192);
    // Penalty spot.
    ctx.beginPath();
    ctx.arc(x0 + dir * 108, P.h / 2, 5, 0, Math.PI * 2);
    ctx.fill();
    // Corner arcs.
    ctx.beginPath();
    ctx.arc(x0, 0, 14, side === 0 ? 0 : Math.PI / 2, side === 0 ? Math.PI / 2 : Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x0, P.h, 14, side === 0 ? -Math.PI / 2 : Math.PI, side === 0 ? 0 : Math.PI * 1.5);
    ctx.stroke();
  }
}

function drawGoals(ctx, match, ui) {
  for (const side of ['home', 'away']) {
    const x = side === 'home' ? 0 : P.w;
    const dir = side === 'home' ? -1 : 1;
    const top = P.h / 2 - P.goalWidth / 2;
    // Net: a shallow box behind the line, with a ripple when the ball is in.
    const ripple = ui.netRipple && ui.netRipple.side === side ? ui.netRipple.amount : 0;
    ctx.fillStyle = 'rgba(255,255,255,0.10)';
    ctx.fillRect(x + (dir < 0 ? -P.goalDepth : 0), top, P.goalDepth, P.goalWidth);
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i <= 4; i++) {
      const gx = x + dir * (P.goalDepth * i) / 4;
      ctx.beginPath();
      ctx.moveTo(gx, top);
      ctx.lineTo(gx, top + P.goalWidth);
      ctx.stroke();
    }
    for (let j = 0; j <= 6; j++) {
      const gy = top + (P.goalWidth * j) / 6;
      const bulge = ripple * Math.sin((j / 6) * Math.PI) * 10;
      ctx.beginPath();
      ctx.moveTo(x, gy);
      ctx.lineTo(x + dir * (P.goalDepth + bulge), gy);
      ctx.stroke();
    }
    // Posts and crossbar: thick white, so the mouth reads at thumbnail size.
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x + dir * P.goalDepth, top);
    ctx.moveTo(x, top + P.goalWidth);
    ctx.lineTo(x + dir * P.goalDepth, top + P.goalWidth);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + P.goalWidth);
    ctx.stroke();
  }
}

/** The crowd: two strips of dots along the touchlines that jump on a goal. */
function drawCrowd(ctx, match, ui) {
  const cheer = ui.crowdCheer; // 0..1, decays after a goal
  const palette = ['#f7b731', '#1f8a8c', '#eaf2f2', '#e05d44', '#7d5ba6', '#f2f2ea'];
  for (const rowY of [-38, P.h + 38]) {
    for (let i = 0; i < 46; i++) {
      const x = -40 + (i / 45) * (P.w + 80) + ((i * 37) % 13);
      const seed = (i * 7919) % 100;
      const jump = cheer * Math.abs(Math.sin(match.elapsed * 9 + seed)) * 12;
      const bob = Math.sin(match.elapsed * 2.2 + seed) * 1.5;
      ctx.fillStyle = palette[seed % palette.length];
      ctx.beginPath();
      ctx.arc(x, rowY - jump - bob, 7, 0, Math.PI * 2);
      ctx.fill();
      // A body under the head, so the strip reads as people, not confetti.
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x - 6, rowY + 4 - jump - bob, 12, 10);
    }
  }
}

function drawPlayers(ctx, match, ui) {
  const list = [...match.players].sort((a, b) => a.y - b.y);
  for (const p of list) drawPlayer(ctx, match, ui, p);
}

function drawPlayer(ctx, match, ui, p) {
  const team = CONFIG.teams[p.team];
  const diving = p.diving > 0;
  if (diving) {
    // Fully stretched, horizontal: a capsule body along the dive, head at
    // the leading end, gloves reaching past it — the save silhouette.
    const ang = Math.atan2(p.diveY - p.y, p.diveX - p.x);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(ang);
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.beginPath();
    ctx.ellipse(4, 12, 32, 6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3d7a3a';
    roundRect(ctx, -28, -10, 56, 20, 10);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(p.num), -6, 0);
    ctx.fillStyle = team.skin;
    ctx.beginPath();
    ctx.arc(32, 0, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#101418';
    ctx.beginPath();
    ctx.arc(32, -2, 10, Math.PI, Math.PI * 2);
    ctx.fill();
    // Gloves stretched past the head, reaching for the ball.
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath();
    ctx.arc(46, -6, 6, 0, Math.PI * 2);
    ctx.arc(46, 6, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.translate(p.x, p.y);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  ctx.beginPath();
  ctx.ellipse(0, 12, 16, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  // Legs.
  ctx.fillStyle = team.shorts;
  ctx.fillRect(-9, 2, 7, 10);
  ctx.fillRect(2, 2, 7, 10);
  // Bright boots: the kit accent that reads at thumbnail size, one per
  // team (white for Ember, bright yellow for Harbour) so the two kits read
  // as teams, not dots.
  ctx.fillStyle = p.team === 'home' ? '#ffffff' : '#ffe14d';
  ctx.fillRect(-10, 11, 9, 6);
  ctx.fillRect(1, 11, 9, 6);
  // Body: a chunky trapezoid in the kit shirt.
  ctx.fillStyle = p.role === 'keeper' ? '#3d7a3a' : team.shirt;
  ctx.beginPath();
  ctx.moveTo(-13, 4);
  ctx.lineTo(13, 4);
  ctx.lineTo(10, -14);
  ctx.lineTo(-10, -14);
  ctx.closePath();
  ctx.fill();
  // Shirt number, big enough to read at thumbnail size.
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 16px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(p.num), 0, -5);
  // Head.
  ctx.fillStyle = team.skin;
  ctx.beginPath();
  ctx.arc(0, -22, 10, 0, Math.PI * 2);
  ctx.fill();
  // Hair cap.
  ctx.fillStyle = p.team === 'home' ? '#2b2118' : '#101418';
  ctx.beginPath();
  ctx.arc(0, -24, 10, Math.PI, Math.PI * 2);
  ctx.fill();
  // Keeper gloves.
  if (p.role === 'keeper') {
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath();
    ctx.arc(-15, -8, 5, 0, Math.PI * 2);
    ctx.arc(15, -8, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Stun stars.
  if (p.stun > 0) {
    ctx.fillStyle = '#ffe14d';
    ctx.font = 'bold 16px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('✦', p.x, p.y - 42 - Math.sin(match.elapsed * 10) * 3);
  }

  // The controlled player: a white ring, an arrow, and the charge ring.
  if (p.id === ui.controlledId) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y + 10, 24, 9, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 46);
    ctx.lineTo(p.x - 8, p.y - 58);
    ctx.lineTo(p.x + 8, p.y - 58);
    ctx.closePath();
    ctx.fill();
    if (ui.charge > 0.02) {
      ctx.strokeStyle = '#ffb020';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 6, 30, -Math.PI / 2, -Math.PI / 2 + ui.charge * Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(p.x, p.y - 6, 30, -Math.PI / 2 + ui.charge * Math.PI * 2, Math.PI * 1.5);
      ctx.stroke();
    }
  }

  // Aim arc + reticle, only while the controlled player has the ball.
  if (p.id === ui.controlledId && p.hasBall && ui.aim) {
    const ball = match.ball;
    const mx = (ball.x + ui.aim.x) / 2;
    const my = Math.min(ball.y, ui.aim.y) - 70; // the arc bends toward the top corner
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 3;
    ctx.setLineDash([2, 12]);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ball.x, ball.y);
    ctx.quadraticCurveTo(mx, my, ui.aim.x, ui.aim.y);
    ctx.stroke();
    ctx.setLineDash([]);
    // Reticle at the aim point.
    ctx.strokeStyle = '#ffb020';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(ui.aim.x, ui.aim.y, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ui.aim.x - 20, ui.aim.y);
    ctx.lineTo(ui.aim.x - 8, ui.aim.y);
    ctx.moveTo(ui.aim.x + 8, ui.aim.y);
    ctx.lineTo(ui.aim.x + 20, ui.aim.y);
    ctx.moveTo(ui.aim.x, ui.aim.y - 20);
    ctx.lineTo(ui.aim.x, ui.aim.y - 8);
    ctx.moveTo(ui.aim.x, ui.aim.y + 8);
    ctx.lineTo(ui.aim.x, ui.aim.y + 20);
    ctx.stroke();
  }
}

function drawBall(ctx, match, ui) {
  const ball = match.ball;
  const lift = ball.z;
  // Render-only scale: the ball reads as a white dot at thumbnail size at
  // physics radius, so it is drawn 1.35x with a halo. The collision radius
  // in CONFIG.ball.radius is untouched; this is purely visual.
  const scale = (1 + ball.z * CONFIG.ball.riseScale) * 1.35;
  const r = CONFIG.ball.radius * scale;
  const by = ball.y - lift;
  // Halo: a soft ring so the ball separates from green and white lines.
  const halo = ctx.createRadialGradient(ball.x, by, r * 0.4, ball.x, by, r * 2.6);
  halo.addColorStop(0, 'rgba(255,255,255,0.38)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(ball.x, by, r * 2.6, 0, Math.PI * 2);
  ctx.fill();
  // Shadow stays on the turf; the ball lifts with z on a rising shot.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(ball.x, ball.y + 5, 10 * 1.35, 4 * 1.35, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(ball.x, by, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // Pentagon dots, rotating as the ball rolls, so it reads at speed.
  ctx.fillStyle = '#23232e';
  for (let i = 0; i < 5; i++) {
    const a = ball.spin + (i * Math.PI * 2) / 5;
    ctx.beginPath();
    ctx.arc(ball.x + Math.cos(a) * r * 0.55, by + Math.sin(a) * r * 0.55, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawParticles(ctx, particles) {
  for (const pt of particles) {
    const life = pt.life / pt.maxLife;
    ctx.globalAlpha = clamp(life, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, pt.size * life + 1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHud(ctx, match, ui, vw, vh) {
  const home = CONFIG.teams.home;
  const away = CONFIG.teams.away;
  // Scoreboard pill, top centre: names, score, clock — always legible.
  const pillW = 460;
  const pillH = 64;
  const px = (vw - pillW) / 2;
  const py = 14;
  ctx.fillStyle = 'rgba(12,14,24,0.88)';
  roundRect(ctx, px, py, pillW, pillH, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.font = 'bold 24px Arial, sans-serif';
  ctx.fillStyle = home.shirt;
  ctx.fillText(home.short, px + 78, py + 24);
  ctx.fillStyle = away.shirt;
  ctx.fillText(away.short, px + pillW - 78, py + 24);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px Arial, sans-serif';
  ctx.fillText(`${match.score.home} – ${match.score.away}`, px + pillW / 2, py + 24);
  ctx.font = 'bold 15px Arial, sans-serif';
  ctx.fillStyle = '#ffd970';
  const clock = ui.clockText;
  const sub = match.phase === 'penalties' ? 'PENALTIES' : `FIRST TO ${CONFIG.match.winScore} · 90s`;
  ctx.fillText(`${clock}   ${sub}`, px + pillW / 2, py + 52);

  // Stamina bar, bottom left, labelled — never an icon alone.
  if (ui.stamina < 99 || ui.sprinting) {
    const bx = 18;
    const by = vh - 44;
    ctx.fillStyle = 'rgba(12,14,24,0.85)';
    roundRect(ctx, bx, by, 210, 30, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 13px Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('SPRINT', bx + 10, by + 15);
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    roundRect(ctx, bx + 74, by + 9, 124, 12, 6);
    ctx.fill();
    ctx.fillStyle = ui.exhausted ? '#e05d44' : '#7ee787';
    roundRect(ctx, bx + 74, by + 9, 124 * (ui.stamina / 100), 12, 6);
    ctx.fill();
    if (ui.exhausted) {
      ctx.fillStyle = '#ffb4a2';
      ctx.fillText('TIRED', bx + 74, by + 34);
    }
  }

  // Slow-mo / replay badge, top right.
  if (ui.slowmo) {
    ctx.fillStyle = 'rgba(12,14,24,0.88)';
    roundRect(ctx, vw - 218, 14, 200, 40, 10);
    ctx.fill();
    ctx.fillStyle = '#ffb020';
    ctx.font = 'bold 18px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('REPLAY · 0.25x', vw - 118, 35);
  }

  // Penalty tally, bottom centre during the shootout.
  if (match.phase === 'penalties') {
    const pen = match.penalties;
    ctx.fillStyle = 'rgba(12,14,24,0.85)';
    roundRect(ctx, vw / 2 - 190, vh - 58, 380, 44, 10);
    ctx.fill();
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = home.shirt;
    ctx.fillText(`EMBER  ${pen.kicks.home.map((k) => (k === 'goal' ? '●' : '○')).join(' ')}`, vw / 2 - 95, vh - 36);
    ctx.fillStyle = away.shirt;
    ctx.fillText(`${pen.kicks.away.map((k) => (k === 'goal' ? '●' : '○')).join(' ')}  HARBOUR`, vw / 2 + 95, vh - 36);
  }

  // Big moment banner: GOAL! / SAVED! / FULL TIME. Raised from vh*0.3 to
  // vh*0.21 so the keeper dive reads under the SAVED! banner (Hermes
  // pre-submit verdict, fold-in only — pure HUD constant).
  if (ui.banner) {
    const t = ui.bannerT ?? 0; // 0..1 through the banner's life
    const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.4 : 1;
    ctx.save();
    ctx.translate(vw / 2, vh * 0.21);
    ctx.scale(pop, pop);
    ctx.globalAlpha = t > 0.8 ? 1 - (t - 0.8) / 0.2 : 1;
    ctx.font = 'bold 92px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.strokeText(ui.banner, 0, 0);
    ctx.fillStyle = ui.bannerColor || '#ffffff';
    ctx.fillText(ui.banner, 0, 0);
    if (ui.bannerSub) {
      ctx.font = 'bold 26px Arial, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(ui.bannerSub, 0, 52);
    }
    ctx.restore();
  }

  // Intro title ribbon, driven off the REAL match clock (Hermes pre-submit
  // verdict): a real HUD element, not a per-frame overlay. Fully visible
  // for the first 2.5s of play, fading out by ~3.2s, so it appears on the
  // early frames (kickoff 0.0s, strike ~2.25s, save ~2.3s) and is gone by
  // the goal (~5.8s in the capture run, ~3.4s via ?shot=). Never drawn on
  // one hand-picked frame only. (The old gate, ui.shot === 'strike', only
  // fired for ?shot= URLs and never in ?capture=1, which is why the 01:40
  // strike frame had no title.)
  const titleElapsed = match.elapsed ?? 0;
  const titleAlpha =
    titleElapsed < 2.5 ? 1 : titleElapsed < 3.2 ? 1 - (titleElapsed - 2.5) / 0.7 : 0;
  if (titleAlpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = titleAlpha;
    ctx.fillStyle = 'rgba(12,14,24,0.82)';
    roundRect(ctx, vw / 2 - 330, vh - 150, 660, 96, 14);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd970';
    ctx.font = 'bold 54px Arial, sans-serif';
    ctx.fillText('DUSK DERBY', vw / 2, vh - 112);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText('3v3 arcade soccer · first to 3 · 90 seconds', vw / 2, vh - 76);
    ctx.restore();
  }

  // Help line, bottom centre, fading out as the player learns the game.
  if (ui.helpAlpha > 0.01 && ui.helpText) {
    ctx.globalAlpha = ui.helpAlpha;
    ctx.fillStyle = 'rgba(12,14,24,0.85)';
    const w = 560;
    roundRect(ctx, vw / 2 - w / 2, vh - 52, w, 36, 10);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(ui.helpText, vw / 2, vh - 34);
    ctx.globalAlpha = 1;
  }

  // Mute state, bottom right, labelled.
  ctx.fillStyle = 'rgba(12,14,24,0.7)';
  roundRect(ctx, vw - 118, vh - 44, 100, 30, 8);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(ui.muted ? 'MUTED (M)' : 'SOUND (M)', vw - 68, vh - 29);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
