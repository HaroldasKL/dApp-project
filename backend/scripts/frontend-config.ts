// Shared by local-dev.ts and export-abi.ts: writes the ABI and the deployment
// info the React app reads (frontend/src/contracts/*.json).
import { readFile, writeFile, mkdir } from "node:fs/promises";

const DIR = "../frontend/src/contracts";

export type Deployment = { chainId: number; address: string; rpcUrl: string; deployBlock: number; explorer?: string };

export async function writeFrontendConfig(name: "localhost" | "sepolia", deployment: Deployment) {
  const artifact = JSON.parse(await readFile("artifacts/contracts/Roulette.sol/Roulette.json", "utf8"));
  await mkdir(DIR, { recursive: true });
  await writeFile(`${DIR}/Roulette.abi.json`, JSON.stringify(artifact.abi, null, 2) + "\n");

  let all: Record<string, Deployment> = {};
  try {
    all = JSON.parse(await readFile(`${DIR}/deployments.json`, "utf8"));
  } catch {}
  all[name] = deployment;
  await writeFile(`${DIR}/deployments.json`, JSON.stringify(all, null, 2) + "\n");
  console.log(`frontend config updated: ${name} -> ${deployment.address}`);
}
