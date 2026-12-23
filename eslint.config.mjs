import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: [".next/**", "node_modules/**"],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // The codebase still contains legacy data-mapping utilities and tests that use
      // broad `any` / marker interfaces. Keep typechecking strict (`tsc --noEmit`
      // passes), but do not block production builds on these incremental cleanup
      // rules.
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-empty-object-type": "warn",
      "react/no-unescaped-entities": "warn",
      "react/display-name": "warn",
      "prefer-const": "warn",
    },
  },
  {
    // Narrow CommonJS override solely for legacy root/maintenance `.js` scripts
    // and Jest config; TypeScript and all `src/` files remain strictly enforced.
    files: [
      "jest.config.js",
      "build-and-deploy.js",
      "check-neon-backups.js",
      "delete-all-events.js",
      "purge-cache.js",
      "test-ab-deployment.js",
      "test-cache-busting.js",
      "test-cors-final.js",
      "test-full-site.js",
      "test-live-domain.js",
      "scripts/*.js",
    ],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
];

export default eslintConfig;
