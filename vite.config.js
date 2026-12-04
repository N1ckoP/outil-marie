import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Served from the domain root on Firebase Hosting (see firebase.json).
export default defineConfig({
  base: "/",
  plugins: [react()],
  build: {
    rollupOptions: {
      onwarn(warning, warn) {
        if (warning.code === "INEFFECTIVE_DYNAMIC_IMPORT") return;
        warn(warning);
      }
    }
  }
});
