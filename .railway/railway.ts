/**
 * The hosted deployment on Railway: five services built from this repository,
 * and the volume that holds every account. `railway config plan` shows what
 * would change; `railway config apply` changes it. See docs/deploy-railway.md.
 *
 * The file is a named partial: it owns what it declares, and an apply can
 * delete what it owned and no longer declares. Never remove the postgres
 * service or its volume from it. Services that other repositories declare in
 * the same environment, under partials of their own, are left alone.
 *
 * Secrets stay on Railway: `preserve()` keeps the value already set there,
 * and none is ever written here.
 */
import { defineRailway, github, preserve, project, service, volume } from 'railway/iac'
import identity from '../src/config/app-identity.json' with { type: 'json' }

/** The hosted addresses. Fixed for good, whatever the app is called: the
 *  sign-in address issues every token, and every desktop build has the API
 *  address built in. */
const DOMAIN = 'knorky.com'
const AUTH = `https://auth.${DOMAIN}`
const AUTH_ADMIN = `https://auth-admin.${DOMAIN}`
const API = `https://api.${DOMAIN}`
const SYNC = `https://sync.${DOMAIN}`
const WEB = `https://app.${DOMAIN}`

const REPO = 'knorkyapp/app'
const REGION = 'europe-west4-drams3a'

/** A Railway reference to another service's variable, resolved by Railway. */
const ref = (svc: string, name: string) => '${{' + svc + '.' + name + '}}'

/** A database on the shared Postgres, over the private network. */
const pgUrl = (scheme: string, db: string) =>
  `${scheme}://${ref('postgres', 'POSTGRES_USER')}:${ref('postgres', 'POSTGRES_PASSWORD')}` +
  `@${ref('postgres', 'RAILWAY_PRIVATE_DOMAIN')}:5432/${db}`

/** The web app's build-time variables, named as `buildEnvName` in src/config/app.ts. */
const buildEnv = (name: string) => `VITE_${identity.slug.toUpperCase()}_${name}`

/** Railway rebuilds a service only when a push touches one of these. */
const dockerfile = (dockerfilePath: string, watchPatterns: string[]) => ({
  buildEnvironment: 'V3' as const,
  builder: 'DOCKERFILE' as const,
  dockerfilePath,
  watchPatterns,
})

/** This file's slice of the environment. Ownership follows the name: never rename it. */
export const partial = 'app'

export default defineRailway(() => {
  const repo = github(REPO, { checkSuites: false })

  const postgresVolume = volume('postgres-volume', {
    alerts: { usage: { '80': {}, '95': {}, '100': {} } },
    allowOnlineResize: true,
    region: REGION,
    sizeMB: 50000,
  })

  // No public domain: nothing outside the project needs the database.
  const postgres = service('postgres', {
    source: repo,
    build: dockerfile('deploy/railway/postgres/Dockerfile', [
      '/deploy/railway/postgres/**',
      '/docker/postgres-init/**',
    ]),
    replicas: { [REGION]: 1 },
    volumeMounts: { '/var/lib/postgresql/data': postgresVolume },
    env: {
      POSTGRES_USER: identity.slug,
      POSTGRES_PASSWORD: preserve(),
      POSTGRES_DB: 'postgres',
    },
  })

  const logto = service('logto', {
    source: repo,
    build: dockerfile('deploy/railway/logto/Dockerfile', ['/deploy/railway/logto/**']),
    replicas: { [REGION]: 1 },
    domains: [
      { domain: `auth.${DOMAIN}`, port: 3001 },
      // Only for setting Logto up; can be removed between setup sessions.
      { domain: `auth-admin.${DOMAIN}`, port: 3002 },
    ],
    env: {
      PORT: '3001',
      ADMIN_PORT: '3002',
      TRUST_PROXY_HEADER: '1',
      DB_URL: pgUrl('postgres', 'logto'),
      ENDPOINT: AUTH,
      ADMIN_ENDPOINT: AUTH_ADMIN,
    },
  })

  const api = service('api', {
    source: github(REPO, { checkSuites: false, rootDirectory: '/server' }),
    build: dockerfile('Dockerfile', ['/server/**']),
    // The first boot runs the migrations before it answers.
    healthcheck: '/health',
    healthcheckTimeout: 300,
    replicas: { [REGION]: 1 },
    domains: [`api.${DOMAIN}`],
    env: {
      PORT: '8080',
      // The private network is IPv6-only in older projects; this accepts both.
      BIND: '[::]:8080',
      // Every request comes through Railway's edge, which sets the header
      // itself, so it cannot be forged. Without it all users share one
      // rate limit.
      TRUST_PROXY_HEADER: '1',
      DATABASE_URL: pgUrl('postgresql', identity.slug),
      OIDC_ISSUER: `${ref('logto', 'ENDPOINT')}/oidc`,
      API_RESOURCE: API,
      POWERSYNC_PUBLIC_URL: SYNC,
      SYNC_SIGNING_KEY: preserve(),
      // Seals the Linear keys users store for the web app.
      INTEGRATION_KEY_SECRET: preserve(),
      // The Logto machine-to-machine app that may set account capabilities
      // (the billing service). Set in Railway; see docs/capabilities.md.
      CAPABILITIES_CLIENT_ID: preserve(),
      // The Logto machine-to-machine app with Management API access that
      // deletes a user whose account is deleted. Set in Railway; see
      // "Deleting accounts" in docs/logto-setup.md.
      LOGTO_ADMIN_CLIENT_ID: preserve(),
      LOGTO_ADMIN_CLIENT_SECRET: preserve(),
      // Every account without a plan of its own is on Free, with the REST API
      // and the MCP tools.
      DEFAULT_CAPABILITIES: JSON.stringify({
        version: 1,
        label: 'Free',
        limits: { workspaces: 1, clients: 1, projects: 1, tasks: null },
        features: ['api'],
      }),
      // Where the apps send a person to change or manage their plan.
      ACCOUNT_UPGRADE_URL: `https://${DOMAIN}/konto/`,
      ACCOUNT_MANAGE_URL: `https://${DOMAIN}/konto/`,
      RUST_LOG: 'info,sync_api=info,tower_http=debug',
      // The web app's exact origin: without it the browser blocks every
      // request the web app makes. PowerSync already allows any origin.
      CORS_ALLOWED_ORIGINS: WEB,
      // The MCP endpoint for AI assistants: its address, the audience of their
      // tokens (a Logto API resource of exactly this identifier) and the only
      // Host it accepts. Must differ from API_RESOURCE. Remove to switch it off.
      MCP_RESOURCE: `${API}/mcp`,
    },
  })

  const powersync = service('powersync', {
    source: repo,
    build: dockerfile('deploy/railway/powersync/Dockerfile', [
      '/deploy/railway/powersync/**',
      '/docker/powersync/**',
    ]),
    healthcheck: '/probes/readiness',
    healthcheckTimeout: 300,
    replicas: { [REGION]: 1 },
    domains: [`sync.${DOMAIN}`],
    env: {
      PORT: '8080',
      PS_DATA_SOURCE_URI: pgUrl('postgresql', identity.slug),
      PS_STORAGE_URI: pgUrl('postgresql', 'powersync'),
      PS_JWKS_URI: `http://${ref('api', 'RAILWAY_PRIVATE_DOMAIN')}:8080/.well-known/jwks.json`,
    },
  })

  // The `VITE_` variables are read at build time: a change needs a rebuild.
  const web = service('app', {
    source: repo,
    build: dockerfile('deploy/railway/web/Dockerfile', [
      '/src/**',
      '/public/**',
      '/deploy/railway/web/**',
      '/scripts/release/**',
      '/.dockerignore',
      '/index.html',
      '/package.json',
      '/pnpm-lock.yaml',
      '/pnpm-workspace.yaml',
      '/tsconfig.json',
      '/tsconfig.node.json',
      '/typed-router.d.ts',
      '/vite.config.ts',
    ]),
    healthcheck: '/',
    healthcheckTimeout: 300,
    replicas: { [REGION]: 1 },
    domains: [`app.${DOMAIN}`],
    env: {
      PORT: '8080',
      [buildEnv('LOGIN_URL')]: `${AUTH}/oidc`,
      [buildEnv('API_URL')]: API,
      // The web app's own Logto application (a single-page app, not the
      // desktop's native one). An App ID is public: it is in every page.
      [buildEnv('CLIENT_ID')]: 'tx14xodgepblns8o77a25',
      // The build sends its source maps to this PostHog project, with a
      // personal API key that may write error tracking (set in Railway).
      POSTHOG_CLI_PROJECT_ID: '318185',
      POSTHOG_CLI_API_KEY: preserve(),
    },
  })

  return project(identity.name, {
    resources: [postgres, postgresVolume, logto, api, powersync, web],
  })
})
