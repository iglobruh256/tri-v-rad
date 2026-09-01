// ── Базовые типы и константы движка «МОЛНИЕНОСНО» ──────────────────────────

export const ROWS = 10;
export const COLS = 10;
export const NCOLORS = 6;

export type Kind = "normal" | "lineH" | "lineV" | "cross" | "star";
export type Dir = "h" | "v";

export interface Piece {
  id: number;
  color: number; // 0..NCOLORS-1, для звезды цвет тоже есть (исходный), но матчится только через свап
  kind: Kind;
}

export interface Cell {
  r: number;
  c: number;
}

export type Grid = (Piece | null)[][];

export interface Beam {
  r: number;
  c: number;
  dir: Dir;
}

export interface Pop {
  r: number;
  c: number;
  color: number;
  kind: Kind;
}

export interface SpawnAt {
  r: number;
  c: number;
  color: number;
  kind: Kind;
}

export interface Drop {
  id: number;
  color: number;
  kind: Kind;
  fromR: number; // может быть отрицательным — спавн сверху
  toR: number;
  c: number;
}

export interface StarBeam {
  from: Cell;
  to: Cell[];
}

/** События движка для экономики: монеты, экзотические ситуации */
export type EngineEvent =
  | { t: "bolts"; n: number } // сколько молний пальнуло (включая цепные)
  | { t: "starBeams"; n: number } // звёзды, активированные чужим лучом
  | { t: "runLen"; n: number } // длина самой длинной линии в каскаде
  | { t: "made"; kind: Kind } // создана спец-фигура
  | { t: "starStar"; n: number } // звезда+звезда: стёрто N фигур
  | { t: "wipe"; n: number }; // полное стирание поля

/**
 * Каждый шаг несёт снапшот сетки — состояние доски именно на момент этого шага.
 * Движок просчитывает весь каскад вперёд, поэтому рендер не может смотреть на
 * grid (он уже финальный) и обязан рисовать «живые» фигуры из снапшота шага.
 */
export type Step =
  | { t: "swap"; a: Cell; b: Cell; back: boolean; grid: Grid }
  | {
      t: "destroy";
      pops: Pop[];
      beams: Beam[];
      starBeams: StarBeam[];
      spawns: SpawnAt[];
      score: number;
      combo: number;
      shake: number;
      wipe: boolean;
      events: EngineEvent[];
      grid: Grid; // сетка ДО разрушения
    }
  | { t: "fall"; drops: Drop[]; grid: Grid } // сетка после разрушения, ДО гравитации
  | { t: "shuffle"; grid: Grid };

export const isBolt = (k: Kind): boolean => k === "lineH" || k === "lineV" || k === "cross";

export const keyOf = (r: number, c: number): number => r * COLS + c;
export const cellOf = (k: number): Cell => ({ r: Math.floor(k / COLS), c: k % COLS });

export const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const easeOutQuad = (t: number): number => 1 - (1 - t) * (1 - t);
export const easeInQuad = (t: number): number => t * t;
export const easeInOutQuad = (t: number): number =>
  t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
export const easeOutBack = (t: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

// Палитра фигур: base / light / dark — все валидные hex для canvas-градиентов
export interface GemColor {
  base: string;
  light: string;
  dark: string;
  glow: string;
}

export const GEM_COLORS: GemColor[] = [
  { base: "#ff4d5e", light: "#ff9aa5", dark: "#a81c31", glow: "rgba(255,77,94,0.55)" },
  { base: "#ffa226", light: "#ffd18a", dark: "#b25e05", glow: "rgba(255,162,38,0.55)" },
  { base: "#3ce06c", light: "#a0f0ba", dark: "#0f8a3d", glow: "rgba(60,224,108,0.55)" },
  { base: "#3fa9ff", light: "#a8d8ff", dark: "#1160b5", glow: "rgba(63,169,255,0.55)" },
  { base: "#b06bff", light: "#dcbaff", dark: "#6d2fc9", glow: "rgba(176,107,255,0.55)" },
  { base: "#ff5ed2", light: "#ffb3e9", dark: "#b41d8c", glow: "rgba(255,94,210,0.55)" },
];

export const VOLT = "#ffe600";
export const VOLT_CORE = "#fff7cf";
