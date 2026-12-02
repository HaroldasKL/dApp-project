import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  base: "./", // works on GitHub Pages / any sub-path
  build: { chunkSizeWarningLimit: 1000 }, // web3.js alone is ~600 kB
});
