import { useEffect, useRef, useState } from "react";

// Visual "juice": confetti bursts, screen flash and shake. Triggered from anywhere via `fx`.

export const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

type Particle = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; size: number; color: string; life: number; shape: 0 | 1 | 2 };
const COLORS = ["#a78bfa", "#22d3ee", "#34d399", "#f472b6", "#ffffff", "#fde68a"];

let particles: Particle[] = [];
let wake: (() => void) | null = null;
let flashListener: ((kind: "win" | "lose") => void) | null = null;

export const fx = {
  /** Confetti from a point on screen (client coordinates). */
  burst(x: number, y: number, amount = 80) {
    if (reducedMotion()) return;
    for (let i = 0; i < amount; i++) {
      const a = Math.random() * Math.PI * 2;
      const speed = 4 + Math.random() * 9;
      particles.push({
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 6,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.4,
        size: 5 + Math.random() * 7,
        color: COLORS[(Math.random() * COLORS.length) | 0],
        life: 1,
        shape: ((Math.random() * 3) | 0) as 0 | 1 | 2,
      });
    }
    wake?.();
  },
  /** Confetti raining from the top of the screen, for big wins. */
  rain(amount = 160) {
    if (reducedMotion()) return;
    for (let i = 0; i < amount; i++) {
      particles.push({
        x: Math.random() * window.innerWidth,
        y: -20 - Math.random() * 400,
        vx: (Math.random() - 0.5) * 3,
        vy: 2 + Math.random() * 4,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        size: 6 + Math.random() * 8,
        color: COLORS[(Math.random() * COLORS.length) | 0],
        life: 1.6,
        shape: ((Math.random() * 3) | 0) as 0 | 1 | 2,
      });
    }
    wake?.();
  },
  shake() {
    if (reducedMotion()) return;
    const el = document.querySelector(".layout");
    el?.classList.remove("shake");
    void (el as HTMLElement | null)?.offsetWidth; // restart the animation
    el?.classList.add("shake");
  },
  flash(kind: "win" | "lose") {
    flashListener?.(kind);
  },
};

export function Effects() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [flash, setFlash] = useState<{ kind: "win" | "lose"; key: number } | null>(null);

  useEffect(() => {
    flashListener = (kind) => setFlash({ kind, key: Date.now() });
    return () => {
      flashListener = null;
    };
  }, []);

  useEffect(() => {
    const cv = canvas.current!;
    const ctx = cv.getContext("2d")!;
    let raf = 0;
    let running = false;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      cv.width = window.innerWidth * dpr;
      cv.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const frame = () => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (const p of particles) {
        p.vy += 0.28; // gravity
        p.vx *= 0.985;
        p.vy *= 0.985;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        p.life -= 0.008;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        // squash on one axis to fake a 3D flip
        const flip = Math.abs(Math.cos(p.rot * 2));
        if (p.shape === 0) ctx.fillRect(-p.size / 2, (-p.size / 4) * flip, p.size, (p.size / 2) * flip);
        else if (p.shape === 1) {
          ctx.beginPath();
          ctx.ellipse(0, 0, p.size / 2.5, (p.size / 2.5) * flip + 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
        } else {
          // tiny ETH diamond
          ctx.beginPath();
          ctx.moveTo(0, -p.size / 1.6);
          ctx.lineTo((p.size / 2.6) * flip, 0);
          ctx.lineTo(0, p.size / 1.6);
          ctx.lineTo((-p.size / 2.6) * flip, 0);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
      particles = particles.filter((p) => p.life > 0 && p.y < window.innerHeight + 40);
      if (particles.length) raf = requestAnimationFrame(frame);
      else {
        running = false;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    };

    wake = () => {
      if (running) return;
      running = true;
      raf = requestAnimationFrame(frame);
    };
    return () => {
      wake = null;
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, []);

  return (
    <>
      <canvas ref={canvas} className="fx-canvas" aria-hidden />
      {flash && <div key={flash.key} className={`fx-flash ${flash.kind}`} aria-hidden onAnimationEnd={() => setFlash(null)} />}
    </>
  );
}
