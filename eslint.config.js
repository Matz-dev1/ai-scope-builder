import vue from 'eslint-plugin-vue'
import vueTsConfig from '@vue/eslint-config-typescript'
import prettierConfig from 'eslint-config-prettier'

export default [
  {
    // supabase/functions runs on Deno (with `jsr:` imports etc.), not in
    // the Vite/Node TS world this config understands. Skip it; Deno's
    // own toolchain handles lint/types for that subtree.
    ignores: [
      'dist/**',
      'node_modules/**',
      'docs/**',
      '.vite/**',
      'coverage/**',
      'supabase/functions/**',
    ],
  },
  ...vue.configs['flat/recommended'],
  ...vueTsConfig(),
  prettierConfig,
  {
    rules: {
      'vue/multi-word-component-names': 'off',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
]
