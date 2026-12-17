import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";

// The recorder to proxy to while developing (`npm run dev`): RECORDER=host:port.
const recorder = process.env.RECORDER ?? "127.0.0.1:8080";

export default defineConfig({
  plugins: [preact()],
  // Served at the root of the interface's own port; relative paths work wherever it's put.
  base: "./",
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
  server: {
    // The recorder only lets in a page of its own origin (or one in server.allowedOrigins), and a
    // localhost one only with a localhost Host: so the proxy presents itself as the recorder's own page.
    proxy: {
      "/api": { target: `http://${recorder}`, ws: true, changeOrigin: true, headers: { Origin: `http://${recorder}` } },
      "/calls": { target: `http://${recorder}`, changeOrigin: true, headers: { Origin: `http://${recorder}` } },
    },
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
