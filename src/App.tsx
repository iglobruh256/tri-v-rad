// Корень приложения: меню (копилка, кузница прокачки, заход), игра, настройки.
import { useEffect, useState } from "react";
import MatchGame, { AbilityIcon, type RunEnd, type RunInfo } from "./game/MatchGame";
import { music, playlist, sfx } from "./game/audio";
import {
  ABILITY_MAX_LVL,
  MAX_CHARGES,
  MAX_MAGNET_LVL,
  MAX_MOVES_LVL,
  MAX_POCKET_LVL,
  MAX_QUESTS_LVL,
  PROMO_CODE,
  PROMO_COINS,
  PROMO_MOVES,
  AD_OPTIONS,
  abilityCost,
  adCooldownUntil,
  baseMovesFor,
  chargesUpgradeCost,
  coinMult,
  defaultSave,
  ensureQuests,
  loadSave,
  magnetUpgradeCost,
  maxQuests,
  movesUpgradeCost,
  persistSave,
  pocketSlots,
  pocketUpgradeCost,
  questReward,
  refillPocket,
  questUpgradeCost,
  targetFor,
  type AbilityId,
  type AdId,
  type MusicMode,
  type SaveData,
} from "./game/meta";
import { GEM_COLORS } from "./game/core";
import { BoltIcon, CoinIcon, GearIcon, GemSVG, KeyCap } from "./components/ui";

type Screen = "menu" | "game";

export default function App() {
  const [save, setSave] = useState<SaveData>(() => loadSave());
  const [screen, setScreen] = useState<Screen>("menu");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [run, setRun] = useState<RunInfo | null>(null);
  const [runKey, setRunKey] = useState(0);
  const [muted, setMuted] = useState(sfx.isMuted());
  // тик для перерисовки при изменении плейлиста
  const [, setPlTick] = useState(0);

  // при старте: подгружаем сохранённый плейлист и настройки музыки
  useEffect(() => {
    void playlist.init();
    const un = playlist.onChange(() => setPlTick((t) => t + 1));
    music.setVolume(save.musicVol);
    music.setMode(save.musicMode);
    return un;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (next: SaveData): void => {
    setSave(next);
    persistSave(next);
  };

  const startRun = (): void => {
    sfx.unlock();
    sfx.click();
    if (!save.tutorialDone) {
      // нулевой заход: обучение со скомпрометированным финалом
      setRun({ num: 0, moves: 99, target: targetFor(1), bonusMoves: 0, tutorial: true });
      setRunKey((k) => k + 1);
      setScreen("game");
      return;
    }
    const bonus = save.pendingPromoMoves;
    const num = save.runs + 1;
    const moves = baseMovesFor(save.upMoves) + bonus;
    // дозаполняем карман до купленного числа слотов
    const pocket = refillPocket(save.pocket, pocketSlots(save.upPocket));
    update({ ...save, pendingPromoMoves: 0, pocket });
    setRun({ num, moves, target: targetFor(num), bonusMoves: bonus, pocket });
    setRunKey((k) => k + 1);
    setScreen("game");
  };

  const onFinish = (r: RunEnd): void => {
    if (r.tutorial) {
      // обучение: не считаем полноценным заходом, просто отмечаем прохождение
      update({
        ...save,
        coins: save.coins + r.coins,
        tutorialDone: true,
        quests: ensureQuests(r.quests, maxQuests(save.upQuests), r.questsDone),
        questsDone: r.questsDone,
        exotics: [...[...r.exotics].reverse(), ...save.exotics].slice(0, 50),
      });
      setRun(null);
      setScreen("menu");
      return;
    }
    update({
      ...save,
      coins: save.coins + r.coins,
      runs: save.runs + 1,
      wins: save.wins + (r.won ? 1 : 0),
      best: Math.max(save.best, r.score),
      quests: ensureQuests(r.quests, maxQuests(save.upQuests), r.questsDone),
      questsDone: r.questsDone,
      exotics: [...[...r.exotics].reverse(), ...save.exotics].slice(0, 50),
      pocket: r.pocket ?? save.pocket,
    });
    setRun(null);
    setScreen("menu");
  };

  const abilityLvlOf = (s: SaveData, id: AbilityId): number =>
    id === "hammer" ? s.upHammer : id === "rod" ? s.upRod : id === "paint" ? s.upPaint : s.upTeleport;

  const toggleMute = (): void => {
    const m = !muted;
    setMuted(m);
    sfx.setMuted(m);
    if (!m) sfx.click();
  };

  return (
    <div className="min-h-dvh relative">
      <div className="storm-rays" aria-hidden />
      <div className="storm-flash" aria-hidden />
      <div className="vignette" aria-hidden />

      {screen === "menu" && !run && (
        <Menu
          save={save}
          muted={muted}
          onPlay={startRun}
          onToggleMute={toggleMute}
          onSettings={() => setSettingsOpen(true)}
          onBuy={(kind) => {
            sfx.unlock();
            if (kind === "moves") {
              const cost = movesUpgradeCost(save.upMoves);
              if (save.coins >= cost && save.upMoves < MAX_MOVES_LVL) {
                sfx.levelup();
                update({ ...save, coins: save.coins - cost, upMoves: save.upMoves + 1 });
              } else sfx.bad();
            } else if (kind === "magnet") {
              const cost = magnetUpgradeCost(save.upMagnet);
              if (save.coins >= cost && save.upMagnet < MAX_MAGNET_LVL) {
                sfx.levelup();
                update({ ...save, coins: save.coins - cost, upMagnet: save.upMagnet + 1 });
              } else sfx.bad();
            } else {
              // доп. контракт: +1 одновременное задание (до числа цветов)
              const cost = questUpgradeCost(save.upQuests);
              if (save.coins >= cost && save.upQuests < MAX_QUESTS_LVL) {
                sfx.levelup();
                const upQuests = save.upQuests + 1;
                update({
                  ...save,
                  coins: save.coins - cost,
                  upQuests,
                  quests: ensureQuests(save.quests, maxQuests(upQuests), save.questsDone),
                });
              } else sfx.bad();
            }
          }}
          onBuyAbility={(id) => {
            sfx.unlock();
            const lvl = abilityLvlOf(save, id);
            const cost = abilityCost(id, lvl);
            if (lvl < ABILITY_MAX_LVL && save.coins >= cost) {
              sfx.levelup();
              const key = ({ hammer: "upHammer", rod: "upRod", paint: "upPaint", teleport: "upTeleport" } as const)[id];
              update({ ...save, coins: save.coins - cost, [key]: lvl + 1 });
            } else sfx.bad();
          }}
        />
      )}

      {screen === "game" && run && (
        <MatchGame
          key={runKey}
          run={run}
          quests={save.quests}
          questsDone={save.questsDone}
          coinMultiplier={coinMult(save.upMagnet)}
          abilityLevels={{
            hammer: save.upHammer,
            rod: save.upRod,
            paint: save.upPaint,
            teleport: save.upTeleport,
          }}
          abilityCharges={save.abilityCharges}
          reducedFx={save.reducedFx}
          muted={muted}
          onToggleMute={toggleMute}
          onOpenSettings={() => setSettingsOpen(true)}
          onFinish={onFinish}
          onExit={() => {
            setRun(null);
            setScreen("menu");
          }}
        />
      )}

      {settingsOpen && (
        <SettingsOverlay
          save={save}
          muted={muted}
          onToggleMute={toggleMute}
          onMusicMode={(m) => {
            update({ ...save, musicMode: m });
            music.setMode(m);
            if (m !== "off") sfx.unlock();
            sfx.click();
          }}
          onMusicVolume={(v) => {
            update({ ...save, musicVol: v });
            music.setVolume(v);
          }}
          onAdWatched={(id) => {
            const now = Date.now();
            const next = { ...save, adCooldowns: { ...save.adCooldowns, [id]: now + (AD_OPTIONS.find((a) => a.id === id)?.cooldown ?? 60000) } };
            if (id === "coins") next.coins = save.coins + 300;
            if (id === "moves") next.pendingPromoMoves = save.pendingPromoMoves + 5;
            if (id === "pocket") {
              const slots = pocketSlots(save.upPocket);
              if (save.pocket.length < slots) {
                const star = Math.random() < 0.2;
                const piece = star
                  ? { color: Math.floor(Math.random() * 6), kind: "star" as const }
                  : { color: Math.floor(Math.random() * 6), kind: (Math.random() < 0.5 ? "lineH" : "lineV") as "lineH" | "lineV" };
                next.pocket = [...save.pocket, piece];
              } else {
                next.coins = save.coins + 150; // карман полон — компенсация монетами
              }
            }
            update(next);
            sfx.quest();
          }}
          onPromo={(code) => {
            const norm = code.trim().toLowerCase().replace(/["«»']/g, "");
            if (save.promoUsed) return { ok: false, msg: "Промокод уже был активирован" };
            if (norm === PROMO_CODE) {
              sfx.quest();
              update({
                ...save,
                promoUsed: true,
                pendingPromoMoves: PROMO_MOVES,
                coins: save.coins + PROMO_COINS,
              });
              return {
                ok: true,
                msg: `Промо принят! +${PROMO_MOVES} ходов и +${PROMO_COINS.toLocaleString("ru-RU")} монет`,
              };
            }
            sfx.bad();
            return { ok: false, msg: "Неверный промокод" };
          }}
          onReset={() => {
            sfx.bad();
            update(defaultSave());
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}

const ABILITY_SHOP: { id: AbilityId; name: string; text: string; lvl: (s: SaveData) => number }[] = [
  {
    id: "hammer",
    name: "МОЛОТ",
    text: "Ломает фигуры. Ур.1 — одна клетка, ур.2 — крестом, ур.3 — выбор: точка / крест / 3×3.",
    lvl: (s) => s.upHammer,
  },
  {
    id: "rod",
    name: "ЖЕЗЛ",
    text: "Кует молнии. Ур.2 — двойная зарядка и режим «жахнуть», ур.3 — будит звезду и стирает всё поле.",
    lvl: (s) => s.upRod,
  },
  {
    id: "paint",
    name: "КРАСКИ",
    text: "Перекрашивает фигуру в выбранный цвет. Ур.2 — двойной мазок, ур.3 — звезда стирает всё поле.",
    lvl: (s) => s.upPaint,
  },
  {
    id: "teleport",
    name: "ТЕЛЕПОРТ",
    text: "Меняет местами любые две фигуры на поле — собери комбо из ничего. Чем выше уровень, тем короче перезарядка.",
    lvl: (s) => s.upTeleport,
  },
];

// ── меню ────────────────────────────────────────────────
function Menu({
  save,
  muted,
  onPlay,
  onToggleMute,
  onSettings,
  onBuy,
  onBuyAbility,
}: {
  save: SaveData;
  muted: boolean;
  onPlay: () => void;
  onToggleMute: () => void;
  onSettings: () => void;
  onBuy: (kind: "moves" | "magnet" | "quests") => void;
  onBuyAbility: (id: AbilityId) => void;
}) {
  const baseMoves = baseMovesFor(save.upMoves);
  const nextRun = save.runs + 1;
  const target = targetFor(nextRun);
  const movesCost = movesUpgradeCost(save.upMoves);
  const magnetCost = magnetUpgradeCost(save.upMagnet);
  const questCost = questUpgradeCost(save.upQuests);

  return (
    <div className="relative z-10 min-h-dvh max-w-6xl mx-auto px-4 py-6 flex flex-col">
      {/* шапка */}
      <header className="flex items-start justify-between gap-4 mb-6">
        <div>
          <div className="font-disp text-[11px] tracking-[0.35em] text-cy mb-1">ГРОЗОВАЯ ГОЛОВОЛОМКА</div>
          <h1 className="chroma font-disp text-4xl sm:text-6xl leading-none text-snow">
            МОЛНИЕ<span className="text-volt">НОСНО</span>
          </h1>
          <p className="font-body text-dim text-sm mt-2 max-w-md">
            Собирай ряды на поле 10×10, куй молнии и звёзды, зарабатывай монеты и прокачивай запас ходов.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="panel-frame cut-sm">
            <div className="panel-in cut-sm px-3 py-2 flex items-center gap-2">
              <CoinIcon className="w-5 h-5" />
              <span className="font-disp text-lg text-amb tabnum">{save.coins.toLocaleString("ru-RU")}</span>
            </div>
          </div>
          <button aria-label="Звук" onClick={onToggleMute} className="btn-ghost cut-sm p-2.5">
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
          <button aria-label="Настройки" onClick={onSettings} className="btn-ghost cut-sm p-2.5 text-dim hover:text-snow">
            <GearIcon className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* основной grid */}
      <div className="grid lg:grid-cols-[minmax(300px,5fr)_7fr] gap-4 flex-1">
        {/* левая колонка: заход */}
        <div className="flex flex-col gap-4">
          <div className="panel-frame cut">
            <div className="panel-in cut px-5 py-5">
              <div className="flex items-baseline justify-between mb-3">
                <div className={`font-disp text-xs tracking-[0.25em] ${save.tutorialDone ? "text-cy" : "text-grn"}`}>
                  {save.tutorialDone ? "СЛЕДУЮЩИЙ ЗАХОД" : "ОБУЧАЮЩИЙ ЗАХОД"}
                </div>
                <div className="font-disp text-dim text-sm tabnum">{save.tutorialDone ? `№${nextRun}` : "№0"}</div>
              </div>
              {!save.tutorialDone && (
                <p className="font-body text-[11px] text-grn/90 mb-3 leading-snug">
                  Инструктор «Гром» покажет основы. Займёт пару минут — а дальше всё по-настоящему.
                </p>
              )}
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div>
                  <div className="font-body text-[10px] text-dim tracking-wider mb-0.5">ХОДОВ</div>
                  <div className="font-disp text-4xl text-snow tabnum flex items-center gap-2">
                    <BoltIcon className="w-6 h-6 text-volt" />
                    {baseMoves}
                    {save.pendingPromoMoves > 0 && (
                      <span className="font-disp text-base text-grn tabnum">+{save.pendingPromoMoves}</span>
                    )}
                  </div>
                </div>
                <div>
                  <div className="font-body text-[10px] text-dim tracking-wider mb-0.5">ЦЕЛЬ ПО ОЧКАМ</div>
                  <div className="font-disp text-4xl text-snow tabnum">{target.toLocaleString("ru-RU")}</div>
                </div>
              </div>

              {/* задания */}
              <div className="mb-4 p-3 bg-panel border border-line cut-sm">
                <div className="flex items-center justify-between mb-2">
                  <div className="font-disp text-[10px] tracking-[0.25em] text-grn">ЗАДАНИЯ ({save.quests.length})</div>
                  <div className="font-body text-[10px] text-dim tabnum">
                    выполнено всего: <b className="text-grn">{save.questsDone}</b>
                  </div>
                </div>
                <div className="space-y-2">
                  {save.quests.map((q) => (
                    <div key={q.id} className="flex items-center gap-3">
                      <GemSVG color={q.color} size={34} />
                      <div className="flex-1 min-w-0">
                        <div className="font-body text-[11px] text-snow">
                          Разбей <b className="tabnum">{q.goal}</b> фигур этого цвета
                        </div>
                        <div className="mt-0.5 h-1.5 cut-sm bg-panel2 border border-line overflow-hidden">
                          <div
                            className="h-full"
                            style={{
                              width: `${Math.min(100, (q.progress / q.goal) * 100)}%`,
                              background: GEM_COLORS[q.color]?.base ?? "#3fa9ff",
                            }}
                          />
                        </div>
                        <div className="flex justify-between mt-0.5 text-[10px] text-dim font-body">
                          <span className="tabnum">
                            {q.progress}/{q.goal}
                          </span>
                          <span className="text-amb tabnum">
                            +{Math.round(questReward(q.tier) * coinMult(save.upMagnet))}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[10px] text-dim font-body">
                  Выполняются одновременно. После выполнения задание сменяется новым, награды растут.
                </p>
              </div>

              <button onClick={onPlay} className="btn-arcade cut w-full py-4 text-lg sm:text-xl flex items-center justify-center gap-2">
                <BoltIcon className="w-5 h-5" />
                {save.tutorialDone ? "ИГРАТЬ" : "НАЧАТЬ ОБУЧЕНИЕ"}
              </button>
              {save.pendingPromoMoves > 0 && (
                <p className="mt-2 text-center font-disp text-[11px] text-grn tracking-wide">
                  ПРОМО АКТИВЕН: +{save.pendingPromoMoves} ХОДОВ К ЗАХОДУ
                </p>
              )}
            </div>
          </div>

          {/* статистика */}
          <div className="panel-frame cut">
            <div className="panel-in cut px-5 py-4 grid grid-cols-4 gap-2 text-center">
              <MenuStat label="ЗАХОДЫ" value={String(save.runs)} />
              <MenuStat label="ПОБЕДЫ" value={String(save.wins)} />
              <MenuStat label="РЕКОРД" value={save.best.toLocaleString("ru-RU")} />
              <MenuStat label="ЭКЗОТИКА" value={String(save.exotics.length)} />
            </div>
          </div>
        </div>

        {/* правая колонка: кузница + арсенал */}
        <div className="flex flex-col gap-4">
          <div className="panel-frame cut">
            <div className="panel-in cut px-5 py-5">
              <div className="flex items-baseline justify-between mb-3">
                <div className="font-disp text-xs tracking-[0.25em] text-amb">КУЗНИЦА ПРОКАЧКИ</div>
                <div className="font-body text-[11px] text-dim">монеты → сила</div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                {/* запас ходов */}
                <div className="p-3.5 bg-panel border border-line cut-sm flex flex-col">
                  <div className="flex items-center gap-2 mb-1.5">
                    <BoltIcon className="w-5 h-5 text-volt" />
                    <div className="font-disp text-sm text-snow">ЗАПАС ХОДОВ</div>
                  </div>
                  <p className="font-body text-[11px] text-dim leading-snug mb-2">
                    +2 хода к каждому заходу. Сейчас: <b className="text-snow tabnum">{baseMoves}</b>
                    {save.upMoves >= MAX_MOVES_LVL && <span className="text-grn"> (максимум)</span>}
                  </p>
                  <LevelPips lvl={save.upMoves} max={MAX_MOVES_LVL} color="#ffe600" />
                  <button
                    onClick={() => onBuy("moves")}
                    disabled={save.coins < movesCost || save.upMoves >= MAX_MOVES_LVL}
                    className={`mt-3 cut-sm px-3 py-2.5 font-disp text-sm flex items-center justify-center gap-2 ${
                      save.coins >= movesCost && save.upMoves < MAX_MOVES_LVL
                        ? "btn-arcade"
                        : "bg-panel2 border border-line text-dim cursor-not-allowed"
                    }`}
                  >
                    <CoinIcon className="w-4 h-4" />
                    {save.upMoves >= MAX_MOVES_LVL ? "МАКС" : movesCost.toLocaleString("ru-RU")}
                  </button>
                </div>

                {/* магнит монет */}
                <div className="p-3.5 bg-panel border border-line cut-sm flex flex-col">
                  <div className="flex items-center gap-2 mb-1.5">
                    <CoinIcon className="w-5 h-5" />
                    <div className="font-disp text-sm text-snow">МАГНИТ МОНЕТ</div>
                  </div>
                  <p className="font-body text-[11px] text-dim leading-snug mb-2">
                    +10% ко всем монетам. Сейчас: <b className="text-amb tabnum">×{coinMult(save.upMagnet).toFixed(1)}</b>
                    {save.upMagnet >= MAX_MAGNET_LVL && <span className="text-grn"> (максимум)</span>}
                  </p>
                  <LevelPips lvl={save.upMagnet} max={MAX_MAGNET_LVL} color="#ffb424" />
                  <button
                    onClick={() => onBuy("magnet")}
                    disabled={save.coins < magnetCost || save.upMagnet >= MAX_MAGNET_LVL}
                    className={`mt-3 cut-sm px-3 py-2.5 font-disp text-sm flex items-center justify-center gap-2 ${
                      save.coins >= magnetCost && save.upMagnet < MAX_MAGNET_LVL
                        ? "btn-cy"
                        : "bg-panel2 border border-line text-dim cursor-not-allowed"
                    }`}
                  >
                    <CoinIcon className="w-4 h-4" />
                    {save.upMagnet >= MAX_MAGNET_LVL ? "МАКС" : magnetCost.toLocaleString("ru-RU")}
                  </button>
                </div>

                {/* доп. контракт */}
                <div className="p-3.5 bg-panel border border-line cut-sm flex flex-col sm:col-span-2">
                  <div className="flex items-center gap-2 mb-1.5">
                    <svg viewBox="0 0 24 24" className="w-5 h-5 fill-grn">
                      <path d="M19 3h-4.18A3 3 0 0 0 12 1a3 3 0 0 0-2.82 2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-7 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2zm5 14H7v-2h10v2zm0-4H7v-2h10v2zm0-4H7V7h10v2z" />
                    </svg>
                    <div className="font-disp text-sm text-snow">ДОП. КОНТРАКТ</div>
                  </div>
                  <p className="font-body text-[11px] text-dim leading-snug mb-2">
                    +1 одновременное задание (до {maxQuests(MAX_QUESTS_LVL)} — по числу цветов). Сейчас:{" "}
                    <b className="text-grn tabnum">{maxQuests(save.upQuests)}</b>
                    {save.upQuests >= MAX_QUESTS_LVL && <span className="text-grn"> (максимум)</span>}
                  </p>
                  <LevelPips lvl={save.upQuests} max={MAX_QUESTS_LVL} color="#3ce06c" />
                  <button
                    onClick={() => onBuy("quests")}
                    disabled={save.coins < questCost || save.upQuests >= MAX_QUESTS_LVL}
                    className={`mt-3 cut-sm px-3 py-2.5 font-disp text-sm flex items-center justify-center gap-2 ${
                      save.coins >= questCost && save.upQuests < MAX_QUESTS_LVL
                        ? "btn-arcade"
                        : "bg-panel2 border border-line text-dim cursor-not-allowed"
                    }`}
                  >
                    <CoinIcon className="w-4 h-4" />
                    {save.upQuests >= MAX_QUESTS_LVL ? "МАКС" : questCost.toLocaleString("ru-RU")}
                  </button>
                </div>
              </div>

              <p className="mt-3 text-[10px] text-dim font-body">
                Монеты капают за каждые 500 очков, за ковку молний (двойная — ×2) и звёзд, за задания и экзотические ситуации.
              </p>
            </div>
          </div>

          {/* усилители */}
          <div className="panel-frame cut">
            <div className="panel-in cut px-5 py-5">
              <div className="flex items-baseline justify-between mb-3">
                <div className="font-disp text-xs tracking-[0.25em] text-mag">АРСЕНАЛ УСИЛИТЕЛЕЙ</div>
                <div className="font-body text-[11px] text-dim">покупаются монетами, КД в ходах</div>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                {ABILITY_SHOP.map((a) => {
                  const lvl = a.lvl(save);
                  const cost = abilityCost(a.id, lvl);
                  const maxed = lvl >= ABILITY_MAX_LVL;
                  const afford = save.coins >= cost;
                  return (
                    <div key={a.id} className="p-3.5 bg-panel border border-line cut-sm flex flex-col">
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className="text-volt">
                          <AbilityIcon id={a.id} className="w-6 h-6" />
                        </span>
                        <div className="font-disp text-sm text-snow">{a.name}</div>
                      </div>
                      <p className="font-body text-[11px] text-dim leading-snug mb-2 min-h-[42px]">{a.text}</p>
                      <LevelPips lvl={lvl} max={ABILITY_MAX_LVL} color="#ff5ed2" />
                      <button
                        onClick={() => onBuyAbility(a.id)}
                        disabled={maxed || !afford}
                        className={`mt-3 cut-sm px-3 py-2.5 font-disp text-sm flex items-center justify-center gap-2 ${
                          !maxed && afford ? "btn-arcade" : "bg-panel2 border border-line text-dim cursor-not-allowed"
                        }`}
                      >
                        <CoinIcon className="w-4 h-4" />
                        {maxed ? "МАКС" : lvl === 0 ? `КУПИТЬ · ${cost.toLocaleString("ru-RU")}` : cost.toLocaleString("ru-RU")}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* арсенал */}
          <div className="panel-frame cut">
            <div className="panel-in cut px-5 py-4">
              <div className="font-disp text-xs tracking-[0.25em] text-cy mb-3">АРСЕНАЛ</div>
              <div className="grid sm:grid-cols-2 gap-x-5 gap-y-2.5">
                <MenuArsenal kind="lineH" title="МОЛНИЯ" text="4 в ряд — сносит весь ряд или колонку, когда попадает в комбо" />
                <MenuArsenal kind="cross" title="ДВОЙНАЯ МОЛНИЯ" text="T/L-пересечение — бьёт сразу и рядом, и колонкой" />
                <MenuArsenal kind="star" title="ЗВЕЗДА" text="5 в ряд — свап с фигурой стирает весь её цвет" />
                <MenuArsenal kind="star" two title="ЗВЕЗДА + ЗВЕЗДА" text="стирает всё поле, молнии палят для вау-эффекта" />
              </div>
            </div>
          </div>

          {/* управление */}
          <div className="panel-frame cut">
            <div className="panel-in cut px-5 py-4">
              <div className="font-disp text-xs tracking-[0.25em] text-mag mb-2.5">УПРАВЛЕНИЕ</div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-body text-[11px] text-dim">
                <span>
                  <b className="text-snow">Тяни</b> фигуру в сторону — свап
                </span>
                <span className="flex items-center gap-1.5">
                  <KeyCap>←</KeyCap>
                  <KeyCap>↑</KeyCap>
                  <KeyCap>↓</KeyCap>
                  <KeyCap>→</KeyCap> выбор
                </span>
                <span className="flex items-center gap-1.5">
                  <KeyCap>ПРОБЕЛ</KeyCap> свап
                </span>
                <span className="flex items-center gap-1.5">
                  <KeyCap>ESC</KeyCap> пауза
                </span>
                <span className="flex items-center gap-1.5">
                  <KeyCap>M</KeyCap> звук
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <footer className="mt-5 text-center font-body text-[10px] text-dim/70">
        Прогресс, монеты и журнал экзотики сохраняются в этом браузере · v2 — экономика монет
      </footer>
    </div>
  );
}

function MenuStat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="font-disp text-xl text-snow tabnum leading-tight">{value}</div>
      <div className="font-body text-[9px] tracking-widest text-dim">{label}</div>
    </div>
  );
}

function LevelPips({ lvl, max, color }: { lvl: number; max: number; color: string }) {
  return (
    <div className="flex gap-1">
      {Array.from({ length: max }, (_, i) => (
        <span
          key={i}
          className="h-1.5 flex-1"
          style={{ background: i < lvl ? color : "#22305f", clipPath: "polygon(2px 0, 100% 0, calc(100% - 2px) 100%, 0 100%)" }}
        />
      ))}
    </div>
  );
}

function MenuArsenal({ kind, title, text, two = false }: { kind: "lineH" | "cross" | "star"; title: string; text: string; two?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <div className="relative shrink-0">
        <GemSVG color={3} kind={kind} size={44} />
        {two && (
          <div className="absolute -right-2 -top-1">
            <GemSVG color={5} kind="star" size={26} />
          </div>
        )}
      </div>
      <div>
        <div className="font-disp text-[11px] text-volt tracking-wide">{title}</div>
        <div className="font-body text-[11px] text-dim leading-snug">{text}</div>
      </div>
    </div>
  );
}

// ── настройки ───────────────────────────────────────────
function SettingsOverlay({
  save,
  muted,
  onToggleMute,
  onMusicMode,
  onMusicVolume,
  onAdWatched,
  onPromo,
  onReset,
  onClose,
}: {
  save: SaveData;
  muted: boolean;
  onToggleMute: () => void;
  onMusicMode: (m: MusicMode) => void;
  onMusicVolume: (v: number) => void;
  onAdWatched: (id: AdId) => void;
  onPromo: (code: string) => { ok: boolean; msg: string };
  onReset: () => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [armed, setArmed] = useState(false);
  const [adPlaying, setAdPlaying] = useState<AdId | null>(null);
  const [adLeft, setAdLeft] = useState(0);
  const [urlInput, setUrlInput] = useState("");
  const [, force] = useState(0);

  // тик обратного отсчёта рекламы
  useEffect(() => {
    if (adPlaying === null) return;
    const iv = setInterval(() => setAdLeft((v) => v - 0.1), 100);
    return () => clearInterval(iv);
  }, [adPlaying]);

  useEffect(() => {
    if (adPlaying !== null && adLeft <= 0) {
      onAdWatched(adPlaying);
      setAdPlaying(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adLeft, adPlaying]);

  const startAd = (id: AdId): void => {
    const opt = AD_OPTIONS.find((a) => a.id === id);
    if (!opt) return;
    setAdPlaying(id);
    setAdLeft(opt.dur);
    sfx.click();
  };

  return (
    <div className="fixed inset-0 z-30 bg-[rgba(5,8,20,0.86)] flex items-center justify-center p-4">
      <div className="panel-frame cut w-[min(96vw,560px)] max-h-[92dvh] overflow-auto rise-in">
        <div className="panel-in cut px-6 py-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="font-disp text-2xl text-snow tracking-wide">НАСТРОЙКИ</h2>
            <button onClick={onClose} className="btn-ghost cut-sm px-3 py-1.5 text-xs">
              ЗАКРЫТЬ
            </button>
          </div>

          {/* звук */}
          <section className="mb-5 p-3.5 bg-panel border border-line cut-sm flex items-center justify-between">
            <div>
              <div className="font-disp text-sm text-snow">ЗВУК</div>
              <div className="font-body text-[11px] text-dim">Синтезаторные эффекты на каждое действие</div>
            </div>
            <button
              onClick={onToggleMute}
              className={`cut-sm px-4 py-2 font-disp text-sm ${muted ? "bg-panel2 border border-line text-dim" : "btn-arcade"}`}
            >
              {muted ? "ВЫКЛ" : "ВКЛ"}
            </button>
          </section>

          {/* музыка: встроенный саундтрек */}
          <section className="mb-5 p-3.5 bg-panel border border-line cut-sm">
            <div className="font-disp text-sm text-snow mb-1">ВСТРОЕННЫЙ САУНДТРЕК</div>
            <div className="font-body text-[11px] text-dim mb-2.5">
              Синтезаторная музыка: спокойная мелодия в начале захода плавно перетекает в глубокую, когда поле раскаляется.
            </div>
            <div className="flex items-center gap-2 mb-3">
              {(
                [
                  { m: "auto" as MusicMode, label: "АВТО" },
                  { m: "calm" as MusicMode, label: "СПОКОЙНАЯ" },
                  { m: "off" as MusicMode, label: "ВЫКЛ" },
                ]
              ).map(({ m, label }) => (
                <button
                  key={m}
                  onClick={() => onMusicMode(m)}
                  className={`cut-sm px-4 py-2 font-disp text-xs ${save.musicMode === m ? "btn-arcade" : "bg-panel2 border border-line text-dim"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <span className="font-body text-[11px] text-dim shrink-0">ГРОМКОСТЬ</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(save.musicVol * 100)}
                onChange={(e) => onMusicVolume(Number(e.target.value) / 100)}
                className="flex-1 accent-[#ffe600]"
              />
              <span className="font-disp text-xs text-snow tabnum w-10 text-right">{Math.round(save.musicVol * 100)}%</span>
            </div>
          </section>

          {/* музыка: мой плейлист */}
          <section className="mb-5 p-3.5 bg-panel border border-line cut-sm">
            <div className="flex items-baseline justify-between mb-1">
              <div className="font-disp text-sm text-cy">МОЙ ПЛЕЙЛИСТ</div>
              {playlist.active && (
                <span className="font-body text-[10px] text-grn flex items-center gap-1.5">
                  <Eq /> играет: {playlist.snapshot().name}
                </span>
              )}
            </div>
            <div className="font-body text-[11px] text-dim mb-2.5">
              Добавь аудио (mp3, ogg, wav) или видео — возьмём только аудиодорожку. Пока играет плейлист, встроенный саундтрек молчит. Хранится в этом браузере.
            </div>

            {playlist.tracks.length > 0 && (
              <ul className="space-y-1.5 mb-3 max-h-44 overflow-auto pr-1">
                {playlist.tracks.map((t, i) => {
                  const isCur = playlist.active && playlist.current === i;
                  return (
                    <li key={t.id} className={`flex items-center gap-2.5 px-2.5 py-1.5 border cut-sm ${isCur ? "border-volt/70 bg-volt/5" : "border-line/60 bg-panel2"}`}>
                      <button
                        onClick={() => (isCur ? playlist.toggle() : playlist.playIdx(i))}
                        className={`shrink-0 w-7 h-7 cut-sm flex items-center justify-center ${isCur ? "btn-arcade" : "btn-cy"}`}
                        aria-label="играть"
                      >
                        {isCur && !playlist.el?.paused ? <PauseGlyph /> : <PlayGlyph />}
                      </button>
                      <span className={`flex-1 font-body text-[11px] truncate ${isCur ? "text-snow" : "text-dim"}`} title={t.name}>
                        {t.name}
                        <span className="ml-1.5 text-[9px] uppercase tracking-wider opacity-60">{t.kind === "file" ? "файл" : "ссылка"}</span>
                      </span>
                      <button onClick={() => playlist.remove(t.id)} className="btn-ghost cut-sm px-2 py-1 text-[10px] text-red2" aria-label="удалить">
                        ✕
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {playlist.active && (
              <div className="flex items-center justify-center gap-3 mb-3">
                <button onClick={() => playlist.prev()} className="btn-ghost cut-sm px-3 py-1.5 text-sm" aria-label="назад">⏮</button>
                <button onClick={() => playlist.toggle()} className="btn-arcade cut-sm px-4 py-1.5 text-sm" aria-label="пауза">
                  {playlist.el?.paused ? "ИГРАТЬ" : "ПАУЗА"}
                </button>
                <button onClick={() => playlist.next()} className="btn-ghost cut-sm px-3 py-1.5 text-sm" aria-label="вперёд">⏭</button>
                <button onClick={() => playlist.stop()} className="btn-ghost cut-sm px-3 py-1.5 text-[11px] text-red2">СТОП</button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <label className="btn-cy cut-sm px-4 py-2 text-xs cursor-pointer">
                + ФАЙЛ
                <input
                  type="file"
                  accept="audio/*,video/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    files.forEach((f) => void playlist.addFile(f));
                    if (files.length) sfx.quest();
                    e.target.value = "";
                  }}
                />
              </label>
              <input
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://…/track.mp3"
                className="flex-1 min-w-[140px] bg-panel2 border border-line cut-sm px-3 py-2 font-body text-xs text-snow outline-none focus:border-line2 placeholder:text-dim/60"
              />
              <button
                onClick={() => {
                  const u = urlInput.trim();
                  if (!/^https?:\/\//i.test(u)) return;
                  playlist.addUrl(u);
                  setUrlInput("");
                  sfx.quest();
                }}
                className="btn-ghost cut-sm px-3 py-2 text-xs"
              >
                + ССЫЛКА
              </button>
            </div>
          </section>

          {/* реклама */}
          <section className="mb-5 p-3.5 bg-panel border border-line cut-sm">
            <div className="font-disp text-sm text-amb mb-1">РЕКЛАМА ЗА НАГРАДЫ</div>
            <div className="font-body text-[11px] text-dim mb-2.5">
              Посмотри короткий ролик — получи награду. Это симуляция: чтобы поставить настоящую рекламу (и зарабатывать), нужен аккаунт рекламной сети — об этом ниже.
            </div>
            <div className="grid gap-2">
              {AD_OPTIONS.map((a) => {
                const readyAt = adCooldownUntil(save, a.id);
                const left = Math.max(0, Math.ceil((readyAt - Date.now()) / 1000));
                const ready = left === 0;
                return (
                  <div key={a.id} className="flex items-center gap-3 px-2.5 py-2 bg-panel2 border border-line/60 cut-sm">
                    <div className="flex-1 min-w-0">
                      <div className="font-disp text-[11px] text-snow tracking-wide">{a.title}</div>
                      <div className="font-body text-[10px] text-dim">{a.desc}</div>
                    </div>
                    {ready ? (
                      <button onClick={() => startAd(a.id)} className="btn-arcade cut-sm px-4 py-2 text-xs shrink-0">
                        СМОТРЕТЬ
                      </button>
                    ) : (
                      <button onClick={() => force((v) => v + 1)} className="btn-ghost cut-sm px-4 py-2 text-xs shrink-0 text-dim tabnum">
                        {left}с
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <button
              onClick={() => force((v) => v + 1)}
              className="mt-2 font-body text-[9px] text-dim/60 hover:text-dim"
            >
              обновить таймеры
            </button>
          </section>

          {/* промокод */}
          <section className="mb-5 p-3.5 bg-panel border border-line cut-sm">
            <div className="font-disp text-sm text-snow mb-1">ПРОМОКОД</div>
            <div className="font-body text-[11px] text-dim mb-2.5">
              {save.promoUsed ? "Промокод уже активирован на этом аккаунте." : "Введи код — получишь гору ходов на следующий заход."}
            </div>
            <div className="flex gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && code.trim()) {
                    const r = onPromo(code);
                    setMsg({ ok: r.ok, text: r.msg });
                    if (r.ok) setCode("");
                  }
                }}
                placeholder="введи промокод…"
                className="flex-1 min-w-0 bg-panel2 border border-line cut-sm px-3 py-2.5 font-body text-sm text-snow outline-none focus:border-line2 placeholder:text-dim/60"
              />
              <button
                onClick={() => {
                  if (!code.trim()) return;
                  const r = onPromo(code);
                  setMsg({ ok: r.ok, text: r.msg });
                  if (r.ok) setCode("");
                }}
                className="btn-cy cut-sm px-4 py-2 text-sm"
              >
                ПРИНЯТЬ
              </button>
            </div>
            {msg && (
              <p className={`mt-2 font-disp text-[11px] tracking-wide ${msg.ok ? "text-grn" : "text-red2"}`}>{msg.text}</p>
            )}
          </section>

          {/* журнал экзотики */}
          <section className="mb-5 p-3.5 bg-panel border border-line cut-sm">
            <div className="flex items-baseline justify-between mb-2">
              <div className="font-disp text-sm text-mag">ЖУРНАЛ ЭКЗОТИЧЕСКИХ СИТУАЦИЙ</div>
              <div className="font-body text-[10px] text-dim tabnum">{save.exotics.length} записей</div>
            </div>
            {save.exotics.length === 0 ? (
              <p className="font-body text-[11px] text-dim">
                Пока пусто. Устрой цепную реакцию из трёх молний, зацепи звезду лучом, собери ряд из шести или столкни две
                звезды — и безумство попадёт сюда (и принесёт монеты).
              </p>
            ) : (
              <ul className="space-y-1.5 max-h-56 overflow-auto pr-1">
                {save.exotics.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 px-2.5 py-1.5 bg-panel2 border border-line/60 cut-sm">
                    <div className="flex-1 min-w-0">
                      <span className="font-disp text-[11px] text-mag tracking-wide">{e.name}</span>
                      <span className="font-body text-[10px] text-dim ml-2">{e.detail}</span>
                    </div>
                    <span className="font-disp text-[11px] text-amb tabnum shrink-0">+{e.coins}</span>
                    <span className="font-body text-[9px] text-dim shrink-0 tabnum">
                      заход {e.run} · {new Date(e.at).toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* сброс */}
          <section className="p-3.5 bg-panel border border-red2/40 cut-sm flex items-center justify-between gap-3">
            <div>
              <div className="font-disp text-sm text-red2">СБРОС ПРОГРЕССА</div>
              <div className="font-body text-[11px] text-dim">Монеты, прокачка, задания и журнал — в ноль</div>
            </div>
            {armed ? (
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    onReset();
                    setArmed(false);
                  }}
                  className="cut-sm px-3 py-2 font-disp text-xs bg-red2 text-[#2a0508]"
                >
                  ТОЧНО СБРОС
                </button>
                <button onClick={() => setArmed(false)} className="btn-ghost cut-sm px-3 py-2 text-xs">
                  ОТМЕНА
                </button>
              </div>
            ) : (
              <button onClick={() => setArmed(true)} className="btn-ghost cut-sm px-3 py-2 text-xs text-red2">
                СБРОСИТЬ
              </button>
            )}
          </section>
        </div>
      </div>

      {adPlaying && (
        <AdOverlay
          ad={AD_OPTIONS.find((a) => a.id === adPlaying)!}
          left={adLeft}
          onSkip={() => {
            setAdPlaying(null);
            sfx.bad();
          }}
        />
      )}
    </div>
  );
}

// ── мини-компоненты плеера и рекламы ────────────────────
function Eq() {
  return (
    <span className="inline-flex items-end gap-[2px] h-3" aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="w-[3px] bg-grn"
          style={{ height: "100%", animation: `eq ${0.7 + i * 0.15}s ease-in-out ${i * 0.12}s infinite alternate`, transformOrigin: "bottom" }}
        />
      ))}
    </span>
  );
}

function PlayGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current" aria-hidden>
      <polygon points="6,4 20,12 6,20" />
    </svg>
  );
}
function PauseGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5 fill-current" aria-hidden>
      <rect x="5" y="4" width="5" height="16" />
      <rect x="14" y="4" width="5" height="16" />
    </svg>
  );
}

/** Фейковый рекламный ролик с обратным отсчётом */
function AdOverlay({ ad, left, onSkip }: { ad: (typeof AD_OPTIONS)[number]; left: number; onSkip: () => void }) {
  const total = ad.dur;
  const pct = Math.min(100, Math.max(0, (left / total) * 100));
  const done = left <= 0;
  const slogans = [
    "«ГРОМ-БАНК» — вклады под 300% годовых*",
    "Чай «МОЛНИЯ» — худей, пока сверкает!",
    "Курс «Стань магнитом монет за 3 дня»",
    "Скидка 90% на всё. Почти навсегда.",
  ];
  const slogan = slogans[Math.floor((total - left) / 3) % slogans.length];
  return (
    <div className="fixed inset-0 z-50 bg-[rgba(3,5,14,0.95)] flex items-center justify-center p-4">
      <div className="panel-frame cut w-[min(94vw,460px)]">
        <div className="panel-in cut px-6 py-8 text-center">
          <div className="font-body text-[9px] uppercase tracking-[0.3em] text-dim mb-4">реклама · симуляция</div>
          <div
            className="relative h-36 cut-sm mb-5 overflow-hidden flex items-center justify-center"
            style={{ background: "linear-gradient(120deg,#3fa9ff,#b06bff,#ff5ed2,#ffe600,#3fa9ff)", backgroundSize: "400% 400%", animation: "adbg 4s linear infinite" }}
          >
            <BoltIcon className="w-16 h-16 bolt-jitter" />
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="font-disp text-lg text-[#0a0f26] bg-[rgba(255,255,255,0.85)] px-3 py-1.5 cut-sm tracking-wide text-center">
                {slogan}
              </span>
            </div>
          </div>
          <div className="font-disp text-sm text-snow mb-1 tracking-wide">
            Награда: <span className="text-amb">{ad.title}</span>
          </div>
          <div className="h-2 cut-sm bg-panel border border-line overflow-hidden mb-4">
            <div className="h-full transition-[width] duration-100" style={{ width: `${pct}%`, background: "linear-gradient(90deg,#ffb424,#ffe600)" }} />
          </div>
          {!done ? (
            <button onClick={onSkip} className="btn-ghost cut-sm px-4 py-2 text-xs text-dim">
              ПРОПУСТИТЬ (награда сгорит) · {Math.ceil(left)}с
            </button>
          ) : (
            <div className="font-disp text-xs text-grn tracking-wide">НАГРАДА НАЧИСЛЕНА!</div>
          )}
        </div>
      </div>
    </div>
  );
}
