// Мета-прогрессия: уровень игрока растёт от опыта, а с уровнем растёт
// количество ходов на каждый следующий заход.

export interface SaveData {
  v: number;
  xp: number;
  level: number;
  runs: number; // сколько заходов сыграно
  wins: number; // сколько заходов завершено с целью
  best: number; // рекорд очков за заход
}

export interface RunResult {
  score: number;
  won: boolean;
  movesLeft: number;
}

const SAVE_KEY = "molnienosno.save.v1";

export const DEFAULT_SAVE: SaveData = { v: 1, xp: 0, level: 1, runs: 0, wins: 0, best: 0 };

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return { ...DEFAULT_SAVE };
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      v: 1,
      xp: Math.max(0, Number(parsed.xp) || 0),
      level: Math.max(1, Number(parsed.level) || 1),
      runs: Math.max(0, Number(parsed.runs) || 0),
      wins: Math.max(0, Number(parsed.wins) || 0),
      best: Math.max(0, Number(parsed.best) || 0),
    };
  } catch {
    return { ...DEFAULT_SAVE };
  }
}

export function persistSave(s: SaveData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(s));
  } catch {
    /* noop */
  }
}

/** Сколько опыта нужно для перехода с уровня level на level+1 */
export const xpNeed = (level: number): number => 100 + (level - 1) * 70;

/** Ходов на заход при данном уровне игрока — главная награда прокачки */
export const movesFor = (level: number): number => Math.min(12 + level * 2, 40);

/** Цель по очкам для захода №run */
export const targetFor = (run: number): number => 1500 + (run - 1) * 900;

export interface ApplyOutcome {
  next: SaveData;
  xpGain: number;
  levelsGained: number;
  newMoves: number;
}

export function applyRun(save: SaveData, res: RunResult): ApplyOutcome {
  let xp = save.xp + Math.round(res.score / 30) + (res.won ? res.movesLeft * 8 : 0);
  let level = save.level;
  let levelsGained = 0;
  while (xp >= xpNeed(level)) {
    xp -= xpNeed(level);
    level += 1;
    levelsGained += 1;
    if (level > 999) break;
  }
  const next: SaveData = {
    v: 1,
    xp,
    level,
    runs: save.runs + 1,
    wins: save.wins + (res.won ? 1 : 0),
    best: Math.max(save.best, res.score),
  };
  return { next, xpGain: Math.round(res.score / 30) + (res.won ? res.movesLeft * 8 : 0), levelsGained, newMoves: movesFor(level) };
}
