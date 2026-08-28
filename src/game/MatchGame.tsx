// Экран боя: canvas-рендер поля 10×10, анимации шагов движка,
// экономика монет (интервалы очков, создания, задания, экзотика), HUD, пауза, итоги.
import { useCallback, useEffect, useRef, useState } from "react";
import { Engine } from "./engine";
import {
  COLS,
  GEM_COLORS,
  ROWS,
  clamp,
  easeInQuad,
  easeOutBack,
  easeOutQuad,
  lerp,
  type Cell,
  type Drop,
  type EngineEvent,
  type Grid,
  type Kind,
  type Piece,
  type Pop,
  type StarBeam,
  type Step,
} from "./core";
import { drawGem, drawStarShape, roundedRectPath } from "./draw";
import { sfx } from "./audio";
import {
  BOLT_COINS,
  CROSS_COINS,
  INTERVAL_COINS,
  SCORE_INTERVAL,
  STAR_COINS,
  WIN_BONUS,
  WIN_BONUS_PER_MOVE,
  makeQuest,
  questReward,
  type ExoticEntry,
  type Quest,
} from "./meta";

// ── типы анимаций ───────────────────────────────────────
// grid — снапшот доски на момент шага; рендер рисует «живые» фигуры из него,
// а не из engine.grid (которая уже в финальном состоянии всего каскада).
type Anim =
  | { kind: "swap"; a: Cell; b: Cell; back: boolean; vpA: Piece; vpB: Piece; t0: number; dur: number; grid: Grid }
  | {
      kind: "die";
      t0: number;
      dur: number;
      pops: Pop[];
      spawns: { r: number; c: number; color: number; kind: Kind }[];
      grid: Grid;
    }
  | { kind: "fall"; t0: number; dur: number; drops: Drop[]; grid: Grid }
  | { kind: "shuffle"; t0: number; dur: number; from: Map<number, { r: number; c: number }>; grid: Grid };

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  rot: number;
  vr: number;
  grav: number;
}

interface FloatText {
  x: number;
  y: number;
  text: string;
  color: string;
  t0: number;
  life: number;
  size: number;
  outline?: boolean;
}

interface BoltFx {
  r: number;
  c: number;
  dir: "h" | "v";
  t0: number;
  dur: number;
}

interface Ring {
  x: number;
  y: number;
  t0: number;
  dur: number;
  color: string;
  maxR: number;
  lw: number;
}

interface Flash {
  t0: number;
  dur: number;
  alpha: number;
  color: string;
}

export interface RunInfo {
  num: number;
  moves: number;
  target: number;
  bonusMoves: number; // промо-бонус, уже включён в moves
}

export interface RunEnd {
  score: number;
  won: boolean;
  coins: number;
  quests: Quest[];
  questsDone: number;
  exotics: ExoticEntry[];
}

interface Props {
  run: RunInfo;
  quests: Quest[];
  questsDone: number;
  coinMultiplier: number;
  muted: boolean;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onFinish: (r: RunEnd) => void;
  onExit: () => void;
}

// награды за экзотические ситуации (базовые, до магнита)
const EXOTIC_REWARDS = {
  chain: 20,
  starBeam: 18,
  megaRun: 15,
  starStar: 30,
  doubleForge: 25,
  bigBoom: 20,
  comboMaster: 15,
} as const;

export default function MatchGame({
  run,
  quests: initialQuests,
  questsDone: initialQuestsDone,
  coinMultiplier,
  muted,
  onToggleMute,
  onOpenSettings,
  onFinish,
  onExit,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boardWrapRef = useRef<HTMLDivElement | null>(null);

  const [scoreUi, setScoreUi] = useState(0);
  const [movesUi, setMovesUi] = useState(run.moves);
  const [coinsUi, setCoinsUi] = useState(0);
  const [questUi, setQuestUi] = useState<Quest[]>(initialQuests);
  const [paused, setPaused] = useState(false);
  const [result, setResult] = useState<RunEnd | null>(null);
  const [promoToast, setPromoToast] = useState(run.bonusMoves > 0);

  // ── refs движка/рендера ──
  const st = useRef({
    engine: new Engine(),
    anim: null as Anim | null,
    queue: [] as Step[],
    selected: null as Cell | null,
    hover: null as Cell | null,
    score: 0,
    movesLeft: run.moves,
    particles: [] as Particle[],
    floats: [] as FloatText[],
    bolts: [] as BoltFx[],
    rings: [] as Ring[],
    flashes: [] as Flash[],
    shake: 0,
    cell: 48,
    ox: 0,
    oy: 0,
    W: 320,
    H: 320,
    drag: null as { cell: Cell; x: number; y: number } | null,
    lastInputWasSwap: false,
    dead: false,
    prevGrid: null as Grid | null,
    targetHit: false, // цель взята — играем дальше, заход не обрывается
    // экономика
    coins: 0,
    mult: coinMultiplier,
    lastInterval: 0,
    quests: initialQuests.map((q) => ({ ...q })),
    questsDone: initialQuestsDone,
    swapEvents: [] as EngineEvent[],
    swapMaxDestroy: 0,
    swapMaxCombo: 0,
    exoticsRun: [] as ExoticEntry[],
    finished: false,
    pendingResult: null as RunEnd | null,
  });

  useEffect(() => {
    if (promoToast) {
      const t = setTimeout(() => setPromoToast(false), 3200);
      return () => clearTimeout(t);
    }
  }, [promoToast]);

  // ── вспомогательные ────────────────────────────────────
  const cellCenter = (r: number, c: number): { x: number; y: number } => {
    const s = st.current;
    return { x: s.ox + c * s.cell + s.cell / 2, y: s.oy + r * s.cell + s.cell / 2 };
  };

  const addFloat = (r: number, c: number, text: string, color: string, size = 18, outline = false): void => {
    const p = cellCenter(r, c);
    st.current.floats.push({ x: p.x, y: p.y, text, color, t0: performance.now(), life: 1100, size, outline });
  };

  const burst = (r: number, c: number, color: string, n: number, speed = 3.2): void => {
    const p = cellCenter(r, c);
    const s = st.current;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.35 + Math.random() * 0.75);
      s.particles.push({
        x: p.x,
        y: p.y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 1.2,
        life: 0,
        maxLife: 420 + Math.random() * 380,
        size: 2.5 + Math.random() * 3.5,
        color,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        grav: 0.0045,
      });
    }
  };

  const addCoins = (n: number): number => {
    const gained = Math.max(1, Math.round(n * st.current.mult));
    st.current.coins += gained;
    setCoinsUi(st.current.coins);
    return gained;
  };

  const logExotic = (name: string, detail: string, base: number, x: number, y: number): void => {
    const gained = addCoins(base);
    st.current.exoticsRun.push({
      id: Date.now() + Math.floor(Math.random() * 1000),
      name,
      detail,
      coins: gained,
      run: run.num,
      at: Date.now(),
    });
    st.current.floats.push({
      x,
      y,
      text: `${name}! +${gained}`,
      color: "#ff5ed2",
      t0: performance.now(),
      life: 1600,
      size: Math.round(st.current.cell * 0.42),
      outline: true,
    });
  };

  /** Разбор накопленных за ход событий: монеты + журнал экзотики */
  const evalSwapEvents = (): void => {
    const s = st.current;
    const ev = s.swapEvents;
    s.swapEvents = [];
    let bolts = 0;
    let starBeams = 0;
    let maxRun = 0;
    let made = 0;
    let starStarN = 0;
    ev.forEach((e) => {
      if (e.t === "bolts") bolts = Math.max(bolts, e.n);
      else if (e.t === "starBeams") starBeams += e.n;
      else if (e.t === "runLen") maxRun = Math.max(maxRun, e.n);
      else if (e.t === "made") made++;
      else if (e.t === "starStar") starStarN = e.n;
    });
    const cx = s.W / 2;
    const cy = s.H * 0.3;
    let y = cy;
    const put = (name: string, detail: string, base: number): void => {
      logExotic(name, detail, base, cx, y);
      y += s.cell * 0.62;
    };
    let any = false;
    if (starStarN > 0) {
      put("АННИГИЛЯЦИЯ", `две звезды стёрли ${starStarN} фигур`, EXOTIC_REWARDS.starStar);
      any = true;
    }
    if (bolts >= 3) {
      put("ЦЕПНАЯ РЕАКЦИЯ", `${bolts} молний за один ход`, EXOTIC_REWARDS.chain);
      any = true;
    }
    if (starBeams >= 1) {
      put("ЗВЕЗДА ПОД НАПРЯЖЕНИЕМ", `молния зацепила ${starBeams} звезду`, EXOTIC_REWARDS.starBeam);
      any = true;
    }
    if (made >= 2) {
      put("ДВОЙНАЯ КУЗНЯ", `${made} спец-фигуры за один ход`, EXOTIC_REWARDS.doubleForge);
      any = true;
    }
    if (maxRun >= 6) {
      put("МЕГА-РЯД", `линия из ${maxRun} фигур`, EXOTIC_REWARDS.megaRun);
      any = true;
    }
    if (s.swapMaxDestroy >= 40) {
      put("БОЛЬШОЙ ВЗРЫВ", `${s.swapMaxDestroy} фигур за один шаг`, EXOTIC_REWARDS.bigBoom);
      any = true;
    }
    if (s.swapMaxCombo >= 4) {
      put("КОМБО-МАСТЕР", `комбо ×${s.swapMaxCombo}`, EXOTIC_REWARDS.comboMaster);
      any = true;
    }
    if (any) sfx.exotic();
    s.swapMaxDestroy = 0;
    s.swapMaxCombo = 0;
  };

  const finish = (won: boolean): void => {
    const s = st.current;
    if (s.finished) return;
    s.finished = true;
    let coins = s.coins;
    if (won) {
      const bonus = addCoins(WIN_BONUS + s.movesLeft * WIN_BONUS_PER_MOVE);
      coins = s.coins; // addCoins уже обновил счётчик
      void bonus;
    }
    sfx.unlock();
    if (won) sfx.win();
    else sfx.lose();
    s.pendingResult = {
      score: s.score,
      won,
      coins,
      quests: s.quests.map((q) => ({ ...q })),
      questsDone: s.questsDone,
      exotics: [...s.exoticsRun],
    };
    setTimeout(() => setResult(s.pendingResult), 950);
  };

  const endRun = useCallback(
    (won: boolean) => finish(won),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // ── потребление шагов движка ──────────────────────────
  const applyStep = (step: Step): void => {
    const s = st.current;
    const now = performance.now();
    if (step.t === "swap") {
      const g = step.grid;
      const pa = g[step.a.r][step.a.c];
      const pb = g[step.b.r][step.b.c];
      if (!pa || !pb) return;
      s.anim = {
        kind: "swap",
        a: step.a,
        b: step.b,
        back: step.back,
        vpA: pa,
        vpB: pb,
        t0: now,
        dur: step.back ? 170 : 150,
        grid: step.grid,
      };
      return;
    }
    if (step.t === "destroy") {
      const dieMap = new Map<number, Pop>();
      step.pops.forEach((p) => {
        const gp = s.engine.grid[p.r][p.c];
        if (gp) {
          dieMap.set(gp.id, p);
          burst(p.r, p.c, GEM_COLORS[p.color]?.base ?? "#ffffff", p.kind === "normal" ? 8 : 14, p.kind === "normal" ? 3 : 4.2);
        }
      });
      step.spawns.forEach((sp) => {
        const gp = s.engine.grid[sp.r][sp.c];
        if (gp) dieMap.delete(gp.id);
      });

      // очки
      s.score += step.score;
      setScoreUi(s.score);
      if (step.combo >= 2) {
        sfx.combo(step.combo);
        addFloat(step.pops[0]?.r ?? 4, step.pops[0]?.c ?? 4, `КОМБО ×${step.combo}`, "#ff5ed2", Math.round(s.cell * 0.42), true);
      }

      // монеты за интервалы очков
      const interval = Math.floor(s.score / SCORE_INTERVAL);
      if (interval > s.lastInterval) {
        const gained = addCoins((interval - s.lastInterval) * INTERVAL_COINS);
        s.lastInterval = interval;
        sfx.coin();
        addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2), `+${gained} МОНЕТ`, "#ffb424", Math.round(s.cell * 0.36), true);
      }

      // монеты за создание спец-фигур
      let createdCoins = 0;
      step.spawns.forEach((sp) => {
        if (sp.kind === "lineH" || sp.kind === "lineV") createdCoins += BOLT_COINS;
        else if (sp.kind === "cross") createdCoins += CROSS_COINS;
        else if (sp.kind === "star") createdCoins += STAR_COINS;
      });
      if (createdCoins > 0) {
        const gained = addCoins(createdCoins);
        const at = step.spawns[0];
        addFloat(at.r, at.c, `+${gained}`, "#ffb424", Math.round(s.cell * 0.34), true);
        sfx.coin();
      }

      // задания: разбить фигуры нужных цветов (несколько одновременно)
      {
        const counts = new Map<number, number>();
        step.pops.forEach((p) => counts.set(p.color, (counts.get(p.color) ?? 0) + 1));
        let changed = false;
        let completedCount = 0;
        const qs = s.quests.map((q) => {
          const hit = counts.get(q.color) ?? 0;
          if (hit <= 0 || q.progress >= q.goal) return q;
          changed = true;
          const progress = Math.min(q.goal, q.progress + hit);
          return { ...q, progress };
        });
        // завершённые задания — награда и замена на новое (другой цвет)
        for (let i = 0; i < qs.length; i++) {
          const q = qs[i];
          if (q.progress >= q.goal) {
            const reward = questReward(q.tier);
            const gained = addCoins(reward);
            completedCount++;
            s.questsDone += 1;
            sfx.quest();
            addFloat(
              Math.floor(ROWS / 2),
              Math.floor(COLS / 2) - 1 - (completedCount - 1),
              "ЗАДАНИЕ ВЫПОЛНЕНО!",
              "#3ce06c",
              Math.round(s.cell * 0.42),
              true
            );
            addFloat(
              Math.floor(ROWS / 2),
              Math.floor(COLS / 2) - (completedCount - 1) * 0.6,
              `+${gained} МОНЕТ`,
              "#ffb424",
              Math.round(s.cell * 0.36),
              true
            );
            const usedColors = qs.filter((_, j) => j !== i).map((x) => x.color);
            qs[i] = makeQuest(s.questsDone, usedColors);
          }
        }
        if (changed) {
          s.quests = qs;
          setQuestUi(qs.map((q) => ({ ...q })));
        }
      }

      // экзотика: копим события хода
      step.events.forEach((e) => s.swapEvents.push(e));
      s.swapMaxDestroy = Math.max(s.swapMaxDestroy, step.pops.length);
      s.swapMaxCombo = Math.max(s.swapMaxCombo, step.combo);

      // лучи
      step.beams.forEach((b) => {
        s.bolts.push({ r: b.r, c: b.c, dir: b.dir, t0: now + 60, dur: 340 });
        burst(b.r, b.c, "#ffe600", 10, 4.5);
      });
      if (step.beams.length) sfx.beam();

      // лучи звезды
      step.starBeams.forEach((sb) => {
        const from = cellCenter(sb.from.r, sb.from.c);
        s.rings.push({ x: from.x, y: from.y, t0: now + 40, dur: 520, color: "#ffd64d", maxR: s.cell * 6.5, lw: 5 });
        sb.to.forEach((t) => {
          const to = cellCenter(t.r, t.c);
          const dist = Math.max(1, Math.hypot(to.x - from.x, to.y - from.y));
          const n = Math.min(14, 4 + Math.round(dist / s.cell));
          for (let i = 0; i < n; i++) {
            const t2 = i / n;
            s.particles.push({
              x: from.x,
              y: from.y,
              vx: ((to.x - from.x) / dist) * (dist / 320) * (0.9 + Math.random() * 0.3),
              vy: ((to.y - from.y) / dist) * (dist / 320) * (0.9 + Math.random() * 0.3),
              life: 0,
              maxLife: 300 + t2 * 120,
              size: 2 + Math.random() * 2.5,
              color: "#ffe37a",
              rot: 0,
              vr: 0,
              grav: 0,
            });
          }
          burst(t.r, t.c, "#ffd64d", 6, 3.4);
        });
      });
      if (step.starBeams.length) sfx.star();

      if (step.wipe) {
        s.flashes.push({ t0: now + 80, dur: 420, alpha: 0.85, color: "rgba(255,246,201,1)" });
        sfx.wipe();
        addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2) - 1, "СТЁРТО ВСЁ", "#fff6c9", Math.round(s.cell * 0.62), true);
      }

      s.shake = Math.max(s.shake, step.shake);
      s.anim = { kind: "die", t0: now + 40, dur: 230, pops: step.pops, spawns: step.spawns, grid: step.grid };
      return;
    }
    if (step.t === "fall") {
      s.anim = { kind: "fall", t0: now, dur: 240, drops: step.drops, grid: step.grid };
      return;
    }
    if (step.t === "shuffle") {
      const from = new Map<number, { r: number; c: number }>();
      s.prevGrid?.forEach((row, r) => row.forEach((p, c) => p && from.set(p.id, { r, c })));
      s.prevGrid = null;
      s.anim = { kind: "shuffle", t0: now, dur: 420, from, grid: step.grid };
      addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2), "НЕТ ХОДОВ — ПЕРЕМЕШИВАЕМ", "#3fa9ff", Math.round(s.cell * 0.38), true);
      sfx.shuffle();
    }
  };

  // ── ввод ───────────────────────────────────────────────
  const trySwap = (a: Cell, b: Cell): void => {
    const s = st.current;
    if (s.anim || s.queue.length || s.finished || s.movesLeft <= 0 || paused || result) return;
    if (Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) return;
    const { steps, valid } = s.engine.trySwap(a, b);
    sfx.unlock();
    if (steps.length) {
      s.anim = null;
      s.queue = steps;
      s.selected = null;
      s.lastInputWasSwap = true;
      if (valid) {
        s.movesLeft -= 1;
        setMovesUi(s.movesLeft);
        sfx.swap();
      } else {
        sfx.bad();
      }
    }
  };

  const pointerCell = (e: { clientX: number; clientY: number }): Cell | null => {
    const cv = canvasRef.current;
    if (!cv) return null;
    const rect = cv.getBoundingClientRect();
    const s = st.current;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const c = Math.floor((x - s.ox) / s.cell);
    const r = Math.floor((y - s.oy) / s.cell);
    if (r < 0 || c < 0 || r >= ROWS || c >= COLS) return null;
    return { r, c };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    sfx.unlock();
    if (paused || result || st.current.finished) return;
    const cell = pointerCell(e);
    if (!cell) return;
    const s = st.current;
    if (s.anim || s.queue.length) return;
    if (s.selected && (s.selected.r !== cell.r || s.selected.c !== cell.c)) {
      const dist = Math.abs(s.selected.r - cell.r) + Math.abs(s.selected.c - cell.c);
      if (dist === 1) {
        trySwap(s.selected, cell);
        return;
      }
    }
    s.drag = { cell, x: e.clientX, y: e.clientY };
    s.selected = cell;
    sfx.select();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const cell = pointerCell(e);
    st.current.hover = cell;
    const s = st.current;
    if (!s.drag) return;
    const dx = e.clientX - s.drag.x;
    const dy = e.clientY - s.drag.y;
    const thr = Math.max(14, s.cell * 0.28);
    if (Math.abs(dx) < thr && Math.abs(dy) < thr) return;
    const from = s.drag.cell;
    const dir =
      Math.abs(dx) > Math.abs(dy)
        ? { r: from.r, c: from.c + (dx > 0 ? 1 : -1) }
        : { r: from.r + (dy > 0 ? 1 : -1), c: from.c };
    s.drag = null;
    if (dir.r >= 0 && dir.c >= 0 && dir.r < ROWS && dir.c < COLS) trySwap(from, dir);
  };

  const onPointerUp = (): void => {
    st.current.drag = null;
  };

  // ── клавиатура ─────────────────────────────────────────
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (!result) setPaused((p) => !p);
        return;
      }
      if (result || paused) return;
      const s = st.current;
      if (e.key === "m" || e.key === "M" || e.key === "ь" || e.key === "Ь") {
        onToggleMute();
        return;
      }
      const dirs: Record<string, [number, number]> = {
        ArrowUp: [-1, 0],
        ArrowDown: [1, 0],
        ArrowLeft: [0, -1],
        ArrowRight: [0, 1],
      };
      const d = dirs[e.key];
      if (d) {
        e.preventDefault();
        const cur = s.selected ?? { r: Math.floor(ROWS / 2), c: Math.floor(COLS / 2) };
        s.selected = { r: clamp(cur.r + d[0], 0, ROWS - 1), c: clamp(cur.c + d[1], 0, COLS - 1) };
        sfx.select();
        return;
      }
      if ((e.key === " " || e.key === "Enter") && s.selected) {
        e.preventDefault();
        const dirs2: [number, number][] = [
          [0, 1],
          [1, 0],
          [0, -1],
          [-1, 0],
        ];
        for (const [dr, dc] of dirs2) {
          const r2 = s.selected.r + dr;
          const c2 = s.selected.c + dc;
          if (r2 >= 0 && c2 >= 0 && r2 < ROWS && c2 < COLS) {
            trySwap(s.selected, { r: r2, c: c2 });
            break;
          }
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, result]);

  // ── главный цикл ───────────────────────────────────────
  useEffect(() => {
    const cv = canvasRef.current;
    const wrap = boardWrapRef.current;
    if (!cv || !wrap) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;

    const resize = (): void => {
      const rect = wrap.getBoundingClientRect();
      const fit = Math.max(260, Math.floor(Math.min(rect.width, rect.height)));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const s = st.current;
      s.W = fit;
      s.H = fit;
      cv.width = Math.floor(fit * dpr);
      cv.height = Math.floor(fit * dpr);
      cv.style.width = `${fit}px`;
      cv.style.height = `${fit}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      s.cell = fit / COLS;
      s.ox = 0;
      s.oy = 0;
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    let raf = 0;
    const loop = (now: number): void => {
      raf = requestAnimationFrame(loop);
      const s = st.current;

      if (!paused && !result) {
        if (!s.anim && s.queue.length) {
          const step = s.queue.shift()!;
          if (step.t === "shuffle") s.prevGrid = s.engine.grid.map((row) => [...row]);
          applyStep(step);
        }
        if (s.anim && now >= s.anim.t0 + s.anim.dur) {
          if (s.anim.kind === "fall") sfx.land();
          s.anim = null;
          if (!s.queue.length && s.lastInputWasSwap) {
            s.lastInputWasSwap = false;
            evalSwapEvents();

            // цель взята — празднуем один раз, но заход НЕ обрывается:
            // играем дальше, пока не кончатся ходы, и копим очки/монеты.
            if (!s.targetHit && s.score >= run.target) {
              s.targetHit = true;
              sfx.goal();
              addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2) - 1, "ЦЕЛЬ ВЗЯТА!", "#3ce06c", Math.round(s.cell * 0.5), true);
              addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2), "играем дальше", "#8b97c9", Math.round(s.cell * 0.3), true);
              for (let i = 0; i < 4; i++) burst(Math.random() * ROWS, Math.random() * COLS, "#3ce06c", 12, 4);
            }

            if (!s.engine.hasMoves() && !s.finished) {
              s.queue.push(s.engine.shuffleBoard());
            } else if (s.movesLeft <= 0 && !s.finished) {
              endRun(s.score >= run.target);
            }
          }
        }
      }

      // симуляция частиц
      const dtParts = paused || result ? 0 : 1;
      s.particles = s.particles.filter((p) => (p.life += 16 * dtParts) < p.maxLife);
      s.particles.forEach((p) => {
        p.x += p.vx * dtParts;
        p.y += p.vy * dtParts;
        p.vy += p.grav * 16 * dtParts;
        p.vx *= 0.985;
        p.rot += p.vr * dtParts;
      });
      s.floats = s.floats.filter((f) => now - f.t0 < f.life);
      s.bolts = s.bolts.filter((b) => now < b.t0 + b.dur);
      s.rings = s.rings.filter((r) => now < r.t0 + r.dur);
      s.flashes = s.flashes.filter((f) => now < f.t0 + f.dur);
      s.shake = Math.max(0, s.shake - 0.9);

      render(now);
    };

    const render = (now: number): void => {
      const s = st.current;
      ctx.clearRect(0, 0, s.W, s.H);
      ctx.save();
      if (s.shake > 0.2) {
        ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
      }

      // фон поля
      const bgGrad = ctx.createLinearGradient(0, 0, 0, s.H);
      bgGrad.addColorStop(0, "#0c1230");
      bgGrad.addColorStop(1, "#0a0e26");
      ctx.fillStyle = bgGrad;
      roundedRectPath(ctx, -6, -6, s.W + 12, s.H + 12, 18);
      ctx.fill();
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? "#151d44" : "#121939";
          ctx.fillRect(c * s.cell + 1, r * s.cell + 1, s.cell - 2, s.cell - 2);
        }
      }

      // «Живая» сетка для текущего кадра: снапшот шага либо финальная сетка.
      // Это фикс бага «фигуры меняют цвет»: рендер больше не смотрит на
      // engine.grid (всегда финальную) посреди анимации ранних шагов каскада.
      const aliveGrid: Grid = s.anim ? s.anim.grid : s.engine.grid;

      const posMap = new Map<number, { x: number; y: number }>();
      const dieMap = new Map<number, { p: Pop; k: number }>();
      const scaleMap = new Map<number, number>();
      let swapPos = new Map<number, { x: number; y: number }>();

      if (s.anim?.kind === "swap") {
        const anim = s.anim;
        const t = clamp((now - anim.t0) / anim.dur, 0, 1);
        const e = anim.back ? easeInQuad(t) : easeOutQuad(t);
        const aP = cellCenter(anim.a.r, anim.a.c);
        const bP = cellCenter(anim.b.r, anim.b.c);
        swapPos = new Map();
        swapPos.set(anim.vpA.id, { x: lerp(aP.x, bP.x, e), y: lerp(aP.y, bP.y, e) });
        swapPos.set(anim.vpB.id, { x: lerp(bP.x, aP.x, e), y: lerp(bP.y, aP.y, e) });
        // остальные фигуры — из снапшота до свапа
        aliveGrid.forEach((row, r) =>
          row.forEach((p, c) => {
            if (p && p.id !== anim.vpA.id && p.id !== anim.vpB.id) {
              posMap.set(p.id, { x: c * s.cell + s.cell / 2, y: r * s.cell + s.cell / 2 });
            }
          })
        );
      } else if (s.anim?.kind === "fall") {
        const anim = s.anim;
        const t = clamp((now - anim.t0) / anim.dur, 0, 1);
        const e = easeInQuad(t);
        const dropAt = new Map(anim.drops.map((d) => [d.id, d]));
        aliveGrid.forEach((row, r) =>
          row.forEach((p, c) => {
            if (!p) return;
            const d = dropAt.get(p.id);
            if (d) {
              posMap.set(p.id, {
                x: c * s.cell + s.cell / 2,
                y: lerp((d.fromR + 0.5) * s.cell, (d.toR + 0.5) * s.cell, e),
              });
            } else {
              posMap.set(p.id, { x: c * s.cell + s.cell / 2, y: r * s.cell + s.cell / 2 });
            }
          })
        );
      } else if (s.anim?.kind === "die") {
        const anim = s.anim;
        const t = clamp((now - anim.t0) / anim.dur, 0, 1);
        const e = easeOutBack(t);
        const dyingKeys = new Set(anim.pops.map((p) => p.r * COLS + p.c));
        const spawnKeys = new Set(anim.spawns.map((sp) => sp.r * COLS + sp.c));
        // живые фигуры из снапшота до разрушения, кроме умирающих и клеток спавна
        aliveGrid.forEach((row, r) =>
          row.forEach((p, c) => {
            if (!p) return;
            const k = r * COLS + c;
            if (dyingKeys.has(k) || spawnKeys.has(k)) return;
            posMap.set(p.id, { x: c * s.cell + s.cell / 2, y: r * s.cell + s.cell / 2 });
          })
        );
        // умирающие — гаснут
        anim.pops.forEach((p) => {
          dieMap.set(p.r * COLS + p.c, { p, k: easeOutQuad(t) });
        });
        // новые спец-фигуры (из уже обновлённой сетки) — влетают с масштабом
        anim.spawns.forEach((sp) => {
          const gp = s.engine.grid[sp.r][sp.c];
          if (gp) {
            posMap.set(gp.id, { x: sp.c * s.cell + s.cell / 2, y: sp.r * s.cell + s.cell / 2 });
            scaleMap.set(gp.id, clamp(1.45 - 0.45 * e, 0.5, 1.45));
          }
        });
      } else if (s.anim?.kind === "shuffle") {
        const anim = s.anim;
        const t = clamp((now - anim.t0) / anim.dur, 0, 1);
        const e = easeOutQuad(t);
        aliveGrid.forEach((row, r) =>
          row.forEach((p, c) => {
            if (!p) return;
            const from = anim.from.get(p.id);
            const fx = from ? from.c * s.cell + s.cell / 2 : c * s.cell + s.cell / 2;
            const fy = from ? from.r * s.cell + s.cell / 2 : r * s.cell + s.cell / 2;
            posMap.set(p.id, {
              x: lerp(fx, c * s.cell + s.cell / 2, e),
              y: lerp(fy, r * s.cell + s.cell / 2, e),
            });
          })
        );
      } else {
        aliveGrid.forEach((row, r) =>
          row.forEach((p, c) => {
            if (p) posMap.set(p.id, { x: c * s.cell + s.cell / 2, y: r * s.cell + s.cell / 2 });
          })
        );
      }

      // умирающие фигуры
      dieMap.forEach(({ p, k }) => {
        const cx = p.c * s.cell + s.cell / 2;
        const cy = p.r * s.cell + s.cell / 2;
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.translate(cx, cy);
        ctx.scale(1 - k * 0.55, 1 - k * 0.55);
        ctx.rotate(k * 0.35);
        drawGem(ctx, 0, 0, s.cell, p.color, p.kind, now, p.r * COLS + p.c);
        ctx.restore();
      });

      // живые фигуры — из живой сетки и только те, у кого есть позиция в posMap
      aliveGrid.forEach((row, r) =>
        row.forEach((p, c) => {
          if (!p) return;
          const pos = posMap.get(p.id);
          if (!pos) return; // умирающие/спавн-клетки рисуются отдельно
          const sc = scaleMap.get(p.id);
          if (sc !== undefined && sc !== 1) {
            ctx.save();
            ctx.translate(pos.x, pos.y);
            ctx.scale(sc, sc);
            drawGem(ctx, 0, 0, s.cell, p.color, p.kind, now, r * COLS + c);
            ctx.restore();
          } else {
            drawGem(ctx, pos.x, pos.y, s.cell, p.color, p.kind, now, r * COLS + c);
          }
        })
      );
      // свап-фигуры поверх
      swapPos.forEach((pos, id) => {
        const piece = s.anim?.kind === "swap" ? (id === s.anim.vpA.id ? s.anim.vpA : s.anim.vpB) : findPieceById(id);
        if (piece) drawGem(ctx, pos.x, pos.y, s.cell, piece.color, piece.kind, now, id);
      });
      // новые спец-фигуры в клетках спавна (их нет в живой сетке — они уже в engine.grid)
      if (s.anim?.kind === "die") {
        s.anim.spawns.forEach((sp) => {
          const gp = s.engine.grid[sp.r][sp.c];
          if (!gp) return;
          const pos = posMap.get(gp.id);
          if (!pos) return;
          const sc = scaleMap.get(gp.id) ?? 1;
          ctx.save();
          ctx.translate(pos.x, pos.y);
          ctx.scale(sc, sc);
          drawGem(ctx, 0, 0, s.cell, gp.color, gp.kind, now, sp.r * COLS + sp.c);
          ctx.restore();
        });
      }

      // ховер и выделение
      if (!s.anim && !s.queue.length && !s.finished) {
        if (s.hover && (!s.selected || s.hover.r !== s.selected.r || s.hover.c !== s.selected.c)) {
          ctx.strokeStyle = "rgba(160,190,255,0.35)";
          ctx.lineWidth = 2;
          roundedRectPath(ctx, s.hover.c * s.cell + 3, s.hover.r * s.cell + 3, s.cell - 6, s.cell - 6, 10);
          ctx.stroke();
        }
        if (s.selected) {
          const pulse = 0.6 + 0.4 * Math.sin(now * 0.012);
          ctx.save();
          ctx.strokeStyle = "#ffe600";
          ctx.globalAlpha = 0.5 + 0.5 * pulse;
          ctx.lineWidth = 3;
          roundedRectPath(ctx, s.selected.c * s.cell + 2, s.selected.r * s.cell + 2, s.cell - 4, s.cell - 4, 10);
          ctx.stroke();
          ctx.restore();
        }
      }

      // лучи молний
      s.bolts.forEach((b) => {
        const t = clamp((now - b.t0) / b.dur, 0, 1);
        const e = easeOutQuad(Math.min(1, t * 1.6));
        const alpha = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
        const cx = b.c * s.cell + s.cell / 2;
        const cy = b.r * s.cell + s.cell / 2;
        ctx.save();
        ctx.globalAlpha = alpha;
        const len = (b.dir === "h" ? s.W : s.H) * e;
        const thick = s.cell * 0.3 * (1 - t * 0.4);
        const grad = b.dir === "h" ? ctx.createLinearGradient(cx - len / 2, 0, cx + len / 2, 0) : ctx.createLinearGradient(0, cy - len / 2, 0, cy + len / 2);
        grad.addColorStop(0, "rgba(255,230,0,0)");
        grad.addColorStop(0.5, "rgba(255,247,207,0.95)");
        grad.addColorStop(1, "rgba(255,230,0,0)");
        ctx.fillStyle = grad;
        if (b.dir === "h") ctx.fillRect(cx - len / 2, cy - thick / 2, len, thick);
        else ctx.fillRect(cx - thick / 2, cy - len / 2, thick, len);
        ctx.globalAlpha = alpha * 0.5;
        const thick2 = thick * 2.4;
        if (b.dir === "h") ctx.fillRect(cx - len / 2, cy - thick2 / 2, len, thick2);
        else ctx.fillRect(cx - thick2 / 2, cy - len / 2, thick2, len);
        ctx.restore();
      });

      // кольца звёзд
      s.rings.forEach((rg) => {
        const t = clamp((now - rg.t0) / rg.dur, 0, 1);
        const e = easeOutQuad(t);
        ctx.save();
        ctx.globalAlpha = (1 - t) * 0.9;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = rg.lw * (1 - t * 0.6);
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, 6 + rg.maxR * e, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      });

      // частицы
      s.particles.forEach((p) => {
        const k = p.life / p.maxLife;
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
        ctx.restore();
      });

      // всплывающий текст
      s.floats.forEach((f) => {
        const t = (now - f.t0) / f.life;
        const alpha = t < 0.15 ? t / 0.15 : t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
        const scale = t < 0.2 ? 0.6 + 0.4 * easeOutBack(t / 0.2) : 1;
        ctx.save();
        ctx.globalAlpha = clamp(alpha, 0, 1);
        ctx.translate(f.x, f.y - t * 34);
        ctx.scale(scale, scale);
        ctx.font = `${f.size}px "Russo One", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (f.outline) {
          ctx.lineWidth = Math.max(3, f.size * 0.18);
          ctx.strokeStyle = "rgba(6,8,20,0.9)";
          ctx.strokeText(f.text, 0, 0);
        }
        ctx.fillStyle = f.color;
        ctx.fillText(f.text, 0, 0);
        ctx.restore();
      });

      ctx.restore(); // конец тряски

      // вспышки
      s.flashes.forEach((f) => {
        const t = clamp((now - f.t0) / f.dur, 0, 1);
        ctx.save();
        ctx.globalAlpha = f.alpha * (1 - easeInQuad(t));
        ctx.fillStyle = f.color;
        ctx.fillRect(0, 0, s.W, s.H);
        ctx.restore();
      });
    };

    const findPieceById = (id: number): Piece | null => {
      const g = st.current.engine.grid;
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (g[r][c]?.id === id) return g[r][c];
      return null;
    };

    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, result, run.target]);

  const targetPct = clamp((scoreUi / run.target) * 100, 0, 100);
  const nextIntervalIn = SCORE_INTERVAL - (scoreUi % SCORE_INTERVAL);

  return (
    <div className="h-[100dvh] flex flex-col relative z-10 select-none">
      {/* ── верхняя панель ── */}
      <div className="flex items-center justify-between gap-3 px-3 sm:px-5 h-14 sm:h-16 shrink-0">
        <button
          onClick={() => {
            sfx.click();
            onExit();
          }}
          className="btn-ghost cut-sm px-3 py-2 text-[11px] sm:text-xs"
        >
          В МЕНЮ
        </button>
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <span className="hidden md:block font-disp text-[11px] text-dim tracking-widest">
            ЗАХОД №{run.num}
          </span>
          <div className="text-center leading-none">
            <div className="font-disp text-[10px] text-cy tracking-widest">ОЧКИ</div>
            <div className="font-disp text-xl sm:text-2xl tabnum text-snow">{scoreUi.toLocaleString("ru-RU")}</div>
          </div>
          <div className="w-24 sm:w-36">
            <div className="flex justify-between font-body text-[10px] text-dim mb-1">
              <span>цель</span>
              <span className="tabnum">{run.target.toLocaleString("ru-RU")}</span>
            </div>
            <div className="h-2.5 cut-sm bg-panel border border-line overflow-hidden">
              <div
                className="h-full transition-[width] duration-300"
                style={{
                  width: `${targetPct}%`,
                  background: "linear-gradient(90deg, #3fa9ff, #3ce06c)",
                }}
              />
            </div>
          </div>
          <div className="text-center leading-none">
            <div className="font-disp text-[10px] text-volt tracking-widest flex items-center justify-center gap-1">
              <svg viewBox="0 0 24 24" className="w-3 h-3 fill-volt">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10" />
              </svg>
              ХОДЫ
            </div>
            <div
              className={`font-disp text-2xl sm:text-3xl tabnum ${
                movesUi <= 5 ? "text-red2 low-pulse" : "text-snow"
              }`}
            >
              {movesUi}
            </div>
          </div>
          <div className="text-center leading-none" title="Монеты за этот заход">
            <div className="font-disp text-[10px] text-amb tracking-widest">МОНЕТЫ</div>
            <div className="font-disp text-xl sm:text-2xl tabnum text-amb flex items-center gap-1 justify-center">
              <svg viewBox="0 0 24 24" className="w-4 h-4">
                <circle cx="12" cy="12" r="10" fill="#c77f0a" />
                <circle cx="12" cy="12" r="8.4" fill="#ffb424" />
                <polygon points="13 5 8 12 11.2 12 10.4 17.8 15.4 10.8 12.2 10.8" fill="#fff0b8" />
              </svg>
              {coinsUi}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            aria-label="Настройки"
            onClick={() => {
              sfx.click();
              setPaused(true);
              onOpenSettings();
            }}
            className="btn-ghost cut-sm p-2 text-dim hover:text-snow"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
              <path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Zm9 3.5a9 9 0 0 0-.16-1.66l2.03-1.58-2-3.46-2.4.96a9 9 0 0 0-2.87-1.66L15.2 2h-4l-.4 2.6a9 9 0 0 0-2.87 1.66l-2.4-.96-2 3.46 2.03 1.58A9.2 9.2 0 0 0 5.4 12c0 .56.06 1.12.16 1.66l-2.03 1.58 2 3.46 2.4-.96a9 9 0 0 0 2.87 1.66l.4 2.6h4l.4-2.6a9 9 0 0 0 2.87-1.66l2.4.96 2-3.46-2.03-1.58c.1-.54.16-1.1.16-1.66Z" transform="scale(0.92) translate(1,1)" />
            </svg>
          </button>
          <button onClick={() => { sfx.click(); onToggleMute(); }} className="btn-ghost cut-sm p-2" aria-label="Звук">
            {muted ? (
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-red2">
                <path d="M3 9v6h4l5 5V4L7 9H3zm18.5 3-2.3-2.3-1.4 1.4 2.3 2.3-2.3 2.3 1.4 1.4 2.3-2.3 2.3 2.3 1.4-1.4-2.3-2.3 2.3-2.3-1.4-1.4-2.3 2.3z" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" className="w-4 h-4 fill-volt">
                <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" />
              </svg>
            )}
          </button>
          <button
            onClick={() => {
              sfx.click();
              setPaused((p) => !p);
            }}
            className="btn-ghost cut-sm p-2"
            aria-label="Пауза"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-snow">
              <rect x="6" y="4" width="4" height="16" />
              <rect x="14" y="4" width="4" height="16" />
            </svg>
          </button>
        </div>
      </div>

      {/* ── основная область ── */}
      <div className="flex-1 min-h-0 flex gap-3 px-3 sm:px-5 pb-3">
        {/* левая панель: задание и бонусы */}
        <aside className="hidden lg:flex flex-col gap-3 w-56 shrink-0">
          <div className="panel-frame cut">
            <div className="panel-in cut px-3 py-3">
              <div className="flex items-center justify-between mb-2">
                <div className="font-disp text-[11px] tracking-widest text-grn">ЗАДАНИЯ</div>
                <div className="font-body text-[10px] text-dim tabnum">
                  выполнено: <b className="text-grn">{st.current.questsDone}</b>
                </div>
              </div>
              <div className="space-y-2.5">
                {questUi.map((q) => (
                  <div key={q.id} className="flex items-center gap-2">
                    <QuestGem color={q.color} size={30} />
                    <div className="flex-1 min-w-0">
                      <div className="h-1.5 cut-sm bg-panel border border-line overflow-hidden">
                        <div
                          className="h-full transition-[width] duration-300"
                          style={{
                            width: `${clamp((q.progress / q.goal) * 100, 0, 100)}%`,
                            background: GEM_COLORS[q.color]?.base ?? "#3fa9ff",
                          }}
                        />
                      </div>
                      <div className="flex justify-between mt-0.5 text-[9px] text-dim">
                        <span className="tabnum">
                          {q.progress}/{q.goal}
                        </span>
                        <span className="text-amb tabnum">+{Math.round(questReward(q.tier) * st.current.mult)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="panel-frame cut">
            <div className="panel-in cut px-3 py-3">
              <div className="font-disp text-[11px] tracking-widest text-amb mb-2">МОНЕТНЫЙ КОНВЕЙЕР</div>
              <div className="font-body text-[11px] text-dim leading-snug">
                Каждые <b className="text-amb tabnum">{SCORE_INTERVAL}</b> очков — монеты
              </div>
              <div className="mt-1.5 h-2 cut-sm bg-panel border border-line overflow-hidden">
                <div
                  className="h-full transition-[width] duration-300"
                  style={{
                    width: `${clamp(((SCORE_INTERVAL - nextIntervalIn) / SCORE_INTERVAL) * 100, 0, 100)}%`,
                    background: "linear-gradient(90deg, #ffb424, #ffe600)",
                  }}
                />
              </div>
              <div className="mt-2.5 grid grid-cols-1 gap-1.5 text-[11px] font-body">
                <div className="flex items-center gap-2 text-dim">
                  <BoltGlyph /> молния — <b className="text-amb tabnum">+{Math.round(BOLT_COINS * st.current.mult)}</b>
                </div>
                <div className="flex items-center gap-2 text-dim">
                  <BoltGlyph double /> двойная — <b className="text-amb tabnum">+{Math.round(CROSS_COINS * st.current.mult)}</b>
                </div>
                <div className="flex items-center gap-2 text-dim">
                  <StarGlyph /> звезда — <b className="text-amb tabnum">+{Math.round(STAR_COINS * st.current.mult)}</b>
                </div>
              </div>
            </div>
          </div>

          <div className="panel-frame cut">
            <div className="panel-in cut px-3 py-3">
              <div className="font-disp text-[11px] tracking-widest text-mag mb-2">ЭКЗОТИКА</div>
              <div className="font-body text-[11px] text-dim leading-snug">
                Цепные молнии, звезда под напряжением, мега-ряды и другие безумства приносят монеты и попадают в журнал настроек.
              </div>
            </div>
          </div>
        </aside>

        {/* доска + вертикальный прогресс-бар цели */}
        <div className="flex-1 min-w-0 flex items-center justify-center gap-2">
          <VerticalGoalBar score={scoreUi} target={run.target} done={scoreUi >= run.target} />
          <div
            ref={boardWrapRef}
            className="relative h-full w-full max-w-full flex items-center justify-center"
            style={{ maxWidth: "min(100%, calc(100dvh - 130px))" }}
          >
            <div className="panel-frame cut" style={{ lineHeight: 0 }}>
              <canvas
                ref={canvasRef}
                className="cut block touch-none cursor-pointer"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerLeave={onPointerUp}
                onContextMenu={(e) => e.preventDefault()}
              />
            </div>
          </div>
        </div>

        {/* правая панель: арсенал */}
        <aside className="hidden lg:flex flex-col gap-3 w-56 shrink-0">
          <div className="panel-frame cut flex-1 min-h-0">
            <div className="panel-in cut px-3 py-3 h-full overflow-auto">
              <div className="font-disp text-[11px] tracking-widest text-cy mb-2">АРСЕНАЛ</div>
              <ul className="space-y-2.5 text-[11px] font-body text-dim leading-snug">
                <ArsenalRow kind="lineH" label="4 в ряд — молния бьёт весь ряд" />
                <ArsenalRow kind="lineV" label="4 в столбец — бьёт колонку" />
                <ArsenalRow kind="cross" label="T/L-форма — двойная молния" />
                <ArsenalRow kind="star" label="5 в ряд — звезда: свап с фигурой стирает её цвет" />
              </ul>
              <div className="mt-3 pt-2 border-t border-line text-[10px] text-dim font-body space-y-1">
                <p>Молнии активируются в комбо и по цепочке. Свап двух молний — ручной подрыв.</p>
                <p className="text-mag">Две звезды стирают всё поле.</p>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* мобильный блок заданий */}
      <div className="lg:hidden px-3 pb-3 shrink-0">
        <div className="flex gap-2 overflow-x-auto">
          {questUi.map((q) => (
            <div key={q.id} className="panel-frame cut-sm shrink-0">
              <div className="panel-in cut-sm px-2.5 py-1.5 flex items-center gap-2">
                <QuestGem color={q.color} size={24} />
                <div className="w-16">
                  <div className="h-1.5 cut-sm bg-panel border border-line overflow-hidden">
                    <div
                      className="h-full transition-[width] duration-300"
                      style={{
                        width: `${clamp((q.progress / q.goal) * 100, 0, 100)}%`,
                        background: GEM_COLORS[q.color]?.base ?? "#3fa9ff",
                      }}
                    />
                  </div>
                </div>
                <span className="font-disp text-[10px] text-snow tabnum">
                  {q.progress}/{q.goal}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* промо-тост */}
      {promoToast && !result && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 z-20 toast-in">
          <div className="panel-frame cut-sm">
            <div className="panel-in cut-sm px-4 py-2 font-disp text-sm text-volt tracking-wide whitespace-nowrap">
              ПРОМО АКТИВЕН: +{run.bonusMoves} ХОДОВ
            </div>
          </div>
        </div>
      )}

      {/* пауза */}
      {paused && !result && (
        <div className="absolute inset-0 z-20 bg-[rgba(5,8,20,0.82)] flex items-center justify-center p-4">
          <div className="panel-frame cut w-[min(94vw,380px)] rise-in">
            <div className="panel-in cut px-6 py-8 text-center">
              <h2 className="font-disp text-3xl text-snow tracking-wide mb-6">ПАУЗА</h2>
              <div className="grid gap-3">
                <button
                  className="btn-arcade cut px-4 py-3"
                  onClick={() => {
                    sfx.click();
                    setPaused(false);
                  }}
                >
                  ПРОДОЛЖИТЬ
                </button>
                <button
                  className="btn-cy cut px-4 py-3"
                  onClick={() => {
                    sfx.click();
                    setPaused(false);
                    onOpenSettings();
                  }}
                >
                  НАСТРОЙКИ
                </button>
                <button
                  className="btn-ghost cut px-4 py-3"
                  onClick={() => {
                    sfx.click();
                    onExit();
                  }}
                >
                  В МЕНЮ
                </button>
              </div>
              <p className="mt-5 text-[11px] text-dim font-body">ESC — пауза · M — звук</p>
            </div>
          </div>
        </div>
      )}

      {/* итоги */}
      {result && (
        <div className="absolute inset-0 z-20 bg-[rgba(5,8,20,0.86)] flex items-center justify-center p-4">
          <div className="panel-frame cut w-[min(94vw,460px)] rise-in">
            <div className="panel-in cut px-6 py-7">
              <div className="text-center mb-5">
                <div className="font-disp text-[11px] tracking-widest text-dim mb-1">ЗАХОД №{run.num} ЗАВЕРШЁН</div>
                <div className={`font-disp text-4xl tracking-wide ${result.won ? "text-volt" : "text-mag"}`}>
                  {result.won ? "ЦЕЛЬ ВЗЯТА!" : "ХОДЫ КОНЧИЛИСЬ"}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5 mb-5">
                <Stat label="ОЧКИ" value={result.score.toLocaleString("ru-RU")} />
                <Stat label="ЦЕЛЬ" value={run.target.toLocaleString("ru-RU")} />
                <Stat label="ЗАХОД" value={`№${run.num}`} />
                <Stat label="БОНУС ПОБЕДЫ" value={result.won ? "начислен" : "—"} accent={result.won ? "text-grn" : "text-dim"} />
                <Stat label="МОНЕТ ЗА ЗАХОД" value={`+${result.coins}`} accent="text-amb" wide />
              </div>
              {result.won && (
                <p className="text-center text-[11px] text-grn font-body mb-4">
                  Бонус за победу и сэкономленные ходы уже в копилке!
                </p>
              )}
              <div className="grid gap-2.5">
                <button
                  className="btn-arcade cut px-4 py-3"
                  onClick={() => {
                    sfx.click();
                    onFinish(result);
                  }}
                >
                  ЗАБРАТЬ МОНЕТЫ
                </button>
                <button
                  className="btn-ghost cut px-4 py-2.5 text-sm"
                  onClick={() => {
                    sfx.click();
                    onFinish(result);
                  }}
                >
                  В МЕНЮ
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── мелкие компоненты ───────────────────────────────────
function Stat({ label, value, accent, wide }: { label: string; value: string; accent?: string; wide?: boolean }) {
  return (
    <div className={`panel-frame cut-sm ${wide ? "col-span-2" : ""}`}>
      <div className="panel-in cut-sm px-3 py-2">
        <div className="font-body text-[10px] text-dim tracking-wider">{label}</div>
        <div className={`font-disp text-lg tabnum ${accent ?? "text-snow"}`}>{value}</div>
      </div>
    </div>
  );
}

/** Вертикальный прогресс-бар слева от доски: сколько сейчас / сколько нужно */
function VerticalGoalBar({ score, target, done }: { score: number; target: number; done: boolean }) {
  const pct = clamp((score / target) * 100, 0, 100);
  return (
    <div className="hidden sm:flex flex-col items-center gap-1.5 self-stretch py-1" title="Прогресс к цели">
      <div
        className={`font-disp text-[10px] tracking-widest ${done ? "text-grn" : "text-cy"}`}
      >
        {done ? "ЦЕЛЬ" : "ЦЕЛЬ"}
      </div>
      <div className="relative flex-1 w-4 cut-sm bg-panel border border-line overflow-hidden min-h-[120px]">
        <div
          className="absolute bottom-0 left-0 right-0 transition-[height] duration-300"
          style={{
            height: `${pct}%`,
            background: done ? "linear-gradient(0deg, #3ce06c, #a0f0ba)" : "linear-gradient(0deg, #3fa9ff, #3ce06c)",
          }}
        />
        {/* риска цели — 100% */}
        <div className="absolute top-0 left-0 right-0 h-0.5 bg-volt/80" />
      </div>
      <div className="font-body text-[9px] text-dim tabnum text-center leading-tight w-12">
        {score.toLocaleString("ru-RU")}
        <br />
        <span className="text-snow/70">/ {target.toLocaleString("ru-RU")}</span>
      </div>
      {done && <div className="font-disp text-[9px] text-grn tracking-widest low-pulse">ВЗЯТА</div>}
    </div>
  );
}

function QuestGem({ color, size = 38 }: { color: number; size?: number }) {
  const g = GEM_COLORS[color] ?? GEM_COLORS[0];
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <defs>
        <linearGradient id={`qg-${color}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={g.light} />
          <stop offset="0.42" stopColor={g.base} />
          <stop offset="1" stopColor={g.dark} />
        </linearGradient>
      </defs>
      <rect x="8" y="8" width="32" height="32" rx="9" fill={`url(#qg-${color})`} stroke="rgba(255,255,255,0.4)" strokeWidth="1.6" />
      <ellipse cx="19" cy="17" rx="6" ry="3.4" fill="rgba(255,255,255,0.32)" transform="rotate(-22 19 17)" />
    </svg>
  );
}

function BoltGlyph({ double = false }: { double?: boolean }) {
  return (
    <span className="inline-flex">
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-volt">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10" />
      </svg>
      {double && (
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-volt -ml-1">
          <polygon points="13 2 3 14 12 14 11 22 21 10 12 10" transform="rotate(90 12 12)" />
        </svg>
      )}
    </span>
  );
}

function StarGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-[#ffd64d]">
      <polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26" />
    </svg>
  );
}

function ArsenalRow({ kind, label }: { kind: Kind; label: string }) {
  const g = GEM_COLORS[3];
  return (
    <li className="flex items-center gap-2.5">
      <svg width="34" height="34" viewBox="0 0 48 48" className="shrink-0" aria-hidden>
        <defs>
          <linearGradient id={`ar-${kind}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={g.light} />
            <stop offset="0.42" stopColor={g.base} />
            <stop offset="1" stopColor={g.dark} />
          </linearGradient>
        </defs>
        {kind === "star" ? (
          <>
            <circle cx="24" cy="24" r="17" fill="rgba(255,214,77,0.14)" />
            <polygon
              transform="translate(12,12)"
              points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26"
              fill="#ffd64d"
              stroke="#fff6c9"
              strokeWidth="1"
            />
          </>
        ) : (
          <>
            <rect x="8" y="8" width="32" height="32" rx="9" fill={`url(#ar-${kind})`} stroke="rgba(255,255,255,0.35)" strokeWidth="1.4" />
            <g transform="translate(12,12)">
              {(kind === "lineV" || kind === "cross") && (
                <polygon points="13,2 3,14 12,14 11,22 21,10 12,10" fill="#fff7cf" stroke="#e0a800" strokeWidth="0.9" />
              )}
              {(kind === "lineH" || kind === "cross") && (
                <polygon points="13,2 3,14 12,14 11,22 21,10 12,10" transform="rotate(90 12 12)" fill="#fff7cf" stroke="#e0a800" strokeWidth="0.9" />
              )}
            </g>
          </>
        )}
      </svg>
      <span>{label}</span>
    </li>
  );
}

// вспомогательная заглушка, чтобы TS не ругался на неиспользуемые импорты
export { drawStarShape as _drawStarShape };
