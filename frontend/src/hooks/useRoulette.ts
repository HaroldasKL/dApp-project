import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Web3 } from "web3";
import type { Bet, BetType } from "../lib/roulette";
import {
  DEPLOYMENT,
  HISTORY_BLOCKS,
  IS_LOCAL,
  POLL_MS,
  errorMessage,
  injected,
  readWeb3,
  rouletteContract,
  switchWalletNetwork,
} from "../lib/web3";

export type SpinStatus = "pending" | "resolved" | "refunded";
export type SpinEntry = {
  requestId: string;
  player: string;
  totalStake: bigint;
  bets: Bet[];
  status: SpinStatus;
  result?: number;
  payout?: bigint;
  block: bigint;
  txHash?: string; // the placeBet transaction
  resolveBlock?: bigint;
  resolveTx?: string; // the VRF fulfilment (or refund) transaction
  placedAt?: number; // unix seconds, only known for our own spins
};

export type Outcome = {
  requestId: string;
  result: number;
  payout: bigint;
  stake: bigint;
  resolveBlock?: bigint;
  resolveTx?: string;
};
type WalletKind = "injected" | "dev";

const reader = DEPLOYMENT ? rouletteContract(readWeb3) : null;
const HISTORY_LIMIT = 60;

const toBets = (raw: any[]): Bet[] =>
  raw.map((b) => ({ betType: Number(b.betType) as BetType, value: Number(b.value), amount: BigInt(b.amount) }));

export function useRoulette() {
  const [walletKind, setWalletKind] = useState<WalletKind | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [devAccounts, setDevAccounts] = useState<string[]>([]);
  const [balance, setBalance] = useState<bigint>();
  const [winnings, setWinnings] = useState<bigint>(0n);
  const [bank, setBank] = useState<bigint>();
  const [limits, setLimits] = useState<{ min: bigint; max: bigint }>();
  const [paused, setPaused] = useState(false);
  const [owner, setOwner] = useState<string>();
  const [spins, setSpins] = useState<SpinEntry[]>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busy, setBusy] = useState<null | "confirm" | "withdraw" | "refund">(null);
  const [error, setError] = useState<string | null>(null);
  const [rpcDown, setRpcDown] = useState(false);
  const [latestBlock, setLatestBlock] = useState<bigint>();

  const accountRef = useRef<string | null>(null);
  accountRef.current = account;
  const cursor = useRef<bigint | null>(null);
  const spinMap = useRef(new Map<string, SpinEntry>());

  const wrongNetwork = walletKind === "injected" && walletChainId !== null && walletChainId !== DEPLOYMENT?.chainId;

  // ------------------------------------------------------------------ chain polling

  const refreshAccountData = useCallback(async () => {
    const acc = accountRef.current;
    if (!reader || !acc) return;
    const [bal, win] = await Promise.all([readWeb3.eth.getBalance(acc), reader.methods.winnings(acc).call()]);
    setBalance(BigInt(bal));
    setWinnings(BigInt(win as any));
  }, []);

  const poll = useCallback(async () => {
    if (!reader) return;
    try {
      const latest = BigInt(await readWeb3.eth.getBlockNumber());
      setLatestBlock(latest);
      if (cursor.current === null) {
        const start = IS_LOCAL ? 0n : latest - HISTORY_BLOCKS;
        cursor.current = start > BigInt(DEPLOYMENT!.deployBlock) ? start : BigInt(DEPLOYMENT!.deployBlock);
      }
      if (latest >= cursor.current) {
        const events = await reader.getPastEvents("allEvents", { fromBlock: cursor.current, toBlock: latest });
        cursor.current = latest + 1n;
        const me = accountRef.current?.toLowerCase();
        for (const ev of events) {
          if (typeof ev === "string") continue;
          const v = ev.returnValues as any;
          const id = v.requestId?.toString();
          if (ev.event === "SpinRequested") {
            const prev = spinMap.current.get(id);
            spinMap.current.set(id, {
              ...prev,
              requestId: id,
              player: v.player,
              totalStake: BigInt(v.totalStake),
              bets: toBets(v.bets),
              status: prev?.status ?? "pending",
              block: BigInt(ev.blockNumber ?? 0),
              txHash: ev.transactionHash,
            });
          } else if (ev.event === "SpinResolved" || ev.event === "SpinRefunded") {
            const prev = spinMap.current.get(id);
            if (!prev) continue; // older than our history window
            const wasPending = prev.status === "pending";
            const resolved = ev.event === "SpinResolved";
            const next: SpinEntry = {
              ...prev,
              status: resolved ? "resolved" : "refunded",
              result: resolved ? Number(v.result) : undefined,
              payout: resolved ? BigInt(v.payout) : BigInt(v.amount),
              resolveBlock: BigInt(ev.blockNumber ?? 0),
              resolveTx: ev.transactionHash,
            };
            spinMap.current.set(id, next);
            if (resolved && wasPending && prev.player.toLowerCase() === me) {
              setOutcome({
                requestId: id,
                result: next.result!,
                payout: next.payout!,
                stake: prev.totalStake,
                resolveBlock: next.resolveBlock,
                resolveTx: next.resolveTx,
              });
            }
          }
        }
        if (events.length) {
          const sorted = [...spinMap.current.values()].sort((a, b) => Number(BigInt(b.requestId) - BigInt(a.requestId)));
          if (sorted.length > HISTORY_LIMIT) sorted.slice(HISTORY_LIMIT).forEach((s) => spinMap.current.delete(s.requestId));
          setSpins(sorted.slice(0, HISTORY_LIMIT));
        }
      }
      const [b, min, max, p] = await Promise.all([
        reader.methods.availableBank().call(),
        reader.methods.minBet().call(),
        reader.methods.maxBet().call(),
        reader.methods.paused().call(),
      ]);
      setBank(BigInt(b as any));
      setLimits({ min: BigInt(min as any), max: BigInt(max as any) });
      setPaused(Boolean(p));
      await refreshAccountData();
      setRpcDown(false);
    } catch (e) {
      console.warn("poll failed", e);
      setRpcDown(true);
    }
  }, [refreshAccountData]);

  useEffect(() => {
    if (!reader) return;
    reader.methods
      .owner()
      .call()
      .then((o) => setOwner(String(o)))
      .catch(() => {});
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      await poll();
      if (!stop) timer = setTimeout(loop, POLL_MS);
    };
    loop();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [poll]);

  useEffect(() => {
    refreshAccountData().catch(() => {});
  }, [account, refreshAccountData]);

  // ------------------------------------------------------------------ wallet

  const connect = useCallback(async () => {
    setError(null);
    const eth = injected();
    if (!eth) {
      setError("No wallet found. Install MetaMask to play.");
      return;
    }
    try {
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      setAccount(accounts[0] ?? null);
      setWalletChainId(Number(await eth.request({ method: "eth_chainId" })));
      setWalletKind("injected");
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  /** Local only: the Hardhat node has unlocked test accounts, no wallet needed. */
  const selectDevAccount = useCallback(async (index = 1) => {
    const accounts = await readWeb3.eth.getAccounts();
    setDevAccounts(accounts.slice(1, 6));
    setAccount(accounts[index]);
    setWalletKind("dev");
    setError(null);
  }, []);

  const disconnect = useCallback(() => {
    setWalletKind(null);
    setAccount(null);
    setBalance(undefined);
    setWinnings(0n);
  }, []);

  const switchNetwork = useCallback(async () => {
    const eth = injected();
    if (!eth) return;
    try {
      await switchWalletNetwork(eth);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    const eth = injected();
    if (!eth?.on || walletKind !== "injected") return;
    const onAccounts = (a: string[]) => (a.length ? setAccount(a[0]) : disconnect());
    const onChain = (id: string) => setWalletChainId(Number(id));
    eth.on("accountsChanged", onAccounts);
    eth.on("chainChanged", onChain);
    return () => {
      eth.removeListener?.("accountsChanged", onAccounts);
      eth.removeListener?.("chainChanged", onChain);
    };
  }, [walletKind, disconnect]);

  const writer = useMemo(() => {
    if (!DEPLOYMENT || !walletKind) return null;
    return rouletteContract(walletKind === "dev" ? readWeb3 : new Web3(injected() as any));
  }, [walletKind]);

  // ------------------------------------------------------------------ actions

  const placeBet = useCallback(
    async (bets: Bet[]): Promise<boolean> => {
      if (!writer || !account) return false;
      setError(null);
      setOutcome(null);
      setBusy("confirm");
      try {
        const total = bets.reduce((a, b) => a + b.amount, 0n);
        const receipt = await writer.methods
          .placeBet(bets.map((b) => ({ betType: b.betType, value: b.value, amount: b.amount.toString() })))
          .send({ from: account, value: total.toString() });
        const ev = (receipt.events as any)?.SpinRequested;
        if (ev) {
          const id = ev.returnValues.requestId.toString();
          const prev = spinMap.current.get(id);
          spinMap.current.set(id, {
            requestId: id,
            player: account,
            totalStake: total,
            bets,
            ...prev,
            status: prev?.status ?? "pending",
            block: BigInt(receipt.blockNumber),
            txHash: receipt.transactionHash as string,
            placedAt: Math.floor(Date.now() / 1000),
          });
          setSpins((s) => [spinMap.current.get(id)!, ...s.filter((x) => x.requestId !== id)]);
        }
        refreshAccountData();
        return true;
      } catch (e) {
        setError(errorMessage(e));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [writer, account, refreshAccountData],
  );

  const withdraw = useCallback(async (): Promise<boolean> => {
    if (!writer || !account) return false;
    setError(null);
    setBusy("withdraw");
    try {
      await writer.methods.withdraw().send({ from: account });
      await refreshAccountData();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(null);
    }
  }, [writer, account, refreshAccountData]);

  const refund = useCallback(
    async (requestId: string) => {
      if (!writer || !account) return;
      setError(null);
      setBusy("refund");
      try {
        await writer.methods.refundStuckSpin(requestId).send({ from: account });
        await poll();
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setBusy(null);
      }
    },
    [writer, account, poll],
  );

  const myPending = useMemo(
    () => spins.find((s) => s.status === "pending" && s.player.toLowerCase() === account?.toLowerCase()),
    [spins, account],
  );

  return {
    deployment: DEPLOYMENT,
    account,
    walletKind,
    devAccounts,
    balance,
    winnings,
    bank,
    limits,
    paused,
    owner,
    spins,
    myPending,
    outcome,
    busy,
    error,
    rpcDown,
    latestBlock,
    wrongNetwork,
    connect,
    selectDevAccount,
    disconnect,
    switchNetwork,
    placeBet,
    withdraw,
    refund,
    clearError: () => setError(null),
    clearOutcome: () => setOutcome(null),
  };
}

export type RouletteState = ReturnType<typeof useRoulette>;
