import js from "@eslint/js";
import eslintPluginPrettier from "eslint-plugin-prettier/recommended";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  // public/은 정적 자산이다. MediaPipe WASM 글루 코드(압축 JS 32만 자)까지
  // prettier가 검사하면 린트 결과가 우리 코드 대신 그것으로 뒤덮인다.
  { ignores: ["dist", ".output", ".vinxi", "public", "src/routeTree.gen.ts"] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "server-only",
              message:
                "TanStack Start does not use the Next.js `server-only` package. Rename the module to `*.server.ts` or mark it with `@tanstack/react-start/server-only`.",
            },
          ],
        },
      ],
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": "off",
      // 상세서 §2 / §10.1 — 컴포넌트 코드에 raw hex 0건.
      // 색상은 반드시 styles.css의 CSS 변수를 거친다.
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/]",
          message:
            "raw hex 색상 금지 (상세서 §2·§10.1). styles.css에 토큰을 정의하고 var(--토큰)으로 참조하세요.",
        },
        {
          selector: "TemplateElement[value.raw=/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\\b/]",
          message:
            "raw hex 색상 금지 (상세서 §2·§10.1). styles.css에 토큰을 정의하고 var(--토큰)으로 참조하세요.",
        },
      ],
    },
  },
  {
    /*
     * 예외 — 상세서가 값을 직접 명시한 지점만 허용한다.
     *  - lib/risk.ts                    : §2.3 "그 위 텍스트" 열의 확정값
     *  - components/risk/pattern-defs.tsx : §2.3 SVG 패턴 defs 코드 블록 원문
     *  - components/ui/**               : shadcn 생성물 (git 도입 후 미사용분 삭제)
     *  - lib/error-page.ts              : 앱이 죽었을 때 뜨는 독립 HTML. CSS 변수를 쓸 수 없다
     *  - features/report/face-blur.ts   : canvas fillStyle은 var()를 해석하지 못한다.
     *                                     게다가 이 색은 업로드될 JPEG에 구워지므로
     *                                     테마에 따라 달라져서도 안 된다 (§5.4)
     */
    files: [
      "src/lib/risk.ts",
      "src/lib/error-page.ts",
      "src/components/risk/pattern-defs.tsx",
      "src/components/ui/**",
      "src/features/report/face-blur.ts",
    ],
    rules: { "no-restricted-syntax": "off" },
  },
  eslintPluginPrettier,
);
