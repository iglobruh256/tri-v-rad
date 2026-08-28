// Мета-прогрессия: монеты, прокачка, задания, промокоды и журнал экзотики.

import { NCOLORS } from "./core";

// ── экономика ───────────────────────────────────────────
export const SCORE_INTERVAL = 500; // каждые N очков
export const INTERVAL_COINS = 6; // монет за интервал
export const BOLT_COINS = 8; // за создание молнии (4 в ряд)
export const CROSS_COINS = BOLT_COINS * 2; // двойная молния — вдвое
export const STAR_COINS = 12; // звезда — чуть больше молнии
export const WIN_BONUS = 50; // + за каждый сэкономленный ход
export const WIN_BONUS_PER_MOVE = 4;
export const PROMO_CODE = "тест";
export const PROMO_MOVES = 50;

// ── типы ────────────────────────────────────────────────
export interface Quest {
  color: number;
  goal: number;
  progress: number;
  tier: number; // сколько заданий уже выполнено — награды растут
}

export interface ExoticEntry {
  id: number;
  name: string;
  detail: string;
  coins: number;
  run: number;
  at: number;
}

export interface SaveData {
  v: number;
  coins: number;
  upMoves: number; // уровень прокачки «запас ходов» (+2 хода за уровень)
  upMagnet: number; // уровень «магнит монет» (+10% монет за уровень)
  quest: Quest;
  exotics: ExoticEntry[];
  promoUsed: boolean;
  pendingPromoMoves: number; // ждёт следующего захода
  runs: number;
  wins: number;
  best: number;
}

const SAVE_KEY = "molnienosno.save.v2";

// ── формулы ─────────────────────────────────────────────
export const questGoal = (tier: number): number => Math.min(24 + tier * 6, 90);
export const questReward = (tier: number): number => 60 + tier * 20; // «много денег»

export function makeQuest(tier: number, prevColor?: number): Quest {
  let color = Math.floor(Math.random() * NCOLORS);
  if (prevColor !== undefined && prevColor === color) color = (color + 1 + Math.floor(Math.random() * (NCOLORS - 1))) % NCOLORS;
  return { color, goal: questGoal(tier), progress: 0, tier };
}

export const baseMovesFor = (upMoves: number): number => Math.min(14 + upMoves * 2, 40);
export const coinMult = (upMagnet: number): number => 1 + upMagnet * 0.1;
export const movesUpgradeCost = (lvl: number): number => Math.round((150 * Math.pow(1.7, lvl)) / 10) * 10;
export const magnetUpgradeCost = (lvl: number): number => Math.round((250 * Math.pow(1.8, lvl)) / 10) * 10;
export const MAX_MOVES_LVL = 13; // 14 + 26 = 40 базовых ходов
export const MAX_MAGNET_LVL = 10;

/** Цель по очкам для захода №run (доска 10×10 — очков больше) */
export const targetFor = (run: number): number => 2600 + (run - 1) * 1300;

export function defaultSave(): SaveData {
  return {
    v: 2,
    coins: 0,
    upMoves: 0,
    upMagnet: 0,
    quest: makeQuest(0),
    exotics: [],
    promoUsed: false,
    pendingPromoMoves: 0,
    runs: 0,
    wins: 0,
    best: 0,
  };
}

export function loadSave(): SaveData {
  const def = defaultSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<SaveData>;
    const quest =
      p.quest && typeof p.quest.goal === "number" && typeof p.quest.color === "number"
        ? {
            color: Math.min(Math.max(0, p.quest.color), NCOLORS - 1),
            goal: Math.max(1, p.quest.goal),
            progress: Math.max(0, p.quest.progress || 0),
            tier: Math.max(0, p.quest.tier || 0),
          }
        : def.quest;
    return {
      v: 2,
      coins: Math.max(0, Number(p.coins) || 0),
      upMoves: Math.min(Math.max(0, Number(p.upMoves) || 0), MAX_MOVES_LVL),
      upMagnet: Math.min(Math.max(0, Number(p.upMagnet) || 0), MAX_MAGNET_LVL),
      quest,
      exotics: Array.isArray(p.exotics) ? (p.exotics as ExoticEntry[]).slice(0, 50) : [],
      promoUsed: !!p.promoUsed,
      pendingPromoMoves: Math.max(0, Number(p.pendingPromoMoves) || 0),
      runs: Math.max(0, Number(p.runs) || 0),
      wins: Math.max(0, Number(p.wins) || 0),
      best: Math.max(0, Number(p.best) || 0),
    };
  } catch {
    return def;
  }
}

export function persistSave(s: SaveData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
  } catch {
    /* noop */
  }
}
