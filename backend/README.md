# Chain Roulette – backend

The smart contract, tests, deployment and scripts. The full documentation (what it does, how to interact,
design decisions, contract address) is in the [main README](../README.md).

| Command | What |
|---|---|
| `npm test` | 39 tests with Chainlink's VRF mock |
| `npx hardhat node` + `npm run local` | local chain with a mock oracle that answers every spin |
| `npm run deploy:sepolia` | deploy with Ignition (`ignition/parameters/sepolia.json`) |
| `npm run export-abi` | write `abi/Roulette.json` and the frontend config |
| `npm run spin` | one real bet on Sepolia, waits for the VRF result |
| `CALLBACK_GAS=600000 npx hardhat run scripts/set-callback-gas.ts --network sepolia` | change the VRF callback gas limit (owner) |

| Path | What |
|---|---|
| `contracts/Roulette.sol` | the contract |
| `test/Roulette.ts` | tests |
| `ignition/modules/Roulette.ts` | deployment module |
| `ignition/deployments/chain-11155111/` | record of the Sepolia deployment |
| `abi/Roulette.json` | ABI + deployed address |
| `scripts/` | local dev oracle, ABI export, Sepolia spin, callback gas |
