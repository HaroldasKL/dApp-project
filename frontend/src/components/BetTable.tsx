import { useState } from "react";
import { BetType, betKey, betLabel, colorOf, covers } from "../lib/roulette";
import { formatEth } from "../lib/web3";

type Cell = { type: BetType; value: number; label: string; className: string; style: React.CSSProperties };

// 14 grid columns: zero | 12 number columns | "2:1"
const CELLS: Cell[] = (() => {
  const cells: Cell[] = [
    { type: BetType.Straight, value: 0, label: "0", className: "num green zero", style: { gridColumn: 1, gridRow: "1 / 4" } },
  ];
  for (let n = 1; n <= 36; n++) {
    cells.push({
      type: BetType.Straight,
      value: n,
      label: String(n),
      className: `num ${colorOf(n)}`,
      style: { gridColumn: Math.ceil(n / 3) + 1, gridRow: 3 - ((n - 1) % 3) },
    });
  }
  for (let c = 0; c < 3; c++) {
    cells.push({ type: BetType.Column, value: c, label: "2:1", className: "outside col", style: { gridColumn: 14, gridRow: 3 - c } });
  }
  for (let d = 0; d < 3; d++) {
    cells.push({
      type: BetType.Dozen,
      value: d,
      label: betLabel(BetType.Dozen, d),
      className: "outside",
      style: { gridColumn: `${2 + d * 4} / span 4`, gridRow: 4 },
    });
  }
  const outside: [BetType, string][] = [
    [BetType.Low, "1–18"],
    [BetType.Even, "EVEN"],
    [BetType.Red, "RED"],
    [BetType.Black, "BLACK"],
    [BetType.Odd, "ODD"],
    [BetType.High, "19–36"],
  ];
  outside.forEach(([type, label], i) =>
    cells.push({
      type,
      value: 0,
      label,
      className: "outside",
      style: { gridColumn: `${2 + i * 2} / span 2`, gridRow: 5 },
    }),
  );
  return cells;
})();

type Props = {
  chips: Map<string, bigint>;
  onAdd: (type: BetType, value: number) => void;
  onRemove: (type: BetType, value: number) => void;
  disabled: boolean;
  lastResult: number | null;
};

export function BetTable({ chips, onAdd, onRemove, disabled, lastResult }: Props) {
  const [hover, setHover] = useState<{ type: BetType; value: number } | null>(null);

  return (
    <div className="table-scroll">
      <div className={`bet-table ${disabled ? "disabled" : ""}`} onMouseLeave={() => setHover(null)}>
        {CELLS.map((c) => {
          const key = betKey(c.type, c.value);
          const amount = chips.get(key);
          const isNum = c.type === BetType.Straight;
          const highlighted = !disabled && hover && isNum && covers(hover.type, hover.value, c.value);
          const winner = isNum && lastResult === c.value;
          return (
            <button
              key={key}
              type="button"
              className={`cell ${c.className} ${highlighted ? "hl" : ""} ${winner ? "winner" : ""}`}
              style={c.style}
              disabled={disabled}
              title={`${betLabel(c.type, c.value)} · right-click to remove`}
              onMouseEnter={() => setHover({ type: c.type, value: c.value })}
              onClick={() => onAdd(c.type, c.value)}
              onContextMenu={(e) => {
                e.preventDefault();
                onRemove(c.type, c.value);
              }}
            >
              <span className="cell-label">
                {(c.type === BetType.Red || c.type === BetType.Black) && (
                  <i className={`dot ${c.type === BetType.Red ? "red" : "black"}`} />
                )}
                {c.label}
              </span>
              {isNum && <i className={`dot ${colorOf(c.value)}`} />}
              {amount ? <span className="stake">{formatEth(amount, 4).replace(/^0\./, ".")}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
