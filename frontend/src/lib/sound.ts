// All sounds are synthesized with the Web Audio API: no audio files, no dependencies.
// Browsers only allow audio after a user gesture, so unlock() is called on the first click.

type Prefs = { sfx: boolean; music: boolean };

const PREFS_KEY = "roulette-sound";
const prefs: Prefs = (() => {
  try {
    return { sfx: true, music: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return { sfx: true, music: false };
  }
})();

let ctx: AudioContext | null = null;
let sfxBus: GainNode;
let musicBus: GainNode;
let musicFilter: BiquadFilterNode;
let noiseBuf: AudioBuffer;

function ac(): AudioContext {
  if (ctx) return ctx;
  ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = 0.7;
  const comp = ctx.createDynamicsCompressor(); // keeps stacked sounds from clipping
  master.connect(comp).connect(ctx.destination);

  sfxBus = ctx.createGain();
  sfxBus.gain.value = prefs.sfx ? 1 : 0;
  sfxBus.connect(master);

  musicFilter = ctx.createBiquadFilter();
  musicFilter.type = "lowpass";
  musicFilter.frequency.value = 1400;
  musicFilter.Q.value = 4;
  musicBus = ctx.createGain();
  musicBus.gain.value = 0;
  musicFilter.connect(musicBus).connect(master);

  noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return ctx;
}

const savePrefs = () => {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
};

// ------------------------------------------------------------------ building blocks

type ToneOpts = {
  type?: OscillatorType;
  at?: number; // seconds from now
  dur?: number;
  gain?: number;
  attack?: number;
  glideTo?: number;
  detune?: number;
  dest?: AudioNode;
};

function tone(freq: number, o: ToneOpts = {}) {
  const c = ac();
  const t = c.currentTime + (o.at ?? 0);
  const dur = o.dur ?? 0.15;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(freq, t);
  if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(o.glideTo, t + dur);
  if (o.detune) osc.detune.value = o.detune;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain ?? 0.2, t + (o.attack ?? 0.005));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(o.dest ?? sfxBus);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

type NoiseOpts = { at?: number; dur?: number; gain?: number; filter?: BiquadFilterType; freq?: number; sweepTo?: number; q?: number; dest?: AudioNode };

function noise(o: NoiseOpts = {}) {
  const c = ac();
  const t = c.currentTime + (o.at ?? 0);
  const dur = o.dur ?? 0.05;
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const f = c.createBiquadFilter();
  f.type = o.filter ?? "bandpass";
  f.frequency.setValueAtTime(o.freq ?? 2000, t);
  if (o.sweepTo) f.frequency.exponentialRampToValueAtTime(o.sweepTo, t + dur);
  f.Q.value = o.q ?? 1;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain ?? 0.2, t + Math.min(0.01, dur / 3));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(o.dest ?? sfxBus);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.05);
}

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const ready = () => ctx !== null && ctx.state === "running";

// ------------------------------------------------------------------ sound effects

let lastTick = 0;
let rolling: { src: AudioBufferSourceNode; gain: GainNode } | null = null;

export const sfx = {
  chip(pitch = 0) {
    if (!ready()) return;
    tone(1100 + pitch * 120, { type: "triangle", dur: 0.07, gain: 0.18, glideTo: 800 + pitch * 90 });
    noise({ dur: 0.03, filter: "highpass", freq: 5000, gain: 0.08 });
  },
  remove() {
    if (!ready()) return;
    tone(700, { type: "triangle", dur: 0.09, gain: 0.14, glideTo: 380 });
  },
  ui() {
    if (!ready()) return;
    tone(660, { dur: 0.04, gain: 0.08 });
  },
  spin() {
    if (!ready()) return;
    noise({ dur: 0.7, filter: "bandpass", freq: 300, sweepTo: 3200, q: 1.5, gain: 0.3 });
    tone(180, { type: "sawtooth", dur: 0.6, gain: 0.05, glideTo: 520 });
  },
  rollStart() {
    if (!ready() || rolling) return;
    const c = ac();
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = 700;
    f.Q.value = 0.8;
    const gain = c.createGain();
    gain.gain.setValueAtTime(0.0001, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.07, c.currentTime + 0.6);
    // a slow wobble makes the noise sound like a ball rolling around the rim
    const lfo = c.createOscillator();
    const lfoGain = c.createGain();
    lfo.frequency.value = 2.2;
    lfoGain.gain.value = 250;
    lfo.connect(lfoGain).connect(f.frequency);
    lfo.start();
    src.connect(f).connect(gain).connect(sfxBus);
    src.start();
    src.onended = () => lfo.stop();
    rolling = { src, gain };
  },
  rollStop() {
    if (!rolling || !ctx) return;
    const { src, gain } = rolling;
    rolling = null;
    gain.gain.cancelScheduledValues(ctx.currentTime);
    gain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12);
    src.stop(ctx.currentTime + 0.6);
  },
  /** Ball hitting a pocket divider. */
  tick() {
    if (!ready()) return;
    const now = performance.now();
    if (now - lastTick < 28) return;
    lastTick = now;
    noise({ dur: 0.025, filter: "bandpass", freq: 3000 + Math.random() * 1800, q: 6, gain: 0.35 });
    tone(2400 + Math.random() * 600, { dur: 0.03, gain: 0.03 });
  },
  land() {
    if (!ready()) return;
    tone(150, { dur: 0.28, gain: 0.45, glideTo: 55 });
    noise({ dur: 0.08, filter: "lowpass", freq: 600, gain: 0.25 });
  },
  win(big: boolean) {
    if (!ready()) return;
    const notes = big ? [72, 76, 79, 84, 88, 91, 96] : [72, 76, 79, 84];
    notes.forEach((m, i) => {
      tone(mtof(m), { type: "triangle", at: i * 0.085, dur: 0.35, gain: 0.16 });
      tone(mtof(m + 12), { type: "sine", at: i * 0.085, dur: 0.25, gain: 0.05 });
    });
    if (big) {
      for (let i = 0; i < 14; i++) tone(mtof(96 + Math.floor(Math.random() * 12)), { at: 0.6 + i * 0.05, dur: 0.12, gain: 0.04 });
    }
  },
  lose() {
    if (!ready()) return;
    tone(mtof(67), { type: "triangle", dur: 0.22, gain: 0.12 });
    tone(mtof(63), { type: "triangle", at: 0.16, dur: 0.4, gain: 0.12, glideTo: mtof(62) });
  },
  claim() {
    if (!ready()) return;
    tone(988, { type: "square", dur: 0.08, gain: 0.06 });
    tone(1319, { type: "square", at: 0.08, dur: 0.35, gain: 0.06 });
  },
  error() {
    if (!ready()) return;
    tone(220, { type: "sawtooth", dur: 0.18, gain: 0.06, glideTo: 160 });
  },
};

// ------------------------------------------------------------------ music: a small synthwave loop

const BPM = 100;
const STEP = 60 / BPM / 4; // 16th note
// Am – F – C – G, one bar each: [bass, chord notes]
const PROGRESSION: [number, number[]][] = [
  [45, [57, 60, 64]],
  [41, [53, 57, 60]],
  [48, [55, 60, 64]],
  [43, [55, 59, 62]],
];

let musicTimer: ReturnType<typeof setInterval> | null = null;
let nextStepTime = 0;
let step = 0;

function scheduleStep(s: number, t: number) {
  const c = ac();
  const [bass, chord] = PROGRESSION[Math.floor(s / 16) % PROGRESSION.length];
  const inBar = s % 16;
  const at = t - c.currentTime;
  const dest = musicFilter;

  if (inBar === 0) {
    for (const m of chord) {
      tone(mtof(m), { type: "sawtooth", at, dur: STEP * 16, gain: 0.025, attack: 0.5, dest });
      tone(mtof(m), { type: "sawtooth", at, dur: STEP * 16, gain: 0.025, attack: 0.5, detune: 9, dest });
    }
  }
  if (inBar % 4 === 0) {
    tone(110, { at, dur: 0.22, gain: 0.22, glideTo: 42, dest: musicBus }); // soft kick, unfiltered
  }
  if ([0, 3, 6, 8, 11, 14].includes(inBar)) {
    tone(mtof(bass), { type: "triangle", at, dur: STEP * 1.8, gain: 0.16, dest });
  }
  if (inBar % 2 === 0) {
    const note = chord[(inBar / 2) % chord.length] + 12 + (inBar >= 8 ? 12 : 0);
    tone(mtof(note), { type: "square", at, dur: STEP * 1.5, gain: 0.018, dest });
  }
  if (inBar % 4 === 2) noise({ at, dur: 0.04, filter: "highpass", freq: 8000, gain: 0.05, dest: musicBus });
}

function musicStart() {
  if (musicTimer || !ready()) return;
  const c = ac();
  musicBus.gain.cancelScheduledValues(c.currentTime);
  musicBus.gain.setTargetAtTime(0.55, c.currentTime, 0.8);
  nextStepTime = c.currentTime + 0.1;
  musicTimer = setInterval(() => {
    // look-ahead scheduler: queue every step that starts in the next 150 ms
    while (nextStepTime < c.currentTime + 0.15) {
      scheduleStep(step++, nextStepTime);
      nextStepTime += STEP;
    }
  }, 30);
}

function musicStop() {
  if (!musicTimer || !ctx) return;
  clearInterval(musicTimer);
  musicTimer = null;
  musicBus.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
}

// ------------------------------------------------------------------ public controls

/** Call from a user gesture (click). Safe to call often. */
export function unlock() {
  const c = ac();
  if (c.state === "suspended") c.resume().then(() => prefs.music && musicStart());
  else if (prefs.music) musicStart();
}

export const getPrefs = (): Prefs => ({ ...prefs });

export function setSfx(on: boolean) {
  prefs.sfx = on;
  savePrefs();
  if (ctx) sfxBus.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.05);
}

export function setMusic(on: boolean) {
  prefs.music = on;
  savePrefs();
  if (on) unlock();
  else musicStop();
}

/** Music opens up (brighter filter) while the ball is rolling. */
export function setTension(on: boolean) {
  if (!ctx) return;
  musicFilter.frequency.setTargetAtTime(on ? 4200 : 1400, ctx.currentTime, on ? 0.6 : 1.2);
}
