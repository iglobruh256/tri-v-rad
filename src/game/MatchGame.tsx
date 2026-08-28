// Игровой экран: canvas-рендер, анимации шагов движка, ввод, HUD, оверлеи.
import { useEffect, useRef, useState } from "react";
import { Engine } from "./engine";
import { sfx } from "./audio";
import { drawGem, roundedRectPath } from "./draw";
import {
  COLS,
  ROWS,
  GEM_COLORS,
  VOLT,
  clamp,
  lerp,
  easeInQuad,
  easeInOutQuad,
  easeOutBack,
  easeOutQuad,
  type Cell,
  type Dir,
  type Kind,
  type Piece,
  type Step,
} from "./core";
import { movesFor, targetFor, xpNeed, type ApplyOutcome, type RunResult, type SaveData } from "./meta";

// ── визуальные структуры ────────────────────────────────
interface VP {
  id: number;
  color: number;
  kind: Kind;
  x: number; // в клетках (float во время анимаций)
  y: number;
  birth: number;
  landAt: number;
  seed: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  born: number;
  life: number;
  grav: number;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  born: number;
  life: number;
  size: number;
}

interface BeamFx {
  r: number;
  c: number;
  dir: Dir;
  delay: number;
}

interface StarFx {
  from: Cell;
  to: Cell[];
  delay: number;
}

interface DropAnim {
  id: number;
  vp: VP;
  fromR: number;
  toR: number;
  c: number;
  dur: number;
}

interface Anim {
  step: Step;
  t: number;
  dur: number;
  vpA?: VP;
  vpB?: VP;
  dieMap?: Map<number, number>;
  beamFx?: BeamFx[];
  starFx?: StarFx[];
  drops?: DropAnim[];
  posMap?: Map<number, { x: number; y: number }>;
  midDone?: boolean;
}

interface Vis {
  grid: (VP | null)[][];
  byId: Map<number, VP>;
}

interface BannerState {
  text: string;
  cls: string;
  key: number;
}

type Status = "playing" | "paused" | "ended";

interface Props {
  meta: SaveData;
  outcome: ApplyOutcome | null;
  onEnd: (r: RunResult) => void;
  onRestart: () => void;
  onExit: () => void;
}

const PAD_RATIO = 0.028;

export default function MatchGame({ meta, outcome, onEnd, onRestart, onExit }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  const [engine] = useState(() => new Engine());

  // параметры забега фиксируются в момент старта (дальше meta может обновиться)
  const runRef = useRef<{ target: number; moves: number; runNo: number; level: number } | null>(null);
  if (!runRef.current) {
    runRef.current = {
      target: targetFor(meta.runs + 1),
      moves: movesFor(meta.level),
      runNo: meta.runs + 1,
      level: meta.level,
    };
  }
  const run = runRef.current;

  const [score, setScore] = useState(0);
  const [movesLeft, setMovesLeft] = useState(run.moves);
  const [status, setStatus] = useState<Status>("playing");
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const [muted, setMuted] = useState(sfx.isMuted());

  // refs для цикла
  const visRef = useRef<Vis | null>(null);
  const queueRef = useRef<Step[]>([]);
  const animRef = useRef<Anim | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const floatsRef = useRef<FloatText[]>([]);
  const shakeRef = useRef(0);
  const flashRef = useRef(0);
  const scoreRef = useRef(0);
  const movesRef = useRef(run.moves);
  const statusRef = useRef<Status>("playing");
  const endPendingRef = useRef(false);
  const endAtRef = useRef(0);
  const goalDoneRef = useRef(false);
  const selectedRef = useRef<Cell | null>(null);
  const cursorRef = useRef<Cell>({ r: 3, c: 3 });
  const kbRef = useRef(false);
  const dragRef = useRef<{ cell: Cell; x: number; y: number; done: boolean } | null>(null);
  const layoutRef = useRef({ size: 300, pad: 10, cell: 35 });
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  const setStatusBoth = (s: Status) => {
    statusRef.current = s;
    setStatus(s);
  };

  // ── вспомогательные ────────────────────────────────────
  const makeVP = (p: Piece, c: number, r: number, now: number): VP => ({
    id: p.id,
    color: p.color,
    kind: p.kind,
    x: c,
    y: r,
    birth: now,
    landAt: -9999,
    seed: (p.id * 2654435761) % 97,
  });

  const ensureVis = (now: number): Vis => {
    if (!visRef.current) {
      const grid: (VP | null)[][] = Array.from({ length: ROWS }, () => Array<VP | null>(COLS).fill(null));
      const byId = new Map<number, VP>();
      engine.grid.forEach((row, r) =>
        row.forEach((p, c) => {
          if (p) {
            const vp = makeVP(p, c, r, now - 1000);
            byId.set(p.id, vp);
            grid[r][c] = vp;
          }
        })
      );
      visRef.current = { grid, byId };
    }
    return visRef.current;
  };

  const syncGrid = () => {
    const vis = visRef.current!;
    const now = performance.now();
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = engine.grid[r][c];
        if (p) {
          let vp = vis.byId.get(p.id);
          if (!vp) {
            vp = makeVP(p, c, r, now);
            vis.byId.set(p.id, vp);
          }
          vp.x = c;
          vp.y = r;
          vis.grid[r][c] = vp;
        } else {
          vis.grid[r][c] = null;
        }
      }
    }
  };

  const cellPx = (c: number, r: number) => {
    const { pad, cell } = layoutRef.current;
    return { x: pad + (c + 0.5) * cell, y: pad + (r + 0.5) * cell };
  };

  const burst = (x: number, y: number, color: string, n: number, speed: number, now: number, life = 520) => {
    const arr = particlesRef.current;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.75);
      arr.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - speed * 0.25,
        size: 2.5 + Math.random() * 4,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.02,
        color,
        born: now,
        life: life * (0.7 + Math.random() * 0.6),
        grav: 0.0014,
      });
    }
    if (arr.length > 650) arr.splice(0, arr.length - 650);
  };

  const showBanner = (text: string, cls: string) => setBanner({ text, cls, key: Date.now() + Math.random() });

  // ── шаги анимаций ──────────────────────────────────────
  const startStep = (step: Step, now: number) => {
    const vis = visRef.current!;
    const anim: Anim = { step, t: 0, dur: 200 };

    if (step.t === "swap") {
      anim.dur = step.back ? 340 : 170;
      anim.vpA = vis.grid[step.a.r][step.a.c] ?? undefined;
      anim.vpB = vis.grid[step.b.r][step.b.c] ?? undefined;
      if (step.back) sfx.bad();
      else sfx.swap();
    } else if (step.t === "destroy") {
      const dieMap = new Map<number, number>();
      step.pops.forEach((pop, i) => {
        const vp = vis.grid[pop.r][pop.c];
        if (vp) dieMap.set(vp.id, Math.min(i, 24) * 13);
      });
      anim.dieMap = dieMap;
      anim.dur = 300 + Math.min(step.pops.length, 24) * 13;
      anim.beamFx = step.beams.map((b, i) => ({ ...b, delay: 50 + i * 55 }));
      anim.starFx = step.starBeams.map((s, i) => ({ ...s, delay: 30 + i * 70 }));
      shakeRef.current = Math.max(shakeRef.current, step.shake);
      if (step.wipe) flashRef.current = 0.85;

      // частицы по попам
      step.pops.forEach((pop, i) => {
        const { x, y } = cellPx(pop.c, pop.r);
        const col = pop.kind === "star" ? "#ffd64d" : (GEM_COLORS[pop.color] ?? GEM_COLORS[0]).base;
        setTimeout(() => {
          burst(x, y, col, pop.kind === "star" ? 16 : 7, 0.16 * layoutRef.current.cell, performance.now());
        }, Math.min(i, 24) * 13);
      });
      // искры вдоль лучей
      step.beams.forEach((b) => {
        const { pad, cell } = layoutRef.current;
        const n = 10;
        for (let i = 0; i < n; i++) {
          const x = b.dir === "h" ? pad + (i / (n - 1)) * cell * COLS : pad + (b.c + 0.5) * cell;
          const y = b.dir === "h" ? pad + (b.r + 0.5) * cell : pad + (i / (n - 1)) * cell * ROWS;
          burst(x, y, VOLT, 2, 0.1 * cell, now + 60, 420);
        }
      });

      if (step.pops.length) sfx.pop(step.combo);
      if (step.beams.length) sfx.beam();
      if (step.starBeams.length) sfx.star();
      if (step.wipe) sfx.wipe();
      if (step.combo >= 2) {
        sfx.combo(step.combo);
        showBanner(`КОМБО ×${step.combo}`, step.combo >= 4 ? "text-mag" : "text-volt");
      }

      scoreRef.current += step.score;
      setScore(scoreRef.current);
      // всплывающие очки
      if (step.pops.length) {
        let sx = 0;
        let sy = 0;
        step.pops.forEach((p) => {
          const pt = cellPx(p.c, p.r);
          sx += pt.x;
          sy += pt.y;
        });
        floatsRef.current.push({
          x: sx / step.pops.length,
          y: sy / step.pops.length,
          text: `+${step.score}`,
          color: step.combo >= 2 ? "#ffe600" : "#e8ecff",
          born: now,
          life: 850,
          size: clamp(14 + step.score / 40, 15, 30),
        });
      }
      if (!goalDoneRef.current && scoreRef.current >= run.target) {
        goalDoneRef.current = true;
        showBanner("ЦЕЛЬ ВЗЯТА!", "text-grn");
        sfx.goal();
        const { size } = layoutRef.current;
        for (let i = 0; i < 70; i++) {
          burst(
            Math.random() * size,
            Math.random() * size * 0.4,
            ["#ffe600", "#3fa9ff", "#ff5ed2", "#3ce06c"][i % 4],
            1,
            0.22 * layoutRef.current.cell,
            now,
            900
          );
        }
      }
    } else if (step.t === "fall") {
      const drops: DropAnim[] = [];
      step.drops.forEach((d) => {
        let vp = vis.byId.get(d.id);
        if (!vp) {
          const p: Piece = { id: d.id, color: d.color, kind: d.kind };
          vp = makeVP(p, d.c, d.fromR, now);
          vis.byId.set(d.id, vp);
        }
        drops.push({ id: d.id, vp, fromR: d.fromR, toR: d.toR, c: d.c, dur: 110 + (d.toR - d.fromR) * 52 });
      });
      anim.drops = drops;
      anim.posMap = new Map();
      anim.dur = drops.reduce((m, d) => Math.max(m, d.dur), 120);
      if (drops.length) sfx.land();
    } else if (step.t === "shuffle") {
      anim.dur = 380;
    }

    animRef.current = anim;
  };

  const commitStep = (anim: Anim, now: number) => {
    const vis = visRef.current!;
    const step = anim.step;
    if (step.t === "destroy") {
      anim.dieMap?.forEach((_d, id) => vis.byId.delete(id));
      step.spawns.forEach((s) => {
        const p = engine.grid[s.r][s.c];
        if (p && !vis.byId.has(p.id)) vis.byId.set(p.id, makeVP(p, s.c, s.r, now));
      });
    }
    if (step.t === "fall" && anim.drops) {
      anim.drops.forEach((d) => {
        d.vp.landAt = now;
      });
    }
    syncGrid();
  };

  const finishRun = () => {
    if (statusRef.current === "ended") return;
    const res: RunResult = {
      score: scoreRef.current,
      won: scoreRef.current >= run.target,
      movesLeft: movesRef.current,
    };
    setStatusBoth("ended");
    if (res.won) sfx.win();
    else sfx.lose();
    onEndRef.current(res);
  };

  // ── ввод ───────────────────────────────────────────────
  const attemptSwap = (a: Cell, b: Cell) => {
    if (statusRef.current !== "playing" || animRef.current || queueRef.current.length) return;
    const out = engine.trySwap(a, b);
    if (!out.steps.length) return;
    selectedRef.current = null;
    if (out.valid) {
      const m = movesRef.current - 1;
      movesRef.current = m;
      setMovesLeft(m);
      if (m <= 0) {
        endPendingRef.current = true;
        endAtRef.current = performance.now() + 500;
      }
    }
    queueRef.current.push(...out.steps);
  };

  const cellFromEvent = (e: { clientX: number; clientY: number }): { cell: Cell; px: number; py: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const { pad, cell } = layoutRef.current;
    const c = Math.floor((px - pad) / cell);
    const r = Math.floor((py - pad) / cell);
    if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return null;
    return { cell: { r, c }, px, py };
  };

  // ── главный цикл ───────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current!;
    const wrap = wrapRef.current!;
    const ctx = canvas.getContext("2d")!;

    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const size = Math.max(220, Math.floor(Math.min(rect.width, rect.height)) - 8);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = size * dpr;
      canvas.height = size * dpr;
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      const pad = Math.round(size * PAD_RATIO);
      layoutRef.current = { size, pad, cell: (size - pad * 2) / COLS };
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let raf = 0;
    let last = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(40, now - last);
      last = now;
      const vis = ensureVis(now);

      shakeRef.current *= Math.exp(-dt / 110);
      flashRef.current = Math.max(0, flashRef.current - dt * 0.0022);

      if (statusRef.current === "playing") {
        if (!animRef.current && queueRef.current.length) {
          startStep(queueRef.current.shift()!, now);
        }
        if (animRef.current) {
          const anim = animRef.current;
          anim.t += dt;
          // позиции падающих фигур
          if (anim.step.t === "fall" && anim.drops && anim.posMap) {
            anim.posMap.clear();
            anim.drops.forEach((d) => {
              const p = clamp(anim.t / d.dur, 0, 1);
              anim.posMap!.set(d.id, { x: d.c, y: lerp(d.fromR, d.toR, easeInQuad(p)) });
            });
          }
          if (anim.step.t === "shuffle" && !anim.midDone && anim.t >= 170) {
            anim.midDone = true;
            syncGrid();
            const nowP = performance.now();
            vis.grid.forEach((row) =>
              row.forEach((vp) => {
                if (vp) {
                  vp.birth = nowP;
                }
              })
            );
          }
          if (anim.t >= anim.dur) {
            commitStep(anim, now);
            animRef.current = null;
          }
        } else {
          if (endPendingRef.current) {
            if (now >= endAtRef.current) {
              endPendingRef.current = false;
              finishRun();
            }
          } else if (!engine.hasMoves()) {
            setToast({ text: "Нет ходов — перемешиваем!", key: Date.now() });
            sfx.shuffle();
            queueRef.current.push(engine.shuffleBoard());
          }
        }
      }

      // частицы
      particlesRef.current = particlesRef.current.filter((p) => now - p.born < p.life);
      particlesRef.current.forEach((p) => {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += p.grav * dt * 60;
        p.rot += p.vr * dt;
      });
      floatsRef.current = floatsRef.current.filter((f) => now - f.born < f.life);

      draw(ctx, now);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const onKey = (e: KeyboardEvent) => {
      const k = e.key;
      if (k === "Escape" || k === "p" || k === "P" || k === "з" || k === "З") {
        if (statusRef.current === "playing") setStatusBoth("paused");
        else if (statusRef.current === "paused") setStatusBoth("playing");
        return;
      }
      const dirs: Record<string, [number, number]> = {
        ArrowUp: [-1, 0],
        ArrowDown: [1, 0],
        ArrowLeft: [0, -1],
        ArrowRight: [0, 1],
      };
      if (dirs[k]) {
        e.preventDefault();
        kbRef.current = true;
        const [dr, dc] = dirs[k];
        const sel = selectedRef.current;
        if (sel && statusRef.current === "playing") {
          const t = { r: sel.r + dr, c: sel.c + dc };
          if (t.r >= 0 && t.r < ROWS && t.c >= 0 && t.c < COLS) {
            attemptSwap(sel, t);
            return;
          }
        }
        cursorRef.current = {
          r: clamp(cursorRef.current.r + dr, 0, ROWS - 1),
          c: clamp(cursorRef.current.c + dc, 0, COLS - 1),
        };
        return;
      }
      if (k === " " || k === "Enter") {
        if (!kbRef.current) return;
        e.preventDefault();
        const cur = cursorRef.current;
        const sel = selectedRef.current;
        if (sel && (Math.abs(sel.r - cur.r) + Math.abs(sel.c - cur.c) === 1)) {
          attemptSwap(sel, cur);
        } else {
          selectedRef.current = sel && sel.r === cur.r && sel.c === cur.c ? null : { ...cur };
          sfx.select();
        }
      }
    };
    window.addEventListener("keydown", onKey);

    const onVis = () => {
      if (document.hidden && statusRef.current === "playing") setStatusBoth("paused");
    };
    document.addEventListener("visibilitychange", onVis);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── отрисовка ──────────────────────────────────────────
  const draw = (ctx: CanvasRenderingContext2D, now: number) => {
    const { size, pad, cell } = layoutRef.current;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    const sh = shakeRef.current;
    const ox = sh > 0.3 ? (Math.random() * 2 - 1) * sh : 0;
    const oy = sh > 0.3 ? (Math.random() * 2 - 1) * sh : 0;
    ctx.save();
    ctx.translate(ox, oy);

    // подложка доски
    const backGrad = ctx.createLinearGradient(0, 0, 0, size);
    backGrad.addColorStop(0, "#101a42");
    backGrad.addColorStop(1, "#0b1230");
    roundedRectPath(ctx, 1, 1, size - 2, size - 2, 20);
    ctx.fillStyle = backGrad;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#2e3c74";
    ctx.stroke();

    // клетки
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = pad + c * cell;
        const y = pad + r * cell;
        roundedRectPath(ctx, x + 2, y + 2, cell - 4, cell - 4, cell * 0.18);
        ctx.fillStyle = (r + c) % 2 === 0 ? "rgba(255,255,255,0.045)" : "rgba(255,255,255,0.018)";
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(122,162,255,0.08)";
        ctx.stroke();
      }
    }

    // выделение выбранной клетки
    const sel = selectedRef.current;
    if (sel) {
      const pulse = 0.6 + 0.4 * Math.sin(now * 0.008);
      const x = pad + sel.c * cell;
      const y = pad + sel.r * cell;
      roundedRectPath(ctx, x + 2, y + 2, cell - 4, cell - 4, cell * 0.2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = `rgba(255,230,0,${0.55 + 0.4 * pulse})`;
      ctx.shadowColor = "#ffe600";
      ctx.shadowBlur = 10 * pulse;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // клавиатурный курсор
    if (kbRef.current) {
      const cur = cursorRef.current;
      const x = pad + cur.c * cell + 4;
      const y = pad + cur.r * cell + 4;
      const L = cell * 0.26;
      const s2 = cell - 8;
      ctx.strokeStyle = "rgba(63,169,255,0.95)";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x, y + L);
      ctx.lineTo(x, y);
      ctx.lineTo(x + L, y);
      ctx.moveTo(x + s2 - L, y);
      ctx.lineTo(x + s2, y);
      ctx.lineTo(x + s2, y + L);
      ctx.moveTo(x + s2, y + s2 - L);
      ctx.lineTo(x + s2, y + s2);
      ctx.lineTo(x + s2 - L, y + s2);
      ctx.moveTo(x + L, y + s2);
      ctx.lineTo(x, y + s2);
      ctx.lineTo(x, y + s2 - L);
      ctx.stroke();
    }

    const anim = animRef.current;
    const vis = visRef.current!;

    // фигуры
    const drawVP = (vp: VP, px: number, py: number, scaleMul: number, alpha: number) => {
      let scale = scaleMul;
      const age = now - vp.birth;
      if (age < 240) scale *= easeOutBack(clamp(age / 240, 0, 1));
      let sy = 1;
      const land = now - vp.landAt;
      if (land >= 0 && land < 110) sy = 1 - 0.16 * Math.sin((land / 110) * Math.PI);
      const bob =
        !anim || (anim.step.t !== "swap" && anim.step.t !== "fall" && anim.step.t !== "shuffle")
          ? Math.sin(now * 0.0022 + vp.seed) * cell * 0.03
          : 0;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(px, py + bob);
      ctx.scale(scale, scale * sy);
      drawGem(ctx, 0, 0, cell, vp.color, vp.kind, now, vp.seed);
      ctx.restore();
    };

    // позиции свапа
    let swapPos = new Map<number, { x: number; y: number }>();
    if (anim && anim.step.t === "swap" && anim.vpA && anim.vpB) {
      const s = anim.step;
      let e = easeInOutQuad(clamp(anim.t / (s.back ? anim.dur / 2 : anim.dur), 0, 1));
      if (s.back && anim.t > anim.dur / 2) e = 1 - easeInOutQuad(clamp((anim.t - anim.dur / 2) / (anim.dur / 2), 0, 1));
      const aP = cellPx(s.a.c, s.a.r);
      const bP = cellPx(s.b.c, s.b.r);
      swapPos.set(anim.vpA.id, { x: lerp(aP.x, bP.x, e), y: lerp(aP.y, bP.y, e) });
      swapPos.set(anim.vpB.id, { x: lerp(bP.x, aP.x, e), y: lerp(bP.y, aP.y, e) });
    }

    // общий проход: сначала обычные, выбранная — сверху
    let selVp: VP | null = null;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const vp = vis.grid[r][c];
        if (!vp) continue;
        if (sel && vp === vis.grid[sel.r][sel.c]) {
          selVp = vp;
          continue;
        }
        let px: number;
        let py: number;
        const fallP = anim?.posMap?.get(vp.id);
        const swapP = swapPos.get(vp.id);
        if (fallP) {
          px = pad + (fallP.x + 0.5) * cell;
          py = pad + (fallP.y + 0.5) * cell;
        } else if (swapP) {
          px = swapP.x;
          py = swapP.y;
        } else {
          px = pad + (vp.x + 0.5) * cell;
          py = pad + (vp.y + 0.5) * cell;
        }
        let scaleMul = 1;
        let alpha = 1;
        if (anim && anim.step.t === "shuffle") {
          const p = anim.t < 170 ? anim.t / 170 : 1 - (anim.t - 170) / (anim.dur - 170);
          scaleMul = 1 - 0.4 * clamp(p, 0, 1);
          alpha = 1 - clamp(p, 0, 1);
        }
        const dieDelay = anim?.dieMap?.get(vp.id);
        if (dieDelay !== undefined) {
          const p = (anim!.t - dieDelay) / 230;
          if (p >= 1) continue;
          if (p > 0) {
            scaleMul *= 1 + 0.4 * easeOutQuad(p);
            alpha = 1 - p;
          }
        }
        drawVP(vp, px, py, scaleMul, alpha);
      }
    }
    if (selVp) {
      const px = pad + (selVp.x + 0.5) * cell;
      const py = pad + (selVp.y + 0.5) * cell;
      drawVP(selVp, px, py, 1.1, 1);
    }

    // лучи молний
    if (anim && anim.step.t === "destroy" && anim.beamFx) {
      anim.beamFx.forEach((b) => {
        const t = anim.t - b.delay;
        if (t < 0) return;
        const grow = easeOutQuad(clamp(t / 90, 0, 1));
        const fade = t > 230 ? 1 - clamp((t - 230) / 130, 0, 1) : 1;
        if (fade <= 0) return;
        const { x: cx, y: cy } = cellPx(b.c, b.r);
        const half = (b.dir === "h" ? size - pad * 2 : size - pad * 2) / 2;
        const len = half * grow;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.lineCap = "round";
        const drawLine = (w: number, color: string) => {
          ctx.lineWidth = w;
          ctx.strokeStyle = color;
          ctx.beginPath();
          if (b.dir === "h") {
            ctx.moveTo(cx - len, cy);
            ctx.lineTo(cx + len, cy);
          } else {
            ctx.moveTo(cx, cy - len);
            ctx.lineTo(cx, cy + len);
          }
          ctx.stroke();
        };
        drawLine(cell * 0.85, "rgba(255,230,0,0.16)");
        drawLine(cell * 0.42, "rgba(255,243,160,0.5)");
        drawLine(cell * 0.16, "rgba(255,255,255,0.95)");
        ctx.restore();
      });
    }

    // лучи звезды
    if (anim && anim.step.t === "destroy" && anim.starFx) {
      anim.starFx.forEach((sb) => {
        const t = anim.t - sb.delay;
        if (t < 0) return;
        const from = cellPx(sb.from.c, sb.from.r);
        const fade = 1 - clamp(t / 360, 0, 1);
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.strokeStyle = "rgba(255,214,77,0.75)";
        ctx.lineWidth = 2.5;
        ctx.shadowColor = "#ffd64d";
        ctx.shadowBlur = 12;
        sb.to.forEach((tg) => {
          const to = cellPx(tg.c, tg.r);
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(to.x, to.y, cell * 0.28 * easeOutQuad(clamp(t / 200, 0, 1)), 0, Math.PI * 2);
          ctx.stroke();
        });
        // ударная волна от звезды
        ctx.beginPath();
        ctx.arc(from.x, from.y, cell * (0.4 + 1.6 * easeOutQuad(clamp(t / 300, 0, 1))), 0, Math.PI * 2);
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(255,255,255,0.8)";
        ctx.stroke();
        ctx.restore();
      });
    }

    // частицы
    particlesRef.current.forEach((p) => {
      const a = 1 - (now - p.born) / p.life;
      if (a <= 0) return;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.restore();
    });

    // всплывающие тексты
    floatsRef.current.forEach((f) => {
      const p = (now - f.born) / f.life;
      const a = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
      ctx.save();
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.font = `${f.size}px "Russo One", sans-serif`;
      ctx.textAlign = "center";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(6,10,28,0.85)";
      const y = f.y - p * 34;
      ctx.strokeText(f.text, f.x, y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, y);
      ctx.restore();
    });

    ctx.restore();

    // вспышка полного стирания
    if (flashRef.current > 0) {
      ctx.fillStyle = `rgba(255,246,201,${flashRef.current})`;
      ctx.fillRect(0, 0, size, size);
    }
  };

  // ── pointer-ввод на канвасе ────────────────────────────
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    sfx.unlock();
    if (statusRef.current !== "playing") return;
    const hit = cellFromEvent(e);
    kbRef.current = false;
    if (!hit) {
      selectedRef.current = null;
      return;
    }
    if (animRef.current || queueRef.current.length) return;
    const sel = selectedRef.current;
    if (sel && (Math.abs(sel.r - hit.cell.r) + Math.abs(sel.c - hit.cell.c) === 1)) {
      attemptSwap(sel, hit.cell);
      dragRef.current = null;
      return;
    }
    selectedRef.current = hit.cell;
    sfx.select();
    dragRef.current = { cell: hit.cell, x: hit.px, y: hit.py, done: false };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    if (!d || d.done) return;
    const hit = cellFromEvent(e);
    if (!hit) return;
    const dx = hit.px - d.x;
    const dy = hit.py - d.y;
    const th = layoutRef.current.cell * 0.32;
    if (Math.abs(dx) < th && Math.abs(dy) < th) return;
    const t: Cell =
      Math.abs(dx) > Math.abs(dy)
        ? { r: d.cell.r, c: d.cell.c + Math.sign(dx) }
        : { r: d.cell.r + Math.sign(dy), c: d.cell.c };
    if (t.r < 0 || t.r >= ROWS || t.c < 0 || t.c >= COLS) {
      d.done = true;
      return;
    }
    d.done = true;
    attemptSwap(d.cell, t);
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  // уровень звука
  const levelUpFx = () => {
    if (outcome && outcome.levelsGained > 0) sfx.levelup();
  };
  useEffect(levelUpFx, [outcome]);

  const toggleMute = () => {
    const m = !sfx.isMuted();
    sfx.setMuted(m);
    setMuted(m);
  };

  // ── разметка ───────────────────────────────────────────
  const xpPct = clamp((meta.xp / xpNeed(meta.level)) * 100, 0, 100);
  const targetPct = clamp((score / run.target) * 100, 0, 100);

  return (
    <div className="relative z-10 h-full flex flex-col gap-2 p-2 sm:p-3 max-w-[1060px] mx-auto w-full">
      {/* HUD */}
      <header className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
        <div className="panel-frame cut-sm">
          <div className="panel-in cut-sm px-3 py-1.5 sm:px-4 sm:py-2 flex flex-col justify-center gap-1">
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-disp text-[10px] tracking-[0.18em] text-cy">СЧЁТ</span>
              <span className="font-disp text-[10px] text-dim tabnum">ЗАХОД №{run.runNo}</span>
            </div>
            <div className="font-disp text-xl sm:text-2xl leading-none tabnum text-snow">{score}</div>
            <div className="h-1.5 bg-ink cut-sm overflow-hidden">
              <div
                className="h-full transition-[width] duration-300"
                style={{ width: `${targetPct}%`, background: "linear-gradient(90deg,#3ce06c,#ffe600)" }}
              />
            </div>
            <div className="text-[10px] text-dim tabnum">
              цель <span className="text-grn font-bold">{run.target}</span>
            </div>
          </div>
        </div>

        <div className="panel-frame cut-sm">
          <div className="panel-in cut-sm px-4 py-1.5 sm:px-6 sm:py-2 flex flex-col items-center justify-center">
            <span className="font-disp text-[10px] tracking-[0.18em] text-volt flex items-center gap-1">
              <svg viewBox="0 0 24 24" className="w-3 h-3 fill-volt">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10" />
              </svg>
              ХОДЫ
            </span>
            <div
              className={`font-disp text-3xl sm:text-4xl leading-none tabnum ${
                movesLeft <= 5 ? "text-red2 low-pulse" : "text-volt"
              }`}
            >
              {movesLeft}
            </div>
          </div>
        </div>

        <div className="panel-frame cut-sm">
          <div className="panel-in cut-sm px-3 py-1.5 sm:px-4 sm:py-2 flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline justify-between">
                <span className="font-disp text-[10px] tracking-[0.18em] text-mag">УРОВЕНЬ</span>
                <span className="font-disp text-lg leading-none text-snow tabnum">{run.level}</span>
              </div>
              <div className="mt-1 h-1.5 bg-ink cut-sm overflow-hidden">
                <div className="h-full" style={{ width: `${xpPct}%`, background: "linear-gradient(90deg,#ff5ed2,#3fa9ff)" }} />
              </div>
              <div className="mt-0.5 text-[10px] text-dim tabnum">
                до апа: {Math.max(0, xpNeed(meta.level) - meta.xp)} оп.
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <button
                onClick={() => {
                  sfx.click();
                  setStatusBoth("paused");
                }}
                className="btn-ghost cut-sm w-9 h-8 grid place-items-center"
                title="Пауза (P)"
                aria-label="Пауза"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-snow">
                  <rect x="6" y="4" width="4" height="16" />
                  <rect x="14" y="4" width="4" height="16" />
                </svg>
              </button>
              <button
                onClick={toggleMute}
                className="btn-ghost cut-sm w-9 h-8 grid place-items-center"
                title="Звук"
                aria-label="Звук"
              >
                <svg viewBox="0 0 24 24" className="w-4 h-4 fill-snow">
                  {muted ? (
                    <path d="M3 9v6h4l5 5V4L7 9H3zm18.5 3l2.5-2.5-1.4-1.4L20 10.6l-2.6-2.5-1.4 1.4 2.5 2.6-2.5 2.5 1.4 1.4 2.6-2.5 2.6 2.5 1.4-1.4L21.5 12z" />
                  ) : (
                    <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zm-2.5-8.8v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" />
                  )}
                </svg>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* игровое поле */}
      <main className="relative flex-1 min-h-0 flex items-center justify-center">
        <div ref={wrapRef} className="w-full h-full flex items-center justify-center">
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
            className="touch-none select-none cursor-pointer"
          />
        </div>

        {banner && (
          <div key={banner.key} className="absolute inset-0 grid place-items-center pointer-events-none">
            <div className={`combo-pop font-disp text-4xl sm:text-6xl ${banner.cls} drop-shadow-[0_0_18px_rgba(255,230,0,0.45)]`}>
              {banner.text}
            </div>
          </div>
        )}

        {toast && (
          <div key={toast.key} className="absolute bottom-4 left-1/2 -translate-x-1/2 toast-in pointer-events-none">
            <div className="panel-frame cut-sm">
              <div className="panel-in cut-sm px-4 py-2 font-disp text-sm text-cy tracking-wide">{toast.text}</div>
            </div>
          </div>
        )}

        {/* пауза */}
        {status === "paused" && (
          <div className="absolute inset-0 z-20 bg-[rgba(5,8,20,0.82)] grid place-items-center p-4">
            <div className="panel-frame cut w-full max-w-sm rise-in">
              <div className="panel-in cut px-6 py-7 flex flex-col gap-3">
                <div className="font-disp text-3xl text-volt tracking-wide text-center">ПАУЗА</div>
                <p className="text-center text-sm text-dim">
                  Заход №{run.runNo} · цель {run.target} · ходов на заход: {run.moves}
                </p>
                <button
                  className="btn-arcade cut-sm py-3 text-lg"
                  onClick={() => {
                    sfx.click();
                    setStatusBoth("playing");
                  }}
                >
                  ПРОДОЛЖИТЬ
                </button>
                <button
                  className="btn-cy cut-sm py-2.5"
                  onClick={() => {
                    sfx.click();
                    onRestart();
                  }}
                >
                  ЗАХОД ЗАНОВО
                </button>
                <button
                  className="btn-ghost cut-sm py-2.5"
                  onClick={() => {
                    sfx.click();
                    onExit();
                  }}
                >
                  В МЕНЮ
                </button>
                <button className="btn-ghost cut-sm py-2.5" onClick={toggleMute}>
                  ЗВУК: {muted ? "ВЫКЛ" : "ВКЛ"}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* итоги захода */}
        {status === "ended" && outcome && (
          <div className="absolute inset-0 z-20 bg-[rgba(5,8,20,0.85)] grid place-items-center p-4 overflow-auto">
            <div className="panel-frame cut w-full max-w-md rise-in">
              <div className="panel-in cut px-6 py-7 flex flex-col gap-4">
                <div className="text-center">
                  <div
                    className={`font-disp text-3xl sm:text-4xl tracking-wide ${
                      score >= run.target ? "text-volt" : "text-mag"
                    }`}
                  >
                    {score >= run.target ? "ЦЕЛЬ ВЗЯТА!" : "ХОДЫ КОНЧИЛИСЬ"}
                  </div>
                  <div className="mt-1 text-sm text-dim">
                    Заход №{run.runNo} завершён {score >= run.target ? "победой" : "без цели"}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="panel-frame cut-sm">
                    <div className="panel-in cut-sm p-3 text-center">
                      <div className="font-disp text-[10px] tracking-[0.18em] text-cy">ОЧКИ</div>
                      <CountUp value={score} className="font-disp text-2xl text-snow tabnum" />
                    </div>
                  </div>
                  <div className="panel-frame cut-sm">
                    <div className="panel-in cut-sm p-3 text-center">
                      <div className="font-disp text-[10px] tracking-[0.18em] text-mag">ОПЫТ</div>
                      <CountUp value={outcome.xpGain} prefix="+" className="font-disp text-2xl text-mag tabnum" />
                    </div>
                  </div>
                </div>

                {outcome.levelsGained > 0 ? (
                  <div className="panel-frame cut-sm">
                    <div
                      className="panel-in cut-sm p-3 text-center"
                      style={{ background: "linear-gradient(180deg,#2b2410,#171307)" }}
                    >
                      <div className="font-disp text-xl text-volt bolt-jitter inline-block">
                        УРОВЕНЬ {outcome.next.level}!
                      </div>
                      <div className="text-sm text-amb mt-1">
                        Теперь ходов на заход: <b className="font-disp text-volt">{outcome.newMoves}</b>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-center text-sm text-dim">
                    До уровня {meta.level + 1}: {Math.max(0, xpNeed(meta.level) - meta.xp)} оп. Каждый уровень =
                    больше ходов на заход.
                  </div>
                )}

                <div className="flex flex-col gap-2.5 mt-1">
                  <button
                    className="btn-arcade cut-sm py-3 text-lg"
                    onClick={() => {
                      sfx.click();
                      onRestart();
                    }}
                  >
                    ЕЩЁ ЗАХОД — {movesFor(outcome.next.level)} ХОДОВ
                  </button>
                  <button
                    className="btn-ghost cut-sm py-2.5"
                    onClick={() => {
                      sfx.click();
                      onExit();
                    }}
                  >
                    В МЕНЮ
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* подсказка по управлению */}
      <footer className="text-center text-[11px] sm:text-xs text-dim px-2 pb-1">
        Тяни фигуру в соседнюю клетку или кликни две соседние · <span className="text-cy">Стрелки + Пробел</span> — с
        клавиатуры · <span className="text-cy">P</span> — пауза · Соединяй 2 молнии или звезду с фигурой вручную
      </footer>
    </div>
  );
}

function CountUp({ value, prefix = "", className = "" }: { value: number; prefix?: string; className?: string }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const p = clamp((t - t0) / 800, 0, 1);
      setV(Math.round(value * easeOutQuad(p)));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <div className={className}>{prefix + v}</div>;
}
