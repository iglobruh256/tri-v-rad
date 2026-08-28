// Крошечный WebAudio-синтезатор: все звуки генерируются на лету, без ассетов.

const MUTE_KEY = "molnienosno.muted";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;

try {
  muted = localStorage.getItem(MUTE_KEY) === "1";
} catch {
  muted = false;
}

function ensure(): AudioContext | null {
  try {
    if (!ctx) {
      const AC: typeof AudioContext =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

interface ToneOpts {
  f: number;
  f2?: number;
  dur?: number;
  type?: OscillatorType;
  vol?: number;
  delay?: number;
}

function tone({ f, f2, dur = 0.12, type = "square", vol = 0.18, delay = 0 }: ToneOpts): void {
  if (muted) return;
  const c = ensure();
  if (!c || !master) return;
  const t = c.currentTime + delay;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(Math.max(1, f), t);
  if (f2 !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(1, f2), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g);
  g.connect(master);
  o.start(t);
  o.stop(t + dur + 0.03);
}

function noise(dur = 0.2, vol = 0.16, delay = 0, cutoff = 1400): void {
  if (muted) return;
  const c = ensure();
  if (!c || !master) return;
  const t = c.currentTime + delay;
  const len = Math.max(1, Math.floor(c.sampleRate * dur));
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const filt = c.createBiquadFilter();
  filt.type = "lowpass";
  filt.frequency.value = cutoff;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filt);
  filt.connect(g);
  g.connect(master);
  src.start(t);
}

export const sfx = {
  unlock(): void {
    ensure();
  },
  isMuted(): boolean {
    return muted;
  },
  setMuted(m: boolean): void {
    muted = m;
    try {
      localStorage.setItem(MUTE_KEY, m ? "1" : "0");
    } catch {
      /* noop */
    }
    if (master) master.gain.value = m ? 0 : 0.5;
  },

  click(): void {
    tone({ f: 640, dur: 0.06, type: "square", vol: 0.1 });
  },
  coin(): void {
    tone({ f: 1180, f2: 1650, dur: 0.07, type: "square", vol: 0.09 });
    tone({ f: 1560, f2: 2100, dur: 0.09, type: "triangle", vol: 0.09, delay: 0.05 });
  },
  quest(): void {
    [700, 933, 1175, 1400].forEach((f, i) => tone({ f, dur: 0.1, type: "square", vol: 0.13, delay: i * 0.06 }));
  },
  exotic(): void {
    tone({ f: 440, f2: 1320, dur: 0.22, type: "sawtooth", vol: 0.12 });
    tone({ f: 880, f2: 1760, dur: 0.2, type: "triangle", vol: 0.1, delay: 0.06 });
  },
  select(): void {
    tone({ f: 480, f2: 720, dur: 0.08, type: "triangle", vol: 0.14 });
  },
  swap(): void {
    tone({ f: 320, f2: 540, dur: 0.09, type: "triangle", vol: 0.18 });
  },
  bad(): void {
    tone({ f: 190, f2: 110, dur: 0.18, type: "sawtooth", vol: 0.15 });
    tone({ f: 140, f2: 90, dur: 0.18, type: "square", vol: 0.08, delay: 0.02 });
  },
  pop(combo: number): void {
    const base = 360 * Math.pow(2, Math.min(combo, 9) / 6);
    tone({ f: base, f2: base * 1.6, dur: 0.09, type: "square", vol: 0.15 });
    tone({ f: base * 1.5, dur: 0.07, type: "triangle", vol: 0.1, delay: 0.03 });
  },
  beam(): void {
    tone({ f: 950, f2: 110, dur: 0.24, type: "sawtooth", vol: 0.2 });
    noise(0.2, 0.14, 0, 2600);
  },
  star(): void {
    [660, 880, 1174, 1568].forEach((f, i) => tone({ f, dur: 0.12, type: "triangle", vol: 0.15, delay: i * 0.05 }));
  },
  wipe(): void {
    tone({ f: 150, f2: 38, dur: 0.55, type: "sawtooth", vol: 0.24 });
    noise(0.5, 0.2, 0, 900);
    [523, 784, 1046, 1568, 2093].forEach((f, i) => tone({ f, dur: 0.1, type: "triangle", vol: 0.11, delay: 0.06 + i * 0.045 }));
  },
  land(): void {
    tone({ f: 170, f2: 95, dur: 0.07, type: "triangle", vol: 0.12 });
  },
  shuffle(): void {
    tone({ f: 280, f2: 760, dur: 0.28, type: "triangle", vol: 0.14 });
    noise(0.24, 0.08, 0, 3200);
  },
  combo(n: number): void {
    tone({ f: 480 + n * 90, f2: 700 + n * 110, dur: 0.12, type: "square", vol: 0.14 });
  },
  goal(): void {
    [523, 659, 784].forEach((f, i) => tone({ f, dur: 0.14, type: "triangle", vol: 0.16, delay: i * 0.08 }));
  },
  levelup(): void {
    [523, 659, 784, 1046, 1318].forEach((f, i) => tone({ f, dur: 0.13, type: "square", vol: 0.14, delay: i * 0.065 }));
  },
  win(): void {
    [523, 659, 784, 1046].forEach((f, i) => tone({ f, dur: 0.16, type: "triangle", vol: 0.17, delay: i * 0.09 }));
    tone({ f: 1568, dur: 0.32, type: "triangle", vol: 0.15, delay: 0.4 });
  },
  lose(): void {
    tone({ f: 330, f2: 120, dur: 0.5, type: "sawtooth", vol: 0.16 });
    tone({ f: 220, f2: 82, dur: 0.55, type: "triangle", vol: 0.13, delay: 0.12 });
  },
};
