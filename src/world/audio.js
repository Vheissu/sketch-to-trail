// Sound, made in the browser: tyre noise that follows the speed, wind, a
// thump on the landing and a scuffle on the crash. No files to ship.

export function createAudio() {
  let ctx = null;
  let master = null;
  let roll = null;
  let wind = null;
  let muted = false;

  function noiseBuffer(seconds) {
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      // Brown-ish noise: softer than white, more like gravel.
      last = (last + (Math.random() * 2 - 1) * 0.08) * 0.985;
      data[i] = last * 3.2;
    }
    return buf;
  }

  function loop(buffer, type, freq, q) {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master);
    src.start();
    return { filter, gain };
  }

  function ensure() {
    if (ctx) return true;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    ctx = new Ctx();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    const buf = noiseBuffer(2.5);
    roll = loop(buf, 'bandpass', 500, 0.9);
    wind = loop(buf, 'lowpass', 320, 0.4);
    return true;
  }

  function burst({ freq = 300, q = 1, gain = 0.5, attack = 0.005, decay = 0.2, type = 'bandpass' }) {
    if (!ctx || muted) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer(Math.max(0.1, attack + decay));
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(gain, now + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, now + attack + decay);
    src.connect(filter).connect(g).connect(master);
    src.start(now);
    src.stop(now + attack + decay + 0.05);
  }

  function tone(freq, duration, gain = 0.12) {
    if (!ctx || muted) return;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g).connect(master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  return {
    /** Call from a click or key press: browsers only start audio on a gesture. */
    resume() {
      if (!ensure()) return;
      if (ctx.state === 'suspended') ctx.resume();
    },
    setMuted(on) {
      muted = Boolean(on);
      if (master) master.gain.value = muted ? 0 : 0.5;
    },
    get muted() {
      return muted;
    },
    /** Follow the ride: tyre noise on the ground, wind at speed. */
    ride({ speed = 0, air = false, rough = 0, water = false, active = true }) {
      if (!ctx) return;
      const now = ctx.currentTime;
      const v = Math.min(1, speed / 16);
      roll.gain.gain.setTargetAtTime(active && !air ? 0.1 + 0.5 * v + 0.4 * rough : 0, now, 0.06);
      roll.filter.frequency.setTargetAtTime(water ? 900 : 380 + 900 * v + 500 * rough, now, 0.08);
      wind.gain.gain.setTargetAtTime(active ? 0.05 + 0.5 * v * v : 0, now, 0.2);
      wind.filter.frequency.setTargetAtTime(220 + 700 * v, now, 0.2);
    },
    land(impact = 5) {
      burst({ freq: 160, q: 0.7, gain: Math.min(0.9, 0.25 + impact / 14), decay: 0.22, type: 'lowpass' });
      tone(70, 0.16, Math.min(0.3, impact / 40));
    },
    crash() {
      burst({ freq: 700, q: 0.5, gain: 0.9, decay: 0.55 });
      burst({ freq: 120, q: 0.6, gain: 0.8, decay: 0.4, type: 'lowpass' });
    },
    splash() {
      burst({ freq: 1800, q: 0.6, gain: 0.5, decay: 0.35 });
    },
    /** A pencil tick for the countdown and for banked points. */
    tick(high = false) {
      tone(high ? 880 : 520, 0.09, 0.14);
      burst({ freq: 2600, q: 2, gain: 0.12, decay: 0.05 });
    },
  };
}
