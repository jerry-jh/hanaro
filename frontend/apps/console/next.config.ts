import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
// Vercel packages paths relative to the output trace root it supplies.
const buildRoot = process.env.NEXT_PRIVATE_OUTPUT_TRACE_ROOT ?? path.resolve(appRoot, "../..");

const nextConfig: NextConfig = {
  /* config options here */
  // 기관 화면은 src/app/<기관>/ 아래 (/district, /bank-a). / 는 마지막으로 연 기관으로 (src/app/page.tsx)
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: buildRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
