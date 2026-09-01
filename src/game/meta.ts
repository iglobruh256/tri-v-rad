// Мета-прогрессия: монеты, прокачка, способности, задания, промокоды,
// журнал экзотики и настройки (звук/музыка/эффекты).

import { NCOLORS, type Kind } from "./core";

// ── экономика ───────────────────────────────────────────
export const SCORE_INTERVAL = 500; // каждые N очков
export const INTERVAL_COINS = 6; // монет за интервал
export const BOLT_COINS = 8; // за создание молнии (4 в ряд)
export const CROSS_COINS = BOLT_COINS * 2; // двойная молния — вдвое
export const STAR_COINS = 12; // звезда — чуть больше молнии
export const WIN_BONUS = 50; // + за победу
export const WIN_BONUS_PER_MOVE = 4; // + за каждый сэкономленный ход
export const PROMO_CODE = "тест";
export const PROMO_MOVES = 120;
export const PROMO_COINS = 1_000_000; // промокод даёт миллион монет

// ── способности (усилители) ────────────────────────────
export type AbilityId = "hammer" | "rod" | "paint" | "teleport";
export const ABILITY_IDS: AbilityId[] = ["hammer", "rod", "paint", "teleport"];
export const ABILITY_MAX_LVL = 3;

/** Применений за заход = уровню способности (прокачал — больше, как с ходами) */
export const usesFor = (lvl: number): number => lvl;

/** Цена повышения уровня способности (lvl → lvl+1) — заметно подешевело */
export const abilityCost = (id: AbilityId, lvl: number): number => {
  const base = { hammer: 120, rod: 150, paint: 90, teleport: 130 }[id];
  return Math.round((base * Math.pow(1.5, lvl)) / 10) * 10;
};

/** Покупка дополнительных зарядов способности (+1 применение за заход) */
export const MAX_CHARGES = 5;
export const chargesUpgradeCost = (id: AbilityId, n: number): number => {
  const base = { hammer: 80, rod: 100, paint: 60, teleport: 90 }[id];
  return Math.round((base * Math.pow(1.35, n)) / 10) * 10;
};

/** КД в ходах; индекс = уровень способности − 1 */
export const HAMMER_CD = {
  single: [4, 4, 3],
  cross: [6, 6, 5],
  box: [8, 8, 8],
} as const;
export const ROD_CD = [6, 8, 10];
export const ROD_STAR_CD = 25; // жезл по звезде (L3) — очень долго
export const PAINT_CD = [5, 5, 4];
export const PAINT_BOLT_SURCHARGE = 3; // перекраска молнии дороже
export const PAINT_STAR_SURCHARGE = 8; // работа со звездой дороже
export const PAINT_STAR_WIPE_CD = 20; // L3: покраска звезды = полное стирание
export const TELEPORT_CD = [5, 6, 7];

// ── карман телепорта ────────────────────────────────────
// Хранилище фигур: снять с поля / поставить обратно БЕЗ кулдауна,
// даже пока телепорт перезаряжается. Каждый уровень = +1 слот.
export interface PocketPiece {
  color: number;
  kind: Kind;
}
export const MAX_POCKET_LVL = 3;
export const pocketSlots = (lvl: number): number => lvl;
export const pocketUpgradeCost = (lvl: number): number => Math.round((250 * Math.pow(1.6, lvl)) / 10) * 10;

/** Случайная спец-фигура для заполнения кармана: 80% молния, 20% звезда */
export function randomPocketPiece(): PocketPiece {
  const color = Math.floor(Math.random() * NCOLORS);
  if (Math.random() < 0.2) return { color, kind: "star" };
  return { color, kind: Math.random() < 0.5 ? "lineH" : "lineV" };
}

/** Дозаполняет карман до числа слотов, не трогая уже лежащие фигуры */
export function refillPocket(pocket: PocketPiece[], slots: number): PocketPiece[] {
  const res = [...pocket];
  while (res.length < slots) res.push(randomPocketPiece());
  return res.slice(0, slots);
}

// ── реклама (симуляция rewarded-видео) ──────────────────
export type AdId = "coins" | "moves" | "pocket";
export interface AdOption {
  id: AdId;
  title: string;
  desc: string;
  dur: number; // секунды «просмотра»
  cooldown: number; // мс между просмотрами
}
export const AD_OPTIONS: AdOption[] = [
  { id: "coins", title: "+300 МОНЕТ", desc: "Мешок монет сразу в копилку", dur: 12, cooldown: 120000 },
  { id: "moves", title: "+5 ХОДОВ", desc: "Дополнительные ходы на следующий заход", dur: 15, cooldown: 240000 },
  { id: "pocket", title: "ФИГУРА В КАРМАН", desc: "Случайная спец-фигура в карман (нужен карман)", dur: 10, cooldown: 180000 },
];
export const adCooldownUntil = (s: SaveData, id: AdId): number => s.adCooldowns[id] ?? 0;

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
  upHammer: number; // уровень способности «Молот» (0 = не куплена)
  upRod: number; // «Электрожезл»
  upPaint: number; // «Краски»
  upTeleport: number; // «Телепорт»
  upPocket: number; // «Карман телепорта»: уровень = число слотов
  pocket: PocketPiece[]; // сохранённые фигуры
  quests: Quest[]; // активные задания (1..NCOLORS)
  questsDone: number; // сколько заданий выполнено всего — растит награды
  exotics: ExoticEntry[];
  promoUsed: boolean;
  pendingPromoMoves: number; // ждёт следующего захода
  tutorialDone: boolean; // пройден ли нулевой (обучающий) заход
  reducedFx: boolean; // отключить мерцание и вспышки
  musicVol: number; // 0..1
  musicMode: MusicMode; // встроенный саундтрек: авто-переход / только спокойный / выкл
  abilityCharges: Record<AbilityId, number>; // купленные доп. заряды (+N применений за заход)
  adCooldowns: Partial<Record<AdId, number>>; // timestamp, до которого реклама на кулдауне
  runs: number;
  wins: number;
  best: number;
}

export type MusicMode = "auto" | "calm" | "off";

const SAVE_KEY = "molnienosno.save.v3";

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
  return { id: QUEST_ID++ + (Date.now() % 100000), color, goal: questGoal(tier), progress: 0, tier };
}

// лимита на ходы нет — качай сколько влезет (цена растёт экспоненциально)
export const baseMovesFor = (upMoves: number): number => 14 + upMoves * 2;
export const coinMult = (upMagnet: number): number => 1 + upMagnet * 0.1;
export const maxQuests = (upQuests: number): number => Math.min(1 + upQuests, NCOLORS);

// Ходы подешевели в разы, рост цены стал заметно плавнее
export const movesUpgradeCost = (lvl: number): number => Math.round((60 * Math.pow(1.22, lvl)) / 10) * 10;
export const magnetUpgradeCost = (lvl: number): number => Math.round((250 * Math.pow(1.8, lvl)) / 10) * 10;
export const questUpgradeCost = (lvl: number): number => Math.round((200 * Math.pow(1.75, lvl)) / 10) * 10;

export const MAX_MOVES_LVL = 100; // формальный предел, на практике упрётся в монеты
export const MAX_MAGNET_LVL = 10;
export const MAX_QUESTS_LVL = NCOLORS - 1; // до 6 одновременных заданий

/** Цель по очкам для захода №run (доска 10×10 — очков больше) */
export const targetFor = (run: number): number => 2600 + (run - 1) * 1300;

export function defaultSave(): SaveData {
  return {
    v: 3,
    coins: 0,
    upMoves: 0,
    upMagnet: 0,
    upQuests: 0,
    upHammer: 0,
    upRod: 0,
    upPaint: 0,
    upTeleport: 0,
    upPocket: 0,
    pocket: [],
    quests: [makeQuest(0)],
    questsDone: 0,
    exotics: [],
    promoUsed: false,
    pendingPromoMoves: 0,
    tutorialDone: false,
    reducedFx: false,
    musicVol: 0.8,
    musicMode: "auto",
    abilityCharges: { hammer: 0, rod: 0, paint: 0, teleport: 0 },
    adCooldowns: {},
    runs: 0,
    wins: 0,
    best: 0,
  };
}

function sanitizeQuest(q: Partial<Quest> | undefined): Quest | null {
  if (!q || typeof q.goal !== "number" || typeof q.color !== "number") return null;
  return {
    id: typeof q.id === "number" ? q.id : QUEST_ID++ + (Date.now() % 100000),
    color: Math.min(Math.max(0, q.color), NCOLORS - 1),
    goal: Math.max(1, q.goal),
    progress: Math.min(Math.max(0, q.progress || 0), Math.max(1, q.goal)),
    tier: Math.max(0, q.tier || 0),
  };
}

/** Ограничивает и чистит сохранённый карман */
function sanitizePocket(raw: unknown, slots: number): PocketPiece[] {
  if (!Array.isArray(raw)) return [];
  const out: PocketPiece[] = [];
  for (const it of raw as Partial<PocketPiece>[]) {
    if (it && typeof it.color === "number" && typeof it.kind === "string") {
      out.push({
        color: Math.min(Math.max(0, Math.floor(it.color)), NCOLORS - 1),
        kind: (["normal", "lineH", "lineV", "cross", "star"].includes(it.kind) ? it.kind : "normal") as Kind,
      });
    }
    if (out.length >= slots) break;
  }
  return out;
}

/** Доводит список заданий до нужного размера, не дублируя цвета */
export function ensureQuests(quests: Quest[], count: number, questsDone: number): Quest[] {
  const res = quests.map((q) => ({ ...q }));
  while (res.length < count) {
    res.push(makeQuest(questsDone, res.map((q) => q.color)));
  }
  return res.slice(0, count);
}

const clampLvl = (n: unknown, max: number): number => Math.min(Math.max(0, Number(n) || 0), max);

export function loadSave(): SaveData {
  const def = defaultSave();
  try {
    const raw = localStorage.getItem(SAVE_KEY) ?? localStorage.getItem("molnienosno.save.v2");
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<SaveData> & { quest?: Partial<Quest>; upClone?: number };
    const upQuests = clampLvl(p.upQuests, MAX_QUESTS_LVL);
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
      const sq = sanitizeQuest(p.quest as Partial<Quest>);
      if (sq) quests = [sq];
    }
    if (!quests.length) quests = [makeQuest(questsDone)];
    quests = ensureQuests(quests, maxQuests(upQuests), questsDone);

    return {
      v: 3,
      coins: Math.max(0, Number(p.coins) || 0),
      upMoves: clampLvl(p.upMoves, MAX_MOVES_LVL),
      upMagnet: clampLvl(p.upMagnet, MAX_MAGNET_LVL),
      upQuests,
      upHammer: clampLvl(p.upHammer, ABILITY_MAX_LVL),
      upRod: clampLvl(p.upRod, ABILITY_MAX_LVL),
      upPaint: clampLvl(p.upPaint, ABILITY_MAX_LVL),
      // миграция: старый «Двойник» (upClone) зачитывается как «Телепорт»
      upTeleport: clampLvl(p.upTeleport ?? p.upClone, ABILITY_MAX_LVL),
      upPocket: clampLvl(p.upPocket, MAX_POCKET_LVL),
      pocket: sanitizePocket(p.pocket, clampLvl(p.upPocket, MAX_POCKET_LVL)),
      quests,
      questsDone,
      exotics: Array.isArray(p.exotics) ? (p.exotics as ExoticEntry[]).slice(0, 50) : [],
      promoUsed: !!p.promoUsed,
      pendingPromoMoves: Math.max(0, Number(p.pendingPromoMoves) || 0),
      tutorialDone: !!p.tutorialDone,
      reducedFx: !!p.reducedFx,
      musicVol: Math.min(1, Math.max(0, typeof p.musicVol === "number" ? p.musicVol : 0.8)),
      // миграция со старого boolean-фла proceduralMusic
      musicMode:
        p.musicMode === "calm" || p.musicMode === "off"
          ? p.musicMode
          : (p as Partial<SaveData> & { proceduralMusic?: boolean }).proceduralMusic === false
            ? "off"
            : "auto",
      abilityCharges: {
        hammer: Math.min(Math.max(0, Number(p.abilityCharges?.hammer) || 0), MAX_CHARGES),
        rod: Math.min(Math.max(0, Number(p.abilityCharges?.rod) || 0), MAX_CHARGES),
        paint: Math.min(Math.max(0, Number(p.abilityCharges?.paint) || 0), MAX_CHARGES),
        teleport: Math.min(Math.max(0, Number(p.abilityCharges?.teleport) || 0), MAX_CHARGES),
      },
      adCooldowns: p.adCooldowns && typeof p.adCooldowns === "object" ? p.adCooldowns : {},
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
