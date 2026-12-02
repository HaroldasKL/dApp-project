// End-to-end check on Sepolia: bets 0.0001 ETH on red and waits for Chainlink VRF to answer.
//   npx hardhat run scripts/spin.ts --network sepolia
import { readFile } from "node:fs/promises";
import { network } from "hardhat";

const { ethers } = await network.create();
const { address } = JSON.parse(await readFile("abi/Roulette.json", "utf8"));
if (!address) throw new Error("No address in abi/Roulette.json. Deploy, then run npm run export-abi.");

const roulette = await ethers.getContractAt("Roulette", address);
const amount = await roulette.minBet();
const RED = 1;

console.log(`Betting ${ethers.formatEther(amount)} ETH on red at ${address} ...`);
const receipt = await (await roulette.placeBet([{ betType: RED, value: 0, amount }], { value: amount })).wait();
const requested = receipt!.logs.map((l) => roulette.interface.parseLog(l)).find((e) => e?.name === "SpinRequested");
const requestId = requested!.args.requestId;
console.log(`Spin requested, id ${requestId}. Waiting for Chainlink VRF (usually 1-2 minutes) ...`);

for (;;) {
  const spin = await roulette.getSpin(requestId);
  if (spin.status === 2n) {
    const color = spin.result === 0n ? "green" : (await roulette.isRed(spin.result)) ? "red" : "black";
    console.log(`Ball landed on ${spin.result} (${color}). Payout: ${ethers.formatEther(spin.payout)} ETH`);
    console.log(`Your withdrawable winnings: ${ethers.formatEther(await roulette.winnings(receipt!.from))} ETH`);
    break;
  }
  await new Promise((r) => setTimeout(r, 10_000));
  process.stdout.write(".");
}
