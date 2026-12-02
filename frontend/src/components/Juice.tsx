import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTilt } from "../hooks/useTilt";
import { readWeb3 } from "../lib/web3";

/** A card that tilts in 3D towards the mouse, with a moving glare. */
export function TiltCard({ className = "", children }: { className?: string; children: ReactNode }) {
  const ref = useTilt<HTMLElement>(5);
  return (
    <section ref={ref} className={`card tilt ${className}`}>
      {children}
    </section>
  );
}

/** ETH amount that counts up/down to its new value instead of jumping. */
export function AnimatedEth({ wei, decimals = 5 }: { wei: bigint | undefined; decimals?: number }) {
  const target = wei === undefined ? undefined : Number(readWeb3.utils.fromWei(wei, "ether"));
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  const [bump, setBump] = useState(0);

  useEffect(() => {
    if (target === undefined) return;
    const start = from.current ?? target;
    if (start === target) {
      setShown(target);
      return;
    }
    if (target > start) setBump((b) => b + 1);
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = Math.min((now - t0) / 700, 1);
      const e = 1 - Math.pow(1 - t, 3);
      const v = start + (target - start) * e;
      setShown(v);
      from.current = v;
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  if (shown === undefined) return <>–</>;
  return (
    <span key={bump} className={bump ? "bump" : ""}>
      {shown.toLocaleString("en-US", { maximumFractionDigits: decimals })}
    </span>
  );
}
