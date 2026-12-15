import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { VitePWA } from "vite-plugin-pwa"

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      includeAssets: [
        "logos/vinora-logo-horizontal.svg",
        "logos/vinora-logo-horizontal-light.svg",
        "logos/vinora-logo-horizontal-dark.svg",
        "logos/vinora-logo-stacked.svg",
        "logos/vinora-symbol.svg",
        "logos/vinora-symbol-black.svg",
        "logos/vinora-symbol-white.svg",
        "logos/vinora-favicon.svg",
        "icons/vinora-pwa-192.png",
        "icons/vinora-pwa-512.png",
        "icons/vinora-maskable-icon-512.png",
        "icons/vinora-apple-touch-icon-180.png",
        "icons/vinora-favicon-16.png",
        "icons/vinora-favicon-32.png",
        "icons/vinora-favicon-48.png",
      ],
      manifest: {
        name: "VINORA — votre cave à vin",
        short_name: "VINORA",
        description: "Votre cave à vin, pensée pour le bon moment.",
        lang: "fr",
        id: "/",
        start_url: "/",
        scope: "/",
        display: "standalone",
        display_override: ["standalone", "minimal-ui"],
        orientation: "portrait",
        background_color: "#F6F2EA",
        theme_color: "#6E2337",
        categories: ["food", "lifestyle", "utilities"],
        icons: [
          { src: "/icons/vinora-pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/vinora-pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icons/vinora-maskable-icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        importScripts: ["push-sw.js"],
        globPatterns: ["**/*.{js,css,html,svg,png,webmanifest,woff2}"],
        // Les ressources OCR (~10 Mo) sont chargées à la demande, pas précachées.
        globIgnores: ["**/tesseract/**"],
        navigateFallback: "/offline.html",
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Le modèle de détection est volumineux : téléchargé au premier
            // usage puis gardé en cache pour les courses suivantes hors-ligne.
            urlPattern: /\/detection\/.*/i,
            handler: "CacheFirst",
            options: { cacheName: "vinora-detection-models", expiration: { maxEntries: 8, maxAgeSeconds: 31_536_000 } },
          },
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: "StaleWhileRevalidate",
            options: { cacheName: "vinora-font-styles", expiration: { maxEntries: 4, maxAgeSeconds: 31_536_000 } },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: "CacheFirst",
            options: { cacheName: "vinora-font-files", expiration: { maxEntries: 8, maxAgeSeconds: 31_536_000 } },
          },
        ],
      },
      devOptions: { enabled: true, type: "classic" },
    }),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
})
