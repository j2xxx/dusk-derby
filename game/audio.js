// Dusk Derby audio: every sound is synthesized live with WebAudio —
// no audio files. One-shot events fire on the simulation crossing a
// contact marker (kick, save, goal, whistle), so a dropped frame still
// plays the hit. Mute persists in localStorage.
const MUTE_KEY = 'duskderby.muted.v1';

export function createAudio() {
  return {
    ctx: null,
    master: null,
    muted: readMuted(),
    crowd: null, // looping crowd-bed gain node, started on first gesture
  };
}

function readMuted() {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Create (or resume) the context from a user gesture. */
export function ensureAudio(audio) {
  if (!audio.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    audio.ctx = new AC();
    audio.master = audio.ctx.createGain();
    audio.master.gain.value = audio.muted ? 0 : 0.9;
    audio.master.connect(audio.ctx.destination);
  }
  if (audio.ctx.state === 'suspended') void audio.ctx.resume();
  return true;
}

export function setMuted(audio, muted) {
  audio.muted = muted;
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Storage off: the mute lasts this visit only.
  }
  if (audio.master && audio.ctx) {
    audio.master.gain.setTargetAtTime(muted ? 0 : 0.9, audio.ctx.currentTime, 0.02);
  }
}

function tone(audio, { freq, freqEnd, dur, type = 'sine', gain = 0.2, when = 0 }) {
  if (!audio.ctx || !audio.master) return;
  const t0 = audio.ctx.currentTime + when;
  const osc = audio.ctx.createOscillator();
  const g = audio.ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g);
  g.connect(audio.master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise(audio, { dur, gain = 0.2, filterFreq = 1200, when = 0, type = 'bandpass' }) {
  if (!audio.ctx || !audio.master) return;
  const t0 = audio.ctx.currentTime + when;
  const len = Math.max(1, Math.floor(audio.ctx.sampleRate * dur));
  const buf = audio.ctx.createBuffer(1, len, audio.ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = audio.ctx.createBufferSource();
  src.buffer = buf;
  const filter = audio.ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = filterFreq;
  const g = audio.ctx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(audio.master);
  src.start(t0);
}

/** The thump of a boot on the ball; pitch follows the charge. */
export function playKick(audio, charge = 0.5) {
  tone(audio, { freq: 150 - 60 * charge, freqEnd: 55, dur: 0.12, type: 'triangle', gain: 0.5 });
  noise(audio, { dur: 0.06, gain: 0.25, filterFreq: 900 });
}

/** A soft tick for a pass. */
export function playPass(audio) {
  tone(audio, { freq: 620, freqEnd: 420, dur: 0.07, type: 'sine', gain: 0.16 });
}

/** Glove on leather: a save. */
export function playSave(audio) {
  noise(audio, { dur: 0.14, gain: 0.4, filterFreq: 500 });
  tone(audio, { freq: 220, freqEnd: 110, dur: 0.14, type: 'triangle', gain: 0.3 });
}

/** The referee's whistle: one blast, or two for full time. */
export function playWhistle(audio, blasts = 1) {
  for (let i = 0; i < blasts; i++) {
    tone(audio, { freq: 2350, dur: 0.28, type: 'square', gain: 0.07, when: i * 0.4 });
    tone(audio, { freq: 2480, dur: 0.28, type: 'square', gain: 0.05, when: i * 0.4 });
  }
}

/** Goal: a rising three-note cheer over crowd noise. */
export function playGoal(audio) {
  tone(audio, { freq: 392, dur: 0.16, type: 'triangle', gain: 0.3 });
  tone(audio, { freq: 523, dur: 0.16, type: 'triangle', gain: 0.3, when: 0.14 });
  tone(audio, { freq: 659, dur: 0.34, type: 'triangle', gain: 0.34, when: 0.28 });
  noise(audio, { dur: 1.1, gain: 0.16, filterFreq: 2400, when: 0.05 });
}

/** A short UI click for menu buttons. */
export function playClick(audio) {
  tone(audio, { freq: 880, freqEnd: 660, dur: 0.05, type: 'sine', gain: 0.12 });
}
