import { useEffect, useMemo, useRef, useState } from "react";
import { BetTable } from "./components/BetTable";
import { Effects, fx } from "./components/Effects";
import { Hash } from "./components/Hash";
import { useTilt } from "./hooks/useTilt";
import { setTension, sfx, unlock } from "./lib/sound";
import { Header } from "./components/Header";
import { NumberBall, Sidebar } from "./components/Sidebar";
import { Wheel } from "./components/Wheel";
import { useRoulette } from "./hooks/useRoulette";
import { MAX_BETS_PER_SPIN, SPIN_TIMEOUT_SECONDS, betKey, colorOf, multiplier, type Bet, type BetType } from "./lib/roulette";
import { IS_LOCAL, NETWORK_NAME, formatEth, shortRequestId } from "./lib/web3";

const REVEAL_MS = 4300; // matches the wheel's settle animation

/** Step-by-step log of what is happening on-chain. */
function Terminal({ lines }: { lines: [string, React.ReactNode, "live"?][] }) {
  return (
    <ol className="terminal mono">
      {lines.map(([mark, text, live], i) => (
        <li key={i} className={live ? "live" : ""}>
          <span className="mark">{live ? <span className="spinner" /> : mark}</span>
          <span>{text}</span>
        </li>
      ))}
    </ol>
  );
}

export default function App() {
  const g = useRoulette();
  const [chips, setChips] = useState<Map<string, bigint>>(new Map());
  const [lastBets, setLastBets] = useState<Bet[]>([]);
  const [chipIndex, setChipIndex] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const chipValues = useMemo(() => {
    if (!g.limits) return [];
    return [1n, 2n, 5n, 10n].map((m) => g.limits!.min * m).filter((v) => v <= g.limits!.max);
  }, [g.limits]);
  const chipValue = chipValues[Math.min(chipIndex, chipValues.length - 1)];

  const bets: Bet[] = useMemo(
    () =>
      [...chips].map(([key, amount]) => {
        const [t, v] = key.split(":").map(Number);
        return { betType: t as BetType, value: v, amount };
      }),
    [chips],
  );
  const total = bets.reduce((a, b) => a + b.amount, 0n);
  const maxWin = bets.reduce((a, b) => a + b.amount * multiplier(b.betType), 0n);

  // show the result text once the ball has landed
  useEffect(() => {
    if (!g.outcome) return;
    const t = setTimeout(() => setRevealed(g.outcome!.requestId), REVEAL_MS);
    return () => clearTimeout(t);
  }, [g.outcome]);

  useEffect(() => {
    if (!notice) return;
    sfx.error();
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // ------------------------------------------------------------------ game juice

  const stageRef = useTilt<HTMLDivElement>(7);
  const resultRef = useRef<HTMLDivElement>(null);
  const pendingId = g.myPending?.requestId;

  useEffect(() => {
    // browsers only start audio after a user gesture
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  useEffect(() => {
    if (g.error) sfx.error();
  }, [g.error]);

  useEffect(() => {
    if (pendingId) sfx.spin();
    setTension(!!pendingId);
  }, [pendingId]);

  useEffect(() => {
    const o = g.outcome;
    if (!o || revealed !== o.requestId) return;
    if (o.payout > 0n) {
      const big = o.payout >= o.stake * 10n;
      sfx.win(big);
      fx.flash("win");
      const r = resultRef.current?.getBoundingClientRect();
      if (r) fx.burst(r.left + 40, r.top + r.height / 2, big ? 140 : 70);
      if (big) {
        fx.rain();
        fx.shake();
      }
    } else {
      sfx.lose();
      fx.flash("lose");
    }
  }, [revealed, g.outcome]);

  useEffect(() => {
    if (!g.myPending) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [g.myPending]);

  if (!g.deployment) {
    return (
      <div className="setup">
        <h1>No contract configured for “{NETWORK_NAME}”</h1>
        <p>
          Local: start <code>npx hardhat node</code> and <code>npm run local</code> in <code>backend/</code>, then reload.
        </p>
        <p>
          Sepolia: deploy, then run <code>npm run export-abi</code> in <code>backend/</code>.
        </p>
      </div>
    );
  }

  const tableLocked = !g.account || !!g.myPending || g.busy !== null || g.paused || g.wrongNetwork;

  const addChip = (type: BetType, value: number) => {
    if (!chipValue || !g.limits) return;
    const key = betKey(type, value);
    const current = chips.get(key) ?? 0n;
    if (!current && chips.size >= MAX_BETS_PER_SPIN) return setNotice(`Max ${MAX_BETS_PER_SPIN} different bets per spin.`);
    if (current >= g.limits.max) return setNotice(`Max ${formatEth(g.limits.max)} ETH per bet.`);
    let next = current + chipValue;
    if (next > g.limits.max) {
      next = g.limits.max;
      setNotice(`Capped at the table max of ${formatEth(g.limits.max)} ETH.`);
    }
    setChips(new Map(chips).set(key, next));
    sfx.chip(chipIndex);
  };

  const removeChip = (type: BetType, value: number) => {
    const m = new Map(chips);
    if (!m.delete(betKey(type, value))) return;
    setChips(m);
    sfx.remove();
  };

  const spin = async () => {
    if (!bets.length) return;
    const placed = bets;
    if (await g.placeBet(placed)) {
      setLastBets(placed);
      setChips(new Map());
      setRevealed(null);
    }
  };

  const rebet = () => setChips(new Map(lastBets.map((b) => [betKey(b.betType, b.value), b.amount])));

  const outcome = g.outcome;
  const showOutcome = outcome && revealed === outcome.requestId;
  const pendingFor = g.myPending?.placedAt ? Math.floor(now / 1000) - g.myPending.placedAt : 0;

  const oracle = IS_LOCAL ? "local oracle (mock VRF)" : "Chainlink VRF";
  const p = g.myPending;

  let status: React.ReactNode;
  if (!g.account)
    status = (
      <>
        <h2>Bet on-chain. Verify every spin.</h2>
        <p className="lead">
          The winning number comes from Chainlink VRF, delivered with a cryptographic proof and checked by the smart
          contract. Nobody can rig it, not even the house.
        </p>
        {IS_LOCAL && <p className="dim">Local mode: a mock oracle stands in for Chainlink.</p>}
        <p className="dim">Connect a wallet{IS_LOCAL ? " or use a test account" : ""} to play.</p>
      </>
    );
  else if (g.wrongNetwork)
    status = (
      <button className="btn primary" onClick={g.switchNetwork}>
        Switch wallet to {g.deployment.chainId === 31337 ? "Hardhat Local" : "Sepolia"}
      </button>
    );
  else if (g.busy === "confirm") status = <Terminal lines={[["›", "confirm the transaction in your wallet…", "live"]]} />;
  else if (p)
    status = (
      <>
        <Terminal
          lines={[
            ["✓", <>placeBet mined in blk {p.block.toString()} · <Hash kind="tx" value={p.txHash} /></>],
            ["✓", <>vrf request {shortRequestId(p.requestId)} sent</>],
            ["›", <>waiting for {oracle}{pendingFor > 0 ? ` · ${pendingFor}s` : ""}</>, "live"],
          ]}
        />
        {pendingFor > SPIN_TIMEOUT_SECONDS && (
          <button className="btn ghost small" disabled={g.busy !== null} onClick={() => g.refund(p.requestId)}>
            Refund stake
          </button>
        )}
      </>
    );
  else if (outcome && !showOutcome)
    status = <Terminal lines={[["✓", <>randomness fulfilled in blk {outcome.resolveBlock?.toString()}</>], ["›", "ball dropping…", "live"]]} />;
  else if (showOutcome)
    status = (
      <div ref={resultRef} className={`result ${outcome.payout > 0n ? "won" : "lost"}`}>
        {outcome.payout > 0n && <span className="float-gain mono">+{formatEth(outcome.payout)}</span>}
        <NumberBall n={outcome.result} size="lg" />
        <div>
          <strong>
            {outcome.result} <span className="dim">{colorOf(outcome.result)}</span>
          </strong>
          <span className="outcome-line">
            {outcome.payout > 0n ? `+${formatEth(outcome.payout)} ETH won` : `−${formatEth(outcome.stake)} ETH`}
          </span>
          <span className="proof mono">
            req {shortRequestId(outcome.requestId)} · blk {outcome.resolveBlock?.toString()} ·{" "}
            <Hash kind="tx" value={outcome.resolveTx} />
          </span>
        </div>
      </div>
    );
  else status = <Terminal lines={[["›", "select a chip size, place bets on the table, then spin"]]} />;

  return (
    <div className="app">
      <Header g={g} />

      <main className="layout">
        <section className="game">
          <div ref={stageRef} className={`stage ${g.myPending ? "spinning" : ""} ${showOutcome ? "landed" : ""}`}>
            <div className="wheel-3d">
              <Wheel
                spinning={!!g.myPending}
                landOn={outcome ? { key: outcome.requestId, number: outcome.result } : null}
              />
            </div>
            <div className="status">{status}</div>
          </div>

          <div className="card table-card">
            <div className="toolbar">
              <div className="segmented" role="radiogroup" aria-label="Chip size in ETH">
                <span className="seg-label">chip</span>
                {chipValues.map((v, i) => (
                  <button
                    key={v.toString()}
                    role="radio"
                    aria-checked={i === chipIndex}
                    className={`mono ${i === chipIndex ? "active" : ""}`}
                    onClick={() => setChipIndex(i)}
                  >
                    {formatEth(v, 4)}
                  </button>
                ))}
                <span className="seg-label">ETH</span>
              </div>
              <div className="totals">
                <div>
                  <small>stake</small>
                  <b className="mono">{formatEth(total)} ETH</b>
                </div>
                <div>
                  <small>max payout</small>
                  <b className="mono">{formatEth(maxWin)} ETH</b>
                </div>
              </div>
            </div>

            <BetTable
              chips={chips}
              onAdd={addChip}
              onRemove={removeChip}
              disabled={tableLocked}
              lastResult={showOutcome ? outcome.result : null}
            />

            <div className="actions">
              <button className="btn ghost" disabled={!chips.size || tableLocked} onClick={() => setChips(new Map())}>
                Clear
              </button>
              <button className="btn ghost" disabled={!lastBets.length || tableLocked} onClick={rebet}>
                Rebet
              </button>
              <button className="btn primary spin" disabled={!bets.length || tableLocked} onClick={spin}>
                {g.busy === "confirm" ? "Confirm in wallet…" : g.myPending ? "Spinning…" : "Spin"}
              </button>
            </div>
            <p className="hint center">
              click to add · right-click to remove · max {MAX_BETS_PER_SPIN} bets per spin · 0 loses all outside bets
            </p>
          </div>
        </section>

        <Sidebar g={g} />
      </main>

      {(g.error || notice) && (
        <div className={`toast ${g.error ? "error" : ""}`} role="alert" onClick={() => (g.error ? g.clearError() : setNotice(null))}>
          {g.error ?? notice}
        </div>
      )}

      <Effects />

      <footer className="footer mono">
        solidity · hardhat · chainlink vrf v2.5 · react · web3.js — testnet only, no real money
      </footer>
    </div>
  );
}
