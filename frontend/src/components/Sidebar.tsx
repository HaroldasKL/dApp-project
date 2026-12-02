import { useRef } from "react";
import type { RouletteState } from "../hooks/useRoulette";
import { sfx } from "../lib/sound";
import { fx } from "./Effects";
import { AnimatedEth, TiltCard } from "./Juice";
import { betLabel, colorOf } from "../lib/roulette";
import { formatEth, shortAddress, shortRequestId } from "../lib/web3";
import { Hash } from "./Hash";

export function NumberBall({ n, size = "md" }: { n: number; size?: "sm" | "md" | "lg" }) {
  return <span className={`nball ${colorOf(n)} ${size}`}>{n}</span>;
}

export function Sidebar({ g }: { g: RouletteState }) {
  const me = g.account?.toLowerCase();
  const recent = g.spins.filter((s) => s.status === "resolved").slice(0, 16);
  const claimRef = useRef<HTMLButtonElement>(null);

  const claim = async () => {
    if (!(await g.withdraw())) return;
    sfx.claim();
    const r = claimRef.current?.getBoundingClientRect();
    if (r) fx.burst(r.left + r.width / 2, r.top, 50);
  };

  return (
    <aside className="sidebar">
      <TiltCard>
        <h3>Winnings</h3>
        <div className="big mono">
          <AnimatedEth wei={g.winnings} /> <small>ETH</small>
        </div>
        <button
          ref={claimRef}
          className="btn primary wide"
          disabled={!g.account || g.winnings === 0n || g.busy !== null || g.wrongNetwork}
          onClick={claim}
        >
          {g.busy === "withdraw" ? "Claiming…" : "Claim to wallet"}
        </button>
        <p className="hint">Held by the contract until you claim. Nobody else can touch it.</p>
      </TiltCard>

      <TiltCard>
        <h3>Contract</h3>
        <dl className="stats">
          <dt>address</dt>
          <dd>{g.deployment && <Hash kind="address" value={g.deployment.address} />}</dd>
          <dt>house bank</dt>
          <dd className="mono">
            <AnimatedEth wei={g.bank} decimals={4} /> ETH
          </dd>
          <dt>chip range</dt>
          <dd className="mono">
            {formatEth(g.limits?.min)}–{formatEth(g.limits?.max)}
          </dd>
          {g.owner && (
            <>
              <dt>owner</dt>
              <dd>
                <Hash kind="address" value={g.owner} />
              </dd>
            </>
          )}
          <dt>randomness</dt>
          <dd className="mono">chainlink vrf</dd>
        </dl>
        {g.paused && <p className="warn">Table paused by the owner.</p>}
      </TiltCard>

      <TiltCard>
        <h3>Last numbers</h3>
        <div className="recent">
          {recent.length ? (
            recent.map((s) => <NumberBall key={s.requestId} n={s.result!} size="sm" />)
          ) : (
            <p className="hint">No spins yet.</p>
          )}
        </div>
      </TiltCard>

      <TiltCard className="feed">
        <h3>
          Event log <span className="live-dot" title="live" />
        </h3>
        <ul>
          {g.spins.slice(0, 25).map((s) => {
            const mine = s.player.toLowerCase() === me;
            const won = s.status === "resolved" && (s.payout ?? 0n) > 0n;
            return (
              <li key={s.requestId} className={mine ? "mine" : ""}>
                <div className="row">
                  <span className="mono who">{mine ? "you" : shortAddress(s.player)}</span>
                  <span className="what">
                    {s.status === "pending" && (
                      <>
                        <span className="spinner" /> <span className="mono dim">awaiting vrf</span>
                      </>
                    )}
                    {s.status === "refunded" && <span className="tag">refunded</span>}
                    {s.status === "resolved" && (
                      <>
                        <NumberBall n={s.result!} size="sm" />
                        <span className={`mono ${won ? "win" : "lose"}`}>
                          {won ? `+${formatEth(s.payout)}` : `−${formatEth(s.totalStake)}`}
                        </span>
                      </>
                    )}
                  </span>
                </div>
                <div className="row meta mono">
                  <span title={s.bets.map((b) => betLabel(b.betType, b.value)).join(", ")}>
                    req {shortRequestId(s.requestId)} · {s.bets.length} bet{s.bets.length > 1 ? "s" : ""}
                  </span>
                  <span>
                    blk {s.block.toString()}
                    {s.resolveBlock !== undefined && ` → ${s.resolveBlock.toString()}`}
                  </span>
                </div>
              </li>
            );
          })}
          {!g.spins.length && <li className="hint">Waiting for the first SpinRequested event…</li>}
        </ul>
      </TiltCard>
    </aside>
  );
}
