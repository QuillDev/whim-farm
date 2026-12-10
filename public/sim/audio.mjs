// Procedural Web Audio sound effects (shared by the home page and 3D simulator).
let audioCtx = null;

function getContext() {
  if (!audioCtx) {
    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContextCtor();
  }
  return audioCtx;
}

export function resumeAudio() {
  try {
    getContext().resume?.();
  } catch {
    // Audio unavailable; continue silently.
  }
}

export function playMoo(pitch = 1, volume = 0.35) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    const dur = 1.1;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    for (const detune of [0, 1.5]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime((130 + detune) * pitch, t);
      osc.frequency.linearRampToValueAtTime((165 + detune) * pitch, t + 0.25);
      osc.frequency.linearRampToValueAtTime((110 + detune) * pitch, t + dur);
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + dur);
    }

    filter.type = 'lowpass';
    filter.Q.value = 6;
    filter.frequency.setValueAtTime(400, t);
    filter.frequency.linearRampToValueAtTime(1100, t + 0.3);
    filter.frequency.linearRampToValueAtTime(350, t + dur);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.12);
    gain.gain.setValueAtTime(volume, t + dur - 0.3);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    filter.connect(gain);
    gain.connect(ctx.destination);
  } catch {
    // No audio, still a cow.
  }
}

export function playCrunch() {
  try {
    const ctx = getContext();
    const t0 = ctx.currentTime;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 0.12, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
    }
    for (let i = 0; i < 4; i++) {
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      src.buffer = buf;
      filter.type = 'bandpass';
      filter.frequency.value = 1800 + Math.random() * 1500;
      gain.gain.value = 0.25;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(t0 + i * 0.28);
    }
  } catch {
    // Ignore audio failures.
  }
}

export function playSnort(volume = 0.3) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    for (const [offset, dur] of [
      [0, 0.35],
      [0.45, 0.5],
    ]) {
      const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 1.5);
      }
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      src.buffer = buf;
      filter.type = 'lowpass';
      filter.frequency.value = 700;
      gain.gain.value = volume;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(t + offset);
    }
  } catch {
    // Ignore audio failures.
  }
}

export function playBonk() {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.3);
    gain.gain.setValueAtTime(0.4, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.36);
  } catch {
    // Ignore audio failures.
  }
}

export function playBrush() {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    const dur = 1.6;

    // Motor whine spinning up and down
    const motor = ctx.createOscillator();
    const motorGain = ctx.createGain();
    const motorFilter = ctx.createBiquadFilter();
    motor.type = 'sawtooth';
    motor.frequency.setValueAtTime(45, t);
    motor.frequency.linearRampToValueAtTime(110, t + 0.5);
    motor.frequency.linearRampToValueAtTime(70, t + dur);
    motorFilter.type = 'lowpass';
    motorFilter.frequency.value = 500;
    motorGain.gain.setValueAtTime(0.0001, t);
    motorGain.gain.exponentialRampToValueAtTime(0.12, t + 0.2);
    motorGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    motor.connect(motorFilter);
    motorFilter.connect(motorGain);
    motorGain.connect(ctx.destination);
    motor.start(t);
    motor.stop(t + dur);

    // Bristles: swishy filtered noise wobbling with the spin
    const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    const noiseFilter = ctx.createBiquadFilter();
    const noiseGain = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    noise.buffer = buf;
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 3200;
    noiseFilter.Q.value = 0.8;
    lfo.frequency.value = 7;
    lfoGain.gain.value = 0.06;
    lfo.connect(lfoGain);
    lfoGain.connect(noiseGain.gain);
    noiseGain.gain.setValueAtTime(0.0001, t);
    noiseGain.gain.exponentialRampToValueAtTime(0.12, t + 0.15);
    noiseGain.gain.setValueAtTime(0.12, t + dur - 0.5);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(t);
    lfo.start(t);
    lfo.stop(t + dur);
  } catch {
    // Ignore audio failures.
  }
}

// Squeaky gate: a bright two-strike cowbell.
export function playBell(volume = 0.25) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    for (const [offset, freq] of [[0, 880], [0.18, 1175]]) {
      for (const ratio of [1, 2.76]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq * ratio;
        gain.gain.setValueAtTime(0.0001, t + offset);
        gain.gain.exponentialRampToValueAtTime(volume / ratio, t + offset + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + offset + 0.7);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t + offset);
        osc.stop(t + offset + 0.72);
      }
    }
  } catch {
    // Ignore audio failures.
  }
}

// Nose for trouble: three short sniffs.
export function playSniff(volume = 0.18) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const dur = 0.12;
      const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let j = 0; j < data.length; j++) data[j] = (Math.random() * 2 - 1) * Math.sin((Math.PI * j) / data.length);
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      src.buffer = buf;
      filter.type = 'bandpass';
      filter.frequency.value = 2400;
      gain.gain.value = volume;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(t + i * 0.16);
    }
  } catch {
    // Ignore audio failures.
  }
}

// Dinner bell: one struck chime, panned toward its patch. Higher pitch for rarer food.
export function playChime(freq = 660, pan = 0, delay = 0, volume = 0.2) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime + delay;
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) {
      panner.pan.value = pan;
      panner.connect(ctx.destination);
    }
    for (const ratio of [1, 2.4]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq * ratio;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume / ratio, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
      osc.connect(gain);
      gain.connect(panner ?? ctx.destination);
      osc.start(t);
      osc.stop(t + 1.12);
    }
  } catch {
    // Ignore audio failures.
  }
}

// Muddy boots: a wet plop.
export function playClod(volume = 0.25) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, t);
    osc.frequency.exponentialRampToValueAtTime(70, t + 0.18);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  } catch {
    // Ignore audio failures.
  }
}

// Fence runner: a rising rush of air.
export function playWhoosh(volume = 0.2) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    const dur = 0.6;
    const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / data.length);
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    src.buffer = buf;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(400, t);
    filter.frequency.exponentialRampToValueAtTime(2400, t + dur);
    gain.gain.value = volume;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(t);
  } catch {
    // Ignore audio failures.
  }
}

// Hay fever: a breathy build-up and a sharp achoo.
export function playSneeze(volume = 0.3) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    for (const [start, dur, freq, vol] of [[0, 0.35, 900, volume * 0.4], [0.4, 0.18, 2600, volume]]) {
      const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let j = 0; j < data.length; j++) data[j] = (Math.random() * 2 - 1) * Math.sin((Math.PI * j) / data.length);
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      src.buffer = buf;
      filter.type = 'bandpass';
      filter.frequency.value = freq;
      gain.gain.value = vol;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      src.start(t + start);
    }
  } catch {
    // Ignore audio failures.
  }
}

// Golden goose: a short nasal honk.
export function playHonk(volume = 0.2) {
  try {
    const ctx = getContext();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(420, t);
    osc.frequency.exponentialRampToValueAtTime(300, t + 0.22);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.27);
  } catch {
    // Ignore audio failures.
  }
}
