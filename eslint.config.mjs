import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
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
];

export default eslintConfig;
