import { explorerUrl, shortAddress, shortHash } from "../lib/web3";

/** A tx hash or address in monospace, linked to the explorer on Sepolia. */
export function Hash({ kind, value, label }: { kind: "tx" | "address"; value?: string; label?: string }) {
  const text = label ?? (kind === "address" && value ? shortAddress(value) : shortHash(value));
  const url = explorerUrl(kind, value);
  return url ? (
    <a className="mono link" href={url} target="_blank" rel="noreferrer" title={value}>
      {text} ↗
    </a>
  ) : (
    <span className="mono" title={value}>
      {text}
    </span>
  );
}
