import { defineConfig, globalIgnores } from 'eslint/config';
import js from '@eslint/js';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import tseslint from 'typescript-eslint';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        // Types come from tsconfig.eslint.json (the project's settings plus honest indexed access).
        project: ['./tsconfig.eslint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    rules: {
      // —— TypeScript strictness ——
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/prefer-nullish-coalescing': 'error',
      '@typescript-eslint/prefer-optional-chain': 'error',
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        {
          allowString: false,
          allowNumber: false,
          allowNullableObject: true,
          allowNullableBoolean: false,
          allowNullableString: false,
          allowNullableNumber: false,
          allowAny: false,
        },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: false, allowNullish: false },
      ],
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/return-await': ['error', 'always'],
      '@typescript-eslint/require-await': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/naming-convention': [
        'error',
        {
          selector: 'typeLike',
          format: ['PascalCase'],
        },
        {
          selector: 'enumMember',
          format: ['PascalCase', 'UPPER_CASE'],
        },
        {
          selector: 'variable',
          modifiers: ['const'],
          format: ['camelCase', 'PascalCase', 'UPPER_CASE'],
          leadingUnderscore: 'allow',
        },
      ],

      // —— General JS strictness ——
      'no-console': ['error', { allow: ['warn', 'error'] }],
      'no-debugger': 'error',
      'no-alert': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      'object-shorthand': ['error', 'always'],
      'prefer-template': 'error',
      'no-nested-ternary': 'error',
      'no-unneeded-ternary': 'error',
      'no-useless-return': 'error',
      'no-param-reassign': ['error', { props: true }],
      'no-implicit-coercion': 'error',
      curly: ['error', 'all'],
      'default-case-last': 'error',
      'no-duplicate-imports': 'error',

      // —— React / Next ——
      'react/jsx-no-useless-fragment': 'error',
      'react/jsx-curly-brace-presence': ['error', { props: 'never', children: 'never' }],
      'react/self-closing-comp': 'error',
      'react/no-array-index-key': 'error',
      'react-hooks/exhaustive-deps': 'error',
      '@next/next/no-img-element': 'error',
      '@next/next/no-html-link-for-pages': 'error',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: [
      '**/proxy.ts',
      '**/next.config.ts',
      '**/postcss.config.mjs',
      '**/prettier.config.mjs',
      '**/eslint.config.mjs',
    ],
    rules: {
      'no-console': 'off',
    },
  },
  {
    // Next.js server actions must be async even when they don't await.
    files: ['**/actions.ts', '**/actions/**/*.ts'],
    rules: {
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/return-await': 'off',
    },
  },
  {
    // Domain services use static class facades by design.
    files: ['**/src/server/domains/**/service.ts', '**/src/server/domains/**/*Service.ts'],
    rules: {
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },
  {
    // In-memory store mutates entity objects transactionally.
    files: ['**/src/server/db/**/*.ts', '**/src/server/domains/**/*.ts'],
    rules: {
      'no-param-reassign': ['error', { props: false }],
    },
  },
  {
    // Section 31: every result is told through the feedback system. A screen never prints an alert or status of its own, never
    // uses the browser's alert or confirm, and never brings a toast library. A live region that is not a message is a LiveRegion.
    files: ['src/**/*.{ts,tsx}', 'app/**/*.{ts,tsx}'],
    ignores: ['src/components/feedback/**', 'src/components/loading/**', '**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='role'] Literal[value=/^(alert|status)$/]",
          message: 'Tell this through the feedback system (Tell, notify), or draw a live region that is not a message with LiveRegion. Section 31 of docs/PROJECT_RULES.md.',
        },
        {
          selector: "Property[key.name='role'] > Literal[value=/^(alert|status)$/]",
          message: 'Tell this through the feedback system (Tell, notify), or draw a live region that is not a message with LiveRegion. Section 31 of docs/PROJECT_RULES.md.',
        },
        {
          selector: "JSXAttribute[name.name='aria-live'] Literal[value='assertive']",
          message: 'An assertive announcement is an error or a warning: tell it through the feedback system. Section 31 of docs/PROJECT_RULES.md.',
        },
        {
          selector: "CallExpression[callee.object.name='window'][callee.property.name=/^(alert|confirm|prompt)$/]",
          message: 'Never the browser\'s own dialogs: use notify or useFeedback().confirm. Section 31 of docs/PROJECT_RULES.md.',
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'alert', message: 'Use notify or the feedback system. Section 31 of docs/PROJECT_RULES.md.' },
        { name: 'confirm', message: 'Use useFeedback().confirm. Section 31 of docs/PROJECT_RULES.md.' },
        { name: 'prompt', message: 'Ask in the screen, not in the browser\'s dialog.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['sonner', 'react-hot-toast', 'react-toastify', 'notistack', '@radix-ui/react-toast', 'react-simple-toasts', 'cogo-toast'],
              message: 'One feedback system only: use notify. Section 31 of docs/PROJECT_RULES.md.',
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'dist/**',
    'coverage/**',
    'node_modules/**',
    'next-env.d.ts',
    'public/**',
  ]),
]);

export default eslintConfig;
