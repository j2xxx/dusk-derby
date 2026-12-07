// Dusk Derby director (F2): a live panel for staging moments, freezing
// the sim, changing time scale, and scrubbing the 4-second replay buffer.
// Dev-only: the boot code only opens it with ?dev=1 (off by default in the
// shipped build). It is a debug and capture tool, not gameplay: it never
// writes match state directly, only calls the hooks the boot code hands it.
export function createDirector(panel, hooks) {
  panel.innerHTML = `
    <h2>Director <span class="dim">F2 to hide</span></h2>
    <pre id="dirState">—</pre>
    <div class="row">
      <button data-act="goal-home">Goal: Ember</button>
      <button data-act="goal-away">Goal: Harbour</button>
      <button data-act="save">Stage a save</button>
      <button data-act="kickoff">Kickoff reset</button>
    </div>
    <div class="row">
      <button data-act="freeze">Freeze</button>
      <button data-act="ts-025">0.25x</button>
      <button data-act="ts-05">0.5x</button>
      <button data-act="ts-1">1x</button>
      <button data-act="ts-2">2x</button>
    </div>
    <label>Replay scrub <span id="dirScrubLabel">live</span>
      <input id="dirScrub" type="range" min="0" max="4" step="0.05" value="0">
    </label>
    <p class="dim">Scrubbing pauses live play and shows the replay buffer.
    Drag back to 0 to return to live.</p>
  `;
  const stateEl = panel.querySelector('#dirState');
  const scrub = panel.querySelector('#dirScrub');
  const scrubLabel = panel.querySelector('#dirScrubLabel');
  let frozen = false;

  panel.addEventListener('click', (e) => {
    const act = e.target?.dataset?.act;
    if (!act) return;
    if (act === 'goal-home') hooks.triggerGoal('home');
    if (act === 'goal-away') hooks.triggerGoal('away');
    if (act === 'save') hooks.triggerSave();
    if (act === 'kickoff') hooks.resetKickoff();
    if (act === 'freeze') {
      frozen = !frozen;
      hooks.setFrozen(frozen);
      e.target.textContent = frozen ? 'Unfreeze' : 'Freeze';
    }
    if (act.startsWith('ts-')) hooks.setTimescale(Number(act.slice(3)));
  });
  scrub.addEventListener('input', () => {
    const age = Number(scrub.value);
    scrubLabel.textContent = age <= 0.01 ? 'live' : `${age.toFixed(2)}s ago`;
    hooks.scrubReplay(age);
  });

  return {
    /** Refresh the state readout. Call once a frame while visible. */
    update(state) {
      const ball = state.match.ball;
      const controlled = state.match.players.find((p) => p.id === state.controlledId);
      stateEl.textContent = [
        `phase: ${state.match.phase}   clock: ${state.match.clock.toFixed(1)}s`,
        `score: EMBER ${state.match.score.home} – ${state.match.score.away} HARBOUR`,
        `ball: (${ball.x.toFixed(0)}, ${ball.y.toFixed(0)}) v=${Math.hypot(ball.vx, ball.vy).toFixed(0)} owner=${ball.owner ?? 'loose'}`,
        `controlled: ${controlled ? `${controlled.name} #${controlled.num} (${controlled.team})` : 'none'} stamina=${controlled ? controlled.stamina.toFixed(0) : '—'}`,
        `camera: ${state.camera.preset} zoom=${state.camera.zoom.toFixed(2)} trauma=${state.camera.trauma.toFixed(2)}`,
        `timescale: ${state.timescale}x  frozen: ${frozen}  replay: ${state.replayLength.toFixed(1)}s buffered`,
        `penalties: ${state.match.penalties.active ? `${state.match.penalties.kicks.home.length}v${state.match.penalties.kicks.away.length} round ${state.match.penalties.round}` : 'off'}`,
      ].join('\n');
    },
    get frozen() {
      return frozen;
    },
  };
}
