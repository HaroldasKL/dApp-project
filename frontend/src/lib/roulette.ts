// Game rules, mirrored from contracts/Roulette.sol so the UI can highlight and preview bets.

export const BetType = {
  Straight: 0,
  Red: 1,
  Black: 2,
  Odd: 3,
  Even: 4,
  Low: 5,
  High: 6,
  Dozen: 7,
  Column: 8,
} as const;
export type BetType = (typeof BetType)[keyof typeof BetType];

export type Bet = { betType: BetType; value: number; amount: bigint };

export const MAX_BETS_PER_SPIN = 10;
export const SPIN_TIMEOUT_SECONDS = 3600;

/** Pocket order on a European wheel, clockwise starting at 0. */
export const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7,
  28, 12, 35, 3, 26,
];

const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
export const isRed = (n: number) => RED.has(n);
export const colorOf = (n: number): "green" | "red" | "black" => (n === 0 ? "green" : isRed(n) ? "red" : "black");

export const multiplier = (t: BetType) => (t === BetType.Straight ? 36n : t === BetType.Dozen || t === BetType.Column ? 3n : 2n);

/** Same logic as Roulette._wins */
export function covers(t: BetType, value: number, n: number): boolean {
  if (t === BetType.Straight) return n === value;
  if (n === 0) return false;
  switch (t) {
    case BetType.Red:
      return isRed(n);
    case BetType.Black:
      return !isRed(n);
    case BetType.Odd:
      return n % 2 === 1;
    case BetType.Even:
      return n % 2 === 0;
    case BetType.Low:
      return n <= 18;
    case BetType.High:
      return n >= 19;
    case BetType.Dozen:
      return Math.floor((n - 1) / 12) === value;
    default:
      return (n - 1) % 3 === value; // Column
  }
}

export const betKey = (t: BetType, value: number) => `${t}:${value}`;

export function betLabel(t: BetType, value: number): string {
  switch (t) {
    case BetType.Straight:
      return `Number ${value}`;
    case BetType.Dozen:
      return ["1st 12", "2nd 12", "3rd 12"][value];
    case BetType.Column:
      return `Column ${value + 1}`;
    default:
      return ["", "Red", "Black", "Odd", "Even", "1-18", "19-36"][t];
  }
}
