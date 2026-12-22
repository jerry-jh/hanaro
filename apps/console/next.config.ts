import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 레포 안의 독립 앱. 의존성은 이 폴더의 node_modules만 사용
const appRoot = path.dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  /* config options here */
  // 기관 화면은 src/app/<기관>/ 아래 (/district, /bank-a). / 는 마지막으로 연 기관으로 (src/app/page.tsx)
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    root: appRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
