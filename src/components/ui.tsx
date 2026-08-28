import { useId } from "react";
import { GEM_COLORS, type Kind } from "../game/core";

const ZAP = "13,2 3,14 12,14 11,22 21,10 12,10";
const STAR = "12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26";

/** Иконка фигуры для легенды меню */
export function GemSVG({ color = 0, kind = "normal", size = 46 }: { color?: number; kind?: Kind; size?: number }) {
  const id = useId();
  const g = GEM_COLORS[color] ?? GEM_COLORS[0];

  if (kind === "star") {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
        <circle cx="24" cy="24" r="18" fill="rgba(255,214,77,0.16)" />
        <circle cx="24" cy="24" r="12" fill="rgba(255,214,77,0.22)" />
        <polygon
          transform="translate(12,12)"
          points={STAR}
          fill="#ffd64d"
          stroke="#fff6c9"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <circle cx="20" cy="20" r="2.4" fill="rgba(255,255,255,0.85)" />
      </svg>
    );
  }

  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={g.light} />
          <stop offset="0.42" stopColor={g.base} />
          <stop offset="1" stopColor={g.dark} />
        </linearGradient>
      </defs>
      <rect x="7" y="7" width="34" height="34" rx="10" fill={`url(#${id})`} />
      <rect x="9.5" y="9.5" width="29" height="29" rx="8" fill="none" stroke="rgba(255,255,255,0.38)" strokeWidth="1.4" />
      <ellipse cx="19" cy="16" rx="7" ry="4" fill="rgba(255,255,255,0.3)" transform="rotate(-22 19 16)" />
      {kind !== "normal" && (
        <g transform="translate(12,12)">
          {(kind === "lineV" || kind === "cross") && (
            <polygon points={ZAP} fill="#fff7cf" stroke="#e0a800" strokeWidth="0.9" strokeLinejoin="round" />
          )}
          {(kind === "lineH" || kind === "cross") && (
            <polygon
              points={ZAP}
              transform="rotate(90 12 12)"
              fill="#fff7cf"
              stroke="#e0a800"
              strokeWidth="0.9"
              strokeLinejoin="round"
            />
          )}
        </g>
      )}
    </svg>
  );
}

export function BoltIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10" />
    </svg>
  );
}

export function KeyCap({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-block font-disp text-[11px] leading-none px-1.5 py-1 bg-[#1c2650] border border-line text-cy rounded-[4px] shadow-[0_2px_0_#0a0f26]">
      {children}
    </span>
  );
}
