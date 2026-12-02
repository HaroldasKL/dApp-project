// Writes abi/Roulette.json (ABI + Sepolia address) and the frontend's Sepolia config.
// Commit abi/Roulette.json; other students only need this file to use the contract.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { writeFrontendConfig } from "./frontend-config.js";

const artifact = JSON.parse(await readFile("artifacts/contracts/Roulette.sol/Roulette.json", "utf8"));
const DEPLOYMENT_DIR = "ignition/deployments/chain-11155111";

let address: string | null = null;
let deployBlock = 0;
try {
  const deployed = JSON.parse(await readFile(`${DEPLOYMENT_DIR}/deployed_addresses.json`, "utf8"));
  address = deployed["RouletteModule#Roulette"] ?? null;
  // the journal holds the receipt of the deployment transaction
  for (const line of (await readFile(`${DEPLOYMENT_DIR}/journal.jsonl`, "utf8")).split("\n")) {
    if (!line.includes('"RouletteModule#Roulette"') || !line.includes("blockNumber")) continue;
    deployBlock = JSON.parse(line).receipt?.blockNumber ?? deployBlock;
  }
} catch {
  console.log("No Sepolia deployment found yet, writing ABI without address.");
}

await mkdir("abi", { recursive: true });
await writeFile("abi/Roulette.json", JSON.stringify({ network: "sepolia", chainId: 11155111, address, abi: artifact.abi }, null, 2) + "\n");
console.log(`abi/Roulette.json written (address: ${address ?? "none"})`);

if (address) {
  await writeFrontendConfig("sepolia", {
    chainId: 11155111,
    address,
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    deployBlock,
    explorer: "https://sepolia.etherscan.io",
  });
}
