# On-chain Roulette – smart contract (backend)

European roulette (numbers 0–36) on Ethereum Sepolia. Players bet test ETH, a **Chainlink VRF v2.5**
random number decides where the ball lands, and winnings are paid out by the contract. Nobody, not
even the owner of the casino, can predict or change the result.

| | |
|---|---|
| Network | Ethereum Sepolia (chain id 11155111) |
| Contract address | `0x7B3A734e2F9aa158F21E81b96021dcc4c4aa7BF5` ([Etherscan](https://sepolia.etherscan.io/address/0x7B3A734e2F9aa158F21E81b96021dcc4c4aa7BF5)) |
| ABI | [`abi/Roulette.json`](abi/Roulette.json) |
| Pitch video | `TODO link` |

## What problem does it solve?

In an online casino you have to trust the operator: the random number generator runs on their server,
and they hold your money. Here the rules, the bank and the payouts are public code, and the
randomness comes with a cryptographic proof (Chainlink VRF) that the contract checks before it uses it.
The contract also always keeps enough money to pay every possible win, so the house cannot run away
with player funds.

## How a spin works

```
 Player                  Roulette contract                 Chainlink VRF
   |  placeBet(chips) + ETH     |                                |
   |--------------------------->| check chips, reserve max payout|
   |                            |--- requestRandomWords -------->|
   |   event SpinRequested      |                                |  (~1-2 min, 3 block confirmations)
   |<---------------------------|                                |
   |                            |<-- fulfillRandomWords(random) -|  proof verified by coordinator
   |   event SpinResolved       | result = random % 37, pay wins |
   |<---------------------------|                                |
   |  withdraw()                |                                |
   |--------------------------->| send winnings                  |
```

## Bets and payouts

Up to 10 chips per spin, each between `minBet` and `maxBet` (default 0.0001–0.001 ETH).
`msg.value` must equal the sum of all chips.

| `betType` | Name | `value` | Wins when | Pays |
|---|---|---|---|---|
| 0 | Straight | the number 0–36 | ball hits that number | 35:1 |
| 1 | Red | 0 | red number | 1:1 |
| 2 | Black | 0 | black number | 1:1 |
| 3 | Odd | 0 | odd number | 1:1 |
| 4 | Even | 0 | even number (not 0) | 1:1 |
| 5 | Low | 0 | 1–18 | 1:1 |
| 6 | High | 0 | 19–36 | 1:1 |
| 7 | Dozen | 0 = 1–12, 1 = 13–24, 2 = 25–36 | number in that dozen | 2:1 |
| 8 | Column | 0 = 1,4…34, 1 = 2,5…35, 2 = 3,6…36 | number in that column | 2:1 |

Zero is green: it loses every bet except a Straight on 0. That zero is the house edge (2.7%), as in a real casino.
"35:1" means you get your chip back plus 35 times its amount (36x in total).

## Contract interface

**Players**

| Function | What it does |
|---|---|
| `placeBet(Bet[] bets)` payable | Place chips and spin. Returns the spin id (= VRF request id). |
| `withdraw()` | Send all your winnings to your wallet. |
| `refundStuckSpin(id)` | If Chainlink has not answered after 1 hour, get your stake back. |
| `getSpin(id)` | Player, status (1 Pending, 2 Resolved, 3 Refunded), result, payout, chips. |
| `winnings(address)` | How much you can withdraw. |
| `availableBank()` | How much the house can still risk. |
| `isRed(n)`, `payoutFor(type, amount)`, `minBet()`, `maxBet()`, `paused()` | Helpers for the UI. |

**Owner (the house)**: `fundHouse()` (anyone may call it), `withdrawHouse(amount)`, `setLimits(min, max)`,
`setPaused(bool)`, `setVrfConfig(...)`, `transferOwnership(to)` (two-step, the new owner calls `acceptOwnership()`).

**Events** (the frontend builds the live table history from these): `SpinRequested`, `SpinResolved`,
`SpinRefunded`, `Withdrawn`, `HouseFunded`, `HouseWithdrawn`, `LimitsChanged`, `PausedChanged`, `VrfConfigChanged`.

## Design decisions

- **Randomness: Chainlink VRF v2.5.** A blockchain is deterministic, so `block.timestamp` or
  `blockhash` can be predicted or influenced by validators. We considered three options:
  - Chainlink VRF: provably fair, the industry standard, but it costs LINK and takes about 1–2 minutes.
  - Future blockhash: free and fast, but validators could influence it.
  - Commit–reveal: free, but needs a second transaction and the house has to cooperate.

  We chose VRF: the coordinator verifies a cryptographic proof before calling our contract, and only the
  coordinator is allowed to call back (`OnlyCoordinatorCanFulfill`).
- **The bank can always pay.** Every spin reserves its worst-case payout (`lockedForSpins`) and winnings
  that were not withdrawn yet are tracked in `totalOwedToPlayers`. A bet is refused if the free bank
  cannot cover it, and `withdrawHouse` can only take free money.
- **Pull payments.** Winnings are credited and the player calls `withdraw()`, instead of the contract
  sending ETH inside the VRF callback. A callback that reverts is not retried by Chainlink, so it must
  never fail; withdraw follows checks-effects-interactions to block re-entrancy.
- **Stuck spins.** If the VRF subscription runs out of funds, a request may never be answered. After
  1 hour the player can take the stake back; a late answer after a refund is ignored.
- **Several chips per spin** (max 10) to feel like a real table, while keeping the callback gas bounded.
- **Callback gas: 600 000 on Sepolia.** The contract starts with 300 000, which was enough on the local
  Hardhat chain. On Sepolia a *winning* spin needed about 390 000 gas, because it writes new storage
  (payout, winnings, total owed) and that costs much more there; a losing spin needs only about 55 000.
  Our first Sepolia win ran out of gas, so Chainlink's callback failed and the spin stayed pending (the
  refund after 1 hour covers that case). We raised the limit with `setVrfConfig` through
  `scripts/set-callback-gas.ts` (`CALLBACK_GAS=600000 npx hardhat run scripts/set-callback-gas.ts --network sepolia`).
- **One storage slot per chip** (`uint8` type, `uint8` value, `uint96` amount) to keep gas low.
- **Roles** come from Chainlink's `ConfirmedOwner`: only the owner manages the bank, limits, pause and VRF settings.

## Tech stack

Solidity 0.8.34 · Hardhat 3 (TypeScript, Mocha, ethers v6) · Hardhat Ignition · Chainlink VRF v2.5 (`@chainlink/contracts`) · Sepolia via a public RPC (publicnode).

## Run it locally

```bash
npm install
npm test          # 39 tests, Chainlink's VRFCoordinatorV2_5Mock plays the oracle
```

Play it locally with the frontend:

```bash
npx hardhat node  # terminal 1: local blockchain
npm run local     # terminal 2: deploys VRF mock + Roulette (5 ETH bank), then answers every spin like Chainlink would
```

Then start the frontend (`../frontend`, `npm run dev`) and click "Use test account".

## Deploy to Sepolia

You need a MetaMask **test** account with Sepolia ETH (about 0.02 ETH: 0.01 starting bank + gas).

1. `cp temp.env .env` and fill in `PRIVATE_KEY`.
2. VRF fees are paid in Sepolia ETH (`nativePayment: true` in `sepolia.json`), so no LINK is needed. Set it to `false` to pay in LINK instead.
3. Create a VRF subscription at <https://vrf.chain.link/sepolia>, fund it with about 0.3 Sepolia ETH (Chainlink checks the balance against the 500 gwei worst case; the real cost per spin is tiny and unused funds come back if you cancel the subscription),
   and copy the **subscription id**.
4. Put the id into `ignition/parameters/sepolia.json` (keep the trailing `n`, e.g. `"1234…5678n"`).
   `initialBank` is the starting bank in wei (0.01 ETH). That covers straight-up bets of up to 0.0002 ETH and outside bets of up to 0.001 ETH; top it up later by sending ETH to the contract.
5. Deploy:
   ```bash
   npm run deploy:sepolia
   npm run export-abi      # writes the address into abi/Roulette.json
   ```
6. On vrf.chain.link, open your subscription → **Add consumer** → paste the Roulette contract address.
7. Try one real spin end-to-end:
   ```bash
   npm run spin
   ```

## Interact from the Hardhat console

```bash
npx hardhat console --network sepolia
```
```js
const { ethers } = await network.create();
const r = await ethers.getContractAt("Roulette", "<address>");
// 0.0005 ETH on red + 0.0001 ETH on number 17
await r.placeBet([{ betType: 1, value: 0, amount: ethers.parseEther("0.0005") },
                  { betType: 0, value: 17, amount: ethers.parseEther("0.0001") }],
                 { value: ethers.parseEther("0.0006") });
// ~1-2 minutes later
(await r.queryFilter(r.filters.SpinResolved())).at(-1).args;
await r.winnings("<your address>");
await r.withdraw();
```

## How we used AI tools

TODO (write this in your own words): which parts were generated with AI (e.g. Claude Code for the contract,
tests and this README), what you reviewed or changed yourself, and what you verified (tests,
the on-chain check of the Chainlink addresses, the Sepolia test spin).

## Limitations and next steps

- Sepolia only, test ETH, no real money.
- A spin takes 1–2 minutes because VRF waits for 3 block confirmations.
- The house edge is fixed at one zero; no "La Partage" or split/corner bets yet.
- Next: frontend with an animated wheel and a live history of everyone's spins (see `../frontend`).
