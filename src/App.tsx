import { useEffect, useState } from "react";
import MatchGame from "./game/MatchGame";
import { sfx } from "./game/audio";
import {
  applyRun,
  loadSave,
  movesFor,
  persistSave,
  targetFor,
  xpNeed,
  type ApplyOutcome,
  type RunResult,
  type SaveData,
} from "./game/meta";
import { BoltIcon, GemSVG, KeyCap } from "./components/ui";
import { clamp } from "./game/core";

type Screen = "menu" | "game";

export default function App() {
  const [meta, setMeta] = useState<SaveData>(() => loadSave());
  const [screen, setScreen] = useState<Screen>("menu");
  const [runKey, setRunKey] = useState(0);
  const [outcome, setOutcome] = useState<ApplyOutcome | null>(null);
  const [muted, setMuted] = useState(sfx.isMuted());

  useEffect(() => {
    try {
      void (document as Document & { fonts?: FontFaceSet }).fonts?.load('16px "Russo One"');
    } catch {
      /* noop */
    }
  }, []);

  const startRun = () => {
    sfx.unlock();
    sfx.click();
    setOutcome(null);
    setRunKey((k) => k + 1);
    setScreen("game");
  };

  const handleEnd = (res: RunResult) => {
    const out = applyRun(meta, res);
    persistSave(out.next);
    setMeta(out.next);
    setOutcome(out);
  };

  const toggleMute = () => {
    const m = !sfx.isMuted();
    sfx.setMuted(m);
    setMuted(m);
  };

  const nextRunNo = meta.runs + 1;
  const nextMoves = movesFor(meta.level);
  const nextTarget = targetFor(nextRunNo);
  const xpPct = clamp((meta.xp / xpNeed(meta.level)) * 100, 0, 100);

  return (
    <div className="min-h-full relative">
      <div className="storm-rays" />
      <div className="storm-flash" />
      <div className="vignette" />

      {screen === "game" ? (
        <div className="h-full">
          <MatchGame
            key={runKey}
            meta={meta}
            outcome={outcome}
            onEnd={handleEnd}
            onRestart={() => {
              setOutcome(null);
              setRunKey((k) => k + 1);
            }}
            onExit={() => setScreen("menu")}
          />
        </div>
      ) : (
        <MenuScreen
          meta={meta}
          nextRunNo={nextRunNo}
          nextMoves={nextMoves}
          nextTarget={nextTarget}
          xpPct={xpPct}
          muted={muted}
          onPlay={startRun}
          onMute={toggleMute}
        />
      )}
    </div>
  );
}

// ── МЕНЮ ────────────────────────────────────────────────
interface MenuProps {
  meta: SaveData;
  nextRunNo: number;
  nextMoves: number;
  nextTarget: number;
  xpPct: number;
  muted: boolean;
  onPlay: () => void;
  onMute: () => void;
}

function MenuScreen({ meta, nextRunNo, nextMoves, nextTarget, xpPct, muted, onPlay, onMute }: MenuProps) {
  return (
    <div className="relative z-10 min-h-full overflow-auto">
      <div className="max-w-6xl mx-auto px-4 py-6 lg:py-10">
        {/* шапка */}
        <header className="flex items-start justify-between gap-4 mb-6 lg:mb-10">
          <div className="rise-in">
            <div className="flex items-center gap-3">
              <span className="inline-block text-volt bolt-jitter drop-shadow-[0_0_14px_rgba(255,230,0,0.6)]">
                <BoltIcon className="w-9 h-9 sm:w-12 sm:h-12 fill-volt" />
              </span>
              <h1 className="font-disp text-3xl sm:text-5xl lg:text-6xl leading-[0.95] text-snow chroma">
                МОЛНИЕ<span className="text-volt">НОСНО</span>
              </h1>
            </div>
            <p className="mt-2 text-sm sm:text-base text-dim font-medium">
              три в ряд · молнии · звёзды · цепные реакции — и всё больше ходов с каждым уровнем
            </p>
          </div>
          <button onClick={onMute} className="btn-ghost cut-sm w-10 h-10 grid place-items-center shrink-0" title="Звук">
            <svg viewBox="0 0 24 24" className="w-5 h-5 fill-snow">
              {muted ? (
                <path d="M3 9v6h4l5 5V4L7 9H3zm18.5 3l2.5-2.5-1.4-1.4L20 10.6l-2.6-2.5-1.4 1.4 2.5 2.6-2.5 2.5 1.4 1.4 2.6-2.5 2.6 2.5 1.4-1.4L21.5 12z" />
              ) : (
                <path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zm-2.5-8.8v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" />
              )}
            </svg>
          </button>
        </header>

        <div className="grid lg:grid-cols-12 gap-4">
          {/* левая колонка */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            {/* следующий заход */}
            <section className="panel-frame cut rise-in" style={{ animationDelay: "60ms" }}>
              <div className="panel-in cut p-5 sm:p-6">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <div className="font-disp text-[11px] tracking-[0.22em] text-cy">СЛЕДУЮЩИЙ ЗАХОД</div>
                    <div className="font-disp text-4xl sm:text-5xl text-snow mt-1">
                      №{nextRunNo}
                      <span className="text-volt text-2xl sm:text-3xl ml-3">{nextTarget} ОЧКОВ</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-disp text-[11px] tracking-[0.22em] text-dim">ХОДОВ ДАДУТ</div>
                    <div className="font-disp text-4xl sm:text-5xl text-volt tabnum flex items-center gap-2 justify-end">
                      <BoltIcon className="w-7 h-7 fill-volt" />
                      {nextMoves}
                    </div>
                  </div>
                </div>
                <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <button onClick={onPlay} className="btn-arcade cut px-10 py-4 text-2xl flex items-center justify-center gap-2">
                    ИГРАТЬ
                    <BoltIcon className="w-6 h-6 fill-[#171203]" />
                  </button>
                  <p className="text-xs text-dim leading-snug">
                    За ходы отвечает уровень бойца: <span className="text-cy font-bold">+2 хода за уровень</span>.
                    Опыт капает с каждых набранных очков, победа по цели даёт бонус за сэкономленные ходы.
                  </p>
                </div>
              </div>
            </section>

            {/* профиль */}
            <section className="panel-frame cut rise-in" style={{ animationDelay: "120ms" }}>
              <div className="panel-in cut p-5">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 shrink-0 grid place-items-center cut-sm bg-[#1c2650] border border-line">
                    <span className="font-disp text-2xl text-mag">{meta.level}</span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-disp text-sm text-snow tracking-wide">БОЕЦ ГРОЗОВОГО ФРОНТА</span>
                      <span className="text-[11px] text-dim tabnum">
                        ур. {meta.level} · {meta.xp}/{xpNeed(meta.level)} оп.
                      </span>
                    </div>
                    <div className="mt-1.5 h-2.5 bg-ink cut-sm overflow-hidden">
                      <div
                        className="h-full transition-[width] duration-500"
                        style={{ width: `${xpPct}%`, background: "linear-gradient(90deg,#ff5ed2,#3fa9ff)" }}
                      />
                    </div>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <Stat label="РЕКОРД" value={String(meta.best)} accent="text-volt" />
                  <Stat label="ЗАХОДОВ" value={String(meta.runs)} accent="text-cy" />
                  <Stat label="ПОБЕД" value={String(meta.wins)} accent="text-grn" />
                  <Stat label="ХОДОВ/ЗАХОД" value={String(nextMoves)} accent="text-mag" />
                </div>
              </div>
            </section>

            {/* управление */}
            <section className="panel-frame cut rise-in" style={{ animationDelay: "180ms" }}>
              <div className="panel-in cut p-5">
                <div className="font-disp text-[11px] tracking-[0.22em] text-cy mb-3">УПРАВЛЕНИЕ</div>
                <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm text-snow/90">
                  <li className="flex items-center gap-2">
                    <KeyCap>ЛКМ</KeyCap>
                    <span className="text-dim">зажми фигуру и тяни в соседнюю клетку</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <KeyCap>КЛИК</KeyCap>
                    <span className="text-dim">выбери фигуру, затем кликни соседнюю</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <KeyCap>←↑↓→</KeyCap>
                    <span className="text-dim">курсор,</span>
                    <KeyCap>ПРОБЕЛ</KeyCap>
                    <span className="text-dim">выбор / свап</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <KeyCap>P</KeyCap>
                    <span className="text-dim">пауза</span>
                    <KeyCap>ESC</KeyCap>
                    <span className="text-dim">тоже пауза</span>
                  </li>
                </ul>
              </div>
            </section>
          </div>

          {/* правая колонка: арсенал */}
          <div className="lg:col-span-5 flex flex-col gap-4">
            <section className="panel-frame cut rise-in" style={{ animationDelay: "100ms" }}>
              <div className="panel-in cut p-5">
                <div className="font-disp text-[11px] tracking-[0.22em] text-volt mb-3">АРСЕНАЛ</div>
                <ul className="flex flex-col gap-3">
                  <LegendItem color={0} kind="normal" name="ФИГУРА" text="Собирай 3+ в ряд: очки, каскады и комбо-множитель." />
                  <LegendItem color={3} kind="lineH" name="МОЛНИЯ →" text="Рождается за 4 в ряд по горизонтали. Активируй — снесёт весь ряд." />
                  <LegendItem color={2} kind="lineV" name="МОЛНИЯ ↓" text="За 4 в ряд по вертикали. Сносит колонку сверху донизу." />
                  <LegendItem color={4} kind="cross" name="ДВОЙНАЯ МОЛНИЯ" text="T/L-пересечение линий: бьёт сразу и рядом, и колонкой." />
                  <LegendItem color={1} kind="star" name="ЗВЕЗДА" text="За 5 в ряд. Обменяй с любой фигурой — сотрёт весь её цвет." />
                </ul>
              </div>
            </section>

            <section className="panel-frame cut rise-in" style={{ animationDelay: "160ms" }}>
              <div className="panel-in cut p-5">
                <div className="font-disp text-[11px] tracking-[0.22em] text-mag mb-3">ЦЕПНАЯ РЕАКЦИЯ</div>
                <ul className="flex flex-col gap-2.5 text-sm text-snow/90">
                  <Rule text="Молния срабатывает, когда попадает в комбо — или когда её сносит чужой луч. Тогда бьёт уже она." />
                  <Rule text="Соедини вручную две фигуры с молниями — любых цветов и направлений. Рванут обе." />
                  <Rule text="Звезда + фигура: весь цвет исчезает, а молнии этого цвета активируются сами." />
                  <Rule text="Звезда + звезда: стирает поле целиком. Молнии пальнут чисто ради вау-эффекта." />
                </ul>
              </div>
            </section>

            <p className="text-center text-[11px] text-dim px-4">
              Прогресс, уровень и рекорды сохраняются в этом браузере. Тело игры готово — фичи крутим дальше.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, accent }: { label: string; value: string; accent: string }) {
  return (
    <div className="panel-frame cut-sm">
      <div className="panel-in cut-sm px-3 py-2">
        <div className="font-disp text-[9px] tracking-[0.18em] text-dim">{label}</div>
        <div className={`font-disp text-lg tabnum ${accent}`}>{value}</div>
      </div>
    </div>
  );
}

function LegendItem({ color, kind, name, text }: { color: number; kind: "normal" | "lineH" | "lineV" | "cross" | "star"; name: string; text: string }) {
  return (
    <li className="flex items-start gap-3 group">
      <span className="shrink-0 transition-transform duration-150 group-hover:scale-110 group-hover:-rotate-3">
        <GemSVG color={color} kind={kind} />
      </span>
      <div className="min-w-0">
        <div className="font-disp text-sm text-snow tracking-wide">{name}</div>
        <div className="text-[13px] text-dim leading-snug">{text}</div>
      </div>
    </li>
  );
}

function Rule({ text }: { text: string }) {
  return (
    <li className="flex items-start gap-2">
      <BoltIcon className="w-3.5 h-3.5 fill-volt mt-0.5 shrink-0" />
      <span className="text-[13px] text-dim leading-snug">
        <span className="text-snow/90">{text}</span>
      </span>
    </li>
  );
}
