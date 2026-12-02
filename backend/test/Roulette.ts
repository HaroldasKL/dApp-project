import { expect } from "chai";
import { network } from "hardhat";

const { ethers, networkHelpers } = await network.create();

// Mirrors the BetType enum in Roulette.sol
const T = { Straight: 0, Red: 1, Black: 2, Odd: 3, Even: 4, Low: 5, High: 6, Dozen: 7, Column: 8 } as const;
const RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
const KEY_HASH = "0x" + "ab".repeat(32);
const MIN = ethers.parseEther("0.0001");
const MAX = ethers.parseEther("0.01");
const BET = ethers.parseEther("0.001");

type Bet = { betType: number; value: number; amount: bigint };
const bet = (betType: number, value = 0, amount = BET): Bet => ({ betType, value, amount });
const sum = (bets: Bet[]) => bets.reduce((a, b) => a + b.amount, 0n);

async function deploy() {
  const [owner, player, other] = await ethers.getSigners();

  // baseFee, gasPrice, weiPerUnitLink: only matter for how much "LINK" a fulfilment costs
  const coordinator = await ethers.deployContract("VRFCoordinatorV2_5Mock", [10n ** 15n, 10n ** 9n, 4n * 10n ** 15n]);
  await coordinator.createSubscription();
  const [created] = await coordinator.queryFilter(coordinator.filters.SubscriptionCreated());
  const subId = created.args.subId;
  await coordinator.fundSubscription(subId, ethers.parseEther("100"));

  const roulette = await ethers.deployContract("Roulette", [
    await coordinator.getAddress(),
    KEY_HASH,
    subId,
    false,
    MIN,
    MAX,
  ]);
  await coordinator.addConsumer(subId, await roulette.getAddress());
  await roulette.fundHouse({ value: ethers.parseEther("1") });

  return { roulette, coordinator, owner, player, other, subId };
}

/** Places a bet and returns the VRF request id. */
async function spin(roulette: any, player: any, bets: Bet[]) {
  const tx = await roulette.connect(player).placeBet(bets, { value: sum(bets) });
  const receipt = await tx.wait();
  for (const log of receipt.logs) {
    const parsed = roulette.interface.parseLog(log);
    if (parsed?.name === "SpinRequested") return parsed.args.requestId as bigint;
  }
  throw new Error("no SpinRequested event");
}

/** Lets the mock coordinator answer with a random word that lands on `result`. */
async function land(coordinator: any, roulette: any, requestId: bigint, result: number) {
  return coordinator.fulfillRandomWordsWithOverride(requestId, await roulette.getAddress(), [BigInt(result) + 37n * 1000n]);
}

describe("Roulette", function () {
  describe("deployment", function () {
    it("stores the VRF config and limits", async function () {
      const { roulette, owner, subId } = await networkHelpers.loadFixture(deploy);
      expect(await roulette.owner()).to.equal(owner.address);
      expect(await roulette.keyHash()).to.equal(KEY_HASH);
      expect(await roulette.subscriptionId()).to.equal(subId);
      expect(await roulette.minBet()).to.equal(MIN);
      expect(await roulette.maxBet()).to.equal(MAX);
      expect(await roulette.availableBank()).to.equal(ethers.parseEther("1"));
    });

    it("knows the red numbers", async function () {
      const { roulette } = await networkHelpers.loadFixture(deploy);
      for (let n = 0; n <= 36; n++) expect(await roulette.isRed(n)).to.equal(RED.includes(n), `number ${n}`);
    });
  });

  describe("payouts", function () {
    // [description, bet, winning number, expected return (stake included) as multiple of BET]
    const cases: [string, Bet, number, bigint][] = [
      ["straight 17 hits", bet(T.Straight, 17), 17, 36n],
      ["straight 17 misses", bet(T.Straight, 17), 18, 0n],
      ["straight 0 hits", bet(T.Straight, 0), 0, 36n],
      ["red on 1", bet(T.Red), 1, 2n],
      ["red on 2", bet(T.Red), 2, 0n],
      ["black on 2", bet(T.Black), 2, 2n],
      ["black on 0", bet(T.Black), 0, 0n],
      ["odd on 35", bet(T.Odd), 35, 2n],
      ["even on 36", bet(T.Even), 36, 2n],
      ["even on 0", bet(T.Even), 0, 0n],
      ["low on 18", bet(T.Low), 18, 2n],
      ["low on 19", bet(T.Low), 19, 0n],
      ["high on 19", bet(T.High), 19, 2n],
      ["dozen 0 on 12", bet(T.Dozen, 0), 12, 3n],
      ["dozen 1 on 13", bet(T.Dozen, 1), 13, 3n],
      ["dozen 2 on 24", bet(T.Dozen, 2), 24, 0n],
      ["column 0 on 34", bet(T.Column, 0), 34, 3n],
      ["column 2 on 36", bet(T.Column, 2), 36, 3n],
      ["column 1 on 36", bet(T.Column, 1), 36, 0n],
    ];

    for (const [name, b, result, mult] of cases) {
      it(name, async function () {
        const { roulette, coordinator, player } = await networkHelpers.loadFixture(deploy);
        const id = await spin(roulette, player, [b]);
        await expect(land(coordinator, roulette, id, result))
          .to.emit(roulette, "SpinResolved")
          .withArgs(id, player.address, result, BET * mult);
        expect(await roulette.winnings(player.address)).to.equal(BET * mult);
      });
    }

    it("pays every winning chip of a multi-chip spin", async function () {
      const { roulette, coordinator, player } = await networkHelpers.loadFixture(deploy);
      const bets = [bet(T.Red), bet(T.Straight, 7), bet(T.Dozen, 0), bet(T.Even), bet(T.Black)];
      const id = await spin(roulette, player, bets);
      await land(coordinator, roulette, id, 7); // 7: red, odd, first dozen
      expect(await roulette.winnings(player.address)).to.equal(BET * (2n + 36n + 3n));

      const s = await roulette.getSpin(id);
      expect(s.status).to.equal(2n); // Resolved
      expect(s.result).to.equal(7n);
      expect(s.bets.length).to.equal(5);
    });

    it("resolves a full table (10 chips) within the callback gas limit", async function () {
      const { roulette, coordinator, player } = await networkHelpers.loadFixture(deploy);
      const bets = Array.from({ length: 10 }, (_, i) => bet(T.Straight, i + 1));
      const id = await spin(roulette, player, bets);
      await expect(land(coordinator, roulette, id, 3)).to.emit(roulette, "SpinResolved");
    });
  });

  describe("bet validation", function () {
    it("rejects an empty or oversized table", async function () {
      const { roulette, player } = await networkHelpers.loadFixture(deploy);
      await expect(roulette.connect(player).placeBet([])).to.be.revertedWithCustomError(roulette, "WrongBetCount");
      const eleven = Array.from({ length: 11 }, () => bet(T.Red));
      await expect(roulette.connect(player).placeBet(eleven, { value: sum(eleven) })).to.be.revertedWithCustomError(
        roulette,
        "WrongBetCount",
      );
    });

    it("enforces min and max bet", async function () {
      const { roulette, player } = await networkHelpers.loadFixture(deploy);
      for (const amount of [MIN - 1n, MAX + 1n]) {
        await expect(roulette.connect(player).placeBet([bet(T.Red, 0, amount)], { value: amount }))
          .to.be.revertedWithCustomError(roulette, "BetOutOfLimits")
          .withArgs(0);
      }
    });

    it("rejects invalid bet values", async function () {
      const { roulette, player } = await networkHelpers.loadFixture(deploy);
      for (const b of [bet(T.Straight, 37), bet(T.Dozen, 3), bet(T.Column, 3), bet(T.Red, 1)]) {
        await expect(roulette.connect(player).placeBet([b], { value: BET }))
          .to.be.revertedWithCustomError(roulette, "InvalidBetValue")
          .withArgs(0);
      }
    });

    it("requires msg.value to match the chips", async function () {
      const { roulette, player } = await networkHelpers.loadFixture(deploy);
      await expect(roulette.connect(player).placeBet([bet(T.Red)], { value: BET - 1n }))
        .to.be.revertedWithCustomError(roulette, "StakeMismatch")
        .withArgs(BET - 1n, BET);
    });

    it("refuses bets when paused", async function () {
      const { roulette, player } = await networkHelpers.loadFixture(deploy);
      await roulette.setPaused(true);
      await expect(roulette.connect(player).placeBet([bet(T.Red)], { value: BET })).to.be.revertedWithCustomError(
        roulette,
        "GamePaused",
      );
    });
  });

  describe("bank safety", function () {
    it("reserves the worst-case payout of a pending spin", async function () {
      const { roulette, player } = await networkHelpers.loadFixture(deploy);
      await spin(roulette, player, [bet(T.Straight, 5)]);
      expect(await roulette.lockedForSpins()).to.equal(BET * 36n);
      // bank was 1 ETH, + stake received, - worst case reserved
      expect(await roulette.availableBank()).to.equal(ethers.parseEther("1") + BET - BET * 36n);
    });

    it("refuses a bet the bank could not pay", async function () {
      const { roulette, owner, player } = await networkHelpers.loadFixture(deploy);
      await roulette.connect(owner).withdrawHouse(ethers.parseEther("1"));
      await expect(roulette.connect(player).placeBet([bet(T.Straight, 5)], { value: BET })).to.be.revertedWithCustomError(
        roulette,
        "BankTooSmall",
      );
    });

    it("never lets the owner withdraw money reserved for players", async function () {
      const { roulette, coordinator, owner, player } = await networkHelpers.loadFixture(deploy);
      const id = await spin(roulette, player, [bet(T.Straight, 5)]);
      await land(coordinator, roulette, id, 5);
      const available = await roulette.availableBank();
      await expect(roulette.connect(owner).withdrawHouse(available + 1n)).to.be.revertedWithCustomError(
        roulette,
        "BankTooSmall",
      );
      await roulette.connect(owner).withdrawHouse(available);
      // the winner can still be paid in full
      await expect(roulette.connect(player).withdraw()).to.emit(roulette, "Withdrawn").withArgs(player.address, BET * 36n);
      expect(await ethers.provider.getBalance(await roulette.getAddress())).to.equal(0n);
    });

    it("keeps house profit when the player loses", async function () {
      const { roulette, coordinator, player } = await networkHelpers.loadFixture(deploy);
      const id = await spin(roulette, player, [bet(T.Red)]);
      await land(coordinator, roulette, id, 0);
      expect(await roulette.lockedForSpins()).to.equal(0n);
      expect(await roulette.availableBank()).to.equal(ethers.parseEther("1") + BET);
    });
  });

  describe("withdraw", function () {
    it("pays out winnings once", async function () {
      const { roulette, coordinator, player } = await networkHelpers.loadFixture(deploy);
      const id = await spin(roulette, player, [bet(T.Red)]);
      await land(coordinator, roulette, id, 1);

      const before = await ethers.provider.getBalance(player.address);
      const receipt = await (await roulette.connect(player).withdraw()).wait();
      const gas = receipt!.gasUsed * receipt!.gasPrice;
      expect(await ethers.provider.getBalance(player.address)).to.equal(before + BET * 2n - gas);
      expect(await roulette.winnings(player.address)).to.equal(0n);
      expect(await roulette.totalOwedToPlayers()).to.equal(0n);

      await expect(roulette.connect(player).withdraw()).to.be.revertedWithCustomError(roulette, "NothingToWithdraw");
    });
  });

  describe("stuck spin refund", function () {
    it("only after the timeout, only by the player", async function () {
      const { roulette, player, other } = await networkHelpers.loadFixture(deploy);
      const id = await spin(roulette, player, [bet(T.Red)]);

      await expect(roulette.connect(player).refundStuckSpin(id)).to.be.revertedWithCustomError(
        roulette,
        "TooEarlyForRefund",
      );
      await networkHelpers.time.increase(3600);
      await expect(roulette.connect(other).refundStuckSpin(id)).to.be.revertedWithCustomError(roulette, "NotYourSpin");

      await expect(roulette.connect(player).refundStuckSpin(id))
        .to.emit(roulette, "SpinRefunded")
        .withArgs(id, player.address, BET);
      expect(await roulette.winnings(player.address)).to.equal(BET);
      expect(await roulette.lockedForSpins()).to.equal(0n);
      await expect(roulette.connect(player).refundStuckSpin(id)).to.be.revertedWithCustomError(roulette, "SpinNotPending");
    });

    it("ignores a late VRF answer after a refund", async function () {
      const { roulette, coordinator, player } = await networkHelpers.loadFixture(deploy);
      const id = await spin(roulette, player, [bet(T.Straight, 5)]);
      await networkHelpers.time.increase(3600);
      await roulette.connect(player).refundStuckSpin(id);

      await expect(land(coordinator, roulette, id, 5)).to.not.emit(roulette, "SpinResolved");
      expect(await roulette.winnings(player.address)).to.equal(BET);
    });

    it("cannot refund a resolved spin", async function () {
      const { roulette, coordinator, player } = await networkHelpers.loadFixture(deploy);
      const id = await spin(roulette, player, [bet(T.Red)]);
      await land(coordinator, roulette, id, 2);
      await networkHelpers.time.increase(3600);
      await expect(roulette.connect(player).refundStuckSpin(id)).to.be.revertedWithCustomError(roulette, "SpinNotPending");
    });
  });

  describe("access control", function () {
    it("only the coordinator can deliver randomness", async function () {
      const { roulette, player } = await networkHelpers.loadFixture(deploy);
      const id = await spin(roulette, player, [bet(T.Red)]);
      await expect(roulette.connect(player).rawFulfillRandomWords(id, [1n])).to.be.revertedWithCustomError(
        roulette,
        "OnlyCoordinatorCanFulfill",
      );
    });

    it("only the owner can manage the house", async function () {
      const { roulette, other } = await networkHelpers.loadFixture(deploy);
      const r = roulette.connect(other);
      await expect(r.withdrawHouse(1n)).to.be.revertedWith("Only callable by owner");
      await expect(r.setLimits(MIN, MAX)).to.be.revertedWith("Only callable by owner");
      await expect(r.setPaused(true)).to.be.revertedWith("Only callable by owner");
      await expect(r.setVrfConfig(KEY_HASH, 1n, 300_000, 3, false)).to.be.revertedWith("Only callable by owner");
    });

    it("validates new limits", async function () {
      const { roulette } = await networkHelpers.loadFixture(deploy);
      await expect(roulette.setLimits(0n, MAX)).to.be.revertedWithCustomError(roulette, "InvalidLimits");
      await expect(roulette.setLimits(MAX, MIN)).to.be.revertedWithCustomError(roulette, "InvalidLimits");
      await expect(roulette.setLimits(MIN, 2n ** 96n)).to.be.revertedWithCustomError(roulette, "InvalidLimits");
    });
  });
});
