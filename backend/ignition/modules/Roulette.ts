import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

// Chainlink VRF v2.5 on Sepolia (checked on-chain: coordinator.LINK() and s_provingKeys(keyHash))
const SEPOLIA_COORDINATOR = "0x9DdfaCa8183c41ad55329BdeeD9F6A8d53168B1B";
const SEPOLIA_KEY_HASH_500_GWEI = "0x787d74caea10b2b357790d5b5247c2f63d1d91572a9846f780606e4d953677ae";

export default buildModule("RouletteModule", (m) => {
  const roulette = m.contract("Roulette", [
    m.getParameter("vrfCoordinator", SEPOLIA_COORDINATOR),
    m.getParameter("keyHash", SEPOLIA_KEY_HASH_500_GWEI),
    m.getParameter<bigint>("subscriptionId"), // required: your subscription from vrf.chain.link
    m.getParameter("nativePayment", false), // false = subscription pays in LINK
    m.getParameter("minBet", 100_000_000_000_000n), // 0.0001 ETH
    m.getParameter("maxBet", 1_000_000_000_000_000n), // 0.001 ETH
  ]);

  // Starting bank, so the first players can bet. Max straight-up payout is 36 x maxBet = 0.036 ETH.
  const bank = m.getParameter("initialBank", 0n);
  m.call(roulette, "fundHouse", [], { value: bank });

  return { roulette };
});
