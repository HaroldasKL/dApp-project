// Owner only: changes the gas Chainlink VRF may use for the callback, keeping the rest of the VRF config.
//   CALLBACK_GAS=600000 npx hardhat run scripts/set-callback-gas.ts --network sepolia
// Why: a winning spin writes new storage (payout, winnings, total owed), which costs far more gas
// on Sepolia than on the local Hardhat chain; 300k was not enough for a win.
import { readFile } from "node:fs/promises";
import { network } from "hardhat";

const gas = BigInt(process.env.CALLBACK_GAS ?? "600000");
if (gas < 100_000n || gas > 2_500_000n) throw new Error("CALLBACK_GAS must be between 100000 and 2500000 (coordinator max)");

const { ethers } = await network.create();
const { address } = JSON.parse(await readFile("abi/Roulette.json", "utf8"));
const roulette = await ethers.getContractAt("Roulette", address);

const [keyHash, subId, oldGas, confirmations, native] = await Promise.all([
  roulette.keyHash(),
  roulette.subscriptionId(),
  roulette.callbackGasLimit(),
  roulette.requestConfirmations(),
  roulette.nativePayment(),
]);
console.log(`callbackGasLimit ${oldGas} -> ${gas}`);
const receipt = await (await roulette.setVrfConfig(keyHash, subId, gas, confirmations, native)).wait();
// not re-read here: public RPCs are load-balanced and may still return the old value for a few seconds
console.log(`done in tx ${receipt!.hash}`);
