import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The app reads diana's public endpoints directly (both send Access-Control-Allow-Origin: *),
// so it needs no proxy and deploys as static files. It imports the mined proofs from ../contracts.
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, fs: { allow: [".."] } },
});
