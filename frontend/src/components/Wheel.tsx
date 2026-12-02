import { memo, useEffect, useRef } from "react";
import { WHEEL_ORDER, colorOf } from "../lib/roulette";
import { sfx } from "../lib/sound";

const SEG = 360 / 37;
const R_OUT = 200; // outer edge of the pockets
const R_IN = 138; // inner edge of the pockets
const BALL_TRACK = 218; // where the ball races while spinning
const BALL_POCKET = 150; // where the ball rests in a pocket
const SETTLE_MS = 4200;

// flat palette, matches --red / --black / --green in styles.css
const FILL = { red: "#e11d48", black: "#1f1f26", green: "#059669" };

/** Point at `deg` degrees clockwise from 12 o'clock. */
const polar = (r: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return [r * Math.sin(a), -r * Math.cos(a)];
};

function wedge(i: number) {
  const a0 = i * SEG - SEG / 2;
  const a1 = a0 + SEG;
  const [x0, y0] = polar(R_OUT, a0);
  const [x1, y1] = polar(R_OUT, a1);
  const [x2, y2] = polar(R_IN, a1);
  const [x3, y3] = polar(R_IN, a0);
  return `M${x0},${y0} A${R_OUT},${R_OUT} 0 0 1 ${x1},${y1} L${x2},${y2} A${R_IN},${R_IN} 0 0 0 ${x3},${y3} Z`;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const mod = (a: number, n: number) => ((a % n) + n) % n;

type Props = {
  spinning: boolean;
  /** When set, the wheel decelerates and the ball lands on this number. */
  landOn: { key: string; number: number } | null;
};

/** Pure SVG wheel, animated with requestAnimationFrame (no re-renders per frame). */
export const Wheel = memo(function Wheel({ spinning, landOn }: Props) {
  const wheelRef = useRef<SVGGElement>(null);
  const ballRef = useRef<SVGCircleElement>(null);
  const st = useRef({
    wheel: 0,
    ball: 0,
    ballR: BALL_POCKET,
    mode: "idle" as "idle" | "spin" | "settle",
    from: { wheel: 0, ball: 0, ballR: 0 },
    to: { wheel: 0, ball: 0 },
    t0: 0,
    landedKey: "",
    spinning: false,
    pocket: -1, // pocket under the ball, to click once per divider
    rolling: false,
  });

  // mode changes coming from props
  useEffect(() => {
    const s = st.current;
    s.spinning = spinning;
    if (landOn && landOn.key !== s.landedKey) {
      s.pocket = -1;
      s.landedKey = landOn.key;
      const idx = WHEEL_ORDER.indexOf(landOn.number);
      const ballTo = s.ball - 720 - mod(s.ball, 360); // two+ turns, finishing at 12 o'clock
      const base = s.wheel + 3 * 360;
      // pocket idx is at (idx*SEG + wheel) on screen; it must end under the ball
      const wheelTo = base + mod(ballTo - idx * SEG - base, 360);
      s.from = { wheel: s.wheel, ball: s.ball, ballR: s.ballR };
      s.to = { wheel: wheelTo, ball: ballTo };
      s.t0 = performance.now();
      s.mode = "settle";
    } else if (spinning && s.mode !== "settle") {
      s.mode = "spin";
    } else if (!spinning && s.mode === "spin") {
      s.mode = "idle"; // e.g. refunded
    }
    if (s.mode === "spin" && !s.rolling) {
      s.rolling = true;
      sfx.rollStart();
    } else if (s.mode === "idle" && s.rolling) {
      s.rolling = false;
      sfx.rollStop();
    }
  }, [spinning, landOn]);

  useEffect(() => () => sfx.rollStop(), []);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const s = st.current;
      const dt = Math.min(now - last, 50);
      last = now;
      if (s.mode === "spin") {
        s.wheel += dt * 0.12;
        s.ball -= dt * 0.33;
        s.ballR += (BALL_TRACK - s.ballR) * 0.08;
      } else if (s.mode === "settle") {
        const t = Math.min((now - s.t0) / SETTLE_MS, 1);
        const e = easeOut(t);
        s.wheel = s.from.wheel + (s.to.wheel - s.from.wheel) * e;
        s.ball = s.from.ball + (s.to.ball - s.from.ball) * e;
        // ball drops into the pocket during the last part of the spin, bouncing a little
        const drop = Math.max(0, (t - 0.55) / 0.45);
        const bounce = drop > 0 ? Math.abs(Math.sin(drop * Math.PI * 4)) * (1 - drop) * 14 : 0;
        s.ballR = s.from.ballR + (BALL_POCKET - s.from.ballR) * easeOut(drop) + bounce;
        if (drop > 0) {
          if (s.rolling) {
            s.rolling = false;
            sfx.rollStop();
          }
          // click each time the ball crosses a pocket divider: naturally slows down with the wheel
          const pocket = Math.floor(mod(s.ball - s.wheel + SEG / 2, 360) / SEG);
          if (s.pocket !== -1 && pocket !== s.pocket && t < 0.97) sfx.tick();
          s.pocket = pocket;
        }
        if (t >= 1) {
          sfx.land();
          s.mode = s.spinning ? "spin" : "idle"; // a new bet may have started meanwhile
          if (s.mode === "spin") {
            s.rolling = true;
            sfx.rollStart();
          }
        }
      } else {
        s.wheel += dt * 0.006; // idle drift
        s.ball += dt * 0.006; // ball rides along in its pocket
      }
      wheelRef.current?.setAttribute("transform", `rotate(${s.wheel})`);
      const [bx, by] = polar(s.ballR, s.ball);
      ballRef.current?.setAttribute("cx", String(bx));
      ballRef.current?.setAttribute("cy", String(by));
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <svg className="wheel" viewBox="-250 -250 500 500" role="img" aria-label="Roulette wheel">
      <defs>
        <linearGradient id="gAccent" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#22d3ee" />
        </linearGradient>
        <radialGradient id="gHub" cx="0" cy="0" r="140" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#17171d" />
          <stop offset="1" stopColor="#0c0c10" />
        </radialGradient>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* static outer ring with tick marks */}
      <circle r="240" fill="none" stroke="url(#gAccent)" strokeWidth="1.5" opacity="0.7" />
      <circle r="226" fill="#0d0d11" stroke="#25252d" strokeWidth="1" />
      {Array.from({ length: 74 }, (_, i) => {
        const [x0, y0] = polar(i % 2 ? 232 : 228, (i * SEG) / 2);
        const [x1, y1] = polar(238, (i * SEG) / 2);
        return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} stroke="#3a3a44" strokeWidth="1" />;
      })}

      <g ref={wheelRef}>
        {WHEEL_ORDER.map((n, i) => {
          const [tx, ty] = polar(R_OUT - 16, i * SEG);
          return (
            <g key={n}>
              <path d={wedge(i)} fill={FILL[colorOf(n)]} stroke="#0d0d11" strokeWidth="1.5" />
              <text
                x={tx}
                y={ty}
                transform={`rotate(${i * SEG} ${tx} ${ty})`}
                className="wheel-num"
                textAnchor="middle"
                dominantBaseline="central"
              >
                {n}
              </text>
            </g>
          );
        })}
        <circle r={R_IN} fill="url(#gHub)" stroke="#2a2a33" strokeWidth="1" />
        <circle r={R_IN - 24} fill="none" stroke="#24242c" strokeWidth="1" strokeDasharray="2 6" />
        {Array.from({ length: 4 }, (_, i) => {
          const [x, y] = polar(R_IN - 30, i * 90 + 45);
          return <line key={i} x1="0" y1="0" x2={x} y2={y} stroke="#2a2a33" strokeWidth="1" />;
        })}
        <circle r="34" fill="#0d0d11" stroke="url(#gAccent)" strokeWidth="2" />
        <circle r="6" fill="url(#gAccent)" filter="url(#glow)" />
      </g>

      <circle ref={ballRef} r="8" fill="#ffffff" className="ball" filter="url(#glow)" />
    </svg>
  );
});
