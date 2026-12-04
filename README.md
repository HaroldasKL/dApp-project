# Chain Roulette – a provably fair roulette dApp

European roulette (numbers 0–36) on Ethereum Sepolia. Players bet test ETH, a **Chainlink VRF v2.5**
random number decides where the ball lands, and the contract pays the winners. Nobody, not even the
owner of the casino, can predict or change the result.

| | |
|---|---|
| Network | Ethereum Sepolia (chain id 11155111) |
| Contract address | [`0x7B3A734e2F9aa158F21E81b96021dcc4c4aa7BF5`](https://sepolia.etherscan.io/address/0x7B3A734e2F9aa158F21E81b96021dcc4c4aa7BF5) |
| ABI | [`backend/abi/Roulette.json`](backend/abi/Roulette.json) (address + ABI) |
| Contract source | [`backend/contracts/Roulette.sol`](backend/contracts/Roulette.sol) |
| Owner (the house) | [`0xD95c1A9605A9534B3622120c0c84F2DB5D4b2805`](https://sepolia.etherscan.io/address/0xD95c1A9605A9534B3622120c0c84F2DB5D4b2805) |
| Randomness | Chainlink VRF v2.5, coordinator `0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B`, fees paid in Sepolia ETH |
| Demo video | [youtu.be/OD8mxPUzkLY](https://youtu.be/OD8mxPUzkLY) |

## Repository layout

| Folder | What |
|---|---|
| [`backend/`](backend) | Solidity contract, 39 tests, Ignition deployment, scripts, ABI |
| [`frontend/`](frontend) | React + web3.js app: animated wheel, betting table, live event log, wallet ([details](frontend/README.md)) |

## What problem does it solve?

In an online casino you have to trust the operator: the random number generator runs on their server,
and they hold your money. Here the rules, the bank and the payouts are public code, and the
randomness comes with a cryptographic proof (Chainlink VRF) that is checked on-chain before the contract uses it.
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
   |   event SpinResolved       | result = random % 37, credit wins
   |<---------------------------|                                |
   |  withdraw()                |                                |
   |--------------------------->| send winnings                  |
```

## Bets and payouts

Up to 10 chips per spin, each between `minBet` and `maxBet` (0.0001–0.001 ETH on Sepolia).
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

## How to interact with it

### 1. In the browser (the web app)

You need MetaMask on Sepolia with a little Sepolia ETH.

```bash
cd frontend
npm install
npm run dev:sepolia     # http://localhost:5173
```

Connect your wallet, pick a chip size, click numbers or outside bets on the table, then **Spin** and
confirm in MetaMask. The wheel spins until Chainlink answers (about 1–2 minutes), then lands on the result.
Winnings collect in the **Winnings** card; **Claim to wallet** calls `withdraw()`. The event log on the right
shows every player's spins, read live from the contract's events.

### 2. From the command line

```bash
cd backend
npm install
npm run spin            # bets 0.0001 ETH on red with the key in backend/.env and waits for the result
```

Or step by step in the Hardhat console (`npx hardhat console --network sepolia`):

```js
const { ethers } = await network.create();
const r = await ethers.getContractAt("Roulette", "0x7B3A734e2F9aa158F21E81b96021dcc4c4aa7BF5");
// 0.0005 ETH on red + 0.0001 ETH on number 17
await r.placeBet([{ betType: 1, value: 0, amount: ethers.parseEther("0.0005") },
                  { betType: 0, value: 17, amount: ethers.parseEther("0.0001") }],
                 { value: ethers.parseEther("0.0006") });
// about 1-2 minutes later
(await r.queryFilter(r.filters.SpinResolved())).at(-1).args;   // requestId, player, result, payout
await r.winnings("<your address>");
await r.withdraw();
```

### 3. From your own code

Load the ABI and address from [`backend/abi/Roulette.json`](backend/abi/Roulette.json), for example with web3.js:

```js
import { Web3 } from "web3";
import roulette from "./Roulette.json" with { type: "json" };

const web3 = new Web3(window.ethereum);
const contract = new web3.eth.Contract(roulette.abi, roulette.address);
const [from] = await web3.eth.requestAccounts();
const amount = web3.utils.toWei("0.0001", "ether");
await contract.methods.placeBet([{ betType: 1, value: 0, amount }]).send({ from, value: amount });
```

### Contract interface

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
  - Chainlink VRF: provably fair and the industry standard, but it costs a fee and takes about 1–2 minutes.
  - Future blockhash: free and fast, but validators could influence it.
  - Commit–reveal: free, but needs a second transaction and the house has to cooperate.

  We chose VRF: the coordinator verifies a cryptographic proof before calling our contract, and only the
  coordinator is allowed to call back (`OnlyCoordinatorCanFulfill`).
- **VRF fees in Sepolia ETH.** VRF v2.5 can be paid in LINK or in the native coin. We pay in ETH
  (`nativePayment: true`), so the project needs no LINK token. It is one constructor/config flag.
- **The bank can always pay.** Every spin reserves its worst-case payout (`lockedForSpins`) and winnings
  that were not withdrawn yet are tracked in `totalOwedToPlayers`. A bet is refused if the free bank
  cannot cover it, and `withdrawHouse` can only take free money.
- **Pull payments.** Winnings are credited and the player calls `withdraw()`, instead of the contract
  sending ETH inside the VRF callback. A callback that reverts is not retried by Chainlink, so it must
  never fail; `withdraw` follows checks-effects-interactions to block re-entrancy.
- **Stuck spins.** If Chainlink never answers (empty subscription, failed callback), the player can take
  the stake back after 1 hour; a late answer after a refund is ignored.
- **Callback gas: 600 000 on Sepolia.** The contract starts with 300 000, which was enough on the local
  Hardhat chain. On Sepolia a *winning* spin needed about 390 000 gas, because it writes new storage
  (payout, winnings, total owed) and that costs much more there; a losing spin needs only about 55 000.
  Our first Sepolia win ran out of gas, so Chainlink's callback failed and the spin stayed pending.
  We raised the limit without redeploying, with `setVrfConfig` through
  [`backend/scripts/set-callback-gas.ts`](backend/scripts/set-callback-gas.ts), and confirmed it with a winning spin.
- **Several chips per spin** (max 10) to feel like a real table, while keeping the callback gas bounded.
- **One storage slot per chip** (`uint8` type, `uint8` value, `uint96` amount) to keep gas low.
- **Roles** come from Chainlink's `ConfirmedOwner`: only the owner manages the bank, limits, pause and VRF settings.
  The owner is a dedicated deployer wallet, separate from the wallet we play with.
- **Frontend reads events, not a database.** The live table, history and "last numbers" are rebuilt from
  `SpinRequested` / `SpinResolved` events, so the contract is the only source of truth.

## Tech stack

- **Contract:** Solidity 0.8.34 · Hardhat 3 (TypeScript, Mocha, ethers v6) · Hardhat Ignition · Chainlink VRF v2.5 (`@chainlink/contracts`)
- **Frontend:** React 19 · Vite · TypeScript · web3.js v4 · MetaMask
- **Network:** Sepolia via a public RPC (publicnode)

## Run it locally

```bash
cd backend
npm install
npm test          # 39 tests, Chainlink's VRFCoordinatorV2_5Mock plays the oracle
```

Play locally without MetaMask:

```bash
cd backend && npx hardhat node   # terminal 1: local blockchain
cd backend && npm run local      # terminal 2: deploys VRF mock + Roulette (5 ETH bank), answers every spin like Chainlink would
cd frontend && npm run dev       # terminal 3: http://localhost:5173 → "Use test account"
```

## Deploy your own copy to Sepolia

You need a test wallet with about 0.02 Sepolia ETH for the deploy (0.01 ETH starting bank + gas),
plus about 0.3 Sepolia ETH for the VRF subscription.

1. `cd backend`, `cp temp.env .env`, fill in `PRIVATE_KEY` (a test wallet; `.env` is gitignored).
2. Create a VRF subscription at <https://vrf.chain.link/sepolia> and fund it with about 0.3 Sepolia ETH.
   Chainlink only answers if the balance covers the worst case at 500 gwei (about 0.26 ETH with a 600 000 gas
   callback); the real cost per spin is tiny and unused funds come back if you cancel the subscription.
3. Put the subscription id into `backend/ignition/parameters/sepolia.json` (keep the trailing `n`).
   `initialBank` is the starting bank in wei (0.01 ETH): enough for straight-up bets of up to 0.0002 ETH and
   outside bets up to 0.001 ETH. Top it up later by sending ETH to the contract.
4. Deploy and export the ABI (also writes the address for the frontend):
   ```bash
   npm run deploy:sepolia
   npm run export-abi
   CALLBACK_GAS=600000 npx hardhat run scripts/set-callback-gas.ts --network sepolia
   ```
5. On vrf.chain.link, open the subscription → **Add consumer** → paste the contract address.
6. Test one real spin: `npm run spin`.

## How we used AI tools

I used Claude Code (Anthropic) as a coding assistant throughout the project.

**My part:** I came up with the idea of an on-chain roulette and was responsible for choosing the
technology stack (Solidity + Hardhat, Chainlink VRF for the randomness, React + web3.js for the frontend)
and for the architectural decisions: how a spin flows from the bet to the VRF callback, pull payments
instead of paying inside the callback, the bank reserve, the refund for stuck spins, and paying the
VRF fees in Sepolia ETH. I also decided how the app should look and feel, and I did the Sepolia setup
myself (wallet, VRF subscription, funding, adding the contract as a consumer).

**What AI helped with:**
- Writing the code: the contract, the tests, the deployment scripts and the frontend components.
- Getting unstuck when something did not work, for example integrating the contract with the frontend
  (web3.js calls, reading events, MetaMask network and permission errors), JavaScript issues, and
  finding why the first winning spin on Sepolia failed (the VRF callback ran out of gas).
- UI design: the dashboard layout, the wheel animation, sound effects and 3D effects.

**How I checked the result:** the 39 automated tests, playing the full game locally against a mock
oracle, checking the Chainlink addresses on-chain before deploying, and real test spins on Sepolia
(both losing and winning) after deployment.

## Limitations and next steps

- Sepolia only, test ETH, no real money.
- A spin takes 1–2 minutes because VRF waits for 3 block confirmations.
- The house edge is fixed at one zero; no "La Partage" and no split/corner bets yet.
- The contract source is not verified on Etherscan yet, so Etherscan's Read/Write tabs are not available;
  use the web app, the console or the ABI above.
- The web app runs locally; it is not hosted online yet (`npm run build` produces static files that any host can serve).
