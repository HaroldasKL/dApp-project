import { useState } from "react";
import type { RouletteState } from "../hooks/useRoulette";
import { getPrefs, setMusic, setSfx, sfx } from "../lib/sound";
import { IS_LOCAL, NETWORK_LABEL, formatEth, shortAddress } from "../lib/web3";

function SoundToggles() {
  const [prefs, setPrefs] = useState(getPrefs);
  const toggle = (key: "sfx" | "music") => {
    const on = !prefs[key];
    (key === "sfx" ? setSfx : setMusic)(on);
    setPrefs({ ...prefs, [key]: on });
    if (on) setTimeout(() => sfx.ui(), 30);
  };
  return (
    <div className="toggles">
      <button
        className={`icon-btn ${prefs.sfx ? "on" : ""}`}
        aria-pressed={prefs.sfx}
        title={prefs.sfx ? "Mute sound effects" : "Turn on sound effects"}
        onClick={() => toggle("sfx")}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M4 9v6h4l5 4V5L8 9H4z" />
          {prefs.sfx ? <path className="wave" d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" /> : <path className="wave" d="M17 9l5 6M22 9l-5 6" />}
        </svg>
      </button>
      <button
        className={`icon-btn ${prefs.music ? "on" : ""}`}
        aria-pressed={prefs.music}
        title={prefs.music ? "Stop music" : "Play music"}
        onClick={() => toggle("music")}
      >
        <svg viewBox="0 0 24 24" aria-hidden>
          <path d="M9 18V6l11-2v12" className="wave" />
          <circle cx="6.5" cy="18" r="2.5" />
          <circle cx="17.5" cy="16" r="2.5" />
        </svg>
        {prefs.music && (
          <span className="eq" aria-hidden>
            <i />
            <i />
            <i />
          </span>
        )}
      </button>
    </div>
  );
}

export function Header({ g }: { g: RouletteState }) {
  return (
    <header className="header">
      <div className="brand">
        <svg viewBox="0 0 40 40" className="logo" aria-hidden>
          <defs>
            <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#a78bfa" />
              <stop offset="1" stopColor="#22d3ee" />
            </linearGradient>
          </defs>
          <circle cx="20" cy="20" r="17" fill="none" stroke="url(#lg)" strokeWidth="2" />
          <circle cx="20" cy="20" r="9" fill="none" stroke="url(#lg)" strokeWidth="1.5" strokeDasharray="2 3" />
          <circle cx="20" cy="6.5" r="3" fill="#fff" />
        </svg>
        <div>
          <h1>
            chain<span>/</span>roulette
          </h1>
          <p>provably fair · chainlink vrf v2.5</p>
        </div>
      </div>

      <div className="header-right">
        <SoundToggles />
        <span className="pill mono" title="Latest block">
          blk {g.latestBlock?.toString() ?? "…"}
        </span>
        <span className={`pill ${g.rpcDown ? "bad" : "ok"}`} title={g.rpcDown ? "Cannot reach the RPC node" : "Connected"}>
          <i /> {NETWORK_LABEL}
        </span>

        {g.account ? (
          <div className="account">
            {g.walletKind === "dev" && g.devAccounts.length > 0 ? (
              <select
                className="mono"
                value={g.account}
                onChange={(e) => g.selectDevAccount(g.devAccounts.indexOf(e.target.value) + 1)}
                aria-label="Test account"
              >
                {g.devAccounts.map((a, i) => (
                  <option key={a} value={a}>
                    player{i + 1} · {shortAddress(a)}
                  </option>
                ))}
              </select>
            ) : (
              <span className="addr mono">{shortAddress(g.account)}</span>
            )}
            <span className="bal mono">{formatEth(g.balance, 4)} ETH</span>
            <button className="btn ghost small" onClick={g.disconnect}>
              Disconnect
            </button>
          </div>
        ) : (
          <div className="account">
            {IS_LOCAL && (
              <button className="btn ghost" onClick={() => g.selectDevAccount(1)}>
                Use test account
              </button>
            )}
            <button className="btn primary" onClick={g.connect}>
              Connect wallet
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
