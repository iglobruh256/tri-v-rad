// Экран боя: canvas-рендер поля 10×10, анимации шагов движка,
// экономика монет (интервалы очков, создания, задания, экзотика), HUD, пауза, итоги.
import { useCallback, useEffect, useRef, useState } from "react";
import { Engine } from "./engine";
import {
  COLS,
  GEM_COLORS,
  ROWS,
  clamp,
  isBolt as isBoltKind,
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
import { music, sfx } from "./audio";
import {
  BOLT_COINS,
  CROSS_COINS,
  HAMMER_CD,
  INTERVAL_COINS,
  PAINT_BOLT_SURCHARGE,
  PAINT_CD,
  PAINT_STAR_SURCHARGE,
  PAINT_STAR_WIPE_CD,
  ROD_CD,
  ROD_STAR_CD,
  SCORE_INTERVAL,
  STAR_COINS,
  TELEPORT_CD,
  WIN_BONUS,
  WIN_BONUS_PER_MOVE,
  makeQuest,
  questReward,
  usesFor,
  type AbilityId,
  type ExoticEntry,
  type PocketPiece,
  type Quest,
} from "./meta";

export type HammerShape = "single" | "cross" | "box";
export type RodMode = "charge" | "fire";
export type ToolState =
  | null
  | { id: "hammer" }
  | { id: "rod"; mode: RodMode }
  | { id: "paint"; color: number | null }
  | { id: "teleport"; src: Cell | null };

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
  tutorial?: boolean; // нулевой (обучающий) заход
  pocket?: PocketPiece[]; // фигуры в кармане на начало захода
}

export interface RunEnd {
  score: number;
  won: boolean;
  coins: number;
  quests: Quest[];
  questsDone: number;
  exotics: ExoticEntry[];
  tutorial?: boolean;
  pocket?: PocketPiece[]; // остаток кармана
}

export interface AbilityLevels {
  hammer: number;
  rod: number;
  paint: number;
  teleport: number;
}

interface Props {
  run: RunInfo;
  quests: Quest[];
  questsDone: number;
  coinMultiplier: number;
  abilityLevels: AbilityLevels;
  abilityCharges: Record<AbilityId, number>;
  reducedFx: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onOpenSettings: () => void;
  onFinish: (r: RunEnd) => void;
  onExit: () => void;
}

// ── описание способностей для панели ────────────────────
const ABILITY_LIST: { id: AbilityId; name: string; hint: string }[] = [
  { id: "hammer", name: "МОЛОТ", hint: "Ломает фигуры: точка / крест / 3×3" },
  { id: "rod", name: "ЖЕЗЛ", hint: "Кует и активирует молнии, будит звёзды" },
  { id: "paint", name: "КРАСКИ", hint: "Перекрашивает фигуру в выбранный цвет" },
  { id: "teleport", name: "ТЕЛЕПОРТ", hint: "Меняет местами любые две фигуры" },
];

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
  abilityLevels,
  abilityCharges,
  reducedFx,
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
  const [promoToast, setPromoToast] = useState(run.bonusMoves > 0 && !run.tutorial);
  const [toolUi, setToolUi] = useState<ToolState>(null);
  const [cdsUi, setCdsUi] = useState<Record<AbilityId, number>>({ hammer: 0, rod: 0, paint: 0, teleport: 0 });
  const [usesUi, setUsesUi] = useState<Record<AbilityId, number>>({
    hammer: usesFor(abilityLevels.hammer) + (abilityCharges.hammer ?? 0),
    rod: usesFor(abilityLevels.rod) + (abilityCharges.rod ?? 0),
    paint: usesFor(abilityLevels.paint) + (abilityCharges.paint ?? 0),
    teleport: usesFor(abilityLevels.teleport) + (abilityCharges.teleport ?? 0),
  });
  const [tutStageUi, setTutStageUi] = useState(0);
  const [glitchPhase, setGlitchPhase] = useState(-1);
  const [shapeUi, setShapeUi] = useState<HammerShape>("single");
  const [rodDirUi, setRodDirUi] = useState<"h" | "v">("h");

  // ── refs движка/рендера ──
  const st = useRef({
    engine: (() => {
      const e = new Engine();
      if (run.tutorial) e.loadTutorialStage(0);
      return e;
    })(),
    anim: null as Anim | null,
    queue: [] as Step[],
    selected: null as Cell | null,
    hover: null as Cell | null,
    score: 0,
    movesLeft: run.moves,
    // цель: сбрасывается и растёт при каждом взятии
    level: 1,
    levelScore: 0,
    target: run.target,
    targetHit: false,
    // способности: КД в ходах + лимит применений за заход (уровень + купленные заряды)
    cds: { hammer: 0, rod: 0, paint: 0, teleport: 0 } as Record<AbilityId, number>,
    uses: {
      hammer: usesFor(abilityLevels.hammer) + (abilityCharges.hammer ?? 0),
      rod: usesFor(abilityLevels.rod) + (abilityCharges.rod ?? 0),
      paint: usesFor(abilityLevels.paint) + (abilityCharges.paint ?? 0),
      teleport: usesFor(abilityLevels.teleport) + (abilityCharges.teleport ?? 0),
    } as Record<AbilityId, number>,
    lvls: { ...abilityLevels },
    hammerShape: "single" as HammerShape,
    rodDir: "h" as "h" | "v",
    paintColor: null as number | null,
    teleSrc: null as Cell | null,
    // карман телепорта: сохранённые фигуры, ставятся БЕЗ кулдауна
    pocket: [...(run.pocket ?? [])] as PocketPiece[],
    pocketSel: null as number | null,
    // обучение
    tutStage: 0,
    tutStar: null as Cell | null,
    glitch: false,
    tool: null as ToolState,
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

  // музыка: приглушаем на паузе/итогах, в меню возвращаем спокойный слой
  useEffect(() => {
    music.setDucked(paused || !!result);
  }, [paused, result]);
  useEffect(() => {
    return () => {
      music.setIntensity(0);
      music.setDucked(false);
    };
  }, []);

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
      tutorial: !!run.tutorial,
      pocket: s.pocket.filter(Boolean),
    };
    setTimeout(() => setResult(s.pendingResult), 950);
  };

  const endRun = useCallback(
    (won: boolean) => finish(won),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // ── способности и обучение ────────────────────────────
  const setTool = (t: ToolState): void => {
    const s = st.current;
    s.tool = t;
    s.teleSrc = null;
    s.paintColor = t && t.id === "paint" ? t.color : null;
    setToolUi(t);
    sfx.click();
  };

  const consumeUse = (id: AbilityId): boolean => {
    const s = st.current;
    if (s.uses[id] <= 0) {
      hint("ЗАРЯДЫ КОНЧИЛИСЬ — ВОССТАНОВЯТСЯ В СЛЕДУЮЩЕМ ЗАХОДЕ");
      return false;
    }
    s.uses[id] -= 1;
    setUsesUi({ ...s.uses });
    return true;
  };

  const activateAbility = (id: AbilityId): void => {
    const s = st.current;
    const lvl = s.lvls[id];
    if (lvl <= 0 || paused || result || s.finished || s.glitch) return;
    if (s.anim || s.queue.length) return;
    if (s.cds[id] > 0) {
      hint(`ПЕРЕЗАРЯДКА: ${s.cds[id]} ХОД.`);
      return;
    }
    if (s.uses[id] <= 0) {
      hint("ЗАРЯДЫ КОНЧИЛИСЬ — ВОССТАНОВЯТСЯ В СЛЕДУЮЩЕМ ЗАХОДЕ");
      return;
    }
    if (s.tool?.id === id) {
      setTool(null);
      return;
    }
    if (id === "hammer") {
      // форма по уровню: 1 — точка, 2 — крест, 3 — любая
      const sh: HammerShape = lvl === 1 ? "single" : lvl === 2 ? "cross" : s.hammerShape;
      s.hammerShape = sh;
      setShapeUi(sh);
      setTool({ id: "hammer" });
      return;
    }
    if (id === "rod") {
      setTool({ id: "rod", mode: "charge" });
      return;
    }
    if (id === "paint") {
      setTool({ id: "paint", color: null });
      return;
    }
    setTool({ id: "teleport", src: null });
  };

  const queueSteps = (steps: Step[]): void => {
    const s = st.current;
    s.queue.push(...steps);
    s.selected = null;
    s.lastInputWasSwap = true; // чтобы отработали хвостовые проверки (каскад, перемешивание)
  };

  const hint = (text: string): void => {
    const s = st.current;
    sfx.bad();
    s.shake = Math.max(s.shake, 4);
    addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2), text, "#ff4d5e", Math.round(s.cell * 0.34), true);
  };

  const cellsForHammer = (cell: Cell, shape: HammerShape): Cell[] => {
    const { r, c } = cell;
    if (shape === "cross")
      return [cell, { r: r - 1, c }, { r: r + 1, c }, { r, c: c - 1 }, { r, c: c + 1 }];
    if (shape === "box") {
      const out: Cell[] = [];
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) out.push({ r: r + dr, c: c + dc });
      return out;
    }
    return [cell];
  };

  const useAbilityOn = (cell: Cell): void => {
    const s = st.current;
    const t = s.tool;
    if (!t || s.anim || s.queue.length || s.finished || s.glitch) return;
    // лимит применений за заход (телепорт: заряд тратится при выборе второй клетки)
    if (!(t.id === "teleport" && s.teleSrc) && !consumeUse(t.id)) return;
    const lvl = s.lvls[t.id];
    if (lvl <= 0) return;
    if (s.cds[t.id] > 0) {
      hint(`ПЕРЕЗАРЯДКА: ${s.cds[t.id]} ХОД.`);
      return;
    }
    const piece = s.engine.grid[cell.r]?.[cell.c];
    if (!piece) return;

    if (t.id === "hammer") {
      const shape = s.hammerShape;
      const steps = s.engine.useHammer(cellsForHammer(cell, shape));
      if (!steps.length) return;
      s.cds.hammer = HAMMER_CD[shape][lvl - 1];
      sfx.beam();
      s.shake = Math.max(s.shake, shape === "box" ? 12 : 7);
      burst(cell.r, cell.c, "#ffffff", 14, 4.5);
      queueSteps(steps);
      setToolUi(null);
      s.tool = null;
      bumpCds();
      return;
    }

    if (t.id === "rod") {
      if (piece.kind === "star") {
        if (lvl < 3) {
          hint("ЗВЕЗДА ПОДДАЁТСЯ ТОЛЬКО ЖЕЗЛУ 3 УР.");
          return;
        }
        const steps = s.engine.fullWipe(cell);
        s.cds.rod = ROD_STAR_CD;
        sfx.wipe();
        queueSteps(steps);
      } else if (t.mode === "fire") {
        if (lvl < 2 || !isBoltKind(piece.kind)) {
          hint("АКТИВИРОВАТЬ МОЖНО ТОЛЬКО МОЛНИЮ");
          return;
        }
        const steps = s.engine.activateAt(cell.r, cell.c);
        if (!steps.length) return;
        s.cds.rod = ROD_CD[lvl - 1];
        sfx.beam();
        queueSteps(steps);
      } else {
        // зарядка
        if (lvl >= 2 && piece.kind === "normal") {
          s.engine.chargeBolt(cell.r, cell.c, s.rodDir);
          s.engine.chargeBolt(cell.r, cell.c, s.rodDir === "h" ? "v" : "h");
        } else {
          const res = s.engine.chargeBolt(cell.r, cell.c, s.rodDir);
          if (res === "none") {
            hint("УЖЕ ДВОЙНАЯ МОЛНИЯ");
            return;
          }
        }
        burst(cell.r, cell.c, "#ffe600", 12, 3.6);
        addFloat(cell.r, cell.c, lvl >= 2 && piece.kind === "normal" ? "ДВОЙНАЯ МОЛНИЯ!" : "+МОЛНИЯ", "#ffe600", Math.round(s.cell * 0.34), true);
        sfx.star();
        s.cds.rod = ROD_CD[lvl - 1];
        if (lvl >= 3) {
          const steps = s.engine.activateAt(cell.r, cell.c);
          if (steps.length) queueSteps(steps);
        }
      }
      setToolUi(null);
      s.tool = null;
      bumpCds();
      return;
    }

    if (t.id === "paint") {
      const color = t.color;
      if (color === null) {
        hint("СНАЧАЛА ВЫБЕРИ ЦВЕТ НА ПАНЕЛИ");
        return;
      }
      if (piece.kind === "star") {
        const steps = lvl >= 3 ? s.engine.fullWipe(cell) : s.engine.blastColor(cell, color);
        s.cds.paint = lvl >= 3 ? PAINT_STAR_WIPE_CD : PAINT_CD[lvl - 1] + PAINT_STAR_SURCHARGE;
        sfx.star();
        queueSteps(steps);
      } else {
        if (piece.color === color) {
          hint("ФИГУРА УЖЕ ЭТОГО ЦВЕТА");
          return;
        }
        const origColor = piece.color;
        const wasBolt = isBoltKind(piece.kind);
        let steps = s.engine.paintPiece(cell.r, cell.c, color);
        if (lvl >= 2) {
          // двойной мазок: ещё одна фигура исходного цвета где-то на поле
          const candidates: Cell[] = [];
          s.engine.grid.forEach((row, r) =>
            row.forEach((p, c) => {
              if (p && p.kind !== "star" && p.color === origColor && !(r === cell.r && c === cell.c)) candidates.push({ r, c });
            })
          );
          if (candidates.length) {
            const c2 = candidates[Math.floor(Math.random() * candidates.length)];
            steps = steps.concat(s.engine.paintPiece(c2.r, c2.c, color));
            burst(c2.r, c2.c, GEM_COLORS[color]?.base ?? "#ffffff", 8, 3);
          }
        }
        s.cds.paint = PAINT_CD[lvl - 1] + (wasBolt ? PAINT_BOLT_SURCHARGE : 0);
        burst(cell.r, cell.c, GEM_COLORS[color]?.base ?? "#ffffff", 12, 3.4);
        sfx.pop(1);
        if (steps.length) queueSteps(steps);
      }
      setToolUi(null);
      s.tool = null;
      bumpCds();
      return;
    }

    if (t.id === "teleport") {
      if (!s.teleSrc) {
        s.teleSrc = cell;
        setToolUi({ id: "teleport", src: cell });
        sfx.select();
        addFloat(cell.r, cell.c, "ТЕПЕРЬ ВТОРАЯ КЛЕТКА", "#3fa9ff", Math.round(s.cell * 0.3), true);
        return;
      }
      const src = s.teleSrc;
      if (src.r === cell.r && src.c === cell.c) {
        s.teleSrc = null;
        setToolUi({ id: "teleport", src: null });
        return;
      }
      const steps = s.engine.teleportSwap(src, cell, lvl);
      if (!steps.length) {
        hint("НЕ ПОЛУЧИЛОСЬ");
        return;
      }
      s.cds.teleport = TELEPORT_CD[lvl - 1];
      burst(cell.r, cell.c, "#b06bff", 14, 3.6);
      sfx.swap();
      queueSteps(steps);
      s.teleSrc = null;
      setToolUi(null);
      s.tool = null;
      bumpCds();
      return;
    }
  };

  const bumpCds = (): void => setCdsUi({ ...st.current.cds });

  const [pocketUi, setPocketUi] = useState<PocketPiece[]>([...(run.pocket ?? [])]);

  const syncPocket = (): void => setPocketUi([...st.current.pocket]);

  // ── карман: поставить фигуру на поле БЕЗ кулдауна ─────
  const usePocketOn = (cell: Cell): void => {
    const s = st.current;
    if (s.pocketSel === null || s.anim || s.queue.length || s.finished || s.glitch) return;
    const idx = s.pocketSel;
    const piece = s.pocket[idx];
    if (!piece) {
      s.pocketSel = null;
      return;
    }
    const { steps, displaced } = s.engine.pocketPlace(cell, piece);
    // фигура с поля возвращается в карман (на освободившееся место)
    s.pocket[idx] = displaced ? { color: displaced.color, kind: displaced.kind } : null as unknown as PocketPiece;
    if (!displaced) s.pocket.splice(idx, 1);
    s.pocketSel = null;
    syncPocket();
    s.selected = null;
    sfx.beam();
    s.shake = Math.max(s.shake, 5);
    burst(cell.r, cell.c, GEM_COLORS[piece.color]?.base ?? "#ffffff", 12, 3.6);
    if (steps.length) queueSteps(steps);
  };

  const selectPocket = (i: number): void => {
    const s = st.current;
    if (!s.pocket[i] || s.anim || s.queue.length || s.finished || paused || result) return;
    s.pocketSel = s.pocketSel === i ? null : i;
    s.tool = null;
    setToolUi(null);
    sfx.select();
  };

  // ── обучение (нулевой заход) ──────────────────────────
  // Этапы 0..3 — фиксированные свапы, 4 — звезда с любой соседней, 5 — две звезды.
  const TUT_PAIRS: [Cell, Cell][] = [
    [{ r: 2, c: 3 }, { r: 2, c: 4 }], // 0: три в ряд
    [{ r: 5, c: 4 }, { r: 4, c: 4 }], // 1: четыре в ряд → молния
    [{ r: 5, c: 4 }, { r: 5, c: 5 }], // 2: T-форма → двойная молния
    [{ r: 8, c: 3 }, { r: 7, c: 3 }], // 3: пять в ряд → звезда
  ];

  const advanceTutorial = (): void => {
    const s = st.current;
    if (!run.tutorial || s.glitch || s.finished) return;
    if (s.tutStage >= 5) {
      startAnomaly(); // финал обучения
      return;
    }
    s.tutStage += 1;
    s.engine.loadTutorialStage(s.tutStage);
    s.tutStar = s.tutStage === 4 ? { r: 5, c: 4 } : null;
    setTutStageUi(s.tutStage);
  };

  const startAnomaly = (): void => {
    const s = st.current;
    if (s.glitch || s.finished) return;
    s.glitch = true;
    s.finished = true;
    sfx.bad();
    setGlitchPhase(0);
    setTimeout(() => setGlitchPhase(1), 900);
    setTimeout(() => {
      setGlitchPhase(2);
      sfx.lose();
    }, 2000);
    setTimeout(() => setGlitchPhase(3), 3100);
  };

  const exitTutorial = (): void => {
    const s = st.current;
    sfx.unlock();
    onFinish({
      score: s.score,
      won: true,
      coins: s.coins,
      quests: s.quests.map((q) => ({ ...q })),
      questsDone: s.questsDone,
      exotics: [...s.exoticsRun],
      tutorial: true,
    });
  };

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
      const spawnKeys = new Set(step.spawns.map((sp) => sp.r * COLS + sp.c));
      step.pops.forEach((p) => {
        if (spawnKeys.has(p.r * COLS + p.c)) return; // клетка спавна не разрушается
        burst(p.r, p.c, GEM_COLORS[p.color]?.base ?? "#ffffff", p.kind === "normal" ? 8 : 14, p.kind === "normal" ? 3 : 4.2);
      });

      // очки
      s.score += step.score;
      s.levelScore += step.score;
      setScoreUi(s.score);

      // цель взята — прогресс сбрасывается, требуемые очки растут, играем дальше
      while (!run.tutorial && s.levelScore >= s.target) {
        s.levelScore -= s.target;
        s.level += 1;
        s.target = Math.max(500, Math.round((s.target * 1.4) / 50) * 50);
        s.targetHit = true;
        sfx.goal();
        addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2) - 1, "ЦЕЛЬ ВЗЯТА!", "#3ce06c", Math.round(s.cell * 0.5), true);
        addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2), `УРОВЕНЬ ${s.level} · НОВАЯ ЦЕЛЬ ${s.target.toLocaleString("ru-RU")}`, "#8b97c9", Math.round(s.cell * 0.3), true);
        for (let i = 0; i < 5; i++) burst(Math.random() * ROWS, Math.random() * COLS, "#3ce06c", 12, 4);
      }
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

      // обучение: запоминаем, где родилась звезда
      if (run.tutorial) {
        step.spawns.forEach((sp) => {
          if (sp.kind === "star") s.tutStar = { r: sp.r, c: sp.c };
        });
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
        if (!reducedFx) s.flashes.push({ t0: now + 80, dur: 420, alpha: 0.85, color: "rgba(255,246,201,1)" });
        sfx.wipe();
        addFloat(Math.floor(ROWS / 2), Math.floor(COLS / 2) - 1, "СТЁРТО ВСЁ", "#fff6c9", Math.round(s.cell * 0.62), true);
      }

      s.shake = reducedFx ? Math.min(s.shake, 3) : Math.max(s.shake, step.shake);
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
    if (s.anim || s.queue.length || s.finished || s.movesLeft <= 0 || paused || result || s.glitch) return;
    if (Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) return;

    // обучение: разрешены только свапы из сценария
    if (run.tutorial) {
      if (s.tutStage <= 3) {
        // этапы 0..3 — фиксированная пара
        const [p, q] = TUT_PAIRS[s.tutStage];
        const ok = (a.r === p.r && a.c === p.c && b.r === q.r && b.c === q.c) || (a.r === q.r && a.c === q.c && b.r === p.r && b.c === p.c);
        if (!ok) {
          hint("СЛЕДУЙ УКАЗКЕ ИНСТРУКТОРА!");
          return;
        }
      } else if (s.tutStage === 4) {
        // этап 4 — звезда с любой соседней фигурой
        if (!s.tutStar || !((a.r === s.tutStar.r && a.c === s.tutStar.c) || (b.r === s.tutStar.r && b.c === s.tutStar.c))) {
          hint("СВАПНИ ЗВЕЗДУ С СОСЕДНЕЙ ФИГУРОЙ!");
          return;
        }
      } else {
        // этап 5 — две звезды между собой
        const [p, q] = [{ r: 5, c: 4 }, { r: 5, c: 5 }];
        const ok = (a.r === p.r && a.c === p.c && b.r === q.r && b.c === q.c) || (a.r === q.r && a.c === q.c && b.r === p.r && b.c === p.c);
        if (!ok) {
          hint("СВАПНИ ДВЕ ЗВЕЗДЫ МЕЖДУ СОБОЙ!");
          return;
        }
      }
    }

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
        // каждый ход игрока перезаряжает способности
        (Object.keys(s.cds) as AbilityId[]).forEach((id) => {
          s.cds[id] = Math.max(0, s.cds[id] - 1);
        });
        bumpCds();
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
    if (s.pocketSel !== null) {
      usePocketOn(cell);
      return;
    }
    if (s.tool) {
      useAbilityOn(cell);
      return;
    }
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
        if (st.current.tool) {
          setTool(null);
          return;
        }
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
    let lastMusicT = 0;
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

            if (run.tutorial) {
              advanceTutorial();
            } else if (!s.engine.hasMoves() && !s.finished) {
              s.queue.push(s.engine.shuffleBoard());
            } else if (s.movesLeft <= 0 && !s.finished) {
              endRun(s.targetHit);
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

      // музыка: чем глубже заход (очки к цели + потраченные ходы), тем плотнее слой
      if (!run.tutorial && (now - lastMusicT > 300 || lastMusicT === 0)) {
        lastMusicT = now;
        const prog = s.target > 0 ? Math.min(1, s.levelScore / s.target) : 0;
        const spent = run.moves > 0 ? 1 - s.movesLeft / run.moves : 0;
        music.setIntensity(clamp(prog * 0.55 + spent * 0.5, 0.05, 1));
      }

      render(now);
    };

    const render = (now: number): void => {
      const s = st.current;
      ctx.clearRect(0, 0, s.W, s.H);
      ctx.save();
      if (s.shake > 0.2) {
        ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
      }
      // всё содержимое доски не выходит за её пределы
      ctx.beginPath();
      ctx.rect(-8, -8, s.W + 16, s.H + 16);
      ctx.clip();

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
        // умирающие — гаснут (кроме клеток спавна: там фигура превращается в спец-фигуру,
        // а не умирает — без этого фильтра была двойная отрисовка и «мерцание»)
        anim.pops.forEach((p) => {
          if (spawnKeys.has(p.r * COLS + p.c)) return;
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

      const anim8 = !reducedFx; // «уменьшить мерцание»: статичные спец-фигуры

      // умирающие фигуры
      dieMap.forEach(({ p, k }) => {
        const cx = p.c * s.cell + s.cell / 2;
        const cy = p.r * s.cell + s.cell / 2;
        ctx.save();
        ctx.globalAlpha = 1 - k;
        ctx.translate(cx, cy);
        ctx.scale(1 - k * 0.55, 1 - k * 0.55);
        ctx.rotate(k * 0.35);
        drawGem(ctx, 0, 0, s.cell, p.color, p.kind, now, p.r * COLS + p.c, anim8);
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
            drawGem(ctx, 0, 0, s.cell, p.color, p.kind, now, r * COLS + c, anim8);
            ctx.restore();
          } else {
            drawGem(ctx, pos.x, pos.y, s.cell, p.color, p.kind, now, r * COLS + c, anim8);
          }
        })
      );
      // свап-фигуры поверх
      swapPos.forEach((pos, id) => {
        const piece = s.anim?.kind === "swap" ? (id === s.anim.vpA.id ? s.anim.vpA : s.anim.vpB) : findPieceById(id);
        if (piece) drawGem(ctx, pos.x, pos.y, s.cell, piece.color, piece.kind, now, id, anim8);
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

      // указки обучения
      if (run.tutorial && !s.glitch && !s.finished) {
        const pulse = 0.5 + 0.5 * Math.sin(now * 0.008);
        const targets: Cell[] = s.tutStage < 3 ? [TUT_PAIRS[s.tutStage][0], TUT_PAIRS[s.tutStage][1]] : s.tutStar ? [s.tutStar] : [];
        targets.forEach((t, i) => {
          ctx.save();
          ctx.strokeStyle = i === 0 ? "#3ce06c" : "#ffe600";
          ctx.globalAlpha = 0.45 + 0.55 * pulse;
          ctx.lineWidth = 3.5;
          roundedRectPath(ctx, t.c * s.cell + 2, t.r * s.cell + 2, s.cell - 4, s.cell - 4, 10);
          ctx.stroke();
          ctx.restore();
        });
        if (targets.length === 2) {
          const a = cellCenter(targets[0].r, targets[0].c);
          const b = cellCenter(targets[1].r, targets[1].c);
          ctx.save();
          ctx.strokeStyle = "#3ce06c";
          ctx.globalAlpha = 0.4 + 0.5 * pulse;
          ctx.lineWidth = 3;
          ctx.setLineDash([7, 6]);
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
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

  const curLevel = st.current.level;
  const curTarget = st.current.target;
  const targetPct = clamp((st.current.levelScore / curTarget) * 100, 0, 100);
  const nextIntervalIn = SCORE_INTERVAL - (scoreUi % SCORE_INTERVAL);
  const ownedAbilities = ABILITY_LIST.filter((a) => st.current.lvls[a.id] > 0);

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
            {run.tutorial ? (
              <div className="font-disp text-xs text-grn tracking-widest py-2">ОБУЧЕНИЕ</div>
            ) : (
              <>
                <div className="flex justify-between font-body text-[10px] text-dim mb-1">
                  <span>цель · ур. {curLevel}</span>
                  <span className="tabnum">{curTarget.toLocaleString("ru-RU")}</span>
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
              </>
            )}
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
          <VerticalGoalBar
            score={st.current.levelScore}
            target={curTarget}
            level={curLevel}
            done={curLevel > 1}
          />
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

        {/* правая панель: способности */}
        {!run.tutorial && ownedAbilities.length > 0 && (
          <aside className="hidden lg:flex flex-col gap-2.5 w-52 shrink-0">
            <div className="font-disp text-[11px] tracking-widest text-cy px-1">УСИЛИТЕЛИ</div>
            {ownedAbilities.map((a) => (
              <AbilityTile
                key={a.id}
                meta={a}
                lvl={st.current.lvls[a.id]}
                cd={cdsUi[a.id]}
                uses={usesUi[a.id]}
                maxUses={usesFor(st.current.lvls[a.id])}
                active={toolUi?.id === a.id}
                tool={toolUi}
                shapeUi={st.current.hammerShape}
                rodDirUi={st.current.rodDir}
                onActivate={() => activateAbility(a.id)}
                onShape={(sh) => {
                  st.current.hammerShape = sh;
                  setShapeUi(sh);
                  sfx.click();
                }}
                onRodDir={(d) => {
                  st.current.rodDir = d;
                  setRodDirUi(d);
                  sfx.click();
                }}
                onRodMode={(m) => setTool({ id: "rod", mode: m })}
                onPaintColor={(c) => setTool({ id: "paint", color: c })}
                onCancel={() => setTool(null)}
              />
            ))}
            <div className="panel-frame cut-sm">
              <div className="panel-in cut-sm px-3 py-2 text-[10px] font-body text-dim leading-snug">
                Усилители не тратят ход, но уходят в перезарядку в ходах. Каждый твой свап заряжает их на 1.
              </div>
            </div>

            {pocketUi.length > 0 && (
              <div>
                <div className="font-disp text-[11px] tracking-widest text-mag px-1 mb-1.5">КАРМАН</div>
                <div className="panel-frame cut-sm">
                  <div className="panel-in cut-sm px-2.5 py-2.5">
                    <div className="flex gap-2 flex-wrap">
                      {pocketUi.map((p, i) => (
                        <button
                          key={i}
                          onClick={() => selectPocket(i)}
                          className={`relative w-12 h-12 cut-sm border-2 transition ${
                            st.current.pocketSel === i ? "border-volt scale-110" : "border-line hover:border-line2"
                          }`}
                          title="Поставить на поле (без кулдауна)"
                        >
                          <PocketGlyph piece={p} size={40} />
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 text-[10px] font-body text-dim leading-snug">
                      {st.current.pocketSel !== null
                        ? "Теперь кликни клетку на поле"
                        : "Фигуры из кармана ставятся без перезарядки"}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </aside>
        )}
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

      {/* мобильная полоса способностей */}
      {!run.tutorial && ownedAbilities.length > 0 && (
        <div className="lg:hidden px-3 pb-3 shrink-0 flex gap-2 overflow-x-auto">
          {ownedAbilities.map((a) => {
            const cd = cdsUi[a.id];
            const active = toolUi?.id === a.id;
            return (
              <button
                key={a.id}
                onClick={() => activateAbility(a.id)}
                className={`panel-frame cut-sm shrink-0 ${active ? "outline outline-2 outline-volt" : ""}`}
              >
                <span className="panel-in cut-sm px-3 py-2 flex items-center gap-2">
                  <span className={active ? "text-volt" : "text-cy"}>
                    <AbilityIcon id={a.id} className="w-5 h-5" />
                  </span>
                  <span className="font-disp text-[10px] text-snow">{a.name}</span>
                  <span className={`font-disp text-[10px] tabnum ${usesUi[a.id] <= 0 ? "text-red2" : "text-grn"}`}>
                    ×{usesUi[a.id]}
                  </span>
                  {cd > 0 && <span className="font-disp text-[11px] text-red2 tabnum">{cd}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* оверлей обучения */}
      {run.tutorial && glitchPhase < 0 && (
        <div className="absolute bottom-4 left-4 z-20 max-w-[360px] rise-in" key={tutStageUi}>
          <div className="panel-frame cut">
            <div className="panel-in cut px-4 py-3">
              <div className="flex items-center gap-2 mb-1.5">
                <span className="w-2 h-2 bg-grn low-pulse rounded-full" />
                <span className="font-disp text-[10px] tracking-[0.25em] text-grn">ИНСТРУКТОР «ГРОМ»</span>
                <span className="ml-auto font-body text-[10px] text-dim tabnum">{tutStageUi + 1}/6</span>
              </div>
              <p className="font-body text-xs text-snow leading-snug">
                {tutStageUi === 0 && "Здравия желаю, боец! Это тренировочный заход №0. Потяни фигуру в сторону — собери три в ряд. Следуй зелёной указке."}
                {tutStageUi === 1 && "Неплохо! Четыре в ряд куют МОЛНИЮ. Попав в комбо, она сносит целый ряд или колонку. Выкуй молнию по указке."}
                {tutStageUi === 2 && "Если линия пересекается сама с собой (буквой Т или Г) — куётся ДВОЙНАЯ МОЛНИЯ: бьёт и рядом, и колонкой. Сделай пересечение по указке."}
                {tutStageUi === 3 && "Пять в ряд — это ЗВЕЗДА, самая грозная фигура. Добудь её по указке."}
                {tutStageUi === 4 && "Свапни звезду с любой соседней фигурой — она сотрёт ВЕСЬ её цвет. Жми!"}
                {tutStageUi === 5 && "А теперь главное: свапни ДВЕ ЗВЕЗДЫ между собой — они сотрут ВСЁ поле. Показываю один раз!"}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* финал обучения: аномалия алгоритмов */}
      {glitchPhase >= 0 && (
        <div className="absolute inset-0 z-30 flex items-center justify-center overflow-hidden p-4">
          <div className="absolute inset-0 bg-[rgba(4,7,16,0.92)] glitch-bg" />
          <div className="relative text-center px-6 max-w-xl">
            {glitchPhase === 0 && (
              <p className="font-body text-sm text-grn glitch-text">ИНСТРУКТОР «ГРОМ»: Отлично, боец. Ты усвоил всё. Теперь главное прави—</p>
            )}
            {glitchPhase >= 1 && (
              <p className="font-disp text-2xl sm:text-4xl text-red2 glitch-text tracking-wider">⚠ ОБНАРУЖЕНО ВМЕШАТЕЛЬСТВО ⚠</p>
            )}
            {glitchPhase >= 2 && (
              <p className="mt-4 font-body text-xs text-dim glitch-text leading-relaxed">
                АЛГОРИТМЫ ГЕНЕРАТОРА МОДИФИЦИРОВАНЫ ИЗВНЕ · результаты этого захода нельзя считать чистыми · данные скомпрометированы · протокол тренировки прерван
              </p>
            )}
            {glitchPhase >= 3 && (
              <>
                <p className="mt-5 font-disp text-base text-snow tracking-widest leading-relaxed">
                  ЗАХОД №0 НЕ ЗАСЧИТАН.
                  <br />
                  <span className="text-dim text-xs font-body tracking-normal">
                    Выйди в меню через настройки — и сразу начни настоящий заход №1.
                  </span>
                </p>
                <button onClick={exitTutorial} className="btn-arcade cut px-6 py-3 mt-5 inline-block">
                  ПОНЯТНО, В МЕНЮ
                </button>
              </>
            )}
          </div>
        </div>
      )}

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
function VerticalGoalBar({
  score,
  target,
  level,
  done,
}: {
  score: number;
  target: number;
  level: number;
  done: boolean;
}) {
  const pct = clamp((score / target) * 100, 0, 100);
  return (
    <div className="hidden sm:flex flex-col items-center gap-1.5 self-stretch py-1" title="Прогресс к цели">
      <div className={`font-disp text-[10px] tracking-widest ${done ? "text-grn" : "text-cy"}`}>
        ЦЕЛЬ · УР.{level}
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
      <div className="font-body text-[9px] text-dim tabnum text-center leading-tight w-14">
        {score.toLocaleString("ru-RU")}
        <br />
        <span className="text-snow/70">/ {target.toLocaleString("ru-RU")}</span>
        {level > 1 && (
          <>
            <br />
            <span className="text-grn">взято ×{level - 1}</span>
          </>
        )}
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

/** Миниатюра фигуры для кармана */
function PocketGlyph({ piece, size = 40 }: { piece: PocketPiece; size?: number }) {
  const g = GEM_COLORS[piece.color] ?? GEM_COLORS[0];
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <defs>
        <linearGradient id={`pk-${piece.color}-${piece.kind}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={g.light} />
          <stop offset="0.42" stopColor={g.base} />
          <stop offset="1" stopColor={g.dark} />
        </linearGradient>
      </defs>
      {piece.kind === "star" ? (
        <polygon
          points="24,4 30.2,16.5 44,18.5 34,28.3 36.4,42 24,35.5 11.6,42 14,28.3 4,18.5 17.8,16.5"
          fill="#ffd64d"
          stroke="#fff6c9"
          strokeWidth="1.4"
        />
      ) : (
        <>
          <rect x="8" y="8" width="32" height="32" rx="9" fill={`url(#pk-${piece.color}-${piece.kind})`} stroke="rgba(255,255,255,0.4)" strokeWidth="1.4" />
          <g transform="translate(12,12)">
            {(piece.kind === "lineV" || piece.kind === "cross") && (
              <polygon points="13,2 3,14 12,14 11,22 21,10 12,10" fill="#fff7cf" stroke="#e0a800" strokeWidth="0.9" />
            )}
            {(piece.kind === "lineH" || piece.kind === "cross") && (
              <polygon points="13,2 3,14 12,14 11,22 21,10 12,10" transform="rotate(90 12 12)" fill="#fff7cf" stroke="#e0a800" strokeWidth="0.9" />
            )}
          </g>
        </>
      )}
    </svg>
  );
}

// ── панель способностей ─────────────────────────────────
export function AbilityIcon({ id, className = "w-5 h-5" }: { id: AbilityId; className?: string }) {
  if (id === "hammer")
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden>
        <path d="M3 21l6.5-6.5M8 8l4-4 8 8-4 4-8-8zm8.5 1.5l4 4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M12 4l8 8" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" opacity="0.5" />
      </svg>
    );
  if (id === "rod")
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden>
        <path d="M12 2v4M12 18v4M2 12h4M18 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        <polygon points="13,6 8,13 11.4,13 10.6,18 15.6,11 12.2,11" fill="currentColor" />
      </svg>
    );
  if (id === "paint")
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden>
        <path d="M12 3a9 9 0 1 0 0 18c1.3 0 2-.8 2-1.8 0-.7-.4-1.2-.4-1.9 0-.9.7-1.6 1.7-1.6H17a4 4 0 0 0 4-4c0-4.8-4-8.7-9-8.7z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="8" cy="10" r="1.4" fill="currentColor" />
        <circle cx="12" cy="7.5" r="1.4" fill="currentColor" />
        <circle cx="16" cy="10" r="1.4" fill="currentColor" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <rect x="3" y="3" width="12" height="12" rx="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <rect x="9" y="9" width="12" height="12" rx="3" fill="none" stroke="currentColor" strokeWidth="2" opacity="0.6" />
    </svg>
  );
}

interface TileProps {
  meta: { id: AbilityId; name: string; hint: string };
  lvl: number;
  cd: number;
  uses: number;
  maxUses: number;
  active: boolean;
  tool: ToolState;
  shapeUi: HammerShape;
  rodDirUi: "h" | "v";
  onActivate: () => void;
  onShape: (s: HammerShape) => void;
  onRodDir: (d: "h" | "v") => void;
  onRodMode: (m: RodMode) => void;
  onPaintColor: (c: number) => void;
  onCancel: () => void;
}

function AbilityTile(p: TileProps) {
  const onCooldown = p.cd > 0;
  const noUses = p.uses <= 0;
  const dimmed = onCooldown || noUses;
  return (
    <div className={`panel-frame cut-sm ${p.active ? "outline outline-2 outline-volt" : ""}`}>
      <div className="panel-in cut-sm px-2.5 py-2">
        <button
          onClick={p.onActivate}
          className={`w-full flex items-center gap-2.5 ${dimmed ? "opacity-45" : "hover:brightness-125"} transition`}
          title={p.meta.hint}
        >
          <span className={p.active ? "text-volt" : "text-cy"}>
            <AbilityIcon id={p.meta.id} className="w-6 h-6" />
          </span>
          <span className="flex-1 text-left">
            <span className="font-disp text-[11px] text-snow tracking-wide block leading-none">{p.meta.name}</span>
            <span className="flex items-center gap-1 mt-1">
              {[0, 1, 2].map((i) => (
                <span key={i} className={`w-2 h-2 cut-sm ${i < p.lvl ? "bg-volt" : "bg-line"}`} />
              ))}
              <span
                className={`ml-1 font-disp text-[10px] tabnum leading-none ${noUses ? "text-red2" : "text-grn"}`}
                title="Применений в этом заходе"
              >
                ×{p.uses}
              </span>
            </span>
          </span>
          {onCooldown ? (
            <span className="font-disp text-sm text-red2 tabnum leading-none">
              {p.cd}
              <span className="block text-[8px] text-dim">ходов</span>
            </span>
          ) : noUses ? (
            <span className="font-disp text-[9px] text-red2 leading-tight text-right">
              нет
              <span className="block">зарядов</span>
            </span>
          ) : null}
        </button>

        {p.active && !onCooldown && (
          <div className="mt-2 pt-2 border-t border-line space-y-1.5">
            {p.meta.id === "hammer" && p.lvl >= 3 && (
              <div className="flex gap-1">
                {(["single", "cross", "box"] as HammerShape[]).map((sh) => (
                  <button
                    key={sh}
                    onClick={() => p.onShape(sh)}
                    className={`flex-1 font-disp text-[11px] py-1 cut-sm ${p.shapeUi === sh ? "btn-arcade" : "btn-ghost"}`}
                  >
                    {sh === "single" ? "ТОЧКА" : sh === "cross" ? "КРЕСТ" : "3×3"}
                  </button>
                ))}
              </div>
            )}
            {p.meta.id === "rod" && (
              <>
                <div className="flex gap-1">
                  <button
                    onClick={() => p.onRodDir("h")}
                    className={`flex-1 font-disp text-[11px] py-1 cut-sm ${p.rodDirUi === "h" ? "btn-arcade" : "btn-ghost"}`}
                  >
                    ГОРИЗ.
                  </button>
                  <button
                    onClick={() => p.onRodDir("v")}
                    className={`flex-1 font-disp text-[11px] py-1 cut-sm ${p.rodDirUi === "v" ? "btn-arcade" : "btn-ghost"}`}
                  >
                    ВЕРТ.
                  </button>
                </div>
                {p.lvl >= 2 && (
                  <div className="flex gap-1">
                    <button
                      onClick={() => p.onRodMode("charge")}
                      className={`flex-1 font-disp text-[10px] py-1 cut-sm ${p.tool?.id === "rod" && p.tool.mode === "charge" ? "btn-cy" : "btn-ghost"}`}
                    >
                      КОВАТЬ
                    </button>
                    <button
                      onClick={() => p.onRodMode("fire")}
                      className={`flex-1 font-disp text-[10px] py-1 cut-sm ${p.tool?.id === "rod" && p.tool.mode === "fire" ? "btn-cy" : "btn-ghost"}`}
                    >
                      ЖАХНУТЬ
                    </button>
                  </div>
                )}
              </>
            )}
            {p.meta.id === "paint" && (
              <div className="flex gap-1.5 justify-center py-0.5">
                {GEM_COLORS.map((g, i) => (
                  <button
                    key={i}
                    aria-label={`цвет ${i}`}
                    onClick={() => p.onPaintColor(i)}
                    className={`w-6 h-6 cut-sm border-2 transition ${
                      p.tool?.id === "paint" && p.tool.color === i ? "border-snow scale-110" : "border-transparent"
                    }`}
                    style={{ background: g.base }}
                  />
                ))}
              </div>
            )}
            {p.meta.id === "teleport" && (
              <div className="font-body text-[10px] text-cy leading-tight">
                {p.tool?.id === "teleport" && p.tool.src ? "Теперь кликни вторую фигуру" : "Кликни первую фигуру"}
              </div>
            )}
            <button onClick={p.onCancel} className="w-full font-body text-[10px] text-dim hover:text-snow">
              отмена (Esc)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// вспомогательная заглушка, чтобы TS не ругался на неиспользуемые импорты
export { drawStarShape as _drawStarShape };
