// Звук и музыка: все эффекты генерируются на лету через WebAudio.
// Музыка — два процедурных слоя (спокойный / глубокий) с плавным кроссфейдом,
// либо пользовательский трек (аудио- или видеофайл), хранится в IndexedDB.

const MUTE_KEY = "molnienosno.muted";

let ctx: AudioContext | null = null;
let master: GainNode | null = null; // общие эффекты
let musicMaster: GainNode | null = null; // музыка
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
      musicMaster = ctx.createGain();
      musicMaster.gain.value = muted ? 0 : 0.8;
      musicMaster.connect(ctx.destination);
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
    // первый пользовательский жест — запускаем процедурную музыку,
    // если включена и не перебито пользовательским треком
    if (proceduralOn) musicEnsureRunning();
    if (userTrack.active && userTrack.el) void userTrack.el.play().catch(() => undefined);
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
    if (musicMaster) musicMaster.gain.value = m ? 0 : 0.8 * musicVol * (ducked ? 0.25 : 1);
    userTrack.applyVolume();
  },

  click(): void {
    tone({ f: 640, dur: 0.06, type: "square", vol: 0.1 });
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
  quest(): void {
    [660, 830, 990].forEach((f, i) => tone({ f, dur: 0.12, type: "triangle", vol: 0.15, delay: i * 0.07 }));
  },
  coin(): void {
    tone({ f: 1180, dur: 0.07, type: "square", vol: 0.11 });
    tone({ f: 1560, dur: 0.09, type: "square", vol: 0.1, delay: 0.05 });
  },
  exotic(): void {
    tone({ f: 880, f2: 1760, dur: 0.16, type: "sawtooth", vol: 0.12 });
    tone({ f: 1320, dur: 0.14, type: "triangle", vol: 0.12, delay: 0.06 });
  },
};

// ── процедурная музыка ──────────────────────────────────
// Ла-минор: два слоя. calm — мягкие пэды и редкие арпеджио,
// hot — бас, плотные арпеджио и хэты. Кроссфейд по интенсивности.
const A_MINOR = [220.0, 261.63, 329.63, 440.0, 523.25, 659.25];
const BASS = [110.0, 130.81, 164.81, 196.0];

let musicVol = 0.8;
let ducked = false;
let proceduralOn = true;

const mus = {
  running: false,
  timer: 0 as number | ReturnType<typeof setInterval> | null,
  gCalm: null as GainNode | null,
  gHot: null as GainNode | null,
  intensity: 0,
  target: 0,
  step: 0,
  nextTime: 0,
};

function musicTick(): void {
  const c = ensure();
  if (!c || !mus.gCalm || !mus.gHot) return;
  // плавное приближение интенсивности
  mus.intensity += (mus.target - mus.intensity) * 0.02;
  const x = mus.intensity;
  const now = c.currentTime;
  mus.gCalm.gain.setTargetAtTime((1 - x) * 0.5, now, 0.8);
  mus.gHot.gain.setTargetAtTime(x * 0.62, now, 0.8);

  const bpm = 82 + x * 56;
  const spb = 60 / bpm; // секунда на долю
  const sixteenth = spb / 4;

  while (mus.nextTime < now + 0.3) {
    const s = mus.step;
    const t = mus.nextTime;

    // ─ спокойный слой: пэд раз в 2 такта + редкие колокольчики
    if (s % 32 === 0) {
      const root = BASS[(Math.floor(s / 32) % 2) as number];
      [2, 4].forEach((semi, i) => {
        padNote(root * (semi === 2 ? 2 : 3), t, spb * 7.5, 0.05 + i * 0.01);
      });
      padNote(root * 2, t, spb * 7.5, 0.055);
    }
    if (s % 8 === 4 && Math.random() < 0.75) {
      const n = A_MINOR[Math.floor(Math.random() * A_MINOR.length)] * 2;
      pluck(n, t, 0.045);
    }

    // ─ глубокий слой: бас, восьмые арпеджио, хэты
    if (s % 4 === 0) {
      bassNote(BASS[Math.floor(s / 8) % BASS.length], t, sixteenth * 3.4);
    }
    if (s % 2 === 0) {
      const idx = (s / 2) % A_MINOR.length;
      pluck(A_MINOR[idx] * (s % 16 < 8 ? 1 : 2), t, 0.05);
    }
    if (s % 2 === 1) hat(t, x > 0.6 ? 0.05 : 0.03);
    if (s % 16 === 0) kick(t);

    mus.step = (mus.step + 1) % 64;
    mus.nextTime += sixteenth;
  }
}

function padNote(f: number, t: number, dur: number, vol: number): void {
  const c = ctx;
  if (!c || !mus.gCalm || !musicMaster) return;
  const o = c.createOscillator();
  o.type = "triangle";
  o.frequency.value = f;
  o.detune.value = (Math.random() - 0.5) * 10;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + dur * 0.3);
  g.gain.linearRampToValueAtTime(0.0001, t + dur);
  const flt = c.createBiquadFilter();
  flt.type = "lowpass";
  flt.frequency.value = 900;
  o.connect(flt);
  flt.connect(g);
  g.connect(mus.gCalm);
  o.start(t);
  o.stop(t + dur + 0.1);
}

function pluck(f: number, t: number, vol: number): void {
  const c = ctx;
  if (!c || !mus.gCalm || !mus.gHot) return;
  const o = c.createOscillator();
  o.type = "sine";
  o.frequency.value = f;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  o.connect(g);
  g.connect(mus.gCalm);
  g.connect(mus.gHot);
  o.start(t);
  o.stop(t + 0.6);
}

function bassNote(f: number, t: number, dur: number): void {
  const c = ctx;
  if (!c || !mus.gHot) return;
  const o = c.createOscillator();
  o.type = "square";
  o.frequency.value = f;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(0.075, t + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  const flt = c.createBiquadFilter();
  flt.type = "lowpass";
  flt.frequency.value = 320;
  o.connect(flt);
  flt.connect(g);
  g.connect(mus.gHot);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function hat(t: number, vol: number): void {
  const c = ctx;
  if (!c || !mus.gHot) return;
  const len = Math.floor(c.sampleRate * 0.05);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource();
  src.buffer = buf;
  const flt = c.createBiquadFilter();
  flt.type = "highpass";
  flt.frequency.value = 6500;
  const g = c.createGain();
  g.gain.value = vol;
  src.connect(flt);
  flt.connect(g);
  g.connect(mus.gHot);
  src.start(t);
}

function kick(t: number): void {
  const c = ctx;
  if (!c || !mus.gHot) return;
  const o = c.createOscillator();
  o.type = "sine";
  o.frequency.setValueAtTime(130, t);
  o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
  const g = c.createGain();
  g.gain.setValueAtTime(0.11, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
  o.connect(g);
  g.connect(mus.gHot);
  o.start(t);
  o.stop(t + 0.2);
}

// ── пользовательский трек (IndexedDB) ───────────────────
const DB_NAME = "molnienosno-media";
const STORE = "files";

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(key: string, val: unknown): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  } catch {
    /* noop */
  }
}

async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await openDB();
    const val = await new Promise<T | null>((res) => {
      const tx = db.transaction(STORE, "readonly");
      const rq = tx.objectStore(STORE).get(key);
      rq.onsuccess = () => res((rq.result as T) ?? null);
      rq.onerror = () => res(null);
    });
    db.close();
    return val;
  } catch {
    return null;
  }
}

async function idbDel(key: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((res) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => res();
      tx.onerror = () => res();
    });
    db.close();
  } catch {
    /* noop */
  }
}

export const userTrack = {
  el: null as HTMLMediaElement | null,
  url: "",
  name: "",
  active: false,

  applyVolume(): void {
    if (this.el) this.el.volume = muted ? 0 : musicVol * (ducked ? 0.25 : 1);
  },

  /** Загрузка сохранённого трека при старте приложения */
  async init(): Promise<void> {
    const rec = await idbGet<{ name: string; type: string; blob: Blob }>("track");
    if (rec && rec.blob) this.attach(rec.blob, rec.name, false);
  },

  attach(blob: Blob, name: string, remember: boolean): void {
    this.detach();
    // и для аудио-, и для видеофайлов берём элемент <video> — он играет
    // и mp3/wav/ogg, и извлекает аудиодорожку из mp4/webm
    const el = document.createElement("video");
    el.src = URL.createObjectURL(blob);
    el.loop = true;
    el.style.display = "none";
    el.playsInline = true;
    document.body.appendChild(el);
    this.el = el;
    this.url = el.src;
    this.name = name;
    this.active = true;
    this.applyVolume();
    void el.play().catch(() => {
      /* стартанёт после жеста */
    });
    if (remember) void idbPut("track", { name, type: blob.type, blob });
    musicSetProcedural(false);
  },

  async setFile(file: File): Promise<void> {
    this.attach(file, file.name, true);
  },

  detach(): void {
    if (this.el) {
      this.el.pause();
      URL.revokeObjectURL(this.url);
      this.el.remove();
      this.el = null;
    }
    this.active = false;
    this.name = "";
  },

  async remove(): Promise<void> {
    this.detach();
    await idbDel("track");
  },
};

function musicSetProcedural(on: boolean): void {
  proceduralOn = on && !userTrack.active;
  if (proceduralOn) musicEnsureRunning();
}

function musicEnsureRunning(): void {
  const c = ensure();
  if (!c || !musicMaster || mus.running) return;
  if (!mus.gCalm) {
    mus.gCalm = c.createGain();
    mus.gCalm.gain.value = 0.5;
    mus.gCalm.connect(musicMaster);
    mus.gHot = c.createGain();
    mus.gHot.gain.value = 0;
    mus.gHot.connect(musicMaster);
  }
  mus.nextTime = c.currentTime + 0.06;
  mus.step = 0;
  mus.running = true;
  mus.timer = setInterval(musicTick, 90);
}

/** Публичное API музыки */
export const music = {
  /** вызвать после первого пользовательского жеста */
  unlock(on: boolean): void {
    musicVolSafe();
    proceduralOn = on && !userTrack.active;
    if (proceduralOn) musicEnsureRunning();
  },
  /** 0 — спокойно (меню/начало захода), 1 — глубоко (заход разогнался) */
  setIntensity(x: number): void {
    mus.target = Math.min(1, Math.max(0, x));
  },
  setVolume(v: number): void {
    musicVol = Math.min(1, Math.max(0, v));
    musicVolSafe();
    userTrack.applyVolume();
  },
  setDucked(d: boolean): void {
    ducked = d;
    musicVolSafe();
    userTrack.applyVolume();
  },
  setProcedural(on: boolean): void {
    musicSetProcedural(on);
  },
  isProcedural(): boolean {
    return proceduralOn;
  },
};

function musicVolSafe(): void {
  if (musicMaster) musicMaster.gain.value = muted ? 0 : musicVol;
}
