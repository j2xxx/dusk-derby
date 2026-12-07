// Dusk Derby input: named actions over raw keys, edge vs held reads, and
// a small buffer so a pass or tackle pressed a beat early still fires.
// Keyboard + mouse only (the bounty plays on desktop). Gameplay reads
// actions (move, shoot, pass, tackle, switch, sprint); bindings are data.
export const ACTIONS = {
  up: ['KeyW', 'ArrowUp'],
  down: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  pass: ['Space'],
  tackle: ['KeyE'],
  switch: ['KeyQ'],
  sprint: ['ShiftLeft', 'ShiftRight'],
  pause: ['KeyP', 'Escape'],
  mute: ['KeyM'],
  help: ['KeyH'],
  director: ['F2'],
  confirm: ['Enter'],
};

const BUFFER_WINDOW = 0.15; // seconds a discrete press stays live

export function createInput() {
  return {
    held: new Set(), // physical codes currently down
    pressed: new Set(), // codes pressed since the last frame was read
    mouseX: 0,
    mouseY: 0,
    mouseDown: false,
    mousePressed: false, // left button pressed since last read
    mouseReleased: false, // left button released since last read
    lastDevice: 'keyboard',
    buffer: new Map(), // action -> game time of its latest press
    time: 0,
    onAction: null, // (action) => void, for edge actions the game polls
  };
}

/** Wire DOM listeners; call once from the boot code. */
export function attachInput(input, element) {
  const codeOf = (e) => e.code;
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    input.held.add(codeOf(e));
    input.pressed.add(codeOf(e));
    input.lastDevice = 'keyboard';
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (input.onAction) {
      for (const [action, codes] of Object.entries(ACTIONS)) {
        if (codes.includes(e.code)) input.onAction(action);
      }
    }
  });
  window.addEventListener('keyup', (e) => {
    input.held.delete(codeOf(e));
  });
  element.addEventListener('mousemove', (e) => {
    const rect = element.getBoundingClientRect();
    input.mouseX = e.clientX - rect.left;
    input.mouseY = e.clientY - rect.top;
    input.lastDevice = 'mouse';
  });
  element.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    input.mouseDown = true;
    input.mousePressed = true;
    input.lastDevice = 'mouse';
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button !== 0) return;
    input.mouseDown = false;
    input.mouseReleased = true;
  });
  element.addEventListener('contextmenu', (e) => e.preventDefault());
}

/** True while any binding of the action is held. */
export function actionHeld(input, action) {
  return ACTIONS[action]?.some((c) => input.held.has(c)) ?? false;
}

/** True on the frame the action was pressed (edge read). */
export function actionPressed(input, action) {
  return ACTIONS[action]?.some((c) => input.pressed.has(c)) ?? false;
}

/** The WASD/arrow move axis, radial-deadzoned and length-capped at 1. */
export function moveAxis(input) {
  let x = 0;
  let y = 0;
  if (actionHeld(input, 'left')) x -= 1;
  if (actionHeld(input, 'right')) x += 1;
  if (actionHeld(input, 'up')) y -= 1;
  if (actionHeld(input, 'down')) y += 1;
  const len = Math.hypot(x, y);
  if (len < 0.01) return { x: 0, y: 0 };
  // Diagonals are not faster: cap the vector length at 1.
  const s = Math.min(1, len) / len;
  return { x: x * s, y: y * s };
}

/** Remember a discrete press so it can fire when it becomes legal. */
export function bufferPress(input, action) {
  input.buffer.set(action, input.time);
}

/** Consume a buffered press if it is still inside its window. */
export function consumeBuffer(input, action) {
  const at = input.buffer.get(action);
  if (at === undefined || input.time - at > BUFFER_WINDOW) return false;
  input.buffer.delete(action);
  return true;
}

/** Advance game time. Call once a frame. */
export function endFrame(input, dt) {
  input.time += dt;
}

/**
 * Clear the per-frame edge sets. Call once a frame, AFTER polling the
 * edges — never at the end of the frame: an event that arrives between
 * the poll and the end would be wiped before any frame ever saw it.
 */
export function clearEdges(input) {
  input.pressed.clear();
  input.mousePressed = false;
  input.mouseReleased = false;
}
