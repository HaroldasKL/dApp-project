import { Web3 } from "web3";
import abi from "../contracts/Roulette.abi.json";
import deployments from "../contracts/deployments.json";

export type Deployment = { chainId: number; address: string; rpcUrl: string; deployBlock: number; explorer?: string };

export const NETWORK_NAME = (import.meta.env.VITE_NETWORK as string) || "localhost";
export const DEPLOYMENT = (deployments as Record<string, Deployment | undefined>)[NETWORK_NAME];

export const NETWORK_LABEL = NETWORK_NAME === "sepolia" ? "Sepolia" : "Hardhat Local";
export const IS_LOCAL = NETWORK_NAME === "localhost";
/** How often we ask the chain for new events. */
export const POLL_MS = IS_LOCAL ? 1500 : 6000;
/** On Sepolia only look this far back for the history, public RPCs limit log queries. */
export const HISTORY_BLOCKS = 5000n;

export const ROULETTE_ABI = abi;

/** Read-only connection straight to the RPC node: works without a wallet. */
export const readWeb3 = new Web3(DEPLOYMENT?.rpcUrl ?? "http://127.0.0.1:8545");

export function rouletteContract(web3: Web3) {
  return new web3.eth.Contract(abi, DEPLOYMENT!.address);
}

export type EthereumProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, cb: (...args: any[]) => void) => void;
  removeListener?: (event: string, cb: (...args: any[]) => void) => void;
};

export const injected = (): EthereumProvider | undefined => (window as any).ethereum;

/** Ask the wallet to switch to the game's network, adding it first if it does not know it. */
export async function switchWalletNetwork(provider: EthereumProvider) {
  const chainId = "0x" + DEPLOYMENT!.chainId.toString(16);
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  } catch (e: any) {
    if (e?.code !== 4902) throw e;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: NETWORK_LABEL,
          rpcUrls: [DEPLOYMENT!.rpcUrl],
          nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
          blockExplorerUrls: DEPLOYMENT!.explorer ? [DEPLOYMENT!.explorer] : undefined,
        },
      ],
    });
  }
}

const FRIENDLY_ERRORS: Record<string, string> = {
  GamePaused: "The table is paused by the house.",
  WrongBetCount: "Place between 1 and 10 chips.",
  BetOutOfLimits: "A chip is outside the table limits.",
  InvalidBetValue: "Invalid bet.",
  StakeMismatch: "Sent amount does not match your chips.",
  BankTooSmall: "The house bank cannot cover this bet. Try a smaller one.",
  SpinNotPending: "This spin is no longer pending.",
  NotYourSpin: "That is not your spin.",
  TooEarlyForRefund: "Refund is possible 1 hour after the spin.",
  NothingToWithdraw: "Nothing to withdraw.",
};

/** Turns web3.js / wallet errors into one readable line. */
export function errorMessage(e: any): string {
  const name = e?.cause?.errorName ?? e?.innerError?.errorName ?? e?.data?.errorName;
  if (name && FRIENDLY_ERRORS[name]) return FRIENDLY_ERRORS[name];
  if (e?.code === 4001 || e?.cause?.code === 4001 || /user (rejected|denied)/i.test(e?.message ?? "")) {
    return "Transaction rejected in wallet.";
  }
  if (e?.code === 4100 || e?.cause?.code === 4100 || /not been authorized by the user/i.test(e?.message ?? e?.cause?.message ?? "")) {
    return "MetaMask hasn't allowed this site to use this account on this network. In MetaMask, open the site connection for localhost:5173, tick this account and network (or disconnect), then click Connect wallet again.";
  }
  if (/insufficient funds/i.test(JSON.stringify(e?.cause ?? e?.message ?? ""))) return "Not enough ETH in your wallet.";
  return e?.cause?.message ?? e?.innerError?.message ?? e?.message ?? String(e);
}

export function formatEth(wei: bigint | undefined, maxDecimals = 5): string {
  if (wei === undefined) return "–";
  const eth = Number(readWeb3.utils.fromWei(wei, "ether"));
  return eth.toLocaleString("en-US", { maximumFractionDigits: maxDecimals });
}

export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const shortHash = (h?: string) => (h ? `${h.slice(0, 8)}…${h.slice(-4)}` : "–");

/** VRF request ids are 256-bit numbers on Sepolia (1, 2, 3… locally). */
export function shortRequestId(id: string) {
  if (id.length <= 8) return `#${id}`;
  const hex = BigInt(id).toString(16);
  return `0x${hex.slice(0, 6)}…${hex.slice(-4)}`;
}

/** Explorer link for a tx or address, or undefined on the local chain. */
export const explorerUrl = (kind: "tx" | "address", value?: string) =>
  DEPLOYMENT?.explorer && value ? `${DEPLOYMENT.explorer}/${kind}/${value}` : undefined;
