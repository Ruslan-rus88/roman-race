import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// Static build that works from any sub-path (GitHub Pages, Cloudflare Pages, itch.io...).
export default defineConfig({
  base: "./",
  optimizeDeps: {
    // Havok ships its own WASM loader; pre-bundling breaks the WASM URL.
    exclude: ["@babylonjs/havok"],
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 4000,
  },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Roman Race",
        short_name: "Roman Race",
        description: "3D racing game with realistic physics. Runs in the browser, works offline.",
        theme_color: "#120c08",
        background_color: "#120c08",
        display: "fullscreen",
        orientation: "landscape",
        start_url: ".",
        icons: [
          { src: "icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
          { src: "icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,wasm,svg,png,jpg,json}"],
        // The full-size portrait is only the source of roma-art-banner.jpg.
        globIgnores: ["**/roma-art.png"],
        maximumFileSizeToCacheInBytes: 12 * 1024 * 1024,
      },
    }),
  ],
});
