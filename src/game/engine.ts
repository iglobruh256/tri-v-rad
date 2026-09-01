// Чистая логика доски: матчи, спец-фигуры, цепные активации, гравитация.
// Движок мутирует grid и возвращает список анимационных шагов (Step[]),
// а вместе с ними — события (EngineEvent[]) для экономики монет и журнала.
import {
  COLS,
  NCOLORS,
  ROWS,
  cellOf,
  isBolt,
  keyOf,
  type Beam,
  type Cell,
  type Dir,
  type Drop,
  type EngineEvent,
  type Grid,
  type Kind,
  type Piece,
  type Pop,
  type SpawnAt,
  type StarBeam,
  type Step,
} from "./core";

let NEXT_ID = 1;
const mk = (color: number, kind: Kind = "normal"): Piece => ({ id: NEXT_ID++, color, kind });

interface Run {
  cells: Cell[];
  dir: Dir;
}

interface Group {
  cells: Set<number>;
  h: Cell[][];
  v: Cell[][];
}

export interface SwapOutcome {
  steps: Step[];
  valid: boolean;
}

export class Engine {
  grid: Grid;

  constructor() {
    this.grid = this.freshBoard();
  }

  private rand(n: number): number {
    return Math.floor(Math.random() * n);
  }

  /**
   * Снапшот сетки для рендера. Объекты Piece никогда не мутируют (только
   * заменяются), поэтому достаточно скопировать структуру строк.
   */
  private snapshot(): Grid {
    return this.grid.map((row) => row.slice());
  }

  /** Новая доска без готовых матчей и хотя бы с одним доступным ходом */
  freshBoard(): Grid {
    let g: Grid = [];
    for (let attempt = 0; attempt < 50; attempt++) {
      g = Array.from({ length: ROWS }, () => Array<Piece | null>(COLS).fill(null));
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          let color: number;
          do {
            color = this.rand(NCOLORS);
          } while (
            (c >= 2 && g[r][c - 1]!.color === color && g[r][c - 2]!.color === color) ||
            (r >= 2 && g[r - 1][c]!.color === color && g[r - 2][c]!.color === color)
          );
          g[r][c] = mk(color);
        }
      }
      this.grid = g;
      if (this.matchGroups().length === 0 && this.hasMoves()) return g;
    }
    return g;
  }

  // ── матчи ──────────────────────────────────────────────

  private findRuns(): Run[] {
    const runs: Run[] = [];
    const g = this.grid;
    for (let r = 0; r < ROWS; r++) {
      let c = 0;
      while (c < COLS) {
        const p = g[r][c];
        if (!p || p.kind === "star") {
          c++;
          continue;
        }
        let len = 1;
        while (c + len < COLS) {
          const q = g[r][c + len];
          if (q && q.kind !== "star" && q.color === p.color) len++;
          else break;
        }
        if (len >= 3) runs.push({ cells: Array.from({ length: len }, (_, i) => ({ r, c: c + i })), dir: "h" });
        c += len;
      }
    }
    for (let c = 0; c < COLS; c++) {
      let r = 0;
      while (r < ROWS) {
        const p = g[r][c];
        if (!p || p.kind === "star") {
          r++;
          continue;
        }
        let len = 1;
        while (r + len < ROWS) {
          const q = g[r + len][c];
          if (q && q.kind !== "star" && q.color === p.color) len++;
          else break;
        }
        if (len >= 3) runs.push({ cells: Array.from({ length: len }, (_, i) => ({ r: r + i, c })), dir: "v" });
        r += len;
      }
    }
    return runs;
  }

  /** Группы связанных линий (T/L-формы сливаются в одну группу) */
  private matchGroups(): Group[] {
    const runs = this.findRuns();
    if (!runs.length) return [];
    const parent = runs.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const union = (a: number, b: number): void => {
      parent[find(a)] = find(b);
    };
    const byCell = new Map<number, number[]>();
    runs.forEach((run, i) => {
      run.cells.forEach((p) => {
        const k = keyOf(p.r, p.c);
        const arr = byCell.get(k);
        if (arr) arr.push(i);
        else byCell.set(k, [i]);
      });
    });
    byCell.forEach((ids) => {
      for (let i = 1; i < ids.length; i++) union(ids[0], ids[i]);
    });
    const map = new Map<number, Group>();
    runs.forEach((run, i) => {
      const root = find(i);
      let grp = map.get(root);
      if (!grp) {
        grp = { cells: new Set<number>(), h: [], v: [] };
        map.set(root, grp);
      }
      run.cells.forEach((p) => grp.cells.add(keyOf(p.r, p.c)));
      (run.dir === "h" ? grp.h : grp.v).push(run.cells);
    });
    return [...map.values()];
  }

  hasMatch(): boolean {
    return this.matchGroups().length > 0;
  }

  hasMoves(): boolean {
    const g = this.grid;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = g[r][c];
        if (!p) continue;
        for (const [dr, dc] of [
          [0, 1],
          [1, 0],
        ]) {
          const r2 = r + dr;
          const c2 = c + dc;
          if (r2 >= ROWS || c2 >= COLS) continue;
          const q = g[r2][c2];
          if (!q) continue;
          if (p.kind === "star" || q.kind === "star") return true;
          if (isBolt(p.kind) && isBolt(q.kind)) return true;
          g[r][c] = q;
          g[r2][c2] = p;
          const ok = this.matchGroups().length > 0;
          g[r][c] = p;
          g[r2][c2] = q;
          if (ok) return true;
        }
      }
    }
    return false;
  }

  // ── свап ───────────────────────────────────────────────

  private swap(a: Cell, b: Cell): void {
    const t = this.grid[a.r][a.c];
    this.grid[a.r][a.c] = this.grid[b.r][b.c];
    this.grid[b.r][b.c] = t;
  }

  trySwap(a: Cell, b: Cell): SwapOutcome {
    const pa = this.grid[a.r][a.c];
    const pb = this.grid[b.r][b.c];
    if (!pa || !pb) return { steps: [], valid: false };
    if (Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) return { steps: [], valid: false };

    const starInvolved = pa.kind === "star" || pb.kind === "star";
    const boltPair = isBolt(pa.kind) && isBolt(pb.kind);

    const preSwapGrid = this.snapshot(); // сетка ДО свапа — для анимации
    this.swap(a, b);

    if (!starInvolved && !boltPair && this.matchGroups().length === 0) {
      this.swap(a, b); // откат
      return { steps: [{ t: "swap", a, b, back: true, grid: preSwapGrid }], valid: false };
    }

    const steps: Step[] = [{ t: "swap", a, b, back: false, grid: preSwapGrid }];

    if (starInvolved) {
      const starPos = pa.kind === "star" ? b : a;
      const otherPos = pa.kind === "star" ? a : b;
      const other = this.grid[otherPos.r][otherPos.c]!;
      this.starBlast(steps, starPos, other);
    } else if (boltPair) {
      this.boltCombo(steps, [b, a]);
    } else {
      this.cascade(steps, b);
    }
    return { steps, valid: true };
  }

  // ── цепные активации ───────────────────────────────────

  private mostCommonColor(): number {
    const counts = new Array(NCOLORS).fill(0);
    this.grid.forEach((row) =>
      row.forEach((p) => {
        if (p && p.kind !== "star") counts[p.color]++;
      })
    );
    let best = -1;
    let bestN = 0;
    counts.forEach((n, i) => {
      if (n > bestN) {
        bestN = n;
        best = i;
      }
    });
    return best >= 0 ? best : this.rand(NCOLORS);
  }

  /**
   * Очередь активаций: молнии бьют по линиям, уничтоженные молнии активируются
   * сами (цепная реакция), звёзды, задетые лучом, взрывают самый частый цвет.
   * Считает события для экономики.
   */
  private processQueue(
    destroy: Set<number>,
    q: Cell[],
    beams: Beam[],
    starBeams: StarBeam[],
    events: EngineEvent[],
    opts: { wipe?: boolean } = {}
  ): void {
    const fired = new Set<number>();
    let boltsFired = 0;
    let starsByBeam = 0;
    while (q.length) {
      const cell = q.shift()!;
      const p = this.grid[cell.r][cell.c];
      if (!p || fired.has(p.id)) continue;
      fired.add(p.id);

      if (p.kind === "star") {
        if (opts.wipe) continue;
        starsByBeam++;
        const color = this.mostCommonColor();
        const to: Cell[] = [];
        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            const k = keyOf(r, c);
            if (destroy.has(k)) continue;
            const tp = this.grid[r][c];
            if (tp && tp.kind !== "star" && tp.color === color) {
              destroy.add(k);
              to.push({ r, c });
              if (isBolt(tp.kind)) q.push({ r, c });
            }
          }
        }
        starBeams.push({ from: { r: cell.r, c: cell.c }, to });
        continue;
      }

      if (!isBolt(p.kind)) continue;
      boltsFired++;
      const dirs: Dir[] = p.kind === "lineH" ? ["h"] : p.kind === "lineV" ? ["v"] : ["h", "v"];
      for (const dir of dirs) {
        beams.push({ r: cell.r, c: cell.c, dir });
        const n = dir === "h" ? COLS : ROWS;
        for (let i = 0; i < n; i++) {
          const rr = dir === "h" ? cell.r : i;
          const cc = dir === "h" ? i : cell.c;
          const k = keyOf(rr, cc);
          const tp = this.grid[rr][cc];
          if (destroy.has(k)) {
            if (tp && !fired.has(tp.id) && (isBolt(tp.kind) || tp.kind === "star")) q.push({ r: rr, c: cc });
            continue;
          }
          destroy.add(k);
          if (tp && (isBolt(tp.kind) || tp.kind === "star")) q.push({ r: rr, c: cc });
        }
      }
    }
    if (boltsFired > 0) events.push({ t: "bolts", n: boltsFired });
    if (starsByBeam > 0) events.push({ t: "starBeams", n: starsByBeam });
  }

  private boltCombo(steps: Step[], positions: Cell[]): void {
    const destroy = new Set<number>(positions.map((p) => keyOf(p.r, p.c)));
    const beams: Beam[] = [];
    const starBeams: StarBeam[] = [];
    const events: EngineEvent[] = [];
    this.processQueue(destroy, [...positions], beams, starBeams, events);
    this.pushDestroy(steps, destroy, beams, starBeams, [], 1, false, events);
    this.applyDestroy(destroy, []);
    steps.push(this.gravity(this.snapshot()));
    this.cascade(steps, null);
  }

  private starBlast(steps: Step[], starPos: Cell, other: Piece): void {
    const destroy = new Set<number>([keyOf(starPos.r, starPos.c)]);
    const beams: Beam[] = [];
    const starBeams: StarBeam[] = [];
    const events: EngineEvent[] = [];
    const q: Cell[] = [];

    if (other.kind === "star") {
      // ЗВЕЗДА + ЗВЕЗДА: стираем всё поле; все молнии пальнут для эффекта
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          destroy.add(keyOf(r, c));
          const p = this.grid[r][c];
          if (p && isBolt(p.kind)) q.push({ r, c });
        }
      }
      this.processQueue(destroy, q, beams, starBeams, events, { wipe: true });
      events.push({ t: "starStar", n: destroy.size }, { t: "wipe", n: destroy.size });
      this.pushDestroy(steps, destroy, beams, starBeams, [], 1, true, events);
    } else {
      const color = other.color;
      const to: Cell[] = [];
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const p = this.grid[r][c];
          if (p && p.kind !== "star" && p.color === color) {
            destroy.add(keyOf(r, c));
            to.push({ r, c });
            if (isBolt(p.kind)) q.push({ r, c });
          }
        }
      }
      starBeams.push({ from: { r: starPos.r, c: starPos.c }, to });
      this.processQueue(destroy, q, beams, starBeams, events);
      this.pushDestroy(steps, destroy, beams, starBeams, [], 1, false, events);
    }
    this.applyDestroy(destroy, []);
    steps.push(this.gravity(this.snapshot()));
    this.cascade(steps, null);
  }

  private pushDestroy(
    steps: Step[],
    destroy: Set<number>,
    beams: Beam[],
    starBeams: StarBeam[],
    spawns: SpawnAt[],
    combo: number,
    wipe: boolean,
    events: EngineEvent[]
  ): void {
    const pops: Pop[] = [...destroy].map((k) => {
      const { r, c } = cellOf(k);
      const p = this.grid[r][c]!;
      return { r, c, color: p.color, kind: p.kind };
    });
    const starCells = starBeams.reduce((s, b) => s + b.to.length, 0);
    const score = Math.round(
      (destroy.size * 45 + beams.length * 130 + starCells * 70 + (wipe ? destroy.size * 25 : 0)) * combo
    );
    const shake = Math.min(4 + beams.length * 3 + (starBeams.length ? 5 : 0) + (wipe ? 10 : 0), 22);
    // вызывается ДО applyDestroy — snapshot фиксирует сетку до разрушения
    steps.push({
      t: "destroy",
      pops,
      beams,
      starBeams,
      spawns: [...spawns],
      score,
      combo,
      shake,
      wipe,
      events,
      grid: this.snapshot(),
    });
  }

  private applyDestroy(destroy: Set<number>, spawns: SpawnAt[]): void {
    destroy.forEach((k) => {
      const { r, c } = cellOf(k);
      this.grid[r][c] = null;
    });
    spawns.forEach((s) => {
      this.grid[s.r][s.c] = mk(s.color, s.kind);
    });
  }

  // ── каскады ────────────────────────────────────────────

  private cascade(steps: Step[], prefer: Cell | null): void {
    let combo = 0;
    for (;;) {
      const groups = this.matchGroups();
      if (!groups.length) break;
      combo++;

      const destroy = new Set<number>();
      const spawns: SpawnAt[] = [];
      const q: Cell[] = [];
      const events: EngineEvent[] = [];
      let maxRunAll = 0;

      for (const g of groups) {
        g.cells.forEach((k) => destroy.add(k));
        const allRuns = [...g.h, ...g.v];
        const maxRun = Math.max(...allRuns.map((r) => r.length));
        maxRunAll = Math.max(maxRunAll, maxRun);
        let kind: Kind | null = null;
        let at: Cell | null = null;

        const preferIn = prefer && g.cells.has(keyOf(prefer.r, prefer.c)) ? prefer : null;

        if (maxRun >= 5) {
          kind = "star";
          const longest = allRuns.reduce((a, b) => (b.length > a.length ? b : a));
          at = preferIn ?? longest[Math.floor(longest.length / 2)];
        } else if (g.h.length > 0 && g.v.length > 0) {
          kind = "cross";
          const hset = new Set(g.h.flat().map((p) => keyOf(p.r, p.c)));
          at = g.v.flat().find((p) => hset.has(keyOf(p.r, p.c))) ?? cellOf([...g.cells][0]);
        } else if (maxRun === 4) {
          kind = g.h.length > 0 ? "lineH" : "lineV";
          const run = allRuns[0];
          at = preferIn ?? run[Math.floor(run.length / 2)];
        }

        if (kind && at) {
          const src = this.grid[at.r][at.c]!;
          spawns.push({ r: at.r, c: at.c, color: src.color, kind });
          events.push({ t: "made", kind });
        }
      }

      if (maxRunAll >= 3) events.push({ t: "runLen", n: maxRunAll });

      // молнии, попавшие в комбо, активируются
      destroy.forEach((k) => {
        const { r, c } = cellOf(k);
        const p = this.grid[r][c];
        if (p && isBolt(p.kind)) q.push({ r, c });
      });

      const beams: Beam[] = [];
      const starBeams: StarBeam[] = [];
      this.processQueue(destroy, q, beams, starBeams, events);

      // клетки, где рождаются спец-фигуры, не разрушаются
      spawns.forEach((s) => destroy.delete(keyOf(s.r, s.c)));

      this.pushDestroy(steps, destroy, beams, starBeams, spawns, combo, false, events);
      this.applyDestroy(destroy, spawns);
      steps.push(this.gravity(this.snapshot()));
      prefer = null;
    }
  }

  private gravity(preGrid: Grid): Step {
    const drops: Drop[] = [];
    for (let c = 0; c < COLS; c++) {
      let write = ROWS - 1;
      for (let r = ROWS - 1; r >= 0; r--) {
        const p = this.grid[r][c];
        if (p) {
          if (write !== r) {
            this.grid[write][c] = p;
            this.grid[r][c] = null;
            drops.push({ id: p.id, color: p.color, kind: p.kind, fromR: r, toR: write, c });
          }
          write--;
        }
      }
      const empty = write + 1;
      for (let r = write; r >= 0; r--) {
        const p = mk(this.rand(NCOLORS));
        this.grid[r][c] = p;
        drops.push({ id: p.id, color: p.color, kind: p.kind, fromR: r - empty, toR: r, c });
      }
    }
    return { t: "fall", drops, grid: preGrid };
  }

  /** Перемешивание, когда ходов не осталось (сохраняет спец-фигуры) */
  shuffleBoard(): Step {
    const pieces: Piece[] = [];
    this.grid.forEach((row) => row.forEach((p) => p && pieces.push(p)));
    for (let attempt = 0; attempt < 80; attempt++) {
      for (let i = pieces.length - 1; i > 0; i--) {
        const j = this.rand(i + 1);
        [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
      }
      const g: Grid = Array.from({ length: ROWS }, () => Array<Piece | null>(COLS).fill(null));
      let idx = 0;
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) g[r][c] = pieces[idx++];
      this.grid = g;
      if (this.matchGroups().length === 0 && this.hasMoves()) return { t: "shuffle", grid: this.grid };
    }
    this.grid = this.freshBoard();
    return { t: "shuffle", grid: this.grid };
  }

  // ── способности (усилители) ───────────────────────────

  /** Молот: разрушить набор клеток (без ковки спец-фигур), с цепными активациями */
  useHammer(cells: Cell[]): Step[] {
    const steps: Step[] = [];
    const destroy = new Set<number>();
    cells.forEach(({ r, c }) => {
      if (r >= 0 && c >= 0 && r < ROWS && c < COLS && this.grid[r][c]) destroy.add(keyOf(r, c));
    });
    if (!destroy.size) return steps;
    const q: Cell[] = [];
    destroy.forEach((k) => {
      const { r, c } = cellOf(k);
      const p = this.grid[r][c];
      if (p && (isBolt(p.kind) || p.kind === "star")) q.push({ r, c });
    });
    const beams: Beam[] = [];
    const starBeams: StarBeam[] = [];
    const events: EngineEvent[] = [];
    this.processQueue(destroy, q, beams, starBeams, events);
    this.pushDestroy(steps, destroy, beams, starBeams, [], 1, false, events);
    this.applyDestroy(destroy, []);
    steps.push(this.gravity(this.snapshot()));
    this.cascade(steps, null);
    return steps;
  }

  /** Жезл: наделить фигуру молнией или повысить до двойной. Возвращает результат. */
  chargeBolt(r: number, c: number, dir: Dir): "charged" | "upgraded" | "none" {
    const p = this.grid[r][c];
    if (!p || p.kind === "star") return "none";
    if (p.kind === "normal") {
      p.kind = dir === "h" ? "lineH" : "lineV";
      return "charged";
    }
    if (p.kind === "lineH" || p.kind === "lineV") {
      p.kind = "cross";
      return "upgraded";
    }
    return "none";
  }

  /** Жезл L3 / звезда: мгновенная активация фигуры. Молния — бьёт, звезда — стирает всё поле. */
  activateAt(r: number, c: number): Step[] {
    const p = this.grid[r][c];
    if (!p) return [];
    if (p.kind === "star") return this.fullWipe({ r, c });
    if (isBolt(p.kind)) {
      const steps: Step[] = [];
      this.boltCombo(steps, [{ r, c }]);
      return steps;
    }
    return [];
  }

  /** Полное стирание поля (звезда+звезда / жезл по звезде): молнии палят для эффекта */
  fullWipe(at: Cell): Step[] {
    const steps: Step[] = [];
    const destroy = new Set<number>();
    const q: Cell[] = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        destroy.add(keyOf(r, c));
        const p = this.grid[r][c];
        if (p && isBolt(p.kind)) q.push({ r, c });
      }
    }
    const beams: Beam[] = [];
    const starBeams: StarBeam[] = [];
    const events: EngineEvent[] = [{ t: "wipe", n: destroy.size }];
    this.processQueue(destroy, q, beams, starBeams, events, { wipe: true });
    void at;
    this.pushDestroy(steps, destroy, beams, starBeams, [], 1, true, events);
    this.applyDestroy(destroy, []);
    steps.push(this.gravity(this.snapshot()));
    this.cascade(steps, null);
    return steps;
  }

  /** Звезда стирает указанный цвет (для «красок» по звезде) */
  blastColor(from: Cell, color: number): Step[] {
    const steps: Step[] = [];
    const destroy = new Set<number>([keyOf(from.r, from.c)]);
    const q: Cell[] = [];
    const to: Cell[] = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = this.grid[r][c];
        if (p && p.kind !== "star" && p.color === color) {
          destroy.add(keyOf(r, c));
          to.push({ r, c });
          if (isBolt(p.kind)) q.push({ r, c });
        }
      }
    }
    const beams: Beam[] = [];
    const starBeams: StarBeam[] = [{ from, to }];
    const events: EngineEvent[] = [];
    this.processQueue(destroy, q, beams, starBeams, events);
    this.pushDestroy(steps, destroy, beams, starBeams, [], 1, false, events);
    this.applyDestroy(destroy, []);
    steps.push(this.gravity(this.snapshot()));
    this.cascade(steps, null);
    return steps;
  }

  /** Краски: перекрасить фигуру. Перекрас может сразу создать матч — каскад запустится. */
  paintPiece(r: number, c: number, color: number): Step[] {
    const p = this.grid[r][c];
    if (!p) return [];
    if (p.kind === "star") return this.blastColor({ r, c }, color);
    p.color = color;
    const steps: Step[] = [];
    this.cascade(steps, { r, c });
    return steps;
  }

  /**
   * Телепорт: поменять местами любые две фигуры в ЛЮБЫХ клетках поля.
   * L2+: молнии в точках обмена активируются; L3: звезда в точке обмена взрывается.
   * Если матч не сложился — фигуры просто остаются на новых местах (тактика!).
   */
  teleportSwap(a: Cell, b: Cell, lvl: number): Step[] {
    const pa = this.grid[a.r][a.c];
    const pb = this.grid[b.r][b.c];
    if (!pa || !pb || (a.r === b.r && a.c === b.c)) return [];
    const pre = this.snapshot();
    this.swap(a, b);
    const steps: Step[] = [{ t: "swap", a, b, back: false, grid: pre }];
    const atA = this.grid[a.r][a.c]!;
    const atB = this.grid[b.r][b.c]!;
    if (lvl >= 3 && (atA.kind === "star" || atB.kind === "star")) {
      const starPos = atA.kind === "star" ? a : b;
      const otherPos = starPos === a ? b : a;
      this.starBlast(steps, starPos, this.grid[otherPos.r][otherPos.c]!);
      return steps;
    }
    const boltCells: Cell[] = [];
    if (lvl >= 2) {
      if (isBolt(atA.kind)) boltCells.push(a);
      if (isBolt(atB.kind)) boltCells.push(b);
    }
    if (boltCells.length) {
      this.boltCombo(steps, boltCells);
      return steps;
    }
    this.cascade(steps, b);
    return steps;
  }

  /**
   * Карман: поставить сохранённую фигуру в клетку поля.
   * Фигура, стоявшая там, возвращается (её можно положить обратно в карман).
   */
  pocketPlace(cell: Cell, piece: { color: number; kind: Kind }): { steps: Step[]; displaced: Piece | null } {
    const target = this.grid[cell.r]?.[cell.c];
    if (!target) return { steps: [], displaced: null };
    const displaced = target;
    this.grid[cell.r][cell.c] = mk(piece.color, piece.kind);
    const steps: Step[] = [];
    this.cascade(steps, cell);
    return { steps, displaced };
  }

  // ── обучающие доски (нулевой заход) ───────────────────

  /**
   * Доска для этапа обучения. База — детерминированный узор без матчей
   * ((r*3+c)%6), поверх красится одна заготовка под свап этапа:
   *  0: три в ряд            — свап (2,3)↔(2,4)
   *  1: четыре в ряд (молния) — свап (5,4)↔(4,4)
   *  2: T-форма (двойная)     — свап (5,4)↔(5,5)
   *  3: пять в ряд (звезда)   — свап (8,3)↔(7,3)
   *  4: одиночная звезда в (5,4) — свап с любой соседней фигурой
   *  5: две звезды (5,4) и (5,5) — свап между ними
   */
  loadTutorialStage(stage: number): void {
    const paintSetup = (g: Grid): void => {
      const paint = (r: number, c: number, color: number): void => {
        g[r][c]!.color = color;
      };
      const star = (r: number, c: number): void => {
        g[r][c] = mk(0, "star");
      };
      switch (stage) {
        case 0:
          paint(2, 0, 2);
          paint(2, 1, 0);
          paint(2, 2, 0);
          paint(2, 3, 1);
          paint(2, 4, 0);
          break;
        case 1:
          paint(5, 2, 2);
          paint(5, 3, 2);
          paint(5, 4, 3);
          paint(5, 5, 2);
          paint(4, 4, 2);
          break;
        case 2:
          paint(5, 2, 1);
          paint(5, 3, 1);
          paint(5, 4, 4);
          paint(5, 5, 1);
          paint(4, 4, 1);
          paint(6, 4, 1);
          break;
        case 3:
          paint(8, 1, 4);
          paint(8, 2, 4);
          paint(8, 3, 5);
          paint(8, 4, 4);
          paint(8, 5, 4);
          paint(7, 3, 4);
          break;
        case 4:
          star(5, 4);
          break;
        default:
          star(5, 4);
          star(5, 5);
          break;
      }
    };
    for (let attempt = 0; attempt < 80; attempt++) {
      const g: Grid = Array.from({ length: ROWS }, (_, r) =>
        Array.from({ length: COLS }, (_, c) => mk((r * 3 + c) % NCOLORS))
      );
      paintSetup(g);
      this.grid = g;
      if (this.matchGroups().length === 0 && this.hasMoves()) return;
    }
  }
}
