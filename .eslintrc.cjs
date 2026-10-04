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
    // A component past these sizes is doing several jobs: split it into child
    // components and composables. There is no official Vue figure; these keep
    // a component within about 500 lines, near ESLint's own `max-lines`
    // default of 300 per file. Blank lines do not count.
    'vue/max-lines-per-block': [
      'error',
      { template: 150, script: 200, style: 150, skipBlankLines: true },
    ],
  },
  overrides: [
    {
      // Over the limits from before the rule existed. Only a warning, so they
      // do not block unrelated work — but a change to one of these files splits
      // it first and takes it off this list (see AGENTS.md).
      files: [
        'src/pages/index.vue',
        'src/components/WorkGoalCard.vue',
        'src/components/TaskCard.vue',
        'src/components/TaskModal.vue',
        'src/components/NowPlaying.vue',
        'src/components/issues/IssuesView.vue',
        'src/components/ClientForm.vue',
        'src/components/report/InvoiceExportModal.vue',
        'src/components/report/SavedViewMenu.vue',
        'src/pages/report/[[]month].vue',
        'src/components/TaskDetails.vue',
        'src/pages/settings/account.vue',
        'src/components/WorkspaceForm.vue',
        'src/components/report/ReportView.vue',
      ],
      rules: {
        'vue/max-lines-per-block': [
          'warn',
          { template: 150, script: 200, style: 150, skipBlankLines: true },
        ],
      },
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
      rules: { 'vue/one-component-per-file': 'off' },
    },
  ],
}
