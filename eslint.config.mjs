const rules = { 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none' }], 'prefer-const': 'error' };

export default [
  { ignores: ['vendor/', 'build/'] },
  { files: ['bundles/**/*.mjs', 'tests/**/*.mjs'], rules },
  // The screen scripts share one global scope, so only locals can be judged file by file.
  {
    files: ['web/**/*.js'],
    languageOptions: { sourceType: 'script' },
    rules: { ...rules, 'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', vars: 'local' }] },
  },
];
