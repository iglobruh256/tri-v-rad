// Мета-прогрессия: монеты, прокачка, задания, промокоды и журнал экзотики.

import { NCOLORS } from "./core";

// ── экономика ───────────────────────────────────────────
export const SCORE_INTERVAL = 500; // каждые N очков
export const INTERVAL_COINS = 6; // монет за интервал
export const BOLT_COINS = 8; // за создание молнии (4 в ряд)
export const CROSS_COINS = BOLT_COINS * 2; // двойная молния — вдвое
export const STAR_COINS = 12; // звезда — чуть больше молнии
export const WIN_BONUS = 50; // + за победу
export const WIN_BONUS_PER_MOVE = 4; // + за каждый сэкономленный ход
export const PROMO_CODE = "тест";
export const PROMO_MOVES = 50;
export const PROMO_COINS = 1000; // промокод даёт ещё и «много-много денег»

// ── типы ────────────────────────────────────────────────
export interface Quest {
  id: number;
  color: number;
  goal: number;
  progress: number;
  tier: number; // влияет на цель и награду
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
  upMoves: number; // «запас ходов» (+2 хода за уровень)
  upMagnet: number; // «магнит монет» (+10% монет за уровень)
  upQuests: number; // «доп. контракты» (+1 одновременное задание за уровень)
  quests: Quest[]; // активные задания (1..NCOLORS)
  questsDone: number; // сколько заданий выполнено всего — растит награды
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

let QUEST_ID = 1;

/** Новое задание; цвет берётся из свободных (не занятых другими активными) */
export function makeQuest(tier: number, usedColors: number[] = []): Quest {
  const free: number[] = [];
  for (let c = 0; c < NCOLORS; c++) if (!usedColors.includes(c)) free.push(c);
  const pool = free.length ? free : [Math.floor(Math.random() * NCOLORS)];
  const color = pool[Math.floor(Math.random() * pool.length)];
  return { id: QUEST_ID++ + Date.now() % 100000, color, goal: questGoal(tier), progress: 0, tier };
}

export const baseMovesFor = (upMoves: number): number => Math.min(14 + upMoves * 2, 40);
export const coinMult = (upMagnet: number): number => 1 + upMagnet * 0.1;
export const maxQuests = (upQuests: number): number => Math.min(1 + upQuests, NCOLORS);

export const movesUpgradeCost = (lvl: number): number => Math.round((150 * Math.pow(1.7, lvl)) / 10) * 10;
export const magnetUpgradeCost = (lvl: number): number => Math.round((250 * Math.pow(1.8, lvl)) / 10) * 10;
export const questUpgradeCost = (lvl: number): number => Math.round((200 * Math.pow(1.75, lvl)) / 10) * 10;

export const MAX_MOVES_LVL = 13; // 14 + 26 = 40 базовых ходов
export const MAX_MAGNET_LVL = 10;
export const MAX_QUESTS_LVL = NCOLORS - 1; // до 6 одновременных заданий

/** Цель по очкам для захода №run (доска 10×10 — очков больше) */
export const targetFor = (run: number): number => 2600 + (run - 1) * 1300;

export function defaultSave(): SaveData {
  return {
    v: 2,
    coins: 0,
    upMoves: 0,
    upMagnet: 0,
    upQuests: 0,
    quests: [makeQuest(0)],
    questsDone: 0,
    exotics: [],
    promoUsed: false,
    pendingPromoMoves: 0,
    runs: 0,
    wins: 0,
    best: 0,
  };
}

function sanitizeQuest(q: Partial<Quest> | undefined): Quest | null {
  if (!q || typeof q.goal !== "number" || typeof q.color !== "number") return null;
  return {
    id: typeof q.id === "number" ? q.id : QUEST_ID++ + Date.now() % 100000,
    color: Math.min(Math.max(0, q.color), NCOLORS - 1),
    goal: Math.max(1, q.goal),
    progress: Math.min(Math.max(0, q.progress || 0), Math.max(1, q.goal)),
    tier: Math.max(0, q.tier || 0),
  };
}

/** Доводит список заданий до нужного размера, не дублируя цвета */
export function ensureQuests(quests: Quest[], count: number, questsDone: number): Quest[] {
  const res = quests.map((q) => ({ ...q }));
  while (res.length < count) {
    res.push(makeQuest(questsDone, res.map((q) => q.color)));
  }
  return res.slice(0, count);
}

export function loadSave(): SaveData {
  const def = defaultSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<SaveData> & { quest?: Partial<Quest> };
    const upQuests = Math.min(Math.max(0, Number(p.upQuests) || 0), MAX_QUESTS_LVL);
    const questsDone = Math.max(0, Number(p.questsDone) || 0);

    let quests: Quest[] = [];
    if (Array.isArray(p.quests)) {
      const seen = new Set<number>();
      for (const q of p.quests as Partial<Quest>[]) {
        const sq = sanitizeQuest(q);
        if (sq && !seen.has(sq.color)) {
          seen.add(sq.color);
          quests.push(sq);
        }
      }
    } else if (p.quest) {
      // миграция со старого одиночного задания
      const sq = sanitizeQuest(p.quest as Partial<Quest>);
      if (sq) quests = [sq];
    }
    if (!quests.length) quests = [makeQuest(questsDone)];
    quests = ensureQuests(quests, maxQuests(upQuests), questsDone);

    return {
      v: 2,
      coins: Math.max(0, Number(p.coins) || 0),
      upMoves: Math.min(Math.max(0, Number(p.upMoves) || 0), MAX_MOVES_LVL),
      upMagnet: Math.min(Math.max(0, Number(p.upMagnet) || 0), MAX_MAGNET_LVL),
      upQuests,
      quests,
      questsDone,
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
