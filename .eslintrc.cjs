/* eslint-env node */
module.exports = {
  root: true,
  extends: [
    'plugin:vue/vue3-recommended',
    'eslint:recommended',
    '@vue/eslint-config-typescript',
    '@vue/eslint-config-prettier',
  ],
  parserOptions: { ecmaVersion: 'latest' },
  rules: {
    // the rule guards against clashing with real HTML elements; this name
    // doesn't, and renaming it would churn every call site for no benefit
    'vue/multi-word-component-names': ['error', { ignores: ['Breadcrumbs'] }],
  },
  overrides: [
    {
      // unplugin-vue-router derives routes from file paths, so page components
      // are named by their URL segment — settings.vue, index.vue, [month].vue.
      // Multi-word names are not an option here.
      files: ['src/pages/**/*.vue'],
      rules: { 'vue/multi-word-component-names': 'off' },
    },
    {
      // tests define throwaway stub components inline to exercise a composable
      // or mount harness; that is the point, not an organisation problem
      files: ['**/*.test.ts'],
      rules: { 'vue/one-component-per-file': 'off' },
    },
  ],
}
