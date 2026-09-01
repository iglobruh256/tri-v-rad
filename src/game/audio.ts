// Звук и музыка: эффекты — WebAudio-синтез; музыка — два слоя (спокойный/глубокий)
// с плавным кроссфейдом ИЛИ пользовательский плейлист (файлы/ссылки, IndexedDB).

import type { MusicMode } from "./meta";

const MUTE_KEY = "molnienosno.muted";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let musicMaster: GainNode | null = null;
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
      musicMaster.gain.value = muted ? 0 : 0.8 * musicVol * (ducked ? 0.25 : 1);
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
    musicKick();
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
    playlist.applyVolume();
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

// ── встроенная процедурная музыка (2 слоя) ──────────────
// Спокойный слой — ля-минор: мягкие пэды и колокольчики.
// Глубокий слой — ре-минор: другая гармония, драйвовый бас, арпеджио, хэты.
const A_MINOR = [220.0, 261.63, 329.63, 440.0, 523.25, 659.25];
const AM_BASS = [110.0, 130.81, 164.81, 196.0];
const D_MINOR = [146.83, 174.61, 220.0, 293.66, 349.23, 440.0];
const DM_BASS = [73.42, 87.31, 110.0, 98.0];

let musicVol = 0.8;
let ducked = false;
let musicMode: MusicMode = "auto";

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
  mus.intensity += (mus.target - mus.intensity) * 0.02;
  const x = mus.intensity;
  const now = c.currentTime;
  mus.gCalm.gain.setTargetAtTime((1 - x) * 0.5, now, 0.8);
  mus.gHot.gain.setTargetAtTime(x * 0.62, now, 0.8);

  const bpm = 82 + x * 56;
  const spb = 60 / bpm;
  const sixteenth = spb / 4;

  while (mus.nextTime < now + 0.3) {
    const s = mus.step;
    const t = mus.nextTime;

    // ─ спокойный слой (ля-минор)
    if (s % 32 === 0) {
      const root = AM_BASS[Math.floor(s / 32) % AM_BASS.length];
      padNote(root * 2, t, spb * 7.5, 0.05);
      padNote(root * 3, t, spb * 7.5, 0.042);
    }
    if (s % 8 === 4 && Math.random() < 0.7) pluck(A_MINOR[Math.floor(Math.random() * A_MINOR.length)] * 2, t, 0.045, "calm");

    // ─ глубокий слой (ре-минор)
    if (s % 4 === 0) bassNote(DM_BASS[Math.floor(s / 8) % DM_BASS.length], t, sixteenth * 3.4);
    if (s % 2 === 0) {
      const idx = (s / 2) % D_MINOR.length;
      pluck(D_MINOR[idx] * (s % 16 < 8 ? 1 : 2), t, 0.05, "hot");
    }
    if (s % 2 === 1) hat(t, x > 0.6 ? 0.05 : 0.03);
    if (s % 16 === 0) kick(t);

    mus.step = (mus.step + 1) % 64;
    mus.nextTime += sixteenth;
  }
}

function padNote(f: number, t: number, dur: number, vol: number): void {
  const c = ctx;
  if (!c || !mus.gCalm) return;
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

function pluck(f: number, t: number, vol: number, layer: "calm" | "hot"): void {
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
  g.connect(layer === "calm" ? mus.gCalm : mus.gHot);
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

function musicApplyMode(): void {
  // встроенная музыка играет, только если режим не «выкл» и не играет плейлист
  const want = musicMode !== "off" && !playlist.active;
  if (want) musicEnsureRunning();
  else if (mus.running && mus.timer) {
    clearInterval(mus.timer);
    mus.timer = null;
    mus.running = false;
    if (mus.gCalm) mus.gCalm.gain.value = 0;
    if (mus.gHot) mus.gHot.gain.value = 0;
  }
}

function musicVolSafe(): void {
  if (musicMaster) musicMaster.gain.value = muted ? 0 : musicVol;
}

function musicKick(): void {
  musicApplyMode();
}

// ── плейлист пользователя (IndexedDB) ───────────────────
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
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  } catch {
    /* noop */
  }
}

export interface TrackMeta {
  id: string;
  name: string;
  kind: "file" | "url";
}

interface StoredTrack {
  id: string;
  name: string;
  kind: "file" | "url";
  blob?: Blob;
  url?: string;
}

export const playlist = {
  tracks: [] as StoredTrack[],
  current: -1,
  active: false,
  el: null as HTMLMediaElement | null,
  listeners: new Set<() => void>(),

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  },
  emit(): void {
    this.listeners.forEach((fn) => fn());
  },

  applyVolume(): void {
    if (this.el) this.el.volume = muted ? 0 : musicVol * (ducked ? 0.25 : 1);
  },

  async init(): Promise<void> {
    const rec = await idbGet<StoredTrack[]>("playlist");
    if (Array.isArray(rec)) this.tracks = rec;
    this.emit();
  },

  persist(): void {
    void idbPut("playlist", this.tracks.map(({ blob, ...rest }) => (rest.kind === "url" ? rest : { ...rest, blob })));
  },

  snapshot(): { tracks: TrackMeta[]; current: number; active: boolean; name: string } {
    return {
      tracks: this.tracks.map(({ id, name, kind }) => ({ id, name, kind })),
      current: this.current,
      active: this.active,
      name: this.active && this.current >= 0 ? this.tracks[this.current]?.name ?? "" : "",
    };
  },

  async addFile(f: File): Promise<void> {
    this.tracks.push({ id: `f-${Date.now()}-${Math.floor(Math.random() * 1e5)}`, name: f.name, kind: "file", blob: f });
    this.persist();
    this.emit();
  },

  addUrl(url: string, name?: string): void {
    const label = name?.trim() || url.split("/").pop()?.split("?")[0] || "трек по ссылке";
    this.tracks.push({ id: `u-${Date.now()}-${Math.floor(Math.random() * 1e5)}`, name: label, kind: "url", url });
    this.persist();
    this.emit();
  },

  playIdx(i: number): void {
    if (i < 0 || i >= this.tracks.length) return;
    this.stopEl();
    const tr = this.tracks[i];
    const src = tr.kind === "url" ? tr.url! : URL.createObjectURL(tr.blob as Blob);
    const el = document.createElement("video");
    el.src = src;
    el.loop = true;
    el.style.display = "none";
    el.playsInline = true;
    document.body.appendChild(el);
    this.el = el;
    this.current = i;
    this.active = true;
    this.applyVolume();
    void el.play().catch(() => undefined);
    musicApplyMode(); // приглушить встроенную
    this.emit();
  },

  playId(id: string): void {
    const i = this.tracks.findIndex((t) => t.id === id);
    if (i >= 0) this.playIdx(i);
  },

  toggle(): void {
    if (!this.el) return;
    if (this.el.paused) void this.el.play().catch(() => undefined);
    else this.el.pause();
    this.emit();
  },

  next(): void {
    if (!this.tracks.length) return;
    this.playIdx((this.current + 1) % this.tracks.length);
  },
  prev(): void {
    if (!this.tracks.length) return;
    this.playIdx((this.current - 1 + this.tracks.length) % this.tracks.length);
  },

  stopEl(): void {
    if (this.el) {
      this.el.pause();
      this.el.remove();
      this.el = null;
    }
    this.active = false;
    this.current = -1;
  },

  stop(): void {
    this.stopEl();
    musicApplyMode();
    this.emit();
  },

  remove(id: string): void {
    const i = this.tracks.findIndex((t) => t.id === id);
    if (i < 0) return;
    const wasCurrent = i === this.current;
    this.tracks.splice(i, 1);
    if (wasCurrent) this.stopEl();
    else if (i < this.current) this.current -= 1;
    this.persist();
    if (wasCurrent) musicApplyMode();
    this.emit();
  },
};

// ── публичное API встроенной музыки ─────────────────────
export const music = {
  setMode(m: MusicMode): void {
    musicMode = m;
    musicVolSafe();
    musicApplyMode();
  },
  /** 0 — спокойно, 1 — глубоко (в режиме «calm» игнорируется) */
  setIntensity(x: number): void {
    mus.target = musicMode === "calm" ? 0 : Math.min(1, Math.max(0, x));
  },
  setVolume(v: number): void {
    musicVol = Math.min(1, Math.max(0, v));
    musicVolSafe();
    playlist.applyVolume();
  },
  setDucked(d: boolean): void {
    ducked = d;
    musicVolSafe();
    playlist.applyVolume();
  },
  isBuiltinPlaying(): boolean {
    return mus.running && musicMode !== "off" && !playlist.active;
  },
};
