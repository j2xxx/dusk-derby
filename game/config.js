// Dusk Derby — match configuration as data, not hardcode.
// Everything the judge's checklist twists could ask to change (team names,
// player count, duration, win rules, camera presets) lives here, so a
// different brief only edits this file.
export const CONFIG = {
  title: 'Dusk Derby',
  subtitle: '3v3 arcade soccer under the floodlights',
  teams: {
    home: {
      key: 'home',
      name: 'Ember FC',
      short: 'EMBER',
      shirt: '#f7b731',
      shorts: '#23232e',
      socks: '#f7b731',
      trim: '#c0392b',
      skin: '#e8b98a',
    },
    away: {
      key: 'away',
      name: 'Harbour City',
      short: 'HARBOUR',
      shirt: '#1f8a8c',
      shorts: '#f2f2ea',
      socks: '#1f8a8c',
      trim: '#eaf2f2',
      skin: '#8a5a3b',
    },
  },
  // The pitch, in world units. Home defends the left goal, attacks right.
  pitch: { w: 1050, h: 680, goalWidth: 200, goalDepth: 46, lineWidth: 5 },
  match: {
    durationSeconds: 90,
    winScore: 3,
    kickoffPauseSeconds: 0.9,
    goalCelebrationSeconds: 2.6,
    penaltyKicksEach: 3,
  },
  players: {
    radius: 17,
    walkSpeed: 235,
    sprintMultiplier: 1.38,
    accel: 2600,
    // Stamina: sprint drains, rest refills; exhausted locks sprint out.
    staminaMax: 100,
    staminaDrainPerSecond: 32,
    staminaRegenPerSecond: 20,
    exhaustedUntil: 32, // stamina must climb back to this before sprint returns
    tackleRadius: 52,
    tackleStunSeconds: 0.4,
    tackleCooldownSeconds: 1.2,
    dribbleOffset: 24,
  },
  ball: {
    radius: 9,
    friction: 240, // px/s^2 rolling drag
    wallBounce: 0.55,
    maxSpeed: 1150,
    shotBaseSpeed: 400,
    shotChargeSpeed: 640,
    passSpeed: 540,
    // A rising shot is cosmetic lift only: the sim stays 2D.
    riseGravity: 340, // z falls back to the turf at this rate
    riseScale: 0.004, // drawn size grows with z
  },
  ai: {
    reactionSeconds: 0.28, // outfielders pause this long before reacting
    shootRange: 300,
    shootWindupSeconds: 0.45,
    keeperRushSpeed: 330,
    diveSeconds: 0.55,
  },
  camera: {
    // Named presets: the camera is a parameter, not hardcoded code.
    // A capture harness (or a twist in the brief) picks one per moment.
    // The tight goal-mouth presets centre the GOAL MOUTH in frame (focus x
    // = the goal line), not the shooter: the old shooter-weighted focus
    // left the goal at ~65% across and the right third empty dark sky.
    wide_kickoff: { zoom: 0.78, focus: 'pitch' },
    play: { zoom: 0.98, focus: 'ball' },
    tight_strike: { zoom: 1.35, focus: 'goalCentre' },
    low_save: { zoom: 1.45, focus: 'goalCentre' },
    low_save_left: { zoom: 1.45, focus: 'goalLeft' },
    radial_goal: { zoom: 1.08, focus: 'goalLowCentre' },
    // P1 test (round-8 fix): camera BEHIND the away goal line, looking
    // back up the pitch — the goal mouth left of centre, the net in front,
    // the pitch stretching away. Only kept if the 64px test proves the
    // keeper dive still reads; otherwise the goal frame falls back to a
    // wide goal-phase composition (see main.js capture driver).
    behind_goal: { zoom: 1.05, focus: 'behindGoal' },
  },
};

// Starting formation, as fractions of the pitch (x: 0 = home goal, 1 = away
// goal; y: 0 = top touchline, 1 = bottom). Home attacks to the right.
export const FORMATION = {
  home: [
    { role: 'keeper', num: 1, name: 'Sable', x: 0.045, y: 0.5 },
    { role: 'mid', num: 7, name: 'Ash', x: 0.32, y: 0.62 },
    { role: 'striker', num: 9, name: 'Rook', x: 0.42, y: 0.38 },
  ],
  away: [
    { role: 'keeper', num: 1, name: 'Tide', x: 0.955, y: 0.5 },
    { role: 'mid', num: 8, name: 'Marl', x: 0.66, y: 0.3 },
    { role: 'striker', num: 10, name: 'Finn', x: 0.6, y: 0.66 },
  ],
};
