import "dotenv/config"; // loads PRIVATE_KEY from the .env file
import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { configVariable, defineConfig } from "hardhat/config";

// "paris" bytecode runs everywhere we deploy to: Hardhat and Sepolia.
const compiler = {
  version: "0.8.34",
  settings: { evmVersion: "paris", optimizer: { enabled: true, runs: 200 } },
};

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: compiler,
      production: compiler,
    },
    // Chainlink's mock coordinator, only used by the tests.
    npmFilesToBuild: ["@chainlink/contracts/src/v0.8/vrf/mocks/VRFCoordinatorV2_5Mock.sol"],
  },
  networks: {
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
    },
    sepolia: {
      type: "http",
      chainType: "l1",
      url: "https://ethereum-sepolia-rpc.publicnode.com", // free public RPC, no API key needed
      accounts: [configVariable("PRIVATE_KEY")],
    },
  },
});
