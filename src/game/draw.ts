// Отрисовка фигур, молний и звёзд на canvas.
import { GEM_COLORS, VOLT, VOLT_CORE, type Kind } from "./core";

export function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Классическая молния (центр в 0,0, высота = size), путь уже открыт */
function boltPath(ctx: CanvasRenderingContext2D, size: number): void {
  const s = size;
  ctx.beginPath();
  ctx.moveTo(0.14 * s, -0.5 * s);
  ctx.lineTo(-0.2 * s, 0.08 * s);
  ctx.lineTo(0.0 * s, 0.06 * s);
  ctx.lineTo(-0.14 * s, 0.5 * s);
  ctx.lineTo(0.22 * s, -0.1 * s);
  ctx.lineTo(0.0 * s, -0.07 * s);
  ctx.closePath();
}

export function drawBolt(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  angle: number,
  glowAmount: number
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.shadowColor = VOLT;
  ctx.shadowBlur = 10 + 12 * glowAmount;
  boltPath(ctx, size);
  ctx.fillStyle = VOLT_CORE;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1.2, size * 0.05);
  ctx.strokeStyle = "#e0a800";
  ctx.stroke();
  ctx.restore();
}

export function drawStarShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  R: number,
  rot: number
): void {
  const inner = R * 0.44;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? R : inner;
    const a = rot + (Math.PI / 5) * i - Math.PI / 2;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Полная отрисовка фигуры.
 * cx, cy — центр; size — сторона ячейки.
 * animate=false — статичный режим (без мерцания/пульсаций) для настройки «уменьшить мерцание».
 */
export function drawGem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  colorIdx: number,
  kind: Kind,
  timeMs: number,
  seed: number,
  animate: boolean = true
): void {
  const col = GEM_COLORS[colorIdx] ?? GEM_COLORS[0];
  const s = size * 0.84;
  const x = cx - s / 2;
  const y = cy - s / 2;

  if (kind === "star") {
    // звезда: сияющая подложка + золотая звезда + искры
    const pulse = animate ? 0.5 + 0.5 * Math.sin(timeMs * 0.004 + seed) : 0.55;
    const halo = ctx.createRadialGradient(cx, cy, s * 0.1, cx, cy, s * 0.62);
    halo.addColorStop(0, "rgba(255,246,201,0.95)");
    halo.addColorStop(0.55, "rgba(255,214,77,0.55)");
    halo.addColorStop(1, "rgba(255,214,77,0)");
    ctx.save();
    ctx.globalAlpha = 0.55 + 0.3 * pulse;
    ctx.fillStyle = halo;
    ctx.fillRect(cx - s * 0.65, cy - s * 0.65, s * 1.3, s * 1.3);
    ctx.restore();

    const rot = animate ? Math.sin(timeMs * 0.0012 + seed) * 0.18 : 0;
    ctx.save();
    ctx.shadowColor = "#ffd64d";
    ctx.shadowBlur = 12 + 8 * pulse;
    const grad = ctx.createRadialGradient(cx - s * 0.1, cy - s * 0.14, s * 0.04, cx, cy, s * 0.44);
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.45, "#ffe37a");
    grad.addColorStop(1, "#ff9d00");
    drawStarShape(ctx, cx, cy, s * 0.42, rot);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(1.2, s * 0.035);
    ctx.strokeStyle = "#fff6c9";
    ctx.stroke();
    ctx.restore();

    // вращающиеся искры
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.9)";
    ctx.lineWidth = Math.max(1, s * 0.03);
    for (let i = 0; i < 4; i++) {
      const a = animate ? timeMs * 0.0016 + seed + (Math.PI / 2) * i : seed + (Math.PI / 2) * i;
      const rr = animate ? s * 0.5 + Math.sin(timeMs * 0.005 + i + seed) * s * 0.05 : s * 0.5;
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr;
      const l = s * 0.07;
      ctx.beginPath();
      ctx.moveTo(px - l, py);
      ctx.lineTo(px + l, py);
      ctx.moveTo(px, py - l);
      ctx.lineTo(px, py + l);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // корпус-самоцвет
  const body = ctx.createLinearGradient(x, y, x, y + s);
  body.addColorStop(0, col.light);
  body.addColorStop(0.38, col.base);
  body.addColorStop(1, col.dark);
  ctx.save();
  if (kind !== "normal") {
    const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.006 + seed);
    ctx.shadowColor = col.glow;
    ctx.shadowBlur = 8 + 10 * pulse;
  }
  roundedRectPath(ctx, x, y, s, s, s * 0.28);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.restore();

  // грани
  roundedRectPath(ctx, x + 2, y + 2, s - 4, s - 4, s * 0.24);
  ctx.lineWidth = Math.max(1, s * 0.03);
  ctx.strokeStyle = "rgba(255,255,255,0.32)";
  ctx.stroke();

  // блик
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx - s * 0.14, cy - s * 0.2, s * 0.24, s * 0.13, -0.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,255,255,0.3)";
  ctx.fill();
  ctx.restore();

  if (kind === "lineH" || kind === "lineV" || kind === "cross") {
    const pulse = animate ? 0.5 + 0.5 * Math.sin(timeMs * 0.007 + seed) : 0.55;
    if (kind === "cross") {
      drawBolt(ctx, cx, cy, s * 0.72, 0, pulse);
      drawBolt(ctx, cx, cy, s * 0.72, Math.PI / 2, pulse);
    } else if (kind === "lineV") {
      drawBolt(ctx, cx, cy, s * 0.92, 0, pulse);
    } else {
      drawBolt(ctx, cx, cy, s * 0.92, Math.PI / 2, pulse);
    }
  }
}
