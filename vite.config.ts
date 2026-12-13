import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "API_PROXY_");

  return {
    plugins: [react()],
    server: {
      host: true,
      port: 5173,
      proxy: {
        "/api/v1": {
          target: env.API_PROXY_TARGET?.trim() || "http://127.0.0.1:8000",
          changeOrigin: true,
        },
      },
    },
  };
});
