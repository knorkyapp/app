/* eslint-env node */
module.exports = {
  root: true,
  extends: [
    'plugin:vue/vue3-recommended',
    'eslint:recommended',
    '@vue/eslint-config-typescript',
    '@vue/eslint-config-prettier',
  ],
  plugins: ['vuejs-accessibility'],
  parserOptions: { ecmaVersion: 'latest' },
  // git-ignored, not part of this repository: linted where it belongs, if at all
  ignorePatterns: ['private/'],
  rules: {
    // the rule guards against clashing with real HTML elements; this name
    // doesn't, and renaming it would churn every call site for no benefit
    'vue/multi-word-component-names': ['error', { ignores: ['Breadcrumbs'] }],
    // A component past these sizes is doing several jobs: split it into child
    // components and composables. There is no official Vue figure; these keep
    // a component within about 500 lines, near ESLint's own `max-lines`
    // default of 300 per file. Blank lines do not count.
    'vue/max-lines-per-block': [
      'error',
      { template: 150, script: 200, style: 150, skipBlankLines: true },
    ],
    // log through createLogger (src/utils/log.ts): it gives every message its
    // area and, on the desktop, keeps it in the log file
    'no-console': 'error',
    // a mouse-only control is unreachable by keyboard and screen reader: use a
    // real button or link (see "Keyboard and screen readers" in AGENTS.md)
    'vuejs-accessibility/alt-text': 'error',
    'vuejs-accessibility/anchor-has-content': 'error',
    'vuejs-accessibility/aria-props': 'error',
    'vuejs-accessibility/aria-role': 'error',
    'vuejs-accessibility/aria-unsupported-elements': 'error',
    'vuejs-accessibility/click-events-have-key-events': 'error',
    'vuejs-accessibility/interactive-supports-focus': 'error',
    'vuejs-accessibility/no-static-element-interactions': 'error',
    'vuejs-accessibility/role-has-required-aria-props': 'error',
    'vuejs-accessibility/tabindex-no-positive': 'error',
    'vuejs-accessibility/no-redundant-roles': 'error',
    // every button is a BaseButton: one look, one size scale, type="button"
    // unless it says otherwise (src/components/ui/BaseButton.vue)
    'vue/no-restricted-html-elements': [
      'error',
      { element: 'button', message: 'Use BaseButton (src/components/ui/BaseButton.vue).' },
    ],
  },
  overrides: [
    {
      // the one place that draws the <button> itself
      files: ['src/components/ui/BaseButton.vue'],
      rules: { 'vue/no-restricted-html-elements': 'off' },
    },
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
      rules: { 'vue/one-component-per-file': 'off', 'no-console': 'off' },
    },
  ],
}
