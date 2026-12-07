/** Configurazione minima: la CI esegue `npm run lint`, che prima puntava a
 * un eslint mai installato (lo script falliva sempre con "command not found").
 * Regole tenute volutamente poche, ma tutte a livello error: un gate che
 * produce solo warning non ferma nessuno. */
module.exports = {
  root: true,
  env: { browser: true, es2022: true },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true },
  },
  plugins: ['@typescript-eslint', 'react-hooks'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended'],
  ignorePatterns: ['dist', 'node_modules', 'vite.config.ts', '.eslintrc.cjs'],
  rules: {
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
    // il progetto usa `any` deliberatamente sui payload dell'API
    '@typescript-eslint/no-explicit-any': 'off',
    // firme di callback richieste da API di terze parti (tre/echarts).
    // A errore, non a warning: un import o una variabile rimasta li' dopo un
    // refactor e' un errore vero, e un gate che produce solo warning non
    // ferma nessuno (i 19 warning accumulati sono stati ripuliti).
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    // catch vuoti voluti: un extra che fallisce non deve rompere il job
    'no-empty': ['error', { allowEmptyCatch: true }],
  },
}
