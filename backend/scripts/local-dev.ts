// Local playground: deploys Chainlink's VRF mock + Roulette to a running `npx hardhat node`,
// writes the frontend config, then acts as the Chainlink oracle: every spin request is
// answered with a random number after a short delay, like VRF does on Sepolia.
//
//   terminal 1: npx hardhat node
//   terminal 2: npm run local
import { randomBytes } from "node:crypto";
import { network } from "hardhat";
import { writeFrontendConfig } from "./frontend-config.js";

const ORACLE_DELAY_MS = 3000; // pretend to wait for block confirmations

const { ethers } = await network.create();
const [house] = await ethers.getSigners();

const coordinator = await ethers.deployContract("VRFCoordinatorV2_5Mock", [10n ** 15n, 10n ** 9n, 4n * 10n ** 15n]);
await coordinator.waitForDeployment();
const subReceipt = await (await coordinator.createSubscription()).wait();
const subId = coordinator.interface.parseLog(subReceipt!.logs[0])!.args.subId;
await (await coordinator.fundSubscription(subId, ethers.parseEther("1000"))).wait();

const roulette = await ethers.deployContract("Roulette", [
  await coordinator.getAddress(),
  "0x" + "00".repeat(32), // the mock ignores the key hash
  subId,
  false,
  ethers.parseEther("0.0001"),
  ethers.parseEther("0.001"),
]);
await roulette.waitForDeployment();
const rouletteAddress = await roulette.getAddress();
await (await coordinator.addConsumer(subId, rouletteAddress)).wait();
await (await roulette.fundHouse({ value: ethers.parseEther("5") })).wait();

const deployBlock = await ethers.provider.getBlockNumber();
await writeFrontendConfig("localhost", {
  chainId: 31337,
  address: rouletteAddress,
  rpcUrl: "http://127.0.0.1:8545",
  deployBlock: 0,
});

console.log(`
Roulette      ${rouletteAddress}
VRF mock      ${await coordinator.getAddress()}
House bank    5 ETH (owner ${house.address})
Bets          0.0001 - 0.001 ETH

Acting as Chainlink VRF now. Spins are answered ${ORACLE_DELAY_MS / 1000}s after they are placed. Ctrl+C to stop.
`);

let fromBlock = deployBlock;
const answered = new Set<bigint>();
for (;;) {
  const latest = await ethers.provider.getBlockNumber();
  if (latest >= fromBlock) {
    const requests = await coordinator.queryFilter(coordinator.filters.RandomWordsRequested(), fromBlock, latest);
    fromBlock = latest + 1;
    for (const req of requests) {
      const requestId = req.args.requestId;
      if (answered.has(requestId)) continue;
      answered.add(requestId);
      setTimeout(async () => {
        try {
          const word = BigInt("0x" + randomBytes(32).toString("hex"));
          await (await coordinator.fulfillRandomWordsWithOverride(requestId, rouletteAddress, [word])).wait();
          const spin = await roulette.getSpin(requestId);
          console.log(
            `spin ${requestId}: ball on ${spin.result}, player ${spin.player.slice(0, 8)}… ` +
              `staked ${ethers.formatEther(spin.totalStake)} ETH, payout ${ethers.formatEther(spin.payout)} ETH`,
          );
        } catch (e) {
          console.error(`spin ${requestId} failed:`, e);
        }
      }, ORACLE_DELAY_MS);
    }
  }
  await new Promise((r) => setTimeout(r, 1000));
}
