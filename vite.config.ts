import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const path = (value: string) => fileURLToPath(new URL(value, import.meta.url));

export default defineConfig({
  root: path("./src/web"),
  publicDir: path("./assets"),
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@core": path("./src/core"), "@web": path("./src/web") } },
  build: {
    outDir: path("./dist"),
    emptyOutDir: true,
    target: "esnext",
    chunkSizeWarningLimit: 900,
  },
  server: {
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.PORT ?? 4620}`, changeOrigin: false },
      "/media": { target: `http://127.0.0.1:${process.env.PORT ?? 4620}`, changeOrigin: false },
      "/oauth": { target: `http://127.0.0.1:${process.env.PORT ?? 4620}`, changeOrigin: false },
    },
  },
});
