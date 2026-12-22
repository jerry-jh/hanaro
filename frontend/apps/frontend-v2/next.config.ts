import type { NextConfig } from "next";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const appRoot = path.dirname(fileURLToPath(import.meta.url));
const sharedRoot = path.resolve(appRoot, "../..");
// Vercel packages paths relative to the output trace root it supplies.
const buildRoot = process.env.NEXT_PRIVATE_OUTPUT_TRACE_ROOT ??
  (existsSync(path.join(sharedRoot, "package.json")) ? sharedRoot : appRoot);

const config: NextConfig = {
  poweredByHeader: false,
  devIndicators: false,
  turbopack: { root: buildRoot },
};
export default config;
