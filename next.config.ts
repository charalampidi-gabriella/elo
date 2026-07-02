import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the Turbopack root to this project. Without this, Next infers the
  // workspace root from the stray C:\Users\gchar\package-lock.json and watches
  // the entire home directory (incl. a puppeteer/Chromium node_modules),
  // which exhausts the heap and OOM-crashes the dev server.
  turbopack: {
    root: "C:\\Users\\gchar\\claude-projects\\korta\\elo-dashboard",
  },
};

export default nextConfig;
