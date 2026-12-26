import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored pdf.js worker, copied by postinstall.
    "public/pdf.worker.min.mjs",
    // Compiled workers and Capacitor copies of the export.
    "public/ambient-worker.js",
    "android/**/build/**",
    "android/app/src/main/assets/**",
    ".site-ru/**",
  ]),
]);

export default eslintConfig;
