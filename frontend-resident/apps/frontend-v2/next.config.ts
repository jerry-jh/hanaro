import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const sharedRoot = path.resolve(appRoot, "../..");

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  turbopack: { root: existsSync(path.join(sharedRoot, "package.json")) ? sharedRoot : appRoot },
};
export default config;
