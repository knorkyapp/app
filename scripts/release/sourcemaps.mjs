// What a release build does with its source maps (build-release.mjs runs it).
//
// PostHog shows an error report from the shipped app at the line of the
// minified file it happened in. With the build's source maps it shows the
// line of the source file instead. So a release build makes the maps, marks
// each file with an id that PostHog finds its map by, uploads the maps, and
// deletes them: the web app does not serve them, the installer does not hold
// them.
//
// It needs a PostHog personal API key with error tracking write access, and
// the project's id. Without them the build makes no maps and says so.

/** The PostHog CLI, run with `pnpm dlx`: pinned, and installed only where it uploads. */
export const CLI = '@posthog/cli@0.18.12'
/** PostHog's EU cloud, where the hosted project is. `POSTHOG_CLI_HOST` sets another. */
export const DEFAULT_HOST = 'https://eu.posthog.com'

/**
 * The upload, from the build's environment: `null` without a key, so the
 * build goes on without maps. A key without a project id is a setup mistake,
 * and an error.
 */
export function uploadPlan(env, { name, version, dir = 'dist' }) {
  const key = env.POSTHOG_CLI_API_KEY?.trim()
  if (!key) return null
  const project = env.POSTHOG_CLI_PROJECT_ID?.trim()
  if (!project) throw new Error('POSTHOG_CLI_API_KEY is set, but POSTHOG_CLI_PROJECT_ID is not.')
  const host = env.POSTHOG_CLI_HOST?.trim() || DEFAULT_HOST
  const release = ['--release-name', name, '--release-version', version]
  // The commit, on Railway and in GitHub Actions: web builds between two
  // versions share the version number.
  const commit = (env.RAILWAY_GIT_COMMIT_SHA || env.GITHUB_SHA || '').slice(0, 12)
  if (commit) release.push('--build', commit)
  const cli = ['dlx', `--allow-build=${CLI.replace(/@[^@]*$/, '')}`, CLI, '--host', host]
  return {
    steps: [
      [...cli, 'sourcemap', 'inject', '--directory', dir, ...release],
      [...cli, 'sourcemap', 'upload', '--directory', dir, '--delete-after', ...release],
    ],
  }
}

/** Files a release must not ship: maps, and code still naming its map. */
export function leftovers(files) {
  return files
    .filter(
      ({ path, text }) =>
        path.endsWith('.map') || /\/\/# sourceMappingURL=\S+\.map/.test(text ?? ''),
    )
    .map(({ path }) => path)
}
